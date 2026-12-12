-- Joining the third round: a product that is low on the shop floor but still held in the store room.
-- The alert list now also gives `shelf`, the smallest quantity at a selling place, so the dashboard can show
-- "1 on the shelf, 61 with the store room" instead of a bare 61 marked low.

create or replace function hri.stock_alert_list(p_org uuid, p_limit integer default 8) returns jsonb
language plpgsql stable as $$
declare
  v_sell uuid[];
begin
  v_sell := array(select distinct r.warehouse_id from hri.registers r join hri.warehouses w on w.id = r.warehouse_id
                   where r.org_id = p_org and r.is_active and w.is_active);
  if cardinality(v_sell) = 0 then
    v_sell := array(select w.id from hri.warehouses w where w.org_id = p_org and w.is_active and w.kind = 'shop');
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('name', x.name, 'name_ar', x.name_ar, 'total', x.total, 'min_stock', x.min_stock, 'unit', x.unit, 'shelf', x.shelf)
                     order by x.is_out desc, x.total, x.name)
      from (
        select p.name, p.name_ar, t.total, p.min_stock, p.unit, (t.total <= 0) as is_out,
               case when sp.places > 0 then sp.least_qty end as shelf
          from hri.products p
          cross join lateral (select coalesce(sum(sl.qty), 0) as total from hri.stock_levels sl where sl.product_id = p.id) t
          cross join lateral (
            select count(*) as places, min(coalesce(sl.qty, 0)) as least_qty
              from unnest(v_sell) as sw(id)
              left join hri.stock_levels sl on sl.warehouse_id = sw.id and sl.product_id = p.id) sp
         where p.org_id = p_org and p.is_active and p.track_stock
           and (t.total <= 0 or t.total <= p.min_stock or (sp.places > 0 and sp.least_qty <= p.min_stock))
         order by (t.total <= 0) desc, t.total, p.name
         limit greatest(coalesce(p_limit, 8), 1)) x), '[]'::jsonb);
end $$;
