-- HRI · 07.1 · Buying
-- Suppliers and what the shop owes them, deliveries with their invoice number and due date,
-- payments (cash, transfer, cheque, effet) placed on the oldest invoices first,
-- cheques and effets the shop has issued, goods sent back, and what is to pay this week.
--
-- The books kept here always agree:
--   supplier.balance = sum of its ledger
--                    = opening_due + sum(invoices' due_remaining) − advance
--   invoice.due_remaining = total − paid − credited

-- ───────────────────────── Tables ─────────────────────────
alter table hri.suppliers add column opening_due numeric(14,2) not null default 0 check (opening_due >= 0);  -- what is left of the debt carried over from the paper book
alter table hri.suppliers add column advance     numeric(14,2) not null default 0 check (advance >= 0);      -- money or credit the supplier holds for the shop

alter table hri.purchases add column doc_no        text;                               -- the supplier's own number (BL or invoice)
alter table hri.purchases add column doc_date      date;
alter table hri.purchases add column due_date      date;
alter table hri.purchases add column due_remaining numeric(14,2) not null default 0;   -- what is still to pay on this invoice
alter table hri.purchases add column credited      numeric(14,2) not null default 0;   -- taken off by goods sent back
create index buy_purchases_org_created on hri.purchases (org_id, created_at desc);
create index buy_purchases_open on hri.purchases (org_id, due_date) where due_remaining > 0;

alter table hri.purchase_lines add column returned_qty numeric(14,3) not null default 0;   -- base units sent back
alter table hri.purchase_lines add column packaging_id uuid references hri.product_packagings (id) on delete set null;
alter table hri.purchase_lines add column packs        numeric(14,3);                      -- how many packs, when received by the pack
create index buy_purchase_lines_purchase on hri.purchase_lines (purchase_id);
create index buy_purchase_lines_product on hri.purchase_lines (org_id, product_id);

alter table hri.cheques add column kind text not null default 'cheque' check (kind in ('cheque', 'effet'));

-- Every payment to a supplier, whatever the way.
create table hri.supplier_payments (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references hri.organizations (id) on delete cascade,
  supplier_id      uuid references hri.suppliers (id) on delete cascade,      -- null: goods paid on the spot to nobody in the book
  purchase_id      uuid references hri.purchases (id) on delete set null,     -- the delivery it was paid with, if any
  method           text not null check (method in ('cash_till', 'cash', 'transfer', 'cheque', 'effet')),
  amount           numeric(14,2) not null check (amount > 0),
  unallocated      numeric(14,2) not null default 0 check (unallocated >= 0), -- the part kept as an advance
  cheque_id        uuid references hri.cheques (id) on delete set null,
  cash_session_id  uuid references hri.cash_sessions (id) on delete set null,
  status           text not null default 'valid' check (status in ('valid', 'bounced', 'cancelled')),
  paid_on          date not null,
  note             text,
  created_by       uuid,
  client_uuid      uuid,
  created_at       timestamptz not null default now(),
  unique (org_id, client_uuid)
);
create index buy_supplier_payments_supplier on hri.supplier_payments (supplier_id, created_at desc);

-- Goods sent back to a supplier.
create table hri.supplier_returns (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references hri.organizations (id) on delete cascade,
  supplier_id      uuid references hri.suppliers (id) on delete cascade,
  purchase_id      uuid references hri.purchases (id) on delete set null,
  warehouse_id     uuid not null references hri.warehouses (id),
  total            numeric(14,2) not null default 0,
  settle           text not null default 'debt' check (settle in ('debt', 'cash')),   -- taken off the debt, or money given back
  refund_method    text check (refund_method in ('cash_till', 'cash', 'transfer')),
  credit_left      numeric(14,2) not null default 0 check (credit_left >= 0),         -- credit not yet used on an invoice
  cash_session_id  uuid references hri.cash_sessions (id) on delete set null,
  reason           text,
  created_by       uuid,
  client_uuid      uuid not null,
  created_at       timestamptz not null default now(),
  unique (org_id, client_uuid)
);
create index buy_supplier_returns_supplier on hri.supplier_returns (supplier_id, created_at desc);

create table hri.supplier_return_lines (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references hri.organizations (id) on delete cascade,
  return_id         uuid not null references hri.supplier_returns (id) on delete cascade,
  product_id        uuid not null references hri.products (id),
  purchase_line_id  uuid references hri.purchase_lines (id) on delete set null,
  qty               numeric(14,3) not null check (qty > 0),      -- base units
  unit_cost         numeric(14,4) not null check (unit_cost >= 0),
  line_total        numeric(14,2) not null
);
create index buy_supplier_return_lines_return on hri.supplier_return_lines (return_id);

-- Which payment (or which credit from a return) paid which invoice. purchase_id null = the debt carried over.
create table hri.supplier_allocations (
  id           bigint generated always as identity primary key,
  org_id       uuid not null references hri.organizations (id) on delete cascade,
  supplier_id  uuid references hri.suppliers (id) on delete cascade,
  payment_id   uuid references hri.supplier_payments (id) on delete cascade,
  return_id    uuid references hri.supplier_returns (id) on delete cascade,
  purchase_id  uuid references hri.purchases (id) on delete cascade,
  amount       numeric(14,2) not null check (amount > 0),
  created_at   timestamptz not null default now()
);
create index buy_supplier_allocations_purchase on hri.supplier_allocations (purchase_id);
create index buy_supplier_allocations_payment on hri.supplier_allocations (payment_id);

-- ───────────────────────── Deliveries saved before this version ─────────────────────────
-- They get a document date and a due date (the day they were received), and what is left to pay on each:
-- payments the old program tied to no invoice are placed on the oldest invoices first.
-- backfill:start
do $$
declare
  rs      record;
  rp      record;
  v_gap   numeric;
  v_take  numeric;
begin
  update hri.purchases p
     set doc_no = p.ref_no,
         doc_date = (p.created_at at time zone o.timezone)::date,
         due_date = (p.created_at at time zone o.timezone)::date,
         due_remaining = case when p.supplier_id is null then 0 else greatest(p.total - p.paid, 0) end
    from hri.organizations o
   where o.id = p.org_id and p.doc_date is null;
  for rs in select id, org_id, balance from hri.suppliers loop
    select coalesce(sum(due_remaining), 0) - rs.balance into v_gap from hri.purchases where supplier_id = rs.id;
    if v_gap > 0 then
      for rp in select id, due_remaining from hri.purchases where supplier_id = rs.id and due_remaining > 0 order by created_at loop
        exit when v_gap <= 0;
        v_take := least(rp.due_remaining, v_gap);
        update hri.purchases set due_remaining = due_remaining - v_take, paid = paid + v_take where id = rp.id;
        v_gap := v_gap - v_take;
      end loop;
      if v_gap > 0 then
        -- More was paid than was ever invoiced: the supplier holds an advance.
        insert into hri.supplier_payments (org_id, supplier_id, method, amount, unallocated, paid_on)
        values (rs.org_id, rs.id, 'cash', v_gap, v_gap, current_date);
        update hri.suppliers set advance = v_gap where id = rs.id;
      end if;
    elsif v_gap < 0 then
      update hri.suppliers set opening_due = -v_gap where id = rs.id;
    end if;
  end loop;
end $$;
-- backfill:end

-- ───────────────────────── Helpers ─────────────────────────
-- Today's date on the shop's own clock.
create or replace function hri.buy_today(p_org uuid) returns date
language sql stable as $$
  select (now() at time zone o.timezone)::date from hri.organizations o where o.id = p_org
$$;

-- paid · overdue (something is left and the due date is past) · partial · unpaid
create or replace function hri.purchase_state(p_total numeric, p_due numeric, p_due_date date, p_today date) returns text
language sql immutable as $$
  select case when p_due <= 0 then 'paid'
              when p_due_date is not null and p_due_date < p_today then 'overdue'
              when p_due < p_total then 'partial'
              else 'unpaid' end
$$;

-- Takes an amount off one invoice (or off the debt carried over when p_purchase is null) and remembers what paid it.
create or replace function hri.buy_place(p_org uuid, p_supplier uuid, p_purchase uuid, p_amount numeric, p_payment uuid, p_return uuid)
returns void language plpgsql as $$
begin
  if p_amount <= 0 then return; end if;
  if p_purchase is null then
    update hri.suppliers set opening_due = opening_due - p_amount where id = p_supplier;
  elsif p_return is null then
    update hri.purchases set due_remaining = due_remaining - p_amount, paid = paid + p_amount where id = p_purchase;
  else
    update hri.purchases set due_remaining = due_remaining - p_amount, credited = credited + p_amount where id = p_purchase;
  end if;
  insert into hri.supplier_allocations (org_id, supplier_id, payment_id, return_id, purchase_id, amount)
  values (p_org, p_supplier, p_payment, p_return, p_purchase, p_amount);
end $$;

-- Places a payment, or the credit of a return, on what is owed to a supplier:
-- the invoice named first (if any), then the debt carried over, then the open invoices, oldest first.
-- Returns what could not be placed.
create or replace function hri.allocate_supplier(p_org uuid, p_supplier uuid, p_amount numeric, p_payment uuid, p_return uuid, p_first uuid default null)
returns numeric language plpgsql as $$
declare
  v_left  numeric := p_amount;
  v_take  numeric;
  v_open  numeric;
  r       record;
begin
  select opening_due into v_open from hri.suppliers where id = p_supplier and org_id = p_org for update;
  if p_first is not null then
    for r in select id, due_remaining from hri.purchases
              where id = p_first and org_id = p_org and supplier_id = p_supplier and due_remaining > 0 for update loop
      v_take := least(r.due_remaining, v_left);
      perform hri.buy_place(p_org, p_supplier, r.id, v_take, p_payment, p_return);
      v_left := v_left - v_take;
    end loop;
  end if;
  if v_open > 0 and v_left > 0 then
    v_take := least(v_open, v_left);
    perform hri.buy_place(p_org, p_supplier, null, v_take, p_payment, p_return);
    v_left := v_left - v_take;
  end if;
  for r in
    select id, due_remaining from hri.purchases
     where org_id = p_org and supplier_id = p_supplier and due_remaining > 0 and (p_first is null or id <> p_first)
     order by coalesce(doc_date, created_at::date), created_at, id
       for update
  loop
    exit when v_left <= 0;
    v_take := least(r.due_remaining, v_left);
    perform hri.buy_place(p_org, p_supplier, r.id, v_take, p_payment, p_return);
    v_left := v_left - v_take;
  end loop;
  return v_left;
end $$;

-- Uses what the supplier already holds for the shop (an advance, the credit of a return)
-- on what is owed, oldest first. Returns what was used.
create or replace function hri.use_supplier_advance(p_org uuid, p_supplier uuid) returns numeric
language plpgsql as $$
declare
  v_used  numeric := 0;
  v_left  numeric;
  r       record;
begin
  if coalesce((select advance from hri.suppliers where id = p_supplier and org_id = p_org), 0) <= 0 then return 0; end if;
  for r in select id, unallocated from hri.supplier_payments
            where org_id = p_org and supplier_id = p_supplier and status = 'valid' and unallocated > 0
            order by created_at, id for update loop
    v_left := hri.allocate_supplier(p_org, p_supplier, r.unallocated, r.id, null);
    exit when v_left = r.unallocated;
    update hri.supplier_payments set unallocated = v_left where id = r.id;
    v_used := v_used + r.unallocated - v_left;
  end loop;
  for r in select id, credit_left from hri.supplier_returns
            where org_id = p_org and supplier_id = p_supplier and credit_left > 0
            order by created_at, id for update loop
    v_left := hri.allocate_supplier(p_org, p_supplier, r.credit_left, null, r.id);
    exit when v_left = r.credit_left;
    update hri.supplier_returns set credit_left = v_left where id = r.id;
    v_used := v_used + r.credit_left - v_left;
  end loop;
  if v_used > 0 then
    update hri.suppliers set advance = advance - v_used where id = p_supplier;
  end if;
  return v_used;
end $$;

-- One payment to a supplier: its row, its cheque or effet, the cash out of the till.
-- The supplier's ledger and the placing on invoices are the caller's work.
create or replace function hri.supplier_payment_row(p_org uuid, p_supplier uuid, p_purchase uuid, p_amount numeric, p_method text,
                                                   p_register uuid, p_cheque jsonb, p_note text, p_client uuid, p_user uuid)
returns uuid language plpgsql as $$
declare
  v_id    uuid := gen_random_uuid();
  v_sess  hri.cash_sessions;
  v_no    text;
  v_due   date;
  v_chq   uuid;
begin
  if p_method is null or p_method not in ('cash_till', 'cash', 'transfer', 'cheque', 'effet') then
    perform hri.fail('bad_value', jsonb_build_object('field', 'method'));
  end if;
  if p_method = 'cash_till' then
    if p_register is null then perform hri.fail('no_open_session'); end if;
    v_sess := hri.open_session_of(p_org, p_register);
  end if;
  if p_method in ('cheque', 'effet') then
    if p_supplier is null then perform hri.fail('cheque_needs_supplier'); end if;
    v_no := nullif(trim(p_cheque->>'number'), '');
    v_due := nullif(trim(p_cheque->>'due_date'), '')::date;
    if v_no is null or v_due is null then perform hri.fail('cheque_details_required'); end if;
  end if;

  insert into hri.supplier_payments (id, org_id, supplier_id, purchase_id, method, amount, cash_session_id, paid_on, note, created_by, client_uuid)
  values (v_id, p_org, p_supplier, p_purchase, p_method, p_amount, v_sess.id, hri.buy_today(p_org), p_note, p_user, p_client);

  if p_method in ('cheque', 'effet') then
    insert into hri.cheques (org_id, direction, kind, supplier_id, bank, number, amount, due_date, source_type, source_id, created_by)
    values (p_org, 'issued', p_method, p_supplier, nullif(trim(p_cheque->>'bank'), ''), v_no, p_amount, v_due, 'supplier_payment', v_id, p_user)
    returning id into v_chq;
    update hri.supplier_payments set cheque_id = v_chq where id = v_id;
  end if;
  if p_method = 'cash_till' then
    perform hri.post_cash(p_org, v_sess.id, 'supplier_payment', -p_amount,
                          case when p_purchase is null then 'supplier_payment' else 'purchase' end, coalesce(p_purchase, v_id), p_note);
  end if;
  return v_id;
end $$;

-- What the dashboard needs: supplier invoices not fully paid whose due date is past, and those due within 7 days.
-- No access check here: the caller has made it.
create or replace function hri.supplier_dues_data(p_org uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'overdue', jsonb_build_object('count', count(p.id) filter (where p.due_date < t.d),
                                  'amount', coalesce(sum(p.due_remaining) filter (where p.due_date < t.d), 0)),
    'week', jsonb_build_object('count', count(p.id) filter (where p.due_date >= t.d),
                               'amount', coalesce(sum(p.due_remaining) filter (where p.due_date >= t.d), 0)))
    from (select hri.buy_today(p_org) as d) t
    left join hri.purchases p on p.org_id = p_org and p.supplier_id is not null and p.due_remaining > 0 and p.due_date <= t.d + 7
$$;

-- ───────────────────────── Suppliers ─────────────────────────
-- p_supplier = { id?, name, phone?, city?, ice?, note?, is_active?, opening_balance? }
-- opening_balance (what the shop already owes) counts only when the supplier is created.
create or replace function public.upsert_supplier(p_org uuid, p_supplier jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'purchases.manage', true);
  v_id    uuid := (p_supplier->>'id')::uuid;
  v_open  numeric := round(coalesce(nullif(trim(p_supplier->>'opening_balance'), '')::numeric, 0), 2);
begin
  if length(trim(coalesce(p_supplier->>'name', ''))) = 0 then perform hri.fail('name_required'); end if;
  if v_id is null then
    if v_open < 0 then perform hri.fail('bad_amount'); end if;
    insert into hri.suppliers (org_id, name, phone, city, ice, note)
    values (p_org, trim(p_supplier->>'name'), nullif(trim(p_supplier->>'phone'), ''), nullif(trim(p_supplier->>'city'), ''),
            nullif(trim(p_supplier->>'ice'), ''), nullif(trim(p_supplier->>'note'), ''))
    returning id into v_id;
    if v_open > 0 then
      update hri.suppliers set opening_due = v_open where id = v_id;
      perform hri.post_supplier(p_org, v_id, 'opening', v_open, 'supplier', v_id, null);
    end if;
  else
    update hri.suppliers s set
      name = trim(p_supplier->>'name'), phone = nullif(trim(p_supplier->>'phone'), ''), city = nullif(trim(p_supplier->>'city'), ''),
      ice = nullif(trim(p_supplier->>'ice'), ''), note = nullif(trim(p_supplier->>'note'), ''),
      is_active = coalesce((p_supplier->>'is_active')::boolean, s.is_active)
    where s.id = v_id and s.org_id = p_org;
    if not found then perform hri.fail('supplier_not_found'); end if;
  end if;
  return jsonb_build_object('id', v_id);
end $$;

drop function if exists public.list_suppliers(uuid);
create or replace function public.list_suppliers(p_org uuid, p_search text default null, p_include_inactive boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'purchases.manage');
  v_today  date := hri.buy_today(p_org);
  v_q      text := nullif(lower(trim(coalesce(p_search, ''))), '');
begin
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.name) from (
      select s.id, s.name, s.phone, s.city, s.ice, s.balance, s.note, s.is_active, s.opening_due, s.advance,
             (select max(p.created_at) from hri.purchases p where p.supplier_id = s.id) as last_purchase_at,
             (select coalesce(sum(p.due_remaining), 0) from hri.purchases p
               where p.supplier_id = s.id and p.due_remaining > 0 and p.due_date < v_today) as overdue,
             (select count(*) from hri.purchases p where p.supplier_id = s.id and p.due_remaining > 0) as open_count,
             (select min(p.due_date) from hri.purchases p where p.supplier_id = s.id and p.due_remaining > 0) as next_due
        from hri.suppliers s
       where s.org_id = p_org and (s.is_active or p_include_inactive)
         and (v_q is null or lower(s.name) like '%' || v_q || '%' or coalesce(s.phone, '') like '%' || v_q || '%'
              or lower(coalesce(s.city, '')) like '%' || v_q || '%' or coalesce(s.ice, '') like '%' || v_q || '%')) x
  ), '[]'::jsonb);
