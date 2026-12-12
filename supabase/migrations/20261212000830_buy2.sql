-- HRI · 08.3 · Buying, second round
-- What a real hri meets when goods come in:
--   · discounts on a line, free goods ("12 + 1 gratuit") and a discount on the whole invoice, with the
--     totals before tax, the VAT by rate and the total with tax equal to the supplier's paper to the centime;
--     the real cost of a unit (what was paid ÷ everything received, free units included) feeds the average cost;
--   · new selling prices chosen at the delivery, saved only for people allowed to change prices;
--   · credit notes without goods (avoir): a year-end rebate, a price difference, damaged goods agreed by phone;
--   · deposits on crates and bottles (consigne), with suppliers and with customers;
--   · expiry dates kept as lots;
--   · how much cash was paid to a supplier today and this month (the screens warn past the tax code's limits).
--
-- The suppliers' books still agree:
--   supplier.balance = sum of its ledger = opening_due + sum(invoices' due_remaining) − advance
--   advance = payments not yet placed + credit of returns + credit notes not yet used

-- ───────────────────────── Tables ─────────────────────────
alter table hri.purchases add column prices_ht        boolean not null default false;   -- the paper's prices are before tax
alter table hri.purchases add column discount_pct     numeric(5,2) not null default 0;  -- the invoice's discount, when given in %
alter table hri.purchases add column discount_amount  numeric(14,2) not null default 0; -- the invoice's discount in dirhams
alter table hri.purchases add column total_ht         numeric(14,2);
alter table hri.purchases add column total_vat        numeric(14,2);
alter table hri.purchases add column vat_lines        jsonb;                            -- [{ rate, base, vat, ttc }]

alter table hri.purchase_lines add column list_cost    numeric(14,4);                       -- the price on the paper, per unit or per pack
alter table hri.purchase_lines add column discount_pct numeric(5,2) not null default 0;
alter table hri.purchase_lines add column free_qty     numeric(14,3) not null default 0;    -- base units received free (inside qty)
alter table hri.purchase_lines add column vat_rate     numeric(5,2);

-- A credit note from a supplier, with no goods: it lowers what is owed.
create table hri.supplier_credits (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references hri.organizations (id) on delete cascade,
  supplier_id   uuid not null references hri.suppliers (id) on delete cascade,
  amount        numeric(14,2) not null check (amount > 0),
  reason        text not null check (reason in ('rebate', 'price', 'damaged', 'other')),
  doc_no        text,
  note          text,
  credit_left   numeric(14,2) not null default 0 check (credit_left >= 0),   -- not yet used on an invoice
  created_by    uuid,
  client_uuid   uuid not null,
  created_at    timestamptz not null default now(),
  unique (org_id, client_uuid)
);
create index buy2_supplier_credits_supplier on hri.supplier_credits (supplier_id, created_at desc);
alter table hri.supplier_allocations add column credit_id uuid references hri.supplier_credits (id) on delete cascade;

-- Crates, bottles, pallets, gas bottles: the shop's own short list, with the deposit value of one.
create table hri.deposit_items (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references hri.organizations (id) on delete cascade,
  name        text not null check (length(trim(name)) > 0),
  unit_value  numeric(14,2) not null default 0 check (unit_value >= 0),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);
create unique index buy2_deposit_items_name on hri.deposit_items (org_id, lower(name));

-- Each crate that came in or went out. qty is signed: plus = more open with that partner
-- (crates the shop owes a supplier, crates a customer holds).
create table hri.deposit_moves (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references hri.organizations (id) on delete cascade,
  supplier_id  uuid references hri.suppliers (id) on delete cascade,
  customer_id  uuid references hri.customers (id) on delete cascade,
  item_id      uuid not null references hri.deposit_items (id) on delete cascade,
  direction    text not null check (direction in ('in', 'out')),   -- in: came into the shop · out: left the shop
  qty          numeric(14,3) not null,
  unit_value   numeric(14,2) not null default 0,
  note         text,
  created_by   uuid,
  client_uuid  uuid not null,
  created_at   timestamptz not null default now(),
  unique (org_id, client_uuid),
  check ((supplier_id is null) <> (customer_id is null))
);
create index buy2_deposit_moves_org on hri.deposit_moves (org_id, created_at desc);

-- Goods with an expiry date, as received.
create table hri.stock_lots (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references hri.organizations (id) on delete cascade,
  product_id        uuid not null references hri.products (id) on delete cascade,
  warehouse_id      uuid not null references hri.warehouses (id),
  purchase_id       uuid references hri.purchases (id) on delete set null,
  purchase_line_id  uuid references hri.purchase_lines (id) on delete set null,
  qty_received      numeric(14,3) not null check (qty_received > 0),
  expiry_date       date not null,
  status            text not null default 'open' check (status in ('open', 'sold', 'thrown')),
  loss_id           uuid references hri.stock_losses (id) on delete set null,
  closed_qty        numeric(14,3),
  closed_by         uuid,
  closed_at         timestamptz,
  created_at        timestamptz not null default now()
);
create index buy2_stock_lots_open on hri.stock_lots (org_id, expiry_date) where status = 'open';

-- ───────────────────────── Helpers ─────────────────────────
-- Uses the credit notes still waiting with a supplier on what is owed: the invoice named first, then the oldest.
-- Returns what was used.
create or replace function hri.use_supplier_credits(p_org uuid, p_supplier uuid, p_first uuid default null) returns numeric
language plpgsql as $$
declare
  v_used  numeric := 0;
  v_left  numeric;
  v_take  numeric;
  v_open  numeric;
  r       record;
  i       record;
begin
  for r in select id, credit_left from hri.supplier_credits
            where org_id = p_org and supplier_id = p_supplier and credit_left > 0
            order by created_at, id for update loop
    v_left := r.credit_left;
    -- The invoice named, the debt carried over, then the open invoices, oldest first.
    for i in
      select x.id, x.due_remaining, x.o from (
        select p.id, p.due_remaining, 0 as o, coalesce(p.doc_date, p.created_at::date) as d, p.created_at as c
          from hri.purchases p where p.id = p_first and p.org_id = p_org and p.supplier_id = p_supplier and p.due_remaining > 0
        union all
        select null::uuid, s.opening_due, 1, null::date, null::timestamptz from hri.suppliers s where s.id = p_supplier and s.opening_due > 0
        union all
        select p.id, p.due_remaining, 2, coalesce(p.doc_date, p.created_at::date), p.created_at
          from hri.purchases p where p.org_id = p_org and p.supplier_id = p_supplier and p.due_remaining > 0
           and (p_first is null or p.id <> p_first)) x
       order by x.o, x.d, x.c, x.id
    loop
      exit when v_left <= 0;
      v_take := least(i.due_remaining, v_left);
      if i.id is null then
        update hri.suppliers set opening_due = opening_due - v_take where id = p_supplier;
      else
        update hri.purchases set due_remaining = due_remaining - v_take, credited = credited + v_take where id = i.id;
      end if;
      insert into hri.supplier_allocations (org_id, supplier_id, credit_id, purchase_id, amount) values (p_org, p_supplier, r.id, i.id, v_take);
      v_left := v_left - v_take;
    end loop;
    if v_left <> r.credit_left then
      update hri.supplier_credits set credit_left = v_left where id = r.id;
      v_used := v_used + r.credit_left - v_left;
    end if;
    exit when v_left > 0;   -- nothing more is owed
  end loop;
  if v_used > 0 then
    update hri.suppliers set advance = advance - v_used where id = p_supplier;
  end if;
  return v_used;
end $$;

-- ───────────────────────── Deliveries ─────────────────────────
-- p_purchase = { client_uuid, supplier_id?, warehouse_id, doc_no? (or ref_no), doc_date?, due_date?, note?,
--                prices_ht?            true: the prices on the paper are before tax; the VAT of each product's rate is added
--                discount_pct? | discount_amount?   the discount on the whole invoice (remise), in % or in dirhams
--                lines: [{ product_id, qty, unit_cost, packaging_id?,
--                          discount_pct?        the line's discount
--                          free_qty?            received free, counted like qty (units, or packs with packaging_id)
--                          vat_rate?            when the paper's rate differs from the product's
--                          expiry_date?         kept as a lot
--                          prices?: { detail?, demi_gros?, gros? }   new selling prices of one unit (needs catalog.manage) }]
--                payment?, paid?, pay_from_register_id?, confirm_duplicate?   as before }
-- What is owed is the total with tax. The cost of one unit = the line's share of that total ÷ every unit received.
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
  v_ht       boolean := coalesce((p_purchase->>'prices_ht')::boolean, false);
  v_dpct     numeric := round(coalesce(nullif(trim(p_purchase->>'discount_pct'), '')::numeric, 0), 2);
  v_damt     numeric := round(coalesce(nullif(trim(p_purchase->>'discount_amount'), '')::numeric, 0), 2);
  v_line     jsonb;
  v_p        hri.products;
  v_units    numeric;
  v_n        integer := 0;
  -- one entry per line
  a_line     jsonb[] := '{}';
  a_prod     uuid[] := '{}';
  a_units    numeric[] := '{}';
  a_net      numeric[] := '{}';
  a_rate     numeric[] := '{}';
  a_share    numeric[] := '{}';
  a_vat      numeric[] := '{}';
  v_qty      numeric;
  v_free     numeric;
  v_cost     numeric;
  v_ldisc    numeric;
  v_rate     numeric;
  v_gross    numeric;
  v_sum      numeric := 0;
  v_big      integer;
  v_rest     numeric;
  v_rates    numeric[];
  v_r        numeric;
  v_base     numeric;
  v_gvat     numeric;
  v_vat_all  numeric := 0;
  v_ht_all   numeric := 0;
  v_vlines   jsonb := '[]';
  v_plain    boolean;
  v_bqty     numeric;
  v_bfree    numeric;
  v_ucost    numeric;
  v_ltotal   numeric;
  v_have     numeric;
  v_total    numeric := 0;
  v_lid      uuid;
  v_payment  uuid;
  v_used     numeric := 0;
  v_prices   jsonb;
  v_np       numeric;
  v_changed  integer := 0;
  v_lots     integer := 0;
  v_exp      date;
  i          integer;
begin
  if v_client is null then perform hri.fail('client_uuid_required'); end if;
  if exists (select 1 from hri.purchases where org_id = p_org and client_uuid = v_client) then
    return (select jsonb_build_object('id', p.id, 'duplicate', true, 'total', p.total) from hri.purchases p where p.org_id = p_org and p.client_uuid = v_client);
  end if;
  if not exists (select 1 from hri.warehouses where id = v_wh and org_id = p_org and is_active) then perform hri.fail('warehouse_not_found'); end if;
  if v_sup is not null and not exists (select 1 from hri.suppliers where id = v_sup and org_id = p_org) then perform hri.fail('supplier_not_found'); end if;
  if v_due < v_date then perform hri.fail('due_before_document'); end if;
  if v_sup is not null and v_doc is not null and not coalesce((p_purchase->>'confirm_duplicate')::boolean, false)
     and exists (select 1 from hri.purchases where org_id = p_org and supplier_id = v_sup and lower(doc_no) = lower(v_doc)) then
    perform hri.fail('document_already_received', jsonb_build_object('doc_no', v_doc));
  end if;
  if v_dpct < 0 or v_dpct > 100 or v_damt < 0 then perform hri.fail('bad_discount'); end if;

  -- ── First the paper: each line's amount after its own discount ──
  for v_line in select * from jsonb_array_elements(coalesce(p_purchase->'lines', '[]'::jsonb)) loop
    v_n := v_n + 1;
    select * into v_p from hri.products where id = (v_line->>'product_id')::uuid and org_id = p_org for update;
    if not found then perform hri.fail('product_not_found', jsonb_build_object('line', v_n)); end if;
    v_qty := round((v_line->>'qty')::numeric, 3);
    v_cost := round((v_line->>'unit_cost')::numeric, 4);
    v_free := round(coalesce(nullif(trim(v_line->>'free_qty'), '')::numeric, 0), 3);
    v_ldisc := round(coalesce(nullif(trim(v_line->>'discount_pct'), '')::numeric, 0), 2);
    v_rate := coalesce(nullif(trim(v_line->>'vat_rate'), '')::numeric, v_p.vat_rate);
    if v_qty is null or v_qty <= 0 or v_free < 0 then perform hri.fail('bad_quantity', jsonb_build_object('line', v_n)); end if;
    if v_cost is null or v_cost < 0 then perform hri.fail('bad_price', jsonb_build_object('line', v_n)); end if;
    if v_ldisc < 0 or v_ldisc > 100 then perform hri.fail('bad_discount', jsonb_build_object('line', v_n)); end if;
    if v_rate < 0 or v_rate > 100 then perform hri.fail('bad_value', jsonb_build_object('field', 'vat_rate')); end if;
    v_units := 1;
    if v_line->>'packaging_id' is not null then
      select units into v_units from hri.product_packagings where id = (v_line->>'packaging_id')::uuid and product_id = v_p.id and org_id = p_org;
      if not found then perform hri.fail('packaging_not_found', jsonb_build_object('line', v_n)); end if;
    end if;
    if v_line ? 'prices' and jsonb_typeof(v_line->'prices') = 'object' and v_line->'prices' <> '{}'::jsonb
       and not hri.role_allows(p_org, v_m.role, 'catalog.manage') then
      perform hri.fail('forbidden', jsonb_build_object('permission', 'catalog.manage'));
    end if;
    v_gross := round(v_qty * v_cost, 2);
    a_line := a_line || v_line;
    a_prod := a_prod || v_p.id;
    a_units := a_units || v_units;
    a_net := a_net || (v_gross - round(v_gross * v_ldisc / 100, 2));
    a_rate := a_rate || v_rate;
    v_sum := v_sum + a_net[v_n];
  end loop;
  if v_n = 0 then perform hri.fail('empty_purchase'); end if;

  -- ── The invoice's discount, shared over the lines (the last cent on the biggest line) ──
  if v_damt = 0 and v_dpct > 0 then v_damt := round(v_sum * v_dpct / 100, 2); end if;
  if v_damt > v_sum then perform hri.fail('bad_discount'); end if;
  v_big := 1;
  for i in 1 .. v_n loop
    if a_net[i] > a_net[v_big] then v_big := i; end if;
    a_share := a_share || case when v_sum > 0 then round(v_damt * a_net[i] / v_sum, 2) else 0 end;
  end loop;
  v_rest := v_damt - (select coalesce(sum(x), 0) from unnest(a_share) x);
  a_share[v_big] := a_share[v_big] + v_rest;
  for i in 1 .. v_n loop
    a_net[i] := a_net[i] - a_share[i];
    a_vat := a_vat || 0::numeric;
  end loop;

  -- ── VAT by rate, as the paper adds it ──
  select array_agg(distinct x order by x) into v_rates from unnest(a_rate) x;
  foreach v_r in array v_rates loop
    v_base := 0;
    v_big := null;
    for i in 1 .. v_n loop
      if a_rate[i] = v_r then
        v_base := v_base + a_net[i];
        if v_big is null or a_net[i] > a_net[v_big] then v_big := i; end if;
        if v_ht then a_vat[i] := round(a_net[i] * v_r / 100, 2); end if;
      end if;
    end loop;
    if v_ht then
      v_gvat := round(v_base * v_r / 100, 2);
      v_rest := v_gvat;
      for i in 1 .. v_n loop if a_rate[i] = v_r then v_rest := v_rest - a_vat[i]; end if; end loop;
      a_vat[v_big] := a_vat[v_big] + v_rest;
      v_vlines := v_vlines || jsonb_build_object('rate', v_r, 'base', v_base, 'vat', v_gvat, 'ttc', v_base + v_gvat);
      v_ht_all := v_ht_all + v_base;
      v_vat_all := v_vat_all + v_gvat;
    else
      v_gvat := v_base - round(v_base * 100 / (100 + v_r), 2);
      v_vlines := v_vlines || jsonb_build_object('rate', v_r, 'base', v_base - v_gvat, 'vat', v_gvat, 'ttc', v_base);
      v_ht_all := v_ht_all + v_base - v_gvat;
      v_vat_all := v_vat_all + v_gvat;
    end if;
  end loop;

  insert into hri.purchases (id, org_id, supplier_id, warehouse_id, ref_no, doc_no, doc_date, due_date, note, created_by, client_uuid,
                             prices_ht, discount_pct, discount_amount, total_ht, total_vat, vat_lines)
  values (v_id, p_org, v_sup, v_wh, v_doc, v_doc, v_date, v_due, nullif(trim(p_purchase->>'note'), ''), v_m.user_id, v_client,
          v_ht, case when v_dpct > 0 then v_dpct else 0 end, v_damt, v_ht_all, v_vat_all, v_vlines);

  -- ── Then the goods ──
  for i in 1 .. v_n loop
    v_line := a_line[i];
    select * into v_p from hri.products where id = a_prod[i];
    v_qty := round((v_line->>'qty')::numeric, 3);
    v_cost := round((v_line->>'unit_cost')::numeric, 4);
    v_free := round(coalesce(nullif(trim(v_line->>'free_qty'), '')::numeric, 0), 3);
    v_ldisc := round(coalesce(nullif(trim(v_line->>'discount_pct'), '')::numeric, 0), 2);
    v_units := a_units[i];
    v_bqty := round((v_qty + v_free) * v_units, 3);
    v_bfree := round(v_free * v_units, 3);
    v_ltotal := a_net[i] + a_vat[i];
    v_plain := not v_ht and v_free = 0 and v_ldisc = 0 and v_damt = 0;
    -- What one unit really cost: the line's share of what is paid, over every unit received.
    v_ucost := case when v_plain then round(v_cost / v_units, 4) else round(v_ltotal / v_bqty, 4) end;

    select greatest(coalesce(sum(qty), 0), 0) into v_have from hri.stock_levels where org_id = p_org and product_id = v_p.id;
    update hri.products set cost_price = round((v_have * cost_price + v_bqty * v_ucost) / (v_have + v_bqty), 4), updated_at = now() where id = v_p.id;

    perform hri.move_stock(p_org, v_wh, v_p.id, v_bqty, 'purchase', 'purchase', v_id, v_ucost, v_doc);
    insert into hri.purchase_lines (org_id, purchase_id, product_id, qty, unit_cost, line_total, packaging_id, packs,
                                    list_cost, discount_pct, free_qty, vat_rate)
    values (p_org, v_id, v_p.id, v_bqty, v_ucost, v_ltotal, (v_line->>'packaging_id')::uuid,
            case when v_line->>'packaging_id' is not null then v_qty end, v_cost, v_ldisc, v_bfree, a_rate[i])
    returning id into v_lid;
    v_total := v_total + v_ltotal;

    v_exp := nullif(trim(coalesce(v_line->>'expiry_date', '')), '')::date;
    if v_exp is not null then
      insert into hri.stock_lots (org_id, product_id, warehouse_id, purchase_id, purchase_line_id, qty_received, expiry_date)
      values (p_org, v_p.id, v_wh, v_id, v_lid, v_bqty, v_exp);
      v_lots := v_lots + 1;
    end if;

    -- New selling prices ticked at the delivery.
    v_prices := v_line->'prices';
    if jsonb_typeof(v_prices) = 'object' and v_prices <> '{}'::jsonb then
      foreach v_r in array array[1, 2, 3] loop
        v_np := nullif(trim(coalesce(v_prices->>(case v_r when 1 then 'detail' when 2 then 'demi_gros' else 'gros' end), '')), '')::numeric;
        if v_np is not null and v_np < 0 then perform hri.fail('bad_price', jsonb_build_object('line', i)); end if;
      end loop;
      update hri.products set
        price_detail    = coalesce(round(nullif(trim(coalesce(v_prices->>'detail', '')), '')::numeric, 2), price_detail),
        price_demi_gros = coalesce(round(nullif(trim(coalesce(v_prices->>'demi_gros', '')), '')::numeric, 2), price_demi_gros),
        price_gros      = coalesce(round(nullif(trim(coalesce(v_prices->>'gros', '')), '')::numeric, 2), price_gros),
        updated_at = now()
      where id = v_p.id;
      perform hri.audit(p_org, 'product.price_changed', 'product', v_p.id, jsonb_build_object('product', v_p.name, 'doc_no', v_doc,
        'before', jsonb_build_object('detail', v_p.price_detail, 'demi_gros', v_p.price_demi_gros, 'gros', v_p.price_gros),
        'after', (select jsonb_build_object('detail', x.price_detail, 'demi_gros', x.price_demi_gros, 'gros', x.price_gros) from hri.products x where x.id = v_p.id)));
      v_changed := v_changed + 1;
    end if;
  end loop;

  if v_paid < 0 or v_paid > v_total then perform hri.fail('bad_amount'); end if;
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
  if v_sup is not null then
    v_used := hri.use_supplier_advance(p_org, v_sup);
  end if;
  perform hri.audit(p_org, 'purchase.received', 'purchase', v_id, jsonb_build_object('doc_no', v_doc, 'total', v_total, 'paid', v_paid));
  return jsonb_build_object('id', v_id, 'total', v_total, 'paid', v_paid, 'lines', v_n, 'doc_no', v_doc, 'due_date', v_due,
                            'due_remaining', (select due_remaining from hri.purchases where id = v_id), 'advance_used', v_used,
                            'total_ht', v_ht_all, 'total_vat', v_vat_all, 'vat_lines', v_vlines, 'discount_amount', v_damt,
                            'prices_changed', v_changed, 'lots', v_lots);
end $$;

-- One delivery: as before, with the paper's discounts, free goods, VAT by rate, lots and credit notes used on it.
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
    'prices_ht', v_p.prices_ht, 'discount_pct', v_p.discount_pct, 'discount_amount', v_p.discount_amount,
    'total_ht', v_p.total_ht, 'total_vat', v_p.total_vat, 'vat_lines', coalesce(v_p.vat_lines, '[]'::jsonb),
    'state', hri.purchase_state(v_p.total, v_p.due_remaining, v_p.due_date, v_today),
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'product_id', l.product_id, 'name', pr.name, 'name_ar', pr.name_ar, 'unit', pr.unit,
               'qty', l.qty, 'unit_cost', l.unit_cost, 'line_total', l.line_total, 'returned_qty', l.returned_qty,
               'packs', l.packs, 'pack_label', k.label, 'pack_label_ar', k.label_ar,
               'list_cost', l.list_cost, 'discount_pct', l.discount_pct, 'free_qty', l.free_qty, 'vat_rate', l.vat_rate,
               'expiry_date', (select min(x.expiry_date) from hri.stock_lots x where x.purchase_line_id = l.id)) order by pr.name, l.id)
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
        select 'credit', a.amount, a.created_at, null, (k.created_at at time zone (select o.timezone from hri.organizations o where o.id = p_org))::date, 'valid',
               coalesce(k.doc_no, k.note), null, null, null, null
          from hri.supplier_allocations a join hri.supplier_credits k on k.id = a.credit_id
         where a.purchase_id = v_p.id
        union all
        select 'payment', sp.amount, sp.created_at, sp.method, sp.paid_on, sp.status, sp.note, c.number, c.bank, c.due_date, c.status
          from hri.supplier_payments sp left join hri.cheques c on c.id = sp.cheque_id
         where sp.purchase_id = v_p.id and sp.status <> 'valid') x), '[]'::jsonb),
    'returns', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'total', r.total, 'settle', r.settle, 'reason', r.reason, 'created_at', r.created_at) order by r.created_at)
        from hri.supplier_returns r where r.purchase_id = v_p.id), '[]'::jsonb));
