-- HRI on the shop's own computer: what only the installed program needs.
--
-- Loaded by the local driver after the shared migrations. NEVER run this file on Supabase.
-- Everything lives in the schema hri_local, which the app's roles (anon, authenticated)
-- cannot reach: the program calls these functions itself, as the owner of its own database,
-- after it has checked what must be checked outside SQL (a licence code's signature, a
-- backup file). Where a rule depends on who is asking, the function asks hri.require,
-- so the rights are the same as everywhere else.
--
-- This file is run again each time it changes, so every statement must bear repeating.

create schema if not exists hri_local;
revoke all on schema hri_local from public;

-- Which schema files this database has had (the driver creates this table first; kept here for the record).
create table if not exists hri_local.migrations (
  name        text primary key,
  checksum    text not null,
  repeatable  boolean not null default false,
  applied_at  timestamptz not null default now()
);

-- Small facts about this installation: the licence code in use, the list of stopped
-- licences last seen, the latest instant the clock showed, the last backup.
create table if not exists hri_local.meta (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);

create or replace function hri_local.put(p_key text, p_value jsonb) returns void
language sql as $$
  insert into hri_local.meta (key, value) values (p_key, p_value)
  on conflict (key) do update set value = excluded.value, updated_at = now()
$$;

create or replace function hri_local.get(p_key text) returns jsonb
language sql stable as $$
  select value from hri_local.meta where key = p_key
$$;

create or replace function hri_local.forget(p_key text) returns void
language sql as $$
  delete from hri_local.meta where key = p_key
$$;

-- ───────────────────────── The shop on this computer ─────────────────────────
-- One installation holds one shop.
create or replace function hri_local.shop() returns jsonb
language sql stable as $$
  select jsonb_build_object('id', o.id, 'name', o.name, 'city', o.city)
    from hri.organizations o order by o.created_at limit 1
$$;

-- First start: the shop, its first place and till (through the shared function), its owner
-- with a PIN, and a trial of the length the seller's settings file gives.
create or replace function hri_local.create_shop(p_name text, p_city text, p_phone text, p_owner text, p_pin text, p_trial_days integer default 14)
returns jsonb language plpgsql as $$
declare
  v_user uuid;
  v_org  uuid;
  v_r    jsonb;
  v_days integer := least(greatest(coalesce(p_trial_days, 14), 1), 90);
begin
  if exists (select 1 from hri.organizations) then perform hri.fail('shop_exists'); end if;
  if length(trim(coalesce(p_name, ''))) < 2 or length(trim(coalesce(p_owner, ''))) < 2 then perform hri.fail('name_required'); end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4,6}$' then perform hri.fail('bad_pin'); end if;

  insert into auth.users default values returning id into v_user;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user)::text, true);
  v_r := public.create_organization(p_name => trim(p_name), p_city => nullif(trim(coalesce(p_city, '')), ''), p_owner_name => trim(p_owner));
  v_org := (v_r->>'org_id')::uuid;
  update hri.organizations
     set trial_ends_at = now() + make_interval(days => v_days), phone = nullif(trim(coalesce(p_phone, '')), '')
   where id = v_org;
  perform public.set_my_pin(v_org, p_pin);
  return v_r || jsonb_build_object('user_id', v_user, 'trial_days', v_days);
end $$;

-- What the program reads at start and after each change it makes here.
create or replace function hri_local.summary(p_org uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'shop', (select jsonb_build_object(
               'id', o.id, 'name', o.name, 'city', o.city, 'status', o.status,
               'licence_id', o.licence_id, 'licence_kind', o.licence_kind,
               'state', hri.licence_state(o.id), 'backup_part', hri.has_module(o.id, 'backup'))
               from hri.organizations o where o.id = p_org),
    'licence', hri_local.get('licence'),
    'stopped', hri_local.get('stopped'),
    'stop_list', hri_local.get('stop_list'),
    'clock', hri_local.get('clock'),
    'last_backup', hri_local.get('last_backup'),
    'auto_backup', hri_local.get('auto_backup'),
    'idle_minutes', coalesce((hri_local.get('idle_minutes'))::integer, 30),
    'counts', jsonb_build_object(
      'sales', (select count(*) from hri.sales where org_id = p_org),
      'products', (select count(*) from hri.products where org_id = p_org),
      'customers', (select count(*) from hri.customers where org_id = p_org),
      'people', (select count(*) from hri.memberships where org_id = p_org and is_active)),
    'migrations', (select coalesce(jsonb_agg(m.name order by m.name), '[]'::jsonb) from hri_local.migrations m where not m.repeatable))
$$;

