-- Offers (idea3): the price list a shop sends its customers, and quotes ("Devis").
--
-- The price list ("Liste de prix"): the products of some or all families at one price level (détail,
-- demi-gros or gros), with the quantity from which a price applies, each pack's price, and the shop's
-- name and phone. The screen draws it, prints it and shares it; the database only says what is in it
-- and who may see which level:
--   · the détail list: anyone who may see the products (the price is on every shelf already);
--   · the demi-gros and gros lists: the new right catalog.price_lists (owner and gérant by default).
--
-- Quotes ("Devis"): DV-2026-0001, numbered per shop and per year without a gap, like the invoices.
--   · lines from products, each at its own level (détail, demi-gros, gros), the price by quantity applied
--     as at the till; an optional discount; a date until which it holds (15 days by default); a note.
--   · the prices are written on the quote's lines: a product whose price changes later does not change
--     the quote. Changing a quote keeps the price of a line that stays the same (product, pack, level)
--     unless the screen asks for today's prices.
--   · states kept: draft, sent, accepted, refused. Shown: also "expired" (a draft or a sent quote whose
--     date has passed, worked out from the date, never stored) and "sold" (turned into a sale).
--   · "Transformer en vente": the till loads the quote's lines and levels and the caissier cashes the
--     ticket the usual way; sell_quote then saves the sale through create_sale (stock, cash, credit,
--     approvals, all as for any sale) and marks the quote accepted with the sale's ticket, in one go.
--     A quote is sold once only.
-- Rights: quotes.manage (owner, gérant) creates, changes and moves a quote; everyone at the till sees
-- the quotes; quotes.sell (owner, gérant, caissier by default; the owner can take it from a role)
-- turns a quote into a sale, and a caissier only a quote the customer accepted.

-- ───────────────────────── Rights ─────────────────────────
insert into hri.permissions (key, grp, sort, gerant, caissier, locked, module) values
  ('quotes.manage',           'till',    90, true,  false, false, 'till'),   -- create, change, send, accept or refuse a quote
  ('quotes.sell',             'till',    95, true,  true,  false, 'till'),   -- turn a quote into a sale at the till (a caissier: an accepted one)
  ('catalog.price_lists',     'stock',   25, true,  false, false, 'till')    -- make the demi-gros and gros price lists
on conflict (key) do nothing;

-- ───────────────────────── Tables ─────────────────────────
-- One counter per shop and per year: DV-2026-0001, DV-2026-0002…
create table if not exists hri.quote_counters (
  org_id   uuid not null references hri.organizations (id) on delete cascade,
  year     integer not null,
  last_no  integer not null default 0,
  primary key (org_id, year)
);

create table if not exists hri.quotes (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references hri.organizations (id) on delete cascade,
  client_uuid       uuid not null,                        -- made on the device: a retry never makes a second quote
  year              integer not null,
  seq               integer not null,
  number            text not null,
  customer_id       uuid references hri.customers (id) on delete set null,
  customer_name     text not null,
  customer_phone    text,
  customer_address  text,
  customer_ice      text,
  status            text not null default 'draft' check (status in ('draft', 'sent', 'accepted', 'refused')),
  valid_until       date not null,
  discount          numeric(14,2) not null default 0 check (discount >= 0),
  subtotal          numeric(14,2) not null default 0,     -- the lines, before the discount
  total             numeric(14,2) not null default 0,     -- what the customer pays, VAT included
  vat_total         numeric(14,2) not null default 0,     -- the VAT inside the total
  note              text,
  sale_id           uuid references hri.sales (id) on delete set null,
  sale_code         text,                                 -- the ticket it became, kept even if the sale row goes
  sold_at           timestamptz,
  sold_by           uuid,
  sent_at           timestamptz,
  decided_at        timestamptz,
  created_by        uuid not null,
  created_at        timestamptz not null default now(),
  updated_by        uuid,
  updated_at        timestamptz not null default now(),
  unique (org_id, year, seq),
  unique (org_id, number),
  unique (org_id, client_uuid)
);
create index if not exists quotes_org_created on hri.quotes (org_id, created_at desc);
create unique index if not exists quotes_one_sale on hri.quotes (sale_id) where sale_id is not null;

