-- HRI · 07.3 bis · Reports: who sees what, and one count of what waits to be sent.
--
-- Profit, margin, the cost of what was sold and the value of the stock go only to those who hold the
-- right to see the profit (reports.profit), the same rule everywhere: the dashboard, the figures of a
-- period, the kept reports and what is sent from them. Salary amounts go only to the owner and to
-- those who manage the staff (staff.manage); the others get the charges without the salaries, and the
-- figures say so ("without_salaries": true). A kept report holds everything; what a reader gets is cut
-- when they read it, whoever kept it.
-- "Reports waiting" counts reports, not lines of the outbox, the same on every screen.

-- ───────────────────────── Helpers ─────────────────────────
create or replace function hri.may_see_salaries(p_org uuid, p_role text) returns boolean
language sql stable as $$
  select p_role = 'owner' or hri.role_allows(p_org, p_role, 'staff.manage')
$$;

-- What a reader may see of a report's figures.
create or replace function hri.report_seen(p_figures jsonb, p_profit boolean, p_salaries boolean) returns jsonb
language plpgsql immutable as $$
declare
  f   jsonb := p_figures;
  k   text;
  sal numeric;
begin
  if f is null then return null; end if;
  if not coalesce(p_profit, false) then
    f := f #- '{headline,cost}' #- '{headline,margin}' #- '{headline,margin_pct}' #- '{headline,result}'
           #- '{previous,cost}' #- '{previous,margin}' #- '{previous,margin_pct}' #- '{previous,result}'
           #- '{stock,value}';
  end if;
  if not coalesce(p_salaries, false) then
    foreach k in array array['headline', 'previous'] loop
      if jsonb_typeof(f->k) = 'object' and (f->k) ? 'charges' then
        sal := coalesce((f->k->>'salaries')::numeric, 0);
        f := jsonb_set(f, array[k, 'charges'], to_jsonb((f->k->>'charges')::numeric - sal));
        -- The result would give the salaries away (margin − charges): it goes with them.
        f := f #- array[k, 'salaries'] #- array[k, 'result'];
      end if;
    end loop;
    if jsonb_typeof(f->'charges') = 'object' then
      f := jsonb_set(f, '{charges}', ((f->'charges') - 'salaries') || jsonb_build_object(
             'total', coalesce((f->'charges'->>'total')::numeric, 0) - coalesce((f->'charges'->>'salaries')::numeric, 0),
             'by_category', coalesce((select jsonb_agg(c.v order by c.i) from jsonb_array_elements(f->'charges'->'by_category') with ordinality c(v, i)
                                       where c.v->>'category' is distinct from 'salary'), '[]'::jsonb)));
    end if;
    f := f || jsonb_build_object('without_salaries', true);
  end if;
  return f;
end $$;

-- The older door keeps working, with the rule above (no salaries: it never knew who reads).
create or replace function hri.report_view(p_figures jsonb, p_profit boolean, p_cost boolean) returns jsonb
language sql immutable as $$
  select hri.report_seen(p_figures, p_profit and p_cost, false)
$$;

-- Reports with something still to send (a line waiting, or failed and to be tried again).
create or replace function hri.reports_waiting(p_org uuid) returns bigint
language sql stable as $$
  select count(distinct ob.report_id) from hri.report_outbox ob
   where ob.org_id = p_org and ob.status in ('pending', 'failed') and ob.tries < 5
$$;


create or replace function public.period_report(p_org uuid, p_kind text, p_day date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'reports.periods');
  v_day  date := coalesce(p_day, hri.shop_today(p_org));
  v_from date;
  v_to   date;
begin
  select b.p_from, b.p_to into v_from, v_to from hri.period_bounds(p_kind, v_day) b;
  return hri.report_seen(hri.period_figures(p_org, v_from, v_to, v_m.store_id),
                         hri.role_allows(p_org, v_m.role, 'reports.profit'), hri.may_see_salaries(p_org, v_m.role))
    || jsonb_build_object(
         'kind', p_kind,
         'today', hri.shop_today(p_org),
         'can_see_profit', hri.role_allows(p_org, v_m.role, 'reports.profit'),
         'can_see_salaries', hri.may_see_salaries(p_org, v_m.role),
         'kept', (select jsonb_build_object('id', a.id, 'made_at', a.made_at, 'made_how', a.made_how, 'final', a.final)
                    from hri.report_archive a where a.org_id = p_org and a.kind = p_kind and a.period_start = v_from));
end $$;

