-- Stock & products.
--   · products enter the system by the barcode printed on them; a product with no printed code
--     gets one of the shop's own (EAN-13 starting 20…29, the range kept for shops)
--   · losses (breakage, expiry, theft) are their own kind of stock movement, with a journal line
--   · a stock count is kept as a draft in the database (several people, several days), then applied
--   · import from a spreadsheet with a preview, bulk price changes with a preview, labels

-- ───────────────────────── Rights ─────────────────────────
insert into hri.permissions (key, grp, sort, gerant, caissier, locked, module) values
  ('stock.count',             'stock',   45, true,  true,  false, 'stock');  -- enter a stock count; applying it needs stock.manage

-- ───────────────────────── Tables ─────────────────────────

-- The last number handed out for the shop's own barcodes.
create table hri.internal_codes (
  org_id   uuid not null primary key references hri.organizations (id) on delete cascade,
  last_no  bigint not null default 0
);

-- What was broken, expired or stolen. The stock movement of kind 'loss' points to its row here.
create table hri.stock_losses (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references hri.organizations (id) on delete cascade,
  client_uuid   uuid,
  warehouse_id  uuid not null references hri.warehouses (id),
  product_id    uuid not null references hri.products (id),
  qty           numeric(14,3) not null check (qty > 0),
  unit_cost     numeric(14,4) not null default 0,
  reason        text not null check (reason in ('breakage', 'expiry', 'theft')),
  note          text,
  created_by    uuid,
  created_at    timestamptz not null default now()
);
create unique index stock_losses_client on hri.stock_losses (org_id, client_uuid) where client_uuid is not null;
create index stock_losses_org on hri.stock_losses (org_id, created_at desc);

