-- The owner's live view of the shop, on their phone ("Ma boutique").
--
-- One function, public.live_summary, gives today's figures in a small, fixed shape that fits a sealed letter: the
-- sales so far (total, tickets, by till, by payment kind), the cash each open drawer should hold, the credit given and
-- paid back today, what customers owe, the margin, the last ten tickets, the stock alerts, the things an owner worries
-- about (tickets cancelled, goods taken back, discounts, prices typed at the till or changed in the catalogue, cash taken
-- out, gaps at closing) and whether each till is open or closed.
--
-- Nothing is worked out again here: the figures come from the dashboard's own function (dashboard_summary), the
-- report's control part (period_figures) and the till day's report (session_report), so the phone and the main till's
-- screens always agree.
--
-- Who may read it: the owner, and a gérant. The rights of the dashboard apply as they are: the margin only with
-- reports.profit (cost visibility), the cash expected in a drawer only with cash.manage. A caissier never.
-- On a shop's own computer the program sends it, sealed, to the owner's paired phone (src/lib/local/tills.ts,
-- db/local_150_live.sql); there the owner decides whether gérants get it too (Réglages › Caisses et téléphones).

-- The journal is read for today only: an index on the day keeps that quick in a shop with years of history.
create index if not exists audit_log_org_at on hri.audit_log (org_id, created_at);

create or replace function public.live_summary(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org);
  v_cash   boolean := hri.role_allows(p_org, v_m.role, 'cash.manage');
  v_store  uuid := v_m.store_id;   -- a member tied to one shop sees that shop only, as on the dashboard
  v_today  timestamptz := hri.day_start(p_org, 0);
  v_tz     text;
  v_day    date;
  v_d      jsonb;
  v_ctrl   jsonb;