end $$;

-- What the receiving form needs: as before, with the three selling prices and the VAT rate.
create or replace function public.purchase_products(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'purchases.manage');
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'name_ar', p.name_ar, 'unit', p.unit, 'price', p.price_detail, 'cost_price', p.cost_price,
        'price_demi_gros', p.price_demi_gros, 'price_gros', p.price_gros, 'vat_rate', p.vat_rate,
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

-- ───────────────────────── Credit notes (avoir) ─────────────────────────
-- p_credit = { client_uuid, supplier_id, amount, reason: rebate | price | damaged | other, doc_no?, note?,
--              apply?: 'now' (default: on the invoice named, then the oldest) | 'keep' (waits to be used when paying), purchase_id? }
create or replace function public.add_supplier_credit(p_org uuid, p_credit jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m       hri.memberships := hri.require(p_org, 'purchases.manage', true);
  v_client  uuid := (p_credit->>'client_uuid')::uuid;
  v_sup     hri.suppliers;
  v_amount  numeric := round((p_credit->>'amount')::numeric, 2);
  v_reason  text := coalesce(p_credit->>'reason', 'other');
  v_apply   text := coalesce(p_credit->>'apply', 'now');
  v_doc     text := nullif(trim(coalesce(p_credit->>'doc_no', '')), '');
  v_note    text := nullif(trim(coalesce(p_credit->>'note', '')), '');
  v_id      uuid;
  v_used    numeric := 0;
begin
  if v_client is null then perform hri.fail('client_uuid_required'); end if;
  select id into v_id from hri.supplier_credits where org_id = p_org and client_uuid = v_client;
  if found then
    return (select jsonb_build_object('id', k.id, 'duplicate', true, 'amount', k.amount, 'credit_left', k.credit_left,
                   'balance', (select balance from hri.suppliers s where s.id = k.supplier_id)) from hri.supplier_credits k where k.id = v_id);
  end if;
  select * into v_sup from hri.suppliers where id = (p_credit->>'supplier_id')::uuid and org_id = p_org for update;
  if not found then perform hri.fail('supplier_not_found'); end if;
  if v_amount is null or v_amount <= 0 then perform hri.fail('bad_amount'); end if;
  if v_reason not in ('rebate', 'price', 'damaged', 'other') then perform hri.fail('bad_value', jsonb_build_object('field', 'reason')); end if;
  if v_apply not in ('now', 'keep') then perform hri.fail('bad_value', jsonb_build_object('field', 'apply')); end if;

  insert into hri.supplier_credits (org_id, supplier_id, amount, reason, doc_no, note, credit_left, created_by, client_uuid)
  values (p_org, v_sup.id, v_amount, v_reason, v_doc, v_note, v_amount, v_m.user_id, v_client) returning id into v_id;
  update hri.suppliers set advance = advance + v_amount where id = v_sup.id;
  perform hri.post_supplier(p_org, v_sup.id, 'adjustment', -v_amount, 'supplier_credit', v_id, coalesce(v_doc, v_note));
  if v_apply = 'now' then
    v_used := hri.use_supplier_credits(p_org, v_sup.id, (p_credit->>'purchase_id')::uuid);
  end if;
  perform hri.audit(p_org, 'supplier.credited', 'supplier', v_sup.id, jsonb_build_object('name', v_sup.name, 'amount', v_amount, 'reason', v_reason, 'doc_no', v_doc));
  return jsonb_build_object('id', v_id, 'amount', v_amount, 'used', v_used, 'credit_left', v_amount - v_used,
                            'balance', (select balance from hri.suppliers where id = v_sup.id));
end $$;

-- Uses the credit notes waiting with a supplier: on the invoice named first, then the oldest debts.
create or replace function public.use_supplier_credit(p_org uuid, p_supplier uuid, p_purchase uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'purchases.manage', true);
  v_used  numeric;
begin
  if not exists (select 1 from hri.suppliers where id = p_supplier and org_id = p_org) then perform hri.fail('supplier_not_found'); end if;
  perform 1 from hri.suppliers where id = p_supplier for update;
  v_used := hri.use_supplier_credits(p_org, p_supplier, p_purchase);
  if v_used > 0 then
    perform hri.audit(p_org, 'supplier.credit_used', 'supplier', p_supplier, jsonb_build_object('amount', v_used, 'purchase_id', p_purchase));
  end if;
  return jsonb_build_object('used', v_used,
    'credit_left', (select coalesce(sum(credit_left), 0) from hri.supplier_credits where supplier_id = p_supplier),
    'due_remaining', (select due_remaining from hri.purchases where id = p_purchase and org_id = p_org));
end $$;

-- The supplier's account: as before, a credit note reads as one, and the credit notes still waiting.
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
        select l.id, case when l.ref_type = 'supplier_credit' then 'credit_note' else l.kind end as kind,
               l.amount, l.balance_after, l.created_at, l.note, l.ref_type, l.ref_id,
               case when l.ref_type = 'purchase' then (select p.doc_no from hri.purchases p where p.id = l.ref_id)
                    when l.ref_type = 'supplier_return' then (select p.doc_no from hri.supplier_returns r join hri.purchases p on p.id = r.purchase_id where r.id = l.ref_id)
                    when l.ref_type = 'supplier_credit' then (select k.doc_no from hri.supplier_credits k where k.id = l.ref_id)
               end as doc_no,
               case when l.ref_type = 'supplier_credit' then (select k.reason from hri.supplier_credits k where k.id = l.ref_id) end as credit_reason,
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
                 where p.org_id = p_org and p.supplier_id = p_supplier and p.due_remaining > 0 and p.due_date < v_today),
    'credits', coalesce((
      select jsonb_agg(jsonb_build_object('id', k.id, 'amount', k.amount, 'credit_left', k.credit_left, 'reason', k.reason,
               'doc_no', k.doc_no, 'note', k.note, 'created_at', k.created_at) order by k.created_at)
        from hri.supplier_credits k where k.supplier_id = p_supplier and k.org_id = p_org and k.credit_left > 0), '[]'::jsonb),
    'credit_left', (select coalesce(sum(k.credit_left), 0) from hri.supplier_credits k where k.supplier_id = p_supplier and k.org_id = p_org),
    'cash', hri.supplier_cash_paid(p_org, p_supplier));
