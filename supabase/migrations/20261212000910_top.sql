-- The till's "Fréquents" list: the products this shop sells most often, so a caissier finds them in one tap
-- instead of searching among thousands. Counted in tickets of the till's store over the last p_days days
-- (30 by default), most often first. Ids only: the till already holds the products themselves.
create or replace function public.pos_top(p_org uuid, p_register uuid, p_days integer default 30, p_limit integer default 24) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m   hri.memberships := hri.require(p_org, 'catalog.view');
  v_reg hri.registers;
  v_days  integer := least(greatest(coalesce(p_days, 30), 1), 365);
  v_limit integer := least(greatest(coalesce(p_limit, 24), 1), 60);
begin
  select * into v_reg from hri.registers where id = p_register and org_id = p_org and is_active;
  if not found then perform hri.fail('register_not_found'); end if;
  perform hri.check_store(v_m, v_reg.store_id);
  return coalesce((
    select jsonb_agg(x.product_id order by x.n desc, x.q desc, x.product_id)
      from (
        select l.product_id, count(distinct l.sale_id) as n, sum(l.unit_qty) as q
          from hri.sale_lines l
          join hri.sales s on s.id = l.sale_id
          join hri.products p on p.id = l.product_id
         where l.org_id = p_org and s.org_id = p_org and s.status = 'completed' and s.store_id = v_reg.store_id
           and s.created_at >= now() - make_interval(days => v_days)
           and p.org_id = p_org and p.is_active
         group by l.product_id
         order by n desc, q desc, l.product_id
         limit v_limit
      ) x), '[]'::jsonb);
end $$;

revoke execute on function public.pos_top(uuid, uuid, integer, integer) from public, anon;
grant execute on function public.pos_top(uuid, uuid, integer, integer) to authenticated;
