-- HRI · 07.2 · Money out: charges, recurring bills, employees and salaries
--
-- Every dirham that leaves the shop for something other than goods is one row in
-- hri.expenses, with a category from a fixed list. A bill that is paid writes such
-- a row; so does an advance or a salary (category 'salary'). The reports only read
-- hri.expenses, so a cancelled expense is MOVED to hri.expenses_cancelled: nothing
-- that counts the table has to know about cancelling.

-- ───────────────────────── Expense categories become codes ─────────────────────────
update hri.expenses set category = case lower(trim(category))
    when 'rent' then 'rent' when 'loyer' then 'rent' when 'الكراء' then 'rent'
    when 'utilities' then 'utilities' when 'eau, électricité' then 'utilities' when 'water, electricity' then 'utilities' when 'الماء والكهرباء' then 'utilities'
    when 'internet' then 'internet' when 'phone' then 'phone'
    when 'transport' then 'transport' when 'النقل' then 'transport'
    when 'salary' then 'salary' when 'salaires' then 'salary' when 'wages' then 'salary' when 'الأجور' then 'salary'
    when 'tax' then 'tax' when 'insurance' then 'insurance' when 'maintenance' then 'maintenance'
    when 'supplies' then 'supplies' when 'fournitures' then 'supplies' when 'لوازم' then 'supplies'
    when 'bank' then 'bank'
    else 'other' end;

alter table hri.expenses
  add constraint expenses_category_code check (category in ('rent', 'utilities', 'internet', 'phone', 'transport', 'salary', 'tax', 'insurance', 'maintenance', 'supplies', 'bank', 'other')),
  -- cash_till: cash out of an open till · cash: cash that was not in a till · bank: transfer, card or direct debit · cheque
  add column method      text not null default 'cash' check (method in ('cash_till', 'cash', 'bank', 'cheque')),
  add column receipt_no  text,
  add column client_uuid uuid,          -- made by the device: the same expense sent twice is saved once
  add column bill_id     uuid,          -- the recurring bill this payment belongs to
  add column bill_due    date,          -- the due date this payment covered
  add column employee_id uuid,          -- set when the row is an advance or a salary
  add column entered_at  timestamptz not null default now();   -- when it was typed (created_at is the day of the expense)

update hri.expenses set method = 'cash_till' where cash_session_id is not null;
update hri.expenses set entered_at = created_at;
create unique index expenses_client_uuid on hri.expenses (org_id, client_uuid) where client_uuid is not null;
create index expenses_bill on hri.expenses (bill_id) where bill_id is not null;

create table hri.expenses_cancelled (
  id               uuid primary key,
  org_id           uuid not null references hri.organizations (id) on delete cascade,
  store_id         uuid,
  cash_session_id  uuid,
  category         text not null,
  amount           numeric(14,2) not null,
  note             text,
  created_by       uuid not null,
  created_at       timestamptz not null,
  method           text not null,
  receipt_no       text,
  client_uuid      uuid,
  bill_id          uuid,
  bill_due         date,
  employee_id      uuid,
  entered_at       timestamptz not null,
  cancelled_by     uuid not null,
  cancelled_at     timestamptz not null default now(),
  cancel_reason    text not null
);
create index expenses_cancelled_org on hri.expenses_cancelled (org_id, created_at desc);

-- ───────────────────────── Recurring bills ─────────────────────────
create table hri.bills (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references hri.organizations (id) on delete cascade,
  store_id    uuid references hri.stores (id),
  name        text not null check (length(trim(name)) between 2 and 80),
  category    text not null check (category in ('rent', 'utilities', 'internet', 'phone', 'transport', 'salary', 'tax', 'insurance', 'maintenance', 'supplies', 'bank', 'other')),
  amount      numeric(14,2) not null check (amount > 0),     -- the usual amount
  period      text not null default 'monthly' check (period in ('monthly', 'bimonthly', 'quarterly', 'yearly')),
  due_day     integer not null check (due_day between 1 and 31),   -- 31 = the last day of shorter months
  next_due    date not null,
  status      text not null default 'active' check (status in ('active', 'paused', 'ended')),
  note        text,
  created_by  uuid not null,
  created_at  timestamptz not null default now()
);
create index bills_org on hri.bills (org_id);

-- ───────────────────────── Employees and their salaries ─────────────────────────
-- No identity-card or social-security number is kept here.
create table hri.employees (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references hri.organizations (id) on delete cascade,
  name         text not null check (length(trim(name)) between 2 and 80),
  phone        text,
  job          text,
  start_date   date not null,
  pay_kind     text not null check (pay_kind in ('monthly', 'daily')),
  amount       numeric(14,2) not null check (amount > 0),   -- the month's salary, or one day's wage
  -- After the 15th: the month is paid that day of the month itself. Up to the 15th: that day of the month after.
  pay_day      integer not null default 30 check (pay_day between 1 and 31),
  first_month  date not null,                                -- the first month the program keeps accounts for
  left_on      date,                                         -- set = no longer works here
  user_id      uuid references auth.users (id) on delete set null,   -- the same person in the team, if any
  note         text,
  created_by   uuid not null,
  created_at   timestamptz not null default now()
);
create index employees_org on hri.employees (org_id);

create table hri.staff_entries (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references hri.organizations (id) on delete cascade,
  employee_id      uuid not null references hri.employees (id) on delete cascade,
  client_uuid      uuid not null,
  -- advance: money given before pay day · bonus · deduction · absence (days, monthly salaries) ·
  -- days (days worked, daily wages) · salary: the rest of the month, written when the month is settled
  kind             text not null check (kind in ('advance', 'bonus', 'deduction', 'absence', 'days', 'salary')),
  month            date not null,                            -- first day of the month it counts in
  amount           numeric(14,2) not null default 0 check (amount >= 0),
  qty              numeric(6,2) not null default 0 check (qty >= 0),
  unpaid           boolean not null default true,            -- absences only: false = a paid day off, nothing is taken
  method           text check (method in ('cash_till', 'cash', 'bank', 'cheque')),
  cash_session_id  uuid references hri.cash_sessions (id),
  expense_id       uuid,
  note             text,
  created_by       uuid not null,
  created_at       timestamptz not null default now(),       -- the day of the entry
  entered_at       timestamptz not null default now(),       -- when it was typed
  cancelled_at     timestamptz,
  cancelled_by     uuid,
  cancel_reason    text,
  unique (org_id, client_uuid)
);
create index staff_entries_employee on hri.staff_entries (employee_id, month);

-- One row per employee and month once the month is settled. A settled month is closed.
create table hri.staff_months (
  org_id       uuid not null references hri.organizations (id) on delete cascade,
  employee_id  uuid not null references hri.employees (id) on delete cascade,
  month        date not null,
  data         jsonb not null,                               -- the month's figures as they were settled
  paid         numeric(14,2) not null default 0,
  carry        numeric(14,2) not null default 0,             -- taken beyond the month's salary: counted in the next month
  entry_id     uuid,
  client_uuid  uuid,
  settled_by   uuid not null,
  settled_at   timestamptz not null default now(),
  primary key (employee_id, month)
);
create index staff_months_org on hri.staff_months (org_id);

-- ───────────────────────── Dates ─────────────────────────
create or replace function hri.expense_categories() returns text[] language sql immutable as $$
  select array['rent', 'utilities', 'internet', 'phone', 'transport', 'salary', 'tax', 'insurance', 'maintenance', 'supplies', 'bank', 'other']
$$;

-- Today in the shop.
create or replace function hri.mny_today(p_org uuid) returns date language sql stable as $$
  select (now() at time zone o.timezone)::date from hri.organizations o where o.id = p_org
$$;

create or replace function hri.mny_month(p_day date) returns date language sql immutable as $$
  select make_date(extract(year from p_day)::int, extract(month from p_day)::int, 1)
