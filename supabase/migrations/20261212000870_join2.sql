-- Joining pass after the second round. Four small things, each a newer version of a function that exists:
--   · one count of empty and low shelves for the Stock screen, the dashboard and the day's to-do list
--     (a product low where it is sold counts, even when the depot holds more);
--   · the expenses list no longer gives the salaries' total away to someone who may not see salaries;
--   · a kept report carries the journal's end code, so a later change to the journal shows;
--   · an expense from the till is refused in the database too when the shop has no "charges" part.

-- ───────────────────────── One count of the shelves ─────────────────────────
create or replace function hri.stock_alert_counts(p_org uuid, out p_out bigint, out p_low bigint)
language plpgsql stable as $$
declare
  v_sell uuid[];
begin
  v_sell := array(select distinct r.warehouse_id from hri.registers r join hri.warehouses w on w.id = r.warehouse_id
                   where r.org_id = p_org and r.is_active and w.is_active);
  if cardinality(v_sell) = 0 then
    v_sell := array(select w.id from hri.warehouses w where w.org_id = p_org and w.is_active and w.kind = 'shop');
  end if;
  select count(*) filter (where t.total <= 0),
         count(*) filter (where t.total > 0 and (t.total <= p.min_stock or (sp.places > 0 and sp.least_qty <= p.min_stock)))
    into p_out, p_low
    from hri.products p
    cross join lateral (select coalesce(sum(sl.qty), 0) as total from hri.stock_levels sl where sl.product_id = p.id) t
    cross join lateral (
      select count(*) as places, min(coalesce(sl.qty, 0)) as least_qty
        from unnest(v_sell) as sw(id)
        left join hri.stock_levels sl on sl.warehouse_id = sw.id and sl.product_id = p.id) sp
   where p.org_id = p_org and p.is_active and p.track_stock;
end $$;

revoke all on function hri.stock_alert_counts(uuid) from public, anon, authenticated;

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
    select a.p_out, a.p_low into v_n, v_n2 from hri.stock_alert_counts(p_org) a;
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
        'low', (select a.p_low from hri.stock_alert_counts(p_org) a),
        'out', (select a.p_out from hri.stock_alert_counts(p_org) a),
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

-- ───────────────────────── Expenses: no salary total for who may not see salaries ─────────────────────────
-- The total, the count and the split by category leave advances and salaries out for a reader who is neither
-- the owner nor in charge of the staff; "hidden" only says that some lines are left out, never how much.
create or replace function public.list_expenses(p_org uuid, p_from date default null, p_to date default null, p_category text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'expenses.manage');
  v_tz    text := (select timezone from hri.organizations where id = p_org);
  v_today date := hri.mny_today(p_org);
  v_from  date := coalesce(p_from, hri.mny_month(v_today));
  v_to    date := coalesce(p_to, v_today);
  v_t0    timestamptz;
  v_t1    timestamptz;
  v_staff boolean := hri.may_see_salaries(p_org, v_m.role);
  v_cat   text := nullif(lower(trim(coalesce(p_category, ''))), '');
  v_day0  timestamptz := hri.day_start(p_org);
begin
  if v_to < v_from then perform hri.fail('bad_date'); end if;
  v_t0 := v_from::timestamp at time zone v_tz;
  v_t1 := (v_to + 1)::timestamp at time zone v_tz;
  return jsonb_build_object(
    'from', v_from, 'to', v_to, 'today', v_today,
    'total', (select coalesce(sum(e.amount), 0) from hri.expenses e
               where e.org_id = p_org and e.created_at >= v_t0 and e.created_at < v_t1 and (v_cat is null or e.category = v_cat)
                 and (v_staff or e.employee_id is null)),
    'count', (select count(*) from hri.expenses e
               where e.org_id = p_org and e.created_at >= v_t0 and e.created_at < v_t1 and (v_cat is null or e.category = v_cat)
                 and (v_staff or e.employee_id is null)),
    'by_category', coalesce((
      select jsonb_agg(jsonb_build_object('category', c.category, 'amount', c.amount, 'count', c.n) order by c.amount desc, c.category)
        from (select e.category, sum(e.amount) as amount, count(*) as n from hri.expenses e
               where e.org_id = p_org and e.created_at >= v_t0 and e.created_at < v_t1
                 and (v_staff or e.employee_id is null) group by e.category) c), '[]'::jsonb),
    'hidden', (select jsonb_build_object('count', count(*)) from hri.expenses e
                where e.org_id = p_org and e.created_at >= v_t0 and e.created_at < v_t1 and (v_cat is null or e.category = v_cat)
                  and e.employee_id is not null and not v_staff),
    'expenses', coalesce((
      select jsonb_agg(x.j order by x.at desc, x.id) from (
        select e.created_at as at, e.id, jsonb_build_object(
                 'id', e.id, 'category', e.category, 'amount', e.amount, 'method', e.method,
                 'date', (e.created_at at time zone v_tz)::date, 'receipt_no', e.receipt_no, 'note', e.note,
                 'by_name', (select full_name from hri.profiles where user_id = e.created_by),
                 'bill_id', e.bill_id, 'bill_name', (select b.name from hri.bills b where b.id = e.bill_id),
                 'employee_id', e.employee_id, 'employee_name', (select w.name from hri.employees w where w.id = e.employee_id),
                 'from_till', e.cash_session_id is not null,
                 'cancelled', false,
                 'can_cancel', e.employee_id is null and (v_m.role = 'owner' or e.entered_at >= v_day0)) as j
          from hri.expenses e
         where e.org_id = p_org and e.created_at >= v_t0 and e.created_at < v_t1 and (v_cat is null or e.category = v_cat)
           and (v_staff or e.employee_id is null)
        union all
        select c.created_at, c.id, jsonb_build_object(
                 'id', c.id, 'category', c.category, 'amount', c.amount, 'method', c.method,
                 'date', (c.created_at at time zone v_tz)::date, 'receipt_no', c.receipt_no, 'note', c.note,
                 'by_name', (select full_name from hri.profiles where user_id = c.created_by),
                 'bill_id', c.bill_id, 'bill_name', (select b.name from hri.bills b where b.id = c.bill_id),
                 'employee_id', c.employee_id, 'employee_name', (select w.name from hri.employees w where w.id = c.employee_id),
                 'from_till', c.cash_session_id is not null,
                 'cancelled', true, 'cancelled_at', c.cancelled_at, 'cancel_reason', c.cancel_reason,
                 'cancelled_by_name', (select full_name from hri.profiles where user_id = c.cancelled_by),
                 'can_cancel', false)
          from hri.expenses_cancelled c
         where c.org_id = p_org and c.created_at >= v_t0 and c.created_at < v_t1 and (v_cat is null or c.category = v_cat)
           and (v_staff or c.employee_id is null)
      ) x), '[]'::jsonb)
  );
