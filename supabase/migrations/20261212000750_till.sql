-- The till's extras: the slip reference of a card or transfer payment, tickets put on hold,
-- the seller's legal identifiers, invoices numbered per year without a gap, and the journal
-- line written when the cash drawer is opened by hand.

-- ───────────────────────── Tables ─────────────────────────
-- The bank's card terminal stands apart from the till: the cashier keys the amount on it,
-- then records here the authorisation number printed on its slip.
alter table hri.sale_payments add column if not exists reference text;

-- A ticket put aside while its customer fetches something more. It moves no stock and no money:
-- it is only the list of what was on the till, kept per till so it survives a restart.
create table hri.held_tickets (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references hri.organizations (id) on delete cascade,
  register_id  uuid not null references hri.registers (id) on delete cascade,
  client_uuid  uuid not null,
  label        text not null,
  customer_id  uuid references hri.customers (id) on delete set null,
  lines        jsonb not null,                       -- [{ product_id, packaging_id, qty, unit_price }]
  discount     numeric(14,2) not null default 0,
  line_count   integer not null,
  total        numeric(14,2) not null default 0,     -- as the till showed it; prices are worked out again at the sale
  created_by   uuid not null,
  created_at   timestamptz not null default now(),
  unique (org_id, client_uuid)
);
create index held_tickets_register on hri.held_tickets (register_id, created_at);

-- Who the seller is for the tax office, printed on every invoice. The ICE stays with the shop's settings.
create table hri.org_identity (
  org_id        uuid primary key references hri.organizations (id) on delete cascade,
  legal_name    text,     -- raison sociale, when it differs from the shop's sign
  tax_id        text,     -- IF, identifiant fiscal
  rc            text,     -- registre de commerce
  patente       text,     -- taxe professionnelle
  cnss          text,
  invoice_note  text,     -- a line under the totals: payment terms, bank account…
  updated_by    uuid,
  updated_at    timestamptz not null default now()
);

-- One counter per shop and per year: FA-2026-0001, FA-2026-0002…
create table hri.invoice_counters (
  org_id   uuid not null references hri.organizations (id) on delete cascade,
  year     integer not null,
  last_no  integer not null default 0,
  primary key (org_id, year)
);

-- An invoice is a ticket's legal paper: one per ticket, with the seller and the buyer as they were that day.
create table hri.invoices (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references hri.organizations (id) on delete cascade,
  sale_id           uuid not null unique references hri.sales (id) on delete cascade,
  year              integer not null,
  seq               integer not null,
  number            text not null,
  customer_id       uuid references hri.customers (id) on delete set null,
  customer_name     text not null,
  customer_address  text,
  customer_ice      text,
  seller            jsonb not null,
  issued_by         uuid not null,
  issued_at         timestamptz not null default now(),
  unique (org_id, year, seq),
  unique (org_id, number)
);

-- ───────────────────────── Tickets on hold ─────────────────────────
-- p_ticket = { client_uuid, register_id, label?, customer_id?, discount?, total?, lines: [{ product_id, packaging_id?, qty, unit_price? }] }
create or replace function public.hold_ticket(p_org uuid, p_ticket jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'sales.create', true);
  v_client uuid := (p_ticket->>'client_uuid')::uuid;
  v_reg    hri.registers;
  v_cust   uuid := (p_ticket->>'customer_id')::uuid;
  v_label  text := left(trim(coalesce(p_ticket->>'label', '')), 40);
  v_disc   numeric := round(coalesce((p_ticket->>'discount')::numeric, 0), 2);
  v_total  numeric := round(coalesce((p_ticket->>'total')::numeric, 0), 2);
  v_line   jsonb;
  v_lines  jsonb := '[]'::jsonb;
  v_n      integer := 0;
  v_qty    numeric;
  v_price  numeric;
  v_row    hri.held_tickets;
  v_id     uuid;
begin
  if v_client is null then perform hri.fail('client_uuid_required'); end if;
  select * into v_row from hri.held_tickets where org_id = p_org and client_uuid = v_client;
  if found then
    return jsonb_build_object('id', v_row.id, 'label', v_row.label, 'duplicate', true);
  end if;
  select * into v_reg from hri.registers where id = (p_ticket->>'register_id')::uuid and org_id = p_org and is_active;
  if not found then perform hri.fail('register_not_found'); end if;
  perform hri.check_store(v_m, v_reg.store_id);
  if v_cust is not null and not exists (select 1 from hri.customers where id = v_cust and org_id = p_org) then
    perform hri.fail('customer_not_found');
  end if;
  if v_disc < 0 or v_total < 0 then perform hri.fail('bad_discount'); end if;
  for v_line in select * from jsonb_array_elements(coalesce(p_ticket->'lines', '[]'::jsonb)) loop
    v_n := v_n + 1;
    v_qty := (v_line->>'qty')::numeric;
    v_price := (v_line->>'unit_price')::numeric;
    if v_qty is null or v_qty <= 0 then perform hri.fail('bad_quantity', jsonb_build_object('line', v_n)); end if;
    if v_price is not null and v_price < 0 then perform hri.fail('bad_price', jsonb_build_object('line', v_n)); end if;
    if not exists (select 1 from hri.products where id = (v_line->>'product_id')::uuid and org_id = p_org) then
      perform hri.fail('product_not_found', jsonb_build_object('line', v_n));
    end if;
    if v_line->>'packaging_id' is not null and not exists (
         select 1 from hri.product_packagings where id = (v_line->>'packaging_id')::uuid and product_id = (v_line->>'product_id')::uuid) then
      perform hri.fail('packaging_not_found', jsonb_build_object('line', v_n));
    end if;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'product_id', v_line->>'product_id', 'packaging_id', v_line->>'packaging_id', 'qty', v_qty, 'unit_price', v_price));
  end loop;
  if v_n = 0 then perform hri.fail('empty_sale'); end if;
  if (select count(*) from hri.held_tickets where register_id = v_reg.id) >= 30 then
    perform hri.fail('too_many_held', jsonb_build_object('max', 30));
  end if;
  if v_label = '' then
    select coalesce((select c.name from hri.customers c where c.id = v_cust), to_char(now() at time zone o.timezone, 'HH24:MI'))
      into v_label from hri.organizations o where o.id = p_org;
  end if;
  insert into hri.held_tickets (org_id, register_id, client_uuid, label, customer_id, lines, discount, line_count, total, created_by)
  values (p_org, v_reg.id, v_client, v_label, v_cust, v_lines, v_disc, v_n, v_total, v_m.user_id)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'label', v_label);