$$;

create or replace function hri.mny_add_months(p_day date, p_n integer) returns date language sql immutable as $$
  select (hri.mny_month(p_day) + make_interval(months => p_n))::date
$$;

create or replace function hri.mny_month_days(p_day date) returns integer language sql immutable as $$
  select (hri.mny_add_months(p_day, 1) - hri.mny_month(p_day))::int
$$;

-- Day p_day of p_month's month; the last day when the month is shorter (the 31st in February = the 28th or 29th).
create or replace function hri.mny_day_in_month(p_month date, p_day integer) returns date language sql immutable as $$
  select hri.mny_month(p_month) + (least(greatest(p_day, 1), hri.mny_month_days(p_month)) - 1)
$$;

-- The due date after p_due.
create or replace function hri.bill_next(p_due date, p_period text, p_day integer) returns date language sql immutable as $$
  select hri.mny_day_in_month(
    hri.mny_add_months(p_due, case p_period when 'monthly' then 1 when 'bimonthly' then 2 when 'quarterly' then 3 else 12 end), p_day)
$$;

-- The moment kept for a record dated p_day: now for today, midday for a past day.
create or replace function hri.mny_at(p_org uuid, p_day date) returns timestamptz language sql stable as $$
  select case when p_day = (now() at time zone o.timezone)::date then now()
              else (p_day::timestamp + interval '12 hours') at time zone o.timezone end
    from hri.organizations o where o.id = p_org
$$;

-- ───────────────────────── Writing and cancelling an expense ─────────────────────────
-- p = { category, amount, note?, store_id?, session_id?, method?, date?, receipt_no?, client_uuid? }
-- and, from the functions below only: bill_id, bill_due, employee_id, cash_kind.
create or replace function hri.add_expense(p_org uuid, p jsonb) returns jsonb
language plpgsql as $$
declare
  v_cat     text := lower(trim(coalesce(p->>'category', '')));
  v_amount  numeric := round((p->>'amount')::numeric, 2);
  v_client  uuid := nullif(p->>'client_uuid', '')::uuid;
  v_session uuid := nullif(p->>'session_id', '')::uuid;
  v_method  text := coalesce(nullif(p->>'method', ''), case when nullif(p->>'session_id', '') is not null then 'cash_till' else 'cash' end);
  v_today   date := hri.mny_today(p_org);
  v_date    date := coalesce(nullif(p->>'date', '')::date, v_today);
  v_store   uuid := nullif(p->>'store_id', '')::uuid;
  v_sess    hri.cash_sessions;
  v_id      uuid;
begin
  if v_client is not null then
    select id into v_id from hri.expenses where org_id = p_org and client_uuid = v_client;
    if v_id is null then
      select id into v_id from hri.expenses_cancelled where org_id = p_org and client_uuid = v_client;
    end if;
    if v_id is not null then return jsonb_build_object('id', v_id, 'duplicate', true); end if;
  end if;
  if v_amount is null or v_amount <= 0 then perform hri.fail('bad_amount'); end if;
  if not (v_cat = any (hri.expense_categories())) then perform hri.fail('bad_category', jsonb_build_object('category', v_cat)); end if;
  if v_method not in ('cash_till', 'cash', 'bank', 'cheque') then perform hri.fail('bad_value', jsonb_build_object('field', 'method')); end if;
  if v_date > v_today or v_date < v_today - 730 then perform hri.fail('bad_date'); end if;
  if v_method = 'cash_till' then
    -- Cash leaves the drawer now: it cannot be dated another day.
    if v_date <> v_today then perform hri.fail('bad_date'); end if;
    select * into v_sess from hri.cash_sessions where id = v_session and org_id = p_org and status = 'open' for update;
    if not found then perform hri.fail('no_open_session'); end if;
    v_store := v_sess.store_id;
  else
    v_session := null;
    if v_store is not null and not exists (select 1 from hri.stores where id = v_store and org_id = p_org) then
      perform hri.fail('store_not_found');
    end if;
  end if;
  insert into hri.expenses (org_id, store_id, cash_session_id, category, amount, note, created_by, created_at,
                            method, receipt_no, client_uuid, bill_id, bill_due, employee_id)
  values (p_org, v_store, v_session, v_cat, v_amount, nullif(trim(p->>'note'), ''), auth.uid(), hri.mny_at(p_org, v_date),
          v_method, nullif(trim(p->>'receipt_no'), ''), v_client, nullif(p->>'bill_id', '')::uuid, nullif(p->>'bill_due', '')::date,
          nullif(p->>'employee_id', '')::uuid)
  returning id into v_id;
  if v_session is not null then
    perform hri.post_cash(p_org, v_session, coalesce(p->>'cash_kind', 'expense'), -v_amount, 'expense', v_id, v_cat);
  end if;
  return jsonb_build_object('id', v_id, 'duplicate', false);
end $$;

-- Moves an expense out of the books. The cash goes back into the till's count when its day is still open;
-- a closed day keeps its report as it was. Returns whether the cash went back.
create or replace function hri.drop_expense(p_org uuid, p_e hri.expenses, p_reason text) returns boolean
language plpgsql as $$
begin
  insert into hri.expenses_cancelled (id, org_id, store_id, cash_session_id, category, amount, note, created_by, created_at, method,
                                      receipt_no, client_uuid, bill_id, bill_due, employee_id, entered_at, cancelled_by, cancel_reason)
  values (p_e.id, p_e.org_id, p_e.store_id, p_e.cash_session_id, p_e.category, p_e.amount, p_e.note, p_e.created_by, p_e.created_at, p_e.method,
          p_e.receipt_no, p_e.client_uuid, p_e.bill_id, p_e.bill_due, p_e.employee_id, p_e.entered_at, auth.uid(), p_reason);
  delete from hri.expenses where id = p_e.id;
  if p_e.cash_session_id is not null
     and exists (select 1 from hri.cash_sessions where id = p_e.cash_session_id and status = 'open') then
    perform hri.post_cash(p_org, p_e.cash_session_id, case when p_e.employee_id is not null then 'salary' else 'expense' end,
                          p_e.amount, 'expense', p_e.id, 'cancelled');
    return true;
  end if;
  return false;
end $$;

-- p_expense = { category, amount, note?, store_id?, session_id?, method?, date?, receipt_no?, client_uuid? }
--   category: one of hri.expense_categories() · session_id: the open till the cash comes out of
--   method: cash_till | cash | bank | cheque (cash_till when a session is given, cash otherwise) · date: YYYY-MM-DD, today when absent
create or replace function public.record_expense(p_org uuid, p_expense jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'expenses.manage', true);
  v_r jsonb;
begin
  v_r := hri.add_expense(p_org, p_expense - 'bill_id' - 'bill_due' - 'employee_id' - 'cash_kind');
  if not (v_r->>'duplicate')::boolean then
    perform hri.audit(p_org, 'expense.recorded', 'expense', (v_r->>'id')::uuid,
      (select jsonb_build_object('category', e.category, 'amount', e.amount, 'method', e.method) from hri.expenses e where e.id = (v_r->>'id')::uuid));
  end if;
  return v_r;
end $$;

-- The expenses of a period (this month when no dates are given), with the total per category.
-- Advances and salaries are counted in the totals; their lines are only listed for those who manage the staff.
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
  v_staff boolean := hri.role_allows(p_org, v_m.role, 'staff.manage');
  v_cat   text := nullif(lower(trim(coalesce(p_category, ''))), '');
  v_day0  timestamptz := hri.day_start(p_org);
