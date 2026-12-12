-- HRI · 04 · API: products, prices, customers and their credit book

-- ───────────────────────── Families ─────────────────────────
create or replace function public.upsert_family(p_org uuid, p_family jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m  hri.memberships := hri.require(p_org, 'catalog.manage', true);
  v_id uuid := (p_family->>'id')::uuid;
begin
  if length(trim(coalesce(p_family->>'name', ''))) = 0 then perform hri.fail('name_required'); end if;
  if v_id is null then
    insert into hri.families (org_id, name, name_ar, color, sort)
    values (p_org, trim(p_family->>'name'), nullif(trim(p_family->>'name_ar'), ''), nullif(p_family->>'color', ''),
            coalesce((p_family->>'sort')::integer, (select coalesce(max(sort), 0) + 10 from hri.families where org_id = p_org)))
    returning id into v_id;
  else
    update hri.families f set
      name = trim(p_family->>'name'),
      name_ar = nullif(trim(p_family->>'name_ar'), ''),
      color = coalesce(nullif(p_family->>'color', ''), f.color),
      sort = coalesce((p_family->>'sort')::integer, f.sort),
      is_active = coalesce((p_family->>'is_active')::boolean, f.is_active)
    where f.id = v_id and f.org_id = p_org;
    if not found then perform hri.fail('family_not_found'); end if;
  end if;
  return jsonb_build_object('id', v_id);
end $$;

-- ───────────────────────── Products ─────────────────────────
-- One call saves a product with its three prices, its barcodes and its packs.
-- Cost price is only accepted from someone allowed to see costs. Opening stock
-- is only accepted when the product is created, from someone allowed to manage stock.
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
  v_can_cost boolean := hri.role_allows(p_org, v_m.role, 'cost.view');
  v_code    text;
  v_pack    jsonb;
  v_pack_id uuid;
  v_keep    uuid[] := '{}';
  v_wh      uuid;
  v_qty     numeric;
begin
  if length(trim(coalesce(p_product->>'name', ''))) = 0 then perform hri.fail('name_required'); end if;
  if v_detail is null or v_detail < 0 then perform hri.fail('bad_price'); end if;
  if coalesce(v_demi, 0) < 0 or coalesce(v_gros, 0) < 0 or coalesce(v_cost, 0) < 0 then perform hri.fail('bad_price'); end if;
  -- A wholesale price above the retail price is almost always a typing mistake.
  if v_demi is not null and v_demi > v_detail then perform hri.fail('price_levels_order'); end if;
  if v_gros is not null and v_gros > coalesce(v_demi, v_detail) then perform hri.fail('price_levels_order'); end if;
  if v_family is not null and not exists (select 1 from hri.families where id = v_family and org_id = p_org) then
    perform hri.fail('family_not_found');
  end if;

  if v_new then
    insert into hri.products (org_id, family_id, name, name_ar, sku, unit, sold_by_weight, vat_rate,
                              price_detail, price_demi_gros, price_gros, cost_price, track_stock, min_stock, created_by)
    values (p_org, v_family, trim(p_product->>'name'), nullif(trim(p_product->>'name_ar'), ''), nullif(trim(p_product->>'sku'), ''),
            coalesce(p_product->>'unit', 'piece'), coalesce((p_product->>'sold_by_weight')::boolean, false),
            coalesce((p_product->>'vat_rate')::numeric, (select default_vat_rate from hri.organizations where id = p_org)),
            v_detail, v_demi, v_gros, case when v_can_cost then coalesce(v_cost, 0) else 0 end,
            coalesce((p_product->>'track_stock')::boolean, true), coalesce((p_product->>'min_stock')::numeric, 0), v_m.user_id)
    returning id into v_id;
  else
    update hri.products p set
      family_id = v_family,
      name = trim(p_product->>'name'),
      name_ar = nullif(trim(p_product->>'name_ar'), ''),
      sku = nullif(trim(p_product->>'sku'), ''),
      unit = coalesce(p_product->>'unit', p.unit),
      sold_by_weight = coalesce((p_product->>'sold_by_weight')::boolean, p.sold_by_weight),
      vat_rate = coalesce((p_product->>'vat_rate')::numeric, p.vat_rate),
      price_detail = v_detail,
      price_demi_gros = v_demi,
      price_gros = v_gros,
      cost_price = case when v_can_cost and v_cost is not null then v_cost else p.cost_price end,
      track_stock = coalesce((p_product->>'track_stock')::boolean, p.track_stock),
      min_stock = coalesce((p_product->>'min_stock')::numeric, p.min_stock),
      is_active = coalesce((p_product->>'is_active')::boolean, p.is_active),
      updated_at = now()
    where p.id = v_id and p.org_id = p_org;
    if not found then perform hri.fail('product_not_found'); end if;
  end if;

  -- Packs (carton, sack…). Packs left out of the list are retired, never deleted: old tickets point to them.
  if p_product ? 'packagings' then
    for v_pack in select * from jsonb_array_elements(p_product->'packagings') loop
      if length(trim(coalesce(v_pack->>'label', ''))) = 0 or coalesce((v_pack->>'units')::numeric, 0) <= 0 then
        perform hri.fail('bad_packaging');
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
      if nullif(trim(v_pack->>'barcode'), '') is not null then
        if exists (select 1 from hri.product_barcodes where org_id = p_org and barcode = trim(v_pack->>'barcode')) then
          perform hri.fail('barcode_taken', jsonb_build_object('barcode', trim(v_pack->>'barcode')));
        end if;
        insert into hri.product_barcodes (org_id, product_id, packaging_id, barcode) values (p_org, v_id, v_pack_id, trim(v_pack->>'barcode'));
      end if;
    end loop;
    update hri.product_packagings set is_active = false where product_id = v_id and not (id = any (v_keep));
    delete from hri.product_barcodes b using hri.product_packagings k
     where b.packaging_id = k.id and k.product_id = v_id and not k.is_active;
  end if;

  if p_product ? 'barcodes' then
    delete from hri.product_barcodes where org_id = p_org and product_id = v_id and packaging_id is null;
    for v_code in select distinct trim(x) from jsonb_array_elements_text(p_product->'barcodes') x where trim(x) <> '' loop
      if exists (select 1 from hri.product_barcodes where org_id = p_org and barcode = v_code) then
        perform hri.fail('barcode_taken', jsonb_build_object('barcode', v_code));
      end if;
      insert into hri.product_barcodes (org_id, product_id, barcode) values (p_org, v_id, v_code);
    end loop;
  end if;

  if v_new and p_product ? 'opening_stock' and hri.role_allows(p_org, v_m.role, 'stock.manage') then
    v_wh := (p_product->'opening_stock'->>'warehouse_id')::uuid;
    v_qty := (p_product->'opening_stock'->>'qty')::numeric;
    if v_qty is not null and v_qty > 0 then
      if not exists (select 1 from hri.warehouses where id = v_wh and org_id = p_org) then perform hri.fail('warehouse_not_found'); end if;
      perform hri.move_stock(p_org, v_wh, v_id, v_qty, 'opening', 'product', v_id, case when v_can_cost then coalesce(v_cost, 0) else 0 end, null);
    end if;
  end if;

  return jsonb_build_object('id', v_id);
exception
  when unique_violation then
    perform hri.fail('duplicate', jsonb_build_object('field', 'sku'));
    return null;
end $$;

-- What a till needs to sell: families, active products, the three prices already
-- worked out, packs, barcodes and the stock of that till's own stock room.
-- Cost prices never travel to the till.
create or replace function public.pos_catalog(p_org uuid, p_register uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m   hri.memberships := hri.require(p_org, 'catalog.view');
  v_reg hri.registers;
  v_see_stock boolean := hri.role_allows(p_org, v_m.role, 'stock.view');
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
      ) order by p.name)
        from hri.products p
        left join hri.stock_levels sl on sl.product_id = p.id and sl.warehouse_id = v_reg.warehouse_id
       where p.org_id = p_org and p.is_active), '[]'::jsonb)
  );
