-- The three prices at the counter (r4/levels): التقسيط for the people of the neighbourhood, a lower price for
-- those who buy a lot, الجملة for the shops that resell.
--   · A price by quantity, set by the owner on the product: "demi-gros from 6, gros from 12". The till applies
--     it by itself, on the ticket's whole quantity of that product (units and cartons together). It needs no
--     right, because the owner wrote the rule, and it only ever lowers a price.
--   · The ticket's level chosen at the till in one tap, for a buyer with no customer card. New right
--     sales.price_level (owner, gérant, caissier by default; the owner can take it from a role). It also
--     replaces customers.manage for a level on one line. Without it: a price change to approve, as before.
-- Same arguments as before for every function redefined here: every caller keeps working.

alter table hri.products add column if not exists demi_gros_from numeric(12,3);   -- units from which the demi-gros price applies by itself
alter table hri.products add column if not exists gros_from numeric(12,3);        -- units from which the gros price applies by itself
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'products_price_steps_ck') then
    alter table hri.products add constraint products_price_steps_ck
      check ((demi_gros_from is null or demi_gros_from > 0) and (gros_from is null or gros_from > 0)
             and (demi_gros_from is null or gros_from is null or gros_from >= demi_gros_from));
  end if;
end $$;

insert into hri.permissions (key, grp, sort, gerant, caissier, locked, module) values
  ('sales.price_level',       'till',    45, true,  true,  false, 'till')   -- choose détail, demi-gros or gros for a ticket or a line
on conflict (key) do nothing;

-- The level a quantity earns by itself. Nothing set on the product: détail, which changes nothing.
create or replace function hri.auto_level(p hri.products, p_qty numeric) returns text
language sql immutable as $$
  select case
    when p.gros_from is not null and p_qty >= p.gros_from then 'gros'
    when p.demi_gros_from is not null and p_qty >= p.demi_gros_from then 'demi_gros'
    else 'detail'
  end
$$;
revoke all on function hri.auto_level(hri.products, numeric) from public, anon, authenticated;