-- A stock count being done. Nothing moves in the stock until it is applied.
create table hri.count_drafts (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references hri.organizations (id) on delete cascade,
  warehouse_id  uuid not null references hri.warehouses (id),
  family_id     uuid references hri.families (id) on delete set null,   -- empty = every product
  note          text,
  status        text not null default 'open' check (status in ('open', 'applied', 'discarded')),
  count_id      uuid references hri.inventory_counts (id) on delete set null,
  created_by    uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index count_drafts_org on hri.count_drafts (org_id, status, created_at desc);

create table hri.count_draft_lines (
  draft_id     uuid not null references hri.count_drafts (id) on delete cascade,
  org_id       uuid not null references hri.organizations (id) on delete cascade,
  product_id   uuid not null references hri.products (id) on delete cascade,
  counted_qty  numeric(14,3) not null check (counted_qty >= 0),
  updated_by   uuid,
  updated_at   timestamptz not null default now(),
  primary key (draft_id, product_id)
);

-- ───────────────────────── Helpers ─────────────────────────

-- The 13 digits of an EAN-13 from its first 12: adds the check digit.
create or replace function hri.ean13(p_twelve text) returns text
language sql immutable as $$
  select p_twelve || ((10 - (
    select sum(substr(p_twelve, i, 1)::integer * case when i % 2 = 0 then 3 else 1 end) from generate_series(1, 12) i
  ) % 10) % 10)::text
$$;

-- The next barcode of the shop's own: 2000 0000 0001 x, 2000 0000 0002 x… Never one already in use.
create or replace function hri.new_internal_code(p_org uuid) returns text
language plpgsql as $$
declare
  v_no   bigint;
  v_code text;
begin
  loop
    insert into hri.internal_codes as c (org_id, last_no) values (p_org, 1)
    on conflict (org_id) do update set last_no = c.last_no + 1
    returning c.last_no into v_no;
    v_code := hri.ean13((200000000000 + v_no)::text);
    exit when not exists (select 1 from hri.product_barcodes where org_id = p_org and barcode = v_code);
  end loop;
  return v_code;
end $$;

-- Who holds a barcode already: { barcode, product, product_id }, or null when it is free.
create or replace function hri.barcode_owner(p_org uuid, p_code text) returns jsonb
language sql stable as $$
  select jsonb_build_object('barcode', b.barcode, 'product', p.name, 'product_id', p.id)
    from hri.product_barcodes b join hri.products p on p.id = b.product_id
   where b.org_id = p_org and b.barcode = p_code
$$;

-- A number typed in a spreadsheet cell: "12,50", "1 250.5"… Null when it is not a number.
create or replace function hri.to_num(p_text text) returns numeric
language plpgsql immutable as $$
declare v text := replace(regexp_replace(coalesce(p_text, ''), '[[:space:]' || chr(160) || chr(8239) || ']', '', 'g'), ',', '.');
begin
  if v ~ '^-?[0-9]{1,11}(\.[0-9]{1,6})?$' then return v::numeric; end if;
  return null;
end $$;

-- One price after a bulk change. p_units: how many base units the price is for (a carton of 12 moves 12 times the amount).
create or replace function hri.reprice(p_old numeric, p_mode text, p_value numeric, p_step numeric, p_units numeric) returns numeric
language sql immutable as $$
  select case
    when p_old is null then null
    else round(case when coalesce(p_step, 0) > 0
      then round((case p_mode when 'percent' then p_old * (1 + p_value / 100) else p_old + p_value * p_units end) / p_step) * p_step
      else case p_mode when 'percent' then p_old * (1 + p_value / 100) else p_old + p_value * p_units end end, 2)
  end
$$;

-- ───────────────────────── Products ─────────────────────────

-- p_product = { id?, name, name_ar?, family_id?, sku?, unit?, sold_by_weight?, vat_rate?, price_detail, price_demi_gros?, price_gros?,
--               cost_price?, track_stock?, min_stock?, is_active?, barcodes?: [text], make_barcode?: true,
--               packagings?: [{ id?, label, label_ar?, units, price_detail?, price_demi_gros?, price_gros?, barcode? }],
--               opening_stock?: { warehouse_id, qty }, opening_stocks?: [{ warehouse_id, qty }] }
-- A barcode held by another product is refused with that product's name.
-- make_barcode: gives the product one of the shop's own barcodes (for goods with no printed code).
create or replace function public.upsert_product(p_org uuid, p_product jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m       hri.memberships := hri.require(p_org, 'catalog.manage', true);
  v_id      uuid := (p_product->>'id')::uuid;
  v_new     boolean := (p_product->>'id') is null;
  v_family  uuid := (p_product->>'family_id')::uuid;
  v_detail  numeric := (p_product->>'price_detail')::numeric;
  v_demi    numeric := (p_product->>'price_demi_gros')::numeric;
  v_gros    numeric := (p_product->>'price_gros')::numeric;
  v_cost    numeric := (p_product->>'cost_price')::numeric;
  v_vat     numeric := (p_product->>'vat_rate')::numeric;
  v_can_cost boolean := hri.role_allows(p_org, v_m.role, 'cost.view');
  v_old     hri.products;
  v_code    text;
  v_made    text;
  v_owner   jsonb;
  v_pack    jsonb;
  v_pack_id uuid;
  v_keep    uuid[] := '{}';
  v_open    jsonb;
  v_wh      uuid;
  v_qty     numeric;
begin
  if length(trim(coalesce(p_product->>'name', ''))) = 0 then perform hri.fail('name_required'); end if;
  if v_detail is null or v_detail < 0 then perform hri.fail('bad_price'); end if;
  if coalesce(v_demi, 0) < 0 or coalesce(v_gros, 0) < 0 or coalesce(v_cost, 0) < 0 then perform hri.fail('bad_price'); end if;
  -- A wholesale price above the retail price is almost always a typing mistake.
  if v_demi is not null and v_demi > v_detail then perform hri.fail('price_levels_order'); end if;
  if v_gros is not null and v_gros > coalesce(v_demi, v_detail) then perform hri.fail('price_levels_order'); end if;
  if v_vat is not null and (v_vat < 0 or v_vat > 100) then perform hri.fail('bad_value', jsonb_build_object('field', 'vat_rate')); end if;
  if p_product->>'unit' is not null and p_product->>'unit' not in ('piece', 'kg', 'l', 'm') then
    perform hri.fail('bad_value', jsonb_build_object('field', 'unit'));
  end if;
  if (p_product->>'min_stock')::numeric < 0 then perform hri.fail('bad_quantity'); end if;
  if v_family is not null and not exists (select 1 from hri.families where id = v_family and org_id = p_org) then
    perform hri.fail('family_not_found');
  end if;

  if v_new then
    insert into hri.products (org_id, family_id, name, name_ar, sku, unit, sold_by_weight, vat_rate,
                              price_detail, price_demi_gros, price_gros, cost_price, track_stock, min_stock, is_active, created_by)
    values (p_org, v_family, trim(p_product->>'name'), nullif(trim(p_product->>'name_ar'), ''), nullif(trim(p_product->>'sku'), ''),
            coalesce(p_product->>'unit', 'piece'), coalesce((p_product->>'sold_by_weight')::boolean, false),
            coalesce(v_vat, (select default_vat_rate from hri.organizations where id = p_org)),
            v_detail, v_demi, v_gros, case when v_can_cost then coalesce(v_cost, 0) else 0 end,
            coalesce((p_product->>'track_stock')::boolean, true), coalesce((p_product->>'min_stock')::numeric, 0),
            coalesce((p_product->>'is_active')::boolean, true), v_m.user_id)
    returning id into v_id;
  else
    select * into v_old from hri.products where id = v_id and org_id = p_org for update;
    if not found then perform hri.fail('product_not_found'); end if;
    update hri.products p set
      family_id = v_family,
      name = trim(p_product->>'name'),
      name_ar = nullif(trim(p_product->>'name_ar'), ''),
      sku = nullif(trim(p_product->>'sku'), ''),
      unit = coalesce(p_product->>'unit', p.unit),
      sold_by_weight = coalesce((p_product->>'sold_by_weight')::boolean, p.sold_by_weight),
      vat_rate = coalesce(v_vat, p.vat_rate),
      price_detail = v_detail,
      price_demi_gros = v_demi,
      price_gros = v_gros,
      cost_price = case when v_can_cost and v_cost is not null then v_cost else p.cost_price end,
      track_stock = coalesce((p_product->>'track_stock')::boolean, p.track_stock),
      min_stock = coalesce((p_product->>'min_stock')::numeric, p.min_stock),
      is_active = coalesce((p_product->>'is_active')::boolean, p.is_active),
      updated_at = now()
    where p.id = v_id and p.org_id = p_org;
    -- A selling price that changes is worth a line in the journal: it is the easiest way to cheat a till.
    if v_old.price_detail is distinct from v_detail or v_old.price_demi_gros is distinct from v_demi or v_old.price_gros is distinct from v_gros then
      perform hri.audit(p_org, 'product.price_changed', 'product', v_id, jsonb_build_object('product', trim(p_product->>'name'),
        'from', jsonb_build_object('detail', v_old.price_detail, 'demi_gros', v_old.price_demi_gros, 'gros', v_old.price_gros),
        'to', jsonb_build_object('detail', v_detail, 'demi_gros', v_demi, 'gros', v_gros)));
    end if;
  end if;

  -- Packs (carton, sack…). Packs left out of the list are retired, never deleted: old tickets point to them.
  if p_product ? 'packagings' then
    for v_pack in select * from jsonb_array_elements(p_product->'packagings') loop
      if length(trim(coalesce(v_pack->>'label', ''))) = 0 or coalesce((v_pack->>'units')::numeric, 0) <= 0 then
        perform hri.fail('bad_packaging');
      end if;
      if coalesce((v_pack->>'price_detail')::numeric, 0) < 0 or coalesce((v_pack->>'price_demi_gros')::numeric, 0) < 0
         or coalesce((v_pack->>'price_gros')::numeric, 0) < 0 then
        perform hri.fail('bad_price');
      end if;
      v_pack_id := (v_pack->>'id')::uuid;
      if v_pack_id is null then
        insert into hri.product_packagings (org_id, product_id, label, label_ar, units, price_detail, price_demi_gros, price_gros)
        values (p_org, v_id, trim(v_pack->>'label'), nullif(trim(v_pack->>'label_ar'), ''), (v_pack->>'units')::numeric,
                (v_pack->>'price_detail')::numeric, (v_pack->>'price_demi_gros')::numeric, (v_pack->>'price_gros')::numeric)
        returning id into v_pack_id;
      else
        update hri.product_packagings k set
          label = trim(v_pack->>'label'), label_ar = nullif(trim(v_pack->>'label_ar'), ''), units = (v_pack->>'units')::numeric,
          price_detail = (v_pack->>'price_detail')::numeric, price_demi_gros = (v_pack->>'price_demi_gros')::numeric,
          price_gros = (v_pack->>'price_gros')::numeric, is_active = true
        where k.id = v_pack_id and k.product_id = v_id and k.org_id = p_org;
        if not found then perform hri.fail('packaging_not_found'); end if;
      end if;
      v_keep := v_keep || v_pack_id;
      delete from hri.product_barcodes where org_id = p_org and packaging_id = v_pack_id;
      v_code := nullif(trim(v_pack->>'barcode'), '');
      if v_code is not null then
        if v_code !~ '^[0-9A-Za-z._-]{1,64}$' then perform hri.fail('bad_barcode', jsonb_build_object('barcode', v_code)); end if;
        v_owner := hri.barcode_owner(p_org, v_code);
        if v_owner is not null then perform hri.fail('barcode_taken', v_owner); end if;
        insert into hri.product_barcodes (org_id, product_id, packaging_id, barcode) values (p_org, v_id, v_pack_id, v_code);
      end if;
    end loop;
    update hri.product_packagings set is_active = false where product_id = v_id and not (id = any (v_keep));
    delete from hri.product_barcodes b using hri.product_packagings k
     where b.packaging_id = k.id and k.product_id = v_id and not k.is_active;
  end if;

  if p_product ? 'barcodes' then
    delete from hri.product_barcodes where org_id = p_org and product_id = v_id and packaging_id is null;
    for v_code in select distinct trim(x) from jsonb_array_elements_text(p_product->'barcodes') x where trim(x) <> '' loop
      if v_code !~ '^[0-9A-Za-z._-]{1,64}$' then perform hri.fail('bad_barcode', jsonb_build_object('barcode', v_code)); end if;
      v_owner := hri.barcode_owner(p_org, v_code);
      if v_owner is not null then perform hri.fail('barcode_taken', v_owner); end if;
      insert into hri.product_barcodes (org_id, product_id, barcode) values (p_org, v_id, v_code);
    end loop;
  end if;

  if coalesce((p_product->>'make_barcode')::boolean, false) then
    v_made := hri.new_internal_code(p_org);
    insert into hri.product_barcodes (org_id, product_id, barcode) values (p_org, v_id, v_made);
  end if;

  -- Opening stock, one line per stock room, only when the product is created.
  if v_new and hri.role_allows(p_org, v_m.role, 'stock.manage') then
    for v_open in
      select x from jsonb_array_elements(case when jsonb_typeof(p_product->'opening_stocks') = 'array' then p_product->'opening_stocks' else '[]'::jsonb end) x
      union all
      select p_product->'opening_stock' where jsonb_typeof(p_product->'opening_stock') = 'object'
    loop
      v_wh := (v_open->>'warehouse_id')::uuid;
      v_qty := round((v_open->>'qty')::numeric, 3);
      if v_qty is not null and v_qty < 0 then perform hri.fail('bad_quantity'); end if;
      if v_qty is not null and v_qty > 0 then
        if not exists (select 1 from hri.warehouses where id = v_wh and org_id = p_org) then perform hri.fail('warehouse_not_found'); end if;
        perform hri.move_stock(p_org, v_wh, v_id, v_qty, 'opening', 'product', v_id, case when v_can_cost then coalesce(v_cost, 0) else 0 end, null);
      end if;
    end loop;
  end if;

  return jsonb_build_object('id', v_id, 'barcode', v_made);
exception
  when unique_violation then
    perform hri.fail('duplicate', jsonb_build_object('field', 'sku'));
    return null;
end $$;

-- What a scanned code is: { found, barcode, product_id, name, name_ar, unit, is_active, packaging_id, packaging_label, units }.
-- units = how many base units the code stands for (1 for the product itself, 12 for its carton of 12).
create or replace function public.find_barcode(p_org uuid, p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'catalog.view');
  v_code text := trim(coalesce(p_code, ''));
  v_out  jsonb;
begin
  select jsonb_build_object('found', true, 'barcode', b.barcode, 'product_id', p.id, 'name', p.name, 'name_ar', p.name_ar,
                            'unit', p.unit, 'is_active', p.is_active, 'packaging_id', b.packaging_id,
                            'packaging_label', k.label, 'units', coalesce(k.units, 1))
    into v_out
    from hri.product_barcodes b
    join hri.products p on p.id = b.product_id
    left join hri.product_packagings k on k.id = b.packaging_id
   where b.org_id = p_org and b.barcode = v_code;
  return coalesce(v_out, jsonb_build_object('found', false, 'barcode', v_code));
end $$;

-- A new barcode of the shop's own, for a product that has none printed on it: { barcode }.
create or replace function public.next_internal_barcode(p_org uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'catalog.manage', true);
begin
  return jsonb_build_object('barcode', hri.new_internal_code(p_org));
end $$;

-- What came in from suppliers today, for the labels: [{ product_id, qty }].
create or replace function public.received_today(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'catalog.view');
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('product_id', x.product_id, 'qty', x.qty)) from (
      select sm.product_id, sum(sm.qty_delta) as qty
        from hri.stock_movements sm
       where sm.org_id = p_org and sm.kind = 'purchase' and sm.created_at >= hri.day_start(p_org)
       group by sm.product_id having sum(sm.qty_delta) > 0) x), '[]'::jsonb);
