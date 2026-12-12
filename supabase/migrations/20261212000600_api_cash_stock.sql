-- HRI · 06 · API: the till's day, cheques, stock rooms, suppliers and deliveries

-- ───────────────────────── Opening and closing a till ─────────────────────────
create or replace function public.open_cash_session(p_org uuid, p_register uuid, p_opening_float numeric default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m   hri.memberships := hri.require(p_org, 'cash.session', true);
  v_reg hri.registers;
  v_id  uuid;
begin
  select * into v_reg from hri.registers where id = p_register and org_id = p_org and is_active for update;
  if not found then perform hri.fail('register_not_found'); end if;
  perform hri.check_store(v_m, v_reg.store_id);
  if coalesce(p_opening_float, 0) < 0 then perform hri.fail('bad_amount'); end if;
  if exists (select 1 from hri.cash_sessions where register_id = v_reg.id and status = 'open') then
    perform hri.fail('session_already_open');
  end if;
  insert into hri.cash_sessions (org_id, store_id, register_id, opened_by, opening_float)
  values (p_org, v_reg.store_id, v_reg.id, v_m.user_id, round(coalesce(p_opening_float, 0), 2))
  returning id into v_id;
  return jsonb_build_object('session_id', v_id, 'opened_at', now());
end $$;

-- A cashier sees their own session; a manager sees any. While a session is open
-- the cashier is NOT shown how much cash the system expects: they count first.
create or replace function public.cash_session_summary(p_org uuid, p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'cash.session');
  v_s      hri.cash_sessions;
  v_manage boolean := hri.role_allows(p_org, v_m.role, 'cash.manage');
  v_rep    jsonb;
begin
  select * into v_s from hri.cash_sessions where id = p_session and org_id = p_org;
  if not found then perform hri.fail('session_not_found'); end if;
  if v_s.opened_by <> v_m.user_id and not v_manage then
    perform hri.fail('forbidden', jsonb_build_object('permission', 'cash.manage'));
  end if;
  v_rep := hri.session_report(p_session);
  if v_s.status = 'open' and not v_manage then
    v_rep := v_rep - 'expected_cash';
  end if;
  return v_rep;
end $$;

-- Closing: the cashier types what they counted; the system then works out what
-- should be there and records the gap. The session is frozen with its Z number.
create or replace function public.close_cash_session(p_org uuid, p_session uuid, p_counted_cash numeric, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m        hri.memberships := hri.require(p_org, 'cash.session', true);
  v_s        hri.cash_sessions;
  v_expected numeric;
  v_z        integer;
begin
  select * into v_s from hri.cash_sessions where id = p_session and org_id = p_org for update;
  if not found then perform hri.fail('session_not_found'); end if;
  if v_s.status <> 'open' then perform hri.fail('session_already_closed'); end if;
  if v_s.opened_by <> v_m.user_id and not hri.role_allows(p_org, v_m.role, 'cash.manage') then
    perform hri.fail('forbidden', jsonb_build_object('permission', 'cash.manage'));
  end if;
  if p_counted_cash is null or p_counted_cash < 0 then perform hri.fail('bad_amount'); end if;

  select v_s.opening_float + coalesce(sum(amount), 0) into v_expected from hri.cash_movements where cash_session_id = v_s.id;
  update hri.registers set next_z_no = next_z_no + 1 where id = v_s.register_id returning next_z_no - 1 into v_z;
  update hri.cash_sessions set
    status = 'closed', closed_by = v_m.user_id, closed_at = now(),
    expected_cash = v_expected, counted_cash = round(p_counted_cash, 2), difference = round(p_counted_cash, 2) - v_expected,
    z_no = v_z, note = nullif(trim(p_note), '')
  where id = v_s.id;
  if round(p_counted_cash, 2) <> v_expected then
    perform hri.audit(p_org, 'cash.difference', 'cash_session', v_s.id,
      jsonb_build_object('expected', v_expected, 'counted', round(p_counted_cash, 2), 'difference', round(p_counted_cash, 2) - v_expected));
  end if;
  return hri.session_report(v_s.id);
end $$;

-- Cash put into or taken out of a drawer outside a sale (change float, bank deposit…).
create or replace function public.cash_in_out(p_org uuid, p_session uuid, p_kind text, p_amount numeric, p_note text, p_approval_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m        hri.memberships := hri.require(p_org, 'cash.session', true);
  v_s        hri.cash_sessions;
  v_approver uuid;
begin
  if p_kind not in ('cash_in', 'cash_out') then perform hri.fail('bad_value', jsonb_build_object('field', 'kind')); end if;
  if p_amount is null or p_amount <= 0 then perform hri.fail('bad_amount'); end if;
  if length(trim(coalesce(p_note, ''))) < 3 then perform hri.fail('reason_required'); end if;
  select * into v_s from hri.cash_sessions where id = p_session and org_id = p_org and status = 'open' for update;
  if not found then perform hri.fail('no_open_session'); end if;
  perform hri.check_store(v_m, v_s.store_id);
  v_approver := hri.authorize(p_org, v_m, array['cash.manage'], p_approval_id, p_kind);
  perform hri.post_cash(p_org, v_s.id, p_kind, case p_kind when 'cash_in' then round(p_amount, 2) else -round(p_amount, 2) end, null, null, trim(p_note));
  perform hri.audit(p_org, 'cash.' || p_kind, 'cash_session', v_s.id, jsonb_build_object('amount', round(p_amount, 2), 'note', trim(p_note), 'approved_by', v_approver));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.list_cash_sessions(p_org uuid, p_limit integer default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'cash.manage');
begin
  return coalesce((
    select jsonb_agg(hri.session_report(x.id) order by x.opened_at desc) from (
      select s.id, s.opened_at from hri.cash_sessions s
       where s.org_id = p_org and (v_m.store_id is null or s.store_id = v_m.store_id)
       order by s.opened_at desc limit least(greatest(p_limit, 1), 200)) x
  ), '[]'::jsonb);
end $$;

-- p_expense = { category, amount, note?, store_id?, session_id? }  (session_id set = paid out of that till)
create or replace function public.record_expense(p_org uuid, p_expense jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'expenses.manage', true);
  v_amount numeric := round((p_expense->>'amount')::numeric, 2);
  v_sess   hri.cash_sessions;
  v_store  uuid := (p_expense->>'store_id')::uuid;
  v_id     uuid;
begin
  if v_amount is null or v_amount <= 0 then perform hri.fail('bad_amount'); end if;
  if length(trim(coalesce(p_expense->>'category', ''))) = 0 then perform hri.fail('name_required'); end if;
  if p_expense->>'session_id' is not null then
    select * into v_sess from hri.cash_sessions where id = (p_expense->>'session_id')::uuid and org_id = p_org and status = 'open';
    if not found then perform hri.fail('no_open_session'); end if;
    v_store := v_sess.store_id;
  elsif v_store is not null and not exists (select 1 from hri.stores where id = v_store and org_id = p_org) then
    perform hri.fail('store_not_found');
  end if;
  insert into hri.expenses (org_id, store_id, cash_session_id, category, amount, note, created_by)
  values (p_org, v_store, v_sess.id, trim(p_expense->>'category'), v_amount, nullif(trim(p_expense->>'note'), ''), v_m.user_id)
  returning id into v_id;
  if v_sess.id is not null then
    perform hri.post_cash(p_org, v_sess.id, 'expense', -v_amount, 'expense', v_id, trim(p_expense->>'category'));
  end if;
  return jsonb_build_object('id', v_id);
end $$;

-- ───────────────────────── Cheques ─────────────────────────
create or replace function public.list_cheques(p_org uuid, p_status text default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'cash.manage');
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', c.id, 'direction', c.direction, 'bank', c.bank, 'number', c.number, 'amount', c.amount,
             'due_date', c.due_date, 'status', c.status, 'source_type', c.source_type, 'created_at', c.created_at,
             'customer_name', (select name from hri.customers x where x.id = c.customer_id)) order by c.due_date, c.created_at)
      from hri.cheques c where c.org_id = p_org and (p_status is null or c.status = p_status)), '[]'::jsonb);