-- ───────────────────────── A sale ─────────────────────────
-- p_sale = { client_uuid, register_id, customer_id?, price_level?, discount?, note?, approval_id?,
--            lines: [ { product_id, packaging_id?, qty, unit_price?, discount?, price_level? }
--                   | { misc: { name, price, vat_rate?, code? }, qty, discount? } ],
--            payments: [{ method, amount, reference?, cheque? }] }
create or replace function public.create_sale(p_org uuid, p_sale jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m         hri.memberships := hri.require(p_org, 'sales.create', true);
  v_org       hri.organizations;
  v_client    uuid := (p_sale->>'client_uuid')::uuid;
  v_existing  uuid;
  v_reg       hri.registers;
  v_sess      hri.cash_sessions;
  v_cust      hri.customers;
  v_level     text := 'detail';
  v_line_lvl  text;
  v_sale_id   uuid := gen_random_uuid();
  v_no        integer;
  v_code      text;
  v_line      jsonb;
  v_misc      jsonb;
  v_label     text;
  v_vat_rate  numeric;
  v_p         hri.products;
  v_pk        hri.product_packagings;
  v_i         integer := 0;
  v_qty       numeric;
  v_unit_qty  numeric;
  v_list      numeric;
  v_price     numeric;
  v_gross     numeric;
  v_disc      numeric;
  v_new_qty   numeric;
  v_subtotal  numeric := 0;
  v_line_disc numeric := 0;
  v_lines_sum numeric := 0;
  v_global    numeric := round(coalesce((p_sale->>'discount')::numeric, 0), 2);
  v_total     numeric;
  v_vat       numeric;
  v_diff      numeric;
  v_pay       jsonb;
  v_method    text;
  v_amount    numeric;
  v_paid      numeric := 0;
  v_cash      numeric := 0;
  v_change    numeric := 0;
  v_credit    numeric := 0;
  v_needs     text[] := '{}';
  v_context   jsonb := '{}'::jsonb;
  v_approver  uuid;
  v_cheque    uuid;
  v_cash_left numeric;
  v_set_level boolean;
  v_pick      text := nullif(p_sale->>'price_level', '');
  v_auto      text;
  v_auto_p    numeric;
  v_qtys      jsonb;
begin
  if v_client is null then perform hri.fail('client_uuid_required'); end if;

  -- The same sale sent twice (a retry after a lost connection) is answered with the first ticket.
  select id into v_existing from hri.sales where org_id = p_org and client_uuid = v_client;
  if found then
    return hri.sale_json(v_existing) || jsonb_build_object('duplicate', true);
  end if;

  select * into v_org from hri.organizations where id = p_org;
  v_set_level := hri.role_allows(p_org, v_m.role, 'sales.price_level');

  -- Locking the till's row puts its sales in a queue: ticket numbers come out in order, without gaps.
  select * into v_reg from hri.registers where id = (p_sale->>'register_id')::uuid and org_id = p_org and is_active for update;
  if not found then perform hri.fail('register_not_found'); end if;
  perform hri.check_store(v_m, v_reg.store_id);
  v_sess := hri.open_session_of(p_org, v_reg.id);

  if p_sale->>'customer_id' is not null then
    select * into v_cust from hri.customers where id = (p_sale->>'customer_id')::uuid and org_id = p_org and is_active for update;
    if not found then perform hri.fail('customer_not_found'); end if;
    v_level := v_cust.price_level;
  end if;

  -- The till may choose the whole ticket's level: a shopkeeper with no card who buys at the gros price.
  -- A level other than the customer's is the right sales.price_level; without it, a price change to approve.
  if v_pick is not null then
    if v_pick not in ('detail', 'demi_gros', 'gros') then perform hri.fail('bad_value', jsonb_build_object('field', 'price_level')); end if;
    if v_pick <> v_level then
      if not v_set_level and not ('sales.price_override' = any (v_needs)) then v_needs := array_append(v_needs, 'sales.price_override'); end if;
      v_level := v_pick;
    end if;
  end if;

  -- How much of each product the whole ticket takes, in the product's own unit: the price by quantity looks
  -- at the ticket, so 6 and 6 on two lines count as 12, and a carton of 12 counts as 12.
  select coalesce(jsonb_object_agg(t.pid, t.q), '{}'::jsonb) into v_qtys from (
    select l->>'product_id' as pid,
           sum((l->>'qty')::numeric * coalesce((select k.units from hri.product_packagings k where k.id = (l->>'packaging_id')::uuid), 1)) as q
      from jsonb_array_elements(coalesce(p_sale->'lines', '[]'::jsonb)) l
     where l->>'product_id' is not null and jsonb_typeof(l->'misc') is distinct from 'object'
     group by 1) t;

  v_no := v_reg.next_ticket_no;
  v_code := v_reg.code || '-' || lpad(v_no::text, 6, '0');
  update hri.registers set next_ticket_no = next_ticket_no + 1 where id = v_reg.id;

  insert into hri.sales (id, org_id, store_id, register_id, cash_session_id, ticket_no, ticket_code, customer_id, price_level,
                         cashier_id, client_uuid, note)
  values (v_sale_id, p_org, v_reg.store_id, v_reg.id, v_sess.id, v_no, v_code, v_cust.id, v_level,
          v_m.user_id, v_client, nullif(left(trim(p_sale->>'note'), 200), ''));

  -- ── Lines ──
  for v_line in select * from jsonb_array_elements(coalesce(p_sale->'lines', '[]'::jsonb)) loop
    v_i := v_i + 1;
    v_qty := (v_line->>'qty')::numeric;
    if v_qty is null or v_qty <= 0 then perform hri.fail('bad_quantity', jsonb_build_object('line', v_i)); end if;
    v_disc := round(coalesce((v_line->>'discount')::numeric, 0), 2);
    v_misc := v_line->'misc';

    if jsonb_typeof(v_misc) = 'object' then
      -- An article "divers": no product, no stock. Its price is the one typed; the shop tidies it up later.
      v_label := left(trim(coalesce(v_misc->>'name', '')), 60);
      v_price := round((v_misc->>'price')::numeric, 2);
      v_vat_rate := coalesce((v_misc->>'vat_rate')::numeric, v_org.default_vat_rate);
      if v_label = '' then perform hri.fail('name_required', jsonb_build_object('line', v_i)); end if;
      if v_price is null or v_price <= 0 then perform hri.fail('bad_price', jsonb_build_object('line', v_i)); end if;
      if v_vat_rate < 0 or v_vat_rate > 100 then perform hri.fail('bad_value', jsonb_build_object('field', 'vat_rate')); end if;
      if round(v_qty, 3) <> v_qty then perform hri.fail('bad_quantity', jsonb_build_object('line', v_i)); end if;
      if not ('sales.misc_line' = any (v_needs)) then v_needs := array_append(v_needs, 'sales.misc_line'); end if;
      v_gross := round(v_qty * v_price, 2);
      if v_disc < 0 or v_disc > v_gross then perform hri.fail('bad_discount', jsonb_build_object('line', v_i)); end if;
      v_subtotal := v_subtotal + v_gross;
      v_line_disc := v_line_disc + v_disc;
      insert into hri.sale_lines (org_id, sale_id, line_no, product_id, packaging_id, label, qty, unit_qty, list_price, unit_price,
                                  discount, vat_rate, line_total, net_total, unit_cost, misc_code)
      values (p_org, v_sale_id, v_i, null, null, v_label, v_qty, v_qty, v_price, v_price, v_disc, v_vat_rate,
              v_gross - v_disc, v_gross - v_disc, 0,
              nullif(left(regexp_replace(coalesce(v_misc->>'code', ''), '[^0-9A-Za-z._-]', '', 'g'), 64), ''));
      continue;
    end if;

    select * into v_p from hri.products where id = (v_line->>'product_id')::uuid and org_id = p_org and is_active;
    if not found then perform hri.fail('product_not_found', jsonb_build_object('line', v_i)); end if;

    v_pk := null;
    if v_line->>'packaging_id' is not null then
      select * into v_pk from hri.product_packagings
       where id = (v_line->>'packaging_id')::uuid and product_id = v_p.id and is_active;
      if not found then perform hri.fail('packaging_not_found', jsonb_build_object('line', v_i)); end if;
    end if;

    -- Only loose goods sold by weight take a decimal quantity.
    if (v_pk.id is not null or not v_p.sold_by_weight) and v_qty <> trunc(v_qty) then
      perform hri.fail('bad_quantity', jsonb_build_object('line', v_i, 'product', v_p.name));
    end if;
    v_unit_qty := round(v_qty * coalesce(v_pk.units, 1), 3);

    -- The line's own level, when the till chose one; else the customer's.
    v_line_lvl := coalesce(nullif(v_line->>'price_level', ''), v_level);
    if v_line_lvl not in ('detail', 'demi_gros', 'gros') then perform hri.fail('bad_value', jsonb_build_object('field', 'price_level')); end if;
    if v_line_lvl <> v_level and not v_set_level and not ('sales.price_override' = any (v_needs)) then
      v_needs := array_append(v_needs, 'sales.price_override');
    end if;

    -- The server works out the price from the level; a price typed by hand is a price change.
    v_list := hri.price_for(v_p, v_pk, v_line_lvl);
    -- A quantity that reaches the product's own step takes the lower price by itself: the owner wrote that
    -- rule on the product, so nobody has to ask. It only ever lowers the price.
    v_auto := hri.auto_level(v_p, coalesce((v_qtys->>(v_p.id::text))::numeric, v_unit_qty));
    if v_auto <> v_line_lvl then
      v_auto_p := hri.price_for(v_p, v_pk, v_auto);
      if v_auto_p < v_list then v_line_lvl := v_auto; v_list := v_auto_p; end if;
    end if;
    v_price := coalesce(round((v_line->>'unit_price')::numeric, 2), v_list);
    if v_price < 0 then perform hri.fail('bad_price', jsonb_build_object('line', v_i)); end if;
    if v_price <> v_list then
      v_needs := array_append(v_needs, 'sales.price_override');
    end if;

    v_gross := round(v_qty * v_price, 2);
    if v_disc < 0 or v_disc > v_gross then perform hri.fail('bad_discount', jsonb_build_object('line', v_i)); end if;
    v_subtotal := v_subtotal + v_gross;
    v_line_disc := v_line_disc + v_disc;

    insert into hri.sale_lines (org_id, sale_id, line_no, product_id, packaging_id, label, qty, unit_qty, list_price, unit_price,
                                discount, vat_rate, line_total, net_total, unit_cost, price_level)
    values (p_org, v_sale_id, v_i, v_p.id, v_pk.id,
            v_p.name || case when v_pk.id is not null then ' · ' || v_pk.label else '' end,
            v_qty, v_unit_qty, v_list, v_price, v_disc, v_p.vat_rate, v_gross - v_disc, v_gross - v_disc, v_p.cost_price,
            case when v_line_lvl <> v_level then v_line_lvl end);

    if v_p.track_stock then
      v_new_qty := hri.move_stock(p_org, v_reg.warehouse_id, v_p.id, -v_unit_qty, 'sale', 'sale', v_sale_id, v_p.cost_price, v_code);
      if v_new_qty < 0 and not v_org.allow_negative_stock then
        perform hri.fail('insufficient_stock', jsonb_build_object('product', v_p.name, 'available', v_new_qty + v_unit_qty));
      end if;
    end if;
  end loop;
  if v_i = 0 then perform hri.fail('empty_sale'); end if;

  -- ── Totals ──
  v_lines_sum := v_subtotal - v_line_disc;
  if v_global < 0 or v_global > v_lines_sum then perform hri.fail('bad_discount'); end if;
  v_total := v_lines_sum - v_global;

  -- Spread the ticket discount over the lines (needed for VAT and for later returns); the cents left by rounding go to the biggest line.
  if v_global > 0 and v_lines_sum > 0 then
    update hri.sale_lines set net_total = round(line_total * v_total / v_lines_sum, 2) where sale_id = v_sale_id;
    select v_total - sum(net_total) into v_diff from hri.sale_lines where sale_id = v_sale_id;
    if v_diff <> 0 then
      update hri.sale_lines set net_total = net_total + v_diff
       where id = (select id from hri.sale_lines where sale_id = v_sale_id order by line_total desc, line_no limit 1);
    end if;
  end if;
  -- Prices include VAT, so the VAT is the part already inside each line.
  select coalesce(sum(round(net_total * vat_rate / (100 + vat_rate), 2)), 0) into v_vat from hri.sale_lines where sale_id = v_sale_id;

  -- A discount above the cashier ceiling needs someone allowed to give it.
  if v_subtotal > 0 and (v_line_disc + v_global) * 100 / v_subtotal > v_org.cashier_max_discount_pct then
    v_needs := array_append(v_needs, 'sales.discount');
    v_context := v_context || jsonb_build_object('discount_pct', round((v_line_disc + v_global) * 100 / v_subtotal, 2),
                                                 'max_discount_pct', v_org.cashier_max_discount_pct);
  end if;

  -- ── Payments ──
  for v_pay in select * from jsonb_array_elements(coalesce(p_sale->'payments', '[]'::jsonb)) loop
    v_method := v_pay->>'method';
    v_amount := round((v_pay->>'amount')::numeric, 2);
    if v_method is null or v_method not in ('cash', 'card', 'cheque', 'transfer') or v_amount is null or v_amount <= 0 then
      perform hri.fail('bad_payment');
    end if;
    v_paid := v_paid + v_amount;
    if v_method = 'cash' then v_cash := v_cash + v_amount; end if;
  end loop;
  -- Money handed over above the total is change, and change only comes out of cash.
  if v_paid > v_total then
    v_change := v_paid - v_total;
    if v_change > v_cash then perform hri.fail('overpaid_non_cash'); end if;
    v_cash := v_cash - v_change;
    v_paid := v_total;
  end if;
  v_credit := v_total - v_paid;

  v_cash_left := v_cash;
  for v_pay in select * from jsonb_array_elements(coalesce(p_sale->'payments', '[]'::jsonb)) loop
    v_method := v_pay->>'method';
    v_amount := round((v_pay->>'amount')::numeric, 2);
    v_cheque := null;
    if v_method = 'cash' then
      -- Record what stays in the drawer, not what was handed over.
      v_amount := least(v_amount, v_cash_left);
      v_cash_left := v_cash_left - v_amount;
      continue when v_amount <= 0;
    elsif v_method = 'cheque' then
      if nullif(trim(v_pay->'cheque'->>'number'), '') is null or (v_pay->'cheque'->>'due_date') is null then
        perform hri.fail('cheque_details_required');
      end if;
      insert into hri.cheques (org_id, customer_id, bank, number, amount, due_date, source_type, source_id, created_by)
      values (p_org, v_cust.id, nullif(trim(v_pay->'cheque'->>'bank'), ''), trim(v_pay->'cheque'->>'number'), v_amount,
              (v_pay->'cheque'->>'due_date')::date, 'sale', v_sale_id, v_m.user_id)
      returning id into v_cheque;
    end if;
    insert into hri.sale_payments (org_id, sale_id, method, amount, cheque_id, reference)
    values (p_org, v_sale_id, v_method, v_amount, v_cheque,
            case when v_method in ('card', 'transfer') then nullif(left(trim(coalesce(v_pay->>'reference', '')), 40), '') end);
  end loop;

  -- ── Credit ──
  if v_credit > 0 then
    if v_cust.id is null then perform hri.fail('customer_required_for_credit'); end if;
    v_needs := array_append(v_needs, 'sales.credit');
    if v_cust.balance + v_credit > v_cust.credit_limit then
      v_needs := array_append(v_needs, 'sales.credit_over_limit');
      v_context := v_context || jsonb_build_object('customer', v_cust.name, 'credit_limit', v_cust.credit_limit,
                                                   'balance', v_cust.balance, 'credit', v_credit);
    end if;
  end if;

  -- Anything the cashier's own role does not allow needs a manager's approval.
  v_approver := hri.authorize(p_org, v_m, v_needs, (p_sale->>'approval_id')::uuid, 'sale ' || v_code, v_context);

  update hri.sales set
    subtotal = v_subtotal, discount_total = v_line_disc + v_global, vat_total = v_vat, total = v_total,
    paid_total = v_paid, change_given = v_change, credit_amount = v_credit, due_remaining = v_credit, approved_by = v_approver
  where id = v_sale_id;

  if v_credit > 0 then
    perform hri.post_customer(p_org, v_cust.id, 'sale', v_credit, 'sale', v_sale_id, v_code);
  end if;
  perform hri.post_cash(p_org, v_sess.id, 'sale', v_cash, 'sale', v_sale_id, v_code);

  if cardinality(v_needs) > 0 and (v_approver is not null or v_line_disc + v_global > 0 or 'sales.price_override' = any (v_needs)) then
    perform hri.audit(p_org, 'sale.exception', 'sale', v_sale_id,
      jsonb_build_object('ticket', v_code, 'needs', to_jsonb(v_needs), 'approved_by', v_approver) || v_context);
  end if;

  return hri.sale_json(v_sale_id);
end $$;

revoke execute on function public.create_sale(uuid, jsonb) from public, anon;
grant execute on function public.create_sale(uuid, jsonb) to authenticated;

-- ───────────────────────── The till's catalogue ─────────────────────────
-- One product as the till reads it, now with its steps: { demi_gros: from, gros: from } (null = no step).
create or replace function hri.pos_product_json(p hri.products, p_warehouse uuid, p_see_stock boolean, p_see_cost boolean) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'id', p.id, 'name', p.name, 'name_ar', p.name_ar, 'family_id', p.family_id, 'sku', p.sku,
    'unit', p.unit, 'sold_by_weight', p.sold_by_weight, 'vat_rate', p.vat_rate, 'track_stock', p.track_stock,
    'min_stock', p.min_stock,
    'stock', case when p_see_stock and p.track_stock
                  then coalesce((select sl.qty from hri.stock_levels sl where sl.product_id = p.id and sl.warehouse_id = p_warehouse), 0) end,
    'prices', jsonb_build_object(
      'detail', hri.level_price('detail', p.price_detail, p.price_demi_gros, p.price_gros),
      'demi_gros', hri.level_price('demi_gros', p.price_detail, p.price_demi_gros, p.price_gros),
      'gros', hri.level_price('gros', p.price_detail, p.price_demi_gros, p.price_gros)),
    'steps', jsonb_build_object('demi_gros', p.demi_gros_from, 'gros', p.gros_from),
    'barcodes', (select coalesce(jsonb_agg(b.barcode), '[]'::jsonb) from hri.product_barcodes b where b.product_id = p.id and b.packaging_id is null),
    'packagings', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', k.id, 'label', k.label, 'label_ar', k.label_ar, 'units', k.units,
        'prices', jsonb_build_object('detail', hri.price_for(p, k, 'detail'), 'demi_gros', hri.price_for(p, k, 'demi_gros'), 'gros', hri.price_for(p, k, 'gros')),
        'barcodes', (select coalesce(jsonb_agg(b.barcode), '[]'::jsonb) from hri.product_barcodes b where b.packaging_id = k.id)
      ) order by k.units), '[]'::jsonb)
        from hri.product_packagings k where k.product_id = p.id and k.is_active)
  ) || case when p_see_cost then jsonb_build_object('cost', p.cost_price) else '{}'::jsonb end
