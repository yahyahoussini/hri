-- HRI · 02 · Access levels and the helpers every API function leans on
--
-- Three roles:
--   owner     the proprietor: everything, including the shop's settings and who may do what
--   gerant    the admin / gérant: runs the shop day to day
--   caissier  the till: sells, takes debt payments, opens and closes their own till
--
-- A role is a set of rights taken from hri.permissions. The owner may switch a
-- right on or off for gérants or caissiers of their own shop (hri.role_permissions),
-- except the rights marked "locked", which stay with the owner.

-- The parts HRI is sold in. A right belongs to one part; when the part is off
-- for a shop, nobody there has the right, the owner included.
insert into hri.modules (key, sort, core) values
  ('till',      10, true),    -- the till, tickets, the cash drawer, products and prices, the team
  ('credit',    20, false),   -- customers, the credit book, cheques
  ('stock',     30, false),   -- quantities, stock rooms, counts
  ('purchases', 40, false),   -- suppliers, deliveries and their invoices
  ('charges',   50, false),   -- bills and other expenses
  ('staff',     60, false),   -- employees and salaries
  ('reports',   70, false),   -- week, month and year reports and their sending
  ('backup',    80, false);   -- copies kept outside the shop

insert into hri.permissions (key, grp, sort, gerant, caissier, locked, module) values
  -- The till
  ('sales.create',            'till',    10, true,  true,  false, 'till'),  -- ring up a sale
  ('sales.credit',            'till',    20, true,  true,  false, 'credit'),  -- put a sale on a customer's account, inside their limit
  ('sales.credit_over_limit', 'till',    30, true,  false, false, 'credit'),  -- go over a customer's credit limit
  ('sales.discount',          'till',    40, true,  false, false, 'till'),  -- discount above the cashier ceiling
  ('sales.price_override',    'till',    50, true,  false, false, 'till'),  -- charge a price other than the list price
  ('sales.return',            'till',    60, true,  false, false, 'till'),  -- take goods back
  ('sales.void',              'till',    70, true,  false, false, 'till'),  -- cancel a ticket
  ('sales.view_all',          'till',    80, true,  false, false, 'till'),  -- see every ticket, not only one's own
  -- Customers and credit
  ('customers.view',          'credit',  10, true,  true,  false, 'credit'),
  ('customers.create',        'credit',  20, true,  true,  false, 'credit'),  -- add a customer (no credit until a manager sets a limit)
  ('customers.manage',        'credit',  30, true,  false, false, 'credit'),  -- credit limit, price level, corrections
  ('payments.collect',        'credit',  40, true,  true,  false, 'credit'),  -- take a payment on a debt
  -- Cash
  ('cash.session',            'cash',    10, true,  true,  false, 'till'),  -- open and close one's own till
  ('cash.manage',             'cash',    20, true,  false, false, 'till'),  -- any till, cash in or out, expected cash, cheques
  ('expenses.manage',         'cash',    30, true,  false, false, 'charges'),
  -- Products and stock
  ('catalog.view',            'stock',   10, true,  true,  false, 'till'),
  ('catalog.manage',          'stock',   20, true,  false, false, 'till'),  -- products, families, prices
  ('cost.view',               'stock',   30, true,  false, false, 'till'),  -- cost prices and margins
  ('stock.view',              'stock',   40, true,  true,  false, 'stock'),
  ('stock.manage',            'stock',   50, true,  false, false, 'stock'),  -- adjust, transfer, count
  ('purchases.manage',        'stock',   60, true,  false, false, 'purchases'),  -- suppliers and deliveries
  -- Reports
  ('reports.view',            'reports', 10, true,  false, false, 'till'),
  ('reports.profit',          'reports', 20, false, false, false, 'till'),  -- profit figures
  ('reports.periods',         'reports', 30, true,  false, false, 'reports'),  -- week, month and year reports
  -- Team and shop
  ('team.manage_cashiers',    'team',    10, true,  false, false, 'till'),  -- add, pause and reset cashiers
  ('staff.manage',            'team',    15, false, false, false, 'staff'), -- employees, salaries and advances
  ('audit.view',              'team',    20, false, false, false, 'till'),  -- the log of who did what
  ('team.manage_all',         'team',    30, false, false, true, 'till'),   -- gérants, roles, ownership
  ('org.manage',              'team',    40, false, false, true, 'till');   -- shop settings, shops, tills, role rights

