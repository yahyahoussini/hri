-- Stock & products, fixes after the check in a real browser.
--   · a count's sheet lists the product's own barcode first (a pack's code was shown in its place)
--   · a second count cannot start where an open one already covers the same products
--   · the stock overview tells a product low on the selling floor while the depot holds it

-- One count being done: its products with what the books say now and what was counted so far.
-- { id, status, warehouse_id, warehouse_name, family_id, family_name, note, created_at, updated_at, by_name, count_id,
--   products: [{ id, name, name_ar, unit, family_id, barcode, codes: [{ barcode, units }], expected_qty, counted_qty | null, cost_price? }] }
-- codes: the product's own codes first (units 1), then its packs' codes; barcode: the product's own first code.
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
               (select b.barcode from hri.product_barcodes b where b.product_id = p.id and b.packaging_id is null
                 order by b.barcode limit 1) as barcode,
               coalesce((select jsonb_agg(jsonb_build_object('barcode', b.barcode, 'units', coalesce(k.units, 1))
                                          order by (b.packaging_id is not null), coalesce(k.units, 1), b.barcode)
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

-- p_draft = { id?, warehouse_id, family_id?, note? }. Starts a count for one stock room: every product, or one family.
-- The id may be made on the device, so a double click starts one count only.
-- Refused (count_already_open, with the open count's id) while an open count of the same place covers the same
-- products: the same family, or every product on either side. Two different families may be counted at once.
create or replace function public.start_count_draft(p_org uuid, p_draft jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'stock.count', true);
  v_id   uuid := coalesce((p_draft->>'id')::uuid, gen_random_uuid());
  v_wh   uuid := (p_draft->>'warehouse_id')::uuid;
  v_fam  uuid := (p_draft->>'family_id')::uuid;
  v_open hri.count_drafts;
begin
  if exists (select 1 from hri.count_drafts where id = v_id and org_id = p_org) then return jsonb_build_object('id', v_id, 'repeated', true); end if;
  if not exists (select 1 from hri.warehouses where id = v_wh and org_id = p_org and is_active) then perform hri.fail('warehouse_not_found'); end if;
  if v_fam is not null and not exists (select 1 from hri.families where id = v_fam and org_id = p_org) then perform hri.fail('family_not_found'); end if;
  -- Two people starting at the same moment: the second waits for the first, then sees its count.
  perform 1 from hri.warehouses where id = v_wh for update;
  select * into v_open from hri.count_drafts d
   where d.org_id = p_org and d.warehouse_id = v_wh and d.status = 'open'
     and (d.family_id is null or v_fam is null or d.family_id = v_fam)
   order by d.created_at limit 1;
  if found then
    perform hri.fail('count_already_open', jsonb_build_object('id', v_open.id, 'family_id', v_open.family_id,
      'warehouse', (select name from hri.warehouses where id = v_wh),
      'family', (select name from hri.families where id = v_open.family_id)));
  end if;
  insert into hri.count_drafts (id, org_id, warehouse_id, family_id, note, created_by)
  values (v_id, p_org, v_wh, v_fam, nullif(trim(coalesce(p_draft->>'note', '')), ''), v_m.user_id);
  return jsonb_build_object('id', v_id);
end $$;

-- Stock per stock room. Value at cost only for those allowed to see costs.
-- level judges the stock of every place together (out | low | ok). The tills sell from their own place, so:
-- shop_level (null | low | out) says a place a till sells from is at or under the alert level while the
-- whole stock is not; shop_qty is what the emptiest selling place holds, other_qty what the other places hold.
-- warehouses[].selling: a till sells from this place. p_low_only also lists the products low where they are sold.
create or replace function public.stock_overview(p_org uuid, p_search text default null, p_low_only boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'stock.view');
  v_cost boolean := hri.role_allows(p_org, v_m.role, 'cost.view');
  v_q    text := nullif(trim(lower(coalesce(p_search, ''))), '');
  v_sell uuid[];
begin
  v_sell := array(select distinct r.warehouse_id from hri.registers r join hri.warehouses w on w.id = r.warehouse_id
                   where r.org_id = p_org and r.is_active and w.is_active);
  if cardinality(v_sell) = 0 then
    v_sell := array(select w.id from hri.warehouses w where w.org_id = p_org and w.is_active and w.kind = 'shop');
  end if;
  return jsonb_build_object(
    'warehouses', coalesce((
      select jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name, 'kind', w.kind, 'store_id', w.store_id, 'selling', w.id = any (v_sell)) order by w.created_at)
        from hri.warehouses w where w.org_id = p_org and w.is_active), '[]'::jsonb),
    'products', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.name) from (
        select p.id, p.name, p.name_ar, p.unit, p.min_stock, p.family_id,
               (select f.name from hri.families f where f.id = p.family_id) as family_name,
               t.total as stock_total,
               t.by_warehouse as stock,
               case when t.total <= 0 then 'out' when t.total <= p.min_stock then 'low' else 'ok' end as level,
               case when t.total > p.min_stock and sp.places > 0 and sp.least_qty <= p.min_stock
                    then case when sp.least_qty <= 0 then 'out' else 'low' end end as shop_level,
               case when sp.places > 0 then sp.least_qty end as shop_qty,
               t.total - coalesce(sp.sum_qty, 0) as other_qty,
               case when v_cost then p.cost_price end as cost_price,
               case when v_cost then round(greatest(t.total, 0) * p.cost_price, 2) end as stock_value
          from hri.products p
          cross join lateral (
            select coalesce(sum(sl.qty), 0) as total, coalesce(jsonb_object_agg(sl.warehouse_id, sl.qty), '{}'::jsonb) as by_warehouse
              from hri.stock_levels sl where sl.product_id = p.id) t
          cross join lateral (
            select count(*) as places, min(coalesce(sl.qty, 0)) as least_qty, sum(coalesce(sl.qty, 0)) as sum_qty
              from unnest(v_sell) as sw(id)
              left join hri.stock_levels sl on sl.warehouse_id = sw.id and sl.product_id = p.id) sp
         where p.org_id = p_org and p.is_active and p.track_stock
           and (v_q is null or lower(p.name) like '%' || v_q || '%' or coalesce(p.name_ar, '') like '%' || v_q || '%')
           and (not p_low_only or t.total <= p.min_stock or (sp.places > 0 and sp.least_qty <= p.min_stock))) x), '[]'::jsonb)
  );
end $$;

-- ───────────────────────── Import from a spreadsheet ─────────────────────────
-- As before, and a row whose barcode is a pack's (a carton, a sack) is refused with pack_barcode: the file
-- describes products by their own code; matching the pack's code put the pack's name and price on the unit.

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
  v_is_pack   boolean;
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
    v_pid := null; v_fam := null; v_new_fam := false; v_ignored := false; v_is_pack := false;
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
        select b.product_id, b.packaging_id is not null into v_pid, v_is_pack from hri.product_barcodes b where b.org_id = p_org and b.barcode = v_code;
        -- A pack's code names the pack, not the product: a row with it would put the pack's name and price on the unit.
        if v_is_pack then
          v_errs := array_append(v_errs, 'pack_barcode'::text);
          v_pid := null;
        end if;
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