end $$;

-- The tickets waiting on one till, oldest first.
create or replace function public.list_held_tickets(p_org uuid, p_register uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'sales.create');
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', h.id, 'label', h.label, 'customer_id', h.customer_id,
             'customer_name', (select c.name from hri.customers c where c.id = h.customer_id),
             'line_count', h.line_count, 'total', h.total, 'created_at', h.created_at,
             'created_by_name', (select full_name from hri.profiles where user_id = h.created_by)) order by h.created_at, h.id)
      from hri.held_tickets h
     where h.org_id = p_org and h.register_id = p_register
       and (v_m.store_id is null or exists (select 1 from hri.registers r where r.id = h.register_id and r.store_id = v_m.store_id))
  ), '[]'::jsonb);
end $$;

-- Taking a ticket back removes it from the list in the same step, so two tills never sell it twice.
create or replace function public.take_held_ticket(p_org uuid, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m   hri.memberships := hri.require(p_org, 'sales.create', true);
  v_row hri.held_tickets;
begin
  delete from hri.held_tickets where id = p_id and org_id = p_org returning * into v_row;
  if not found then perform hri.fail('held_not_found'); end if;
  return jsonb_build_object(
    'id', v_row.id, 'label', v_row.label, 'register_id', v_row.register_id, 'discount', v_row.discount, 'lines', v_row.lines,
    'customer', (select jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone, 'balance', c.balance,
                                           'credit_limit', c.credit_limit, 'price_level', c.price_level)
                   from hri.customers c where c.id = v_row.customer_id and c.is_active));
end $$;