begin
  if v_m.role not in ('owner', 'gerant') then perform hri.fail('live_not_allowed'); end if;
  perform hri.require(p_org, 'reports.view');
  select o.timezone into v_tz from hri.organizations o where o.id = p_org;
  v_day := (now() at time zone v_tz)::date;
  v_d := public.dashboard_summary(p_org, 1);
  v_ctrl := hri.period_figures(p_org, v_day, v_day, v_store)->'control';

  return jsonb_build_object(
    'v', 1,
    'at', now(),
    'day', v_day,
    'shop', (select o.name from hri.organizations o where o.id = p_org),
    'sales', jsonb_build_object('total', v_d->'today'->'sales_total', 'tickets', v_d->'today'->'tickets', 'avg', v_d->'today'->'avg_basket'),
    'by_method', v_d->'today_by_method',
    'credit', jsonb_build_object(
      'given', v_d->'today'->'credit_given',
      'collected', v_d->'today_debt_collected',
      'owed', v_d->'debts'->'total',
      'customers', v_d->'debts'->'customers',
      'over_limit', v_d->'debts'->'over_limit'),
    -- Null without the right to see the profit: the dashboard's own rule.
    'margin', v_d->'today_profit',
    'cash_shown', v_cash,
    'tills', coalesce((
      select jsonb_agg(jsonb_build_object(
               'code', r.code, 'name', r.name,
               'open', cs.id is not null,
               'opened_at', cs.opened_at,
               'cashier', (select nullif(p.full_name, '') from hri.profiles p where p.user_id = cs.opened_by),
               'closed_at', (select max(x.closed_at) from hri.cash_sessions x where x.register_id = r.id and x.status = 'closed' and x.closed_at >= v_today),
               'total', coalesce(t.total, 0),
               'tickets', coalesce(t.tickets, 0),
               'expected_cash', case when v_cash and cs.id is not null then (hri.session_report(cs.id)->>'expected_cash')::numeric end)
             order by r.code)
        from hri.registers r
        left join hri.cash_sessions cs on cs.register_id = r.id and cs.status = 'open'
        left join lateral (
          select sum(s.total) as total, count(*) as tickets from hri.sales s
           where s.register_id = r.id and s.status = 'completed' and s.created_at >= v_today) t on true
       where r.org_id = p_org and (v_store is null or r.store_id = v_store)
         and (r.is_active or cs.id is not null or coalesce(t.tickets, 0) > 0)), '[]'::jsonb),
    'last', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.at desc) from (
        select s.created_at as at, r.code as till, s.ticket_code as ticket, s.total, s.status = 'voided' as voided,
               s.credit_amount > 0 as credit, coalesce(nullif(p.full_name, ''), '—') as cashier
          from hri.sales s
          join hri.registers r on r.id = s.register_id
          left join hri.profiles p on p.user_id = s.cashier_id
         where s.org_id = p_org and s.created_at >= v_today and (v_store is null or s.store_id = v_store)
         order by s.created_at desc limit 10) x), '[]'::jsonb),
    'stock', jsonb_build_object('low', v_d->'stock'->'low', 'out', v_d->'stock'->'out', 'alerts', v_d->'stock'->'alerts'),
    'watch', v_ctrl || jsonb_build_object(
      -- A price typed by hand at the till (with a manager's approval), and prices changed in the catalogue.
      'prices_typed', (
        select count(*) from hri.audit_log a left join hri.sales s on s.id = a.entity_id
         where a.org_id = p_org and a.created_at >= v_today and a.action = 'sale.exception'
           and coalesce(a.data->'needs', '[]'::jsonb) ? 'sales.price_override'
           and (v_store is null or s.store_id is null or s.store_id = v_store)),
      'prices_changed', (
        select coalesce(sum(case when a.action = 'catalog.prices_changed' then coalesce((a.data->>'count')::integer, 0) else 1 end), 0)
          from hri.audit_log a
         where a.org_id = p_org and a.created_at >= v_today and a.action in ('product.price_changed', 'catalog.prices_changed')),
      'events', coalesce((
        select jsonb_agg(to_jsonb(e) order by e.at desc) from (
          select a.created_at as at,
                 case a.action
                   when 'sale.voided' then 'voided'
                   when 'sale.returned' then 'returned'
                   when 'sale.exception' then case when coalesce(a.data->'needs', '[]'::jsonb) ? 'sales.price_override' then 'price_typed' else 'discount' end
                   when 'product.price_changed' then 'price_changed'
                   when 'catalog.prices_changed' then 'prices_changed'
                   when 'cash.cash_out' then 'cash_out'
                   when 'cash.difference' then 'difference'
                 end as kind,
                 a.data->>'ticket' as ticket,
                 case a.action
                   when 'sale.voided' then (a.data->>'total')::numeric
                   when 'sale.returned' then (a.data->>'total')::numeric
                   when 'cash.cash_out' then (a.data->>'amount')::numeric
                   when 'cash.difference' then (a.data->>'difference')::numeric
                 end as amount,
                 case a.action
                   when 'product.price_changed' then a.data->>'product'
                   when 'catalog.prices_changed' then a.data->>'family'
                 end as name,
                 case when a.action = 'catalog.prices_changed' then (a.data->>'count')::integer end as count,
                 left(coalesce(a.data->>'reason', a.data->>'note'), 60) as note,
                 nullif((select p.full_name from hri.profiles p where p.user_id = a.user_id), '') as who
            from hri.audit_log a
            left join hri.sales s on s.id = a.entity_id and a.entity = 'sale'
           where a.org_id = p_org and a.created_at >= v_today
             and (a.action in ('sale.voided', 'sale.returned', 'product.price_changed', 'catalog.prices_changed', 'cash.cash_out', 'cash.difference')
                  or (a.action = 'sale.exception' and (coalesce(a.data->'needs', '[]'::jsonb) ? 'sales.price_override'
                                                       or coalesce(a.data->'needs', '[]'::jsonb) ? 'sales.discount')))
             and (v_store is null or s.store_id is null or s.store_id = v_store)
           order by a.created_at desc limit 10) e), '[]'::jsonb)));
end $$;

revoke execute on function public.live_summary(uuid) from public, anon;
grant execute on function public.live_summary(uuid) to authenticated;