create table if not exists hri.quote_lines (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references hri.organizations (id) on delete cascade,
  quote_id      uuid not null references hri.quotes (id) on delete cascade,
  line_no       integer not null,
  product_id    uuid references hri.products (id) on delete set null,
  packaging_id  uuid references hri.product_packagings (id) on delete set null,
  label         text not null,
  label_ar      text,
  unit          text,
  qty           numeric(14,3) not null check (qty > 0),
  unit_qty      numeric(14,3) not null,                   -- in the product's own unit (a carton of 12 counts 12)
  price_level   text not null check (price_level in ('detail', 'demi_gros', 'gros')),
  list_price    numeric(14,2) not null,                   -- the level's price the day it was quoted
  unit_price    numeric(14,2) not null check (unit_price >= 0),   -- the price quoted (VAT included)
  vat_rate      numeric(5,2) not null,
  line_total    numeric(14,2) not null,
  net_total     numeric(14,2) not null,                   -- after its share of the quote's discount
  unique (quote_id, line_no)
);
create index if not exists quote_lines_quote on hri.quote_lines (quote_id);

alter table hri.quote_counters enable row level security;
alter table hri.quotes enable row level security;
alter table hri.quote_lines enable row level security;
revoke all on hri.quote_counters, hri.quotes, hri.quote_lines from public, anon, authenticated;

-- ───────────────────────── Helpers ─────────────────────────
-- The state a quote is shown in: what is kept, or "expired" when a draft or a sent quote is past its
-- date on the shop's clock, or "sold" once it became a sale.
create or replace function hri.quote_state(q hri.quotes, p_today date) returns text
language sql immutable as $$
  select case
    when q.sale_id is not null or q.sold_at is not null then 'sold'
    when q.status in ('draft', 'sent') and q.valid_until < p_today then 'expired'
    else q.status
  end
$$;
revoke all on function hri.quote_state(hri.quotes, date) from public, anon, authenticated;

-- The quote as the screens and the printed page read it: lines, totals, the VAT by rate (prices include
-- VAT, as on tickets and invoices), the customer and the shop with its legal identifiers.
create or replace function hri.quote_json(p_quote uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'id', q.id, 'number', q.number, 'year', q.year, 'client_uuid', q.client_uuid,
    'status', q.status, 'state', hri.quote_state(q, hri.shop_today(q.org_id)),
    'valid_until', q.valid_until, 'note', q.note,
    'customer', jsonb_build_object('id', q.customer_id, 'name', q.customer_name, 'phone', q.customer_phone,
                                   'address', q.customer_address, 'ice', q.customer_ice,
                                   'price_level', (select c.price_level from hri.customers c where c.id = q.customer_id and c.is_active)),
    'subtotal', q.subtotal, 'discount', q.discount, 'total', q.total, 'vat_total', q.vat_total,
    'total_ht', q.total - q.vat_total,
    'has_vat', exists (select 1 from hri.quote_lines l where l.quote_id = q.id and l.vat_rate > 0),
    'lines', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', l.id, 'line_no', l.line_no, 'product_id', l.product_id, 'packaging_id', l.packaging_id,
        'label', l.label, 'label_ar', l.label_ar, 'unit', l.unit, 'qty', l.qty, 'unit_qty', l.unit_qty,
        'price_level', l.price_level, 'list_price', l.list_price, 'unit_price', l.unit_price, 'vat_rate', l.vat_rate,
        'line_total', l.line_total, 'net_total', l.net_total,
        'unit_ht', round((l.line_total - round(l.line_total * l.vat_rate / (100 + l.vat_rate), 2)) / l.qty, 2),
        'total_ht', l.line_total - round(l.line_total * l.vat_rate / (100 + l.vat_rate), 2)) order by l.line_no), '[]'::jsonb)
        from hri.quote_lines l where l.quote_id = q.id),
    'vat', (
      select coalesce(jsonb_agg(jsonb_build_object('rate', v.vat_rate, 'base', v.base, 'vat', v.vat, 'total', v.base + v.vat) order by v.vat_rate), '[]'::jsonb)
        from (select l.vat_rate,
                     sum(l.net_total - round(l.net_total * l.vat_rate / (100 + l.vat_rate), 2)) as base,
                     sum(round(l.net_total * l.vat_rate / (100 + l.vat_rate), 2)) as vat
                from hri.quote_lines l where l.quote_id = q.id group by l.vat_rate) v),
    'sale', case when q.sale_id is not null or q.sale_code is not null
                 then jsonb_build_object('id', q.sale_id, 'code', q.sale_code, 'at', q.sold_at,
                                         'by_name', (select full_name from hri.profiles where user_id = q.sold_by)) end,
    'created_at', q.created_at, 'updated_at', q.updated_at, 'sent_at', q.sent_at, 'decided_at', q.decided_at,
    'created_by_name', (select full_name from hri.profiles where user_id = q.created_by),
    'seller', (select jsonb_build_object('name', coalesce(i.legal_name, o.name), 'sign', o.name, 'address', o.address, 'city', o.city,
                                         'phone', o.phone, 'ice', o.ice, 'tax_id', i.tax_id, 'rc', i.rc, 'patente', i.patente,
                                         'invoice_note', i.invoice_note)
                 from hri.organizations o left join hri.org_identity i on i.org_id = o.id where o.id = q.org_id))
  from hri.quotes q
  where q.id = p_quote