-- Throwing a waiting ticket away sells nothing, but the journal keeps a line: a ticket set aside
-- and then dropped is worth a look when the drawer does not agree.
create or replace function public.delete_held_ticket(p_org uuid, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m   hri.memberships := hri.require(p_org, 'sales.create', true);
  v_row hri.held_tickets;
begin
  delete from hri.held_tickets where id = p_id and org_id = p_org returning * into v_row;
  if not found then perform hri.fail('held_not_found'); end if;
  perform hri.audit(p_org, 'held.deleted', 'register', v_row.register_id,
    jsonb_build_object('label', v_row.label, 'lines', v_row.line_count, 'total', v_row.total));
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── The seller's legal identifiers ─────────────────────────
create or replace function public.get_shop_identity(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'org.manage');
begin
  return coalesce(
    (select jsonb_build_object('legal_name', i.legal_name, 'tax_id', i.tax_id, 'rc', i.rc, 'patente', i.patente, 'cnss', i.cnss,
                               'invoice_note', i.invoice_note, 'updated_at', i.updated_at)
       from hri.org_identity i where i.org_id = p_org),
    jsonb_build_object('legal_name', null, 'tax_id', null, 'rc', null, 'patente', null, 'cnss', null, 'invoice_note', null, 'updated_at', null));
end $$;

-- p_identity = { legal_name?, tax_id?, rc?, patente?, cnss?, invoice_note? }; a key left out keeps its value.
create or replace function public.set_shop_identity(p_org uuid, p_identity jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m   hri.memberships := hri.require(p_org, 'org.manage', true);
  v_key text;
begin
  foreach v_key in array array['legal_name', 'tax_id', 'rc', 'patente', 'cnss'] loop
    if length(trim(coalesce(p_identity->>v_key, ''))) > 80 then
      perform hri.fail('bad_value', jsonb_build_object('field', v_key));
    end if;
  end loop;
  if length(coalesce(p_identity->>'invoice_note', '')) > 300 then
    perform hri.fail('bad_value', jsonb_build_object('field', 'invoice_note'));
  end if;
  insert into hri.org_identity (org_id) values (p_org) on conflict (org_id) do nothing;
  update hri.org_identity i set
    legal_name   = case when p_identity ? 'legal_name' then nullif(trim(p_identity->>'legal_name'), '') else i.legal_name end,
    tax_id       = case when p_identity ? 'tax_id' then nullif(trim(p_identity->>'tax_id'), '') else i.tax_id end,
    rc           = case when p_identity ? 'rc' then nullif(trim(p_identity->>'rc'), '') else i.rc end,
    patente      = case when p_identity ? 'patente' then nullif(trim(p_identity->>'patente'), '') else i.patente end,
    cnss         = case when p_identity ? 'cnss' then nullif(trim(p_identity->>'cnss'), '') else i.cnss end,
    invoice_note = case when p_identity ? 'invoice_note' then nullif(trim(p_identity->>'invoice_note'), '') else i.invoice_note end,
    updated_by   = v_m.user_id,
    updated_at   = now()
  where i.org_id = p_org;
  perform hri.audit(p_org, 'org.identity_changed', 'organization', p_org, p_identity);
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── Invoices ─────────────────────────
-- Prices on a ticket include VAT. An invoice shows each line without tax, the VAT by rate and the total with tax;
-- the VAT of a line is worked out exactly as the ticket's own VAT total was, so the two always agree.
create or replace function hri.invoice_json(p_invoice uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'id', i.id,
    'number', i.number,
    'year', i.year,
    'seq', i.seq,
    'issued_at', i.issued_at,
    'issued_by_name', (select full_name from hri.profiles where user_id = i.issued_by),
    'sale_id', s.id,
    'ticket_code', s.ticket_code,
    'sale_date', s.created_at,
    'sale_status', s.status,
    'seller', i.seller,
    'customer', jsonb_build_object('id', i.customer_id, 'name', i.customer_name, 'address', i.customer_address, 'ice', i.customer_ice),
    'lines', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'line_no', l.line_no, 'label', l.label, 'qty', l.qty, 'vat_rate', l.vat_rate,
        'unit_ht', round((l.net_total - round(l.net_total * l.vat_rate / (100 + l.vat_rate), 2)) / l.qty, 2),
        'total_ht', l.net_total - round(l.net_total * l.vat_rate / (100 + l.vat_rate), 2),
        'total_ttc', l.net_total) order by l.line_no), '[]'::jsonb)
        from hri.sale_lines l where l.sale_id = s.id),
    'vat', (
      select coalesce(jsonb_agg(jsonb_build_object('rate', v.vat_rate, 'base', v.base, 'vat', v.vat, 'total', v.base + v.vat) order by v.vat_rate), '[]'::jsonb)
        from (select l.vat_rate,
                     sum(l.net_total - round(l.net_total * l.vat_rate / (100 + l.vat_rate), 2)) as base,
                     sum(round(l.net_total * l.vat_rate / (100 + l.vat_rate), 2)) as vat
                from hri.sale_lines l where l.sale_id = s.id group by l.vat_rate) v),
    'total_ht', s.total - s.vat_total,
    'total_vat', s.vat_total,
    'total_ttc', s.total,
    'credit_amount', s.credit_amount,
    'payments', (
      select coalesce(jsonb_agg(jsonb_build_object('method', sp.method, 'amount', sp.amount, 'reference', sp.reference,
        'cheque_number', (select ch.number from hri.cheques ch where ch.id = sp.cheque_id))), '[]'::jsonb)
        from hri.sale_payments sp where sp.sale_id = s.id))
  from hri.invoices i
  join hri.sales s on s.id = i.sale_id
  where i.id = p_invoice
$$;

-- Issues the invoice of a ticket, or hands back the one it already has: asking twice never burns a number.
-- p_customer = { name?, address?, ice? } completes or replaces what the customer's card says (a walk-in
-- customer who asks for an invoice gives a name here).
create or replace function public.issue_invoice(p_org uuid, p_sale_id uuid, p_customer jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'sales.create', true);
  v_s     hri.sales;
  v_o     hri.organizations;
  v_i     hri.org_identity;
  v_c     hri.customers;
  v_id    uuid;
  v_year  integer;
  v_seq   integer;
  v_no    text;
  v_name  text;
  v_addr  text;
  v_ice   text;
