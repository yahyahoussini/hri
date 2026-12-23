-- HRI on the shop's own computer: several tills and a phone on one shop's data.
--
-- Loaded after the other local files. NEVER run this file on Supabase. Run again each time it changes, so every
-- statement must bear repeating.
--
-- One computer is the shop's MAIN till: its database is the only one that is true. The other devices are paired
-- with it (src/lib/local/tills.ts): an ANNEX till (a second counter, on another computer) or a PHONE (stock
-- counting and price checks). They keep a copy of what they need, sent by the main till, and work from it with
-- or without internet. What they do (an annex's sales, cash in and out, its day's opening and closing; a phone's
-- counts) comes back to the main till as letters, which are recorded here through the very same functions as at
-- the main till's own counter (create_sale, cash_in_out, close_cash_session, save_count_lines), once each.
--
-- Tables of the MAIN till:
--   mesh_devices  the paired devices (their keys are kept outside the database, in the program's own store)
--   mesh_inbox    the letters received, until each is recorded (or, when it cannot be, with the reason)
--   mesh_flags    what the owner should look at: an annex's credit sale that went over a customer's ceiling
-- Table of an ANNEX or a PHONE:
--   mesh_outbox   what this device did, in order, kept until the main till says it recorded it

-- ───────────────────────── The main till ─────────────────────────
create table if not exists hri_local.mesh_devices (
  id            uuid primary key,
  kind          text not null check (kind in ('annex', 'phone')),
  name          text not null,
  number        integer not null,                          -- an annex: its till's number (2 for C2); a phone: 1, 2…
  register_id   uuid references hri.registers (id),
  paired_at     timestamptz not null default now(),
  paired_by     uuid,
  removed_at    timestamptz,
  removed_by    uuid,
  last_contact  timestamptz,
  done_seq      bigint not null default 0,                 -- every letter up to this one is recorded (or set aside)
  app_version   text
);

create table if not exists hri_local.mesh_inbox (
  device_id    uuid not null references hri_local.mesh_devices (id) on delete cascade,
  seq          bigint not null,
  kind         text not null check (kind in ('sale', 'day_open', 'cash', 'day_close', 'count')),
  body         jsonb not null,
  made_at      timestamptz,
  received_at  timestamptz not null default now(),
  done_at      timestamptz,
  tries        integer not null default 0,
  error        text,
  primary key (device_id, seq)
);
create index if not exists mesh_inbox_waiting on hri_local.mesh_inbox (device_id, seq) where done_at is null;

create table if not exists hri_local.mesh_flags (
  id           uuid primary key default gen_random_uuid(),
  device_id    uuid references hri_local.mesh_devices (id) on delete set null,
  kind         text not null check (kind in ('over_limit')),
  sale_id      uuid,
  customer_id  uuid,
  data         jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  seen_at      timestamptz,
  seen_by      uuid
);

-- Who may pair, see and remove devices: the owner or a gérant.
create or replace function hri_local.mesh_manager(p_org uuid) returns hri.memberships
language plpgsql stable as $$
declare v_m hri.memberships := hri.require(p_org);
begin
  if v_m.role not in ('owner', 'gerant') then perform hri.fail('mesh_not_allowed'); end if;
  return v_m;
end $$;

-- How many devices besides the main till the licence allows: one place of its number of tills for each.
create or replace function hri_local.mesh_room(p_org uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'max', greatest(o.max_registers - 1, 0),
    'used', (select count(*) from hri_local.mesh_devices d where d.removed_at is null),
    'tills', o.max_registers)
  from hri.organizations o where o.id = p_org
$$;

-- The devices, for the screen "Caisses et téléphones": each with what waits and what failed, and the flags.
create or replace function hri_local.mesh_list(p_org uuid) returns jsonb
language plpgsql stable as $$
begin
  perform hri_local.mesh_manager(p_org);
  return jsonb_build_object(
    'room', hri_local.mesh_room(p_org),
    'devices', coalesce((select jsonb_agg(jsonb_build_object(
        'id', d.id, 'kind', d.kind, 'name', d.name, 'number', d.number, 'register_id', d.register_id,
        'code', (select r.code from hri.registers r where r.id = d.register_id),
        'paired_at', d.paired_at, 'last_contact', d.last_contact, 'done_seq', d.done_seq,
        'waiting', (select count(*) from hri_local.mesh_inbox i where i.device_id = d.id and i.done_at is null and i.error is null),
        'waiting_sales', (select count(*) from hri_local.mesh_inbox i where i.device_id = d.id and i.done_at is null and i.error is null and i.kind = 'sale'),
        'waiting_since', (select min(i.received_at) from hri_local.mesh_inbox i where i.device_id = d.id and i.done_at is null and i.error is null),
        'failed', coalesce((select jsonb_agg(jsonb_build_object('seq', i.seq, 'kind', i.kind, 'error', i.error, 'tries', i.tries,
                     'ticket', i.body->>'ticket_code', 'total', i.body->>'total', 'made_at', i.made_at) order by i.seq)
                   from hri_local.mesh_inbox i where i.device_id = d.id and i.done_at is null and i.error is not null), '[]'::jsonb),
        'open_day', (select jsonb_build_object('id', s.id, 'opened_at', s.opened_at) from hri.cash_sessions s
                      where s.register_id = d.register_id and s.status = 'open'))
      order by d.kind, d.number) from hri_local.mesh_devices d where d.removed_at is null), '[]'::jsonb),
    'flags', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'sale_id', f.sale_id, 'data', f.data, 'created_at', f.created_at,
        'device', (select d.name from hri_local.mesh_devices d where d.id = f.device_id)) order by f.created_at desc)
      from hri_local.mesh_flags f where f.seen_at is null), '[]'::jsonb));
end $$;

-- The small status line of the main till: per device its name, what waits and since when, what failed, its last
-- contact; and the flags not seen. Names and counts only, for the status line the owner and gérants see.
create or replace function hri_local.mesh_status() returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'devices', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'kind', d.kind, 'last_contact', d.last_contact,
        'waiting_sales', (select count(*) from hri_local.mesh_inbox i where i.device_id = d.id and i.done_at is null and i.error is null and i.kind = 'sale'),
        'waiting_since', (select min(i.received_at) from hri_local.mesh_inbox i where i.device_id = d.id and i.done_at is null and i.error is null),
        'failed', (select count(*) from hri_local.mesh_inbox i where i.device_id = d.id and i.done_at is null and i.error is not null))
      order by d.kind, d.number) from hri_local.mesh_devices d where d.removed_at is null), '[]'::jsonb),
    'flags', (select count(*) from hri_local.mesh_flags where seen_at is null))
