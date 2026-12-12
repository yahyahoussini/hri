-- The till at a real hri's counter (r2/till2).
--   · "Article divers": a line with a name, a price and a quantity, sold with no product and no stock
--     movement, for goods the shop has not entered yet. New right sales.misc_line (owner, gérant, caissier by
--     default; the owner can take it from a role). The scanned code, when there was one, stays on the line.
--   · A price level per line (détail, demi-gros, gros), not only the customer's: a walk-in buying cartons can
--     get the gros price on those lines. Choosing a level other than the customer's is for those who set price
--     levels (customers.manage); anybody else needs a manager's approval of a price change (sales.price_override).
--   · The day's "divers" lines, for the closing figures (till_misc_summary).
-- Same arguments as before for every function redefined here: every caller keeps working.

-- ───────────────────────── Tables ─────────────────────────
alter table hri.sale_lines alter column product_id drop not null;          -- null = article divers
alter table hri.sale_lines add column if not exists misc_code text;          -- the code scanned for a "divers" line
alter table hri.sale_lines add column if not exists price_level text;        -- the line's own level, when it has one
alter table hri.sale_return_lines alter column product_id drop not null;   -- a "divers" line can come back too

insert into hri.permissions (key, grp, sort, gerant, caissier, locked, module) values
  ('sales.misc_line',         'till',    55, true,  true,  false, 'till')   -- sell an "article divers" (no product, no stock)
on conflict (key) do nothing;

-- ───────────────────────── A sale ─────────────────────────
-- p_sale = { client_uuid, register_id, customer_id?, discount?, note?, approval_id?,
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
begin
  if v_client is null then perform hri.fail('client_uuid_required'); end if;

  -- The same sale sent twice (a retry after a lost connection) is answered with the first ticket.
  select id into v_existing from hri.sales where org_id = p_org and client_uuid = v_client;
  if found then
    return hri.sale_json(v_existing) || jsonb_build_object('duplicate', true);
  end if;

  select * into v_org from hri.organizations where id = p_org;
  v_set_level := hri.role_allows(p_org, v_m.role, 'customers.manage');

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

-- ───────────────────────── Tickets on hold ─────────────────────────
-- As before; a line may also be an article "divers" ({ misc: { name, price, vat_rate?, code? }, qty }) or carry
-- its own price_level. Those keys are kept only on the lines that have them.
create or replace function public.hold_ticket(p_org uuid, p_ticket jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'sales.create', true);
  v_client uuid := (p_ticket->>'client_uuid')::uuid;
  v_reg    hri.registers;
  v_cust   uuid := (p_ticket->>'customer_id')::uuid;
  v_label  text := left(trim(coalesce(p_ticket->>'label', '')), 40);
  v_disc   numeric := round(coalesce((p_ticket->>'discount')::numeric, 0), 2);
  v_total  numeric := round(coalesce((p_ticket->>'total')::numeric, 0), 2);
  v_line   jsonb;
  v_lines  jsonb := '[]'::jsonb;
  v_n      integer := 0;
  v_qty    numeric;
  v_price  numeric;
  v_misc   jsonb;
  v_lvl    text;
  v_row    hri.held_tickets;
  v_id     uuid;
begin
  if v_client is null then perform hri.fail('client_uuid_required'); end if;
  select * into v_row from hri.held_tickets where org_id = p_org and client_uuid = v_client;
  if found then
    return jsonb_build_object('id', v_row.id, 'label', v_row.label, 'duplicate', true);
  end if;
  select * into v_reg from hri.registers where id = (p_ticket->>'register_id')::uuid and org_id = p_org and is_active;
  if not found then perform hri.fail('register_not_found'); end if;
  perform hri.check_store(v_m, v_reg.store_id);
  if v_cust is not null and not exists (select 1 from hri.customers where id = v_cust and org_id = p_org) then
    perform hri.fail('customer_not_found');
  end if;
  if v_disc < 0 or v_total < 0 then perform hri.fail('bad_discount'); end if;
  for v_line in select * from jsonb_array_elements(coalesce(p_ticket->'lines', '[]'::jsonb)) loop
    v_n := v_n + 1;
    v_qty := (v_line->>'qty')::numeric;
    v_price := (v_line->>'unit_price')::numeric;
    v_misc := v_line->'misc';
    v_lvl := nullif(v_line->>'price_level', '');
    if v_qty is null or v_qty <= 0 then perform hri.fail('bad_quantity', jsonb_build_object('line', v_n)); end if;
    if v_price is not null and v_price < 0 then perform hri.fail('bad_price', jsonb_build_object('line', v_n)); end if;
    if v_lvl is not null and v_lvl not in ('detail', 'demi_gros', 'gros') then
      perform hri.fail('bad_value', jsonb_build_object('field', 'price_level'));
    end if;
    if jsonb_typeof(v_misc) = 'object' then
      if length(trim(coalesce(v_misc->>'name', ''))) = 0 then perform hri.fail('name_required', jsonb_build_object('line', v_n)); end if;
      if coalesce((v_misc->>'price')::numeric, 0) <= 0 then perform hri.fail('bad_price', jsonb_build_object('line', v_n)); end if;
      v_lines := v_lines || jsonb_build_array(jsonb_build_object(
        'product_id', null, 'packaging_id', null, 'qty', v_qty, 'unit_price', null,
        'misc', jsonb_strip_nulls(jsonb_build_object('name', left(trim(v_misc->>'name'), 60), 'price', round((v_misc->>'price')::numeric, 2),
                                                     'vat_rate', (v_misc->>'vat_rate')::numeric, 'code', nullif(left(v_misc->>'code', 64), '')))));
      continue;
    end if;
    if not exists (select 1 from hri.products where id = (v_line->>'product_id')::uuid and org_id = p_org) then
      perform hri.fail('product_not_found', jsonb_build_object('line', v_n));
    end if;
    if v_line->>'packaging_id' is not null and not exists (
         select 1 from hri.product_packagings where id = (v_line->>'packaging_id')::uuid and product_id = (v_line->>'product_id')::uuid) then
      perform hri.fail('packaging_not_found', jsonb_build_object('line', v_n));
    end if;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'product_id', v_line->>'product_id', 'packaging_id', v_line->>'packaging_id', 'qty', v_qty, 'unit_price', v_price)
      || case when v_lvl is not null then jsonb_build_object('price_level', v_lvl) else '{}'::jsonb end);
  end loop;
  if v_n = 0 then perform hri.fail('empty_sale'); end if;
  if (select count(*) from hri.held_tickets where register_id = v_reg.id) >= 30 then
    perform hri.fail('too_many_held', jsonb_build_object('max', 30));
  end if;
  if v_label = '' then
    select coalesce((select c.name from hri.customers c where c.id = v_cust), to_char(now() at time zone o.timezone, 'HH24:MI'))
      into v_label from hri.organizations o where o.id = p_org;
  end if;
  insert into hri.held_tickets (org_id, register_id, client_uuid, label, customer_id, lines, discount, line_count, total, created_by)
  values (p_org, v_reg.id, v_client, v_label, v_cust, v_lines, v_disc, v_n, v_total, v_m.user_id)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'label', v_label);