end $$;

-- holding → deposited → cleared, or → bounced.
-- A bounced cheque puts the money back on the customer's debt: on the ticket it
-- paid, or on the tickets its payment had cleared.
create or replace function public.set_cheque_status(p_org uuid, p_cheque uuid, p_status text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m   hri.memberships := hri.require(p_org, 'cash.manage', true);
  v_c   hri.cheques;
  v_s   hri.sales;
  r     record;
begin
  select * into v_c from hri.cheques where id = p_cheque and org_id = p_org for update;
  if not found then perform hri.fail('cheque_not_found'); end if;
  if p_status not in ('deposited', 'cleared', 'bounced') then perform hri.fail('bad_value', jsonb_build_object('field', 'status')); end if;
  if v_c.status in ('cleared', 'bounced', 'cancelled') or v_c.status = p_status
     or (v_c.status = 'deposited' and p_status = 'deposited') then
    perform hri.fail('cheque_status_final', jsonb_build_object('status', v_c.status));
  end if;

  if p_status = 'bounced' and v_c.direction = 'received' then
    if v_c.source_type = 'sale' then
      select * into v_s from hri.sales where id = v_c.source_id for update;
      if v_s.customer_id is not null and v_s.status = 'completed' then
        update hri.sales set due_remaining = due_remaining + v_c.amount, credit_amount = credit_amount + v_c.amount,
               paid_total = paid_total - v_c.amount where id = v_s.id;
        perform hri.post_customer(p_org, v_s.customer_id, 'cheque_bounced', v_c.amount, 'cheque', v_c.id, v_c.number);
      end if;
    elsif v_c.source_type = 'customer_payment' then
      -- Give back to each ticket what this payment had cleared.
      for r in select * from hri.payment_allocations where payment_id = v_c.source_id loop
        if r.sale_id is null then
          update hri.customers set opening_due = opening_due + r.amount where id = r.customer_id;
        else
          update hri.sales set due_remaining = due_remaining + r.amount where id = r.sale_id;
        end if;
      end loop;
      delete from hri.payment_allocations where payment_id = v_c.source_id;
      update hri.customer_payments set status = 'bounced' where id = v_c.source_id;
      perform hri.post_customer(p_org, v_c.customer_id, 'cheque_bounced', v_c.amount, 'cheque', v_c.id, v_c.number);
    end if;
  end if;

  update hri.cheques set status = p_status, updated_at = now() where id = v_c.id;
  perform hri.audit(p_org, 'cheque.' || p_status, 'cheque', v_c.id, jsonb_build_object('number', v_c.number, 'amount', v_c.amount));
  return jsonb_build_object('ok', true, 'status', p_status);
end $$;

-- ───────────────────────── Stock ─────────────────────────
-- Stock per stock room. Value at cost only for those allowed to see costs.
create or replace function public.stock_overview(p_org uuid, p_search text default null, p_low_only boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'stock.view');
  v_cost boolean := hri.role_allows(p_org, v_m.role, 'cost.view');
  v_q    text := nullif(trim(lower(coalesce(p_search, ''))), '');
begin
  return jsonb_build_object(
    'warehouses', coalesce((
      select jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name, 'kind', w.kind, 'store_id', w.store_id) order by w.created_at)
        from hri.warehouses w where w.org_id = p_org and w.is_active), '[]'::jsonb),
    'products', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.name) from (
        select p.id, p.name, p.name_ar, p.unit, p.min_stock, p.family_id,
               (select f.name from hri.families f where f.id = p.family_id) as family_name,
               t.total as stock_total,
               t.by_warehouse as stock,
               case when t.total <= 0 then 'out' when t.total <= p.min_stock then 'low' else 'ok' end as level,
               case when v_cost then p.cost_price end as cost_price,
               case when v_cost then round(greatest(t.total, 0) * p.cost_price, 2) end as stock_value
          from hri.products p
          cross join lateral (
            select coalesce(sum(sl.qty), 0) as total, coalesce(jsonb_object_agg(sl.warehouse_id, sl.qty), '{}'::jsonb) as by_warehouse
              from hri.stock_levels sl where sl.product_id = p.id) t
         where p.org_id = p_org and p.is_active and p.track_stock
           and (v_q is null or lower(p.name) like '%' || v_q || '%' or coalesce(p.name_ar, '') like '%' || v_q || '%')
           and (not p_low_only or t.total <= p.min_stock)) x), '[]'::jsonb)
  );
