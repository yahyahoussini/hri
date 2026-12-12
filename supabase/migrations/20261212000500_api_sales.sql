-- HRI · 05 · API: selling, returns and cancelling a ticket
--
-- A sale is ONE transaction: ticket, lines, payments, stock, the customer's debt
-- and the till's cash all change together or not at all.

-- p_sale = {
--   client_uuid,                      made by the till; the same sale sent twice is saved once
--   register_id,
--   customer_id?,                     sets the price level (détail / demi-gros / gros)
--   lines: [{ product_id, packaging_id?, qty, unit_price?, discount? }],
--   discount?,                        on the whole ticket, in dirhams
--   payments: [{ method: cash|card|cheque|transfer, amount, cheque?: { bank, number, due_date } }],
--   note?, approval_id?
-- }
-- Whatever is not paid goes on the customer's account (credit).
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
  v_sale_id   uuid := gen_random_uuid();
  v_no        integer;
  v_code      text;
  v_line      jsonb;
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
begin
  if v_client is null then perform hri.fail('client_uuid_required'); end if;

  -- The same sale sent twice (a retry after a lost connection) is answered with the first ticket.
  select id into v_existing from hri.sales where org_id = p_org and client_uuid = v_client;
  if found then
    return hri.sale_json(v_existing) || jsonb_build_object('duplicate', true);
  end if;

  select * into v_org from hri.organizations where id = p_org;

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
          v_m.user_id, v_client, nullif(trim(p_sale->>'note'), ''));

  -- ── Lines ──
  for v_line in select * from jsonb_array_elements(coalesce(p_sale->'lines', '[]'::jsonb)) loop
    v_i := v_i + 1;
    select * into v_p from hri.products where id = (v_line->>'product_id')::uuid and org_id = p_org and is_active;
    if not found then perform hri.fail('product_not_found', jsonb_build_object('line', v_i)); end if;

    v_pk := null;
    if v_line->>'packaging_id' is not null then
      select * into v_pk from hri.product_packagings
       where id = (v_line->>'packaging_id')::uuid and product_id = v_p.id and is_active;
      if not found then perform hri.fail('packaging_not_found', jsonb_build_object('line', v_i)); end if;
    end if;

    v_qty := (v_line->>'qty')::numeric;
    if v_qty is null or v_qty <= 0 then perform hri.fail('bad_quantity', jsonb_build_object('line', v_i)); end if;
    -- Only loose goods sold by weight take a decimal quantity.
    if (v_pk.id is not null or not v_p.sold_by_weight) and v_qty <> trunc(v_qty) then
      perform hri.fail('bad_quantity', jsonb_build_object('line', v_i, 'product', v_p.name));
    end if;
    v_unit_qty := round(v_qty * coalesce(v_pk.units, 1), 3);

    -- The server works out the price from the customer's level; the till cannot send its own.
    v_list := hri.price_for(v_p, v_pk, v_level);
    v_price := coalesce(round((v_line->>'unit_price')::numeric, 2), v_list);
    if v_price < 0 then perform hri.fail('bad_price', jsonb_build_object('line', v_i)); end if;
    if v_price <> v_list then
      v_needs := array_append(v_needs, 'sales.price_override');
    end if;

    v_gross := round(v_qty * v_price, 2);
    v_disc := round(coalesce((v_line->>'discount')::numeric, 0), 2);
    if v_disc < 0 or v_disc > v_gross then perform hri.fail('bad_discount', jsonb_build_object('line', v_i)); end if;
    v_subtotal := v_subtotal + v_gross;
    v_line_disc := v_line_disc + v_disc;

    insert into hri.sale_lines (org_id, sale_id, line_no, product_id, packaging_id, label, qty, unit_qty, list_price, unit_price,
                                discount, vat_rate, line_total, net_total, unit_cost)
    values (p_org, v_sale_id, v_i, v_p.id, v_pk.id,
            v_p.name || case when v_pk.id is not null then ' · ' || v_pk.label else '' end,
            v_qty, v_unit_qty, v_list, v_price, v_disc, v_p.vat_rate, v_gross - v_disc, v_gross - v_disc, v_p.cost_price);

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
    insert into hri.sale_payments (org_id, sale_id, method, amount, cheque_id) values (p_org, v_sale_id, v_method, v_amount, v_cheque);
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