$$;
revoke all on function hri.quote_json(uuid) from public, anon, authenticated;

-- ───────────────────────── Making and changing a quote ─────────────────────────
-- p_quote = { id? (to change one), client_uuid (a new one), customer_id? | customer_name + customer_phone?,
--             valid_until?, discount?, note?, reprice?,
--             lines: [{ product_id, packaging_id?, qty, price_level? }] }
-- A changed quote that the customer had accepted goes back to "sent", a refused one back to "draft":
-- what the customer answered was about the quote before the change.
create or replace function public.save_quote(p_org uuid, p_quote jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m        hri.memberships := hri.require(p_org, 'quotes.manage', true);
  v_org      hri.organizations;
  v_id       uuid := (p_quote->>'id')::uuid;
  v_client   uuid := (p_quote->>'client_uuid')::uuid;
  v_q        hri.quotes;
  v_new      boolean := (p_quote->>'id') is null;
  v_cust     hri.customers;
  v_name     text;
  v_phone    text;
  v_addr     text;
  v_ice      text;
  v_today    date;
  v_until    date;
  v_disc     numeric := round(coalesce((p_quote->>'discount')::numeric, 0), 2);
  v_note     text := nullif(left(trim(coalesce(p_quote->>'note', '')), 500), '');
  v_reprice  boolean := coalesce((p_quote->>'reprice')::boolean, false);
  v_old      jsonb := '[]'::jsonb;
  v_keep     jsonb;
  v_line     jsonb;
  v_i        integer := 0;
  v_p        hri.products;
  v_pk       hri.product_packagings;
  v_qty      numeric;
  v_unit_qty numeric;
  v_lvl      text;
  v_auto     text;
  v_list     numeric;
  v_auto_p   numeric;
  v_price    numeric;
  v_gross    numeric;
  v_qtys     jsonb;
  v_sub      numeric := 0;
  v_total    numeric;
  v_diff     numeric;
  v_vat      numeric;
  v_status   text;
  v_year     integer;
  v_seq      integer;
  v_no       text;
begin
  select * into v_org from hri.organizations where id = p_org;
  v_today := (now() at time zone v_org.timezone)::date;

  if v_new then
    if v_client is null then perform hri.fail('client_uuid_required'); end if;
    -- The same quote sent twice (a retry) is answered with the first one.
    select * into v_q from hri.quotes where org_id = p_org and client_uuid = v_client;
    if found then return hri.quote_json(v_q.id) || jsonb_build_object('duplicate', true); end if;
  else
    select * into v_q from hri.quotes where id = v_id and org_id = p_org for update;
    if not found then perform hri.fail('quote_not_found'); end if;
    if v_q.sale_id is not null or v_q.sold_at is not null then
      perform hri.fail('quote_already_sold', jsonb_build_object('number', v_q.number, 'ticket', coalesce(v_q.sale_code, '—')));
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('product_id', l.product_id, 'packaging_id', l.packaging_id, 'price_level', l.price_level,
                                                 'unit_price', l.unit_price, 'list_price', l.list_price)), '[]'::jsonb)
      into v_old from hri.quote_lines l where l.quote_id = v_q.id;
  end if;

  -- ── The customer: a card of the shop, or a name typed in ──
  if nullif(p_quote->>'customer_id', '') is not null then
    select * into v_cust from hri.customers where id = (p_quote->>'customer_id')::uuid and org_id = p_org and is_active;
    if not found then perform hri.fail('customer_not_found'); end if;
    v_name := v_cust.name;
    v_phone := v_cust.phone;
    v_addr := nullif(concat_ws(', ', nullif(trim(v_cust.address), ''), nullif(trim(v_cust.city), '')), '');
    v_ice := v_cust.ice;
  else
    v_name := left(trim(coalesce(p_quote->>'customer_name', '')), 120);
    if length(v_name) < 2 then perform hri.fail('quote_customer_required'); end if;
    v_phone := nullif(left(trim(coalesce(p_quote->>'customer_phone', '')), 30), '');
  end if;

  -- ── Until when it holds ──
  v_until := coalesce((p_quote->>'valid_until')::date, case when v_new then v_today + 15 else v_q.valid_until end);
  if v_until < v_today then perform hri.fail('quote_date_past'); end if;
  if v_until > v_today + 366 then perform hri.fail('bad_value', jsonb_build_object('field', 'valid_until')); end if;

  if jsonb_typeof(p_quote->'lines') is distinct from 'array' or jsonb_array_length(p_quote->'lines') = 0 then
    perform hri.fail('empty_quote');
  end if;
  if jsonb_array_length(p_quote->'lines') > 200 then perform hri.fail('bad_value', jsonb_build_object('field', 'lines')); end if;

  -- ── The quote's row first (its lines point to it) ──
  if v_new then
    v_year := extract(year from now() at time zone v_org.timezone)::integer;
    insert into hri.quote_counters as k (org_id, year, last_no) values (p_org, v_year, 1)
    on conflict (org_id, year) do update set last_no = k.last_no + 1
    returning k.last_no into v_seq;
    v_no := 'DV-' || v_year || '-' || lpad(v_seq::text, 4, '0');
    insert into hri.quotes (org_id, client_uuid, year, seq, number, customer_id, customer_name, customer_phone, customer_address, customer_ice,
                            valid_until, note, created_by, updated_by)
    values (p_org, v_client, v_year, v_seq, v_no, v_cust.id, v_name, v_phone, v_addr, v_ice, v_until, v_note, v_m.user_id, v_m.user_id)
    returning * into v_q;
  else
    v_status := case v_q.status when 'accepted' then 'sent' when 'refused' then 'draft' else v_q.status end;
    update hri.quotes set customer_id = v_cust.id, customer_name = v_name, customer_phone = v_phone, customer_address = v_addr,
                          customer_ice = v_ice, valid_until = v_until, note = v_note, status = v_status,
                          decided_at = case when v_status = v_q.status then decided_at end,
                          updated_by = v_m.user_id, updated_at = now()
     where id = v_q.id;
    delete from hri.quote_lines where quote_id = v_q.id;
  end if;

  -- How much of each product the whole quote takes, in the product's own unit: the price by quantity looks
  -- at the whole quote, as the till looks at the whole ticket.
  select coalesce(jsonb_object_agg(t.pid, t.q), '{}'::jsonb) into v_qtys from (
    select l->>'product_id' as pid,
           sum((l->>'qty')::numeric * coalesce((select k.units from hri.product_packagings k where k.id = (nullif(l->>'packaging_id', ''))::uuid), 1)) as q
      from jsonb_array_elements(p_quote->'lines') l
     where l->>'product_id' is not null
     group by 1) t;

  for v_line in select * from jsonb_array_elements(p_quote->'lines') loop
    v_i := v_i + 1;
    v_qty := (v_line->>'qty')::numeric;
    if v_qty is null or v_qty <= 0 or v_qty > 1000000 or round(v_qty, 3) <> v_qty then
      perform hri.fail('bad_quantity', jsonb_build_object('line', v_i));
    end if;
    select * into v_p from hri.products where id = (v_line->>'product_id')::uuid and org_id = p_org and is_active;
    if not found then perform hri.fail('product_not_found', jsonb_build_object('line', v_i)); end if;
    v_pk := null;
    if nullif(v_line->>'packaging_id', '') is not null then
      select * into v_pk from hri.product_packagings where id = (v_line->>'packaging_id')::uuid and product_id = v_p.id and is_active;
      if not found then perform hri.fail('packaging_not_found', jsonb_build_object('line', v_i)); end if;
    end if;
    -- Only loose goods sold by weight take a decimal quantity, as at the till.
    if (v_pk.id is not null or not v_p.sold_by_weight) and v_qty <> trunc(v_qty) then
      perform hri.fail('bad_quantity', jsonb_build_object('line', v_i, 'product', v_p.name));
    end if;
    v_unit_qty := round(v_qty * coalesce(v_pk.units, 1), 3);

    v_lvl := coalesce(nullif(v_line->>'price_level', ''), 'detail');
    if v_lvl not in ('detail', 'demi_gros', 'gros') then perform hri.fail('bad_value', jsonb_build_object('field', 'price_level')); end if;
    v_list := hri.price_for(v_p, v_pk, v_lvl);
    v_auto := hri.auto_level(v_p, coalesce((v_qtys->>(v_p.id::text))::numeric, v_unit_qty));
    if v_auto <> v_lvl then
      v_auto_p := hri.price_for(v_p, v_pk, v_auto);
      if v_auto_p < v_list then v_lvl := v_auto; v_list := v_auto_p; end if;
    end if;
    v_price := v_list;

    -- A line that stays as it was keeps the price it was quoted at.
    if not v_reprice then
      select x into v_keep from jsonb_array_elements(v_old) x
       where x->>'product_id' = v_p.id::text and coalesce(x->>'packaging_id', '') = coalesce(v_pk.id::text, '') and x->>'price_level' = v_lvl
       limit 1;
      if v_keep is not null then
        v_price := (v_keep->>'unit_price')::numeric;
        v_list := (v_keep->>'list_price')::numeric;
      end if;
    end if;

    v_gross := round(v_qty * v_price, 2);
    v_sub := v_sub + v_gross;
    insert into hri.quote_lines (org_id, quote_id, line_no, product_id, packaging_id, label, label_ar, unit, qty, unit_qty, price_level,
                                 list_price, unit_price, vat_rate, line_total, net_total)
    values (p_org, v_q.id, v_i, v_p.id, v_pk.id,
            left(v_p.name || case when v_pk.id is not null then ' · ' || v_pk.label else '' end, 200),
            case when v_p.name_ar is not null then left(v_p.name_ar || case when v_pk.id is not null then ' · ' || coalesce(v_pk.label_ar, v_pk.label) else '' end, 200) end,
            case when v_pk.id is null then v_p.unit end,
            v_qty, v_unit_qty, v_lvl, v_list, v_price, v_p.vat_rate, v_gross, v_gross);
  end loop;

  -- ── Totals: the discount spread over the lines for the VAT, the cents left by rounding on the biggest line ──
  if v_disc < 0 or v_disc > v_sub then perform hri.fail('bad_discount'); end if;
  v_total := v_sub - v_disc;
  if v_disc > 0 and v_sub > 0 then
    update hri.quote_lines set net_total = round(line_total * v_total / v_sub, 2) where quote_id = v_q.id;
    select v_total - sum(net_total) into v_diff from hri.quote_lines where quote_id = v_q.id;
    if v_diff <> 0 then
      update hri.quote_lines set net_total = net_total + v_diff
       where id = (select id from hri.quote_lines where quote_id = v_q.id order by line_total desc, line_no limit 1);
    end if;
  end if;
  select coalesce(sum(round(net_total * vat_rate / (100 + vat_rate), 2)), 0) into v_vat from hri.quote_lines where quote_id = v_q.id;
  update hri.quotes set subtotal = v_sub, discount = v_disc, total = v_total, vat_total = v_vat where id = v_q.id;

  perform hri.audit(p_org, case when v_new then 'quote.created' else 'quote.changed' end, 'quote', v_q.id,
    jsonb_build_object('number', v_q.number, 'customer', v_name, 'total', v_total));
  return hri.quote_json(v_q.id);