$$;

-- A device joins: checked against the licence's number of tills, an annex gets a till of its own (C2, C3…).
create or replace function hri_local.mesh_add(p_org uuid, p_id uuid, p_kind text, p_name text) returns jsonb
language plpgsql as $$
declare
  v_m     hri.memberships := hri_local.mesh_manager(p_org);
  v_room  jsonb := hri_local.mesh_room(p_org);
  v_reg   hri.registers;
  v_main  hri.registers;
  v_n     integer;
  v_name  text := left(trim(coalesce(p_name, '')), 40);
begin
  if p_kind is null or p_kind not in ('annex', 'phone') then perform hri.fail('bad_value', jsonb_build_object('field', 'kind')); end if;
  if exists (select 1 from hri_local.mesh_devices where id = p_id) then perform hri.fail('bad_value', jsonb_build_object('field', 'id')); end if;
  if (v_room->>'used')::integer >= (v_room->>'max')::integer then
    perform hri.fail('mesh_limit', jsonb_build_object('max', (v_room->>'max')::integer, 'tills', (v_room->>'tills')::integer));
  end if;
  if p_kind = 'annex' then
    if (select count(*) from hri.registers where org_id = p_org and is_active) >= (select max_registers from hri.organizations where id = p_org) then
      perform hri.fail('till_limit', jsonb_build_object('max', (select max_registers from hri.organizations where id = p_org)));
    end if;
    select * into v_main from hri.registers where org_id = p_org and is_active order by created_at limit 1;
    if v_main.id is null then perform hri.fail('register_not_found'); end if;
    v_n := 2;
    while exists (select 1 from hri.registers where org_id = p_org and code = 'C' || v_n) loop v_n := v_n + 1; end loop;
    insert into hri.registers (org_id, store_id, warehouse_id, name, code)
    values (p_org, v_main.store_id, v_main.warehouse_id, 'Caisse ' || v_n, 'C' || v_n)
    returning * into v_reg;
    if v_name = '' then v_name := 'Caisse ' || v_n; end if;
  else
    v_n := coalesce((select max(number) from hri_local.mesh_devices where kind = 'phone'), 0) + 1;
    if v_name = '' then v_name := 'Téléphone ' || v_n; end if;
  end if;
  insert into hri_local.mesh_devices (id, kind, name, number, register_id, paired_by)
  values (p_id, p_kind, v_name, v_n, v_reg.id, v_m.user_id);
  perform hri.audit(p_org, 'mesh.paired', 'device', p_id, jsonb_build_object('kind', p_kind, 'name', v_name, 'register', v_reg.code));
  return jsonb_build_object('id', p_id, 'kind', p_kind, 'name', v_name, 'number', v_n, 'register_id', v_reg.id, 'code', v_reg.code);
end $$;

-- A device is removed: nothing more from it is taken. An annex's till stops counting against the licence once its
-- day is closed (a day still open is closed from Caisses › Journées, like any other).
create or replace function hri_local.mesh_remove(p_org uuid, p_id uuid) returns jsonb
language plpgsql as $$
declare v_m hri.memberships := hri_local.mesh_manager(p_org); d hri_local.mesh_devices;
begin
  update hri_local.mesh_devices set removed_at = now(), removed_by = v_m.user_id where id = p_id and removed_at is null returning * into d;
  if d.id is null then perform hri.fail('mesh_unknown'); end if;
  if d.register_id is not null and not exists (select 1 from hri.cash_sessions where register_id = d.register_id and status = 'open') then
    update hri.registers set is_active = false where id = d.register_id;
  end if;
  -- What it sent and was not recorded is kept for the record but no longer tried.
  update hri_local.mesh_inbox set error = coalesce(error, 'mesh_removed') where device_id = p_id and done_at is null;
  perform hri.audit(p_org, 'mesh.removed', 'device', p_id, jsonb_build_object('name', d.name));
  return jsonb_build_object('ok', true);
end $$;

-- The copy of the shop's data a device works from. An annex gets its own till and the customers; a phone neither.
create or replace function hri_local.mesh_snapshot(p_org uuid, p_device uuid) returns jsonb
language plpgsql stable as $$
declare d hri_local.mesh_devices; v_lic jsonb := hri_local.get('licence');
begin
  select * into d from hri_local.mesh_devices where id = p_device and removed_at is null;
  if d.id is null then perform hri.fail('mesh_unknown'); end if;
  return jsonb_build_object(
    'v', 1,
    'device', jsonb_build_object('id', d.id, 'kind', d.kind, 'name', d.name, 'number', d.number, 'register_id', d.register_id),
    'done_seq', d.done_seq,
    'failed', (select count(*) from hri_local.mesh_inbox i where i.device_id = d.id and i.done_at is null and i.error is not null),
    'licence_code', case when coalesce((v_lic->>'unverified')::boolean, false) then null else v_lic->>'code' end,
    'stop_list', hri_local.get('stop_list')->>'text',
    'org', (select jsonb_build_object('id', o.id, 'name', o.name, 'city', o.city, 'phone', o.phone, 'ice', o.ice, 'currency', o.currency,
              'timezone', o.timezone, 'default_lang', o.default_lang, 'allow_negative_stock', o.allow_negative_stock,
              'cashier_max_discount_pct', o.cashier_max_discount_pct, 'default_vat_rate', o.default_vat_rate,
              'vat_subject', o.vat_subject, 'vat_mention', o.vat_mention, 'address', o.address,
              'ticket_footer', o.ticket_footer, 'closing_time', o.closing_time, 'created_at', o.created_at, 'trial_ends_at', o.trial_ends_at)
            from hri.organizations o where o.id = p_org),
    'stores', coalesce((select jsonb_agg(to_jsonb(s)) from hri.stores s where s.org_id = p_org), '[]'::jsonb),
    'warehouses', coalesce((select jsonb_agg(to_jsonb(w)) from hri.warehouses w where w.org_id = p_org), '[]'::jsonb),
    'registers', coalesce((select jsonb_agg(to_jsonb(r)) from hri.registers r where r.id = d.register_id), '[]'::jsonb),
    'families', coalesce((select jsonb_agg(to_jsonb(f)) from hri.families f where f.org_id = p_org), '[]'::jsonb),
    'products', coalesce((select jsonb_agg(to_jsonb(p)) from hri.products p where p.org_id = p_org), '[]'::jsonb),
    'packagings', coalesce((select jsonb_agg(to_jsonb(k)) from hri.product_packagings k where k.org_id = p_org), '[]'::jsonb),
    'barcodes', coalesce((select jsonb_agg(to_jsonb(b)) from hri.product_barcodes b where b.org_id = p_org), '[]'::jsonb),
    'stock', coalesce((select jsonb_agg(jsonb_build_object('warehouse_id', sl.warehouse_id, 'product_id', sl.product_id, 'qty', sl.qty))
                         from hri.stock_levels sl where sl.org_id = p_org), '[]'::jsonb),
    'customers', case when d.kind = 'annex' then coalesce((select jsonb_agg(to_jsonb(c) - 'note' - 'created_by') from hri.customers c where c.org_id = p_org), '[]'::jsonb)
                      else '[]'::jsonb end,
    'people', coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', m.role, 'store_id', m.store_id, 'is_active', m.is_active,
                 'pin_salt', m.pin_salt, 'pin_hash', m.pin_hash, 'full_name', coalesce(p.full_name, ''), 'lang', coalesce(p.lang, 'fr')))
               from hri.memberships m left join hri.profiles p on p.user_id = m.user_id where m.org_id = p_org), '[]'::jsonb),
    'role_permissions', coalesce((select jsonb_agg(jsonb_build_object('role', rp.role, 'permission', rp.permission, 'allowed', rp.allowed))
                         from hri.role_permissions rp where rp.org_id = p_org), '[]'::jsonb),
    -- The promotions and the loyalty settings, so an annex prices a line as the main till does; the cards' points
    -- for an annex only (a phone has no customers).
    'promo', hri.promo_copy(p_org, d.kind = 'annex'));