end $$;

-- ───────────────────────── The day's "divers" lines ─────────────────────────
-- For the till's closing figures: how many "divers" lines the till day sold (tickets not cancelled), and their total.
-- Anybody who may close or look at that till day may read it.
create or replace function public.till_misc_summary(p_org uuid, p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'cash.session');
  v_s hri.cash_sessions;
  v_r jsonb;
begin
  select * into v_s from hri.cash_sessions where id = p_session and org_id = p_org;
  if not found then perform hri.fail('session_not_found'); end if;
  perform hri.check_store(v_m, v_s.store_id);
  if v_s.opened_by <> v_m.user_id and not hri.role_allows(p_org, v_m.role, 'cash.manage') and not hri.role_allows(p_org, v_m.role, 'sales.view_all') then
    perform hri.fail('forbidden');
  end if;
  select jsonb_build_object('lines', count(l.id), 'total', coalesce(sum(l.net_total - l.returned_amount), 0),
           'items', coalesce(jsonb_agg(jsonb_build_object('ticket', s.ticket_code, 'label', l.label, 'qty', l.qty,
                                                         'total', l.net_total, 'code', l.misc_code) order by s.ticket_no, l.line_no)
                             filter (where l.id is not null), '[]'::jsonb))
    into v_r
    from hri.sales s join hri.sale_lines l on l.sale_id = s.id and l.product_id is null
   where s.org_id = p_org and s.cash_session_id = p_session and s.status = 'completed';
  return v_r;
end $$;

revoke execute on function public.till_misc_summary(uuid, uuid) from public, anon;
grant execute on function public.till_misc_summary(uuid, uuid) to authenticated;

-- ───────────────────────── The till's catalogue ─────────────────────────
-- One product as the till reads it (the same shape as before). Stock only for those who may see it, the
-- purchase cost only for those who may see costs.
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
      select jsonb_agg(hri.pos_product_json(p, v_reg.warehouse_id, v_see_stock, v_see_cost) order by p.name)
        from hri.products p where p.org_id = p_org and p.is_active), '[]'::jsonb)
  );
end $$;