end $$;

-- Moves a quote: draft → sent → accepted or refused (and back, while it is not sold). A quote past its
-- date cannot be accepted: its date is changed first, so the prices are looked at again.
create or replace function public.set_quote_status(p_org uuid, p_quote uuid, p_status text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'quotes.manage', true);
  v_q     hri.quotes;
  v_today date := hri.shop_today(p_org);
begin
  if p_status is null or p_status not in ('draft', 'sent', 'accepted', 'refused') then
    perform hri.fail('bad_value', jsonb_build_object('field', 'status'));
  end if;
  select * into v_q from hri.quotes where id = p_quote and org_id = p_org for update;
  if not found then perform hri.fail('quote_not_found'); end if;
  if v_q.sale_id is not null or v_q.sold_at is not null then
    perform hri.fail('quote_already_sold', jsonb_build_object('number', v_q.number, 'ticket', coalesce(v_q.sale_code, '—')));
  end if;
  if p_status = v_q.status then return hri.quote_json(v_q.id); end if;
  if p_status = 'accepted' and v_q.valid_until < v_today then
    perform hri.fail('quote_expired', jsonb_build_object('number', v_q.number, 'date', to_char(v_q.valid_until, 'DD/MM/YYYY')));
  end if;
  update hri.quotes set status = p_status,
                        sent_at = case when p_status = 'sent' then coalesce(sent_at, now()) else sent_at end,
                        decided_at = case when p_status in ('accepted', 'refused') then now() end,
                        updated_by = v_m.user_id, updated_at = now()
   where id = v_q.id;
  perform hri.audit(p_org, 'quote.status', 'quote', v_q.id,
    jsonb_build_object('number', v_q.number, 'from', v_q.status, 'to', p_status, 'customer', v_q.customer_name));
  return hri.quote_json(v_q.id);