end $$;

-- ───────────────────────── Cash paid to a supplier ─────────────────────────
-- What was paid in cash (from the till or from outside it) to one supplier, today and this month, on the shop's days.
create or replace function hri.supplier_cash_paid(p_org uuid, p_supplier uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'day', coalesce(sum(sp.amount) filter (where sp.paid_on = t.d), 0),
    'month', coalesce(sum(sp.amount) filter (where sp.paid_on >= date_trunc('month', t.d)::date), 0))
    from (select hri.buy_today(p_org) as d) t
    left join hri.supplier_payments sp on sp.org_id = p_org and sp.supplier_id = p_supplier and sp.status = 'valid'
          and sp.method in ('cash', 'cash_till') and sp.paid_on >= date_trunc('month', t.d)::date
$$;

create or replace function public.supplier_cash_paid(p_org uuid, p_supplier uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'purchases.manage');
begin
  if not exists (select 1 from hri.suppliers where id = p_supplier and org_id = p_org) then perform hri.fail('supplier_not_found'); end if;
  return hri.supplier_cash_paid(p_org, p_supplier);
end $$;

-- ───────────────────────── Deposits (consigne) ─────────────────────────
-- p_item = { id?, name, unit_value, is_active? }
create or replace function public.upsert_deposit_item(p_org uuid, p_item jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'purchases.manage', true);
  v_id     uuid := nullif(p_item->>'id', '')::uuid;
  v_name   text := trim(coalesce(p_item->>'name', ''));
  v_value  numeric := round(coalesce(nullif(trim(p_item->>'unit_value'), '')::numeric, 0), 2);