-- ───────────────────────── Errors ─────────────────────────
-- Every refusal is raised as "hri:<code>" with a JSON detail, so the app can show it in the user's language.
create or replace function hri.fail(p_code text, p_detail jsonb default null) returns void
language plpgsql as $$
begin
  raise exception using errcode = 'P0001', message = 'hri:' || p_code, detail = coalesce(p_detail, '{}'::jsonb)::text;
end $$;

-- ───────────────────────── Who is asking ─────────────────────────
create or replace function hri.uid() returns uuid
language plpgsql stable as $$
declare v uuid := auth.uid();
begin
  if v is null then perform hri.fail('not_signed_in'); end if;
  return v;
end $$;

-- Is this part of the program switched on for this shop? No row means on.
create or replace function hri.has_module(p_org uuid, p_module text) returns boolean
language sql stable as $$
  select coalesce(
    (select true from hri.modules m where m.key = p_module and m.core),
    (select om.enabled from hri.org_modules om where om.org_id = p_org and om.module = p_module),
    exists (select 1 from hri.modules m where m.key = p_module))
$$;

-- Does this role have this right in this shop? A right whose part is off belongs to nobody.
create or replace function hri.role_allows(p_org uuid, p_role text, p_perm text) returns boolean
language sql stable as $$
  select case
    when not coalesce((select hri.has_module(p_org, p.module) from hri.permissions p where p.key = p_perm), false) then false
    when p_role = 'owner' then true
    when p_role in ('gerant', 'caissier') then coalesce(
      (select rp.allowed
         from hri.role_permissions rp
         join hri.permissions p on p.key = rp.permission and not p.locked
        where rp.org_id = p_org and rp.role = p_role and rp.permission = p_perm),
      (select case p_role when 'gerant' then p.gerant else p.caissier end from hri.permissions p where p.key = p_perm),
      false)
    else false
  end
$$;

-- Where the shop's licence stands:
--   trial · trial_ended · ok · grace (the paid period is over, a few days are left to renew)
--   ended (nothing can be written any more; reading, printing and exporting still work) · suspended
create or replace function hri.licence_state(p_org uuid) returns text
language sql stable as $$
  select case
    when o.status = 'suspended' then 'suspended'
    when o.status = 'trial' then case when o.trial_ends_at is not null and o.trial_ends_at < now() then 'trial_ended' else 'trial' end
    when o.licence_until is null or o.licence_kind = 'lifetime' then 'ok'
    when now() <= o.licence_until then 'ok'
    when now() <= o.licence_until + make_interval(days => o.licence_grace_days) then 'grace'
    else 'ended'
  end
  from hri.organizations o where o.id = p_org
$$;

-- Writes a licence into the shop. This is never open to the app's own roles: the
-- local program calls it as the database owner once it has checked the code's
-- signature, and the server calls it after its own checks.
--   p_licence  {id, client, kind, until, grace, tills, modules[], service_until}
create or replace function hri.apply_licence(p_org uuid, p_licence jsonb) returns jsonb
language plpgsql as $$
declare
  v_kind  text := p_licence->>'kind';
  v_tz    text;
  v_until timestamptz;
  v_serv  timestamptz;