end $$;

-- ───────────────────────── Losses and movements ─────────────────────────

-- p_loss = { client_uuid?, warehouse_id, product_id, qty, reason: breakage | expiry | theft, note? }
-- Takes what was lost out of the stock. Sending the same client_uuid twice counts once.
create or replace function public.record_stock_loss(p_org uuid, p_loss jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'stock.manage', true);
  v_client uuid := (p_loss->>'client_uuid')::uuid;
  v_wh     uuid := (p_loss->>'warehouse_id')::uuid;
  v_reason text := p_loss->>'reason';
  v_qty    numeric := round((p_loss->>'qty')::numeric, 3);
  v_note   text := nullif(trim(coalesce(p_loss->>'note', '')), '');
  v_p      hri.products;
  v_id     uuid;
  v_left   numeric;
begin
  if v_client is not null then
    select id into v_id from hri.stock_losses where org_id = p_org and client_uuid = v_client;
    if found then
      return jsonb_build_object('id', v_id, 'repeated', true,
        'qty', coalesce((select sl.qty from hri.stock_levels sl join hri.stock_losses x on x.warehouse_id = sl.warehouse_id and x.product_id = sl.product_id where x.id = v_id), 0));
    end if;
  end if;
  if v_reason is null or v_reason not in ('breakage', 'expiry', 'theft') then perform hri.fail('bad_value', jsonb_build_object('field', 'reason')); end if;
  if v_qty is null or v_qty <= 0 then perform hri.fail('bad_quantity'); end if;
  if not exists (select 1 from hri.warehouses where id = v_wh and org_id = p_org) then perform hri.fail('warehouse_not_found'); end if;
  select * into v_p from hri.products where id = (p_loss->>'product_id')::uuid and org_id = p_org;
  if not found then perform hri.fail('product_not_found'); end if;
  perform 1 from hri.stock_levels where warehouse_id = v_wh and product_id = v_p.id for update;
  insert into hri.stock_losses (org_id, client_uuid, warehouse_id, product_id, qty, unit_cost, reason, note, created_by)
  values (p_org, v_client, v_wh, v_p.id, v_qty, v_p.cost_price, v_reason, v_note, v_m.user_id) returning id into v_id;
  v_left := hri.move_stock(p_org, v_wh, v_p.id, -v_qty, 'loss', 'stock_loss', v_id, v_p.cost_price, v_note);
  -- More lost than the books hold means the books were wrong first: that is a count correction, not a loss.
  if v_left < 0 then
    perform hri.fail('insufficient_stock', jsonb_build_object('product', v_p.name, 'available', v_left + v_qty));
  end if;
  perform hri.audit(p_org, 'stock.loss', 'product', v_p.id, jsonb_build_object('product', v_p.name, 'qty', v_qty, 'reason', v_reason,
    'warehouse', (select name from hri.warehouses where id = v_wh), 'note', v_note));
  return jsonb_build_object('id', v_id, 'qty', v_left);