-- Only some products of the till's catalogue, after a sale or a new product: the till updates them in place
-- instead of reading thousands again. p_ids = [uuid, …] (at most 200). A product no longer sold comes back
-- in 'gone', so the till can take it off.
create or replace function public.pos_catalog_items(p_org uuid, p_register uuid, p_ids jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m   hri.memberships := hri.require(p_org, 'catalog.view');
  v_reg hri.registers;
  v_ids uuid[];
  v_see_stock boolean := hri.role_allows(p_org, v_m.role, 'stock.view');
  v_see_cost  boolean := hri.role_allows(p_org, v_m.role, 'cost.view');
begin
  select * into v_reg from hri.registers where id = p_register and org_id = p_org and is_active;
  if not found then perform hri.fail('register_not_found'); end if;
  perform hri.check_store(v_m, v_reg.store_id);
  if jsonb_typeof(p_ids) <> 'array' or jsonb_array_length(p_ids) > 200 then perform hri.fail('bad_value', jsonb_build_object('field', 'ids')); end if;
  select coalesce(array_agg(x::uuid), '{}') into v_ids from jsonb_array_elements_text(p_ids) x;
  return jsonb_build_object(
    'products', coalesce((
      select jsonb_agg(hri.pos_product_json(p, v_reg.warehouse_id, v_see_stock, v_see_cost) order by p.name)
        from hri.products p where p.org_id = p_org and p.is_active and p.id = any (v_ids)), '[]'::jsonb),
    'gone', coalesce((
      select jsonb_agg(x) from unnest(v_ids) x
       where not exists (select 1 from hri.products p where p.id = x and p.org_id = p_org and p.is_active)), '[]'::jsonb));
end $$;

revoke execute on function public.pos_catalog_items(uuid, uuid, jsonb) from public, anon;
grant execute on function public.pos_catalog_items(uuid, uuid, jsonb) to authenticated;

-- ───────────────────────── A small expense from the till ─────────────────────────
-- Bread for the staff, a porter, transport: paid from the drawer by whoever holds the till. record_expense
-- asks expenses.manage of the caller itself and so refuses a caissier even with a manager's code; this is the
-- smallest door that lets an approved caissier do it. It asks the same as a cash-out (cash.manage), plus the
-- right to record expenses (expenses.manage): a caissier needs a manager's code, tied to this till and this
-- sum, exactly as for a cash-out. The money then goes through the same inner function as the gérant's expense
-- form (hri.add_expense): the row lands with the charges, the cash leaves the drawer of this till day.
-- p_expense = { category, amount, note?, client_uuid? }; salaries are not paid from here.
create or replace function public.till_expense(p_org uuid, p_session uuid, p_expense jsonb, p_approval_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m        hri.memberships := hri.require(p_org, 'cash.session', true);
  v_s        hri.cash_sessions;
  v_code     text;
  v_cat      text := lower(trim(coalesce(p_expense->>'category', '')));
  v_amount   numeric := round((p_expense->>'amount')::numeric, 2);
  v_client   uuid := nullif(p_expense->>'client_uuid', '')::uuid;
  v_approver uuid;
  v_r        jsonb;
begin
  if v_client is not null and exists (select 1 from hri.expenses where org_id = p_org and client_uuid = v_client) then
    return jsonb_build_object('id', (select id from hri.expenses where org_id = p_org and client_uuid = v_client), 'duplicate', true);
  end if;
  if v_amount is null or v_amount <= 0 then perform hri.fail('bad_amount'); end if;
  if v_cat = 'salary' or not (v_cat = any (hri.expense_categories())) then
    perform hri.fail('bad_category', jsonb_build_object('category', v_cat));
  end if;
  if length(trim(coalesce(p_expense->>'note', ''))) < 3 then perform hri.fail('reason_required'); end if;
  select * into v_s from hri.cash_sessions where id = p_session and org_id = p_org and status = 'open' for update;
  if not found then perform hri.fail('no_open_session'); end if;
  perform hri.check_store(v_m, v_s.store_id);
  select code into v_code from hri.registers where id = v_s.register_id;
  v_approver := hri.authorize(p_org, v_m, array['cash.manage', 'expenses.manage'], p_approval_id, 'cash_out ' || coalesce(v_code, ''),
                              jsonb_build_object('amount', v_amount));
  v_r := hri.add_expense(p_org, jsonb_build_object('category', v_cat, 'amount', v_amount, 'note', left(trim(p_expense->>'note'), 200),
                                                   'session_id', v_s.id, 'method', 'cash_till', 'client_uuid', v_client));
  perform hri.audit(p_org, 'expense.recorded', 'expense', (v_r->>'id')::uuid,
    jsonb_build_object('category', v_cat, 'amount', v_amount, 'method', 'cash_till', 'from_till', v_code, 'approved_by', v_approver));
  return v_r;
end $$;

revoke execute on function public.till_expense(uuid, uuid, jsonb, uuid) from public, anon;
grant execute on function public.till_expense(uuid, uuid, jsonb, uuid) to authenticated;