begin
  select * into v_s from hri.sales where id = p_sale_id and org_id = p_org for update;
  if not found then perform hri.fail('sale_not_found'); end if;
  perform hri.check_store(v_m, v_s.store_id);
  if v_s.cashier_id <> v_m.user_id and not hri.role_allows(p_org, v_m.role, 'sales.view_all') then
    perform hri.fail('forbidden', jsonb_build_object('permission', 'sales.view_all'));
  end if;
  select id into v_id from hri.invoices where sale_id = v_s.id;
  if v_id is not null then
    return hri.invoice_json(v_id) || jsonb_build_object('duplicate', true);
  end if;
  if v_s.status <> 'completed' then perform hri.fail('invoice_voided_sale', jsonb_build_object('ticket', v_s.ticket_code)); end if;

  select * into v_o from hri.organizations where id = p_org;
  select * into v_i from hri.org_identity where org_id = p_org;
  select * into v_c from hri.customers where id = v_s.customer_id;
  v_name := coalesce(nullif(trim(p_customer->>'name'), ''), v_c.name);
  v_addr := coalesce(nullif(trim(p_customer->>'address'), ''), nullif(concat_ws(', ', nullif(trim(v_c.address), ''), nullif(trim(v_c.city), '')), ''));
  v_ice  := coalesce(nullif(trim(p_customer->>'ice'), ''), v_c.ice);
  if v_name is null then perform hri.fail('invoice_customer_required'); end if;

  v_year := extract(year from now() at time zone v_o.timezone)::integer;
  insert into hri.invoice_counters as k (org_id, year, last_no) values (p_org, v_year, 1)
  on conflict (org_id, year) do update set last_no = k.last_no + 1
  returning k.last_no into v_seq;
  v_no := 'FA-' || v_year || '-' || lpad(v_seq::text, 4, '0');

  insert into hri.invoices (org_id, sale_id, year, seq, number, customer_id, customer_name, customer_address, customer_ice, seller, issued_by)
  values (p_org, v_s.id, v_year, v_seq, v_no, v_c.id, left(v_name, 120), left(v_addr, 200), left(v_ice, 40),
          jsonb_build_object('name', coalesce(v_i.legal_name, v_o.name), 'sign', v_o.name, 'address', v_o.address, 'city', v_o.city,
                             'phone', v_o.phone, 'ice', v_o.ice, 'tax_id', v_i.tax_id, 'rc', v_i.rc, 'patente', v_i.patente,
                             'cnss', v_i.cnss, 'invoice_note', v_i.invoice_note),
          v_m.user_id)
  returning id into v_id;
  perform hri.audit(p_org, 'invoice.issued', 'sale', v_s.id,
    jsonb_build_object('number', v_no, 'ticket', v_s.ticket_code, 'customer', v_name, 'total', v_s.total));
  return hri.invoice_json(v_id);
end $$;

-- The invoice of a ticket, to print it again; null when the ticket has none.
create or replace function public.get_invoice(p_org uuid, p_sale_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'sales.create');
  v_s hri.sales;
begin
  select * into v_s from hri.sales where id = p_sale_id and org_id = p_org;
  if not found then perform hri.fail('sale_not_found'); end if;
  if v_s.cashier_id <> v_m.user_id and not hri.role_allows(p_org, v_m.role, 'sales.view_all') then
    perform hri.fail('forbidden', jsonb_build_object('permission', 'sales.view_all'));
  end if;
  return (select hri.invoice_json(i.id) from hri.invoices i where i.sale_id = v_s.id);
end $$;

-- ───────────────────────── The cash drawer ─────────────────────────
-- The drawer opens by itself on a cash sale. Opening it by hand, with nothing sold, takes the right to
-- manage cash (or a manager's PIN) and leaves a line in the journal.
create or replace function public.open_drawer(p_org uuid, p_register uuid, p_reason text default null, p_approval_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m        hri.memberships := hri.require(p_org, 'sales.create', true);
  v_reg      hri.registers;
  v_approver uuid;
begin
  select * into v_reg from hri.registers where id = p_register and org_id = p_org;
  if not found then perform hri.fail('register_not_found'); end if;
  perform hri.check_store(v_m, v_reg.store_id);
  v_approver := hri.authorize(p_org, v_m, array['cash.manage'], p_approval_id, 'drawer ' || v_reg.code);
  perform hri.audit(p_org, 'drawer.opened', 'register', v_reg.id,
    jsonb_build_object('register', v_reg.name, 'reason', nullif(left(trim(coalesce(p_reason, '')), 120), ''), 'approved_by', v_approver));
  return jsonb_build_object('ok', true, 'approved_by', v_approver);
end $$;

-- ───────────────────────── A ticket, as the screens and the printers read it ─────────────────────────
-- As before, plus: the shop's address and footer line, the customer's address and ICE, each payment's
-- slip reference, and the invoice's number when the ticket has one.
create or replace function hri.sale_json(p_sale uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'id', s.id,
    'ticket_no', s.ticket_no,
    'ticket_code', s.ticket_code,
    'status', s.status,
    'created_at', s.created_at,
    'store', jsonb_build_object('id', st.id, 'name', st.name, 'city', st.city, 'phone', st.phone, 'address', st.address),
    'org', jsonb_build_object('name', o.name, 'ice', o.ice, 'phone', o.phone, 'city', o.city, 'address', o.address, 'ticket_footer', o.ticket_footer),
    'register', jsonb_build_object('id', r.id, 'name', r.name, 'code', r.code),
    'cash_session_id', s.cash_session_id,
    'cashier_id', s.cashier_id,
    'cashier_name', (select full_name from hri.profiles where user_id = s.cashier_id),
    'approved_by_name', (select full_name from hri.profiles where user_id = s.approved_by),
    'customer', case when c.id is null then null else
      jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone, 'balance', c.balance, 'credit_limit', c.credit_limit,
                         'price_level', c.price_level, 'city', c.city, 'address', c.address, 'ice', c.ice) end,
    'price_level', s.price_level,
    'subtotal', s.subtotal,
    'discount_total', s.discount_total,
    'vat_total', s.vat_total,
    'total', s.total,
    'paid_total', s.paid_total,
    'change_given', s.change_given,
    'credit_amount', s.credit_amount,
    'due_remaining', s.due_remaining,
    'note', s.note,
    'void_reason', s.void_reason,
    'invoice', (select jsonb_build_object('id', i.id, 'number', i.number, 'issued_at', i.issued_at) from hri.invoices i where i.sale_id = s.id),
    'lines', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', l.id, 'line_no', l.line_no, 'product_id', l.product_id, 'packaging_id', l.packaging_id,
        'label', l.label, 'qty', l.qty, 'unit_qty', l.unit_qty, 'list_price', l.list_price, 'unit_price', l.unit_price,
        'discount', l.discount, 'vat_rate', l.vat_rate, 'line_total', l.line_total, 'net_total', l.net_total,
        'returned_qty', l.returned_qty) order by l.line_no), '[]'::jsonb)
        from hri.sale_lines l where l.sale_id = s.id),
    'payments', (
      select coalesce(jsonb_agg(jsonb_build_object('method', sp.method, 'amount', sp.amount, 'reference', sp.reference,
        'cheque', (select jsonb_build_object('bank', ch.bank, 'number', ch.number, 'due_date', ch.due_date, 'status', ch.status)
                     from hri.cheques ch where ch.id = sp.cheque_id))), '[]'::jsonb)
        from hri.sale_payments sp where sp.sale_id = s.id),
    'returns', (
      select coalesce(jsonb_agg(jsonb_build_object('id', sr.id, 'total', sr.total, 'debt_reduced', sr.debt_reduced,
        'cash_refunded', sr.cash_refunded, 'reason', sr.reason, 'created_at', sr.created_at) order by sr.created_at), '[]'::jsonb)
        from hri.sale_returns sr where sr.sale_id = s.id))
  from hri.sales s
  join hri.stores st on st.id = s.store_id
  join hri.organizations o on o.id = s.org_id
  join hri.registers r on r.id = s.register_id
  left join hri.customers c on c.id = s.customer_id
  where s.id = p_sale