end $$;

-- Sets the quantity of one product in one stock room to what was actually found, with a reason.
create or replace function public.adjust_stock(p_org uuid, p_warehouse uuid, p_product uuid, p_new_qty numeric, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m   hri.memberships := hri.require(p_org, 'stock.manage', true);
  v_cur numeric;
  v_new numeric;
begin
  if p_new_qty is null then perform hri.fail('bad_quantity'); end if;
  if length(trim(coalesce(p_note, ''))) < 3 then perform hri.fail('reason_required'); end if;
  if not exists (select 1 from hri.warehouses where id = p_warehouse and org_id = p_org) then perform hri.fail('warehouse_not_found'); end if;
  if not exists (select 1 from hri.products where id = p_product and org_id = p_org) then perform hri.fail('product_not_found'); end if;
  select coalesce((select qty from hri.stock_levels where warehouse_id = p_warehouse and product_id = p_product for update), 0) into v_cur;
  v_new := hri.move_stock(p_org, p_warehouse, p_product, round(p_new_qty, 3) - v_cur, 'adjustment', null, null, null, trim(p_note));
  perform hri.audit(p_org, 'stock.adjusted', 'product', p_product, jsonb_build_object('warehouse', p_warehouse, 'from', v_cur, 'to', v_new, 'note', trim(p_note)));
  return jsonb_build_object('qty', v_new, 'delta', round(p_new_qty, 3) - v_cur);
end $$;

-- p_transfer = { from_warehouse_id, to_warehouse_id, lines: [{ product_id, qty }], note? }
-- A transfer cannot move more than the source holds.
create or replace function public.transfer_stock(p_org uuid, p_transfer jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'stock.manage', true);
  v_from uuid := (p_transfer->>'from_warehouse_id')::uuid;
  v_to   uuid := (p_transfer->>'to_warehouse_id')::uuid;
  v_id   uuid;
  v_line jsonb;
  v_p    hri.products;
  v_qty  numeric;
  v_left numeric;
  v_n    integer := 0;
begin
  if v_from is null or v_to is null or v_from = v_to then perform hri.fail('bad_value', jsonb_build_object('field', 'warehouse')); end if;
  if (select count(*) from hri.warehouses where id in (v_from, v_to) and org_id = p_org and is_active) <> 2 then
    perform hri.fail('warehouse_not_found');
  end if;
  insert into hri.stock_transfers (org_id, from_warehouse_id, to_warehouse_id, note, created_by)
  values (p_org, v_from, v_to, nullif(trim(p_transfer->>'note'), ''), v_m.user_id) returning id into v_id;
  for v_line in select * from jsonb_array_elements(coalesce(p_transfer->'lines', '[]'::jsonb)) loop
    v_n := v_n + 1;
    select * into v_p from hri.products where id = (v_line->>'product_id')::uuid and org_id = p_org;
    if not found then perform hri.fail('product_not_found', jsonb_build_object('line', v_n)); end if;
    v_qty := round((v_line->>'qty')::numeric, 3);
    if v_qty is null or v_qty <= 0 then perform hri.fail('bad_quantity', jsonb_build_object('line', v_n)); end if;
    v_left := hri.move_stock(p_org, v_from, v_p.id, -v_qty, 'transfer_out', 'transfer', v_id, v_p.cost_price, null);
    if v_left < 0 then
      perform hri.fail('insufficient_stock', jsonb_build_object('product', v_p.name, 'available', v_left + v_qty));
    end if;
    perform hri.move_stock(p_org, v_to, v_p.id, v_qty, 'transfer_in', 'transfer', v_id, v_p.cost_price, null);
    insert into hri.stock_transfer_lines (org_id, transfer_id, product_id, qty) values (p_org, v_id, v_p.id, v_qty);
  end loop;
  if v_n = 0 then perform hri.fail('empty_transfer'); end if;
  return jsonb_build_object('id', v_id, 'lines', v_n);
end $$;

-- p_count = { warehouse_id, lines: [{ product_id, counted_qty }], note? }
-- A stock count: each counted product is set to what was found, and the gaps are kept.
create or replace function public.apply_inventory_count(p_org uuid, p_count jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'stock.manage', true);
  v_wh    uuid := (p_count->>'warehouse_id')::uuid;
  v_id    uuid;
  v_line  jsonb;
  v_p     hri.products;
  v_cur   numeric;
  v_cnt   numeric;
  v_n     integer := 0;
  v_gaps  integer := 0;
begin
  if not exists (select 1 from hri.warehouses where id = v_wh and org_id = p_org) then perform hri.fail('warehouse_not_found'); end if;
  insert into hri.inventory_counts (org_id, warehouse_id, note, created_by)
  values (p_org, v_wh, nullif(trim(p_count->>'note'), ''), v_m.user_id) returning id into v_id;
  for v_line in select * from jsonb_array_elements(coalesce(p_count->'lines', '[]'::jsonb)) loop
    v_n := v_n + 1;
    select * into v_p from hri.products where id = (v_line->>'product_id')::uuid and org_id = p_org;
    if not found then perform hri.fail('product_not_found', jsonb_build_object('line', v_n)); end if;
    v_cnt := round((v_line->>'counted_qty')::numeric, 3);
    if v_cnt is null or v_cnt < 0 then perform hri.fail('bad_quantity', jsonb_build_object('line', v_n)); end if;
    select coalesce((select qty from hri.stock_levels where warehouse_id = v_wh and product_id = v_p.id for update), 0) into v_cur;
    insert into hri.inventory_count_lines (org_id, count_id, product_id, expected_qty, counted_qty, difference)
    values (p_org, v_id, v_p.id, v_cur, v_cnt, v_cnt - v_cur);
    if v_cnt <> v_cur then
      v_gaps := v_gaps + 1;
      perform hri.move_stock(p_org, v_wh, v_p.id, v_cnt - v_cur, 'inventory', 'inventory_count', v_id, v_p.cost_price, null);
    end if;
  end loop;
  if v_n = 0 then perform hri.fail('empty_count'); end if;
  perform hri.audit(p_org, 'stock.counted', 'inventory_count', v_id, jsonb_build_object('lines', v_n, 'gaps', v_gaps));
  return jsonb_build_object('id', v_id, 'lines', v_n, 'gaps', v_gaps);
end $$;

create or replace function public.list_stock_movements(p_org uuid, p_product uuid default null, p_limit integer default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'stock.view');
  v_cost boolean := hri.role_allows(p_org, v_m.role, 'cost.view');
begin
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id desc) from (
      select sm.id, sm.kind, sm.qty_delta, sm.note, sm.created_at, sm.product_id,
             (select name from hri.products p where p.id = sm.product_id) as product_name,
             (select name from hri.warehouses w where w.id = sm.warehouse_id) as warehouse_name,
             (select full_name from hri.profiles where user_id = sm.created_by) as by_name,
             case when v_cost then sm.unit_cost end as unit_cost
        from hri.stock_movements sm
       where sm.org_id = p_org and (p_product is null or sm.product_id = p_product)
       order by sm.created_at desc, sm.id desc limit least(greatest(p_limit, 1), 500)) x
  ), '[]'::jsonb);