end $$;

-- The stock journal, newest first. New: filters by stock room and by kind, and the reason of a loss.
drop function if exists public.list_stock_movements(uuid, uuid, integer);
create or replace function public.list_stock_movements(p_org uuid, p_product uuid default null, p_limit integer default 100,
                                                       p_warehouse uuid default null, p_kind text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'stock.view');
  v_cost boolean := hri.role_allows(p_org, v_m.role, 'cost.view');
begin
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id desc) from (
      select sm.id, sm.kind, sm.qty_delta, sm.note, sm.created_at, sm.product_id, sm.warehouse_id,
             p.name as product_name, p.name_ar as product_name_ar, p.unit,
             (select name from hri.warehouses w where w.id = sm.warehouse_id) as warehouse_name,
             (select full_name from hri.profiles where user_id = sm.created_by) as by_name,
             case when sm.kind = 'loss' and sm.ref_type = 'stock_loss' then (select l.reason from hri.stock_losses l where l.id = sm.ref_id) end as reason,
             case when v_cost then sm.unit_cost end as unit_cost
        from hri.stock_movements sm
        join hri.products p on p.id = sm.product_id
       where sm.org_id = p_org and (p_product is null or sm.product_id = p_product)
         and (p_warehouse is null or sm.warehouse_id = p_warehouse)
         and (p_kind is null or sm.kind = p_kind)
       order by sm.created_at desc, sm.id desc limit least(greatest(p_limit, 1), 500)) x
  ), '[]'::jsonb);
end $$;

-- ───────────────────────── Stock counts ─────────────────────────

-- p_draft = { id?, warehouse_id, family_id?, note? }. Starts a count for one stock room: every product, or one family.
-- The id may be made on the device, so a double click starts one count only.
create or replace function public.start_count_draft(p_org uuid, p_draft jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m   hri.memberships := hri.require(p_org, 'stock.count', true);
  v_id  uuid := coalesce((p_draft->>'id')::uuid, gen_random_uuid());
  v_wh  uuid := (p_draft->>'warehouse_id')::uuid;
  v_fam uuid := (p_draft->>'family_id')::uuid;
begin
  if exists (select 1 from hri.count_drafts where id = v_id and org_id = p_org) then return jsonb_build_object('id', v_id, 'repeated', true); end if;
  if not exists (select 1 from hri.warehouses where id = v_wh and org_id = p_org and is_active) then perform hri.fail('warehouse_not_found'); end if;
  if v_fam is not null and not exists (select 1 from hri.families where id = v_fam and org_id = p_org) then perform hri.fail('family_not_found'); end if;
  insert into hri.count_drafts (id, org_id, warehouse_id, family_id, note, created_by)
  values (v_id, p_org, v_wh, v_fam, nullif(trim(coalesce(p_draft->>'note', '')), ''), v_m.user_id);
  return jsonb_build_object('id', v_id);
end $$;

-- p_lines = [{ product_id, counted_qty }] sets what was counted (null takes the product back to "left to count"),
--           [{ product_id, add }] adds to it (a scan adds 1, a carton's code adds what the carton holds).
-- Answers { lines: [{ product_id, counted_qty }] } with what is now kept for each product sent.
create or replace function public.save_count_lines(p_org uuid, p_draft uuid, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'stock.count', true);
  v_d    hri.count_drafts;
  v_line jsonb;
  v_pid  uuid;
  v_qty  numeric;
  v_n    integer := 0;
  v_out  jsonb := '[]'::jsonb;
begin
  select * into v_d from hri.count_drafts where id = p_draft and org_id = p_org for update;
  if not found then perform hri.fail('count_not_found'); end if;
  if v_d.status <> 'open' then perform hri.fail('count_closed'); end if;
  for v_line in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    v_n := v_n + 1;
    v_pid := (v_line->>'product_id')::uuid;
    if not exists (select 1 from hri.products where id = v_pid and org_id = p_org) then perform hri.fail('product_not_found', jsonb_build_object('line', v_n)); end if;
    if v_line ? 'add' then
      v_qty := round((v_line->>'add')::numeric, 3);
      if v_qty is null then perform hri.fail('bad_quantity', jsonb_build_object('line', v_n)); end if;
      insert into hri.count_draft_lines as l (draft_id, org_id, product_id, counted_qty, updated_by)
      values (p_draft, p_org, v_pid, greatest(v_qty, 0), v_m.user_id)
      on conflict (draft_id, product_id) do update set counted_qty = greatest(l.counted_qty + v_qty, 0), updated_by = v_m.user_id, updated_at = now()
      returning l.counted_qty into v_qty;
    elsif v_line->>'counted_qty' is null then
      delete from hri.count_draft_lines where draft_id = p_draft and product_id = v_pid;
      v_qty := null;
    else
      v_qty := round((v_line->>'counted_qty')::numeric, 3);
      if v_qty < 0 then perform hri.fail('bad_quantity', jsonb_build_object('line', v_n)); end if;
      insert into hri.count_draft_lines as l (draft_id, org_id, product_id, counted_qty, updated_by)
      values (p_draft, p_org, v_pid, v_qty, v_m.user_id)
      on conflict (draft_id, product_id) do update set counted_qty = excluded.counted_qty, updated_by = v_m.user_id, updated_at = now();
    end if;
    v_out := v_out || jsonb_build_object('product_id', v_pid, 'counted_qty', v_qty);
  end loop;
  update hri.count_drafts set updated_at = now() where id = p_draft;
  return jsonb_build_object('lines', v_out);
end $$;

-- One count being done: its products with what the books say now and what was counted so far.
-- { id, status, warehouse_id, warehouse_name, family_id, family_name, note, created_at, updated_at, by_name, count_id,
--   products: [{ id, name, name_ar, unit, family_id, codes: [{ barcode, units }], expected_qty, counted_qty | null, cost_price? }] }
create or replace function public.get_count_draft(p_org uuid, p_draft uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'stock.count');
  v_cost boolean := hri.role_allows(p_org, v_m.role, 'cost.view');
  v_d    hri.count_drafts;
begin
  select * into v_d from hri.count_drafts where id = p_draft and org_id = p_org;
  if not found then perform hri.fail('count_not_found'); end if;
  return jsonb_build_object(
    'id', v_d.id, 'status', v_d.status, 'warehouse_id', v_d.warehouse_id, 'family_id', v_d.family_id, 'note', v_d.note,
    'created_at', v_d.created_at, 'updated_at', v_d.updated_at, 'count_id', v_d.count_id,
    'warehouse_name', (select name from hri.warehouses where id = v_d.warehouse_id),
    'family_name', (select name from hri.families where id = v_d.family_id),
    'by_name', (select full_name from hri.profiles where user_id = v_d.created_by),
    'products', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.name) from (
        select p.id, p.name, p.name_ar, p.unit, p.family_id,
               coalesce((select jsonb_agg(jsonb_build_object('barcode', b.barcode, 'units', coalesce(k.units, 1)))
                           from hri.product_barcodes b left join hri.product_packagings k on k.id = b.packaging_id
                          where b.product_id = p.id), '[]'::jsonb) as codes,
               coalesce((select sl.qty from hri.stock_levels sl where sl.warehouse_id = v_d.warehouse_id and sl.product_id = p.id), 0) as expected_qty,
               l.counted_qty,
               case when v_cost then p.cost_price end as cost_price
          from hri.products p
          left join hri.count_draft_lines l on l.draft_id = v_d.id and l.product_id = p.id
         where p.org_id = p_org
           and (l.product_id is not null
                or (p.is_active and p.track_stock and (v_d.family_id is null or p.family_id = v_d.family_id)))) x), '[]'::jsonb));