end $$;

-- ───────────────────────── A kept report carries the journal's end code ─────────────────────────
create or replace function hri.keep_report(p_org uuid, p_kind text, p_from date, p_to date, p_how text, p_final boolean) returns uuid
language plpgsql as $$
declare
  v_id uuid;
begin
  insert into hri.report_archive as a (org_id, kind, period_start, period_end, figures, final, made_how, made_by)
  values (p_org, p_kind, p_from, p_to, hri.period_report_data(p_org, p_from, p_to) || jsonb_build_object('journal_code', hri.audit_last_code(p_org)), p_final, p_how, auth.uid())
  on conflict (org_id, kind, period_start) do update
     set figures = excluded.figures, final = excluded.final, made_how = excluded.made_how, made_by = excluded.made_by,
         period_end = excluded.period_end, made_at = now()
   where not a.final or excluded.made_how = 'manual'
  returning a.id into v_id;
  return v_id;
end $$;

-- ───────────────────────── An expense from the till needs the "charges" part ─────────────────────────
create or replace function public.till_expense(p_org uuid, p_session uuid, p_expense jsonb, p_approval_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m        hri.memberships := hri.require(p_org, 'cash.session', true);
  v_s        hri.cash_sessions;
  v_code     text;
  v_cat      text := lower(trim(coalesce(p_expense->>'category', '')));
  v_amount   numeric := round((p_expense->>'amount')::numeric, 2);
  v_client   uuid := nullif(p_expense->>'client_uuid', '')::uuid;
  v_approver uuid;
  v_r        jsonb;
begin
  if not hri.has_module(p_org, 'charges') then perform hri.fail('module_off', jsonb_build_object('module', 'charges')); end if;
  if v_client is not null and exists (select 1 from hri.expenses where org_id = p_org and client_uuid = v_client) then
    return jsonb_build_object('id', (select id from hri.expenses where org_id = p_org and client_uuid = v_client), 'duplicate', true);
  end if;
  if v_amount is null or v_amount <= 0 then perform hri.fail('bad_amount'); end if;
  if v_cat = 'salary' or not (v_cat = any (hri.expense_categories())) then
    perform hri.fail('bad_category', jsonb_build_object('category', v_cat));
  end if;
  if length(trim(coalesce(p_expense->>'note', ''))) < 3 then perform hri.fail('reason_required'); end if;
  select * into v_s from hri.cash_sessions where id = p_session and org_id = p_org and status = 'open' for update;
  if not found then perform hri.fail('no_open_session'); end if;
  perform hri.check_store(v_m, v_s.store_id);
  select code into v_code from hri.registers where id = v_s.register_id;
  v_approver := hri.authorize(p_org, v_m, array['cash.manage', 'expenses.manage'], p_approval_id, 'cash_out ' || coalesce(v_code, ''),
                              jsonb_build_object('amount', v_amount));
  v_r := hri.add_expense(p_org, jsonb_build_object('category', v_cat, 'amount', v_amount, 'note', left(trim(p_expense->>'note'), 200),
                                                   'session_id', v_s.id, 'method', 'cash_till', 'client_uuid', v_client));
  perform hri.audit(p_org, 'expense.recorded', 'expense', (v_r->>'id')::uuid,
    jsonb_build_object('category', v_cat, 'amount', v_amount, 'method', 'cash_till', 'from_till', v_code, 'approved_by', v_approver));
  return v_r;
end $$;