begin
  if v_to < v_from then perform hri.fail('bad_date'); end if;
  v_t0 := v_from::timestamp at time zone v_tz;
  v_t1 := (v_to + 1)::timestamp at time zone v_tz;
  return jsonb_build_object(
    'from', v_from, 'to', v_to, 'today', v_today,
    'total', (select coalesce(sum(e.amount), 0) from hri.expenses e
               where e.org_id = p_org and e.created_at >= v_t0 and e.created_at < v_t1 and (v_cat is null or e.category = v_cat)),
    'count', (select count(*) from hri.expenses e
               where e.org_id = p_org and e.created_at >= v_t0 and e.created_at < v_t1 and (v_cat is null or e.category = v_cat)),
    'by_category', coalesce((
      select jsonb_agg(jsonb_build_object('category', c.category, 'amount', c.amount, 'count', c.n) order by c.amount desc, c.category)
        from (select e.category, sum(e.amount) as amount, count(*) as n from hri.expenses e
               where e.org_id = p_org and e.created_at >= v_t0 and e.created_at < v_t1 group by e.category) c), '[]'::jsonb),
    'hidden', (select jsonb_build_object('count', count(*), 'amount', coalesce(sum(e.amount), 0)) from hri.expenses e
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

-- Cancels an expense, with a reason. The same day: whoever may manage charges. Later: the owner only.
create or replace function public.cancel_expense(p_org uuid, p_expense uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'expenses.manage', true);
  v_e    hri.expenses;
  v_back boolean;
begin
  select * into v_e from hri.expenses where id = p_expense and org_id = p_org for update;
  if not found then
    if exists (select 1 from hri.expenses_cancelled where id = p_expense and org_id = p_org) then perform hri.fail('already_cancelled'); end if;
    perform hri.fail('expense_not_found');
  end if;
  if v_e.employee_id is not null then perform hri.fail('expense_from_staff'); end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then perform hri.fail('reason_required'); end if;
  if v_m.role <> 'owner' and v_e.entered_at < hri.day_start(p_org) then perform hri.fail('owner_only_after_day'); end if;
  v_back := hri.drop_expense(p_org, v_e, trim(p_reason));
  -- A cancelled bill payment: that due date is to pay again.
  if v_e.bill_id is not null and v_e.bill_due is not null then
    update hri.bills set next_due = least(next_due, v_e.bill_due) where id = v_e.bill_id;
  end if;
  perform hri.audit(p_org, 'expense.cancelled', 'expense', v_e.id,
    jsonb_build_object('category', v_e.category, 'amount', v_e.amount, 'reason', trim(p_reason), 'cash_back', v_back));
  return jsonb_build_object('id', v_e.id, 'cash_back', v_back);
end $$;

-- ───────────────────────── Recurring bills ─────────────────────────
-- p_bill = { id?, name, category, amount, period?, due_day?, next_due?, note?, store_id? }
-- The device makes the id: saving the same form twice changes the same bill.
create or replace function public.upsert_bill(p_org uuid, p_bill jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'expenses.manage', true);
  v_id     uuid := coalesce(nullif(p_bill->>'id', '')::uuid, gen_random_uuid());
  v_name   text := trim(coalesce(p_bill->>'name', ''));
  v_cat    text := lower(trim(coalesce(p_bill->>'category', '')));
  v_amount numeric := round((p_bill->>'amount')::numeric, 2);
  v_period text := coalesce(nullif(p_bill->>'period', ''), 'monthly');
  v_day    integer := nullif(p_bill->>'due_day', '')::integer;
  v_next   date := nullif(p_bill->>'next_due', '')::date;
  v_store  uuid := nullif(p_bill->>'store_id', '')::uuid;
  v_today  date := hri.mny_today(p_org);
  v_old    hri.bills;
  v_new    boolean;
begin
  if length(v_name) < 2 or length(v_name) > 80 then perform hri.fail('name_required'); end if;
  if not (v_cat = any (hri.expense_categories())) then perform hri.fail('bad_category', jsonb_build_object('category', v_cat)); end if;
  if v_amount is null or v_amount <= 0 then perform hri.fail('bad_amount'); end if;
  if v_period not in ('monthly', 'bimonthly', 'quarterly', 'yearly') then perform hri.fail('bad_value', jsonb_build_object('field', 'period')); end if;
  if v_store is not null and not exists (select 1 from hri.stores where id = v_store and org_id = p_org) then perform hri.fail('store_not_found'); end if;
  select * into v_old from hri.bills where id = v_id for update;
  v_new := not found;
  if not v_new and v_old.org_id <> p_org then perform hri.fail('bill_not_found'); end if;
  v_day := coalesce(v_day, extract(day from v_next)::integer, v_old.due_day);
  if v_day is null or v_day not between 1 and 31 then perform hri.fail('bad_value', jsonb_build_object('field', 'due_day')); end if;
  if v_next is null then
    if v_new then
      v_next := hri.mny_day_in_month(v_today, v_day);
      if v_next < v_today then v_next := hri.mny_day_in_month(hri.mny_add_months(v_today, 1), v_day); end if;
    else
      v_next := hri.mny_day_in_month(v_old.next_due, v_day);
    end if;
  end if;
  if v_next < v_today - 730 or v_next > v_today + 800 then perform hri.fail('bad_date'); end if;
  if v_new then
    insert into hri.bills (id, org_id, store_id, name, category, amount, period, due_day, next_due, note, created_by)
    values (v_id, p_org, v_store, v_name, v_cat, v_amount, v_period, v_day, v_next, nullif(trim(p_bill->>'note'), ''), v_m.user_id);
  else
    update hri.bills set store_id = v_store, name = v_name, category = v_cat, amount = v_amount, period = v_period,
                         due_day = v_day, next_due = v_next, note = nullif(trim(p_bill->>'note'), '')
     where id = v_id;
  end if;
  perform hri.audit(p_org, 'bill.saved', 'bill', v_id, jsonb_build_object('name', v_name, 'amount', v_amount, 'period', v_period, 'next_due', v_next));
  return jsonb_build_object('id', v_id, 'next_due', v_next, 'created', v_new);
end $$;

create or replace function hri.bill_json(p_b hri.bills, p_today date) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'id', p_b.id, 'name', p_b.name, 'category', p_b.category, 'amount', p_b.amount, 'period', p_b.period,
    'due_day', p_b.due_day, 'next_due', p_b.next_due, 'status', p_b.status, 'note', p_b.note, 'store_id', p_b.store_id,
    'days_left', p_b.next_due - p_today,
    'state', case when p_b.status <> 'active' then p_b.status
                  when p_b.next_due < p_today then 'overdue'
                  when p_b.next_due <= p_today + 7 then 'week'
                  else 'later' end,
    'last_amount', l.amount, 'last_date', l.day,
    'paid_count', (select count(*) from hri.expenses e where e.bill_id = p_b.id))
  from (select 1) one
  left join lateral (
    select e.amount, (e.created_at at time zone o.timezone)::date as day
      from hri.expenses e join hri.organizations o on o.id = e.org_id
     where e.bill_id = p_b.id order by e.created_at desc limit 1) l on true
$$;

-- The bills, the ones to pay first.
create or replace function public.list_bills(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'expenses.manage');
  v_today date := hri.mny_today(p_org);
begin
  return jsonb_build_object(
    'today', v_today,
    'bills', coalesce((
      select jsonb_agg(hri.bill_json(b, v_today)
               order by case b.status when 'active' then 0 when 'paused' then 1 else 2 end, b.next_due, b.name)
        from hri.bills b where b.org_id = p_org), '[]'::jsonb),
    'due', jsonb_build_object(
      'overdue', (select jsonb_build_object('count', count(*), 'amount', coalesce(sum(amount), 0)) from hri.bills
                   where org_id = p_org and status = 'active' and next_due < v_today),
      'week', (select jsonb_build_object('count', count(*), 'amount', coalesce(sum(amount), 0)) from hri.bills
                where org_id = p_org and status = 'active' and next_due between v_today and v_today + 7),
      'later', (select jsonb_build_object('count', count(*), 'amount', coalesce(sum(amount), 0)) from hri.bills
                 where org_id = p_org and status = 'active' and next_due > v_today + 7))
  );
end $$;

-- p_payment = { bill_id, client_uuid, amount? (the usual amount when absent), method?, session_id?, date?, receipt_no?, note? }
-- Writes the expense with the real amount and moves the bill to its next due date.
create or replace function public.pay_bill(p_org uuid, p_payment jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'expenses.manage', true);
  v_client uuid := nullif(p_payment->>'client_uuid', '')::uuid;
  v_b      hri.bills;
  v_r      jsonb;
  v_next   date;
begin
  if v_client is null then perform hri.fail('client_uuid_required'); end if;
  select * into v_b from hri.bills where id = nullif(p_payment->>'bill_id', '')::uuid and org_id = p_org for update;
  if not found then perform hri.fail('bill_not_found'); end if;
  if exists (select 1 from hri.expenses where org_id = p_org and client_uuid = v_client)
     or exists (select 1 from hri.expenses_cancelled where org_id = p_org and client_uuid = v_client) then
    return jsonb_build_object('id', coalesce((select id from hri.expenses where org_id = p_org and client_uuid = v_client),
                                             (select id from hri.expenses_cancelled where org_id = p_org and client_uuid = v_client)),
                              'bill_id', v_b.id, 'next_due', v_b.next_due, 'duplicate', true);
  end if;
  if v_b.status <> 'active' then perform hri.fail('bill_not_active'); end if;
  v_r := hri.add_expense(p_org, jsonb_build_object(
    'category', v_b.category, 'amount', coalesce(nullif(p_payment->>'amount', ''), v_b.amount::text),
    'note', p_payment->>'note', 'store_id', v_b.store_id, 'session_id', p_payment->>'session_id', 'method', p_payment->>'method',
    'date', p_payment->>'date', 'receipt_no', p_payment->>'receipt_no', 'client_uuid', v_client,
    'bill_id', v_b.id, 'bill_due', v_b.next_due));
  v_next := hri.bill_next(v_b.next_due, v_b.period, v_b.due_day);
  update hri.bills set next_due = v_next where id = v_b.id;
  perform hri.audit(p_org, 'bill.paid', 'bill', v_b.id,
    jsonb_build_object('name', v_b.name, 'amount', (select amount from hri.expenses where id = (v_r->>'id')::uuid), 'due', v_b.next_due, 'next_due', v_next));
  return jsonb_build_object('id', v_r->'id', 'bill_id', v_b.id, 'paid_due', v_b.next_due, 'next_due', v_next, 'duplicate', false);
end $$;

-- active | paused | ended. A bill that starts again skips the due dates that passed while it was stopped.
create or replace function public.set_bill_status(p_org uuid, p_bill uuid, p_status text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'expenses.manage', true);
  v_b     hri.bills;
  v_today date := hri.mny_today(p_org);
  v_next  date;
  v_n     integer := 0;
begin
  select * into v_b from hri.bills where id = p_bill and org_id = p_org for update;
  if not found then perform hri.fail('bill_not_found'); end if;
  if p_status not in ('active', 'paused', 'ended') then perform hri.fail('bad_value', jsonb_build_object('field', 'status')); end if;
  v_next := v_b.next_due;
  if p_status = 'active' and v_b.status <> 'active' then
    while v_next < v_today and v_n < 500 loop
      v_next := hri.bill_next(v_next, v_b.period, v_b.due_day);
      v_n := v_n + 1;
    end loop;
  end if;
  update hri.bills set status = p_status, next_due = v_next where id = v_b.id;
  perform hri.audit(p_org, 'bill.status', 'bill', v_b.id, jsonb_build_object('name', v_b.name, 'status', p_status));
  return jsonb_build_object('id', v_b.id, 'status', p_status, 'next_due', v_next);
end $$;

-- One bill with its last 12 payments, so a jump in the amount is seen.
create or replace function public.bill_history(p_org uuid, p_bill uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'expenses.manage');
  v_b     hri.bills;
  v_tz    text := (select timezone from hri.organizations where id = p_org);
  v_pay   jsonb;
  v_last  numeric;
  v_avg   numeric;
begin
  select * into v_b from hri.bills where id = p_bill and org_id = p_org;
  if not found then perform hri.fail('bill_not_found'); end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'amount', x.amount, 'date', (x.created_at at time zone v_tz)::date, 'due', x.bill_due, 'method', x.method,
           'receipt_no', x.receipt_no, 'note', x.note, 'by_name', (select full_name from hri.profiles where user_id = x.created_by))
           order by x.created_at desc), '[]'::jsonb)
    into v_pay
    from (select * from hri.expenses e where e.bill_id = v_b.id order by e.created_at desc limit 12) x;
  v_last := (v_pay->0->>'amount')::numeric;
  -- The average of the payments before the last one.
  select round(avg((p->>'amount')::numeric), 2) into v_avg
    from jsonb_array_elements(v_pay) with ordinality as t(p, n) where n > 1;
  return jsonb_build_object(
    'bill', hri.bill_json(v_b, hri.mny_today(p_org)),
    'payments', v_pay,
    'last', v_last,
    'average', v_avg,
    'change_pct', case when v_avg > 0 and v_last is not null then round((v_last - v_avg) * 100 / v_avg, 1) end,
    'jump', coalesce(v_avg > 0 and jsonb_array_length(v_pay) >= 3 and v_last > v_avg * 1.25, false),
    'year_total', (select coalesce(sum(e.amount), 0) from hri.expenses e
                    where e.bill_id = v_b.id and e.created_at >= (hri.mny_today(p_org) - 365)::timestamp at time zone v_tz));