end $$;

-- The back-office product list. Cost and margin appear only for those allowed to see costs.
create or replace function public.list_products(p_org uuid, p_search text default null, p_include_inactive boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'catalog.view');
  v_cost boolean := hri.role_allows(p_org, v_m.role, 'cost.view');
  v_stock boolean := hri.role_allows(p_org, v_m.role, 'stock.view');
  v_q    text := nullif(trim(lower(coalesce(p_search, ''))), '');
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'name_ar', p.name_ar, 'family_id', p.family_id,
      'family_name', (select f.name from hri.families f where f.id = p.family_id),
      'sku', p.sku, 'unit', p.unit, 'sold_by_weight', p.sold_by_weight, 'vat_rate', p.vat_rate,
      'price_detail', p.price_detail, 'price_demi_gros', p.price_demi_gros, 'price_gros', p.price_gros,
      'cost_price', case when v_cost then p.cost_price end,
      'track_stock', p.track_stock, 'min_stock', p.min_stock, 'is_active', p.is_active,
      'stock_total', case when v_stock then (select coalesce(sum(sl.qty), 0) from hri.stock_levels sl where sl.product_id = p.id) end,
      'stock', case when v_stock then (select coalesce(jsonb_object_agg(sl.warehouse_id, sl.qty), '{}'::jsonb) from hri.stock_levels sl where sl.product_id = p.id) end,
      'barcodes', (select coalesce(jsonb_agg(b.barcode), '[]'::jsonb) from hri.product_barcodes b where b.product_id = p.id and b.packaging_id is null),
      'packagings', (
        select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'label', k.label, 'label_ar', k.label_ar, 'units', k.units,
                 'price_detail', k.price_detail, 'price_demi_gros', k.price_demi_gros, 'price_gros', k.price_gros,
                 'barcode', (select b.barcode from hri.product_barcodes b where b.packaging_id = k.id limit 1)) order by k.units), '[]'::jsonb)
          from hri.product_packagings k where k.product_id = p.id and k.is_active)
    ) order by p.name)
      from hri.products p
     where p.org_id = p_org
       and (p_include_inactive or p.is_active)
       and (v_q is null or lower(p.name) like '%' || v_q || '%' or coalesce(p.name_ar, '') like '%' || v_q || '%'
            or lower(coalesce(p.sku, '')) like '%' || v_q || '%'
            or exists (select 1 from hri.product_barcodes b where b.product_id = p.id and b.barcode = trim(p_search)))
  ), '[]'::jsonb);