end $$;

-- ───────────────────────── Suppliers and deliveries ─────────────────────────
create or replace function public.upsert_supplier(p_org uuid, p_supplier jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m  hri.memberships := hri.require(p_org, 'purchases.manage', true);
  v_id uuid := (p_supplier->>'id')::uuid;
begin
  if length(trim(coalesce(p_supplier->>'name', ''))) = 0 then perform hri.fail('name_required'); end if;
  if v_id is null then
    insert into hri.suppliers (org_id, name, phone, city, ice, note)
    values (p_org, trim(p_supplier->>'name'), nullif(trim(p_supplier->>'phone'), ''), nullif(trim(p_supplier->>'city'), ''),
            nullif(trim(p_supplier->>'ice'), ''), nullif(trim(p_supplier->>'note'), ''))
    returning id into v_id;
  else
    update hri.suppliers s set
      name = trim(p_supplier->>'name'), phone = nullif(trim(p_supplier->>'phone'), ''), city = nullif(trim(p_supplier->>'city'), ''),
      ice = nullif(trim(p_supplier->>'ice'), ''), note = nullif(trim(p_supplier->>'note'), ''),
      is_active = coalesce((p_supplier->>'is_active')::boolean, s.is_active)
    where s.id = v_id and s.org_id = p_org;
    if not found then perform hri.fail('supplier_not_found'); end if;
  end if;
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.list_suppliers(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'purchases.manage');
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'phone', s.phone, 'city', s.city, 'ice', s.ice, 'balance', s.balance,
             'last_purchase_at', (select max(created_at) from hri.purchases p where p.supplier_id = s.id)) order by s.name)
      from hri.suppliers s where s.org_id = p_org and s.is_active), '[]'::jsonb);