end $$;

-- ───────────────────────── Employees ─────────────────────────
-- p_employee = { id?, name, phone?, job?, start_date, pay_kind (monthly|daily), amount, pay_day?, user_id?, left_on?, note?, first_month? }
create or replace function public.upsert_employee(p_org uuid, p_employee jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'staff.manage', true);
  v_id     uuid := coalesce(nullif(p_employee->>'id', '')::uuid, gen_random_uuid());
  v_name   text := trim(coalesce(p_employee->>'name', ''));
  v_kind   text := coalesce(p_employee->>'pay_kind', '');
  v_amount numeric := round((p_employee->>'amount')::numeric, 2);
  v_day    integer := coalesce(nullif(p_employee->>'pay_day', '')::integer, 30);
  v_start  date := nullif(p_employee->>'start_date', '')::date;
  v_left   date := nullif(p_employee->>'left_on', '')::date;
  v_user   uuid := nullif(p_employee->>'user_id', '')::uuid;
  v_first  date := nullif(p_employee->>'first_month', '')::date;
  v_today  date := hri.mny_today(p_org);
  v_old    hri.employees;
  v_new    boolean;
begin
  if length(v_name) < 2 or length(v_name) > 80 then perform hri.fail('name_required'); end if;
  if v_kind not in ('monthly', 'daily') then perform hri.fail('bad_value', jsonb_build_object('field', 'pay_kind')); end if;
  if v_amount is null or v_amount <= 0 then perform hri.fail('bad_amount'); end if;
  if v_day not between 1 and 31 then perform hri.fail('bad_value', jsonb_build_object('field', 'pay_day')); end if;
  if v_start is null or v_start > v_today + 62 then perform hri.fail('bad_date'); end if;
  if v_left is not null and (v_left < v_start or v_left > v_today) then perform hri.fail('bad_date'); end if;
  if v_user is not null and not exists (select 1 from hri.memberships where org_id = p_org and user_id = v_user) then perform hri.fail('member_not_found'); end if;
  select * into v_old from hri.employees where id = v_id for update;
  v_new := not found;
  if not v_new and v_old.org_id <> p_org then perform hri.fail('employee_not_found'); end if;
  if v_new then
    -- Accounts start this month, or the month the person starts; an earlier month only when asked (taking over a paper book).
    v_first := hri.mny_month(coalesce(v_first, greatest(v_start, hri.mny_month(v_today))));
    if v_first < hri.mny_month(v_start) then v_first := hri.mny_month(v_start); end if;
    if v_first < hri.mny_add_months(v_today, -24) then perform hri.fail('bad_date'); end if;
    insert into hri.employees (id, org_id, name, phone, job, start_date, pay_kind, amount, pay_day, first_month, left_on, user_id, note, created_by)
    values (v_id, p_org, v_name, nullif(trim(p_employee->>'phone'), ''), nullif(trim(p_employee->>'job'), ''), v_start, v_kind, v_amount, v_day,
            v_first, v_left, v_user, nullif(trim(p_employee->>'note'), ''), v_m.user_id);
  else
    update hri.employees set name = v_name, phone = nullif(trim(p_employee->>'phone'), ''), job = nullif(trim(p_employee->>'job'), ''),
                             start_date = v_start, pay_kind = v_kind, amount = v_amount, pay_day = v_day, left_on = v_left, user_id = v_user,
                             note = nullif(trim(p_employee->>'note'), '')
     where id = v_id;
  end if;
  perform hri.audit(p_org, 'employee.saved', 'employee', v_id, jsonb_build_object('name', v_name, 'left', v_left is not null));
  return jsonb_build_object('id', v_id, 'created', v_new);