begin
  if length(v_name) = 0 then perform hri.fail('name_required'); end if;
  if v_value < 0 then perform hri.fail('bad_amount'); end if;
  if exists (select 1 from hri.deposit_items where org_id = p_org and lower(name) = lower(v_name) and id is distinct from v_id) then
    perform hri.fail('deposit_item_exists', jsonb_build_object('name', v_name));
  end if;
  if v_id is null then
    insert into hri.deposit_items (org_id, name, unit_value) values (p_org, v_name, v_value) returning id into v_id;
  else
    update hri.deposit_items set name = v_name, unit_value = v_value, is_active = coalesce((p_item->>'is_active')::boolean, is_active)
     where id = v_id and org_id = p_org;
    if not found then perform hri.fail('deposit_item_not_found'); end if;
  end if;
  perform hri.audit(p_org, 'deposit.item_saved', 'deposit_item', v_id, jsonb_build_object('name', v_name, 'unit_value', v_value));
  return jsonb_build_object('id', v_id);
end $$;

-- p_move = { client_uuid, supplier_id | customer_id, item_id, qty (> 0), direction: in | out, note? }
--   With a supplier: in = crates received from them (the shop owes more), out = crates given back.
--   With a customer: out = crates the customer takes (they hold more), in = crates they bring back.
create or replace function public.record_deposit(p_org uuid, p_move jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m       hri.memberships := hri.require(p_org, 'purchases.manage', true);
  v_client  uuid := (p_move->>'client_uuid')::uuid;
  v_sup     uuid := nullif(p_move->>'supplier_id', '')::uuid;
  v_cus     uuid := nullif(p_move->>'customer_id', '')::uuid;
  v_dir     text := p_move->>'direction';
  v_qty     numeric := round((p_move->>'qty')::numeric, 3);
  v_item    hri.deposit_items;
  v_signed  numeric;
  v_open    numeric;
  v_id      uuid;
begin
  if v_client is null then perform hri.fail('client_uuid_required'); end if;
  select id into v_id from hri.deposit_moves where org_id = p_org and client_uuid = v_client;
  if found then return jsonb_build_object('id', v_id, 'duplicate', true); end if;
  if (v_sup is null) = (v_cus is null) then perform hri.fail('deposit_partner_required'); end if;
  if v_sup is not null and not exists (select 1 from hri.suppliers where id = v_sup and org_id = p_org) then perform hri.fail('supplier_not_found'); end if;
  if v_cus is not null and not exists (select 1 from hri.customers where id = v_cus and org_id = p_org) then perform hri.fail('customer_not_found'); end if;
  select * into v_item from hri.deposit_items where id = (p_move->>'item_id')::uuid and org_id = p_org;
  if not found then perform hri.fail('deposit_item_not_found'); end if;
  if v_dir is null or v_dir not in ('in', 'out') then perform hri.fail('bad_value', jsonb_build_object('field', 'direction')); end if;
  if v_qty is null or v_qty <= 0 then perform hri.fail('bad_quantity'); end if;
  v_signed := case when (v_sup is not null) = (v_dir = 'in') then v_qty else -v_qty end;
  -- Nobody gives back more than is open.
  select coalesce(sum(qty), 0) into v_open from hri.deposit_moves
   where org_id = p_org and item_id = v_item.id and supplier_id is not distinct from v_sup and customer_id is not distinct from v_cus;
  if v_open + v_signed < 0 then
    perform hri.fail('deposit_more_than_open', jsonb_build_object('item', v_item.name, 'open', v_open::float));
  end if;
  insert into hri.deposit_moves (org_id, supplier_id, customer_id, item_id, direction, qty, unit_value, note, created_by, client_uuid)
  values (p_org, v_sup, v_cus, v_item.id, v_dir, v_signed, v_item.unit_value, nullif(trim(coalesce(p_move->>'note', '')), ''), v_m.user_id, v_client)
  returning id into v_id;
  perform hri.audit(p_org, 'deposit.moved', 'deposit_move', v_id, jsonb_build_object('item', v_item.name, 'qty', v_signed, 'direction', v_dir,
    'partner', coalesce((select name from hri.suppliers where id = v_sup), (select name from hri.customers where id = v_cus))));
  return jsonb_build_object('id', v_id, 'open', v_open + v_signed, 'value', round((v_open + v_signed) * v_item.unit_value, 2));
end $$;

-- Every crate still open, with suppliers and with customers, the shop's list of items, and who can be picked.
create or replace function public.deposit_overview(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'purchases.manage');
begin
  return jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'unit_value', i.unit_value, 'is_active', i.is_active) order by i.name)
                         from hri.deposit_items i where i.org_id = p_org), '[]'::jsonb),
    'open', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.side desc, x.partner_name, x.item_name) from (
        select case when m.supplier_id is not null then 'supplier' else 'customer' end as side,
               coalesce(m.supplier_id, m.customer_id) as partner_id,
               coalesce(s.name, c.name) as partner_name,
               i.id as item_id, i.name as item_name, i.unit_value,
               sum(m.qty) as qty, round(sum(m.qty) * i.unit_value, 2) as value,
               max(m.created_at) as last_at
          from hri.deposit_moves m join hri.deposit_items i on i.id = m.item_id
          left join hri.suppliers s on s.id = m.supplier_id
          left join hri.customers c on c.id = m.customer_id
         where m.org_id = p_org
         group by 1, 2, 3, i.id, i.name, i.unit_value
        having sum(m.qty) <> 0) x), '[]'::jsonb),
    'suppliers', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name)
                             from hri.suppliers s where s.org_id = p_org and s.is_active), '[]'::jsonb),
    'customers', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name)
                             from hri.customers c where c.org_id = p_org and c.is_active), '[]'::jsonb));