$$;

-- ───────────────────────── The list of tickets, with its search ─────────────────────────
-- p_filter = { register_id?, session_id?, customer_id?, from?, to?, limit?,
--              q? (part of a ticket's number or of a customer's name), day? (YYYY-MM-DD on the shop's clock),
--              amount? (the ticket's exact total), status? ('completed' | 'voided'), invoiced? (true | false) }
-- Without the right to see every ticket, a cashier gets their own only.
create or replace function public.list_sales(p_org uuid, p_filter jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'sales.create');
  v_all  boolean := hri.role_allows(p_org, v_m.role, 'sales.view_all');
  v_lim  integer := least(greatest(coalesce((p_filter->>'limit')::integer, 50), 1), 500);
  v_q    text := lower(nullif(trim(p_filter->>'q'), ''));
  v_amt  numeric := round((nullif(trim(p_filter->>'amount'), ''))::numeric, 2);
  v_from timestamptz;
  v_to   timestamptz;
begin
  if nullif(trim(p_filter->>'day'), '') is not null then
    select ((p_filter->>'day')::date)::timestamp at time zone o.timezone, ((p_filter->>'day')::date + 1)::timestamp at time zone o.timezone
      into v_from, v_to from hri.organizations o where o.id = p_org;
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
      select s.id, s.ticket_code, s.status, s.created_at, s.total, s.paid_total, s.credit_amount, s.due_remaining, s.discount_total,
             s.price_level, s.cash_session_id, s.customer_id,
             (select c.name from hri.customers c where c.id = s.customer_id) as customer_name,
             (select full_name from hri.profiles where user_id = s.cashier_id) as cashier_name,
             (select count(*) from hri.sale_lines l where l.sale_id = s.id) as line_count,
             (select coalesce(jsonb_agg(distinct sp.method), '[]'::jsonb) from hri.sale_payments sp where sp.sale_id = s.id) as methods,
             exists (select 1 from hri.sale_returns sr where sr.sale_id = s.id) as has_returns,
             (select i.number from hri.invoices i where i.sale_id = s.id) as invoice_number
        from hri.sales s
       where s.org_id = p_org
         and (v_all or s.cashier_id = v_m.user_id)
         and (v_m.store_id is null or s.store_id = v_m.store_id)
         and (p_filter->>'register_id' is null or s.register_id = (p_filter->>'register_id')::uuid)
         and (p_filter->>'session_id' is null or s.cash_session_id = (p_filter->>'session_id')::uuid)
         and (p_filter->>'customer_id' is null or s.customer_id = (p_filter->>'customer_id')::uuid)
         and (p_filter->>'from' is null or s.created_at >= (p_filter->>'from')::timestamptz)
         and (p_filter->>'to' is null or s.created_at < (p_filter->>'to')::timestamptz)
         and (v_from is null or (s.created_at >= v_from and s.created_at < v_to))
         and (v_amt is null or s.total = v_amt)
         and (p_filter->>'status' is null or s.status = p_filter->>'status')
         and (p_filter->>'invoiced' is null
              or (p_filter->>'invoiced')::boolean = exists (select 1 from hri.invoices i where i.sale_id = s.id))
         and (v_q is null
              or position(v_q in lower(s.ticket_code)) > 0
              or exists (select 1 from hri.customers c where c.id = s.customer_id and position(v_q in lower(c.name)) > 0)
              or exists (select 1 from hri.invoices i where i.sale_id = s.id and position(v_q in lower(i.number)) > 0))
       order by s.created_at desc
       limit v_lim) x
  ), '[]'::jsonb);
