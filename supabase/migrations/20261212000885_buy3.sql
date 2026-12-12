-- HRI · round 3 · buying and stock fixes
--   · what is owed to suppliers comes in parts that add up (invoices + old notebook − advances = the reports' total);
--   · the dashboard's list of stock alerts follows the very rule of the counts above it (hri.stock_alert_counts).

-- ───────────────────────── The shelves to fill, by the rule of the counts ─────────────────────────
-- Empty first, then low, fewest first; at most p_limit rows.
create or replace function hri.stock_alert_list(p_org uuid, p_limit integer default 8) returns jsonb
language plpgsql stable as $$
declare
  v_sell uuid[];
begin
  v_sell := array(select distinct r.warehouse_id from hri.registers r join hri.warehouses w on w.id = r.warehouse_id
                   where r.org_id = p_org and r.is_active and w.is_active);
  if cardinality(v_sell) = 0 then
    v_sell := array(select w.id from hri.warehouses w where w.org_id = p_org and w.is_active and w.kind = 'shop');
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('name', x.name, 'name_ar', x.name_ar, 'total', x.total, 'min_stock', x.min_stock, 'unit', x.unit)
                     order by x.is_out desc, x.total, x.name)
      from (
        select p.name, p.name_ar, t.total, p.min_stock, p.unit, (t.total <= 0) as is_out
          from hri.products p
          cross join lateral (select coalesce(sum(sl.qty), 0) as total from hri.stock_levels sl where sl.product_id = p.id) t
          cross join lateral (
            select count(*) as places, min(coalesce(sl.qty, 0)) as least_qty
              from unnest(v_sell) as sw(id)
              left join hri.stock_levels sl on sl.warehouse_id = sw.id and sl.product_id = p.id) sp
         where p.org_id = p_org and p.is_active and p.track_stock
           and (t.total <= 0 or t.total <= p.min_stock or (sp.places > 0 and sp.least_qty <= p.min_stock))
         order by (t.total <= 0) desc, t.total, p.name
         limit greatest(coalesce(p_limit, 8), 1)) x), '[]'::jsonb);
end $$;

revoke all on function hri.stock_alert_list(uuid, integer) from public, anon, authenticated;

create or replace function public.dashboard_summary(p_org uuid, p_days integer default 7) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'reports.view');
  v_profit boolean := hri.role_allows(p_org, v_m.role, 'reports.profit');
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
    -- The same sum as the day's report: sales − returns − cost of what was sold and not put back on the shelves.
    'today_profit', case when v_profit then
      (hri.period_headline(p_org, v_today, 'infinity'::timestamptz, v_store)->>'margin')::numeric end,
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
        'low', (select a.p_low from hri.stock_alert_counts(p_org) a),
        'out', (select a.p_out from hri.stock_alert_counts(p_org) a),
        'value', case when v_profit then coalesce(sum(greatest(t.total, 0) * p.cost_price), 0) end,
        'alerts', hri.stock_alert_list(p_org, 8))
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

-- ───────────────────────── What is to pay ─────────────────────────
create or replace function public.supplier_dues(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'purchases.manage');
  v_today  date := hri.buy_today(p_org);
  v_d      jsonb := hri.supplier_dues_data(p_org);
begin
  return v_d || jsonb_build_object(
    'today', v_today,
    'later', (select jsonb_build_object('count', count(*), 'amount', coalesce(sum(p.due_remaining), 0)) from hri.purchases p
               where p.org_id = p_org and p.supplier_id is not null and p.due_remaining > 0 and (p.due_date is null or p.due_date > v_today + 7)),
    'opening', (select jsonb_build_object('count', count(*), 'amount', coalesce(sum(s.opening_due), 0)) from hri.suppliers s
                 where s.org_id = p_org and s.opening_due > 0),
    'cheques', (select jsonb_build_object('count', count(*), 'amount', coalesce(sum(c.amount), 0)) from hri.cheques c
                 where c.org_id = p_org and c.direction = 'issued' and c.status = 'holding' and c.due_date <= v_today + 7),
    -- What is owed, in parts that add up: invoices left to pay + the old notebook − credit and advances held
    -- by suppliers = the sum of the suppliers' balances, the same "owed to suppliers" as the reports.
    'invoices', (select jsonb_build_object('count', count(*), 'amount', coalesce(sum(p.due_remaining), 0)) from hri.purchases p
                  where p.org_id = p_org and p.supplier_id is not null and p.due_remaining > 0),
    'advance', (select coalesce(sum(s.advance), 0) from hri.suppliers s where s.org_id = p_org),
    'total', (select coalesce(sum(s.balance), 0) from hri.suppliers s where s.org_id = p_org),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'supplier_id', p.supplier_id, 'supplier_name', s.name, 'doc_no', p.doc_no,
               'doc_date', p.doc_date, 'due_date', p.due_date, 'total', p.total, 'due_remaining', p.due_remaining,
               'days', p.due_date - v_today, 'state', hri.purchase_state(p.total, p.due_remaining, p.due_date, v_today))
               order by p.due_date, p.created_at)
        from hri.purchases p join hri.suppliers s on s.id = p.supplier_id
       where p.org_id = p_org and p.due_remaining > 0 and p.due_date <= v_today + 7), '[]'::jsonb));
end $$;