begin
  select timezone into v_tz from hri.organizations where id = p_org;
  if not found then perform hri.fail('org_not_found'); end if;
  if v_kind is null or v_kind not in ('trial', 'lifetime', 'monthly', 'yearly') then perform hri.fail('licence_invalid'); end if;
  -- A date means "until the end of that day" on the shop's own clock.
  v_until := ((p_licence->>'until')::date + 1)::timestamp at time zone v_tz;
  v_serv  := ((p_licence->>'service_until')::date + 1)::timestamp at time zone v_tz;
  if v_kind <> 'lifetime' and v_until is null then perform hri.fail('licence_invalid'); end if;
  update hri.organizations o set
    status             = case when v_kind = 'trial' then 'trial' else 'active' end,
    trial_ends_at      = case when v_kind = 'trial' then v_until else o.trial_ends_at end,
    activated_at       = case when v_kind = 'trial' then o.activated_at else coalesce(o.activated_at, now()) end,
    licence_kind       = v_kind,
    licence_until      = case when v_kind in ('monthly', 'yearly') then v_until else null end,
    licence_grace_days = least(greatest(coalesce((p_licence->>'grace')::integer, 7), 0), 60),
    licence_id         = p_licence->>'id',
    licence_client     = p_licence->>'client',
    max_registers      = least(greatest(coalesce((p_licence->>'tills')::integer, 1), 1), 50),
    service_until      = v_serv
  where o.id = p_org;
  insert into hri.org_modules (org_id, module, enabled)
  select p_org, m.key, case when jsonb_typeof(p_licence->'modules') = 'array' then (p_licence->'modules') ? m.key else true end
    from hri.modules m where not m.core
  on conflict (org_id, module) do update set enabled = excluded.enabled, updated_at = now();
  perform hri.audit(p_org, 'licence.applied', 'organization', p_org,
    jsonb_build_object('id', p_licence->>'id', 'kind', v_kind, 'until', p_licence->>'until', 'modules', p_licence->'modules'));
  return jsonb_build_object('ok', true, 'state', hri.licence_state(p_org));
end $$;

-- The caller's membership in this shop, or a refusal.
--   p_perm   a right the caller's role must have (null = any active member)
--   p_write  true when the call changes something: a suspended shop, an ended trial or an ended licence is read only
create or replace function hri.require(p_org uuid, p_perm text default null, p_write boolean default false)
returns hri.memberships
language plpgsql stable as $$
declare
  v_uid uuid := hri.uid();
  v_m     hri.memberships;
  v_mod   text;
  v_state text;
begin
  select * into v_m from hri.memberships where org_id = p_org and user_id = v_uid;
  if not found or not v_m.is_active then
    perform hri.fail('not_a_member');
  end if;
  if p_perm is not null and not hri.role_allows(p_org, v_m.role, p_perm) then
    select module into v_mod from hri.permissions where key = p_perm;
    if v_mod is not null and not hri.has_module(p_org, v_mod) then
      perform hri.fail('module_off', jsonb_build_object('module', v_mod));
    end if;
    perform hri.fail('forbidden', jsonb_build_object('permission', p_perm));
  end if;
  if p_write then
    v_state := hri.licence_state(p_org);
    if v_state = 'suspended' then
      perform hri.fail('org_suspended');
    elsif v_state = 'trial_ended' then
      perform hri.fail('trial_ended');
    elsif v_state = 'ended' then
      perform hri.fail('licence_ended');
    end if;
  end if;
  return v_m;
end $$;

-- A member tied to one shop cannot act in another.
create or replace function hri.check_store(p_m hri.memberships, p_store uuid) returns void
language plpgsql stable as $$
begin
  if p_m.store_id is not null and p_m.store_id is distinct from p_store then
    perform hri.fail('wrong_store');
  end if;
end $$;

create or replace function hri.audit(p_org uuid, p_action text, p_entity text default null, p_entity_id uuid default null, p_data jsonb default null)
returns void language sql as $$
  insert into hri.audit_log (org_id, user_id, action, entity, entity_id, data)
  values (p_org, auth.uid(), p_action, p_entity, p_entity_id, p_data)
$$;