end $$;

-- Everything about one supplier: the account line by line with its running balance (oldest first),
-- and the invoices still open, oldest first.
create or replace function public.supplier_statement(p_org uuid, p_supplier uuid, p_limit integer default 300) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'purchases.manage');
  v_today  date := hri.buy_today(p_org);
  v_s      hri.suppliers;
begin
  select * into v_s from hri.suppliers where id = p_supplier and org_id = p_org;
  if not found then perform hri.fail('supplier_not_found'); end if;
  return jsonb_build_object(
    'supplier', jsonb_build_object('id', v_s.id, 'name', v_s.name, 'phone', v_s.phone, 'city', v_s.city, 'ice', v_s.ice, 'note', v_s.note,
                                   'is_active', v_s.is_active, 'balance', v_s.balance, 'opening_due', v_s.opening_due, 'advance', v_s.advance),
    'today', v_today,
    'entries', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.id) from (
        select l.id, l.kind, l.amount, l.balance_after, l.created_at, l.note, l.ref_type, l.ref_id,
               case when l.ref_type = 'purchase' then (select p.doc_no from hri.purchases p where p.id = l.ref_id)
                    when l.ref_type = 'supplier_return' then (select p.doc_no from hri.supplier_returns r join hri.purchases p on p.id = r.purchase_id where r.id = l.ref_id)
               end as doc_no,
               case when l.kind = 'payment' and l.ref_type = 'supplier_payment' then (select sp.method from hri.supplier_payments sp where sp.id = l.ref_id)
                    when l.kind = 'payment' and l.ref_type = 'purchase' then (select sp.method from hri.supplier_payments sp where sp.purchase_id = l.ref_id order by sp.created_at limit 1)
                    when l.kind = 'payment' and l.ref_type = 'supplier_return' then (select r.refund_method from hri.supplier_returns r where r.id = l.ref_id)
               end as method,
               case when l.ref_type = 'cheque' then (select c.number from hri.cheques c where c.id = l.ref_id)
                    when l.kind = 'payment' and l.ref_type = 'supplier_payment' then (select c.number from hri.supplier_payments sp join hri.cheques c on c.id = sp.cheque_id where sp.id = l.ref_id)
                    when l.kind = 'payment' and l.ref_type = 'purchase' then (select c.number from hri.supplier_payments sp join hri.cheques c on c.id = sp.cheque_id where sp.purchase_id = l.ref_id order by sp.created_at limit 1)
               end as cheque_no
          from hri.supplier_ledger l
         where l.org_id = p_org and l.supplier_id = p_supplier
         order by l.id desc limit least(greatest(p_limit, 1), 1000)) x), '[]'::jsonb),
    'open', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'doc_no', p.doc_no, 'doc_date', p.doc_date, 'due_date', p.due_date, 'total', p.total,
               'due_remaining', p.due_remaining, 'state', hri.purchase_state(p.total, p.due_remaining, p.due_date, v_today))
               order by coalesce(p.doc_date, p.created_at::date), p.created_at, p.id)
        from hri.purchases p where p.org_id = p_org and p.supplier_id = p_supplier and p.due_remaining > 0), '[]'::jsonb),
    'overdue', (select coalesce(sum(p.due_remaining), 0) from hri.purchases p
                 where p.org_id = p_org and p.supplier_id = p_supplier and p.due_remaining > 0 and p.due_date < v_today));