end $$;

-- ───────────────────────── Reading ─────────────────────────
-- p_filter = { q?, state? (draft, sent, accepted, refused, expired, sold, or waiting: sent and not past its
-- date, or accepted and not sold yet), limit? }. Everyone at the till may read the quotes.
create or replace function public.list_quotes(p_org uuid, p_filter jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'sales.create');
  v_today date := hri.shop_today(p_org);
  v_q     text := nullif(lower(trim(coalesce(p_filter->>'q', ''))), '');
  v_state text := nullif(p_filter->>'state', '');
  v_limit integer := least(greatest(coalesce((p_filter->>'limit')::integer, 150), 1), 500);
begin
  return coalesce((
    select jsonb_agg(r.j order by r.created_at desc)
      from (
        select q.created_at, jsonb_build_object(
                 'id', q.id, 'number', q.number, 'status', q.status, 'state', hri.quote_state(q, v_today),
                 'customer_name', q.customer_name, 'customer_id', q.customer_id, 'customer_phone', q.customer_phone,
                 'total', q.total, 'valid_until', q.valid_until, 'created_at', q.created_at,
                 'sale_code', q.sale_code, 'lines', (select count(*) from hri.quote_lines l where l.quote_id = q.id)) as j
          from hri.quotes q
         where q.org_id = p_org
           and (v_q is null or lower(q.number) like '%' || v_q || '%' or lower(q.customer_name) like '%' || v_q || '%'
                or coalesce(q.customer_phone, '') like '%' || v_q || '%' or lower(coalesce(q.sale_code, '')) like '%' || v_q || '%')
           and (v_state is null
                or (v_state = 'waiting' and hri.quote_state(q, v_today) in ('sent', 'accepted'))
                or hri.quote_state(q, v_today) = v_state)
         order by q.created_at desc
         limit v_limit) r
  ), '[]'::jsonb);