end $$;

-- The first month that is not settled yet.
create or replace function hri.staff_open_month(p_e hri.employees) returns date
language sql stable as $$
  select coalesce((select hri.mny_add_months(max(sm.month), 1) from hri.staff_months sm where sm.employee_id = p_e.id), p_e.first_month)
$$;

-- One employee's month.
--   base        the month's salary (a part of it for the month of arrival or departure), or days worked × the day's wage
--   net         base − unpaid absences + bonuses − deductions − advances − what was carried over from the month before
--   rest        what is left to pay (never below zero) · carry_out: what was taken beyond the month, counted next month
create or replace function hri.staff_month(p_e hri.employees, p_month date, p_today date) returns jsonb
language plpgsql stable as $$
declare
  v_month  date := hri.mny_month(p_month);
  v_days   integer := hri.mny_month_days(p_month);
  v_end    date := hri.mny_month(p_month) + (hri.mny_month_days(p_month) - 1);
  v_sm     hri.staff_months;
  v_worked integer;
  v_base   numeric := 0;
  v_absd   numeric;
  v_abs    numeric := 0;
  v_daysw  numeric;
  v_bonus  numeric;
  v_ded    numeric;
  v_adv    numeric;
  v_carry  numeric;
  v_net    numeric;
  v_due    date;
begin
  select * into v_sm from hri.staff_months where employee_id = p_e.id and month = v_month;
  if found then
    return v_sm.data || jsonb_build_object('settled', true, 'settled_at', v_sm.settled_at, 'paid', v_sm.paid, 'rest', 0,
                                           'carry_out', v_sm.carry, 'entry_id', v_sm.entry_id, 'is_due', false,
                                           'settled_by_name', (select full_name from hri.profiles where user_id = v_sm.settled_by));
  end if;
  select coalesce(sum(qty) filter (where kind = 'absence' and unpaid), 0), coalesce(sum(qty) filter (where kind = 'days'), 0),
         coalesce(sum(amount) filter (where kind = 'bonus'), 0), coalesce(sum(amount) filter (where kind = 'deduction'), 0),
         coalesce(sum(amount) filter (where kind = 'advance'), 0)
    into v_absd, v_daysw, v_bonus, v_ded, v_adv
    from hri.staff_entries where employee_id = p_e.id and month = v_month and cancelled_at is null;
  if p_e.pay_kind = 'monthly' then
    v_worked := greatest(least(coalesce(p_e.left_on, v_end), v_end) - greatest(p_e.start_date, v_month) + 1, 0);
    v_base := round(p_e.amount * v_worked / v_days, 2);
    -- One day off without pay = the month's salary divided by 26 working days.
    v_abs := least(round(v_absd * p_e.amount / 26, 2), v_base);
  else
    v_base := round(v_daysw * p_e.amount, 2);
  end if;
  v_carry := coalesce((select carry from hri.staff_months where employee_id = p_e.id and month = hri.mny_add_months(v_month, -1)), 0);
  v_net := v_base - v_abs + v_bonus - v_ded - v_adv - v_carry;
  v_due := case when p_e.pay_day > 15 then hri.mny_day_in_month(v_month, p_e.pay_day)
                else hri.mny_day_in_month(hri.mny_add_months(v_month, 1), p_e.pay_day) end;
  return jsonb_build_object(
    'month', v_month, 'settled', false, 'pay_kind', p_e.pay_kind, 'rate', p_e.amount,
    'base', v_base, 'month_days', v_days, 'worked_days', v_worked, 'days_worked', v_daysw,
    'absence_days', v_absd, 'absence_amount', v_abs, 'bonuses', v_bonus, 'deductions', v_ded, 'advances', v_adv,
    'carry_in', v_carry, 'net', v_net, 'paid', 0, 'rest', greatest(v_net, 0), 'carry_out', greatest(-v_net, 0),
    'due_on', v_due, 'is_due', v_due <= p_today and v_net > 0);
end $$;

-- The months an entry or a payment may go to: from the first open month to the current one.
create or replace function hri.staff_check_month(p_e hri.employees, p_month date, p_today date) returns void
language plpgsql stable as $$
declare
  v_open date := hri.staff_open_month(p_e);
begin
  if exists (select 1 from hri.staff_months where employee_id = p_e.id and month = p_month) then
    perform hri.fail('month_settled', jsonb_build_object('month', p_month));
  end if;
  if p_e.left_on is not null and p_month > hri.mny_month(p_e.left_on) then perform hri.fail('employee_left'); end if;
  if p_month < p_e.first_month or p_month > greatest(hri.mny_month(p_today), v_open) then
    perform hri.fail('bad_month', jsonb_build_object('month', p_month));
  end if;
end $$;

-- p_entry = { client_uuid, employee_id, kind, amount?, qty?, unpaid?, month? (YYYY-MM-01), method?, session_id?, date?, note? }
--   advance:   amount; the money is an expense of category 'salary', and leaves the till when paid from it
--   bonus, deduction: amount · absence: qty days (monthly salaries; unpaid = true takes them off the salary)
--   days: qty days worked (daily wages) · month: the current month when absent
create or replace function public.staff_entry(p_org uuid, p_entry jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'staff.manage', true);
  v_client uuid := nullif(p_entry->>'client_uuid', '')::uuid;
  v_kind   text := coalesce(p_entry->>'kind', '');
  v_amount numeric := round(coalesce(nullif(p_entry->>'amount', '')::numeric, 0), 2);
  v_qty    numeric := round(coalesce(nullif(p_entry->>'qty', '')::numeric, 0), 2);
  v_today  date := hri.mny_today(p_org);
  v_date   date := coalesce(nullif(p_entry->>'date', '')::date, v_today);
  v_e      hri.employees;
  v_old    hri.staff_entries;
  v_month  date;
  v_x      jsonb;
  v_exp    uuid;
  v_id     uuid;
  v_method text;
  v_sess   uuid;