$$;

-- ───────────────────────── The product sheet ─────────────────────────
-- p_product also takes demi_gros_from? and gros_from? (units; null or left out = no step).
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
  v_dfrom   numeric := (p_product->>'demi_gros_from')::numeric;
  v_gfrom   numeric := (p_product->>'gros_from')::numeric;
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
  -- The price by quantity: from how many units the demi-gros price, then the gros price, apply by themselves.
  -- A step with no price of its own means nothing and is not kept.
  if v_demi is null then v_dfrom := null; end if;
  if v_gros is null then v_gfrom := null; end if;
  if coalesce(v_dfrom, 1) <= 0 or coalesce(v_gfrom, 1) <= 0 then perform hri.fail('bad_quantity'); end if;
  if v_dfrom is not null and v_gfrom is not null and v_gfrom < v_dfrom then perform hri.fail('price_steps_order'); end if;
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
                              price_detail, price_demi_gros, price_gros, demi_gros_from, gros_from, cost_price, track_stock, min_stock, is_active, created_by)
    values (p_org, v_family, trim(p_product->>'name'), nullif(trim(p_product->>'name_ar'), ''), nullif(trim(p_product->>'sku'), ''),
            coalesce(p_product->>'unit', 'piece'), coalesce((p_product->>'sold_by_weight')::boolean, false),
            coalesce(v_vat, (select default_vat_rate from hri.organizations where id = p_org)),
            v_detail, v_demi, v_gros, v_dfrom, v_gfrom, case when v_can_cost then coalesce(v_cost, 0) else 0 end,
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
      -- A caller that says nothing about the steps (the import, the till's tidy-up) leaves them as they are.
      demi_gros_from = case when v_demi is null then null when p_product ? 'demi_gros_from' then v_dfrom else p.demi_gros_from end,
      gros_from = case when v_gros is null then null when p_product ? 'gros_from' then v_gfrom else p.gros_from end,
      cost_price = case when v_can_cost and v_cost is not null then v_cost else p.cost_price end,
      track_stock = coalesce((p_product->>'track_stock')::boolean, p.track_stock),
      min_stock = coalesce((p_product->>'min_stock')::numeric, p.min_stock),
      is_active = coalesce((p_product->>'is_active')::boolean, p.is_active),
      updated_at = now()
    where p.id = v_id and p.org_id = p_org;
    -- A selling price that changes is worth a line in the journal: it is the easiest way to cheat a till.
    if v_old.price_detail is distinct from v_detail or v_old.price_demi_gros is distinct from v_demi or v_old.price_gros is distinct from v_gros
       or (p_product ? 'demi_gros_from' and v_old.demi_gros_from is distinct from v_dfrom) or (p_product ? 'gros_from' and v_old.gros_from is distinct from v_gfrom) then
      perform hri.audit(p_org, 'product.price_changed', 'product', v_id, jsonb_build_object('product', trim(p_product->>'name'),
        'from', jsonb_build_object('detail', v_old.price_detail, 'demi_gros', v_old.price_demi_gros, 'gros', v_old.price_gros),
        'to', jsonb_build_object('detail', v_detail, 'demi_gros', v_demi, 'gros', v_gros))
        || case when v_old.demi_gros_from is not null or v_old.gros_from is not null or v_dfrom is not null or v_gfrom is not null
                then jsonb_build_object('steps_from', jsonb_build_object('demi_gros', v_old.demi_gros_from, 'gros', v_old.gros_from),
                                        'steps_to', (select jsonb_build_object('demi_gros', q.demi_gros_from, 'gros', q.gros_from) from hri.products q where q.id = v_id))
                else '{}'::jsonb end);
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

revoke execute on function public.upsert_product(uuid, jsonb) from public, anon;
grant execute on function public.upsert_product(uuid, jsonb) to authenticated;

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
      'demi_gros_from', p.demi_gros_from, 'gros_from', p.gros_from,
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

revoke execute on function public.list_products(uuid, text, boolean) from public, anon;
grant execute on function public.list_products(uuid, text, boolean) to authenticated;