end $$;

-- The letters a device sent, opened by the program: kept once each (a letter received twice is kept once).
-- p_letters = [{ seq, kind, at, body }]
create or replace function hri_local.mesh_receive(p_org uuid, p_device uuid, p_letters jsonb, p_version text default null) returns jsonb
language plpgsql as $$
declare v_n integer;
begin
  if not exists (select 1 from hri_local.mesh_devices where id = p_device and removed_at is null) then perform hri.fail('mesh_unknown'); end if;
  with kept as (
    insert into hri_local.mesh_inbox (device_id, seq, kind, body, made_at)
    select p_device, (l->>'seq')::bigint, l->>'kind', l->'body', (l->>'at')::timestamptz
      from jsonb_array_elements(coalesce(p_letters, '[]'::jsonb)) l
     where (l->>'seq') ~ '^[0-9]{1,15}$' and l->>'kind' in ('sale', 'day_open', 'cash', 'day_close', 'count') and jsonb_typeof(l->'body') = 'object'
    on conflict (device_id, seq) do nothing
    returning 1)
  select count(*) into v_n from kept;
  update hri_local.mesh_devices set last_contact = now(), app_version = coalesce(left(p_version, 20), app_version) where id = p_device;
  return jsonb_build_object('kept', v_n);
end $$;

-- A one-time approval the main till gives itself for a step that was already approved, or already done, at the
-- annex: the sale has been handed over and paid there, so recording it must not stop at a PIN nobody can type here.
-- It is for that one step (p_scope, as hri.approval_scope names it), lives a minute, and is removed if not used.
create or replace function hri_local.mesh_approval(p_org uuid, p_user uuid, p_approver uuid, p_scope jsonb) returns uuid
language plpgsql as $$
declare v_id uuid;
begin
  insert into hri.approvals (org_id, approver_id, requested_by, permissions, expires_at, scope)
  values (p_org, p_approver, p_user,
          array['sales.price_override', 'sales.price_level', 'sales.discount', 'sales.credit', 'sales.credit_over_limit', 'sales.misc_line', 'cash.manage'],
          now() + interval '1 minute', p_scope)
  returning id into v_id;
  return v_id;
end $$;

-- The person a letter speaks for, as the signed-in person of the step; the owner when that person is no longer
-- in the shop (the step was done; it is recorded all the same, and the journal says who did it).
create or replace function hri_local.mesh_act_as(p_org uuid, p_user uuid) returns uuid
language plpgsql as $$
declare v_user uuid := p_user;
begin
  if v_user is null or not exists (select 1 from hri.memberships where org_id = p_org and user_id = v_user and is_active) then
    v_user := hri_local.owner_of(p_org);
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user)::text, true);
  return v_user;
end $$;

-- The till day of an annex's till, opened on the main till when its first step arrives.
create or replace function hri_local.mesh_session(p_org uuid, p_register uuid, p_user uuid, p_float numeric default 0) returns uuid
language plpgsql as $$
declare v_id uuid;
begin
  select id into v_id from hri.cash_sessions where register_id = p_register and status = 'open';
  if v_id is not null then return v_id; end if;
  perform hri_local.mesh_act_as(p_org, p_user);
  return (public.open_cash_session(p_org, p_register, coalesce(p_float, 0))->>'session_id')::uuid;
end $$;

-- One letter, recorded through the shared functions. Raises on failure; mesh_process keeps the reason.
create or replace function hri_local.mesh_take(p_org uuid, d hri_local.mesh_devices, l hri_local.mesh_inbox) returns void
language plpgsql as $$
declare
  b        jsonb := l.body;
  v_user   uuid;
  v_appr   uuid;
  v_sess   uuid;
  v_sale   jsonb;
  v_id     uuid;
  v_no     integer;
  v_at     timestamptz := coalesce((b->>'at')::timestamptz, l.made_at, now());
  v_cust   hri.customers;
  v_draft  uuid;
  v_line   jsonb;
  v_wh     uuid;
  v_fam    uuid;
  v_err    text;
  v_scope  jsonb;
  v_ok     uuid;