create or replace function public.period_report_range(p_org uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'reports.periods');
begin
  return hri.report_seen(hri.period_figures(p_org, p_from, p_to, v_m.store_id),
                         hri.role_allows(p_org, v_m.role, 'reports.profit'), hri.may_see_salaries(p_org, v_m.role))
    || jsonb_build_object(
         'kind', 'range',
         'today', hri.shop_today(p_org),
         'can_see_profit', hri.role_allows(p_org, v_m.role, 'reports.profit'),
         'can_see_salaries', hri.may_see_salaries(p_org, v_m.role),
         'kept', null);
end $$;

create or replace function public.close_due_reports(p_org uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'reports.view');
  v_o      hri.organizations;
  v_now    timestamp;
  v_last   date;             -- the last day whose closing hour has passed
  v_first  date;
  v_room   integer := 40;
  v_more   boolean := false;
  v_new    jsonb := '[]'::jsonb;
  v_r      record;
  v_id     uuid;
  v_h      jsonb;
  v_queued integer;
begin
  select * into v_o from hri.organizations where id = p_org;
  if not hri.has_module(p_org, 'reports') or hri.licence_state(p_org) in ('suspended', 'trial_ended', 'ended') then
    return jsonb_build_object('archived', v_new, 'more', false, 'pending', 0);
  end if;
  v_now := now() at time zone v_o.timezone;
  v_last := hri.last_due_day(v_now, v_o.closing_time);
  select (min(s.created_at) at time zone v_o.timezone)::date into v_first from hri.sales s where s.org_id = p_org;
  if v_first is not null and v_first <= v_last then
    v_first := greatest(v_first, v_last - 399);
    for v_r in
      select c.kind, c.d_from, c.d_to from (
        select 'day'::text as kind, 1 as rank, v_last - g as d_from, v_last - g as d_to
          from generate_series(0, v_last - v_first) g
        union all
        select 'week', 2, w.m, w.m + 6
          from (select v_first - (extract(isodow from v_first)::integer - 1) + 7 * g as m from generate_series(0, (v_last - v_first) / 7 + 1) g) w
         where w.m + 6 <= v_last
        union all
        select 'month', 3, mo.m::date, (mo.m + interval '1 month')::date - 1
          from generate_series(date_trunc('month', v_first::timestamp), date_trunc('month', v_last::timestamp), interval '1 month') mo(m)
         where (mo.m + interval '1 month')::date - 1 <= v_last
        union all
        select 'year', 4, y.m::date, (y.m + interval '1 year')::date - 1
          from generate_series(date_trunc('year', v_first::timestamp), date_trunc('year', v_last::timestamp), interval '1 year') y(m)
         where (y.m + interval '1 year')::date - 1 <= v_last) c
       where coalesce((select rs.keep from hri.report_settings rs where rs.org_id = p_org and rs.kind = c.kind), true)
         and not exists (select 1 from hri.report_archive a
                          where a.org_id = p_org and a.kind = c.kind and a.period_start = c.d_from and a.final)
       order by c.d_to desc, c.rank
       limit v_room + 1
    loop
      if v_room = 0 then v_more := true; exit; end if;
      v_id := hri.keep_report(p_org, v_r.kind, v_r.d_from, v_r.d_to, 'auto', true);
      continue when v_id is null;
      v_room := v_room - 1;
      v_queued := 0;
      -- Only a fresh report with something in it is offered for sending; old ones caught up are just kept.
      if v_r.d_to >= v_last - 1 then
        select a.figures->'headline' into v_h from hri.report_archive a where a.id = v_id;
        if (v_h->>'tickets')::bigint > 0 or (v_h->>'charges')::numeric > 0 or (v_h->>'purchases')::numeric > 0
           or (v_h->>'credit_collected')::numeric > 0 then
          v_queued := hri.queue_report(p_org, v_id, v_r.kind);
        end if;
      end if;
      v_new := v_new || jsonb_build_object('id', v_id, 'kind', v_r.kind, 'period_start', v_r.d_from, 'period_end', v_r.d_to, 'queued', v_queued);
    end loop;
  end if;
  return jsonb_build_object('archived', v_new, 'more', v_more,
    'pending', hri.reports_waiting(p_org));
end $$;

create or replace function public.list_reports(p_org uuid, p_kind text default null, p_limit integer default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'reports.periods');
  v_profit boolean := hri.role_allows(p_org, v_m.role, 'reports.profit');
  v_sal    boolean := hri.may_see_salaries(p_org, v_m.role);
  v_whole  boolean := v_m.store_id is null;     -- someone tied to one shop does not read the whole business from the list
