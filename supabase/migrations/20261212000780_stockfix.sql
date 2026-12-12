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