end $$;

create or replace function public.list_families(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'catalog.view');
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'name_ar', f.name_ar, 'color', f.color, 'sort', f.sort, 'is_active', f.is_active,
             'products', (select count(*) from hri.products p where p.family_id = f.id and p.is_active)) order by f.sort, f.name)
      from hri.families f where f.org_id = p_org), '[]'::jsonb);
end $$;

-- ───────────────────────── Customers ─────────────────────────
-- A cashier may add a customer, but only a manager decides the credit limit,
-- the price level and any debt carried over from the paper book.
create or replace function public.upsert_customer(p_org uuid, p_customer jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id      uuid := (p_customer->>'id')::uuid;
  v_m       hri.memberships;
  v_manage  boolean;
  v_level   text := coalesce(p_customer->>'price_level', 'detail');
  v_limit   numeric := coalesce((p_customer->>'credit_limit')::numeric, 0);
  v_opening numeric := coalesce((p_customer->>'opening_balance')::numeric, 0);
begin
  v_m := hri.require(p_org, case when v_id is null then 'customers.create' else 'customers.manage' end, true);
  v_manage := hri.role_allows(p_org, v_m.role, 'customers.manage');
  if length(trim(coalesce(p_customer->>'name', ''))) = 0 then perform hri.fail('name_required'); end if;
  if v_level not in ('detail', 'demi_gros', 'gros') then perform hri.fail('bad_value', jsonb_build_object('field', 'price_level')); end if;
  if v_limit < 0 or v_opening < 0 then perform hri.fail('bad_value', jsonb_build_object('field', 'credit_limit')); end if;

  if v_id is null then
    insert into hri.customers (org_id, name, phone, city, address, ice, price_level, credit_limit, note, created_by)
    values (p_org, trim(p_customer->>'name'), nullif(trim(p_customer->>'phone'), ''), nullif(trim(p_customer->>'city'), ''),
            nullif(trim(p_customer->>'address'), ''), nullif(trim(p_customer->>'ice'), ''),
            case when v_manage then v_level else 'detail' end,
            case when v_manage then v_limit else 0 end,
            nullif(trim(p_customer->>'note'), ''), v_m.user_id)
    returning id into v_id;
    if v_manage and v_opening > 0 then
      update hri.customers set opening_due = v_opening where id = v_id;
      perform hri.post_customer(p_org, v_id, 'opening', v_opening, 'customer', v_id, null);
    end if;
  else
    update hri.customers c set
      name = trim(p_customer->>'name'),
      phone = nullif(trim(p_customer->>'phone'), ''),
      city = nullif(trim(p_customer->>'city'), ''),
      address = nullif(trim(p_customer->>'address'), ''),
      ice = nullif(trim(p_customer->>'ice'), ''),
      price_level = v_level,
      credit_limit = v_limit,
      note = nullif(trim(p_customer->>'note'), ''),
      is_active = coalesce((p_customer->>'is_active')::boolean, c.is_active)
    where c.id = v_id and c.org_id = p_org;
    if not found then perform hri.fail('customer_not_found'); end if;
    perform hri.audit(p_org, 'customer.changed', 'customer', v_id, jsonb_build_object('credit_limit', v_limit, 'price_level', v_level));
  end if;
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.list_customers(p_org uuid, p_search text default null, p_only_debtors boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'customers.view');
  v_q text := nullif(trim(lower(coalesce(p_search, ''))), '');
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'phone', c.phone, 'city', c.city, 'address', c.address, 'ice', c.ice, 'note', c.note,
      'price_level', c.price_level, 'credit_limit', c.credit_limit, 'balance', c.balance,
      'available_credit', greatest(c.credit_limit - c.balance, 0),
      'over_limit', c.balance > c.credit_limit,
      'is_active', c.is_active,
      -- The debt carried over from the paper book counts too, for as long as part of it is unpaid.
      'oldest_due_at', least(
        (select min(s.created_at) from hri.sales s where s.customer_id = c.id and s.status = 'completed' and s.due_remaining > 0),
        case when c.opening_due > 0 then (select min(l.created_at) from hri.customer_ledger l where l.customer_id = c.id and l.kind = 'opening') end),
      'last_payment_at', (select max(cp.created_at) from hri.customer_payments cp where cp.customer_id = c.id)
    ) order by c.balance desc, c.name)
      from hri.customers c
     where c.org_id = p_org and c.is_active
       and (not p_only_debtors or c.balance > 0)
       and (v_q is null or lower(c.name) like '%' || v_q || '%' or coalesce(c.phone, '') like '%' || v_q || '%')
  ), '[]'::jsonb);
