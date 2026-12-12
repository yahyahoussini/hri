-- HRI · 07 · API: the dashboard
-- Days are counted on the shop's own clock (Africa/Casablanca by default).
-- Profit figures only appear for those who hold the right to see profit.

create or replace function public.dashboard_summary(p_org uuid, p_days integer default 7) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'reports.view');
  v_profit boolean := hri.role_allows(p_org, v_m.role, 'reports.profit');
  v_cost   boolean := hri.role_allows(p_org, v_m.role, 'cost.view');
  v_days   integer := least(greatest(coalesce(p_days, 7), 1), 90);
  v_today  timestamptz := hri.day_start(p_org, 0);
  v_from   timestamptz := hri.day_start(p_org, least(greatest(coalesce(p_days, 7), 1), 90) - 1);
  v_tz     text := (select timezone from hri.organizations where id = p_org);
  v_store  uuid := v_m.store_id;   -- a member tied to one shop sees that shop only
begin
  return jsonb_build_object(
    'today', (
      select jsonb_build_object(
        'sales_total', coalesce(sum(s.total), 0),
        'tickets', count(*),
        'avg_basket', coalesce(round(avg(s.total), 2), 0),
        'credit_given', coalesce(sum(s.credit_amount), 0),
        'discounts', coalesce(sum(s.discount_total), 0))
        from hri.sales s
       where s.org_id = p_org and s.status = 'completed' and s.created_at >= v_today and (v_store is null or s.store_id = v_store)),
    'today_debt_collected', (
      select coalesce(sum(cp.amount), 0) from hri.customer_payments cp
       where cp.org_id = p_org and cp.status = 'valid' and cp.created_at >= v_today and (v_store is null or cp.store_id = v_store)),
    'today_returns', (
      select coalesce(sum(sr.total), 0) from hri.sale_returns sr
       where sr.org_id = p_org and sr.created_at >= v_today and (v_store is null or sr.store_id = v_store)),
    'today_by_method', (
      select coalesce(jsonb_object_agg(m.method, m.amount), '{}'::jsonb) from (
        select sp.method, sum(sp.amount) as amount
          from hri.sale_payments sp join hri.sales s on s.id = sp.sale_id
         where s.org_id = p_org and s.status = 'completed' and s.created_at >= v_today and (v_store is null or s.store_id = v_store)
         group by sp.method) m),
    'today_profit', case when v_profit then (
      select coalesce(sum(l.net_total - l.returned_amount - (l.unit_qty * (l.qty - l.returned_qty) / l.qty) * l.unit_cost), 0)
        from hri.sale_lines l join hri.sales s on s.id = l.sale_id
       where s.org_id = p_org and s.status = 'completed' and s.created_at >= v_today and (v_store is null or s.store_id = v_store)) end,
    'days', (
      select coalesce(jsonb_agg(jsonb_build_object('date', d.day, 'total', coalesce(t.total, 0), 'tickets', coalesce(t.tickets, 0)) order by d.day), '[]'::jsonb)
        from (select ((now() at time zone v_tz)::date - g) as day from generate_series(0, v_days - 1) g) d
        left join (
          select (s.created_at at time zone v_tz)::date as day, sum(s.total) as total, count(*) as tickets
            from hri.sales s
           where s.org_id = p_org and s.status = 'completed' and s.created_at >= v_from and (v_store is null or s.store_id = v_store)
           group by 1) t on t.day = d.day),
    'top_products', (
      select coalesce(jsonb_agg(to_jsonb(x) order by x.total desc), '[]'::jsonb) from (
        select p.name, p.name_ar, sum(l.unit_qty) as qty, sum(l.net_total) as total
          from hri.sale_lines l
          join hri.sales s on s.id = l.sale_id
          join hri.products p on p.id = l.product_id
         where s.org_id = p_org and s.status = 'completed' and s.created_at >= v_from and (v_store is null or s.store_id = v_store)
         group by p.id, p.name, p.name_ar order by sum(l.net_total) desc limit 5) x),
    'by_cashier', (
      select coalesce(jsonb_agg(to_jsonb(x) order by x.total desc), '[]'::jsonb) from (
        select coalesce(nullif(pr.full_name, ''), '—') as name, count(*) as tickets, sum(s.total) as total
          from hri.sales s left join hri.profiles pr on pr.user_id = s.cashier_id
         where s.org_id = p_org and s.status = 'completed' and s.created_at >= v_today and (v_store is null or s.store_id = v_store)
         group by pr.full_name) x),
    'debts', jsonb_build_object(
      'total', (select coalesce(sum(balance), 0) from hri.customers where org_id = p_org and is_active),
      'customers', (select count(*) from hri.customers where org_id = p_org and is_active and balance > 0),
      'over_limit', (select count(*) from hri.customers where org_id = p_org and is_active and balance > credit_limit),
      'top', (select coalesce(jsonb_agg(to_jsonb(x) order by x.balance desc), '[]'::jsonb) from (
                select c.id, c.name, c.balance, c.credit_limit, c.phone
                  from hri.customers c where c.org_id = p_org and c.is_active and c.balance > 0 order by c.balance desc limit 5) x)),
    'stock', (
      select jsonb_build_object(
        'low', count(*) filter (where t.total > 0 and t.total <= p.min_stock),
        'out', count(*) filter (where t.total <= 0),
        'value', case when v_cost then coalesce(sum(greatest(t.total, 0) * p.cost_price), 0) end,
        'alerts', (select coalesce(jsonb_agg(to_jsonb(a) order by a.total), '[]'::jsonb) from (
                     select p2.name, p2.name_ar, t2.total, p2.min_stock, p2.unit
                       from hri.products p2
                       cross join lateral (select coalesce(sum(sl.qty), 0) as total from hri.stock_levels sl where sl.product_id = p2.id) t2
                      where p2.org_id = p_org and p2.is_active and p2.track_stock and t2.total <= p2.min_stock
                      order by t2.total limit 6) a))
        from hri.products p
        cross join lateral (select coalesce(sum(sl.qty), 0) as total from hri.stock_levels sl where sl.product_id = p.id) t
       where p.org_id = p_org and p.is_active and p.track_stock),
    'cheques_due', (
      select jsonb_build_object('count', count(*), 'amount', coalesce(sum(amount), 0))
        from hri.cheques c
       where c.org_id = p_org and c.direction = 'received' and c.status = 'holding'
         and c.due_date <= (now() at time zone v_tz)::date + 7),
    'open_sessions', (
      select coalesce(jsonb_agg(jsonb_build_object('session_id', cs.id, 'register', r.name, 'opened_at', cs.opened_at,
               'cashier', (select full_name from hri.profiles where user_id = cs.opened_by)) order by cs.opened_at), '[]'::jsonb)
        from hri.cash_sessions cs join hri.registers r on r.id = cs.register_id
       where cs.org_id = p_org and cs.status = 'open' and (v_store is null or cs.store_id = v_store)),
    'can_see_profit', v_profit
  );
end $$;