begin
  if l.kind = 'sale' then
    if d.register_id is null then perform hri.fail('register_not_found'); end if;
    -- Already here (a letter sent twice, or a try that stopped after the sale was saved): nothing to do.
    if exists (select 1 from hri.sales where org_id = p_org and client_uuid = (b->'sale'->>'client_uuid')::uuid) then return; end if;
    v_sess := hri_local.mesh_session(p_org, d.register_id, (b->>'cashier')::uuid);
    v_user := hri_local.mesh_act_as(p_org, (b->>'cashier')::uuid);
    v_appr := case when (b->>'approver')::uuid is not null and exists (select 1 from hri.memberships where org_id = p_org and user_id = (b->>'approver')::uuid and is_active)
                   then (b->>'approver')::uuid else hri_local.owner_of(p_org) end;
    -- The step as create_sale will name it: a sale, its credit and discount as approved at the annex, and the
    -- customer's name when the credit goes over the ceiling here (the balance here may differ from the annex's).
    v_scope := jsonb_build_object('act', 'create_sale', 'credit', 1e12, 'discount_pct', 100);
    if (b->'sale'->>'customer_id') is not null and coalesce((b->>'credit')::numeric, 0) > 0 then
      select * into v_cust from hri.customers where id = (b->'sale'->>'customer_id')::uuid and org_id = p_org;
      if v_cust.id is not null and v_cust.balance + (b->>'credit')::numeric > v_cust.credit_limit then
        v_scope := v_scope || jsonb_build_object('customer', v_cust.name);
      end if;
    end if;
    -- The ticket keeps the number the annex printed.
    v_no := (b->>'ticket_no')::integer;
    if v_no is not null and not exists (select 1 from hri.sales where register_id = d.register_id and ticket_no = v_no) then
      update hri.registers set next_ticket_no = v_no where id = d.register_id;
    end if;
    v_ok := hri_local.mesh_approval(p_org, v_user, v_appr, v_scope);
    -- The sale is priced at the moment the annex made it, and keeps the price and the promotion the annex gave it
    -- (a promotion over since, or stopped, still holds for it). Settings of this step only, never reachable from
    -- the API; set back right after.
    perform set_config('hri.sale_at', v_at::text, true);
    perform set_config('hri.sale_replay', 'on', true);
    begin
      v_sale := public.create_sale(p_org, (b->'sale') || jsonb_build_object('register_id', d.register_id, 'approval_id', v_ok));
    exception when others then
      get stacked diagnostics v_err = message_text;
      if v_err <> 'hri:approval_invalid' or v_appr = hri_local.owner_of(p_org) then raise; end if;
      -- The one who approved at the annex may no longer: the owner's name stands in, and the journal says so.
      v_appr := hri_local.owner_of(p_org);
      v_ok := hri_local.mesh_approval(p_org, v_user, v_appr, v_scope);
      v_sale := public.create_sale(p_org, (b->'sale') || jsonb_build_object('register_id', d.register_id, 'approval_id', v_ok));
    end;
    perform set_config('hri.sale_at', '', true);
    perform set_config('hri.sale_replay', '', true);
    delete from hri.approvals where id = v_ok and used_at is null;
    v_id := (v_sale->>'id')::uuid;
    update hri.registers set next_ticket_no = greatest(next_ticket_no, (select coalesce(max(ticket_no), 0) + 1 from hri.sales where register_id = d.register_id))
     where id = d.register_id;
    -- The sale belongs to the hour it was made at the annex, not to the hour it arrived here.
    update hri.sales set created_at = v_at, note = coalesce(note, d.name) where id = v_id;
    update hri.cash_movements set created_at = v_at where ref_type = 'sale' and ref_id = v_id;
    update hri.stock_movements set created_at = v_at where ref_type = 'sale' and ref_id = v_id;
    update hri.customer_ledger set created_at = v_at where ref_type = 'sale' and ref_id = v_id;
    update hri.points_ledger set created_at = v_at where sale_id = v_id;
    perform hri.audit(p_org, 'mesh.sale', 'sale', v_id, jsonb_build_object('device', d.name, 'ticket', v_sale->>'ticket_code', 'cashier', b->>'cashier'));
    -- A credit sale that took the customer over the ceiling: recorded (the goods are gone), and shown to the owner.
    select * into v_cust from hri.customers where id = (select customer_id from hri.sales where id = v_id and credit_amount > 0);
    if v_cust.id is not null and v_cust.balance > v_cust.credit_limit then
      insert into hri_local.mesh_flags (device_id, kind, sale_id, customer_id, data)
      values (d.id, 'over_limit', v_id, v_cust.id, jsonb_build_object('ticket', v_sale->>'ticket_code', 'customer', v_cust.name,
              'balance', v_cust.balance, 'credit_limit', v_cust.credit_limit, 'credit', (v_sale->>'credit_amount')::numeric));
      perform hri.audit(p_org, 'mesh.over_limit', 'sale', v_id, jsonb_build_object('customer', v_cust.name, 'balance', v_cust.balance, 'credit_limit', v_cust.credit_limit));
    end if;

  elsif l.kind = 'day_open' then
    if d.register_id is null then perform hri.fail('register_not_found'); end if;
    if exists (select 1 from hri.cash_sessions where register_id = d.register_id and status = 'open') then return; end if;
    perform hri_local.mesh_session(p_org, d.register_id, (b->>'by')::uuid, (b->>'float')::numeric);

  elsif l.kind = 'cash' then
    if d.register_id is null then perform hri.fail('register_not_found'); end if;
    v_sess := hri_local.mesh_session(p_org, d.register_id, (b->>'by')::uuid);
    v_user := hri_local.mesh_act_as(p_org, (b->>'by')::uuid);
    v_ok := hri_local.mesh_approval(p_org, v_user, hri_local.owner_of(p_org), jsonb_build_object('act', b->>'kind',
              'target', (select code from hri.registers where id = d.register_id), 'amount', round((b->>'amount')::numeric, 2)));
    perform public.cash_in_out(p_org, v_sess, b->>'kind', (b->>'amount')::numeric,
                               case when length(trim(coalesce(b->>'note', ''))) >= 3 then b->>'note' else d.name end, v_ok);
    delete from hri.approvals where id = v_ok and used_at is null;
    update hri.cash_movements set created_at = v_at
     where id = (select max(id) from hri.cash_movements where cash_session_id = v_sess and kind = b->>'kind');

  elsif l.kind = 'day_close' then
    if d.register_id is null then perform hri.fail('register_not_found'); end if;
    select id into v_sess from hri.cash_sessions where register_id = d.register_id and status = 'open';
    if v_sess is null then return; end if;                  -- nothing was sold that day: no day to close here
    v_user := hri_local.mesh_act_as(p_org, (b->>'by')::uuid);
    if not hri.role_allows(p_org, (select role from hri.memberships where org_id = p_org and user_id = v_user), 'cash.manage')
       and (select opened_by from hri.cash_sessions where id = v_sess) <> v_user then
      perform hri_local.mesh_act_as(p_org, (select opened_by from hri.cash_sessions where id = v_sess));
    end if;
    -- A day counted note by note, or with a float kept for tomorrow, is closed the same way here.
    if jsonb_typeof(b->'detail') = 'array' or jsonb_typeof(b->'keep') = 'number' then
      perform public.close_cash_session_counted(p_org, v_sess,
        jsonb_build_object('detail', b->'detail', 'counted', b->'counted', 'keep', b->'keep'),
        nullif(trim(coalesce(b->>'note', '')), ''));
    else
      perform public.close_cash_session(p_org, v_sess, (b->>'counted')::numeric, nullif(trim(coalesce(b->>'note', '')), ''));
    end if;
    update hri.cash_sessions set closed_at = v_at where id = v_sess;

  elsif l.kind = 'count' then
    -- The phone's lines land in the count of that stock room that is being done (Stock › Inventaire), or in a new one.
    perform hri_local.mesh_act_as(p_org, (b->>'by')::uuid);
    if not exists (select 1 from hri.memberships where org_id = p_org and user_id = (b->>'by')::uuid and is_active and role in ('owner', 'gerant')) then
      perform hri.fail('mesh_not_allowed');
    end if;
    for v_line in select * from jsonb_array_elements(coalesce(b->'lines', '[]'::jsonb)) loop
      v_wh := (v_line->>'warehouse_id')::uuid;
      select family_id into v_fam from hri.products where id = (v_line->>'product_id')::uuid and org_id = p_org;
      select id into v_draft from hri.count_drafts
       where org_id = p_org and warehouse_id = v_wh and status = 'open' and (family_id is null or family_id = v_fam)
       order by family_id nulls first, created_at limit 1;
      if v_draft is null then
        begin
          v_draft := (public.start_count_draft(p_org, jsonb_build_object('warehouse_id', v_wh, 'note', d.name))->>'id')::uuid;
        exception when others then
          get stacked diagnostics v_err = message_text;
          if v_err <> 'hri:count_already_open' or v_fam is null then raise; end if;
          v_draft := (public.start_count_draft(p_org, jsonb_build_object('warehouse_id', v_wh, 'family_id', v_fam, 'note', d.name))->>'id')::uuid;
        end;
      end if;
      perform public.save_count_lines(p_org, v_draft, jsonb_build_array(jsonb_build_object('product_id', v_line->>'product_id', 'counted_qty', v_line->'counted_qty')));
    end loop;
  end if;