end $$;

-- One customer's page: what they owe, ticket by ticket, and the latest lines of their book.
create or replace function public.customer_statement(p_org uuid, p_customer uuid, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'customers.view');
  v_c hri.customers;
begin
  select * into v_c from hri.customers where id = p_customer and org_id = p_org;
  if not found then perform hri.fail('customer_not_found'); end if;
  return jsonb_build_object(
    'customer', jsonb_build_object('id', v_c.id, 'name', v_c.name, 'phone', v_c.phone, 'city', v_c.city, 'address', v_c.address, 'ice', v_c.ice,
      'note', v_c.note, 'price_level', v_c.price_level, 'credit_limit', v_c.credit_limit, 'balance', v_c.balance,
      'opening_due', v_c.opening_due, 'available_credit', greatest(v_c.credit_limit - v_c.balance, 0)),
    'open_sales', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'ticket_code', s.ticket_code, 'created_at', s.created_at, 'total', s.total,
               'credit_amount', s.credit_amount, 'due_remaining', s.due_remaining) order by s.created_at, s.ticket_no)
        from hri.sales s where s.customer_id = p_customer and s.status = 'completed' and s.due_remaining > 0), '[]'::jsonb),
    'ledger', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.id desc) from (
        select l.id, l.kind, l.amount, l.balance_after, l.note, l.ref_type, l.ref_id, l.created_at,
               (select full_name from hri.profiles where user_id = l.created_by) as by_name
          from hri.customer_ledger l where l.customer_id = p_customer order by l.id desc limit least(greatest(p_limit, 1), 500)) x), '[]'::jsonb)
  );
end $$;