end $$;

-- ───────────────────────── Deliveries ─────────────────────────
-- p_purchase = { client_uuid, supplier_id?, warehouse_id,
--                doc_no? (or ref_no), doc_date?, due_date?, note?,
--                lines: [{ product_id, qty, unit_cost, packaging_id? }]
--                         without packaging_id: qty in base units, unit_cost per base unit
--                         with packaging_id:    qty = number of packs, unit_cost = cost of one pack
--                payment?: { amount, method, register_id?, cheque?: { number, bank?, due_date } }
--                         method: cash_till (out of the open till), cash (from outside the till), transfer, cheque, effet
--                paid?, pay_from_register_id?        the older way to say "paid in cash"
--                confirm_duplicate?                  true to save a document number already received from this supplier }
-- Receiving goods adds stock and refreshes each product's average cost. What is not paid goes on the supplier's account.
create or replace function public.receive_purchase(p_org uuid, p_purchase jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m        hri.memberships := hri.require(p_org, 'purchases.manage', true);
  v_client   uuid := (p_purchase->>'client_uuid')::uuid;
  v_sup      uuid := (p_purchase->>'supplier_id')::uuid;
  v_wh       uuid := (p_purchase->>'warehouse_id')::uuid;
  v_id       uuid := gen_random_uuid();
  v_today    date := hri.buy_today(p_org);
  v_doc      text := nullif(trim(coalesce(p_purchase->>'doc_no', p_purchase->>'ref_no', '')), '');
  v_date     date := coalesce(nullif(trim(p_purchase->>'doc_date'), '')::date, v_today);
  v_due      date := coalesce(nullif(trim(p_purchase->>'due_date'), '')::date, v_date);
  v_pay      jsonb := coalesce(p_purchase->'payment', '{}'::jsonb);
  v_paid     numeric := round(coalesce((v_pay->>'amount')::numeric, (p_purchase->>'paid')::numeric, 0), 2);
  v_reg      uuid := coalesce(v_pay->>'register_id', p_purchase->>'pay_from_register_id')::uuid;
  v_method   text := coalesce(v_pay->>'method', case when v_reg is not null then 'cash_till' else 'cash' end);
  v_line     jsonb;
  v_p        hri.products;
  v_units    numeric;
  v_pack     uuid;
  v_packs    numeric;
  v_qty      numeric;
  v_cost     numeric;
  v_ltotal   numeric;
  v_have     numeric;
  v_total    numeric := 0;
  v_payment  uuid;
  v_used     numeric := 0;
  v_n        integer := 0;
begin
  if v_client is null then perform hri.fail('client_uuid_required'); end if;
  if exists (select 1 from hri.purchases where org_id = p_org and client_uuid = v_client) then
    return (select jsonb_build_object('id', p.id, 'duplicate', true, 'total', p.total) from hri.purchases p where p.org_id = p_org and p.client_uuid = v_client);
  end if;
  if not exists (select 1 from hri.warehouses where id = v_wh and org_id = p_org and is_active) then perform hri.fail('warehouse_not_found'); end if;
  if v_sup is not null and not exists (select 1 from hri.suppliers where id = v_sup and org_id = p_org) then perform hri.fail('supplier_not_found'); end if;
  if v_due < v_date then perform hri.fail('due_before_document'); end if;
  -- The same paper entered twice by two people, or on two days.
  if v_sup is not null and v_doc is not null and not coalesce((p_purchase->>'confirm_duplicate')::boolean, false)
     and exists (select 1 from hri.purchases where org_id = p_org and supplier_id = v_sup and lower(doc_no) = lower(v_doc)) then
    perform hri.fail('document_already_received', jsonb_build_object('doc_no', v_doc));
  end if;

  insert into hri.purchases (id, org_id, supplier_id, warehouse_id, ref_no, doc_no, doc_date, due_date, note, created_by, client_uuid)
  values (v_id, p_org, v_sup, v_wh, v_doc, v_doc, v_date, v_due, nullif(trim(p_purchase->>'note'), ''), v_m.user_id, v_client);

  for v_line in select * from jsonb_array_elements(coalesce(p_purchase->'lines', '[]'::jsonb)) loop
    v_n := v_n + 1;
    select * into v_p from hri.products where id = (v_line->>'product_id')::uuid and org_id = p_org for update;
    if not found then perform hri.fail('product_not_found', jsonb_build_object('line', v_n)); end if;
    v_pack := (v_line->>'packaging_id')::uuid;
    v_qty := round((v_line->>'qty')::numeric, 3);
    v_cost := round((v_line->>'unit_cost')::numeric, 4);
    if v_qty is null or v_qty <= 0 then perform hri.fail('bad_quantity', jsonb_build_object('line', v_n)); end if;
    if v_cost is null or v_cost < 0 then perform hri.fail('bad_price', jsonb_build_object('line', v_n)); end if;
    v_ltotal := round(v_qty * v_cost, 2);
    v_packs := null;
    if v_pack is not null then
      select units into v_units from hri.product_packagings where id = v_pack and product_id = v_p.id and org_id = p_org;
      if not found then perform hri.fail('packaging_not_found', jsonb_build_object('line', v_n)); end if;
      v_packs := v_qty;
      v_qty := round(v_packs * v_units, 3);
      v_cost := round(v_cost / v_units, 4);
    end if;

    -- Weighted average cost over what is already on the shelves.
    select greatest(coalesce(sum(qty), 0), 0) into v_have from hri.stock_levels where org_id = p_org and product_id = v_p.id;
    update hri.products set cost_price = round((v_have * cost_price + v_qty * v_cost) / (v_have + v_qty), 4), updated_at = now() where id = v_p.id;

    perform hri.move_stock(p_org, v_wh, v_p.id, v_qty, 'purchase', 'purchase', v_id, v_cost, v_doc);
    insert into hri.purchase_lines (org_id, purchase_id, product_id, qty, unit_cost, line_total, packaging_id, packs)
    values (p_org, v_id, v_p.id, v_qty, v_cost, v_ltotal, v_pack, v_packs);
    v_total := v_total + v_ltotal;
  end loop;
  if v_n = 0 then perform hri.fail('empty_purchase'); end if;
  if v_paid < 0 or v_paid > v_total then perform hri.fail('bad_amount'); end if;
  -- Buying on account needs a supplier to owe.
  if v_sup is null and v_paid < v_total then perform hri.fail('supplier_required'); end if;

  update hri.purchases set total = v_total, paid = v_paid, due_remaining = case when v_sup is null then 0 else v_total - v_paid end where id = v_id;
  if v_sup is not null then
    perform hri.post_supplier(p_org, v_sup, 'purchase', v_total, 'purchase', v_id, v_doc);
  end if;
  if v_paid > 0 then
    v_payment := hri.supplier_payment_row(p_org, v_sup, v_id, v_paid, v_method, v_reg, v_pay->'cheque', null, null, v_m.user_id);
    insert into hri.supplier_allocations (org_id, supplier_id, payment_id, purchase_id, amount) values (p_org, v_sup, v_payment, v_id, v_paid);
    if v_sup is not null then
      perform hri.post_supplier(p_org, v_sup, 'payment', -v_paid, 'purchase', v_id, null);
    end if;
  end if;
  -- An advance left with the supplier, or the credit of goods sent back, pays this invoice first.
  if v_sup is not null then
    v_used := hri.use_supplier_advance(p_org, v_sup);
  end if;
  perform hri.audit(p_org, 'purchase.received', 'purchase', v_id, jsonb_build_object('doc_no', v_doc, 'total', v_total, 'paid', v_paid));
  return jsonb_build_object('id', v_id, 'total', v_total, 'paid', v_paid, 'lines', v_n, 'doc_no', v_doc, 'due_date', v_due,
                            'due_remaining', (select due_remaining from hri.purchases where id = v_id), 'advance_used', v_used);
end $$;

-- p_filter = { supplier_id?, unpaid? (true: only what is not fully paid), from?, to? (document dates), q? (document number) }
drop function if exists public.list_purchases(uuid, integer);
create or replace function public.list_purchases(p_org uuid, p_limit integer default 50, p_filter jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m       hri.memberships := hri.require(p_org, 'purchases.manage');
  v_today   date := hri.buy_today(p_org);
  v_f       jsonb := coalesce(p_filter, '{}'::jsonb);
  v_sup     uuid := nullif(v_f->>'supplier_id', '')::uuid;
  v_unpaid  boolean := coalesce((v_f->>'unpaid')::boolean, false);
  v_from    date := nullif(v_f->>'from', '')::date;
  v_to      date := nullif(v_f->>'to', '')::date;
  v_q       text := nullif(lower(trim(coalesce(v_f->>'q', ''))), '');
begin
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
      select p.id, p.ref_no, p.total, p.paid, p.created_at, p.note, p.supplier_id,
             p.doc_no, p.doc_date, p.due_date, p.due_remaining, p.credited,
             hri.purchase_state(p.total, p.due_remaining, p.due_date, v_today) as state,
             (select name from hri.suppliers s where s.id = p.supplier_id) as supplier_name,
             (select name from hri.warehouses w where w.id = p.warehouse_id) as warehouse_name,
             (select count(*) from hri.purchase_lines l where l.purchase_id = p.id) as line_count
        from hri.purchases p
       where p.org_id = p_org
         and (v_sup is null or p.supplier_id = v_sup)
         and (not v_unpaid or p.due_remaining > 0)
         and (v_from is null or coalesce(p.doc_date, p.created_at::date) >= v_from)
         and (v_to is null or coalesce(p.doc_date, p.created_at::date) <= v_to)
         and (v_q is null or lower(coalesce(p.doc_no, '')) like '%' || v_q || '%')
       order by p.created_at desc limit least(greatest(p_limit, 1), 500)) x
  ), '[]'::jsonb);
