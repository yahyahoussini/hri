-- Fixes to the till (fix/tillfix).
-- pos_catalog: the till's products now carry their purchase cost per base unit ('cost'), for those
-- allowed to see costs (right cost.view) and for nobody else, so the till can mark a line sold below cost
-- at once. A caissier's catalogue is unchanged (no cost at all). Same arguments: every caller keeps working.

create or replace function public.pos_catalog(p_org uuid, p_register uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m   hri.memberships := hri.require(p_org, 'catalog.view');
  v_reg hri.registers;
  v_see_stock boolean := hri.role_allows(p_org, v_m.role, 'stock.view');
  v_see_cost  boolean := hri.role_allows(p_org, v_m.role, 'cost.view');
begin
  select * into v_reg from hri.registers where id = p_register and org_id = p_org and is_active;
  if not found then perform hri.fail('register_not_found'); end if;
  perform hri.check_store(v_m, v_reg.store_id);
  return jsonb_build_object(
    'families', coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'name_ar', f.name_ar, 'color', f.color) order by f.sort, f.name)
        from hri.families f where f.org_id = p_org and f.is_active), '[]'::jsonb),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'name_ar', p.name_ar, 'family_id', p.family_id, 'sku', p.sku,
        'unit', p.unit, 'sold_by_weight', p.sold_by_weight, 'vat_rate', p.vat_rate, 'track_stock', p.track_stock,
        'min_stock', p.min_stock,
        'stock', case when v_see_stock and p.track_stock then coalesce(sl.qty, 0) end,
        'prices', jsonb_build_object(
          'detail', hri.level_price('detail', p.price_detail, p.price_demi_gros, p.price_gros),
          'demi_gros', hri.level_price('demi_gros', p.price_detail, p.price_demi_gros, p.price_gros),
          'gros', hri.level_price('gros', p.price_detail, p.price_demi_gros, p.price_gros)),
        'barcodes', (select coalesce(jsonb_agg(b.barcode), '[]'::jsonb) from hri.product_barcodes b where b.product_id = p.id and b.packaging_id is null),
        'packagings', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'id', k.id, 'label', k.label, 'label_ar', k.label_ar, 'units', k.units,
            'prices', jsonb_build_object('detail', hri.price_for(p, k, 'detail'), 'demi_gros', hri.price_for(p, k, 'demi_gros'), 'gros', hri.price_for(p, k, 'gros')),
            'barcodes', (select coalesce(jsonb_agg(b.barcode), '[]'::jsonb) from hri.product_barcodes b where b.packaging_id = k.id)
          ) order by k.units), '[]'::jsonb)
            from hri.product_packagings k where k.product_id = p.id and k.is_active)
      )
      -- The purchase cost per base unit, only for those allowed to see costs (the till marks a sale below
      -- it). For anybody else the key is not there at all.
      || case when v_see_cost then jsonb_build_object('cost', p.cost_price) else '{}'::jsonb end
      order by p.name)
        from hri.products p
        left join hri.stock_levels sl on sl.product_id = p.id and sl.warehouse_id = v_reg.warehouse_id
       where p.org_id = p_org and p.is_active), '[]'::jsonb)
  );
end $$;