end $$;

-- The counts: those being done, and those applied (newest first) with their differences.
-- { drafts: [{ id, warehouse_id, warehouse_name, family_id, family_name, note, created_at, updated_at, by_name, counted, total }],
--   history: [{ id, warehouse_id, warehouse_name, note, created_at, by_name, lines, gaps, value_gap? }] }
create or replace function public.list_inventory_counts(p_org uuid, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'stock.count');
  v_cost boolean := hri.role_allows(p_org, v_m.role, 'cost.view');
begin
  return jsonb_build_object(
    'drafts', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
        select d.id, d.warehouse_id, d.family_id, d.note, d.created_at, d.updated_at,
               (select name from hri.warehouses where id = d.warehouse_id) as warehouse_name,
               (select name from hri.families where id = d.family_id) as family_name,
               (select full_name from hri.profiles where user_id = d.created_by) as by_name,
               (select count(*) from hri.count_draft_lines l where l.draft_id = d.id) as counted,
               (select count(*) from hri.products p
                 where p.org_id = p_org
                   and (exists (select 1 from hri.count_draft_lines l where l.draft_id = d.id and l.product_id = p.id)
                        or (p.is_active and p.track_stock and (d.family_id is null or p.family_id = d.family_id)))) as total
          from hri.count_drafts d where d.org_id = p_org and d.status = 'open') x), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(to_jsonb(y) order by y.created_at desc) from (
        select c.id, c.warehouse_id, c.note, c.created_at,
               (select name from hri.warehouses where id = c.warehouse_id) as warehouse_name,
               (select full_name from hri.profiles where user_id = c.created_by) as by_name,
               (select count(*) from hri.inventory_count_lines l where l.count_id = c.id) as lines,
               (select count(*) from hri.inventory_count_lines l where l.count_id = c.id and l.difference <> 0) as gaps,
               case when v_cost then (
                 select coalesce(round(sum(l.difference * coalesce(
                          (select sm.unit_cost from hri.stock_movements sm
                            where sm.ref_type = 'inventory_count' and sm.ref_id = c.id and sm.product_id = l.product_id limit 1), p.cost_price)), 2), 0)
                   from hri.inventory_count_lines l join hri.products p on p.id = l.product_id where l.count_id = c.id) end as value_gap
          from hri.inventory_counts c where c.org_id = p_org
         order by c.created_at desc limit least(greatest(p_limit, 1), 200)) y), '[]'::jsonb));
end $$;

-- One applied count, line by line:
-- { id, warehouse_name, note, created_at, by_name, lines: [{ product_id, name, name_ar, unit, expected_qty, counted_qty, difference, value? }] }
create or replace function public.get_inventory_count(p_org uuid, p_count uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'stock.count');
  v_cost boolean := hri.role_allows(p_org, v_m.role, 'cost.view');
  v_c    hri.inventory_counts;
begin
  select * into v_c from hri.inventory_counts where id = p_count and org_id = p_org;
  if not found then perform hri.fail('count_not_found'); end if;
  return jsonb_build_object(
    'id', v_c.id, 'note', v_c.note, 'created_at', v_c.created_at, 'warehouse_id', v_c.warehouse_id,
    'warehouse_name', (select name from hri.warehouses where id = v_c.warehouse_id),
    'by_name', (select full_name from hri.profiles where user_id = v_c.created_by),
    'lines', coalesce((
      select jsonb_agg(to_jsonb(x) order by (x.difference = 0), x.name) from (
        select l.product_id, p.name, p.name_ar, p.unit, l.expected_qty, l.counted_qty, l.difference,
               case when v_cost then round(l.difference * coalesce(
                 (select sm.unit_cost from hri.stock_movements sm
                   where sm.ref_type = 'inventory_count' and sm.ref_id = v_c.id and sm.product_id = l.product_id limit 1), p.cost_price), 2) end as value
          from hri.inventory_count_lines l join hri.products p on p.id = l.product_id
         where l.count_id = v_c.id) x), '[]'::jsonb));
end $$;

-- Applies a count: every counted product is set to what was found (movements of kind 'inventory', one journal line).
-- p_uncounted: 'keep' leaves the products nobody counted as they are; 'zero' sets them to nothing.
-- Applying the same count twice changes nothing the second time.
create or replace function public.apply_count_draft(p_org uuid, p_draft uuid, p_uncounted text default 'keep') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'stock.manage', true);
  v_d     hri.count_drafts;
  v_lines jsonb;
  v_res   jsonb;
begin
  select * into v_d from hri.count_drafts where id = p_draft and org_id = p_org for update;
  if not found then perform hri.fail('count_not_found'); end if;
  if v_d.status = 'applied' then
    return jsonb_build_object('id', v_d.count_id, 'repeated', true,
      'lines', (select count(*) from hri.inventory_count_lines where count_id = v_d.count_id),
      'gaps', (select count(*) from hri.inventory_count_lines where count_id = v_d.count_id and difference <> 0));
  end if;
  if v_d.status <> 'open' then perform hri.fail('count_closed'); end if;
  if p_uncounted not in ('keep', 'zero') then perform hri.fail('bad_value', jsonb_build_object('field', 'uncounted')); end if;
  select coalesce(jsonb_agg(jsonb_build_object('product_id', x.product_id, 'counted_qty', x.counted_qty)), '[]'::jsonb) into v_lines from (
    select l.product_id, l.counted_qty from hri.count_draft_lines l where l.draft_id = p_draft
    union all
    select p.id, 0 from hri.products p
     where p_uncounted = 'zero' and p.org_id = p_org and p.is_active and p.track_stock
       and (v_d.family_id is null or p.family_id = v_d.family_id)
       and not exists (select 1 from hri.count_draft_lines l where l.draft_id = p_draft and l.product_id = p.id)) x;
  if jsonb_array_length(v_lines) = 0 then perform hri.fail('empty_count'); end if;
  v_res := public.apply_inventory_count(p_org, jsonb_build_object('warehouse_id', v_d.warehouse_id, 'note', v_d.note, 'lines', v_lines));
  update hri.count_drafts set status = 'applied', count_id = (v_res->>'id')::uuid, updated_at = now() where id = p_draft;
  return v_res;
