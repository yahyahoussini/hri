-- HRI · 08.40 · The credit notebook, second round
--   1. Receipts for payments: each payment gets its own number (RC-000123) and can be printed again.
--   2. The statement of account over a period: opening balance, every movement, closing balance.
--   3. Reminders: who was reminded, when, by whom, in which tone; a second one the same day needs a confirmation.
--   4. The collecting round: debtors by oldest debt, debt split by age, cheques and effets due this week.
--   5. Effets (lettres de change, LCN) from customers next to cheques: the same life as a cheque.
--   6. A payment by cheque, effet, transfer or card needs no open till; only cash goes into a drawer.
-- Rights stay in the database: customers.view to read an account, payments.collect to take a payment or remind.

-- ───────────────────────── Tables ─────────────────────────
-- The language the customer reads (French or Arabic); empty = the shop's own.
alter table hri.customers add column if not exists lang text check (lang in ('fr', 'ar'));

alter table hri.customer_payments add column if not exists receipt_no integer;

create table if not exists hri.receipt_counters (
  org_id   uuid primary key references hri.organizations (id) on delete cascade,
  next_no  integer not null default 1
);

-- Payments made before this round get their numbers in the order they were taken.
with n as (select id, row_number() over (partition by org_id order by created_at, id) as no from hri.customer_payments)
update hri.customer_payments p set receipt_no = n.no from n where n.id = p.id and p.receipt_no is null;
insert into hri.receipt_counters (org_id, next_no)
select org_id, max(receipt_no) + 1 from hri.customer_payments group by org_id
on conflict (org_id) do update set next_no = greatest(hri.receipt_counters.next_no, excluded.next_no);
create unique index if not exists customer_payments_receipt on hri.customer_payments (org_id, receipt_no);

create table if not exists hri.customer_reminders (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references hri.organizations (id) on delete cascade,
  customer_id  uuid not null references hri.customers (id) on delete cascade,
  tone         text not null check (tone in ('gentle', 'firm')),
  lang         text not null check (lang in ('fr', 'ar')),
  channel      text not null check (channel in ('whatsapp', 'copy')),
  balance      numeric(14,2) not null,
  created_by   uuid not null,
  created_at   timestamptz not null default now()
);
create index if not exists customer_reminders_customer on hri.customer_reminders (customer_id, created_at desc);
alter table hri.receipt_counters enable row level security;
alter table hri.customer_reminders enable row level security;

-- ───────────────────────── Helpers (not callable by the app) ─────────────────────────
create or replace function hri.next_receipt_no(p_org uuid) returns integer
language plpgsql as $$
declare v integer;
begin
  insert into hri.receipt_counters as rc (org_id, next_no) values (p_org, 2)
  on conflict (org_id) do update set next_no = rc.next_no + 1
  returning next_no - 1 into v;
  return v;
end $$;

create or replace function hri.receipt_code(p_no integer) returns text
language sql immutable as $$ select 'RC-' || lpad(coalesce(p_no, 0)::text, 6, '0') $$;

-- The language a message to this customer is written in: theirs, or the shop's (French when the shop reads English).
create or replace function hri.customer_lang(p_org uuid, p_customer uuid) returns text
language sql stable as $$
  select coalesce(c.lang, case when o.default_lang = 'ar' then 'ar' else 'fr' end)
    from hri.customers c join hri.organizations o on o.id = c.org_id
   where c.id = p_customer and c.org_id = p_org
$$;

-- The day the unpaid debt with no ticket behind it (the paper book, a correction) was first written, on the shop's calendar.
create or replace function hri.opening_due_day(p_org uuid, p_customer uuid) returns date
language sql stable as $$
  select case when c.opening_due > 0 then coalesce(
      (select (min(l.created_at) at time zone o.timezone)::date from hri.customer_ledger l
        where l.customer_id = c.id and (l.kind = 'opening' or (l.kind = 'adjustment' and l.amount > 0))),
      (c.created_at at time zone o.timezone)::date) end
    from hri.customers c join hri.organizations o on o.id = c.org_id
   where c.id = p_customer and c.org_id = p_org
$$;