create or replace function public.get_sale(p_org uuid, p_sale_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'sales.create');
  v_s hri.sales;
begin
  select * into v_s from hri.sales where id = p_sale_id and org_id = p_org;
  if not found then perform hri.fail('sale_not_found'); end if;
  if v_s.cashier_id <> v_m.user_id and not hri.role_allows(p_org, v_m.role, 'sales.view_all') then
    perform hri.fail('forbidden', jsonb_build_object('permission', 'sales.view_all'));
  end if;
  return hri.sale_json(p_sale_id);
end $$;

-- p_filter = { register_id?, session_id?, customer_id?, from?, to?, limit? }
-- Without the right to see every ticket, a cashier gets their own only.
create or replace function public.list_sales(p_org uuid, p_filter jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m   hri.memberships := hri.require(p_org, 'sales.create');
  v_all boolean := hri.role_allows(p_org, v_m.role, 'sales.view_all');
  v_lim integer := least(greatest(coalesce((p_filter->>'limit')::integer, 50), 1), 500);
begin
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
      select s.id, s.ticket_code, s.status, s.created_at, s.total, s.paid_total, s.credit_amount, s.due_remaining, s.discount_total,
             s.price_level, s.cash_session_id,
             (select c.name from hri.customers c where c.id = s.customer_id) as customer_name,
             (select full_name from hri.profiles where user_id = s.cashier_id) as cashier_name,
             (select count(*) from hri.sale_lines l where l.sale_id = s.id) as line_count,
             (select coalesce(jsonb_agg(distinct sp.method), '[]'::jsonb) from hri.sale_payments sp where sp.sale_id = s.id) as methods,
             exists (select 1 from hri.sale_returns sr where sr.sale_id = s.id) as has_returns
        from hri.sales s
       where s.org_id = p_org
         and (v_all or s.cashier_id = v_m.user_id)
         and (v_m.store_id is null or s.store_id = v_m.store_id)
         and (p_filter->>'register_id' is null or s.register_id = (p_filter->>'register_id')::uuid)
         and (p_filter->>'session_id' is null or s.cash_session_id = (p_filter->>'session_id')::uuid)
         and (p_filter->>'customer_id' is null or s.customer_id = (p_filter->>'customer_id')::uuid)
         and (p_filter->>'from' is null or s.created_at >= (p_filter->>'from')::timestamptz)
         and (p_filter->>'to' is null or s.created_at < (p_filter->>'to')::timestamptz)
       order by s.created_at desc
       limit v_lim) x
  ), '[]'::jsonb);
end $$;