end $$;

create or replace function public.get_quote(p_org uuid, p_quote uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'sales.create');
begin
  if not exists (select 1 from hri.quotes where id = p_quote and org_id = p_org) then perform hri.fail('quote_not_found'); end if;
  return hri.quote_json(p_quote);
end $$;

-- Who may turn this quote into a sale now, or a refusal that says why in plain words.
create or replace function hri.quote_can_sell(p_org uuid, p_m hri.memberships, q hri.quotes) returns void
language plpgsql stable as $$
begin
  if q.sale_id is not null or q.sold_at is not null then
    perform hri.fail('quote_already_sold', jsonb_build_object('number', q.number, 'ticket', coalesce(q.sale_code, '—')));
  end if;
  if q.status = 'refused' then perform hri.fail('quote_refused', jsonb_build_object('number', q.number)); end if;
  if q.status <> 'accepted' then
    -- Those who manage quotes may sell a quote the customer accepts at the counter; a caissier waits for the yes.
    if not hri.role_allows(p_org, p_m.role, 'quotes.manage') then
      perform hri.fail('quote_not_accepted', jsonb_build_object('number', q.number));
    end if;
    if q.valid_until < hri.shop_today(p_org) then
      perform hri.fail('quote_expired', jsonb_build_object('number', q.number, 'date', to_char(q.valid_until, 'DD/MM/YYYY')));
    end if;
  end if;
end $$;
revoke all on function hri.quote_can_sell(uuid, hri.memberships, hri.quotes) from public, anon, authenticated;

-- What the till needs to load a quote: its lines with the price quoted and today's price at the same
-- level (with the price by quantity, as the till will work it out), and the customer's card if it is
-- still there. Refused, in plain words, when the quote cannot be sold by this person now.
create or replace function public.quote_for_till(p_org uuid, p_quote uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'quotes.sell');
  v_q    hri.quotes;
  v_qtys jsonb;