begin
  if v_client is null then perform hri.fail('client_uuid_required'); end if;
  select * into v_old from hri.staff_entries where org_id = p_org and client_uuid = v_client;
  if found then
    return jsonb_build_object('id', v_old.id, 'expense_id', v_old.expense_id, 'month', v_old.month, 'duplicate', true);
  end if;
  select * into v_e from hri.employees where id = nullif(p_entry->>'employee_id', '')::uuid and org_id = p_org for update;
  if not found then perform hri.fail('employee_not_found'); end if;
  if v_kind not in ('advance', 'bonus', 'deduction', 'absence', 'days') then perform hri.fail('bad_value', jsonb_build_object('field', 'kind')); end if;
  if v_date > v_today or v_date < v_today - 730 then perform hri.fail('bad_date'); end if;
  -- With no month given: the current month, or the first open one when the current month is already settled.
  v_month := coalesce(hri.mny_month(nullif(p_entry->>'month', '')::date),
                      least(greatest(hri.staff_open_month(v_e), hri.mny_month(v_today)), coalesce(hri.mny_month(v_e.left_on), 'infinity'::date)));
  perform hri.staff_check_month(v_e, v_month, v_today);
  if v_kind in ('advance', 'bonus', 'deduction') then
    if v_amount <= 0 then perform hri.fail('bad_amount'); end if;
    v_qty := 0;
  elsif v_kind = 'absence' then
    if v_e.pay_kind <> 'monthly' then perform hri.fail('entry_not_for_pay_kind'); end if;
    if v_qty <= 0 or v_qty > 31 then perform hri.fail('bad_quantity'); end if;
    v_amount := 0;
  else
    if v_e.pay_kind <> 'daily' then perform hri.fail('entry_not_for_pay_kind'); end if;
    if v_qty <= 0 or v_qty + (select coalesce(sum(qty), 0) from hri.staff_entries
                                where employee_id = v_e.id and month = v_month and kind = 'days' and cancelled_at is null) > hri.mny_month_days(v_month) then
      perform hri.fail('bad_quantity');
    end if;
    v_amount := 0;
  end if;
  if v_kind = 'advance' then
    v_x := hri.add_expense(p_org, jsonb_build_object(
      'category', 'salary', 'amount', v_amount, 'note', p_entry->>'note', 'session_id', p_entry->>'session_id', 'method', p_entry->>'method',
      'date', p_entry->>'date', 'client_uuid', v_client, 'employee_id', v_e.id, 'cash_kind', 'salary'));
    v_exp := (v_x->>'id')::uuid;
    select method, cash_session_id into v_method, v_sess from hri.expenses where id = v_exp;
  end if;
  insert into hri.staff_entries (org_id, employee_id, client_uuid, kind, month, amount, qty, unpaid, method, cash_session_id, expense_id, note, created_by, created_at)
  values (p_org, v_e.id, v_client, v_kind, v_month, v_amount, v_qty, coalesce((p_entry->>'unpaid')::boolean, true), v_method, v_sess, v_exp,
          nullif(trim(p_entry->>'note'), ''), v_m.user_id, hri.mny_at(p_org, v_date))
  returning id into v_id;
  perform hri.audit(p_org, 'staff.entry', 'employee', v_e.id,
    jsonb_build_object('name', v_e.name, 'kind', v_kind, 'amount', v_amount, 'days', v_qty, 'month', v_month));
  return jsonb_build_object('id', v_id, 'expense_id', v_exp, 'month', v_month, 'duplicate', false);
end $$;

-- p_payment = { client_uuid, employee_id, month? (the first open month when absent), method?, session_id?, date?, note? }
-- Pays what is left of the month in one step and closes the month. Months are settled in order, each one once.
-- When the employee took more than the month's salary, nothing is paid and the difference is carried to the next month.
create or replace function public.pay_salary(p_org uuid, p_payment jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'staff.manage', true);
  v_client uuid := nullif(p_payment->>'client_uuid', '')::uuid;
  v_today  date := hri.mny_today(p_org);
  v_e      hri.employees;
  v_sm     hri.staff_months;
  v_open   date;
  v_month  date;
  v_data   jsonb;
  v_rest   numeric;
  v_carry  numeric;
  v_x      jsonb;
  v_exp    uuid;
  v_entry  uuid;
  v_method text;
  v_sess   uuid;
begin
  if v_client is null then perform hri.fail('client_uuid_required'); end if;
  select * into v_sm from hri.staff_months where org_id = p_org and client_uuid = v_client;
  if found then
    return jsonb_build_object('employee_id', v_sm.employee_id, 'month', v_sm.month, 'paid', v_sm.paid, 'carry', v_sm.carry,
                              'entry_id', v_sm.entry_id, 'settled', true, 'duplicate', true);
  end if;
  select * into v_e from hri.employees where id = nullif(p_payment->>'employee_id', '')::uuid and org_id = p_org for update;
  if not found then perform hri.fail('employee_not_found'); end if;
  v_open := hri.staff_open_month(v_e);
  v_month := coalesce(hri.mny_month(nullif(p_payment->>'month', '')::date), v_open);
  if exists (select 1 from hri.staff_months where employee_id = v_e.id and month = v_month) then
    perform hri.fail('month_settled', jsonb_build_object('month', v_month));
  end if;
  if v_e.left_on is not null and v_month > hri.mny_month(v_e.left_on) then perform hri.fail('employee_left'); end if;
  if v_month < v_e.first_month or v_month > hri.mny_month(v_today) then perform hri.fail('bad_month', jsonb_build_object('month', v_month)); end if;
  if v_month > v_open then perform hri.fail('previous_month_open', jsonb_build_object('month', v_open)); end if;
  v_data := hri.staff_month(v_e, v_month, v_today);
  v_rest := (v_data->>'rest')::numeric;
  v_carry := (v_data->>'carry_out')::numeric;
  if v_rest > 0 then
    v_x := hri.add_expense(p_org, jsonb_build_object(
      'category', 'salary', 'amount', v_rest, 'note', p_payment->>'note', 'session_id', p_payment->>'session_id', 'method', p_payment->>'method',
      'date', p_payment->>'date', 'client_uuid', v_client, 'employee_id', v_e.id, 'cash_kind', 'salary'));
    v_exp := (v_x->>'id')::uuid;
    select method, cash_session_id into v_method, v_sess from hri.expenses where id = v_exp;
    insert into hri.staff_entries (org_id, employee_id, client_uuid, kind, month, amount, method, cash_session_id, expense_id, note, created_by, created_at)
    values (p_org, v_e.id, v_client, 'salary', v_month, v_rest, v_method, v_sess, v_exp, nullif(trim(p_payment->>'note'), ''), v_m.user_id,
            (select created_at from hri.expenses where id = v_exp))
    returning id into v_entry;
  end if;
  insert into hri.staff_months (org_id, employee_id, month, data, paid, carry, entry_id, client_uuid, settled_by, settled_at)
  values (p_org, v_e.id, v_month, v_data || jsonb_build_object('method', v_method), v_rest, v_carry, v_entry, v_client, v_m.user_id,
          coalesce((select created_at from hri.expenses where id = v_exp), now()));
  perform hri.audit(p_org, 'salary.paid', 'employee', v_e.id,
    jsonb_build_object('name', v_e.name, 'month', v_month, 'amount', v_rest, 'carry', v_carry));
  return jsonb_build_object('employee_id', v_e.id, 'month', v_month, 'paid', v_rest, 'carry', v_carry, 'entry_id', v_entry,
                            'expense_id', v_exp, 'settled', true, 'duplicate', false);
end $$;

-- Cancels an advance, a bonus, a deduction, an absence or days worked, with a reason, while its month is open.
-- The same day: whoever may manage the staff. Later: the owner only.
create or replace function public.cancel_staff_entry(p_org uuid, p_entry uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'staff.manage', true);
  v_t    hri.staff_entries;
  v_x    hri.expenses;
  v_back boolean := false;