end $$;

-- ───────────────────────── A sale, with the slip reference of its card and transfer payments ─────────────────────────
-- p_sale as before; a payment may now carry { reference } when its method is card or transfer.
create or replace function public.create_sale(p_org uuid, p_sale jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m         hri.memberships := hri.require(p_org, 'sales.create', true);
  v_org       hri.organizations;
  v_client    uuid := (p_sale->>'client_uuid')::uuid;
  v_existing  uuid;
  v_reg       hri.registers;
  v_sess      hri.cash_sessions;
  v_cust      hri.customers;
  v_level     text := 'detail';
  v_sale_id   uuid := gen_random_uuid();
  v_no        integer;
  v_code      text;
  v_line      jsonb;
  v_p         hri.products;
  v_pk        hri.product_packagings;
  v_i         integer := 0;
  v_qty       numeric;
  v_unit_qty  numeric;
  v_list      numeric;
  v_price     numeric;
  v_gross     numeric;
  v_disc      numeric;
  v_new_qty   numeric;
  v_subtotal  numeric := 0;
  v_line_disc numeric := 0;
  v_lines_sum numeric := 0;
  v_global    numeric := round(coalesce((p_sale->>'discount')::numeric, 0), 2);
  v_total     numeric;
  v_vat       numeric;
  v_diff      numeric;
  v_pay       jsonb;
  v_method    text;
  v_amount    numeric;
  v_paid      numeric := 0;
  v_cash      numeric := 0;
  v_change    numeric := 0;
  v_credit    numeric := 0;
  v_needs     text[] := '{}';
  v_context   jsonb := '{}'::jsonb;
  v_approver  uuid;
  v_cheque    uuid;
  v_cash_left numeric;
begin
  if v_client is null then perform hri.fail('client_uuid_required'); end if;

  -- The same sale sent twice (a retry after a lost connection) is answered with the first ticket.
  select id into v_existing from hri.sales where org_id = p_org and client_uuid = v_client;
  if found then
    return hri.sale_json(v_existing) || jsonb_build_object('duplicate', true);
  end if;

  select * into v_org from hri.organizations where id = p_org;

  -- Locking the till's row puts its sales in a queue: ticket numbers come out in order, without gaps.
  select * into v_reg from hri.registers where id = (p_sale->>'register_id')::uuid and org_id = p_org and is_active for update;
  if not found then perform hri.fail('register_not_found'); end if;
  perform hri.check_store(v_m, v_reg.store_id);
  v_sess := hri.open_session_of(p_org, v_reg.id);

  if p_sale->>'customer_id' is not null then
    select * into v_cust from hri.customers where id = (p_sale->>'customer_id')::uuid and org_id = p_org and is_active for update;
    if not found then perform hri.fail('customer_not_found'); end if;
    v_level := v_cust.price_level;
  end if;

  v_no := v_reg.next_ticket_no;
  v_code := v_reg.code || '-' || lpad(v_no::text, 6, '0');
  update hri.registers set next_ticket_no = next_ticket_no + 1 where id = v_reg.id;

  insert into hri.sales (id, org_id, store_id, register_id, cash_session_id, ticket_no, ticket_code, customer_id, price_level,
                         cashier_id, client_uuid, note)
  values (v_sale_id, p_org, v_reg.store_id, v_reg.id, v_sess.id, v_no, v_code, v_cust.id, v_level,
          v_m.user_id, v_client, nullif(trim(p_sale->>'note'), ''));

  -- ── Lines ──
  for v_line in select * from jsonb_array_elements(coalesce(p_sale->'lines', '[]'::jsonb)) loop
    v_i := v_i + 1;
    select * into v_p from hri.products where id = (v_line->>'product_id')::uuid and org_id = p_org and is_active;
    if not found then perform hri.fail('product_not_found', jsonb_build_object('line', v_i)); end if;

    v_pk := null;
    if v_line->>'packaging_id' is not null then
      select * into v_pk from hri.product_packagings
       where id = (v_line->>'packaging_id')::uuid and product_id = v_p.id and is_active;
      if not found then perform hri.fail('packaging_not_found', jsonb_build_object('line', v_i)); end if;
    end if;

    v_qty := (v_line->>'qty')::numeric;
    if v_qty is null or v_qty <= 0 then perform hri.fail('bad_quantity', jsonb_build_object('line', v_i)); end if;
    -- Only loose goods sold by weight take a decimal quantity.
    if (v_pk.id is not null or not v_p.sold_by_weight) and v_qty <> trunc(v_qty) then
      perform hri.fail('bad_quantity', jsonb_build_object('line', v_i, 'product', v_p.name));
    end if;
    v_unit_qty := round(v_qty * coalesce(v_pk.units, 1), 3);

    -- The server works out the price from the customer's level; the till cannot send its own.
    v_list := hri.price_for(v_p, v_pk, v_level);
    v_price := coalesce(round((v_line->>'unit_price')::numeric, 2), v_list);
    if v_price < 0 then perform hri.fail('bad_price', jsonb_build_object('line', v_i)); end if;
    if v_price <> v_list then
      v_needs := array_append(v_needs, 'sales.price_override');
    end if;

    v_gross := round(v_qty * v_price, 2);
    v_disc := round(coalesce((v_line->>'discount')::numeric, 0), 2);
    if v_disc < 0 or v_disc > v_gross then perform hri.fail('bad_discount', jsonb_build_object('line', v_i)); end if;
    v_subtotal := v_subtotal + v_gross;
    v_line_disc := v_line_disc + v_disc;

    insert into hri.sale_lines (org_id, sale_id, line_no, product_id, packaging_id, label, qty, unit_qty, list_price, unit_price,
                                discount, vat_rate, line_total, net_total, unit_cost)
    values (p_org, v_sale_id, v_i, v_p.id, v_pk.id,
            v_p.name || case when v_pk.id is not null then ' · ' || v_pk.label else '' end,
            v_qty, v_unit_qty, v_list, v_price, v_disc, v_p.vat_rate, v_gross - v_disc, v_gross - v_disc, v_p.cost_price);

    if v_p.track_stock then
      v_new_qty := hri.move_stock(p_org, v_reg.warehouse_id, v_p.id, -v_unit_qty, 'sale', 'sale', v_sale_id, v_p.cost_price, v_code);
      if v_new_qty < 0 and not v_org.allow_negative_stock then
        perform hri.fail('insufficient_stock', jsonb_build_object('product', v_p.name, 'available', v_new_qty + v_unit_qty));
      end if;
    end if;
  end loop;
  if v_i = 0 then perform hri.fail('empty_sale'); end if;

  -- ── Totals ──
  v_lines_sum := v_subtotal - v_line_disc;
  if v_global < 0 or v_global > v_lines_sum then perform hri.fail('bad_discount'); end if;
  v_total := v_lines_sum - v_global;

  -- Spread the ticket discount over the lines (needed for VAT and for later returns); the cents left by rounding go to the biggest line.
  if v_global > 0 and v_lines_sum > 0 then
    update hri.sale_lines set net_total = round(line_total * v_total / v_lines_sum, 2) where sale_id = v_sale_id;
    select v_total - sum(net_total) into v_diff from hri.sale_lines where sale_id = v_sale_id;
    if v_diff <> 0 then
      update hri.sale_lines set net_total = net_total + v_diff
       where id = (select id from hri.sale_lines where sale_id = v_sale_id order by line_total desc, line_no limit 1);
    end if;
  end if;
  -- Prices include VAT, so the VAT is the part already inside each line.
  select coalesce(sum(round(net_total * vat_rate / (100 + vat_rate), 2)), 0) into v_vat from hri.sale_lines where sale_id = v_sale_id;

  -- A discount above the cashier ceiling needs someone allowed to give it.
  if v_subtotal > 0 and (v_line_disc + v_global) * 100 / v_subtotal > v_org.cashier_max_discount_pct then
    v_needs := array_append(v_needs, 'sales.discount');
    v_context := v_context || jsonb_build_object('discount_pct', round((v_line_disc + v_global) * 100 / v_subtotal, 2),
                                                 'max_discount_pct', v_org.cashier_max_discount_pct);
  end if;

  -- ── Payments ──
  for v_pay in select * from jsonb_array_elements(coalesce(p_sale->'payments', '[]'::jsonb)) loop
    v_method := v_pay->>'method';
    v_amount := round((v_pay->>'amount')::numeric, 2);
    if v_method is null or v_method not in ('cash', 'card', 'cheque', 'transfer') or v_amount is null or v_amount <= 0 then
      perform hri.fail('bad_payment');
    end if;
    v_paid := v_paid + v_amount;
    if v_method = 'cash' then v_cash := v_cash + v_amount; end if;
  end loop;
  -- Money handed over above the total is change, and change only comes out of cash.
  if v_paid > v_total then
    v_change := v_paid - v_total;
    if v_change > v_cash then perform hri.fail('overpaid_non_cash'); end if;
    v_cash := v_cash - v_change;
    v_paid := v_total;
  end if;
  v_credit := v_total - v_paid;

  v_cash_left := v_cash;
  for v_pay in select * from jsonb_array_elements(coalesce(p_sale->'payments', '[]'::jsonb)) loop
    v_method := v_pay->>'method';
    v_amount := round((v_pay->>'amount')::numeric, 2);
    v_cheque := null;
    if v_method = 'cash' then
      -- Record what stays in the drawer, not what was handed over.
      v_amount := least(v_amount, v_cash_left);
      v_cash_left := v_cash_left - v_amount;
      continue when v_amount <= 0;
    elsif v_method = 'cheque' then
      if nullif(trim(v_pay->'cheque'->>'number'), '') is null or (v_pay->'cheque'->>'due_date') is null then
        perform hri.fail('cheque_details_required');
      end if;
      insert into hri.cheques (org_id, customer_id, bank, number, amount, due_date, source_type, source_id, created_by)
      values (p_org, v_cust.id, nullif(trim(v_pay->'cheque'->>'bank'), ''), trim(v_pay->'cheque'->>'number'), v_amount,
              (v_pay->'cheque'->>'due_date')::date, 'sale', v_sale_id, v_m.user_id)
      returning id into v_cheque;
    end if;
    insert into hri.sale_payments (org_id, sale_id, method, amount, cheque_id, reference)
    values (p_org, v_sale_id, v_method, v_amount, v_cheque,
            case when v_method in ('card', 'transfer') then nullif(left(trim(coalesce(v_pay->>'reference', '')), 40), '') end);
  end loop;

  -- ── Credit ──
  if v_credit > 0 then
    if v_cust.id is null then perform hri.fail('customer_required_for_credit'); end if;
    v_needs := array_append(v_needs, 'sales.credit');
    if v_cust.balance + v_credit > v_cust.credit_limit then
      v_needs := array_append(v_needs, 'sales.credit_over_limit');
      v_context := v_context || jsonb_build_object('customer', v_cust.name, 'credit_limit', v_cust.credit_limit,
                                                   'balance', v_cust.balance, 'credit', v_credit);
    end if;
  end if;

  -- Anything the cashier's own role does not allow needs a manager's approval.
  v_approver := hri.authorize(p_org, v_m, v_needs, (p_sale->>'approval_id')::uuid, 'sale ' || v_code, v_context);

  update hri.sales set
    subtotal = v_subtotal, discount_total = v_line_disc + v_global, vat_total = v_vat, total = v_total,
    paid_total = v_paid, change_given = v_change, credit_amount = v_credit, due_remaining = v_credit, approved_by = v_approver
  where id = v_sale_id;

  if v_credit > 0 then
    perform hri.post_customer(p_org, v_cust.id, 'sale', v_credit, 'sale', v_sale_id, v_code);
  end if;
  perform hri.post_cash(p_org, v_sess.id, 'sale', v_cash, 'sale', v_sale_id, v_code);

  if cardinality(v_needs) > 0 and (v_approver is not null or v_line_disc + v_global > 0 or 'sales.price_override' = any (v_needs)) then
    perform hri.audit(p_org, 'sale.exception', 'sale', v_sale_id,
      jsonb_build_object('ticket', v_code, 'needs', to_jsonb(v_needs), 'approved_by', v_approver) || v_context);
  end if;

  return hri.sale_json(v_sale_id);
end $$;

-- ───────────────────────── Cancelling a ticket ─────────────────────────
-- As before, with one more rule: a ticket that carries an invoice is not cancelled. Its number stays in the
-- year's list for ever; goods that come back are taken back with a return.
create or replace function public.void_sale(p_org uuid, p_sale_id uuid, p_reason text, p_approval_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m        hri.memberships := hri.require(p_org, 'sales.create', true);
  v_s        hri.sales;
  v_sess     hri.cash_sessions;
  v_reg      hri.registers;
  v_approver uuid;
  v_cash     numeric;
  r          record;
begin
  if length(trim(coalesce(p_reason, ''))) < 3 then perform hri.fail('reason_required'); end if;
  select * into v_s from hri.sales where id = p_sale_id and org_id = p_org for update;
  if not found then perform hri.fail('sale_not_found'); end if;
  perform hri.check_store(v_m, v_s.store_id);
  if v_s.status <> 'completed' then perform hri.fail('sale_already_voided'); end if;
  if exists (select 1 from hri.invoices where sale_id = v_s.id) then
    perform hri.fail('sale_invoiced', jsonb_build_object('number', (select number from hri.invoices where sale_id = v_s.id)));
  end if;
  select * into v_sess from hri.cash_sessions where id = v_s.cash_session_id;
  if v_sess.status <> 'open' then perform hri.fail('void_window_closed'); end if;
  if exists (select 1 from hri.sale_returns where sale_id = v_s.id) then perform hri.fail('sale_has_returns'); end if;
  if v_s.due_remaining < v_s.credit_amount then perform hri.fail('sale_has_payments'); end if;

  v_approver := hri.authorize(p_org, v_m, array['sales.void'], p_approval_id, 'void ' || v_s.ticket_code);
  select * into v_reg from hri.registers where id = v_s.register_id;

  for r in select l.product_id, l.unit_qty, l.unit_cost, p.track_stock
             from hri.sale_lines l join hri.products p on p.id = l.product_id where l.sale_id = v_s.id loop
    if r.track_stock then
      perform hri.move_stock(p_org, v_reg.warehouse_id, r.product_id, r.unit_qty, 'void', 'sale', v_s.id, r.unit_cost, v_s.ticket_code);
    end if;
  end loop;

  if v_s.credit_amount > 0 then
    perform hri.post_customer(p_org, v_s.customer_id, 'void', -v_s.credit_amount, 'sale', v_s.id, v_s.ticket_code);
  end if;
  select coalesce(sum(amount), 0) into v_cash from hri.sale_payments where sale_id = v_s.id and method = 'cash';
  perform hri.post_cash(p_org, v_sess.id, 'void', -v_cash, 'sale', v_s.id, v_s.ticket_code);
  update hri.cheques set status = 'cancelled', updated_at = now() where source_type = 'sale' and source_id = v_s.id;

  update hri.sales set status = 'voided', due_remaining = 0, voided_at = now(), voided_by = v_m.user_id, void_reason = trim(p_reason)
   where id = v_s.id;
  perform hri.audit(p_org, 'sale.voided', 'sale', v_s.id,
    jsonb_build_object('ticket', v_s.ticket_code, 'total', v_s.total, 'reason', trim(p_reason), 'approved_by', v_approver));
  return hri.sale_json(v_s.id);
end $$;