-- ───────────────────────── Manager approval by PIN ─────────────────────────
create or replace function hri.pin_hash(p_salt text, p_pin text) returns text
language sql immutable as $$
  select encode(sha256(convert_to(p_salt || ':' || p_pin, 'UTF8')), 'hex')
$$;

-- Uses up a one-time approval. It must belong to this caller, be fresh, unused,
-- cover every right that is needed, and the approver must still hold those rights.
create or replace function hri.consume_approval(p_org uuid, p_approval uuid, p_needs text[], p_used_for text)
returns uuid language plpgsql as $$
declare
  v_a   hri.approvals;
  v_m   hri.memberships;
  v_p   text;
begin
  select * into v_a from hri.approvals where id = p_approval and org_id = p_org for update;
  if not found
     or v_a.requested_by <> hri.uid()
     or v_a.used_at is not null
     or v_a.expires_at < now()
     or not (p_needs <@ v_a.permissions) then
    perform hri.fail('approval_invalid');
  end if;
  select * into v_m from hri.memberships where org_id = p_org and user_id = v_a.approver_id;
  if not found or not v_m.is_active then
    perform hri.fail('approval_invalid');
  end if;
  foreach v_p in array p_needs loop
    if not hri.role_allows(p_org, v_m.role, v_p) then
      perform hri.fail('approval_invalid');
    end if;
  end loop;
  update hri.approvals set used_at = now(), used_for = p_used_for where id = p_approval;
  perform hri.audit(p_org, 'approval.used', 'approval', p_approval,
    jsonb_build_object('approver', v_a.approver_id, 'permissions', to_jsonb(p_needs), 'for', p_used_for));
  return v_a.approver_id;
end $$;

-- Checks a list of rights for a step. Rights the caller's own role holds pass.
-- The others need a manager's approval: without one the call is refused with the
-- list of rights to approve, so the till can ask for a PIN and send the step again.
-- Returns the approver's id when an approval was used, otherwise null.
create or replace function hri.authorize(p_org uuid, p_m hri.memberships, p_needs text[], p_approval uuid, p_used_for text, p_context jsonb default null)
returns uuid language plpgsql as $$
declare
  v_missing text[];
begin
  select coalesce(array_agg(distinct n), '{}') into v_missing
    from unnest(p_needs) n
   where not hri.role_allows(p_org, p_m.role, n);
  if cardinality(v_missing) = 0 then
    return null;
  end if;
  if p_approval is null then
    perform hri.fail('approval_required', jsonb_build_object('permissions', to_jsonb(v_missing)) || coalesce(p_context, '{}'::jsonb));
  end if;
  return hri.consume_approval(p_org, p_approval, v_missing, p_used_for);
end $$;

-- ───────────────────────── Ledgers ─────────────────────────
-- The only way stock changes. Returns the new quantity in that stock room.
create or replace function hri.move_stock(p_org uuid, p_warehouse uuid, p_product uuid, p_delta numeric, p_kind text,
                                          p_ref_type text default null, p_ref_id uuid default null, p_unit_cost numeric default null, p_note text default null)
returns numeric language plpgsql as $$
declare v_qty numeric;
begin
  if p_delta = 0 then
    select qty into v_qty from hri.stock_levels where warehouse_id = p_warehouse and product_id = p_product;
    return coalesce(v_qty, 0);
  end if;
  insert into hri.stock_movements (org_id, warehouse_id, product_id, qty_delta, kind, ref_type, ref_id, unit_cost, note, created_by)
  values (p_org, p_warehouse, p_product, p_delta, p_kind, p_ref_type, p_ref_id, p_unit_cost, p_note, auth.uid());
  insert into hri.stock_levels as sl (org_id, warehouse_id, product_id, qty)
  values (p_org, p_warehouse, p_product, p_delta)
  on conflict (warehouse_id, product_id) do update set qty = sl.qty + excluded.qty, updated_at = now()
  returning sl.qty into v_qty;
  return v_qty;