end $$;

-- One partner's crates: what is open by item, and the moves, newest first (for the printed slip).
create or replace function public.deposit_account(p_org uuid, p_supplier uuid default null, p_customer uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'purchases.manage');
begin
  if (p_supplier is null) = (p_customer is null) then perform hri.fail('deposit_partner_required'); end if;
  return jsonb_build_object(
    'name', coalesce((select name from hri.suppliers where id = p_supplier and org_id = p_org), (select name from hri.customers where id = p_customer and org_id = p_org)),
    'side', case when p_supplier is not null then 'supplier' else 'customer' end,
    'today', hri.buy_today(p_org),
    'open', coalesce((
      select jsonb_agg(jsonb_build_object('item_id', i.id, 'item_name', i.name, 'unit_value', i.unit_value, 'qty', x.qty, 'value', round(x.qty * i.unit_value, 2)) order by i.name)
        from (select item_id, sum(qty) as qty from hri.deposit_moves
               where org_id = p_org and supplier_id is not distinct from p_supplier and customer_id is not distinct from p_customer
               group by item_id having sum(qty) <> 0) x join hri.deposit_items i on i.id = x.item_id), '[]'::jsonb),
    'moves', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'item_name', i.name, 'direction', m.direction, 'qty', m.qty, 'note', m.note, 'created_at', m.created_at) order by m.created_at desc)
        from (select * from hri.deposit_moves
               where org_id = p_org and supplier_id is not distinct from p_supplier and customer_id is not distinct from p_customer
               order by created_at desc limit 50) m join hri.deposit_items i on i.id = m.item_id), '[]'::jsonb));