end $$;

-- The refusals that only say "not now" (the shop's licence, a held computer): the letter waits, and the device's
-- next letters wait behind it, in order. Any other refusal is set aside with its reason, for the owner to see.
create or replace function hri_local.mesh_later(p_error text) returns boolean
language sql immutable as $$
  select p_error in ('org_suspended', 'trial_ended', 'licence_ended', 'read_only', 'guard_refused', 'licence_limited')
$$;

-- Records what waits, device by device, in order. Answers what was done, set aside and left to wait.
create or replace function hri_local.mesh_process(p_org uuid) returns jsonb
language plpgsql as $$
declare
  d       hri_local.mesh_devices;
  l       hri_local.mesh_inbox;
  v_err   text;
  v_code  text;
  v_done  integer := 0;
  v_fail  integer := 0;
  v_wait  integer := 0;
  v_stop  boolean;
begin
  for d in select * from hri_local.mesh_devices where removed_at is null order by paired_at loop
    v_stop := false;
    for l in select * from hri_local.mesh_inbox where device_id = d.id and done_at is null and (error is null or tries < 3) order by seq loop
      if v_stop then v_wait := v_wait + 1; continue; end if;
      begin
        perform hri_local.mesh_take(p_org, d, l);
        update hri_local.mesh_inbox set done_at = now(), error = null, tries = tries + 1 where device_id = l.device_id and seq = l.seq;
        v_done := v_done + 1;
      exception when others then
        get stacked diagnostics v_err = message_text;
        v_code := coalesce(substring(v_err from '^hri:([a-z_]+)$'), 'error');
        update hri_local.mesh_inbox set tries = tries + 1, error = v_code where device_id = l.device_id and seq = l.seq;
        if hri_local.mesh_later(v_code) then
          update hri_local.mesh_inbox set error = null where device_id = l.device_id and seq = l.seq;
          v_stop := true;
          v_wait := v_wait + 1;
        else
          v_fail := v_fail + 1;
        end if;
      end;
    end loop;
    -- Everything up to the first letter still waiting is settled (recorded, or set aside for the owner).
    update hri_local.mesh_devices set done_seq = coalesce(
        (select min(seq) - 1 from hri_local.mesh_inbox where device_id = d.id and done_at is null and error is null),
        (select max(seq) from hri_local.mesh_inbox where device_id = d.id), done_seq)
     where id = d.id;
  end loop;
  perform set_config('request.jwt.claims', '', true);
  return jsonb_build_object('done', v_done, 'failed', v_fail, 'waiting', v_wait);
end $$;

-- The owner tries again what was set aside (after putting a product back on sale, for instance).
create or replace function hri_local.mesh_retry(p_org uuid, p_device uuid) returns jsonb
language plpgsql as $$
begin
  perform hri_local.mesh_manager(p_org);
  update hri_local.mesh_inbox set tries = 0, error = null
   where device_id = p_device and done_at is null and error is not null and error <> 'mesh_removed';
  return jsonb_build_object('ok', true);
end $$;

-- The owner has seen a flag.
create or replace function hri_local.mesh_flag_seen(p_org uuid, p_id uuid) returns jsonb
language plpgsql as $$
declare v_m hri.memberships := hri_local.mesh_manager(p_org);
begin
  update hri_local.mesh_flags set seen_at = now(), seen_by = v_m.user_id where id = p_id and seen_at is null;
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── An annex till or a phone ─────────────────────────
create table if not exists hri_local.mesh_outbox (
  seq      bigint generated always as identity primary key,
  kind     text not null check (kind in ('sale', 'day_open', 'cash', 'day_close', 'count')),
  ref      text not null unique,
  body     jsonb not null,
  made_at  timestamptz not null default now(),
  sent_at  timestamptz
);

-- The copy of the shop's data, as the main till sent it. Products, customers and people missing from it are kept
-- (old tickets name them) but no longer active. What this annex sold and the main till has not recorded yet is
-- taken off again, so its stock and its customers' debts stay right while the main till is away.
create or replace function hri_local.mesh_apply(p_snap jsonb) returns jsonb
language plpgsql as $$
declare
  o       jsonb := p_snap->'org';
  v_org   uuid := (p_snap->'org'->>'id')::uuid;
  v_done  bigint := coalesce((p_snap->>'done_seq')::bigint, 0);
  v_reg   uuid := (p_snap->'device'->>'register_id')::uuid;
  x       jsonb;
begin
  if v_org is null or coalesce(p_snap->>'v', '') <> '1' then perform hri.fail('mesh_bad_copy'); end if;
  if exists (select 1 from hri.organizations where id <> v_org) then perform hri.fail('mesh_other_shop'); end if;

  insert into hri.organizations (id, name, created_at, trial_ends_at)
  values (v_org, o->>'name', coalesce((o->>'created_at')::timestamptz, now()), (o->>'trial_ends_at')::timestamptz)
  on conflict (id) do nothing;
  update hri.organizations set name = o->>'name', city = o->>'city', phone = o->>'phone', ice = o->>'ice', currency = coalesce(o->>'currency', 'MAD'),
         timezone = coalesce(o->>'timezone', 'Africa/Casablanca'), default_lang = coalesce(o->>'default_lang', 'fr'),
         allow_negative_stock = coalesce((o->>'allow_negative_stock')::boolean, true),
         cashier_max_discount_pct = coalesce((o->>'cashier_max_discount_pct')::numeric, 5),
         default_vat_rate = coalesce((o->>'default_vat_rate')::numeric, 20),
         vat_subject = coalesce((o->>'vat_subject')::boolean, true), vat_mention = o->>'vat_mention', address = o->>'address', ticket_footer = o->>'ticket_footer',
         closing_time = coalesce((o->>'closing_time')::time, '21:00')
   where id = v_org;
  -- With no licence code at the main till, its trial is this device's trial too.
  if p_snap->>'licence_code' is null then
    update hri.organizations set trial_ends_at = (o->>'trial_ends_at')::timestamptz, created_at = coalesce((o->>'created_at')::timestamptz, created_at)
     where id = v_org and status = 'trial';
  end if;

  insert into hri.stores (id, org_id, name, city, address, phone, is_active, created_at)
  select s.id, v_org, s.name, s.city, s.address, s.phone, s.is_active, s.created_at from jsonb_populate_recordset(null::hri.stores, p_snap->'stores') s
  on conflict (id) do update set name = excluded.name, city = excluded.city, address = excluded.address, phone = excluded.phone, is_active = excluded.is_active;

  insert into hri.warehouses (id, org_id, store_id, name, kind, is_active, created_at)
  select w.id, v_org, w.store_id, w.name, w.kind, w.is_active, w.created_at from jsonb_populate_recordset(null::hri.warehouses, p_snap->'warehouses') w
  on conflict (id) do update set store_id = excluded.store_id, name = excluded.name, kind = excluded.kind, is_active = excluded.is_active;

  -- This device's own till keeps its own ticket and Z numbers.
  insert into hri.registers (id, org_id, store_id, warehouse_id, name, code, next_ticket_no, next_z_no, is_active, created_at)
  select r.id, v_org, r.store_id, r.warehouse_id, r.name, r.code, r.next_ticket_no, r.next_z_no, r.is_active, r.created_at
    from jsonb_populate_recordset(null::hri.registers, p_snap->'registers') r
  on conflict (id) do update set store_id = excluded.store_id, warehouse_id = excluded.warehouse_id, name = excluded.name, is_active = true;
  update hri.registers set is_active = false where org_id = v_org and id is distinct from v_reg;

  insert into hri.families (id, org_id, name, name_ar, color, sort, is_active, created_at)
  select f.id, v_org, f.name, f.name_ar, f.color, f.sort, f.is_active, f.created_at from jsonb_populate_recordset(null::hri.families, p_snap->'families') f
  on conflict (id) do update set name = excluded.name, name_ar = excluded.name_ar, color = excluded.color, sort = excluded.sort, is_active = excluded.is_active;

  insert into hri.products (id, org_id, family_id, name, name_ar, sku, unit, sold_by_weight, vat_rate, price_detail, price_demi_gros, price_gros,
                            cost_price, track_stock, min_stock, is_active, created_at, updated_at, demi_gros_from, gros_from)
  select p.id, v_org, p.family_id, p.name, p.name_ar, p.sku, p.unit, p.sold_by_weight, p.vat_rate, p.price_detail, p.price_demi_gros, p.price_gros,
         p.cost_price, p.track_stock, p.min_stock, p.is_active, p.created_at, p.updated_at, p.demi_gros_from, p.gros_from
    from jsonb_populate_recordset(null::hri.products, p_snap->'products') p
  on conflict (id) do update set family_id = excluded.family_id, name = excluded.name, name_ar = excluded.name_ar, sku = excluded.sku, unit = excluded.unit,
         sold_by_weight = excluded.sold_by_weight, vat_rate = excluded.vat_rate, price_detail = excluded.price_detail,
         price_demi_gros = excluded.price_demi_gros, price_gros = excluded.price_gros, cost_price = excluded.cost_price,
         track_stock = excluded.track_stock, min_stock = excluded.min_stock, is_active = excluded.is_active, updated_at = excluded.updated_at,
         demi_gros_from = excluded.demi_gros_from, gros_from = excluded.gros_from;
  update hri.products set is_active = false
   where org_id = v_org and is_active and id not in (select (x2->>'id')::uuid from jsonb_array_elements(p_snap->'products') x2);

  insert into hri.product_packagings (id, org_id, product_id, label, label_ar, units, price_detail, price_demi_gros, price_gros, is_active)
  select k.id, v_org, k.product_id, k.label, k.label_ar, k.units, k.price_detail, k.price_demi_gros, k.price_gros, k.is_active
    from jsonb_populate_recordset(null::hri.product_packagings, p_snap->'packagings') k
  on conflict (id) do update set label = excluded.label, label_ar = excluded.label_ar, units = excluded.units, price_detail = excluded.price_detail,
         price_demi_gros = excluded.price_demi_gros, price_gros = excluded.price_gros, is_active = excluded.is_active;
  update hri.product_packagings set is_active = false
   where org_id = v_org and is_active and id not in (select (x2->>'id')::uuid from jsonb_array_elements(p_snap->'packagings') x2);

  delete from hri.product_barcodes where org_id = v_org;
  insert into hri.product_barcodes (id, org_id, product_id, packaging_id, barcode)
  select b.id, v_org, b.product_id, b.packaging_id, b.barcode from jsonb_populate_recordset(null::hri.product_barcodes, p_snap->'barcodes') b
  on conflict do nothing;

  delete from hri.stock_levels where org_id = v_org;
  insert into hri.stock_levels (org_id, warehouse_id, product_id, qty)
  select v_org, (s->>'warehouse_id')::uuid, (s->>'product_id')::uuid, (s->>'qty')::numeric from jsonb_array_elements(p_snap->'stock') s
  on conflict do nothing;

  insert into hri.customers (id, org_id, name, phone, city, address, ice, price_level, credit_limit, balance, opening_due, is_active, created_at, lang)
  select c.id, v_org, c.name, c.phone, c.city, c.address, c.ice, c.price_level, c.credit_limit, c.balance, c.opening_due, c.is_active, c.created_at, c.lang
    from jsonb_populate_recordset(null::hri.customers, p_snap->'customers') c
  on conflict (id) do update set name = excluded.name, phone = excluded.phone, city = excluded.city, address = excluded.address, ice = excluded.ice,
         price_level = excluded.price_level, credit_limit = excluded.credit_limit, balance = excluded.balance, opening_due = excluded.opening_due,
         is_active = excluded.is_active, lang = excluded.lang;
  update hri.customers set is_active = false
   where org_id = v_org and is_active and id not in (select (x2->>'id')::uuid from jsonb_array_elements(p_snap->'customers') x2);

  -- The people, with their PINs as the main till keeps them (salted and stretched: never the PIN itself).
  for x in select * from jsonb_array_elements(coalesce(p_snap->'people', '[]'::jsonb)) loop
    insert into auth.users (id) values ((x->>'user_id')::uuid) on conflict (id) do nothing;
    insert into hri.profiles (user_id, full_name, lang) values ((x->>'user_id')::uuid, coalesce(x->>'full_name', ''), coalesce(x->>'lang', 'fr'))
    on conflict (user_id) do update set full_name = excluded.full_name, lang = excluded.lang;
    insert into hri.memberships (org_id, user_id, role, store_id, is_active, pin_salt, pin_hash)
    values (v_org, (x->>'user_id')::uuid, x->>'role', (x->>'store_id')::uuid, coalesce((x->>'is_active')::boolean, true), x->>'pin_salt', x->>'pin_hash')
    on conflict (org_id, user_id) do update set role = excluded.role, store_id = excluded.store_id, is_active = excluded.is_active,
           pin_salt = excluded.pin_salt, pin_hash = excluded.pin_hash,
           pin_failed = case when hri.memberships.pin_hash is distinct from excluded.pin_hash then 0 else hri.memberships.pin_failed end;
  end loop;
  update hri.memberships set is_active = false
   where org_id = v_org and is_active and user_id not in (select (x2->>'user_id')::uuid from jsonb_array_elements(p_snap->'people') x2);

  delete from hri.role_permissions where org_id = v_org;
  insert into hri.role_permissions (org_id, role, permission, allowed)
  select v_org, rp->>'role', rp->>'permission', (rp->>'allowed')::boolean from jsonb_array_elements(coalesce(p_snap->'role_permissions', '[]'::jsonb)) rp
   where exists (select 1 from hri.permissions where key = rp->>'permission')
  on conflict do nothing;

  -- The promotions, the loyalty settings and the cards' points, as the main till has them (a copy from an older
  -- main till, without them, changes nothing).
  perform hri.promo_take_copy(v_org, p_snap->'promo');

  -- What this annex sold that the main till has not recorded yet.
  update hri.stock_levels sl set qty = sl.qty - x2.q
    from (select r.warehouse_id, l.product_id, sum(l.unit_qty) as q
            from hri_local.mesh_outbox ob
            join hri.sales s on s.id = (ob.body->>'sale_id')::uuid and s.status = 'completed'
            join hri.registers r on r.id = s.register_id
            join hri.sale_lines l on l.sale_id = s.id
            join hri.products p on p.id = l.product_id and p.track_stock
           where ob.kind = 'sale' and ob.seq > v_done
           group by 1, 2) x2
   where sl.warehouse_id = x2.warehouse_id and sl.product_id = x2.product_id;
  update hri.customers c set balance = c.balance + x2.credit
    from (select s.customer_id, sum(s.credit_amount) as credit
            from hri_local.mesh_outbox ob join hri.sales s on s.id = (ob.body->>'sale_id')::uuid and s.status = 'completed'
           where ob.kind = 'sale' and ob.seq > v_done and s.customer_id is not null and s.credit_amount > 0
           group by 1) x2
   where c.id = x2.customer_id;
  update hri.customers c set points = c.points - x2.used + x2.earned
    from (select s.customer_id, sum(s.points_used - s.points_back_used) as used, sum(s.points_earned - s.points_back_earned) as earned
            from hri_local.mesh_outbox ob join hri.sales s on s.id = (ob.body->>'sale_id')::uuid and s.status = 'completed'
           where ob.kind = 'sale' and ob.seq > v_done and s.customer_id is not null and (s.points_used > 0 or s.points_earned > 0)
           group by 1) x2
   where c.id = x2.customer_id and jsonb_typeof(p_snap->'promo') = 'object';

  -- Letters the main till recorded need not be kept whole; their marks stay a month, so nothing is sent twice.
  update hri_local.mesh_outbox set body = jsonb_build_object('sale_id', body->>'sale_id') where seq <= v_done and body <> jsonb_build_object('sale_id', body->>'sale_id');
  delete from hri_local.mesh_outbox where seq <= v_done and made_at < now() - interval '35 days';

  perform hri_local.put('mesh_copy', jsonb_build_object('at', now(), 'done_seq', v_done, 'failed', coalesce((p_snap->>'failed')::integer, 0)));
  return jsonb_build_object('org_id', v_org, 'products', jsonb_array_length(coalesce(p_snap->'products', '[]'::jsonb)));