end $$;

-- p_purchase = { client_uuid, supplier_id?, warehouse_id, ref_no?, note?,
--                lines: [{ product_id, qty, unit_cost }],      qty in base units
--                paid?, pay_from_register_id? }               cash taken from a till to pay the driver
-- Receiving goods adds stock and refreshes each product's average cost.
create or replace function public.receive_purchase(p_org uuid, p_purchase jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m       hri.memberships := hri.require(p_org, 'purchases.manage', true);
  v_client  uuid := (p_purchase->>'client_uuid')::uuid;
  v_sup     uuid := (p_purchase->>'supplier_id')::uuid;
  v_wh      uuid := (p_purchase->>'warehouse_id')::uuid;
  v_id      uuid := gen_random_uuid();
  v_line    jsonb;
  v_p       hri.products;
  v_qty     numeric;
  v_cost    numeric;
  v_have    numeric;
  v_total   numeric := 0;
  v_paid    numeric := round(coalesce((p_purchase->>'paid')::numeric, 0), 2);
  v_sess    hri.cash_sessions;
  v_n       integer := 0;
begin
  if v_client is null then perform hri.fail('client_uuid_required'); end if;
  if exists (select 1 from hri.purchases where org_id = p_org and client_uuid = v_client) then
    return (select jsonb_build_object('id', p.id, 'duplicate', true, 'total', p.total) from hri.purchases p where p.org_id = p_org and p.client_uuid = v_client);
  end if;
  if not exists (select 1 from hri.warehouses where id = v_wh and org_id = p_org and is_active) then perform hri.fail('warehouse_not_found'); end if;
  if v_sup is not null and not exists (select 1 from hri.suppliers where id = v_sup and org_id = p_org) then perform hri.fail('supplier_not_found'); end if;

  insert into hri.purchases (id, org_id, supplier_id, warehouse_id, ref_no, note, created_by, client_uuid)
  values (v_id, p_org, v_sup, v_wh, nullif(trim(p_purchase->>'ref_no'), ''), nullif(trim(p_purchase->>'note'), ''), v_m.user_id, v_client);

  for v_line in select * from jsonb_array_elements(coalesce(p_purchase->'lines', '[]'::jsonb)) loop
    v_n := v_n + 1;
    select * into v_p from hri.products where id = (v_line->>'product_id')::uuid and org_id = p_org for update;
    if not found then perform hri.fail('product_not_found', jsonb_build_object('line', v_n)); end if;
    v_qty := round((v_line->>'qty')::numeric, 3);
    v_cost := round((v_line->>'unit_cost')::numeric, 4);
    if v_qty is null or v_qty <= 0 then perform hri.fail('bad_quantity', jsonb_build_object('line', v_n)); end if;
    if v_cost is null or v_cost < 0 then perform hri.fail('bad_price', jsonb_build_object('line', v_n)); end if;

    -- Weighted average cost over what is already on the shelves.
    select greatest(coalesce(sum(qty), 0), 0) into v_have from hri.stock_levels where org_id = p_org and product_id = v_p.id;
    update hri.products set cost_price = round((v_have * cost_price + v_qty * v_cost) / (v_have + v_qty), 4), updated_at = now() where id = v_p.id;

    perform hri.move_stock(p_org, v_wh, v_p.id, v_qty, 'purchase', 'purchase', v_id, v_cost, nullif(trim(p_purchase->>'ref_no'), ''));
    insert into hri.purchase_lines (org_id, purchase_id, product_id, qty, unit_cost, line_total)
    values (p_org, v_id, v_p.id, v_qty, v_cost, round(v_qty * v_cost, 2));
    v_total := v_total + round(v_qty * v_cost, 2);
  end loop;
  if v_n = 0 then perform hri.fail('empty_purchase'); end if;
  if v_paid < 0 or v_paid > v_total then perform hri.fail('bad_amount'); end if;
  -- Buying on account needs a supplier to owe.
  if v_sup is null and v_paid < v_total then perform hri.fail('supplier_required'); end if;

  update hri.purchases set total = v_total, paid = v_paid where id = v_id;
  if v_sup is not null then
    perform hri.post_supplier(p_org, v_sup, 'purchase', v_total, 'purchase', v_id, nullif(trim(p_purchase->>'ref_no'), ''));
    if v_paid > 0 then
      perform hri.post_supplier(p_org, v_sup, 'payment', -v_paid, 'purchase', v_id, null);
    end if;
  end if;
  if v_paid > 0 and p_purchase->>'pay_from_register_id' is not null then
    v_sess := hri.open_session_of(p_org, (p_purchase->>'pay_from_register_id')::uuid);
    perform hri.post_cash(p_org, v_sess.id, 'supplier_payment', -v_paid, 'purchase', v_id, null);
  end if;
  return jsonb_build_object('id', v_id, 'total', v_total, 'paid', v_paid, 'lines', v_n);
end $$;

create or replace function public.record_supplier_payment(p_org uuid, p_supplier uuid, p_amount numeric, p_note text default null, p_pay_from_register uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'purchases.manage', true);
  v_bal  numeric;
  v_sess hri.cash_sessions;
begin
  if p_amount is null or p_amount <= 0 then perform hri.fail('bad_amount'); end if;
  if (select balance from hri.suppliers where id = p_supplier and org_id = p_org) is null then perform hri.fail('supplier_not_found'); end if;
  if p_amount > (select balance from hri.suppliers where id = p_supplier) then perform hri.fail('payment_exceeds_balance'); end if;
  v_bal := hri.post_supplier(p_org, p_supplier, 'payment', -round(p_amount, 2), null, null, nullif(trim(p_note), ''));
  if p_pay_from_register is not null then
    v_sess := hri.open_session_of(p_org, p_pay_from_register);
    perform hri.post_cash(p_org, v_sess.id, 'supplier_payment', -round(p_amount, 2), 'supplier', p_supplier, nullif(trim(p_note), ''));
  end if;
  return jsonb_build_object('balance', v_bal);
end $$;

create or replace function public.list_purchases(p_org uuid, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'purchases.manage');
begin
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
      select p.id, p.ref_no, p.total, p.paid, p.created_at, p.note,
             (select name from hri.suppliers s where s.id = p.supplier_id) as supplier_name,
             (select name from hri.warehouses w where w.id = p.warehouse_id) as warehouse_name,
             (select count(*) from hri.purchase_lines l where l.purchase_id = p.id) as line_count
        from hri.purchases p where p.org_id = p_org order by p.created_at desc limit least(greatest(p_limit, 1), 200)) x
  ), '[]'::jsonb);
end $$;