begin
  select * into v_t from hri.staff_entries where id = p_entry and org_id = p_org for update;
  if not found then perform hri.fail('entry_not_found'); end if;
  if v_t.cancelled_at is not null then perform hri.fail('already_cancelled'); end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then perform hri.fail('reason_required'); end if;
  if exists (select 1 from hri.staff_months where employee_id = v_t.employee_id and month = v_t.month) then
    perform hri.fail('month_settled', jsonb_build_object('month', v_t.month));
  end if;
  if v_m.role <> 'owner' and v_t.entered_at < hri.day_start(p_org) then perform hri.fail('owner_only_after_day'); end if;
  update hri.staff_entries set cancelled_at = now(), cancelled_by = v_m.user_id, cancel_reason = trim(p_reason) where id = v_t.id;
  if v_t.expense_id is not null then
    select * into v_x from hri.expenses where id = v_t.expense_id for update;
    if found then v_back := hri.drop_expense(p_org, v_x, trim(p_reason)); end if;
  end if;
  perform hri.audit(p_org, 'staff.entry_cancelled', 'employee', v_t.employee_id,
    jsonb_build_object('name', (select name from hri.employees where id = v_t.employee_id), 'kind', v_t.kind, 'amount', v_t.amount,
                       'reason', trim(p_reason), 'cash_back', v_back));
  return jsonb_build_object('id', v_t.id, 'cash_back', v_back);
end $$;

-- Opens a settled month again (a payment made by mistake), with a reason. Only the last settled month can be opened.
create or replace function public.reopen_salary_month(p_org uuid, p_employee uuid, p_month date, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'staff.manage', true);
  v_sm   hri.staff_months;
  v_x    hri.expenses;
  v_back boolean := false;
begin
  select * into v_sm from hri.staff_months where org_id = p_org and employee_id = p_employee and month = hri.mny_month(p_month) for update;
  if not found then perform hri.fail('month_not_settled'); end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then perform hri.fail('reason_required'); end if;
  if exists (select 1 from hri.staff_months where employee_id = p_employee and month > v_sm.month) then
    perform hri.fail('later_month_settled');
  end if;
  if v_m.role <> 'owner' and v_sm.settled_at < hri.day_start(p_org) then perform hri.fail('owner_only_after_day'); end if;
  if v_sm.entry_id is not null then
    update hri.staff_entries set cancelled_at = now(), cancelled_by = v_m.user_id, cancel_reason = trim(p_reason) where id = v_sm.entry_id;
    select e.* into v_x from hri.expenses e join hri.staff_entries t on t.expense_id = e.id where t.id = v_sm.entry_id for update of e;
    if found then v_back := hri.drop_expense(p_org, v_x, trim(p_reason)); end if;
  end if;
  delete from hri.staff_months where employee_id = p_employee and month = v_sm.month;
  perform hri.audit(p_org, 'salary.reopened', 'employee', p_employee,
    jsonb_build_object('name', (select name from hri.employees where id = p_employee), 'month', v_sm.month, 'amount', v_sm.paid,
                       'reason', trim(p_reason), 'cash_back', v_back));
  return jsonb_build_object('month', v_sm.month, 'cash_back', v_back);
end $$;

create or replace function hri.employee_json(p_e hri.employees) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'id', p_e.id, 'name', p_e.name, 'phone', p_e.phone, 'job', p_e.job, 'start_date', p_e.start_date, 'pay_kind', p_e.pay_kind,
    'amount', p_e.amount, 'pay_day', p_e.pay_day, 'first_month', p_e.first_month, 'left_on', p_e.left_on, 'active', p_e.left_on is null,
    'user_id', p_e.user_id, 'user_name', (select full_name from hri.profiles where user_id = p_e.user_id), 'note', p_e.note,
    'open_month', hri.staff_open_month(p_e))
$$;

-- The employees with one month's figures each (the current month when none is given).
create or replace function public.list_staff(p_org uuid, p_month date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'staff.manage');
  v_today date := hri.mny_today(p_org);
  v_cur   date := hri.mny_month(v_today);
  v_month date := coalesce(hri.mny_month(p_month), v_cur);
  v_list  jsonb;
begin
  select coalesce(jsonb_agg(x.j order by x.gone, x.name), '[]'::jsonb) into v_list from (
    select e.left_on is not null as gone, e.name,
           hri.employee_json(e) || jsonb_build_object(
             'month', case when v_month >= e.first_month and v_month <= v_cur
                                and (e.left_on is null or v_month <= hri.mny_month(e.left_on))
                           then hri.staff_month(e, v_month, v_today) end,
             'late', hri.staff_open_month(e) < v_month
                     and (e.left_on is null or hri.staff_open_month(e) <= hri.mny_month(e.left_on))) as j
      from hri.employees e where e.org_id = p_org) x;
  return jsonb_build_object(
    'month', v_month, 'current_month', v_cur, 'today', v_today,
    'employees', v_list,
    'totals', (
      select jsonb_build_object(
        'base', coalesce(sum((j->'month'->>'base')::numeric), 0),
        'advances', coalesce(sum((j->'month'->>'advances')::numeric), 0),
        'paid', coalesce(sum((j->'month'->>'paid')::numeric), 0),
        'rest', coalesce(sum((j->'month'->>'rest')::numeric), 0),
        'open', count(*) filter (where (j->'month'->>'settled') = 'false'),
        'settled', count(*) filter (where (j->'month'->>'settled') = 'true'))
        from jsonb_array_elements(v_list) as t(j) where j->'month' <> 'null'::jsonb),
    'team', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'full_name', coalesce(nullif(p.full_name, ''), u.email)) order by m.created_at)
        from hri.memberships m join auth.users u on u.id = m.user_id left join hri.profiles p on p.user_id = m.user_id
       where m.org_id = p_org and m.is_active), '[]'::jsonb)
  );
end $$;

-- One employee over time: the last months and every entry, cancelled ones included.
create or replace function public.employee_statement(p_org uuid, p_employee uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'staff.manage');
  v_e      hri.employees;
  v_today  date := hri.mny_today(p_org);
  v_tz     text := (select timezone from hri.organizations where id = p_org);
  v_last   date;
  v_mo     date;
  v_months jsonb := '[]'::jsonb;
  v_n      integer := 0;
  v_day0   timestamptz := hri.day_start(p_org);
begin
  select * into v_e from hri.employees where id = p_employee and org_id = p_org;
  if not found then perform hri.fail('employee_not_found'); end if;
  v_last := hri.mny_month(v_today);
  if v_e.left_on is not null and hri.mny_month(v_e.left_on) < v_last then v_last := hri.mny_month(v_e.left_on); end if;
  v_mo := v_last;
  while v_mo >= v_e.first_month and v_n < 12 loop
    v_months := v_months || jsonb_build_array(hri.staff_month(v_e, v_mo, v_today));
    v_mo := hri.mny_add_months(v_mo, -1);
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object(
    'employee', hri.employee_json(v_e),
    'today', v_today, 'current_month', hri.mny_month(v_today),
    'months', v_months,
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'kind', t.kind, 'month', t.month, 'amount', t.amount, 'qty', t.qty, 'unpaid', t.unpaid, 'method', t.method,
               'date', (t.created_at at time zone v_tz)::date, 'note', t.note,
               'by_name', (select full_name from hri.profiles where user_id = t.created_by),
               'cancelled', t.cancelled_at is not null, 'cancel_reason', t.cancel_reason,
               'can_cancel', t.cancelled_at is null and t.kind <> 'salary'
                             and not exists (select 1 from hri.staff_months sm where sm.employee_id = t.employee_id and sm.month = t.month)
                             and (v_m.role = 'owner' or t.entered_at >= v_day0))
               order by t.created_at desc, t.id)
        from (select * from hri.staff_entries s where s.employee_id = v_e.id order by s.created_at desc limit 200) t), '[]'::jsonb),
    'total_paid', (select coalesce(sum(x.amount), 0) from hri.expenses x where x.employee_id = v_e.id)
  );