end $$;

-- What this annex did since its last look, in the order it happened: a day opened, sales, cash in and out, a day closed.
-- Each is put once in the outbox (its mark stays there after it was sent and recorded).
create or replace function hri_local.mesh_collect(p_org uuid) returns jsonb
language plpgsql as $$
declare v_n integer;
begin
  with ev as (
    select 'day_open' as kind, 'open:' || s.id as ref, s.opened_at as at, 1 as rank,
           jsonb_build_object('session_id', s.id, 'by', s.opened_by, 'float', s.opening_float, 'at', s.opened_at) as body
      from hri.cash_sessions s join hri.registers r on r.id = s.register_id and r.is_active
     where s.org_id = p_org and s.opened_at > now() - interval '30 days'
    union all
    select 'sale', 'sale:' || s.id, s.created_at, 2, hri_local.mesh_sale_letter(s.id)
      from hri.sales s where s.org_id = p_org and s.created_at > now() - interval '30 days'
    union all
    select 'cash', 'cash:' || m.id, m.created_at, 2,
           jsonb_build_object('kind', m.kind, 'amount', abs(m.amount), 'note', m.note, 'by', m.created_by, 'at', m.created_at)
      from hri.cash_movements m where m.org_id = p_org and m.kind in ('cash_in', 'cash_out') and m.created_at > now() - interval '30 days'
    union all
    select 'day_close', 'close:' || s.id, s.closed_at, 3,
           jsonb_build_object('session_id', s.id, 'by', s.closed_by, 'counted', s.counted_cash, 'note', s.note, 'at', s.closed_at, 'z_no', s.z_no,
                              'detail', s.count_detail, 'keep', s.kept_float)
      from hri.cash_sessions s where s.org_id = p_org and s.status = 'closed' and s.closed_at > now() - interval '30 days'
  ), fresh as (
    insert into hri_local.mesh_outbox (kind, ref, body, made_at)
    select e.kind, e.ref, e.body, e.at from ev e
     where not exists (select 1 from hri_local.mesh_outbox o where o.ref = e.ref)
     order by e.at, e.rank
    returning 1)
  select count(*) into v_n from fresh;
  return jsonb_build_object('added', v_n);