end $$;

-- One delivery: its lines, what paid it, what was sent back, what is left.
create or replace function public.get_purchase(p_org uuid, p_purchase uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'purchases.manage');
  v_today  date := hri.buy_today(p_org);
  v_p      hri.purchases;
begin
  select * into v_p from hri.purchases where id = p_purchase and org_id = p_org;
  if not found then perform hri.fail('purchase_not_found'); end if;
  return jsonb_build_object(
    'id', v_p.id, 'supplier_id', v_p.supplier_id, 'supplier_name', (select name from hri.suppliers s where s.id = v_p.supplier_id),
    'warehouse_id', v_p.warehouse_id, 'warehouse_name', (select name from hri.warehouses w where w.id = v_p.warehouse_id),
    'doc_no', v_p.doc_no, 'ref_no', v_p.ref_no, 'doc_date', v_p.doc_date, 'due_date', v_p.due_date, 'created_at', v_p.created_at, 'note', v_p.note,
    'created_by_name', (select full_name from hri.profiles where user_id = v_p.created_by),
    'total', v_p.total, 'paid', v_p.paid, 'credited', v_p.credited, 'due_remaining', v_p.due_remaining,
    'state', hri.purchase_state(v_p.total, v_p.due_remaining, v_p.due_date, v_today),
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'product_id', l.product_id, 'name', pr.name, 'name_ar', pr.name_ar, 'unit', pr.unit,
               'qty', l.qty, 'unit_cost', l.unit_cost, 'line_total', l.line_total, 'returned_qty', l.returned_qty,
               'packs', l.packs, 'pack_label', k.label, 'pack_label_ar', k.label_ar) order by pr.name, l.id)
        from hri.purchase_lines l join hri.products pr on pr.id = l.product_id
        left join hri.product_packagings k on k.id = l.packaging_id
       where l.purchase_id = v_p.id), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.created_at, x.source) from (
        select 'payment' as source, a.amount, a.created_at, sp.method, sp.paid_on, sp.status, sp.note,
               c.number as cheque_no, c.bank as cheque_bank, c.due_date as cheque_due, c.status as cheque_status
          from hri.supplier_allocations a join hri.supplier_payments sp on sp.id = a.payment_id
          left join hri.cheques c on c.id = sp.cheque_id
         where a.purchase_id = v_p.id
        union all
        select 'return', a.amount, a.created_at, null, (r.created_at at time zone (select o.timezone from hri.organizations o where o.id = p_org))::date, 'valid', r.reason, null, null, null, null
          from hri.supplier_allocations a join hri.supplier_returns r on r.id = a.return_id
         where a.purchase_id = v_p.id
        union all
        -- A cheque given with this delivery that came back unpaid, or was cancelled: it pays nothing any more.
        select 'payment', sp.amount, sp.created_at, sp.method, sp.paid_on, sp.status, sp.note, c.number, c.bank, c.due_date, c.status
          from hri.supplier_payments sp left join hri.cheques c on c.id = sp.cheque_id
         where sp.purchase_id = v_p.id and sp.status <> 'valid') x), '[]'::jsonb),
    'returns', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'total', r.total, 'settle', r.settle, 'reason', r.reason, 'created_at', r.created_at) order by r.created_at)
        from hri.supplier_returns r where r.purchase_id = v_p.id), '[]'::jsonb));