-- Cancels a ticket and undoes everything it did. Only while its till session is
-- still open, and only if nothing has happened to it since (no return, no payment
-- placed on it). After that, use a return.
create or replace function public.void_sale(p_org uuid, p_sale_id uuid, p_reason text, p_approval_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m        hri.memberships := hri.require(p_org, 'sales.create', true);
  v_s        hri.sales;
  v_sess     hri.cash_sessions;
  v_reg      hri.registers;
  v_approver uuid;
  v_cash     numeric;
  r          record;
begin
  if length(trim(coalesce(p_reason, ''))) < 3 then perform hri.fail('reason_required'); end if;
  select * into v_s from hri.sales where id = p_sale_id and org_id = p_org for update;
  if not found then perform hri.fail('sale_not_found'); end if;
  perform hri.check_store(v_m, v_s.store_id);
  if v_s.status <> 'completed' then perform hri.fail('sale_already_voided'); end if;
  select * into v_sess from hri.cash_sessions where id = v_s.cash_session_id;
  if v_sess.status <> 'open' then perform hri.fail('void_window_closed'); end if;
  if exists (select 1 from hri.sale_returns where sale_id = v_s.id) then perform hri.fail('sale_has_returns'); end if;
  if v_s.due_remaining < v_s.credit_amount then perform hri.fail('sale_has_payments'); end if;

  v_approver := hri.authorize(p_org, v_m, array['sales.void'], p_approval_id, 'void ' || v_s.ticket_code);
  select * into v_reg from hri.registers where id = v_s.register_id;

  for r in select l.product_id, l.unit_qty, l.unit_cost, p.track_stock
             from hri.sale_lines l join hri.products p on p.id = l.product_id where l.sale_id = v_s.id loop
    if r.track_stock then
      perform hri.move_stock(p_org, v_reg.warehouse_id, r.product_id, r.unit_qty, 'void', 'sale', v_s.id, r.unit_cost, v_s.ticket_code);
    end if;
  end loop;

  if v_s.credit_amount > 0 then
    perform hri.post_customer(p_org, v_s.customer_id, 'void', -v_s.credit_amount, 'sale', v_s.id, v_s.ticket_code);
  end if;
  select coalesce(sum(amount), 0) into v_cash from hri.sale_payments where sale_id = v_s.id and method = 'cash';
  perform hri.post_cash(p_org, v_sess.id, 'void', -v_cash, 'sale', v_s.id, v_s.ticket_code);
  update hri.cheques set status = 'cancelled', updated_at = now() where source_type = 'sale' and source_id = v_s.id;

  update hri.sales set status = 'voided', due_remaining = 0, voided_at = now(), voided_by = v_m.user_id, void_reason = trim(p_reason)
   where id = v_s.id;
  perform hri.audit(p_org, 'sale.voided', 'sale', v_s.id,
    jsonb_build_object('ticket', v_s.ticket_code, 'total', v_s.total, 'reason', trim(p_reason), 'approved_by', v_approver));
  return hri.sale_json(v_s.id);
end $$;

-- Takes goods back from a ticket.
-- p_return = { client_uuid, sale_id, register_id, lines: [{ sale_line_id, qty, restock? }], refund: 'cash' | 'account', reason?, approval_id? }
-- The value first clears what is still unpaid on that ticket. What is left over is
-- handed back in cash ('cash') or taken off the customer's other debts ('account').
create or replace function public.create_sale_return(p_org uuid, p_return jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m        hri.memberships := hri.require(p_org, 'sales.create', true);
  v_client   uuid := (p_return->>'client_uuid')::uuid;
  v_s        hri.sales;
  v_reg      hri.registers;
  v_sess     hri.cash_sessions;
  v_id       uuid := gen_random_uuid();
  v_line     jsonb;
  v_l        hri.sale_lines;
  v_track    boolean;
  v_qty      numeric;
  v_amount   numeric;
  v_total    numeric := 0;
  v_on_sale  numeric := 0;
  v_rest     numeric := 0;
  v_cash     numeric := 0;
  v_account  numeric := 0;
  v_left     numeric;
  v_refund   text := coalesce(p_return->>'refund', 'cash');
  v_approver uuid;
  v_n        integer := 0;
begin
  if v_client is null then perform hri.fail('client_uuid_required'); end if;
  if exists (select 1 from hri.sale_returns where org_id = p_org and client_uuid = v_client) then
    return (select jsonb_build_object('return_id', sr.id, 'duplicate', true, 'total', sr.total, 'cash_refunded', sr.cash_refunded,
              'debt_reduced', sr.debt_reduced) from hri.sale_returns sr where sr.org_id = p_org and sr.client_uuid = v_client);
  end if;
  if v_refund not in ('cash', 'account') then perform hri.fail('bad_value', jsonb_build_object('field', 'refund')); end if;

  select * into v_s from hri.sales where id = (p_return->>'sale_id')::uuid and org_id = p_org for update;
  if not found then perform hri.fail('sale_not_found'); end if;
  if v_s.status <> 'completed' then perform hri.fail('sale_already_voided'); end if;
  perform hri.check_store(v_m, v_s.store_id);

  select * into v_reg from hri.registers where id = coalesce((p_return->>'register_id')::uuid, v_s.register_id) and org_id = p_org;
  if not found then perform hri.fail('register_not_found'); end if;
  perform hri.check_store(v_m, v_reg.store_id);

  v_approver := hri.authorize(p_org, v_m, array['sales.return'], (p_return->>'approval_id')::uuid, 'return ' || v_s.ticket_code);

  insert into hri.sale_returns (id, org_id, sale_id, store_id, register_id, total, reason, created_by, approved_by, client_uuid)
  values (v_id, p_org, v_s.id, v_reg.store_id, v_reg.id, 0, nullif(trim(p_return->>'reason'), ''), v_m.user_id, v_approver, v_client);

  for v_line in select * from jsonb_array_elements(coalesce(p_return->'lines', '[]'::jsonb)) loop
    v_n := v_n + 1;
    select * into v_l from hri.sale_lines where id = (v_line->>'sale_line_id')::uuid and sale_id = v_s.id for update;
    if not found then perform hri.fail('sale_line_not_found'); end if;
    v_qty := (v_line->>'qty')::numeric;
    if v_qty is null or v_qty <= 0 or v_qty > v_l.qty - v_l.returned_qty then
      perform hri.fail('bad_quantity', jsonb_build_object('label', v_l.label, 'max', v_l.qty - v_l.returned_qty));
    end if;
    -- Taking back all that is left of a line gives back exactly what is left of its value: no cent is lost to rounding.
    if v_qty = v_l.qty - v_l.returned_qty then
      v_amount := v_l.net_total - v_l.returned_amount;
    else
      v_amount := round(v_l.net_total * v_qty / v_l.qty, 2);
    end if;
    update hri.sale_lines set returned_qty = returned_qty + v_qty, returned_amount = returned_amount + v_amount where id = v_l.id;
    insert into hri.sale_return_lines (org_id, return_id, sale_line_id, product_id, qty, unit_qty, amount, restocked)
    values (p_org, v_id, v_l.id, v_l.product_id, v_qty, round(v_l.unit_qty * v_qty / v_l.qty, 3), v_amount,
            coalesce((v_line->>'restock')::boolean, true));
    select track_stock into v_track from hri.products where id = v_l.product_id;
    if v_track and coalesce((v_line->>'restock')::boolean, true) then
      perform hri.move_stock(p_org, v_reg.warehouse_id, v_l.product_id, round(v_l.unit_qty * v_qty / v_l.qty, 3),
                             'return', 'sale_return', v_id, v_l.unit_cost, v_s.ticket_code);
    end if;
    v_total := v_total + v_amount;
  end loop;
  if v_n = 0 then perform hri.fail('empty_return'); end if;

  -- 1) clear what is still unpaid on this ticket
  v_on_sale := least(v_total, v_s.due_remaining);
  if v_on_sale > 0 then
    update hri.sales set due_remaining = due_remaining - v_on_sale where id = v_s.id;
    insert into hri.payment_allocations (org_id, customer_id, payment_id, sale_id, amount, source)
    values (p_org, v_s.customer_id, null, v_s.id, v_on_sale, 'return');
  end if;
  v_rest := v_total - v_on_sale;

  -- 2) the rest: cash back, or off the customer's other debts
  if v_rest > 0 then
    if v_refund = 'account' then
      if v_s.customer_id is null then perform hri.fail('customer_required_for_credit'); end if;
      v_left := hri.allocate_oldest_first(p_org, v_s.customer_id, v_rest, null, 'return');
      if v_left > 0 then
        perform hri.fail('refund_exceeds_debt', jsonb_build_object('on_account', v_rest - v_left, 'cash_needed', v_left));
      end if;
      v_account := v_rest;
    else
      v_sess := hri.open_session_of(p_org, v_reg.id);
      v_cash := v_rest;
      perform hri.post_cash(p_org, v_sess.id, 'refund', -v_cash, 'sale_return', v_id, v_s.ticket_code);
      update hri.sale_returns set cash_session_id = v_sess.id where id = v_id;
    end if;
  end if;

  if v_on_sale + v_account > 0 then
    perform hri.post_customer(p_org, v_s.customer_id, 'return', -(v_on_sale + v_account), 'sale_return', v_id, v_s.ticket_code);
  end if;
  update hri.sale_returns set total = v_total, debt_reduced = v_on_sale + v_account, cash_refunded = v_cash,
         cash_session_id = coalesce(cash_session_id, (select id from hri.cash_sessions where register_id = v_reg.id and status = 'open'))
   where id = v_id;
  perform hri.audit(p_org, 'sale.returned', 'sale', v_s.id,
    jsonb_build_object('ticket', v_s.ticket_code, 'total', v_total, 'cash_refunded', v_cash, 'approved_by', v_approver));

  return jsonb_build_object('return_id', v_id, 'ticket_code', v_s.ticket_code, 'total', v_total,
                            'debt_reduced', v_on_sale + v_account, 'cash_refunded', v_cash, 'sale', hri.sale_json(v_s.id));
end $$;