end $$;

-- An annex's sale as the main till records it: every line at the price charged here, the payments as they stay in
-- the drawer, the ticket's number and hour, who sold it and who approved it.
create or replace function hri_local.mesh_sale_letter(p_sale uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'sale_id', s.id, 'ticket_no', s.ticket_no, 'ticket_code', s.ticket_code, 'at', s.created_at, 'total', s.total, 'credit', s.credit_amount,
    'cashier', s.cashier_id, 'approver', s.approved_by,
    'sale', jsonb_build_object(
      'client_uuid', s.client_uuid, 'customer_id', s.customer_id, 'price_level', s.price_level, 'note', s.note,
      'points_used', nullif(s.points_used, 0),
      'discount', s.discount_total - coalesce((select sum(l.discount) from hri.sale_lines l where l.sale_id = s.id), 0),
      'lines', coalesce((select jsonb_agg(case when l.product_id is null then
                   jsonb_build_object('misc', jsonb_build_object('name', l.label, 'price', l.unit_price, 'vat_rate', l.vat_rate, 'code', l.misc_code),
                                      'qty', l.qty, 'discount', l.discount)
                 else jsonb_strip_nulls(jsonb_build_object('product_id', l.product_id, 'packaging_id', l.packaging_id, 'qty', l.qty,
                                      'unit_price', l.unit_price, 'discount', l.discount, 'price_level', l.price_level,
                                      'promo_id', l.promo_id, 'promo_free', case when l.promo_id is not null then l.promo_free end)) end order by l.line_no)
                 from hri.sale_lines l where l.sale_id = s.id), '[]'::jsonb),
      'payments', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('method', sp.method, 'amount', sp.amount, 'reference', sp.reference,
                     'cheque', case when sp.cheque_id is not null then (select jsonb_build_object('number', c.number, 'bank', c.bank, 'due_date', c.due_date)
                                                                     from hri.cheques c where c.id = sp.cheque_id) end)))
                 from hri.sale_payments sp where sp.sale_id = s.id), '[]'::jsonb)))
  from hri.sales s where s.id = p_sale