end $$;

-- What the receiving form needs to know about each product: its packs and barcodes, the cost paid last time,
-- the average cost and today's selling price.
create or replace function public.purchase_products(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'purchases.manage');
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'name_ar', p.name_ar, 'unit', p.unit, 'price', p.price_detail, 'cost_price', p.cost_price,
        'stock', (select coalesce(sum(l.qty), 0) from hri.stock_levels l where l.org_id = p_org and l.product_id = p.id),
        'last_cost', (select l.unit_cost from hri.purchase_lines l join hri.purchases pu on pu.id = l.purchase_id
                       where l.org_id = p_org and l.product_id = p.id order by pu.created_at desc, l.id desc limit 1),
        'barcodes', (select coalesce(jsonb_agg(b.barcode), '[]'::jsonb) from hri.product_barcodes b where b.product_id = p.id and b.packaging_id is null),
        'packagings', (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'label', k.label, 'label_ar', k.label_ar, 'units', k.units,
                                'barcodes', (select coalesce(jsonb_agg(b.barcode), '[]'::jsonb) from hri.product_barcodes b where b.packaging_id = k.id)) order by k.units), '[]'::jsonb)
                         from hri.product_packagings k where k.product_id = p.id and k.is_active)
      ) order by p.name)
      from hri.products p where p.org_id = p_org and p.is_active), '[]'::jsonb);