end $$;

-- What a payment receipt shows for a settled month.
create or replace function public.salary_receipt(p_org uuid, p_employee uuid, p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m   hri.memberships := hri.require(p_org, 'staff.manage');
  v_e   hri.employees;
  v_sm  hri.staff_months;
  v_tz  text := (select timezone from hri.organizations where id = p_org);
begin
  select * into v_e from hri.employees where id = p_employee and org_id = p_org;
  if not found then perform hri.fail('employee_not_found'); end if;
  select * into v_sm from hri.staff_months where employee_id = v_e.id and month = hri.mny_month(p_month);
  if not found then perform hri.fail('month_not_settled'); end if;
  return jsonb_build_object(
    'shop', (select jsonb_build_object('name', o.name, 'city', o.city, 'phone', o.phone, 'address', o.address) from hri.organizations o where o.id = p_org),
    'employee', jsonb_build_object('name', v_e.name, 'job', v_e.job, 'pay_kind', v_e.pay_kind),
    'month', hri.staff_month(v_e, v_sm.month, hri.mny_today(p_org)),
    'paid', v_sm.paid, 'carry', v_sm.carry, 'method', v_sm.data->>'method',
    'paid_on', (v_sm.settled_at at time zone v_tz)::date,
    'paid_by_name', (select full_name from hri.profiles where user_id = v_sm.settled_by),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object('kind', t.kind, 'amount', t.amount, 'qty', t.qty, 'unpaid', t.unpaid,
                                          'date', (t.created_at at time zone v_tz)::date) order by t.created_at, t.id)
        from hri.staff_entries t
       where t.employee_id = v_e.id and t.month = v_sm.month and t.cancelled_at is null and t.kind <> 'salary'), '[]'::jsonb)
  );
end $$;

-- ───────────────────────── What is due (read by the reports and the dashboard) ─────────────────────────
-- No access check: the caller has made its own.
create or replace function hri.charges_due_data(p_org uuid) returns jsonb
language plpgsql stable as $$
declare
  v_today  date := hri.mny_today(p_org);
  v_cur    date := hri.mny_month(v_today);
  v_bills  boolean := hri.has_module(p_org, 'charges');
  v_staff  boolean := hri.has_module(p_org, 'staff');
  v_count  integer := 0;
  v_amount numeric := 0;
  v_sum    numeric;
  v_mo     date;
  v_last   date;
  v_d      jsonb;
  v_n      integer;
  e        hri.employees;
begin
  if v_staff then
    for e in select * from hri.employees where org_id = p_org loop
      v_sum := 0;
      v_mo := hri.staff_open_month(e);
      v_last := least(v_cur, coalesce(hri.mny_month(e.left_on), v_cur));
      v_n := 0;
      while v_mo <= v_last and v_n < 36 loop
        v_d := hri.staff_month(e, v_mo, v_today);
        if (v_d->>'is_due')::boolean then v_sum := v_sum + (v_d->>'rest')::numeric; end if;
        v_mo := hri.mny_add_months(v_mo, 1);
        v_n := v_n + 1;
      end loop;
      if v_sum > 0 then
        v_count := v_count + 1;
        v_amount := v_amount + v_sum;
      end if;
    end loop;
  end if;
  return jsonb_build_object(
    'bills_overdue', (select jsonb_build_object('count', count(*), 'amount', coalesce(sum(amount), 0)) from hri.bills
                       where org_id = p_org and status = 'active' and next_due < v_today and v_bills),
    'bills_week', (select jsonb_build_object('count', count(*), 'amount', coalesce(sum(amount), 0)) from hri.bills
                    where org_id = p_org and status = 'active' and next_due between v_today and v_today + 7 and v_bills),
    'salaries_due', jsonb_build_object('count', v_count, 'amount', v_amount));
end $$;

-- ───────────────────────── The till's day ─────────────────────────
-- Same report as before, plus: the expenses paid from the drawer by category, and the advances and
-- salaries paid from it on a line of their own. The cash expected is still the float plus every movement.
create or replace function hri.session_report(p_session uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'session_id', s.id,
    'register_id', s.register_id,
    'register_name', r.name,
    'store_name', st.name,
    'status', s.status,
    'z_no', s.z_no,
    'opened_by', s.opened_by,
    'opened_by_name', (select full_name from hri.profiles where user_id = s.opened_by),
    'opened_at', s.opened_at,
    'closed_by_name', (select full_name from hri.profiles where user_id = s.closed_by),
    'closed_at', s.closed_at,
    'opening_float', s.opening_float,
    'tickets', (select count(*) from hri.sales x where x.cash_session_id = s.id and x.status = 'completed'),
    'voided', (select count(*) from hri.sales x where x.cash_session_id = s.id and x.status = 'voided'),
    'sales_total', (select coalesce(sum(total), 0) from hri.sales x where x.cash_session_id = s.id and x.status = 'completed'),
    'discounts', (select coalesce(sum(discount_total), 0) from hri.sales x where x.cash_session_id = s.id and x.status = 'completed'),
    'credit_given', (select coalesce(sum(credit_amount), 0) from hri.sales x where x.cash_session_id = s.id and x.status = 'completed'),
    'sales_by_method', (
      select coalesce(jsonb_object_agg(m.method, m.amount), '{}'::jsonb) from (
        select sp.method, sum(sp.amount) as amount
          from hri.sale_payments sp join hri.sales x on x.id = sp.sale_id
         where x.cash_session_id = s.id and x.status = 'completed'
         group by sp.method) m),
    'debt_payments', (select coalesce(sum(amount), 0) from hri.customer_payments cp where cp.cash_session_id = s.id),
    'debt_payments_by_method', (
      select coalesce(jsonb_object_agg(m.method, m.amount), '{}'::jsonb) from (
        select cp.method, sum(cp.amount) as amount from hri.customer_payments cp
         where cp.cash_session_id = s.id group by cp.method) m),
    'returns_total', (select coalesce(sum(total), 0) from hri.sale_returns sr where sr.cash_session_id = s.id),
    'cash_refunds', (select coalesce(-sum(amount), 0) from hri.cash_movements cm where cm.cash_session_id = s.id and cm.kind = 'refund'),
    'cash_in', (select coalesce(sum(amount), 0) from hri.cash_movements cm where cm.cash_session_id = s.id and cm.kind = 'cash_in'),
    'cash_out', (select coalesce(-sum(amount), 0) from hri.cash_movements cm where cm.cash_session_id = s.id and cm.kind in ('cash_out', 'supplier_payment')),
    'expenses', (select coalesce(-sum(amount), 0) from hri.cash_movements cm where cm.cash_session_id = s.id and cm.kind = 'expense'),
    'expenses_by_category', (
      select coalesce(jsonb_object_agg(c.category, c.amount), '{}'::jsonb) from (
        select coalesce(e.category, x.category, 'other') as category, -sum(cm.amount) as amount
          from hri.cash_movements cm
          left join hri.expenses e on e.id = cm.ref_id
          left join hri.expenses_cancelled x on x.id = cm.ref_id
         where cm.cash_session_id = s.id and cm.kind = 'expense'
         group by 1 having sum(cm.amount) <> 0) c),
    'salaries', (select coalesce(-sum(amount), 0) from hri.cash_movements cm where cm.cash_session_id = s.id and cm.kind = 'salary'),
    'expected_cash', s.opening_float + (select coalesce(sum(amount), 0) from hri.cash_movements cm where cm.cash_session_id = s.id),
    'counted_cash', s.counted_cash,
    'difference', s.difference,
    'note', s.note)
  from hri.cash_sessions s
  join hri.registers r on r.id = s.register_id
  join hri.stores st on st.id = s.store_id
  where s.id = p_session
$$;