end $$;

-- The only way a customer's debt changes. Returns the new balance.
create or replace function hri.post_customer(p_org uuid, p_customer uuid, p_kind text, p_amount numeric,
                                             p_ref_type text default null, p_ref_id uuid default null, p_note text default null)
returns numeric language plpgsql as $$
declare v_bal numeric;
begin
  update hri.customers set balance = balance + p_amount where id = p_customer and org_id = p_org returning balance into v_bal;
  if not found then perform hri.fail('customer_not_found'); end if;
  insert into hri.customer_ledger (org_id, customer_id, kind, amount, balance_after, ref_type, ref_id, note, created_by)
  values (p_org, p_customer, p_kind, p_amount, v_bal, p_ref_type, p_ref_id, p_note, auth.uid());
  return v_bal;
end $$;

create or replace function hri.post_supplier(p_org uuid, p_supplier uuid, p_kind text, p_amount numeric,
                                             p_ref_type text default null, p_ref_id uuid default null, p_note text default null)
returns numeric language plpgsql as $$
declare v_bal numeric;
begin
  update hri.suppliers set balance = balance + p_amount where id = p_supplier and org_id = p_org returning balance into v_bal;
  if not found then perform hri.fail('supplier_not_found'); end if;
  insert into hri.supplier_ledger (org_id, supplier_id, kind, amount, balance_after, ref_type, ref_id, note, created_by)
  values (p_org, p_supplier, p_kind, p_amount, v_bal, p_ref_type, p_ref_id, p_note, auth.uid());
  return v_bal;
end $$;

-- The only way a till's cash changes.
create or replace function hri.post_cash(p_org uuid, p_session uuid, p_kind text, p_amount numeric,
                                         p_ref_type text default null, p_ref_id uuid default null, p_note text default null)
returns void language sql as $$
  insert into hri.cash_movements (org_id, cash_session_id, kind, amount, ref_type, ref_id, note, created_by)
  select p_org, p_session, p_kind, p_amount, p_ref_type, p_ref_id, p_note, auth.uid()
   where p_amount <> 0
$$;

-- Pays down a customer's unpaid tickets, oldest first, starting with the debt
-- carried over from the paper book. Returns what could not be placed.
create or replace function hri.allocate_oldest_first(p_org uuid, p_customer uuid, p_amount numeric, p_payment uuid, p_source text default 'payment')
returns numeric language plpgsql as $$
declare
  v_left  numeric := p_amount;
  v_take  numeric;
  v_open  numeric;
  r       record;
begin
  select opening_due into v_open from hri.customers where id = p_customer and org_id = p_org for update;
  if v_open > 0 and v_left > 0 then
    v_take := least(v_open, v_left);
    update hri.customers set opening_due = opening_due - v_take where id = p_customer;
    insert into hri.payment_allocations (org_id, customer_id, payment_id, sale_id, amount, source)
    values (p_org, p_customer, p_payment, null, v_take, p_source);
    v_left := v_left - v_take;
  end if;
  for r in
    select id, due_remaining from hri.sales
     where org_id = p_org and customer_id = p_customer and status = 'completed' and due_remaining > 0
     order by created_at, ticket_no
       for update
  loop
    exit when v_left <= 0;
    v_take := least(r.due_remaining, v_left);
    update hri.sales set due_remaining = due_remaining - v_take where id = r.id;
    insert into hri.payment_allocations (org_id, customer_id, payment_id, sale_id, amount, source)
    values (p_org, p_customer, p_payment, r.id, v_take, p_source);
    v_left := v_left - v_take;
  end loop;
  return v_left;
end $$;