end $$;

-- Throws a count away without touching the stock. Whoever started it may, or whoever may correct the stock.
create or replace function public.discard_count_draft(p_org uuid, p_draft uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'stock.count', true);
  v_d hri.count_drafts;
begin
  select * into v_d from hri.count_drafts where id = p_draft and org_id = p_org for update;
  if not found then perform hri.fail('count_not_found'); end if;
  if v_d.status = 'discarded' then return jsonb_build_object('id', v_d.id, 'repeated', true); end if;
  if v_d.status <> 'open' then perform hri.fail('count_closed'); end if;
  if v_d.created_by is distinct from v_m.user_id and not hri.role_allows(p_org, v_m.role, 'stock.manage') then
    perform hri.fail('forbidden', jsonb_build_object('permission', 'stock.manage'));
  end if;
  update hri.count_drafts set status = 'discarded', updated_at = now() where id = p_draft;
  perform hri.audit(p_org, 'stock.count_discarded', 'count_draft', p_draft, jsonb_build_object(
    'lines', (select count(*) from hri.count_draft_lines where draft_id = p_draft),
    'warehouse', (select name from hri.warehouses where id = v_d.warehouse_id)));
  return jsonb_build_object('id', v_d.id);
end $$;

-- ───────────────────────── Import from a spreadsheet ─────────────────────────