end $$;

-- ───────────────────────── Paying a supplier ─────────────────────────
-- p_payment = { client_uuid, supplier_id, amount, method, register_id?, cheque?: { number, bank?, due_date },
--               purchase_id? (pay this invoice first), note?, allow_advance? }
-- The money pays the debt carried over, then the oldest open invoices. More than is owed is refused,
-- unless allow_advance is true: the extra then waits with the supplier and pays the next delivery.
create or replace function public.pay_supplier(p_org uuid, p_payment jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m       hri.memberships := hri.require(p_org, 'purchases.manage', true);
  v_client  uuid := (p_payment->>'client_uuid')::uuid;
  v_sup     hri.suppliers;
  v_amount  numeric := round((p_payment->>'amount')::numeric, 2);
  v_method  text := coalesce(p_payment->>'method', 'cash');
  v_note    text := nullif(trim(p_payment->>'note'), '');
  v_owed    numeric;
  v_id      uuid;
  v_left    numeric;
  v_bal     numeric;
begin
  if v_client is null then perform hri.fail('client_uuid_required'); end if;
  select id into v_id from hri.supplier_payments where org_id = p_org and client_uuid = v_client;
  if found then
    return jsonb_build_object('id', v_id, 'duplicate', true,
      'balance', (select s.balance from hri.supplier_payments sp join hri.suppliers s on s.id = sp.supplier_id where sp.id = v_id));
  end if;
  select * into v_sup from hri.suppliers where id = (p_payment->>'supplier_id')::uuid and org_id = p_org for update;
  if not found then perform hri.fail('supplier_not_found'); end if;
  if v_amount is null or v_amount <= 0 then perform hri.fail('bad_amount'); end if;
  v_owed := greatest(v_sup.balance, 0);
  if v_amount > v_owed and not coalesce((p_payment->>'allow_advance')::boolean, false) then
    perform hri.fail('supplier_overpaid', jsonb_build_object('owed', to_char(v_owed, 'FM999999999990.00'), 'extra', to_char(v_amount - v_owed, 'FM999999999990.00')));
  end if;

  v_id := hri.supplier_payment_row(p_org, v_sup.id, null, v_amount, v_method, (p_payment->>'register_id')::uuid, p_payment->'cheque', v_note, v_client, v_m.user_id);
  v_bal := hri.post_supplier(p_org, v_sup.id, 'payment', -v_amount, 'supplier_payment', v_id, v_note);
  v_left := hri.allocate_supplier(p_org, v_sup.id, v_amount, v_id, null, (p_payment->>'purchase_id')::uuid);
  if v_left > 0 then
    update hri.supplier_payments set unallocated = v_left where id = v_id;
    update hri.suppliers set advance = advance + v_left where id = v_sup.id;
  end if;
  perform hri.audit(p_org, 'supplier.paid', 'supplier', v_sup.id, jsonb_build_object('name', v_sup.name, 'amount', v_amount, 'method', v_method));
  return jsonb_build_object('id', v_id, 'balance', v_bal, 'advance', v_left,
    'cheque_id', (select cheque_id from hri.supplier_payments where id = v_id),
    'allocations', coalesce((
      select jsonb_agg(jsonb_build_object('purchase_id', a.purchase_id, 'doc_no', p.doc_no, 'amount', a.amount) order by a.id)
        from hri.supplier_allocations a left join hri.purchases p on p.id = a.purchase_id where a.payment_id = v_id), '[]'::jsonb));
end $$;

-- The older, shorter way to pay in cash: kept for the callers that use it.
create or replace function public.record_supplier_payment(p_org uuid, p_supplier uuid, p_amount numeric, p_note text default null, p_pay_from_register uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'purchases.manage', true);
  v_bal  numeric;
  v_r    jsonb;
begin
  if p_amount is null or p_amount <= 0 then perform hri.fail('bad_amount'); end if;
  select balance into v_bal from hri.suppliers where id = p_supplier and org_id = p_org;
  if not found then perform hri.fail('supplier_not_found'); end if;
  if p_amount > v_bal then perform hri.fail('payment_exceeds_balance'); end if;
  v_r := public.pay_supplier(p_org, jsonb_build_object('client_uuid', gen_random_uuid(), 'supplier_id', p_supplier, 'amount', p_amount,
           'method', case when p_pay_from_register is null then 'cash' else 'cash_till' end, 'register_id', p_pay_from_register, 'note', p_note));
  return jsonb_build_object('balance', v_r->'balance', 'id', v_r->'id');
end $$;

-- ───────────────────────── Goods sent back ─────────────────────────
-- p_return = { client_uuid, purchase_id? (then supplier and stock room come from the delivery), supplier_id?, warehouse_id?,
--              lines: [{ purchase_line_id? | product_id, qty (base units), unit_cost? (free return only) }],
--              settle: 'debt' (taken off what is owed; anything beyond waits as a credit) | 'cash' (the supplier gives the money back),
--              refund_method?: cash_till | cash | transfer, register_id?, reason? }
create or replace function public.return_to_supplier(p_org uuid, p_return jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m       hri.memberships := hri.require(p_org, 'purchases.manage', true);
  v_client  uuid := (p_return->>'client_uuid')::uuid;
  v_pur     hri.purchases;
  v_sup     uuid;
  v_wh      uuid;
  v_id      uuid := gen_random_uuid();
  v_settle  text := coalesce(p_return->>'settle', 'debt');
  v_refund  text := coalesce(p_return->>'refund_method', 'cash');
  v_reason  text := nullif(trim(p_return->>'reason'), '');
  v_line    jsonb;
  v_pl      hri.purchase_lines;
  v_p       hri.products;
  v_qty     numeric;
  v_cost    numeric;
  v_left    numeric;
  v_total   numeric := 0;
  v_credit  numeric := 0;
  v_sess    hri.cash_sessions;
  v_n       integer := 0;
begin
  if v_client is null then perform hri.fail('client_uuid_required'); end if;
  if exists (select 1 from hri.supplier_returns where org_id = p_org and client_uuid = v_client) then
    return (select jsonb_build_object('id', r.id, 'duplicate', true, 'total', r.total) from hri.supplier_returns r where r.org_id = p_org and r.client_uuid = v_client);
  end if;
  if p_return->>'purchase_id' is not null then
    select * into v_pur from hri.purchases where id = (p_return->>'purchase_id')::uuid and org_id = p_org for update;
    if not found then perform hri.fail('purchase_not_found'); end if;
    v_sup := v_pur.supplier_id;
    v_wh := coalesce((p_return->>'warehouse_id')::uuid, v_pur.warehouse_id);
  else
    v_sup := (p_return->>'supplier_id')::uuid;
    v_wh := (p_return->>'warehouse_id')::uuid;
    if v_sup is not null and not exists (select 1 from hri.suppliers where id = v_sup and org_id = p_org) then perform hri.fail('supplier_not_found'); end if;
  end if;
  if not exists (select 1 from hri.warehouses where id = v_wh and org_id = p_org and is_active) then perform hri.fail('warehouse_not_found'); end if;
  if v_settle not in ('debt', 'cash') then perform hri.fail('bad_value', jsonb_build_object('field', 'settle')); end if;
  if v_settle = 'debt' and v_sup is null then perform hri.fail('return_needs_supplier'); end if;
  if v_settle = 'cash' then
    if v_refund not in ('cash_till', 'cash', 'transfer') then perform hri.fail('bad_value', jsonb_build_object('field', 'refund_method')); end if;
    if v_refund = 'cash_till' then
      if p_return->>'register_id' is null then perform hri.fail('no_open_session'); end if;
      v_sess := hri.open_session_of(p_org, (p_return->>'register_id')::uuid);
    end if;
  end if;

  insert into hri.supplier_returns (id, org_id, supplier_id, purchase_id, warehouse_id, settle, refund_method, cash_session_id, reason, created_by, client_uuid)
  values (v_id, p_org, v_sup, v_pur.id, v_wh, v_settle, case when v_settle = 'cash' then v_refund end, v_sess.id, v_reason, v_m.user_id, v_client);

  for v_line in select * from jsonb_array_elements(coalesce(p_return->'lines', '[]'::jsonb)) loop
    v_n := v_n + 1;
    v_qty := round((v_line->>'qty')::numeric, 3);
    if v_qty is null or v_qty <= 0 then perform hri.fail('bad_quantity', jsonb_build_object('line', v_n)); end if;
    if v_pur.id is not null then
      select * into v_pl from hri.purchase_lines
       where purchase_id = v_pur.id
         and (id = (v_line->>'purchase_line_id')::uuid or (v_line->>'purchase_line_id' is null and product_id = (v_line->>'product_id')::uuid))
       order by id limit 1 for update;
      if not found then perform hri.fail('product_not_found', jsonb_build_object('line', v_n)); end if;
      select * into v_p from hri.products where id = v_pl.product_id;
      if v_qty > v_pl.qty - v_pl.returned_qty then
        perform hri.fail('return_exceeds_purchase', jsonb_build_object('product', v_p.name, 'left', (v_pl.qty - v_pl.returned_qty)::float));
      end if;
      v_cost := v_pl.unit_cost;
      update hri.purchase_lines set returned_qty = returned_qty + v_qty where id = v_pl.id;
    else
      v_pl := null;
      select * into v_p from hri.products where id = (v_line->>'product_id')::uuid and org_id = p_org;
      if not found then perform hri.fail('product_not_found', jsonb_build_object('line', v_n)); end if;
      v_cost := round(coalesce((v_line->>'unit_cost')::numeric, v_p.cost_price), 4);
      if v_cost is null or v_cost < 0 then perform hri.fail('bad_price', jsonb_build_object('line', v_n)); end if;
    end if;
    -- What is not on the shelves cannot go back.
    v_left := hri.move_stock(p_org, v_wh, v_p.id, -v_qty, 'supplier_return', 'supplier_return', v_id, v_cost, coalesce(v_reason, v_pur.doc_no));
    if v_left < 0 then
      perform hri.fail('insufficient_stock', jsonb_build_object('product', v_p.name, 'available', (v_left + v_qty)::float));
    end if;
    insert into hri.supplier_return_lines (org_id, return_id, product_id, purchase_line_id, qty, unit_cost, line_total)
    values (p_org, v_id, v_p.id, v_pl.id, v_qty, v_cost, round(v_qty * v_cost, 2));
    v_total := v_total + round(v_qty * v_cost, 2);
  end loop;
  if v_n = 0 then perform hri.fail('empty_return'); end if;
  update hri.supplier_returns set total = v_total where id = v_id;

  if v_total > 0 then
    if v_sup is not null then
      perform hri.post_supplier(p_org, v_sup, 'return', -v_total, 'supplier_return', v_id, v_reason);
    end if;
    if v_settle = 'debt' then
      -- Off the invoice the goods came on, then off the oldest debts; what is beyond waits as a credit.
      v_credit := hri.allocate_supplier(p_org, v_sup, v_total, null, v_id, v_pur.id);
      if v_credit > 0 then
        update hri.supplier_returns set credit_left = v_credit where id = v_id;
        update hri.suppliers set advance = advance + v_credit where id = v_sup;
      end if;
    else
      -- The supplier gives the money back: the debt stays as it was.
      if v_sup is not null then
        perform hri.post_supplier(p_org, v_sup, 'payment', v_total, 'supplier_return', v_id, v_reason);
      end if;
      if v_refund = 'cash_till' then
        perform hri.post_cash(p_org, v_sess.id, 'cash_in', v_total, 'supplier_return', v_id, v_reason);
      end if;
    end if;
  end if;
  perform hri.audit(p_org, 'supplier.returned', 'supplier_return', v_id, jsonb_build_object('total', v_total, 'settle', v_settle, 'doc_no', v_pur.doc_no));
  return jsonb_build_object('id', v_id, 'total', v_total, 'lines', v_n, 'settle', v_settle,
    'debt_reduced', case when v_settle = 'debt' then v_total - v_credit else 0 end,
    'credit_kept', v_credit,
    'cash_back', case when v_settle = 'cash' then v_total else 0 end,
    'balance', (select balance from hri.suppliers where id = v_sup));
end $$;

-- ───────────────────────── What is to pay ─────────────────────────
-- Supplier invoices late and due within 7 days, with their totals, and what else is owed.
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
    'total', (select coalesce(sum(s.balance), 0) from hri.suppliers s where s.org_id = p_org and s.balance > 0),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'supplier_id', p.supplier_id, 'supplier_name', s.name, 'doc_no', p.doc_no,
               'doc_date', p.doc_date, 'due_date', p.due_date, 'total', p.total, 'due_remaining', p.due_remaining,
               'days', p.due_date - v_today, 'state', hri.purchase_state(p.total, p.due_remaining, p.due_date, v_today))
               order by p.due_date, p.created_at)
        from hri.purchases p join hri.suppliers s on s.id = p.supplier_id
       where p.org_id = p_org and p.due_remaining > 0 and p.due_date <= v_today + 7), '[]'::jsonb));