begin
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.period_end desc, x.rank) from (
      select a.id, a.kind, a.period_start, a.period_end, a.made_at, a.made_how, a.final,
             case a.kind when 'day' then 1 when 'week' then 2 when 'month' then 3 else 4 end as rank,
             case when v_whole then (a.figures->'headline'->>'sales_total')::numeric end as sales_total,
             case when v_whole then (a.figures->'headline'->>'tickets')::bigint end as tickets,
             case when v_whole and v_profit then (a.figures->'headline'->>'margin')::numeric end as margin,
             case when v_whole and v_profit and v_sal then (a.figures->'headline'->>'result')::numeric end as result,
             (select coalesce(jsonb_agg(jsonb_build_object('channel', ob.channel, 'status', ob.status, 'sent_at', ob.sent_at) order by ob.channel), '[]'::jsonb)
                from hri.report_outbox ob where ob.report_id = a.id) as sending
        from hri.report_archive a
       where a.org_id = p_org and (p_kind is null or a.kind = p_kind)
       order by a.period_end desc, case a.kind when 'day' then 1 when 'week' then 2 when 'month' then 3 else 4 end
       limit least(greatest(coalesce(p_limit, 30), 1), 400)) x), '[]'::jsonb);
end $$;

create or replace function public.get_report(p_org uuid, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'reports.periods');
  v_a hri.report_archive;
begin
  select * into v_a from hri.report_archive a where a.id = p_id and a.org_id = p_org;
  if not found then perform hri.fail('report_not_found'); end if;
  return jsonb_build_object(
    'id', v_a.id, 'kind', v_a.kind, 'period_start', v_a.period_start, 'period_end', v_a.period_end,
    'made_at', v_a.made_at, 'made_how', v_a.made_how, 'final', v_a.final,
    'can_see_profit', hri.role_allows(p_org, v_m.role, 'reports.profit'),
    'can_see_salaries', hri.may_see_salaries(p_org, v_m.role),
    -- Kept reports cover the whole business; someone tied to one shop gets their shop's figures instead.
    'figures', hri.report_seen(
                 case when v_m.store_id is null then v_a.figures
                      else hri.period_figures(p_org, v_a.period_start, v_a.period_end, v_m.store_id) end,
                 hri.role_allows(p_org, v_m.role, 'reports.profit'), hri.may_see_salaries(p_org, v_m.role)),
    'sending', (select coalesce(jsonb_agg(jsonb_build_object('outbox_id', ob.id, 'channel', ob.channel, 'to', ob.send_to, 'status', ob.status,
                         'tries', ob.tries, 'sent_at', ob.sent_at) order by ob.channel), '[]'::jsonb)
                  from hri.report_outbox ob where ob.report_id = v_a.id and v_m.store_id is null));
end $$;

create or replace function public.pending_reports(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'reports.periods');
  v_profit boolean := hri.role_allows(p_org, v_m.role, 'reports.profit');
  v_sal    boolean := hri.may_see_salaries(p_org, v_m.role);
begin
  if v_m.store_id is not null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.period_end desc, x.rank) from (
      select a.id as report_id, a.kind, a.period_start, a.period_end,
             case a.kind when 'day' then 1 when 'week' then 2 when 'month' then 3 else 4 end as rank,
             hri.report_seen(a.figures, v_profit, v_sal) as figures,
             (select jsonb_agg(jsonb_build_object('outbox_id', ob.id, 'channel', ob.channel, 'to', ob.send_to, 'status', ob.status,
                       'tries', ob.tries, 'last_error', ob.last_error) order by ob.channel desc)
                from hri.report_outbox ob where ob.report_id = a.id and ob.status in ('pending', 'failed') and ob.tries < 5) as lines
        from hri.report_archive a
       where a.org_id = p_org
         and exists (select 1 from hri.report_outbox ob where ob.report_id = a.id and ob.status in ('pending', 'failed') and ob.tries < 5)
       order by a.period_end desc, case a.kind when 'day' then 1 when 'week' then 2 when 'month' then 3 else 4 end
       limit 10) x), '[]'::jsonb);
end $$;

create or replace function public.report_settings(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'reports.periods');
begin
  return jsonb_build_object(
    'kinds', (
      select jsonb_agg(jsonb_build_object('kind', k.kind, 'keep', coalesce(rs.keep, true), 'send', coalesce(rs.send, true)) order by k.rank)
        from (values ('day', 1), ('week', 2), ('month', 3), ('year', 4)) k(kind, rank)
        left join hri.report_settings rs on rs.org_id = p_org and rs.kind = k.kind),
    'kept', (select count(*) from hri.report_archive a where a.org_id = p_org),
    'waiting', hri.reports_waiting(p_org),
    'last_sent_at', (select max(ob.sent_at) from hri.report_outbox ob where ob.org_id = p_org and ob.status = 'sent'));
end $$;

create or replace function public.todo_today(p_org uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'reports.view');
  v_today date := hri.shop_today(p_org);
  v_out   jsonb := '[]'::jsonb;
  v_n     bigint;
  v_n2    bigint;
  v_x     numeric;
  v_due   jsonb;
  v_code  text;