-- The day the oldest unpaid debt of a customer was made, on the shop's calendar (null when nothing is owed).
create or replace function hri.customer_oldest_due(p_org uuid, p_customer uuid) returns date
language sql stable as $$
  select least(
    (select (min(s.created_at) at time zone o.timezone)::date from hri.sales s
      where s.customer_id = c.id and s.status = 'completed' and s.due_remaining > 0),
    hri.opening_due_day(p_org, c.id))
    from hri.customers c join hri.organizations o on o.id = c.org_id
   where c.id = p_customer and c.org_id = p_org and c.balance > 0
$$;

-- The last reminder sent to a customer: when, by whom, in which tone.
create or replace function hri.last_reminder(p_customer uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object('at', r.created_at, 'tone', r.tone, 'channel', r.channel,
           'by_name', (select full_name from hri.profiles where user_id = r.created_by))
    from hri.customer_reminders r where r.customer_id = p_customer order by r.created_at desc limit 1
$$;

-- A payment as its receipt shows it. "cleared" = the tickets (or the old debt) it paid.
create or replace function hri.payment_receipt_data(p_org uuid, p_payment uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'payment_id', p.id,
    'receipt_no', p.receipt_no,
    'receipt_code', hri.receipt_code(p.receipt_no),
    'created_at', p.created_at,
    'status', p.status,
    'customer', jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone, 'city', c.city, 'lang', c.lang),
    'lang', hri.customer_lang(p_org, c.id),
    'amount', p.amount,
    'method', case when ch.kind = 'effet' then 'effet' else p.method end,
    'cheque', case when ch.id is not null then jsonb_build_object('kind', ch.kind, 'number', ch.number, 'bank', ch.bank,
                'due_date', ch.due_date, 'status', ch.status) end,
    'balance_before', l.balance_after - l.amount,
    'balance_after', l.balance_after,
    'note', p.note,
    'received_by_name', (select full_name from hri.profiles where user_id = p.received_by),
    'cleared', coalesce((
      select jsonb_agg(jsonb_build_object('ticket_code', s.ticket_code, 'sale_date', s.created_at, 'amount', a.amount) order by a.id)
        from hri.payment_allocations a left join hri.sales s on s.id = a.sale_id where a.payment_id = p.id), '[]'::jsonb))
    from hri.customer_payments p
    join hri.customers c on c.id = p.customer_id
    left join hri.cheques ch on ch.id = p.cheque_id
    left join lateral (select x.amount, x.balance_after from hri.customer_ledger x
                        where x.ref_type = 'customer_payment' and x.ref_id = p.id and x.kind = 'payment' order by x.id limit 1) l on true
   where p.id = p_payment and p.org_id = p_org
$$;