-- ───────────────────────── Prices ─────────────────────────
-- The price for a customer's level. A missing level falls back to the next one up
-- (gros → demi-gros → détail). A pack without its own price costs unit price × units.
create or replace function hri.level_price(p_level text, p_detail numeric, p_demi numeric, p_gros numeric) returns numeric
language sql immutable as $$
  select case p_level
    when 'gros' then coalesce(p_gros, p_demi, p_detail)
    when 'demi_gros' then coalesce(p_demi, p_detail)
    else p_detail
  end
$$;

create or replace function hri.price_for(p hri.products, pk hri.product_packagings, p_level text) returns numeric
language sql immutable as $$
  select case
    when pk.id is null then hri.level_price(p_level, p.price_detail, p.price_demi_gros, p.price_gros)
    else coalesce(
      case p_level when 'gros' then pk.price_gros when 'demi_gros' then pk.price_demi_gros else pk.price_detail end,
      round(hri.level_price(p_level, p.price_detail, p.price_demi_gros, p.price_gros) * pk.units, 2))
  end
$$;

-- ───────────────────────── Tills ─────────────────────────
-- The open session of a till, or a refusal.
create or replace function hri.open_session_of(p_org uuid, p_register uuid) returns hri.cash_sessions
language plpgsql stable as $$
declare v_s hri.cash_sessions;
begin
  select * into v_s from hri.cash_sessions where org_id = p_org and register_id = p_register and status = 'open';
  if not found then perform hri.fail('no_open_session'); end if;
  return v_s;
end $$;

-- Everything a closing (Z) report shows for one session.
create or replace function hri.session_report(p_session uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'session_id', s.id,
    'register_id', s.register_id,
    'register_name', r.name,
    'store_name', st.name,
    'status', s.status,
    'z_no', s.z_no,
    'opened_by', s.opened_by,
    'opened_by_name', (select full_name from hri.profiles where user_id = s.opened_by),
    'opened_at', s.opened_at,
    'closed_by_name', (select full_name from hri.profiles where user_id = s.closed_by),
    'closed_at', s.closed_at,
    'opening_float', s.opening_float,
    'tickets', (select count(*) from hri.sales x where x.cash_session_id = s.id and x.status = 'completed'),
    'voided', (select count(*) from hri.sales x where x.cash_session_id = s.id and x.status = 'voided'),
    'sales_total', (select coalesce(sum(total), 0) from hri.sales x where x.cash_session_id = s.id and x.status = 'completed'),
    'discounts', (select coalesce(sum(discount_total), 0) from hri.sales x where x.cash_session_id = s.id and x.status = 'completed'),
    'credit_given', (select coalesce(sum(credit_amount), 0) from hri.sales x where x.cash_session_id = s.id and x.status = 'completed'),
    'sales_by_method', (
      select coalesce(jsonb_object_agg(m.method, m.amount), '{}'::jsonb) from (
        select sp.method, sum(sp.amount) as amount
          from hri.sale_payments sp join hri.sales x on x.id = sp.sale_id
         where x.cash_session_id = s.id and x.status = 'completed'
         group by sp.method) m),
    'debt_payments', (select coalesce(sum(amount), 0) from hri.customer_payments cp where cp.cash_session_id = s.id),
    'debt_payments_by_method', (
      select coalesce(jsonb_object_agg(m.method, m.amount), '{}'::jsonb) from (
        select cp.method, sum(cp.amount) as amount from hri.customer_payments cp
         where cp.cash_session_id = s.id group by cp.method) m),
    'returns_total', (select coalesce(sum(total), 0) from hri.sale_returns sr where sr.cash_session_id = s.id),
    'cash_refunds', (select coalesce(-sum(amount), 0) from hri.cash_movements cm where cm.cash_session_id = s.id and cm.kind = 'refund'),
    'cash_in', (select coalesce(sum(amount), 0) from hri.cash_movements cm where cm.cash_session_id = s.id and cm.kind = 'cash_in'),
    'cash_out', (select coalesce(-sum(amount), 0) from hri.cash_movements cm where cm.cash_session_id = s.id and cm.kind in ('cash_out', 'supplier_payment')),
    'expenses', (select coalesce(-sum(amount), 0) from hri.cash_movements cm where cm.cash_session_id = s.id and cm.kind = 'expense'),
    'expected_cash', s.opening_float + (select coalesce(sum(amount), 0) from hri.cash_movements cm where cm.cash_session_id = s.id),
    'counted_cash', s.counted_cash,
    'difference', s.difference,
    'note', s.note)
  from hri.cash_sessions s
  join hri.registers r on r.id = s.register_id
  join hri.stores st on st.id = s.store_id
  where s.id = p_session