end $$;

-- ───────────────────────── Cheques and effets ─────────────────────────
-- p_direction: 'received' (from customers, the money part of the program) or 'issued' (given to suppliers, the buying part).
drop function if exists public.list_cheques(uuid, text);
create or replace function public.list_cheques(p_org uuid, p_status text default null, p_direction text default 'received') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_dir  text := coalesce(p_direction, 'received');
  v_m    hri.memberships := hri.require(p_org, case when v_dir = 'issued' then 'purchases.manage' else 'cash.manage' end);
begin
  if v_dir not in ('received', 'issued') then perform hri.fail('bad_value', jsonb_build_object('field', 'direction')); end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', c.id, 'direction', c.direction, 'kind', c.kind, 'bank', c.bank, 'number', c.number, 'amount', c.amount,
             'due_date', c.due_date, 'status', c.status, 'source_type', c.source_type, 'created_at', c.created_at, 'updated_at', c.updated_at,
             'customer_name', (select name from hri.customers x where x.id = c.customer_id),
             'supplier_id', c.supplier_id,
             'supplier_name', (select name from hri.suppliers x where x.id = c.supplier_id)) order by c.due_date, c.created_at)
      from hri.cheques c where c.org_id = p_org and c.direction = v_dir and (p_status is null or c.status = p_status)), '[]'::jsonb);