-- p_rows = [{ barcode, name, name_ar, family, unit, price_detail, price_demi_gros, price_gros, cost_price, stock, min_stock }]
-- (cells as typed: text or numbers, "12,50" is read as 12.50).
-- p_dry_run true: changes nothing, answers what each row would do and what is wrong with it.
-- p_dry_run false: one transaction; refused as a whole (import_has_errors) if a single row is wrong.
-- A row is matched to a product by its barcode, then by its exact name, so running the same file twice
-- creates nothing twice. The stock column only counts for products the file creates (opening stock).
-- Answers { dry_run, created, updated, errors, families_created,
--           rows: [{ line, action: create | update | error, errors: [code], name, barcode, product_id, new_family, stock_ignored }] }
create or replace function public.import_products(p_org uuid, p_rows jsonb, p_dry_run boolean default true, p_warehouse uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m         hri.memberships := hri.require(p_org, 'catalog.manage', true);
  v_can_cost  boolean := hri.role_allows(p_org, v_m.role, 'cost.view');
  v_can_stock boolean := hri.role_allows(p_org, v_m.role, 'stock.manage');
  v_wh        uuid;
  v_vat       numeric := (select default_vat_rate from hri.organizations where id = p_org);
  v_row       jsonb;
  v_n         integer := 0;
  v_errs      text[];
  v_out       jsonb := '[]'::jsonb;
  v_code      text;
  v_name      text;
  v_fam_name  text;
  v_fam       uuid;
  v_new_fam   boolean;
  v_unit      text;
  v_pid       uuid;
  v_p         hri.products;
  v_detail    numeric;
  v_demi      numeric;
  v_gros      numeric;
  v_cost      numeric;
  v_stock     numeric;
  v_min       numeric;
  v_created   integer := 0;
  v_updated   integer := 0;
  v_bad       integer := 0;
  v_fams      text[] := '{}';
  v_codes     text[] := '{}';
  v_names     text[] := '{}';
  v_ignored   boolean;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then perform hri.fail('empty_import'); end if;
  if jsonb_array_length(p_rows) > 5000 then perform hri.fail('import_too_big', jsonb_build_object('max', 5000)); end if;
  if v_can_stock then
    v_wh := coalesce(p_warehouse, (select id from hri.warehouses where org_id = p_org and is_active order by (kind = 'shop') desc, created_at limit 1));
    if not exists (select 1 from hri.warehouses where id = v_wh and org_id = p_org) then perform hri.fail('warehouse_not_found'); end if;
  end if;

  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_n := v_n + 1;
    v_errs := '{}';
    v_p := null;
    v_pid := null; v_fam := null; v_new_fam := false; v_ignored := false;
    v_code := nullif(trim(coalesce(v_row->>'barcode', '')), '');
    v_name := nullif(trim(coalesce(v_row->>'name', '')), '');
    v_fam_name := nullif(trim(coalesce(v_row->>'family', '')), '');
    v_unit := nullif(lower(trim(coalesce(v_row->>'unit', ''))), '');
    v_detail := hri.to_num(v_row->>'price_detail');
    v_demi := hri.to_num(v_row->>'price_demi_gros');
    v_gros := hri.to_num(v_row->>'price_gros');
    v_cost := hri.to_num(v_row->>'cost_price');
    v_stock := hri.to_num(v_row->>'stock');
    v_min := hri.to_num(v_row->>'min_stock');

    -- Which product is this row about?
    if v_code is not null then
      if v_code !~ '^[0-9A-Za-z._-]{1,64}$' then
        v_errs := array_append(v_errs, 'bad_barcode'::text);
      else
        if v_code = any (v_codes) then v_errs := array_append(v_errs, 'dup_in_file'::text); end if;
        v_codes := v_codes || v_code;
        select b.product_id into v_pid from hri.product_barcodes b where b.org_id = p_org and b.barcode = v_code;
      end if;
    end if;
    if v_name is not null then
      if lower(v_name) = any (v_names) then
        if not ('dup_in_file' = any (v_errs)) then v_errs := array_append(v_errs, 'dup_in_file'::text); end if;
      end if;
      v_names := v_names || lower(v_name);
      if v_pid is null then
        select p.id into v_pid from hri.products p where p.org_id = p_org and lower(trim(p.name)) = lower(v_name) order by p.created_at limit 1;
      end if;
    end if;
    if v_pid is not null then select * into v_p from hri.products where id = v_pid; end if;

    -- What is wrong with it?
    if v_pid is null and v_name is null then v_errs := array_append(v_errs, 'name_required'::text); end if;
    if length(coalesce(v_name, '')) > 160 or length(coalesce(v_row->>'name_ar', '')) > 160 then v_errs := array_append(v_errs, 'name_too_long'::text); end if;
    if (nullif(trim(coalesce(v_row->>'price_detail', '')), '') is not null and v_detail is null)
       or (nullif(trim(coalesce(v_row->>'price_demi_gros', '')), '') is not null and v_demi is null)
       or (nullif(trim(coalesce(v_row->>'price_gros', '')), '') is not null and v_gros is null)
       or coalesce(v_detail, 0) < 0 or coalesce(v_demi, 0) < 0 or coalesce(v_gros, 0) < 0
       or (v_pid is null and v_detail is null) then
      v_errs := array_append(v_errs, 'bad_price'::text);
    else
      if v_pid is not null then
        v_detail := coalesce(v_detail, v_p.price_detail);
        v_demi := coalesce(v_demi, v_p.price_demi_gros);
        v_gros := coalesce(v_gros, v_p.price_gros);
      end if;
      if (v_demi is not null and v_demi > v_detail) or (v_gros is not null and v_gros > coalesce(v_demi, v_detail)) then
        v_errs := array_append(v_errs, 'price_levels_order'::text);
      end if;
    end if;
    if (nullif(trim(coalesce(v_row->>'cost_price', '')), '') is not null and v_cost is null) or coalesce(v_cost, 0) < 0 then v_errs := array_append(v_errs, 'bad_cost'::text); end if;
    if (nullif(trim(coalesce(v_row->>'stock', '')), '') is not null and v_stock is null) or coalesce(v_stock, 0) < 0 then v_errs := array_append(v_errs, 'bad_stock'::text); end if;
    if (nullif(trim(coalesce(v_row->>'min_stock', '')), '') is not null and v_min is null) or coalesce(v_min, 0) < 0 then v_errs := array_append(v_errs, 'bad_min'::text); end if;
    if v_unit is not null then
      v_unit := case
        when v_unit in ('piece', 'pièce', 'pieces', 'pièces', 'pce', 'pcs', 'u', 'unité', 'unite', 'unit', 'حبة', 'قطعة') then 'piece'
        when v_unit in ('kg', 'kilo', 'kilos', 'kilogramme', 'كغ', 'كيلو') then 'kg'
        when v_unit in ('l', 'litre', 'litres', 'liter', 'لتر') then 'l'
        when v_unit in ('m', 'mètre', 'metre', 'mètres', 'meter', 'متر') then 'm'
      end;
      if v_unit is null then v_errs := array_append(v_errs, 'bad_unit'::text); end if;
    end if;
    if v_fam_name is not null then
      if length(v_fam_name) > 80 then v_errs := array_append(v_errs, 'name_too_long'::text);
      else
        select f.id into v_fam from hri.families f where f.org_id = p_org and lower(trim(f.name)) = lower(v_fam_name) order by f.created_at limit 1;
        v_new_fam := v_fam is null and not (lower(v_fam_name) = any (v_fams));
        if v_fam is null and not (lower(v_fam_name) = any (v_fams)) then v_fams := v_fams || lower(v_fam_name); end if;
      end if;
    end if;
    v_ignored := v_stock is not null and v_stock > 0 and (v_pid is not null or not v_can_stock);

    if cardinality(v_errs) > 0 then
      v_bad := v_bad + 1;
      v_out := v_out || jsonb_build_object('line', v_n, 'action', 'error', 'errors', to_jsonb(v_errs), 'name', coalesce(v_name, v_p.name), 'barcode', v_code, 'product_id', v_pid);
      continue;
    end if;

    if not p_dry_run then
      if v_fam_name is not null and v_fam is null then
        insert into hri.families (org_id, name) values (p_org, v_fam_name) returning id into v_fam;
      end if;
      if v_pid is null then
        insert into hri.products (org_id, family_id, name, name_ar, unit, sold_by_weight, vat_rate, price_detail, price_demi_gros, price_gros,
                                  cost_price, min_stock, created_by)
        values (p_org, v_fam, v_name, nullif(trim(coalesce(v_row->>'name_ar', '')), ''), coalesce(v_unit, 'piece'), coalesce(v_unit, 'piece') = 'kg', v_vat,
                v_detail, v_demi, v_gros, case when v_can_cost then coalesce(v_cost, 0) else 0 end, coalesce(v_min, 0), v_m.user_id)
        returning id into v_pid;
        if v_code is not null then insert into hri.product_barcodes (org_id, product_id, barcode) values (p_org, v_pid, v_code); end if;
        if v_can_stock and v_stock is not null and v_stock > 0 then
          perform hri.move_stock(p_org, v_wh, v_pid, round(v_stock, 3), 'opening', 'product', v_pid, case when v_can_cost then coalesce(v_cost, 0) else 0 end, null);
        end if;
        v_out := v_out || jsonb_build_object('line', v_n, 'action', 'create', 'errors', '[]'::jsonb, 'name', v_name, 'barcode', v_code,
                                             'product_id', v_pid, 'new_family', v_new_fam, 'stock_ignored', v_ignored);
        v_created := v_created + 1;
        continue;
      end if;
      update hri.products p set
        name = coalesce(v_name, p.name),
        name_ar = coalesce(nullif(trim(coalesce(v_row->>'name_ar', '')), ''), p.name_ar),
        family_id = coalesce(v_fam, p.family_id),
        unit = coalesce(v_unit, p.unit),
        sold_by_weight = case when v_unit is null then p.sold_by_weight else v_unit = 'kg' end,
        price_detail = v_detail, price_demi_gros = v_demi, price_gros = v_gros,
        cost_price = case when v_can_cost and v_cost is not null then v_cost else p.cost_price end,
        min_stock = coalesce(v_min, p.min_stock),
        updated_at = now()
      where p.id = v_pid;
      if v_code is not null and not exists (select 1 from hri.product_barcodes where org_id = p_org and barcode = v_code) then
        insert into hri.product_barcodes (org_id, product_id, barcode) values (p_org, v_pid, v_code);
      end if;
    end if;
    if v_pid is null then v_created := v_created + 1; else v_updated := v_updated + 1; end if;
    v_out := v_out || jsonb_build_object('line', v_n, 'action', case when v_pid is null then 'create' else 'update' end, 'errors', '[]'::jsonb,
                                         'name', coalesce(v_name, v_p.name), 'barcode', v_code, 'product_id', v_pid,
                                         'new_family', v_new_fam, 'stock_ignored', v_ignored);
  end loop;

  if not p_dry_run then
    if v_bad > 0 then perform hri.fail('import_has_errors', jsonb_build_object('count', v_bad)); end if;
    perform hri.audit(p_org, 'catalog.imported', 'import', null, jsonb_build_object('created', v_created, 'updated', v_updated, 'families', cardinality(v_fams)));
  end if;
  return jsonb_build_object('dry_run', p_dry_run, 'created', v_created, 'updated', v_updated, 'errors', v_bad,
                            'families_created', cardinality(v_fams), 'rows', v_out);
end $$;

-- ───────────────────────── Bulk price change ─────────────────────────

-- p_change = { family_id? | product_ids?: [uuid] | all?: true, levels: [detail | demi_gros | gros],
--              mode: percent | amount, value, round?: 0 | 0.05 | 0.1 | 0.5 | 1 }
-- p_dry_run true shows the old and the new prices and changes nothing. A pack follows its product
-- (same percentage; an amount counts once per unit in the pack).
-- Answers { dry_run, changed, problems, products: [{ id, name, name_ar, old: {detail, demi_gros, gros}, new: {…},
--           problem: null | bad_price | price_levels_order, changed, packs: [{ id, label, units, old: {…}, new: {…} }] }] }
-- Saving is refused as a whole (price_change_blocked) while one product has a problem.
create or replace function public.bulk_price_change(p_org uuid, p_change jsonb, p_dry_run boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'catalog.manage', true);
  v_family uuid := (p_change->>'family_id')::uuid;
  v_all    boolean := coalesce((p_change->>'all')::boolean, false);
  v_ids    uuid[] := array(select x::uuid from jsonb_array_elements_text(case when jsonb_typeof(p_change->'product_ids') = 'array' then p_change->'product_ids' else '[]'::jsonb end) x);
  v_levels text[] := array(select x from jsonb_array_elements_text(case when jsonb_typeof(p_change->'levels') = 'array' then p_change->'levels' else '[]'::jsonb end) x);
  v_mode   text := p_change->>'mode';
  v_value  numeric := (p_change->>'value')::numeric;
  v_step   numeric := coalesce((p_change->>'round')::numeric, 0);
  v_p      hri.products;
  v_k      hri.product_packagings;
  v_d      numeric; v_dg numeric; v_g numeric;
  v_kd     numeric; v_kdg numeric; v_kg numeric;
  v_problem text;
  v_packs  jsonb;
  v_diff   boolean;
  v_out    jsonb := '[]'::jsonb;
  v_changed integer := 0;
  v_bad    integer := 0;
begin
  if v_mode is null or v_mode not in ('percent', 'amount') then perform hri.fail('bad_value', jsonb_build_object('field', 'mode')); end if;
  if v_value is null or v_value = 0 or (v_mode = 'percent' and (v_value <= -100 or v_value > 1000)) then perform hri.fail('bad_value', jsonb_build_object('field', 'value')); end if;
  if cardinality(v_levels) = 0 or not (v_levels <@ array['detail', 'demi_gros', 'gros']) then perform hri.fail('bad_value', jsonb_build_object('field', 'levels')); end if;
  if v_step < 0 or v_step > 10 then perform hri.fail('bad_value', jsonb_build_object('field', 'round')); end if;
  if v_family is null and cardinality(v_ids) = 0 and not v_all then perform hri.fail('empty_selection'); end if;
  if v_family is not null and not exists (select 1 from hri.families where id = v_family and org_id = p_org) then perform hri.fail('family_not_found'); end if;

  for v_p in
    select * from hri.products p
     where p.org_id = p_org
       and ((cardinality(v_ids) > 0 and p.id = any (v_ids))
            or (cardinality(v_ids) = 0 and p.is_active and (v_all or p.family_id = v_family)))
     order by p.name
     for update
  loop
    v_d  := case when 'detail' = any (v_levels) then hri.reprice(v_p.price_detail, v_mode, v_value, v_step, 1) else v_p.price_detail end;
    v_dg := case when 'demi_gros' = any (v_levels) then hri.reprice(v_p.price_demi_gros, v_mode, v_value, v_step, 1) else v_p.price_demi_gros end;
    v_g  := case when 'gros' = any (v_levels) then hri.reprice(v_p.price_gros, v_mode, v_value, v_step, 1) else v_p.price_gros end;
    v_problem := case
      when v_d < 0 or coalesce(v_dg, 0) < 0 or coalesce(v_g, 0) < 0 then 'bad_price'
      when (v_dg is not null and v_dg > v_d) or (v_g is not null and v_g > coalesce(v_dg, v_d)) then 'price_levels_order'
    end;
    v_diff := v_d is distinct from v_p.price_detail or v_dg is distinct from v_p.price_demi_gros or v_g is distinct from v_p.price_gros;
    v_packs := '[]'::jsonb;
    for v_k in select * from hri.product_packagings k where k.product_id = v_p.id and k.is_active order by k.units loop
      v_kd  := case when 'detail' = any (v_levels) then hri.reprice(v_k.price_detail, v_mode, v_value, v_step, v_k.units) else v_k.price_detail end;
      v_kdg := case when 'demi_gros' = any (v_levels) then hri.reprice(v_k.price_demi_gros, v_mode, v_value, v_step, v_k.units) else v_k.price_demi_gros end;
      v_kg  := case when 'gros' = any (v_levels) then hri.reprice(v_k.price_gros, v_mode, v_value, v_step, v_k.units) else v_k.price_gros end;
      if v_problem is null and (coalesce(v_kd, 0) < 0 or coalesce(v_kdg, 0) < 0 or coalesce(v_kg, 0) < 0) then v_problem := 'bad_price'; end if;
      if v_kd is distinct from v_k.price_detail or v_kdg is distinct from v_k.price_demi_gros or v_kg is distinct from v_k.price_gros then
        v_diff := true;
        v_packs := v_packs || jsonb_build_object('id', v_k.id, 'label', v_k.label, 'units', v_k.units,
          'old', jsonb_build_object('detail', v_k.price_detail, 'demi_gros', v_k.price_demi_gros, 'gros', v_k.price_gros),
          'new', jsonb_build_object('detail', v_kd, 'demi_gros', v_kdg, 'gros', v_kg));
        if not p_dry_run and v_problem is null then
          update hri.product_packagings set price_detail = v_kd, price_demi_gros = v_kdg, price_gros = v_kg where id = v_k.id;
        end if;
      end if;
    end loop;
    if v_problem is not null then v_bad := v_bad + 1; elsif v_diff then v_changed := v_changed + 1; end if;
    if not p_dry_run and v_problem is null and v_diff then
      update hri.products set price_detail = v_d, price_demi_gros = v_dg, price_gros = v_g, updated_at = now() where id = v_p.id;
    end if;
    v_out := v_out || jsonb_build_object('id', v_p.id, 'name', v_p.name, 'name_ar', v_p.name_ar, 'problem', v_problem, 'changed', v_diff,
      'old', jsonb_build_object('detail', v_p.price_detail, 'demi_gros', v_p.price_demi_gros, 'gros', v_p.price_gros),
      'new', jsonb_build_object('detail', v_d, 'demi_gros', v_dg, 'gros', v_g), 'packs', v_packs);
  end loop;

  if not p_dry_run then
    if v_bad > 0 then perform hri.fail('price_change_blocked', jsonb_build_object('count', v_bad)); end if;
    if v_changed > 0 then
      perform hri.audit(p_org, 'catalog.prices_changed', 'family', v_family, jsonb_build_object('count', v_changed, 'mode', v_mode, 'value', v_value,
        'levels', to_jsonb(v_levels), 'family', (select name from hri.families where id = v_family)));
    end if;
  end if;
  return jsonb_build_object('dry_run', p_dry_run, 'changed', v_changed, 'problems', v_bad, 'products', v_out);
end $$;