-- A step of the program itself (a backup, a restore) that only some people may ask for.
create or replace function hri_local.guard(p_org uuid, p_permission text) returns jsonb
language plpgsql stable as $$
begin
  perform hri.require(p_org, p_permission);
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── Signing in with a PIN ─────────────────────────
-- The names on the sign-in screen.
create or replace function hri_local.people(p_org uuid) returns jsonb
language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', m.user_id,
           'full_name', coalesce(nullif(p.full_name, ''), u.email, '—'),
           'role', m.role,
           'has_pin', m.pin_hash is not null,
           'locked_until', case when m.pin_locked_until > now() then m.pin_locked_until end)
           order by case m.role when 'owner' then 1 when 'gerant' then 2 else 3 end, p.full_name), '[]'::jsonb)
    from hri.memberships m
    join auth.users u on u.id = m.user_id
    left join hri.profiles p on p.user_id = m.user_id
   where m.org_id = p_org and m.is_active
$$;

-- Checks a person's PIN. The rule is the one of approvals at the till, on the same
-- counters: the fifth wrong PIN locks that person's PIN for fifteen minutes.
-- A wrong PIN is an answer, not an error, so that the failed try is kept.
create or replace function hri_local.sign_in(p_org uuid, p_user uuid, p_pin text) returns jsonb
language plpgsql as $$
declare
  v_a    hri.memberships;
  v_left integer;
begin
  select * into v_a from hri.memberships where org_id = p_org and user_id = p_user for update;
  if not found or not v_a.is_active then
    return jsonb_build_object('ok', false, 'reason', 'paused');
  end if;
  if v_a.pin_hash is null then
    return jsonb_build_object('ok', false, 'reason', 'no_pin');
  end if;
  if v_a.pin_locked_until is not null and v_a.pin_locked_until > now() then
    return jsonb_build_object('ok', false, 'reason', 'locked', 'until', v_a.pin_locked_until);
  end if;

  if v_a.pin_hash <> hri.pin_hash(v_a.pin_salt, coalesce(p_pin, '')) then
    v_left := 4 - v_a.pin_failed;
    update hri.memberships
       set pin_failed = case when v_left <= 0 then 0 else pin_failed + 1 end,
           pin_locked_until = case when v_left <= 0 then now() + interval '15 minutes' else null end
     where id = v_a.id;
    if v_left <= 0 then
      perform hri.audit(p_org, 'signin.locked', 'membership', v_a.id, jsonb_build_object('user', p_user));
      return jsonb_build_object('ok', false, 'reason', 'locked', 'until', now() + interval '15 minutes');
    end if;
    return jsonb_build_object('ok', false, 'reason', 'wrong_pin', 'attempts_left', v_left);
  end if;

  update hri.memberships set pin_failed = 0, pin_locked_until = null where id = v_a.id;
  return jsonb_build_object('ok', true, 'role', v_a.role);
end $$;

-- ───────────────────────── People, without e-mail ─────────────────────────
-- A manager adds someone by name, role and PIN. Who may add whom follows the shared rules:
-- team.manage_cashiers for a caissier, team.manage_all for a gérant; nobody adds an owner.
create or replace function hri_local.add_person(p_org uuid, p_name text, p_role text, p_pin text) returns jsonb
language plpgsql as $$
declare
  v_m    hri.memberships;
  v_user uuid;
  v_id   uuid;
  v_salt text := gen_random_uuid()::text;
  v_name text := trim(coalesce(p_name, ''));
begin
  if p_role is null or p_role not in ('gerant', 'caissier') then perform hri.fail('bad_role'); end if;
  v_m := hri.require(p_org, case when p_role = 'gerant' then 'team.manage_all' else 'team.manage_cashiers' end, true);
  if length(v_name) < 2 then perform hri.fail('name_required'); end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4,6}$' then perform hri.fail('bad_pin'); end if;
  -- Two identical names on the sign-in screen could not be told apart.
  if exists (select 1 from hri.memberships m join hri.profiles p on p.user_id = m.user_id
              where m.org_id = p_org and lower(p.full_name) = lower(v_name)) then
    perform hri.fail('name_taken', jsonb_build_object('name', v_name));
  end if;

  insert into auth.users default values returning id into v_user;
  insert into hri.profiles (user_id, full_name, lang)
  values (v_user, v_name, (select default_lang from hri.organizations where id = p_org));
  insert into hri.memberships (org_id, user_id, role, pin_salt, pin_hash, created_by)
  values (p_org, v_user, p_role, v_salt, hri.pin_hash(v_salt, p_pin), v_m.user_id)
  returning id into v_id;
  perform hri.audit(p_org, 'team.person_added', 'membership', v_id, jsonb_build_object('user', v_user, 'name', v_name, 'role', p_role));
  return jsonb_build_object('user_id', v_user);
end $$;