-- ───────────────────────── Customers ─────────────────────────
-- As before, with the customer's language.
create or replace function public.upsert_customer(p_org uuid, p_customer jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id      uuid := (p_customer->>'id')::uuid;
  v_m       hri.memberships;
  v_manage  boolean;
  v_level   text := coalesce(p_customer->>'price_level', 'detail');
  v_limit   numeric := coalesce((p_customer->>'credit_limit')::numeric, 0);
  v_opening numeric := coalesce((p_customer->>'opening_balance')::numeric, 0);
  v_lang    text := nullif(trim(coalesce(p_customer->>'lang', '')), '');
begin
  v_m := hri.require(p_org, case when v_id is null then 'customers.create' else 'customers.manage' end, true);
  v_manage := hri.role_allows(p_org, v_m.role, 'customers.manage');
  if length(trim(coalesce(p_customer->>'name', ''))) = 0 then perform hri.fail('name_required'); end if;
  if v_level not in ('detail', 'demi_gros', 'gros') then perform hri.fail('bad_value', jsonb_build_object('field', 'price_level')); end if;
  if v_limit < 0 or v_opening < 0 then perform hri.fail('bad_value', jsonb_build_object('field', 'credit_limit')); end if;
  if v_lang is not null and v_lang not in ('fr', 'ar') then perform hri.fail('bad_language'); end if;

  if v_id is null then
    insert into hri.customers (org_id, name, phone, city, address, ice, price_level, credit_limit, note, created_by, lang)
    values (p_org, trim(p_customer->>'name'), nullif(trim(p_customer->>'phone'), ''), nullif(trim(p_customer->>'city'), ''),
            nullif(trim(p_customer->>'address'), ''), nullif(trim(p_customer->>'ice'), ''),
            case when v_manage then v_level else 'detail' end,
            case when v_manage then v_limit else 0 end,
            nullif(trim(p_customer->>'note'), ''), v_m.user_id, v_lang)
    returning id into v_id;
    if v_manage and v_opening > 0 then
      update hri.customers set opening_due = v_opening where id = v_id;
      perform hri.post_customer(p_org, v_id, 'opening', v_opening, 'customer', v_id, null);
    end if;
  else
    update hri.customers c set
      name = trim(p_customer->>'name'),
      phone = nullif(trim(p_customer->>'phone'), ''),
      city = nullif(trim(p_customer->>'city'), ''),
      address = nullif(trim(p_customer->>'address'), ''),
      ice = nullif(trim(p_customer->>'ice'), ''),
      price_level = v_level,
      credit_limit = v_limit,
      note = nullif(trim(p_customer->>'note'), ''),
      lang = case when p_customer ? 'lang' then v_lang else c.lang end,
      is_active = coalesce((p_customer->>'is_active')::boolean, c.is_active)
    where c.id = v_id and c.org_id = p_org;
    if not found then perform hri.fail('customer_not_found'); end if;
    perform hri.audit(p_org, 'customer.changed', 'customer', v_id, jsonb_build_object('credit_limit', v_limit, 'price_level', v_level));
  end if;
  return jsonb_build_object('id', v_id);
end $$;

-- As before, with the language and the last reminder.
create or replace function public.list_customers(p_org uuid, p_search text default null, p_only_debtors boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'customers.view');
  v_q text := nullif(trim(lower(coalesce(p_search, ''))), '');
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'phone', c.phone, 'city', c.city, 'address', c.address, 'ice', c.ice, 'note', c.note,
      'lang', c.lang,
      'price_level', c.price_level, 'credit_limit', c.credit_limit, 'balance', c.balance,
      'available_credit', greatest(c.credit_limit - c.balance, 0),
      'over_limit', c.balance > c.credit_limit,
      'is_active', c.is_active,
      -- The debt carried over from the paper book counts too, for as long as part of it is unpaid.
      'oldest_due_at', least(
        (select min(s.created_at) from hri.sales s where s.customer_id = c.id and s.status = 'completed' and s.due_remaining > 0),
        case when c.opening_due > 0 then (select min(l.created_at) from hri.customer_ledger l where l.customer_id = c.id and l.kind = 'opening') end),
      'last_payment_at', (select max(cp.created_at) from hri.customer_payments cp where cp.customer_id = c.id),
      'last_reminder', hri.last_reminder(c.id)
    ) order by c.balance desc, c.name)
      from hri.customers c
     where c.org_id = p_org and c.is_active
       and (not p_only_debtors or c.balance > 0)
       and (v_q is null or lower(c.name) like '%' || v_q || '%' or coalesce(c.phone, '') like '%' || v_q || '%')
  ), '[]'::jsonb);
end $$;

-- One customer's page: as before, with the language, the last reminder and each payment's receipt.
create or replace function public.customer_statement(p_org uuid, p_customer uuid, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'customers.view');
  v_c hri.customers;
begin
  select * into v_c from hri.customers where id = p_customer and org_id = p_org;
  if not found then perform hri.fail('customer_not_found'); end if;
  return jsonb_build_object(
    'customer', jsonb_build_object('id', v_c.id, 'name', v_c.name, 'phone', v_c.phone, 'city', v_c.city, 'address', v_c.address, 'ice', v_c.ice,
      'note', v_c.note, 'price_level', v_c.price_level, 'credit_limit', v_c.credit_limit, 'balance', v_c.balance,
      'opening_due', v_c.opening_due, 'available_credit', greatest(v_c.credit_limit - v_c.balance, 0),
      'lang', v_c.lang, 'oldest_due', hri.customer_oldest_due(p_org, v_c.id), 'last_reminder', hri.last_reminder(v_c.id)),
    'open_sales', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'ticket_code', s.ticket_code, 'created_at', s.created_at, 'total', s.total,
               'credit_amount', s.credit_amount, 'due_remaining', s.due_remaining) order by s.created_at, s.ticket_no)
        from hri.sales s where s.customer_id = p_customer and s.status = 'completed' and s.due_remaining > 0), '[]'::jsonb),
    'ledger', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.id desc) from (
        select l.id, l.kind, l.amount, l.balance_after, l.note, l.ref_type, l.ref_id, l.created_at,
               (select full_name from hri.profiles where user_id = l.created_by) as by_name,
               (select hri.receipt_code(p.receipt_no) from hri.customer_payments p where l.ref_type = 'customer_payment' and p.id = l.ref_id) as receipt_code
          from hri.customer_ledger l where l.customer_id = p_customer order by l.id desc limit least(greatest(p_limit, 1), 500)) x), '[]'::jsonb)
  );
