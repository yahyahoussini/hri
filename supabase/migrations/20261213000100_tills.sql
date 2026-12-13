-- HRI · Several tills and a phone on one shop's data: what the phone page reads.
--
-- The phone page (stock counting and price checks on the shelves) looks a product up by its name or by a code
-- scanned or typed, and shows its three prices, its packs and what each stock room holds. Any member of the shop
-- may look: a cashier checks a price for a customer. Counting is another matter (stock.count), done elsewhere.

-- p_q: a few letters of the name (French or Arabic), or a barcode (a pack's code finds the pack), or the product's
-- own reference. Answers { warehouses: [{id, name, kind}], products: [{ id, name, name_ar, unit, sold_by_weight,
-- track_stock, price_detail, price_demi_gros, price_gros (each level falling back to the next one up, as at the
-- till), demi_gros_from, gros_from, pack_id (the pack whose code was typed), packs: [{id, label, units, price_detail,
-- price_demi_gros, price_gros}], stock: {warehouse_id: qty}, stock_total }] }, at most 30, codes first.
create or replace function public.phone_lookup(p_org uuid, p_q text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org);
  v_q    text := left(trim(lower(coalesce(p_q, ''))), 60);
  v_code text := left(regexp_replace(coalesce(p_q, ''), '\s', '', 'g'), 64);
begin
  return jsonb_build_object(
    'warehouses', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name, 'kind', w.kind) order by w.created_at)
                              from hri.warehouses w
                             where w.org_id = p_org and w.is_active and (v_m.store_id is null or w.store_id is null or w.store_id = v_m.store_id)), '[]'::jsonb),
    'products', case when v_q = '' then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id, 'name', p.name, 'name_ar', p.name_ar, 'unit', p.unit, 'sold_by_weight', p.sold_by_weight, 'track_stock', p.track_stock,
               'price_detail', p.price_detail,
               'price_demi_gros', hri.level_price('demi_gros', p.price_detail, p.price_demi_gros, p.price_gros),
               'price_gros', hri.level_price('gros', p.price_detail, p.price_demi_gros, p.price_gros),
               'demi_gros_from', p.demi_gros_from, 'gros_from', p.gros_from,
               'pack_id', x.pack_id,
               'packs', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'label', k.label, 'label_ar', k.label_ar, 'units', k.units,
                                    'price_detail', hri.price_for(p, k, 'detail'), 'price_demi_gros', hri.price_for(p, k, 'demi_gros'),
                                    'price_gros', hri.price_for(p, k, 'gros')) order by k.units)
                                   from hri.product_packagings k where k.product_id = p.id and k.is_active), '[]'::jsonb),
               'stock', coalesce((select jsonb_object_agg(sl.warehouse_id, sl.qty) from hri.stock_levels sl where sl.product_id = p.id), '{}'::jsonb),
               'stock_total', coalesce((select sum(sl.qty) from hri.stock_levels sl where sl.product_id = p.id), 0))
             order by x.by_code desc, p.name)
        from (
          select q.id, bool_or(q.by_code) as by_code, max(q.pack_id::text)::uuid as pack_id from (
            select b.product_id as id, true as by_code, b.packaging_id as pack_id
              from hri.product_barcodes b where b.org_id = p_org and b.barcode = v_code and v_code <> ''
            union all
            select p2.id, lower(coalesce(p2.sku, '')) = v_q, null
              from hri.products p2
             where p2.org_id = p_org and p2.is_active
               and (lower(p2.name) like '%' || v_q || '%' or coalesce(p2.name_ar, '') like '%' || v_q || '%' or lower(coalesce(p2.sku, '')) = v_q)
          ) q group by q.id
          order by bool_or(q.by_code) desc
          limit 30) x
        join hri.products p on p.id = x.id and p.org_id = p_org and p.is_active), '[]'::jsonb) end);
end $$;

revoke execute on function public.phone_lookup(uuid, text) from public, anon;
grant execute on function public.phone_lookup(uuid, text) to authenticated;