-- A manager gives someone a new PIN (and lifts any lock). Same rule as the shared reset.
create or replace function hri_local.set_member_pin(p_org uuid, p_user uuid, p_pin text) returns jsonb
language plpgsql as $$
declare
  v_t    hri.memberships := hri.manage_target(p_org, p_user);
  v_salt text := gen_random_uuid()::text;
begin
  if coalesce(p_pin, '') !~ '^[0-9]{4,6}$' then perform hri.fail('bad_pin'); end if;
  update hri.memberships
     set pin_salt = v_salt, pin_hash = hri.pin_hash(v_salt, p_pin), pin_failed = 0, pin_locked_until = null
   where id = v_t.id;
  perform hri.audit(p_org, 'team.pin_reset', 'membership', v_t.id, jsonb_build_object('user', p_user));
  return jsonb_build_object('ok', true);
end $$;

-- After how many idle minutes the screen asks for the PIN again (0 = never).
create or replace function hri_local.set_idle(p_org uuid, p_minutes integer) returns jsonb
language plpgsql as $$
begin
  perform hri.require(p_org, 'team.manage_all');
  if p_minutes is null or p_minutes < 0 or p_minutes > 480 then perform hri.fail('bad_value', jsonb_build_object('field', 'idle_minutes')); end if;
  perform hri_local.put('idle_minutes', to_jsonb(p_minutes));
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── Licence ─────────────────────────
-- Saves a licence code whose signature, computer and date the program has just checked.
-- Asked by the owner from the settings; or, with nobody signed in, by an owner who forgot
-- their PIN and proves who they are with the shop's licence code (p_owner_pin is the new PIN).
create or replace function hri_local.apply_licence(p_org uuid, p_code text, p_licence jsonb, p_owner_pin text default null) returns jsonb
language plpgsql as $$
declare
  v_r     jsonb;
  v_owner uuid;
  v_salt  text := gen_random_uuid()::text;
begin
  if auth.uid() is not null then
    perform hri.require(p_org, 'org.manage');
  elsif p_owner_pin is null then
    perform hri.fail('not_signed_in');
  end if;
  if p_owner_pin is not null and p_owner_pin !~ '^[0-9]{4,6}$' then perform hri.fail('bad_pin'); end if;

  v_r := hri.apply_licence(p_org, p_licence);
  perform hri_local.put('licence', jsonb_build_object('code', p_code, 'licence', p_licence, 'applied_at', now()));
  perform hri_local.forget('stopped');

  if auth.uid() is null then
    update hri.memberships
       set pin_salt = v_salt, pin_hash = hri.pin_hash(v_salt, p_owner_pin), pin_failed = 0, pin_locked_until = null
     where org_id = p_org and role = 'owner'
    returning id into v_owner;
    perform hri.audit(p_org, 'signin.owner_pin_reset', 'membership', v_owner, jsonb_build_object('licence', p_licence->>'id'));
  end if;
  return v_r;
end $$;

-- The seller's list of stopped licences said this shop's licence is stopped, or no longer is.
-- Only a stop that came from a list is lifted when a later list no longer names the licence.
create or replace function hri_local.set_stopped(p_org uuid, p_stopped boolean, p_serial integer, p_reason text default null) returns jsonb
language plpgsql as $$
declare
  v_o   hri.organizations;
  v_was jsonb := hri_local.get('stopped');
begin
  select * into v_o from hri.organizations where id = p_org for update;
  if not found then return jsonb_build_object('changed', false); end if;
  if p_stopped then
    if v_o.status <> 'suspended' or v_was is null then
      update hri.organizations set status = 'suspended' where id = p_org;
      perform hri_local.put('stopped', jsonb_build_object('serial', p_serial, 'reason', p_reason, 'licence_id', v_o.licence_id, 'at', now()));
      perform hri.audit(p_org, 'licence.suspended', 'organization', p_org, jsonb_build_object('id', v_o.licence_id, 'serial', p_serial, 'reason', p_reason));
      return jsonb_build_object('changed', true, 'state', hri.licence_state(p_org));
    end if;
  elsif v_was is not null then
    update hri.organizations set status = case when licence_kind = 'trial' then 'trial' else 'active' end where id = p_org;
    perform hri_local.forget('stopped');
    perform hri.audit(p_org, 'licence.restored', 'organization', p_org, jsonb_build_object('id', v_o.licence_id, 'serial', p_serial));
    return jsonb_build_object('changed', true, 'state', hri.licence_state(p_org));
  end if;
  return jsonb_build_object('changed', false, 'state', hri.licence_state(p_org));
end $$;

-- ───────────────────────── Nobody else in here ─────────────────────────
revoke all on all tables in schema hri_local from public, anon, authenticated;
revoke execute on all functions in schema hri_local from public, anon, authenticated;