end $$;

-- ───────────────────────── Payments ─────────────────────────
-- A payment on a debt (versement). It pays the oldest unpaid ticket first.
-- Cash goes into the drawer of an open till; a cheque, an effet, a transfer or a card needs no till.
-- An effet (lettre de change) is kept with the cheques (kind 'effet') and paid as a cheque; it has the same life.
create or replace function public.record_customer_payment(p_org uuid, p_payment jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m       hri.memberships := hri.require(p_org, 'payments.collect', true);
  v_client  uuid := (p_payment->>'client_uuid')::uuid;
  v_cust    hri.customers;
  v_amount  numeric := round((p_payment->>'amount')::numeric, 2);
  v_asked   text := coalesce(p_payment->>'method', 'cash');
  v_method  text;
  v_reg     hri.registers;
  v_sess    hri.cash_sessions;
  v_sess_id uuid;
  v_store   uuid;
  v_cheque  uuid;
  v_id      uuid := gen_random_uuid();
  v_left    numeric;
  v_bal     numeric;
  v_paper   jsonb := coalesce(p_payment->'cheque', p_payment->'effet', '{}'::jsonb);
begin
  if v_client is null then perform hri.fail('client_uuid_required'); end if;
  if exists (select 1 from hri.customer_payments where org_id = p_org and client_uuid = v_client) then
    return (select jsonb_build_object('payment_id', cp.id, 'duplicate', true,
              'balance', (select balance from hri.customers where id = cp.customer_id)) || hri.payment_receipt_data(p_org, cp.id)
              from hri.customer_payments cp where cp.org_id = p_org and cp.client_uuid = v_client);
  end if;
  if v_amount is null or v_amount <= 0 then perform hri.fail('bad_amount'); end if;
  if v_asked not in ('cash', 'card', 'cheque', 'effet', 'transfer') then perform hri.fail('bad_payment'); end if;
  v_method := case when v_asked = 'effet' then 'cheque' else v_asked end;

  select * into v_cust from hri.customers where id = (p_payment->>'customer_id')::uuid and org_id = p_org for update;
  if not found then perform hri.fail('customer_not_found'); end if;
  if v_amount > v_cust.balance then
    perform hri.fail('payment_exceeds_balance', jsonb_build_object('balance', v_cust.balance));
  end if;

  if p_payment->>'register_id' is not null then
    select * into v_reg from hri.registers where id = (p_payment->>'register_id')::uuid and org_id = p_org and is_active;
    if not found then perform hri.fail('register_not_found'); end if;
    perform hri.check_store(v_m, v_reg.store_id);
    v_store := v_reg.store_id;
    select * into v_sess from hri.cash_sessions where register_id = v_reg.id and status = 'open';
    v_sess_id := v_sess.id;
  end if;
  -- Cash goes into a drawer, so it needs an open till. Nothing else does.
  if v_method = 'cash' and v_sess_id is null then perform hri.fail('no_open_session'); end if;

  if v_method = 'cheque' then
    if nullif(trim(v_paper->>'number'), '') is null or nullif(v_paper->>'due_date', '') is null then
      perform hri.fail('cheque_details_required');
    end if;
    insert into hri.cheques (org_id, direction, kind, customer_id, bank, number, amount, due_date, source_type, source_id, created_by)
    values (p_org, 'received', case when v_asked = 'effet' then 'effet' else 'cheque' end, v_cust.id,
            nullif(trim(v_paper->>'bank'), ''), trim(v_paper->>'number'), v_amount,
            (v_paper->>'due_date')::date, 'customer_payment', v_id, v_m.user_id)
    returning id into v_cheque;
  end if;

  insert into hri.customer_payments (id, org_id, customer_id, store_id, cash_session_id, method, amount, cheque_id, received_by, note, client_uuid, receipt_no)
  values (v_id, p_org, v_cust.id, v_store, v_sess_id, v_method, v_amount, v_cheque, v_m.user_id,
          nullif(trim(p_payment->>'note'), ''), v_client, hri.next_receipt_no(p_org));

  v_left := hri.allocate_oldest_first(p_org, v_cust.id, v_amount, v_id, 'payment');
  if v_left > 0 then perform hri.fail('payment_exceeds_balance', jsonb_build_object('balance', v_cust.balance)); end if;
  v_bal := hri.post_customer(p_org, v_cust.id, 'payment', -v_amount, 'customer_payment', v_id, nullif(trim(p_payment->>'note'), ''));
  if v_method = 'cash' then
    perform hri.post_cash(p_org, v_sess_id, 'debt_payment', v_amount, 'customer_payment', v_id, v_cust.name);
  end if;

  return jsonb_build_object(
    'customer_id', v_cust.id,
    'customer_name', v_cust.name,
    'balance', v_bal,
    'allocations', coalesce((
      select jsonb_agg(jsonb_build_object('ticket_code', s.ticket_code, 'amount', a.amount) order by a.id)
        from hri.payment_allocations a left join hri.sales s on s.id = a.sale_id where a.payment_id = v_id), '[]'::jsonb))
    || hri.payment_receipt_data(p_org, v_id);
end $$;

-- A payment's receipt, to print it again.
create or replace function public.payment_receipt(p_org uuid, p_payment uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'customers.view');
  v_r jsonb := hri.payment_receipt_data(p_org, p_payment);
begin
  if v_r is null then perform hri.fail('payment_not_found'); end if;
  return v_r;
end $$;

-- ───────────────────────── Statement of account (relevé) ─────────────────────────
-- Every movement between two days of the shop's calendar (both included; empty = from the start / until today),
-- with the balance before the first one and after the last one.
create or replace function public.customer_account(p_org uuid, p_customer uuid, p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'customers.view');
  v_c     hri.customers;
  v_tz    text := (select timezone from hri.organizations where id = p_org);
  v_from  timestamptz;
  v_to    timestamptz;
  v_rows  jsonb;
  v_open  numeric;
  v_close numeric;
begin
  select * into v_c from hri.customers where id = p_customer and org_id = p_org;
  if not found then perform hri.fail('customer_not_found'); end if;
  if p_from is not null and p_to is not null and p_to < p_from then perform hri.fail('bad_value', jsonb_build_object('field', 'period')); end if;
  v_from := case when p_from is null then '-infinity'::timestamptz else p_from::timestamp at time zone v_tz end;
  v_to := case when p_to is null then 'infinity'::timestamptz else (p_to + 1)::timestamp at time zone v_tz end;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', l.id, 'created_at', l.created_at, 'kind', l.kind, 'amount', l.amount, 'balance_after', l.balance_after,
           'note', case when l.kind in ('payment', 'adjustment') then l.note end,
           'ref', case when l.kind in ('sale', 'void', 'return') then l.note
                       when l.kind = 'cheque_bounced' then l.note
                       when l.kind = 'payment' then (select hri.receipt_code(p.receipt_no) from hri.customer_payments p where p.id = l.ref_id) end,
           'payment_id', case when l.ref_type = 'customer_payment' then l.ref_id end,
           'method', case when l.ref_type = 'customer_payment' then
                       (select case when ch.kind = 'effet' then 'effet' else p.method end
                          from hri.customer_payments p left join hri.cheques ch on ch.id = p.cheque_id where p.id = l.ref_id) end,
           'cheque_number', case when l.ref_type = 'customer_payment' then
                       (select ch.number from hri.customer_payments p join hri.cheques ch on ch.id = p.cheque_id where p.id = l.ref_id) end
         ) order by l.id), '[]'::jsonb),
         min(l.balance_after - l.amount) filter (where l.id = (select min(x.id) from hri.customer_ledger x
                                                                where x.customer_id = p_customer and x.created_at >= v_from and x.created_at < v_to)),
         min(l.balance_after) filter (where l.id = (select max(x.id) from hri.customer_ledger x
                                                     where x.customer_id = p_customer and x.created_at >= v_from and x.created_at < v_to))
    into v_rows, v_open, v_close
    from hri.customer_ledger l
   where l.customer_id = p_customer and l.created_at >= v_from and l.created_at < v_to;

  if v_open is null then
    v_open := coalesce((select l.balance_after from hri.customer_ledger l where l.customer_id = p_customer and l.created_at < v_to
                         order by l.id desc limit 1), 0);
    v_close := v_open;
  end if;

  return jsonb_build_object(
    'customer', jsonb_build_object('id', v_c.id, 'name', v_c.name, 'phone', v_c.phone, 'city', v_c.city, 'address', v_c.address,
      'ice', v_c.ice, 'lang', v_c.lang, 'balance', v_c.balance, 'credit_limit', v_c.credit_limit),
    'lang', hri.customer_lang(p_org, v_c.id),
    'from', p_from, 'to', coalesce(p_to, hri.shop_today(p_org)),
    'opening', v_open, 'closing', v_close,
    'oldest_due', hri.customer_oldest_due(p_org, v_c.id),
    'rows', v_rows);