end $$;

-- ───────────────────────── Expiry dates (lots) ─────────────────────────
-- Lots still open that expire within p_days (and every lot already expired), soonest first. No cost here.
create or replace function public.list_lots(p_org uuid, p_days integer default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'stock.view');
  v_today  date := hri.buy_today(p_org);
begin
  return jsonb_build_object('today', v_today, 'rows', coalesce((
    select jsonb_agg(jsonb_build_object('id', l.id, 'product_id', l.product_id, 'name', p.name, 'name_ar', p.name_ar, 'unit', p.unit,
             'warehouse_id', l.warehouse_id, 'warehouse_name', w.name, 'qty_received', l.qty_received, 'expiry_date', l.expiry_date,
             'days_left', l.expiry_date - v_today,
             'stock', (select coalesce(sum(sl.qty), 0) from hri.stock_levels sl where sl.warehouse_id = l.warehouse_id and sl.product_id = l.product_id),
             'doc_no', pu.doc_no, 'supplier_name', (select name from hri.suppliers s where s.id = pu.supplier_id))
             order by l.expiry_date, p.name)
      from hri.stock_lots l join hri.products p on p.id = l.product_id join hri.warehouses w on w.id = l.warehouse_id
      left join hri.purchases pu on pu.id = l.purchase_id
     where l.org_id = p_org and l.status = 'open' and l.expiry_date <= v_today + greatest(coalesce(p_days, 30), 0)), '[]'::jsonb));