begin
  -- Customers' cheques to take to the bank within a week
  if hri.role_allows(p_org, v_m.role, 'cash.manage') and hri.has_module(p_org, 'credit') then
    select count(*), coalesce(sum(c.amount), 0) into v_n, v_x
      from hri.cheques c
     where c.org_id = p_org and c.direction = 'received' and c.status = 'holding' and c.due_date <= v_today + 7;
    if v_n > 0 then
      v_out := v_out || jsonb_build_object('code', 'cheques_due', 'count', v_n, 'amount', v_x, 'screen', 'cash');
    end if;
  end if;

  -- Shelves that are empty or running low
  if hri.role_allows(p_org, v_m.role, 'catalog.view') then
    select count(*) filter (where t.total <= 0), count(*) filter (where t.total > 0 and t.total <= p.min_stock) into v_n, v_n2
      from hri.products p
      cross join lateral (select coalesce(sum(sl.qty), 0) as total from hri.stock_levels sl where sl.product_id = p.id) t
     where p.org_id = p_org and p.is_active and p.track_stock;
    if v_n > 0 then
      v_out := v_out || jsonb_build_object('code', 'stock_out', 'count', v_n, 'amount', null, 'screen', 'stock');
    end if;
    if v_n2 > 0 then
      v_out := v_out || jsonb_build_object('code', 'stock_low', 'count', v_n2, 'amount', null, 'screen', 'stock');
    end if;
  end if;

  -- Customers over their credit limit
  if hri.role_allows(p_org, v_m.role, 'customers.view') then
    select count(*), coalesce(sum(c.balance), 0) into v_n, v_x
      from hri.customers c where c.org_id = p_org and c.is_active and c.balance > c.credit_limit;
    if v_n > 0 then
      v_out := v_out || jsonb_build_object('code', 'over_limit', 'count', v_n, 'amount', v_x, 'screen', 'customers');
    end if;
  end if;

  -- Bills and salaries (the charges and staff parts)
  if to_regprocedure('hri.charges_due_data(uuid)') is not null
     and (hri.role_allows(p_org, v_m.role, 'expenses.manage') or hri.role_allows(p_org, v_m.role, 'staff.manage')) then
    execute 'select hri.charges_due_data($1)' into v_due using p_org;
    if hri.role_allows(p_org, v_m.role, 'expenses.manage') then
      foreach v_code in array array['bills_overdue', 'bills_week'] loop
        if coalesce((v_due->v_code->>'count')::bigint, 0) > 0 then
          v_out := v_out || jsonb_build_object('code', v_code, 'count', (v_due->v_code->>'count')::bigint,
                                               'amount', (v_due->v_code->>'amount')::numeric, 'screen', 'charges');
        end if;
      end loop;
    end if;
    if hri.role_allows(p_org, v_m.role, 'staff.manage') and coalesce((v_due->'salaries_due'->>'count')::bigint, 0) > 0 then
      v_out := v_out || jsonb_build_object('code', 'salaries_due', 'count', (v_due->'salaries_due'->>'count')::bigint,
                                           'amount', (v_due->'salaries_due'->>'amount')::numeric, 'screen', 'staff');
    end if;
  end if;

  -- Supplier invoices (the purchases part)
  if to_regprocedure('hri.supplier_dues_data(uuid)') is not null and hri.role_allows(p_org, v_m.role, 'purchases.manage') then
    execute 'select hri.supplier_dues_data($1)' into v_due using p_org;
    if coalesce((v_due->'overdue'->>'count')::bigint, 0) > 0 then
      v_out := v_out || jsonb_build_object('code', 'supplier_overdue', 'count', (v_due->'overdue'->>'count')::bigint,
                                           'amount', (v_due->'overdue'->>'amount')::numeric, 'screen', 'purchases');
    end if;
    if coalesce((v_due->'week'->>'count')::bigint, 0) > 0 then
      v_out := v_out || jsonb_build_object('code', 'supplier_week', 'count', (v_due->'week'->>'count')::bigint,
                                           'amount', (v_due->'week'->>'amount')::numeric, 'screen', 'purchases');
    end if;
  end if;

  -- Reports ready and not sent yet
  if hri.role_allows(p_org, v_m.role, 'reports.periods') and v_m.store_id is null then
    v_n := hri.reports_waiting(p_org);
    if v_n > 0 then
      v_out := v_out || jsonb_build_object('code', 'report_ready', 'count', v_n, 'amount', null, 'screen', 'reports');
    end if;
  end if;

  return v_out;
end $$;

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
        'low', count(*) filter (where t.total > 0 and t.total <= p.min_stock),
        'out', count(*) filter (where t.total <= 0),
        'value', case when v_profit then coalesce(sum(greatest(t.total, 0) * p.cost_price), 0) end,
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