begin
  select * into v_q from hri.quotes where id = p_quote and org_id = p_org;
  if not found then perform hri.fail('quote_not_found'); end if;
  perform hri.quote_can_sell(p_org, v_m, v_q);
  select coalesce(jsonb_object_agg(t.pid, t.q), '{}'::jsonb) into v_qtys from (
    select l.product_id::text as pid, sum(l.qty * coalesce(k.units, 1)) as q
      from hri.quote_lines l left join hri.product_packagings k on k.id = l.packaging_id
     where l.quote_id = v_q.id and l.product_id is not null group by 1) t;
  return hri.quote_json(v_q.id) || jsonb_build_object('lines', (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id, 'line_no', l.line_no, 'product_id', l.product_id, 'packaging_id', l.packaging_id, 'label', l.label, 'label_ar', l.label_ar,
      'qty', l.qty, 'price_level', l.price_level, 'unit_price', l.unit_price, 'list_price', l.list_price,
      'available', p.id is not null and p.is_active and (l.packaging_id is null or k.id is not null and k.is_active),
      'today_price', case when p.id is not null then
          least(hri.price_for(p, k, l.price_level),
                hri.price_for(p, k, hri.auto_level(p, coalesce((v_qtys->>(p.id::text))::numeric, l.unit_qty)))) end
    ) order by l.line_no), '[]'::jsonb)
      from hri.quote_lines l
      left join hri.products p on p.id = l.product_id
      left join hri.product_packagings k on k.id = l.packaging_id
     where l.quote_id = v_q.id));
end $$;

-- ───────────────────────── The sale of a quote ─────────────────────────
-- The till's ticket, loaded from the quote and cashed the usual way. p_sale is exactly what create_sale
-- takes: the sale goes through create_sale (stock, cash, credit, a manager's approval when one is needed),
-- and in the same step the quote is marked accepted with the ticket's number. A quote is sold once: a
-- second sale is refused, the same sale sent again (a retry) gets the same ticket back.
create or replace function public.sell_quote(p_org uuid, p_quote uuid, p_sale jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'quotes.sell', true);
  v_q     hri.quotes;
  v_prev  hri.sales;
  v_sale  jsonb;
  v_note  text;
begin
  select * into v_q from hri.quotes where id = p_quote and org_id = p_org for update;
  if not found then perform hri.fail('quote_not_found'); end if;
  if v_q.sale_id is not null then
    select * into v_prev from hri.sales where id = v_q.sale_id;
    if v_prev.client_uuid is not null and v_prev.client_uuid::text = p_sale->>'client_uuid' then
      return hri.sale_json(v_prev.id) || jsonb_build_object('duplicate', true, 'quote', v_q.number);
    end if;
  end if;
  perform hri.quote_can_sell(p_org, v_m, v_q);

  -- The ticket says which quote it comes from.
  v_note := nullif(trim(coalesce(p_sale->>'note', '')), '');
  if v_note is null or position(v_q.number in v_note) = 0 then
    v_note := left(concat_ws(' · ', v_q.number, v_note), 200);
  end if;
  v_sale := public.create_sale(p_org, p_sale || jsonb_build_object('note', v_note));
  if coalesce((v_sale->>'duplicate')::boolean, false) and exists (select 1 from hri.quotes where sale_id = (v_sale->>'id')::uuid) then
    perform hri.fail('quote_already_sold', jsonb_build_object('number', v_q.number, 'ticket', v_sale->>'ticket_code'));
  end if;

  update hri.quotes set status = 'accepted', decided_at = coalesce(case when status = 'accepted' then decided_at end, now()),
                        sale_id = (v_sale->>'id')::uuid, sale_code = v_sale->>'ticket_code', sold_at = now(), sold_by = v_m.user_id,
                        updated_at = now()
   where id = v_q.id;
  perform hri.audit(p_org, 'quote.sold', 'quote', v_q.id,
    jsonb_build_object('number', v_q.number, 'ticket', v_sale->>'ticket_code', 'customer', v_q.customer_name,
                       'quoted', v_q.total, 'total', (v_sale->>'total')::numeric));
  return v_sale || jsonb_build_object('quote', v_q.number);
end $$;

-- ───────────────────────── The price list ─────────────────────────
-- p_options = { level: detail | demi_gros | gros, family_ids?: [uuid] (none = all), in_stock?: boolean }.
-- Each product at the level's price, with the quantity from which it applies (the product's step for that
-- level), the cheaper steps below it ("dès 12 : 13,00"), and each pack's price at that level.
-- In stock: some left in any stock room (a product whose stock is not followed counts as in stock).
create or replace function public.price_list(p_org uuid, p_options jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'catalog.view');
  v_level  text := coalesce(nullif(p_options->>'level', ''), 'detail');
  v_fams   uuid[];
  v_stock  boolean := coalesce((p_options->>'in_stock')::boolean, false) and hri.has_module(p_org, 'stock');