end $$;

-- Closes a lot: 'sold' (gone through the till; nothing moves) or 'thrown' (taken out of the stock as a loss for expiry).
create or replace function public.close_lot(p_org uuid, p_lot uuid, p_how text, p_qty numeric default null, p_client uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'stock.manage', true);
  v_l      hri.stock_lots;
  v_qty    numeric;
  v_have   numeric;
  v_loss   jsonb;
begin
  select * into v_l from hri.stock_lots where id = p_lot and org_id = p_org for update;
  if not found then perform hri.fail('lot_not_found'); end if;
  if v_l.status <> 'open' then return jsonb_build_object('id', v_l.id, 'status', v_l.status, 'repeated', true); end if;
  if p_how is null or p_how not in ('sold', 'thrown') then perform hri.fail('bad_value', jsonb_build_object('field', 'how')); end if;
  if p_how = 'thrown' then
    select coalesce(sum(qty), 0) into v_have from hri.stock_levels where warehouse_id = v_l.warehouse_id and product_id = v_l.product_id;
    v_qty := round(coalesce(p_qty, least(v_l.qty_received, greatest(v_have, 0))), 3);
    if v_qty <= 0 then perform hri.fail('bad_quantity'); end if;
    v_loss := public.record_stock_loss(p_org, jsonb_build_object('client_uuid', coalesce(p_client, gen_random_uuid()), 'warehouse_id', v_l.warehouse_id,
                'product_id', v_l.product_id, 'qty', v_qty, 'reason', 'expiry', 'note', to_char(v_l.expiry_date, 'DD/MM/YYYY')));
  end if;
  update hri.stock_lots set status = p_how, closed_qty = v_qty, loss_id = (v_loss->>'id')::uuid, closed_by = v_m.user_id, closed_at = now()
   where id = v_l.id;
  perform hri.audit(p_org, 'stock.lot_closed', 'product', v_l.product_id, jsonb_build_object('how', p_how, 'qty', v_qty, 'expiry', v_l.expiry_date,
    'product', (select name from hri.products where id = v_l.product_id)));
  return jsonb_build_object('id', v_l.id, 'status', p_how, 'qty', v_qty);