end $$;

-- ───────────────────────── Reminders ─────────────────────────
-- The program opens the message; the person presses send. This keeps who reminded whom, when, in which tone.
-- A second reminder on the same day of the shop needs p_confirm.
create or replace function public.record_customer_reminder(p_org uuid, p_customer uuid, p_tone text, p_channel text default 'whatsapp', p_confirm boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'payments.collect', true);
  v_c    hri.customers;
  v_prev hri.customer_reminders;
  v_id   uuid;
begin
  if p_tone is null or p_tone not in ('gentle', 'firm') then perform hri.fail('bad_value', jsonb_build_object('field', 'tone')); end if;
  if p_channel is null or p_channel not in ('whatsapp', 'copy') then perform hri.fail('bad_value', jsonb_build_object('field', 'channel')); end if;
  select * into v_c from hri.customers where id = p_customer and org_id = p_org for update;
  if not found then perform hri.fail('customer_not_found'); end if;
  if v_c.balance <= 0 then perform hri.fail('nothing_owed'); end if;
  select * into v_prev from hri.customer_reminders
   where customer_id = p_customer and created_at >= hri.day_start(p_org, 0) order by created_at desc limit 1;
  if v_prev.id is not null and not coalesce(p_confirm, false) then
    perform hri.fail('reminded_today', jsonb_build_object('at', v_prev.created_at,
      'by', (select full_name from hri.profiles where user_id = v_prev.created_by)));
  end if;
  insert into hri.customer_reminders (org_id, customer_id, tone, lang, channel, balance, created_by)
  values (p_org, p_customer, p_tone, hri.customer_lang(p_org, p_customer), p_channel, v_c.balance, v_m.user_id)
  returning id into v_id;
  perform hri.audit(p_org, 'customer.reminded', 'customer', p_customer, jsonb_build_object('tone', p_tone, 'balance', v_c.balance));
  return jsonb_build_object('id', v_id, 'last_reminder', hri.last_reminder(p_customer));