end $$;

-- A cheque received from a customer: holding → deposited → cleared, or → bounced.
--   A bounced one puts the money back on the customer's debt: on the ticket it paid, or on the tickets its payment had cleared.
-- A cheque or effet given to a supplier: holding → cleared, or → bounced, or → cancelled (taken back before the bank saw it).
--   Bounced or cancelled, it pays nothing any more: the debt comes back and the invoices it had paid are open again.
create or replace function public.set_cheque_status(p_org uuid, p_cheque uuid, p_status text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m    hri.memberships;
  v_c    hri.cheques;
  v_s    hri.sales;
  v_pay  hri.supplier_payments;
  r      record;
begin
  select * into v_c from hri.cheques where id = p_cheque and org_id = p_org for update;
  v_m := hri.require(p_org, case when v_c.direction = 'issued' then 'purchases.manage' else 'cash.manage' end, true);
  if v_c.id is null then perform hri.fail('cheque_not_found'); end if;
  if (v_c.direction = 'received' and p_status not in ('deposited', 'cleared', 'bounced'))
     or (v_c.direction = 'issued' and p_status not in ('cleared', 'bounced', 'cancelled')) or p_status is null then
    perform hri.fail('bad_value', jsonb_build_object('field', 'status'));
  end if;
  if v_c.status in ('cleared', 'bounced', 'cancelled') or v_c.status = p_status
     or (v_c.status = 'deposited' and p_status = 'deposited') then
    perform hri.fail('cheque_status_final', jsonb_build_object('status', v_c.status));
  end if;

  if p_status = 'bounced' and v_c.direction = 'received' then
    if v_c.source_type = 'sale' then
      select * into v_s from hri.sales where id = v_c.source_id for update;
      if v_s.customer_id is not null and v_s.status = 'completed' then
        update hri.sales set due_remaining = due_remaining + v_c.amount, credit_amount = credit_amount + v_c.amount,
               paid_total = paid_total - v_c.amount where id = v_s.id;
        perform hri.post_customer(p_org, v_s.customer_id, 'cheque_bounced', v_c.amount, 'cheque', v_c.id, v_c.number);
      end if;
    elsif v_c.source_type = 'customer_payment' then
      -- Give back to each ticket what this payment had cleared.
      for r in select * from hri.payment_allocations where payment_id = v_c.source_id loop
        if r.sale_id is null then
          update hri.customers set opening_due = opening_due + r.amount where id = r.customer_id;
        else
          update hri.sales set due_remaining = due_remaining + r.amount where id = r.sale_id;
        end if;
      end loop;
      delete from hri.payment_allocations where payment_id = v_c.source_id;
      update hri.customer_payments set status = 'bounced' where id = v_c.source_id;
      perform hri.post_customer(p_org, v_c.customer_id, 'cheque_bounced', v_c.amount, 'cheque', v_c.id, v_c.number);
    end if;
  end if;

  if p_status in ('bounced', 'cancelled') and v_c.direction = 'issued' and v_c.source_type = 'supplier_payment' then
    select * into v_pay from hri.supplier_payments where id = v_c.source_id and org_id = p_org for update;
    if found and v_pay.status = 'valid' then
      -- Give back to each invoice what this payment had paid.
      for r in select * from hri.supplier_allocations where payment_id = v_pay.id loop
        if r.purchase_id is null then
          update hri.suppliers set opening_due = opening_due + r.amount where id = v_pay.supplier_id;
        else
          update hri.purchases set due_remaining = due_remaining + r.amount, paid = paid - r.amount where id = r.purchase_id;
        end if;
      end loop;
      delete from hri.supplier_allocations where payment_id = v_pay.id;
      update hri.suppliers set advance = advance - v_pay.unallocated where id = v_pay.supplier_id;
      update hri.supplier_payments set status = p_status, unallocated = 0 where id = v_pay.id;
      perform hri.post_supplier(p_org, v_pay.supplier_id, 'cheque_bounced', v_pay.amount, 'cheque', v_c.id, v_c.number);
      -- A credit still waiting with this supplier now has something to pay.
      perform hri.use_supplier_advance(p_org, v_pay.supplier_id);
    end if;
  end if;

  update hri.cheques set status = p_status, updated_at = now() where id = v_c.id;
  perform hri.audit(p_org, 'cheque.' || p_status, 'cheque', v_c.id, jsonb_build_object('number', v_c.number, 'amount', v_c.amount));
  return jsonb_build_object('ok', true, 'status', p_status);
end $$;