begin
  if v_level not in ('detail', 'demi_gros', 'gros') then perform hri.fail('bad_value', jsonb_build_object('field', 'level')); end if;
  if v_level <> 'detail' and not hri.role_allows(p_org, v_m.role, 'catalog.price_lists') then
    perform hri.fail('forbidden', jsonb_build_object('permission', 'catalog.price_lists'));
  end if;
  if jsonb_typeof(p_options->'family_ids') = 'array' and jsonb_array_length(p_options->'family_ids') > 0 then
    select array_agg(x::uuid) into v_fams from jsonb_array_elements_text(p_options->'family_ids') x;
  end if;
  return jsonb_build_object(
    'level', v_level,
    'today', hri.shop_today(p_org),
    'org', (select jsonb_build_object('name', o.name, 'phone', o.phone, 'address', o.address, 'city', o.city, 'ice', o.ice)
              from hri.organizations o where o.id = p_org),
    'products', coalesce((
      select jsonb_agg(x.j order by x.fsort, x.fname, x.pname)
        from (
          select coalesce(f.sort, 1000000) as fsort, coalesce(f.name, '') as fname, lower(p.name) as pname,
                 jsonb_build_object(
                   'id', p.id, 'name', p.name, 'name_ar', p.name_ar, 'unit', p.unit, 'sold_by_weight', p.sold_by_weight,
                   'family_id', p.family_id, 'family_name', f.name, 'family_name_ar', f.name_ar,
                   'price', hri.price_for(p, null, v_level),
                   'from', case v_level when 'gros' then p.gros_from when 'demi_gros' then p.demi_gros_from end,
                   'steps', (
                     select coalesce(jsonb_agg(jsonb_build_object('level', s.lv, 'from', s.n, 'price', hri.price_for(p, null, s.lv)) order by s.pos), '[]'::jsonb)
                       from (values ('demi_gros', p.demi_gros_from, 2), ('gros', p.gros_from, 3)) s(lv, n, pos)
                      where s.n is not null
                        and s.pos > case v_level when 'detail' then 1 when 'demi_gros' then 2 else 3 end
                        and hri.price_for(p, null, s.lv) < hri.price_for(p, null, v_level)),
                   'packs', (
                     select coalesce(jsonb_agg(jsonb_build_object('label', k.label, 'label_ar', k.label_ar, 'units', k.units,
                                                                  'price', hri.price_for(p, k, v_level)) order by k.units), '[]'::jsonb)
                       from hri.product_packagings k where k.product_id = p.id and k.is_active),
                   'in_stock', case when not p.track_stock then true
                                    else (select coalesce(sum(sl.qty), 0) from hri.stock_levels sl where sl.product_id = p.id) > 0 end) as j
            from hri.products p
            left join hri.families f on f.id = p.family_id
           where p.org_id = p_org and p.is_active
             and (v_fams is null or p.family_id = any (v_fams))
             and (not v_stock or not p.track_stock
                  or (select coalesce(sum(sl.qty), 0) from hri.stock_levels sl where sl.product_id = p.id) > 0)
           limit 3000) x
    ), '[]'::jsonb));
end $$;

-- ───────────────────────── Grants ─────────────────────────
revoke execute on function public.save_quote(uuid, jsonb) from public, anon;
grant execute on function public.save_quote(uuid, jsonb) to authenticated;
revoke execute on function public.set_quote_status(uuid, uuid, text) from public, anon;
grant execute on function public.set_quote_status(uuid, uuid, text) to authenticated;
revoke execute on function public.list_quotes(uuid, jsonb) from public, anon;
grant execute on function public.list_quotes(uuid, jsonb) to authenticated;
revoke execute on function public.get_quote(uuid, uuid) from public, anon;
grant execute on function public.get_quote(uuid, uuid) to authenticated;
revoke execute on function public.quote_for_till(uuid, uuid) from public, anon;
grant execute on function public.quote_for_till(uuid, uuid) to authenticated;
revoke execute on function public.sell_quote(uuid, uuid, jsonb) from public, anon;
grant execute on function public.sell_quote(uuid, uuid, jsonb) to authenticated;
revoke execute on function public.price_list(uuid, jsonb) from public, anon;
grant execute on function public.price_list(uuid, jsonb) to authenticated;