end $$;

-- ───────────────────────── The collecting round ─────────────────────────
-- Debtors with the oldest debt first, their debt split by age (0–30, 31–60, 61–90, over 90 days),
-- the totals, and (for those who handle cheques) the cheques and effets that fall due within 7 days.
create or replace function public.collect_round(p_org uuid, p_city text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'customers.view');
  v_tz     text := (select timezone from hri.organizations where id = p_org);
  v_today  date := hri.shop_today(p_org);
  v_city   text := nullif(lower(trim(coalesce(p_city, ''))), '');
  v_cheq   boolean := hri.role_allows(p_org, v_m.role, 'cash.manage');
  v_list   jsonb;
begin
  with items as (
    select s.customer_id, s.due_remaining as amount, (s.created_at at time zone v_tz)::date as day
      from hri.sales s where s.org_id = p_org and s.status = 'completed' and s.due_remaining > 0 and s.customer_id is not null
    union all
    select c.id, c.opening_due, hri.opening_due_day(p_org, c.id)
      from hri.customers c where c.org_id = p_org and c.opening_due > 0
  ), per as (
    select i.customer_id, min(i.day) as oldest,
           sum(i.amount) filter (where v_today - i.day <= 30) as d30,
           sum(i.amount) filter (where v_today - i.day between 31 and 60) as d60,
           sum(i.amount) filter (where v_today - i.day between 61 and 90) as d90,
           sum(i.amount) filter (where v_today - i.day > 90) as d90p
      from items i group by i.customer_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', c.id, 'name', c.name, 'phone', c.phone, 'city', c.city, 'lang', c.lang, 'balance', c.balance,
           'oldest', p.oldest, 'days', v_today - p.oldest,
           'd30', coalesce(p.d30, 0), 'd60', coalesce(p.d60, 0), 'd90', coalesce(p.d90, 0), 'd90p', coalesce(p.d90p, 0),
           'last_reminder', hri.last_reminder(c.id)) order by p.oldest, c.balance desc, c.name), '[]'::jsonb)
    into v_list
    from hri.customers c join per p on p.customer_id = c.id
   where c.org_id = p_org and c.is_active and c.balance > 0
     and (v_city is null or lower(trim(coalesce(c.city, ''))) = v_city);

  return jsonb_build_object(
    'today', v_today,
    'debtors', v_list,
    'totals', jsonb_build_object(
      'count', jsonb_array_length(v_list),
      'balance', coalesce((select sum((x->>'balance')::numeric) from jsonb_array_elements(v_list) x), 0),
      'd30', coalesce((select sum((x->>'d30')::numeric) from jsonb_array_elements(v_list) x), 0),
      'd60', coalesce((select sum((x->>'d60')::numeric) from jsonb_array_elements(v_list) x), 0),
      'd90', coalesce((select sum((x->>'d90')::numeric) from jsonb_array_elements(v_list) x), 0),
      'd90p', coalesce((select sum((x->>'d90p')::numeric) from jsonb_array_elements(v_list) x), 0)),
    'cities', coalesce((select jsonb_agg(distinct trim(c.city)) from hri.customers c
                         where c.org_id = p_org and c.is_active and c.balance > 0 and nullif(trim(c.city), '') is not null), '[]'::jsonb),
    'due_week', case when v_cheq then coalesce((
      select jsonb_agg(jsonb_build_object('id', ch.id, 'kind', ch.kind, 'number', ch.number, 'bank', ch.bank, 'amount', ch.amount,
               'due_date', ch.due_date, 'status', ch.status, 'customer_name', c.name, 'city', c.city) order by ch.due_date, ch.created_at)
        from hri.cheques ch left join hri.customers c on c.id = ch.customer_id
       where ch.org_id = p_org and ch.direction = 'received' and ch.status in ('holding', 'deposited') and ch.due_date <= v_today + 7
         and (v_city is null or lower(trim(coalesce(c.city, ''))) = v_city)), '[]'::jsonb) end);
end $$;

-- ───────────────────────── Locks (as 000900 does it) ─────────────────────────
revoke all on hri.receipt_counters, hri.customer_reminders from public, anon, authenticated;
revoke all on function hri.next_receipt_no(uuid), hri.receipt_code(integer), hri.customer_lang(uuid, uuid), hri.opening_due_day(uuid, uuid), hri.customer_oldest_due(uuid, uuid),
  hri.last_reminder(uuid), hri.payment_receipt_data(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.payment_receipt(uuid, uuid), public.customer_account(uuid, uuid, date, date),
  public.record_customer_reminder(uuid, uuid, text, text, boolean), public.collect_round(uuid, text) from public, anon;
grant execute on function public.payment_receipt(uuid, uuid), public.customer_account(uuid, uuid, date, date),
  public.record_customer_reminder(uuid, uuid, text, text, boolean), public.collect_round(uuid, text) to authenticated;
