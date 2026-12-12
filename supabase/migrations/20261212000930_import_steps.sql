-- The price by quantity in the catalogue file (r4/import-steps): a spreadsheet of products now carries the two
-- quantities from which the demi-gros price and the gros price apply by themselves, so a shop that fills its
-- catalogue from a file does not have to open each product afterwards.
--   · Two more cells per row, demi_gros_from and gros_from, as typed ("6", "12,5").
--   · An empty cell leaves a known product's step as it is; 0 takes the step away.
--   · Not a number, or below 0: the row is wrong (bad_step). A gros step below the demi-gros step:
--     price_steps_order, as on the product sheet.
--   · A step whose price is absent is not kept, as on the product sheet; the row says step_ignored.
-- Same arguments as before: every caller keeps working.

-- p_rows = [{ barcode, name, name_ar, family, unit, price_detail, price_demi_gros, price_gros, cost_price, stock, min_stock,
--             demi_gros_from, gros_from }]
-- Answers { dry_run, created, updated, errors, families_created,
--           rows: [{ line, action: create | update | error, errors: [code], name, barcode, product_id, new_family,
--                    stock_ignored, step_ignored }] }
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
  v_dfrom     numeric;
  v_gfrom     numeric;
  v_step_ign  boolean;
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
    v_pid := null; v_fam := null; v_new_fam := false; v_ignored := false; v_is_pack := false; v_step_ign := false;
    v_code := nullif(trim(coalesce(v_row->>'barcode', '')), '');
    v_name := nullif(trim(coalesce(v_row->>'name', '')), '');
    v_fam_name := nullif(trim(coalesce(v_row->>'family', '')), '');
    v_unit := nullif(lower(trim(coalesce(v_row->>'unit', ''))), '');
    v_detail := hri.to_num(v_row->>'price_detail');
    v_demi := hri.to_num(v_row->>'price_demi_gros');
    v_gros := hri.to_num(v_row->>'price_gros');
    v_dfrom := round(hri.to_num(v_row->>'demi_gros_from'), 3);
    v_gfrom := round(hri.to_num(v_row->>'gros_from'), 3);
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
    -- The price by quantity: from how many units the demi-gros price, then the gros price, apply by themselves.
    -- An empty cell leaves a known product's step as it is; 0 takes the step away.
    if (nullif(trim(coalesce(v_row->>'demi_gros_from', '')), '') is not null and v_dfrom is null)
       or (nullif(trim(coalesce(v_row->>'gros_from', '')), '') is not null and v_gfrom is null)
       or coalesce(v_dfrom, 0) < 0 or coalesce(v_gfrom, 0) < 0 then
      v_errs := array_append(v_errs, 'bad_step'::text);
    elsif not ('bad_price' = any (v_errs)) then
      v_dfrom := case when v_dfrom = 0 then null when v_dfrom is null then v_p.demi_gros_from else v_dfrom end;
      v_gfrom := case when v_gfrom = 0 then null when v_gfrom is null then v_p.gros_from else v_gfrom end;
      -- A step with no price of its own means nothing: it is not kept, and the preview says so when the file typed it.
      if v_demi is null and v_dfrom is not null then
        v_step_ign := v_step_ign or nullif(trim(coalesce(v_row->>'demi_gros_from', '')), '') is not null;
        v_dfrom := null;
      end if;
      if v_gros is null and v_gfrom is not null then
        v_step_ign := v_step_ign or nullif(trim(coalesce(v_row->>'gros_from', '')), '') is not null;
        v_gfrom := null;
      end if;
      if v_dfrom is not null and v_gfrom is not null and v_gfrom < v_dfrom then
        v_errs := array_append(v_errs, 'price_steps_order'::text);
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
                                  demi_gros_from, gros_from, cost_price, min_stock, created_by)
        values (p_org, v_fam, v_name, nullif(trim(coalesce(v_row->>'name_ar', '')), ''), coalesce(v_unit, 'piece'), coalesce(v_unit, 'piece') = 'kg', v_vat,
                v_detail, v_demi, v_gros, v_dfrom, v_gfrom, case when v_can_cost then coalesce(v_cost, 0) else 0 end, coalesce(v_min, 0), v_m.user_id)
        returning id into v_pid;
        if v_code is not null then insert into hri.product_barcodes (org_id, product_id, barcode) values (p_org, v_pid, v_code); end if;
        if v_can_stock and v_stock is not null and v_stock > 0 then
          perform hri.move_stock(p_org, v_wh, v_pid, round(v_stock, 3), 'opening', 'product', v_pid, case when v_can_cost then coalesce(v_cost, 0) else 0 end, null);
        end if;
        v_out := v_out || jsonb_build_object('line', v_n, 'action', 'create', 'errors', '[]'::jsonb, 'name', v_name, 'barcode', v_code,
                                             'product_id', v_pid, 'new_family', v_new_fam, 'stock_ignored', v_ignored, 'step_ignored', v_step_ign);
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
        demi_gros_from = v_dfrom, gros_from = v_gfrom,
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
                                         'new_family', v_new_fam, 'stock_ignored', v_ignored, 'step_ignored', v_step_ign);
  end loop;

  if not p_dry_run then
    if v_bad > 0 then perform hri.fail('import_has_errors', jsonb_build_object('count', v_bad)); end if;
    perform hri.audit(p_org, 'catalog.imported', 'import', null, jsonb_build_object('created', v_created, 'updated', v_updated, 'families', cardinality(v_fams)));
  end if;
  return jsonb_build_object('dry_run', p_dry_run, 'created', v_created, 'updated', v_updated, 'errors', v_bad,
                            'families_created', cardinality(v_fams), 'rows', v_out);
end $$;

revoke execute on function public.import_products(uuid, jsonb, boolean, uuid) from public, anon;
grant execute on function public.import_products(uuid, jsonb, boolean, uuid) to authenticated;