$$;

-- A whole ticket, ready to show or print.
create or replace function hri.sale_json(p_sale uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'id', s.id,
    'ticket_no', s.ticket_no,
    'ticket_code', s.ticket_code,
    'status', s.status,
    'created_at', s.created_at,
    'store', jsonb_build_object('id', st.id, 'name', st.name, 'city', st.city, 'phone', st.phone),
    'org', jsonb_build_object('name', o.name, 'ice', o.ice, 'phone', o.phone, 'city', o.city),
    'register', jsonb_build_object('id', r.id, 'name', r.name, 'code', r.code),
    'cash_session_id', s.cash_session_id,
    'cashier_id', s.cashier_id,
    'cashier_name', (select full_name from hri.profiles where user_id = s.cashier_id),
    'approved_by_name', (select full_name from hri.profiles where user_id = s.approved_by),
    'customer', case when c.id is null then null else
      jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone, 'balance', c.balance, 'credit_limit', c.credit_limit, 'price_level', c.price_level) end,
    'price_level', s.price_level,
    'subtotal', s.subtotal,
    'discount_total', s.discount_total,
    'vat_total', s.vat_total,
    'total', s.total,
    'paid_total', s.paid_total,
    'change_given', s.change_given,
    'credit_amount', s.credit_amount,
    'due_remaining', s.due_remaining,
    'note', s.note,
    'void_reason', s.void_reason,
    'lines', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', l.id, 'line_no', l.line_no, 'product_id', l.product_id, 'packaging_id', l.packaging_id,
        'label', l.label, 'qty', l.qty, 'unit_qty', l.unit_qty, 'list_price', l.list_price, 'unit_price', l.unit_price,
        'discount', l.discount, 'vat_rate', l.vat_rate, 'line_total', l.line_total, 'net_total', l.net_total,
        'returned_qty', l.returned_qty) order by l.line_no), '[]'::jsonb)
        from hri.sale_lines l where l.sale_id = s.id),
    'payments', (
      select coalesce(jsonb_agg(jsonb_build_object('method', sp.method, 'amount', sp.amount,
        'cheque', (select jsonb_build_object('bank', ch.bank, 'number', ch.number, 'due_date', ch.due_date, 'status', ch.status)
                     from hri.cheques ch where ch.id = sp.cheque_id))), '[]'::jsonb)
        from hri.sale_payments sp where sp.sale_id = s.id),
    'returns', (
      select coalesce(jsonb_agg(jsonb_build_object('id', sr.id, 'total', sr.total, 'debt_reduced', sr.debt_reduced,
        'cash_refunded', sr.cash_refunded, 'reason', sr.reason, 'created_at', sr.created_at) order by sr.created_at), '[]'::jsonb)
        from hri.sale_returns sr where sr.sale_id = s.id))
  from hri.sales s
  join hri.stores st on st.id = s.store_id
  join hri.organizations o on o.id = s.org_id
  join hri.registers r on r.id = s.register_id
  left join hri.customers c on c.id = s.customer_id
  where s.id = p_sale
$$;

-- Start of "today" on the shop's own clock.
create or replace function hri.day_start(p_org uuid, p_days_ago integer default 0) returns timestamptz
language sql stable as $$
  select ((now() at time zone o.timezone)::date - p_days_ago)::timestamp at time zone o.timezone
    from hri.organizations o where o.id = p_org
$$;