end $$;

-- ───────────────────────── Who may call them ─────────────────────────
-- On a database where 0900 ran already, a new function would otherwise be open to everyone.
revoke execute on function public.add_supplier_credit(uuid, jsonb) from public, anon;
grant execute on function public.add_supplier_credit(uuid, jsonb) to authenticated;
revoke execute on function public.use_supplier_credit(uuid, uuid, uuid) from public, anon;
grant execute on function public.use_supplier_credit(uuid, uuid, uuid) to authenticated;
revoke execute on function public.supplier_cash_paid(uuid, uuid) from public, anon;
grant execute on function public.supplier_cash_paid(uuid, uuid) to authenticated;
revoke execute on function public.upsert_deposit_item(uuid, jsonb) from public, anon;
grant execute on function public.upsert_deposit_item(uuid, jsonb) to authenticated;
revoke execute on function public.record_deposit(uuid, jsonb) from public, anon;
grant execute on function public.record_deposit(uuid, jsonb) to authenticated;
revoke execute on function public.deposit_overview(uuid) from public, anon;
grant execute on function public.deposit_overview(uuid) to authenticated;
revoke execute on function public.deposit_account(uuid, uuid, uuid) from public, anon;
grant execute on function public.deposit_account(uuid, uuid, uuid) to authenticated;
revoke execute on function public.list_lots(uuid, integer) from public, anon;
grant execute on function public.list_lots(uuid, integer) to authenticated;
revoke execute on function public.close_lot(uuid, uuid, text, numeric, uuid) from public, anon;
grant execute on function public.close_lot(uuid, uuid, text, numeric, uuid) to authenticated;
revoke all on function hri.use_supplier_credits(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function hri.supplier_cash_paid(uuid, uuid) from public, anon, authenticated;