-- A payment on a debt (versement). It pays the oldest unpaid ticket first.
create or replace function public.record_customer_payment(p_org uuid, p_payment jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m       hri.memberships := hri.require(p_org, 'payments.collect', true);
  v_client  uuid := (p_payment->>'client_uuid')::uuid;
  v_cust    hri.customers;
  v_amount  numeric := round((p_payment->>'amount')::numeric, 2);
  v_method  text := coalesce(p_payment->>'method', 'cash');
  v_reg     hri.registers;
  v_sess    hri.cash_sessions;
  v_sess_id uuid;
  v_store   uuid;
  v_cheque  uuid;
  v_id      uuid := gen_random_uuid();
  v_left    numeric;
  v_bal     numeric;
begin
  if v_client is null then perform hri.fail('client_uuid_required'); end if;
  if exists (select 1 from hri.customer_payments where org_id = p_org and client_uuid = v_client) then
    return (select jsonb_build_object('payment_id', cp.id, 'duplicate', true,
              'balance', (select balance from hri.customers where id = cp.customer_id))
              from hri.customer_payments cp where cp.org_id = p_org and cp.client_uuid = v_client);
  end if;
  if v_amount is null or v_amount <= 0 then perform hri.fail('bad_amount'); end if;
  if v_method not in ('cash', 'card', 'cheque', 'transfer') then perform hri.fail('bad_payment'); end if;

  select * into v_cust from hri.customers where id = (p_payment->>'customer_id')::uuid and org_id = p_org for update;
  if not found then perform hri.fail('customer_not_found'); end if;
  if v_amount > v_cust.balance then
    perform hri.fail('payment_exceeds_balance', jsonb_build_object('balance', v_cust.balance));
  end if;

  if p_payment->>'register_id' is not null then
    select * into v_reg from hri.registers where id = (p_payment->>'register_id')::uuid and org_id = p_org and is_active;
    if not found then perform hri.fail('register_not_found'); end if;
    perform hri.check_store(v_m, v_reg.store_id);
    v_store := v_reg.store_id;
    select * into v_sess from hri.cash_sessions where register_id = v_reg.id and status = 'open';
    v_sess_id := v_sess.id;
  end if;
  -- Cash goes into a drawer, so it needs an open till.
  if v_method = 'cash' and v_sess_id is null then perform hri.fail('no_open_session'); end if;

  if v_method = 'cheque' then
    if nullif(trim(p_payment->'cheque'->>'number'), '') is null or (p_payment->'cheque'->>'due_date') is null then
      perform hri.fail('cheque_details_required');
    end if;
    insert into hri.cheques (org_id, customer_id, bank, number, amount, due_date, source_type, source_id, created_by)
    values (p_org, v_cust.id, nullif(trim(p_payment->'cheque'->>'bank'), ''), trim(p_payment->'cheque'->>'number'), v_amount,
            (p_payment->'cheque'->>'due_date')::date, 'customer_payment', v_id, v_m.user_id)
    returning id into v_cheque;
  end if;

  insert into hri.customer_payments (id, org_id, customer_id, store_id, cash_session_id, method, amount, cheque_id, received_by, note, client_uuid)
  values (v_id, p_org, v_cust.id, v_store, v_sess_id, v_method, v_amount, v_cheque, v_m.user_id, nullif(trim(p_payment->>'note'), ''), v_client);

  v_left := hri.allocate_oldest_first(p_org, v_cust.id, v_amount, v_id, 'payment');
  if v_left > 0 then perform hri.fail('payment_exceeds_balance', jsonb_build_object('balance', v_cust.balance)); end if;
  v_bal := hri.post_customer(p_org, v_cust.id, 'payment', -v_amount, 'customer_payment', v_id, nullif(trim(p_payment->>'note'), ''));
  if v_method = 'cash' then
    perform hri.post_cash(p_org, v_sess_id, 'debt_payment', v_amount, 'customer_payment', v_id, v_cust.name);
  end if;

  return jsonb_build_object(
    'payment_id', v_id,
    'customer_id', v_cust.id,
    'customer_name', v_cust.name,
    'amount', v_amount,
    'method', v_method,
    'balance_before', v_cust.balance,
    'balance', v_bal,
    'created_at', now(),
    'received_by_name', (select full_name from hri.profiles where user_id = v_m.user_id),
    'allocations', coalesce((
      select jsonb_agg(jsonb_build_object('ticket_code', s.ticket_code, 'amount', a.amount) order by a.id)
        from hri.payment_allocations a left join hri.sales s on s.id = a.sale_id where a.payment_id = v_id), '[]'::jsonb));
end $$;

-- A manager's correction of a debt, with a reason, kept in the log.
-- A reduction is placed on the oldest unpaid tickets like a payment would be.
create or replace function public.adjust_customer_balance(p_org uuid, p_customer uuid, p_amount numeric, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'customers.manage', true);
  v_cust hri.customers;
  v_left numeric;
  v_bal  numeric;
begin
  if p_amount is null or p_amount = 0 then perform hri.fail('bad_amount'); end if;
  if length(trim(coalesce(p_note, ''))) < 3 then perform hri.fail('reason_required'); end if;
  select * into v_cust from hri.customers where id = p_customer and org_id = p_org for update;
  if not found then perform hri.fail('customer_not_found'); end if;
  if p_amount < 0 then
    if -p_amount > v_cust.balance then perform hri.fail('payment_exceeds_balance', jsonb_build_object('balance', v_cust.balance)); end if;
    v_left := hri.allocate_oldest_first(p_org, p_customer, -p_amount, null, 'adjustment');
  else
    -- An added debt with no ticket behind it joins the carried-over debt.
    update hri.customers set opening_due = opening_due + p_amount where id = p_customer;
  end if;
  v_bal := hri.post_customer(p_org, p_customer, 'adjustment', round(p_amount, 2), 'customer', p_customer, trim(p_note));
  perform hri.audit(p_org, 'customer.balance_adjusted', 'customer', p_customer, jsonb_build_object('amount', p_amount, 'note', trim(p_note)));
  return jsonb_build_object('balance', v_bal);
end $$;