$$;

-- A phone's count: lines of (product, stock room, quantity counted), for the main till's count being done.
-- Counting from a phone is for the owner and the gérants; a cashier checks prices only.
create or replace function hri_local.mesh_phone_count(p_org uuid, p_id uuid, p_lines jsonb) returns jsonb
language plpgsql as $$
declare v_m hri.memberships := hri.require(p_org, 'stock.count', true); v_n integer;
begin
  if v_m.role not in ('owner', 'gerant') then perform hri.fail('mesh_not_allowed'); end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 500 then
    perform hri.fail('bad_value', jsonb_build_object('field', 'lines'));
  end if;
  select count(*) into v_n from jsonb_array_elements(p_lines) l
   where not exists (select 1 from hri.products p where p.id = (l->>'product_id')::uuid and p.org_id = p_org)
      or not exists (select 1 from hri.warehouses w where w.id = (l->>'warehouse_id')::uuid and w.org_id = p_org)
      or coalesce((l->>'counted_qty')::numeric, -1) < 0;
  if v_n > 0 then perform hri.fail('bad_value', jsonb_build_object('field', 'lines')); end if;
  insert into hri_local.mesh_outbox (kind, ref, body)
  values ('count', 'count:' || p_id, jsonb_build_object('by', v_m.user_id, 'at', now(),
          'lines', (select jsonb_agg(jsonb_build_object('product_id', l->>'product_id', 'warehouse_id', l->>'warehouse_id',
                                                        'counted_qty', round((l->>'counted_qty')::numeric, 3))) from jsonb_array_elements(p_lines) l)))
  on conflict (ref) do nothing;
  return jsonb_build_object('ok', true);
end $$;

-- What the device keeps for its main till: letters to send, and the last copy's facts.
create or replace function hri_local.mesh_pending() returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'letters', coalesce((select jsonb_agg(jsonb_build_object('seq', o.seq, 'kind', o.kind, 'at', o.made_at, 'body', o.body) order by o.seq)
                 from (select * from hri_local.mesh_outbox
                        where seq > coalesce((hri_local.get('mesh_copy')->>'done_seq')::bigint, 0)
                          and (sent_at is null or sent_at < now() - interval '6 hours')
                        order by seq limit 100) o), '[]'::jsonb),
    'waiting', (select count(*) from hri_local.mesh_outbox where seq > coalesce((hri_local.get('mesh_copy')->>'done_seq')::bigint, 0)),
    'waiting_sales', (select count(*) from hri_local.mesh_outbox where kind = 'sale' and seq > coalesce((hri_local.get('mesh_copy')->>'done_seq')::bigint, 0)),
    'waiting_since', (select min(made_at) from hri_local.mesh_outbox where seq > coalesce((hri_local.get('mesh_copy')->>'done_seq')::bigint, 0)),
    'copy', hri_local.get('mesh_copy'))
$$;

create or replace function hri_local.mesh_sent(p_seqs jsonb) returns void
language sql as $$
  update hri_local.mesh_outbox set sent_at = now() where seq in (select (x #>> '{}')::bigint from jsonb_array_elements(coalesce(p_seqs, '[]'::jsonb)) x)
$$;

revoke all on all tables in schema hri_local from public, anon, authenticated;
revoke execute on all functions in schema hri_local from public, anon, authenticated;
