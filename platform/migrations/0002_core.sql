-- HRI back office · 02 · Who may do what, sign-in, settings, the signing key
-- Every function of the API is called bo_*, takes the signed-in account first,
-- answers in jsonb, refuses with a code (bo_…) and writes a journal line when it changes something.

-- A refusal the screen can explain: message "bo:<code>", details as json.
create function platform.fail(p_code text, p_detail jsonb default '{}'::jsonb) returns void
language plpgsql as $$
begin
  raise exception using errcode = 'P0001', message = 'bo:' || p_code, detail = coalesce(p_detail, '{}'::jsonb)::text;
end $$;

-- The day and the instant, as the seller's computer sees them (tests set them).
create function platform.now() returns timestamptz language sql stable as $$
  select coalesce(nullif(current_setting('platform.now', true), '')::timestamptz, now())
$$;
create function platform.today() returns date language sql stable as $$
  select coalesce(nullif(current_setting('platform.today', true), '')::date, platform.now()::date)
$$;

-- What each role may do. The owner may do everything.
create function platform.can(p_role text, p_right text) returns boolean language sql immutable as $$
  select case p_role
    when 'owner' then true
    when 'sales' then p_right in ('clients.read', 'clients.write', 'contract', 'payments', 'licences', 'money', 'analytics', 'backups.read')
    when 'support' then p_right in ('clients.read', 'clients.write', 'backups.read', 'backups.write', 'backups.open')
    else false end
$$;
create function platform.rights_of(p_role text) returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(r), '[]'::jsonb) from unnest(array[
    'clients.read', 'clients.write', 'contract', 'payments', 'payments.void', 'licences', 'money', 'analytics',
    'backups.read', 'backups.write', 'backups.open', 'accounts', 'key', 'stoplist', 'settings', 'export', 'demo', 'journal'
  ]) r where platform.can(p_role, r)
$$;

-- The signed-in account, or a refusal.
create function platform.actor(p_actor uuid, p_right text default null) returns platform.accounts
language plpgsql as $$
declare a platform.accounts;
begin
  select * into a from platform.accounts where id = p_actor;
  if a.id is null or not a.is_active then perform platform.fail('bo_not_signed_in'); end if;
  if p_right is not null and not platform.can(a.role, p_right) then
    perform platform.fail('bo_not_allowed', jsonb_build_object('right', p_right));
  end if;
  return a;
end $$;

create function platform.log(a platform.accounts, p_action text, p_client uuid default null, p_data jsonb default null) returns void
language sql as $$
  insert into platform.journal (at, actor_id, actor_name, action, client_id, client_name, data)
  values (platform.now(), a.id, a.name, p_action, p_client, (select shop_name from platform.clients where id = p_client), p_data)
$$;

create function platform.clean(p text) returns text language sql immutable as $$
  select nullif(trim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')), '')
$$;

-- ── First start and sign-in ───────────────────────────────────────────────────────────────

create function public.bo_state() returns jsonb language sql stable as $$
  select jsonb_build_object(
    'has_owner', exists (select 1 from platform.accounts where role = 'owner'),
    'has_key', exists (select 1 from platform.signing_keys where is_active),
    'demo_key', coalesce((select is_demo from platform.signing_keys where is_active), false),
    'demo_loaded', (select demo_loaded from platform.settings),
    'clients', (select count(*) from platform.clients))
$$;

create function platform.check_secret(p_salt text, p_iterations integer, p_hash text) returns void
language plpgsql as $$
begin
  if coalesce(p_salt, '') !~ '^[0-9a-f]{32}$' or coalesce(p_hash, '') !~ '^[0-9a-f]{64}$' or coalesce(p_iterations, 0) < 1000 then
    perform platform.fail('bo_secret_wrong');
  end if;
end $$;
create function platform.stored(p_hash text) returns text language sql immutable as $$
  select encode(sha256(convert_to(p_hash, 'UTF8')), 'hex')
$$;

create function public.bo_setup_owner(p_name text, p_email text, p_salt text, p_iterations integer, p_hash text) returns jsonb
language plpgsql as $$
declare a platform.accounts;
begin
  if exists (select 1 from platform.accounts) then perform platform.fail('bo_already_set_up'); end if;
  if length(coalesce(platform.clean(p_name), '')) < 2 then perform platform.fail('bo_name_needed'); end if;
  if position('@' in coalesce(p_email, '')) < 2 then perform platform.fail('bo_email_wrong'); end if;
  perform platform.check_secret(p_salt, p_iterations, p_hash);
  insert into platform.accounts (name, email, role, salt, iterations, pass_hash, last_sign_in)
  values (platform.clean(p_name), lower(trim(p_email)), 'owner', p_salt, p_iterations, platform.stored(p_hash), platform.now())
  returning * into a;
  update platform.settings set seller_name = coalesce(seller_name, a.name), seller_email = coalesce(seller_email, a.email);
  perform platform.log(a, 'account.first');
  return jsonb_build_object('id', a.id, 'name', a.name, 'role', a.role);
end $$;

-- The salt to mix with the passphrase before sign-in. An unknown address gets a made-up one, so nothing is revealed.
create function public.bo_sign_in_start(p_email text) returns jsonb language sql stable as $$
  select coalesce(
    (select jsonb_build_object('salt', salt, 'iterations', iterations) from platform.accounts where lower(email) = lower(trim(p_email))),
    jsonb_build_object('salt', md5('hri' || lower(trim(coalesce(p_email, '')))),
                       'iterations', coalesce((select iterations from platform.accounts where role = 'owner'), 210000)))
$$;

-- Never raises for a wrong passphrase: the count of wrong tries must be kept.
create function public.bo_sign_in(p_email text, p_hash text) returns jsonb
language plpgsql as $$
declare a platform.accounts; v_left integer;
begin
  select * into a from platform.accounts where lower(email) = lower(trim(coalesce(p_email, '')));
  if a.id is null then return jsonb_build_object('ok', false, 'code', 'bo_wrong_passphrase'); end if;
  if not a.is_active then return jsonb_build_object('ok', false, 'code', 'bo_account_off'); end if;
  if a.locked_until is not null and a.locked_until > platform.now() then
    return jsonb_build_object('ok', false, 'code', 'bo_locked',
      'minutes', greatest(1, ceil(extract(epoch from a.locked_until - platform.now()) / 60)::integer));
  end if;
  if a.pass_hash is distinct from platform.stored(coalesce(p_hash, '')) then
    if a.failed + 1 >= 5 then
      update platform.accounts set failed = 0, locked_until = platform.now() + interval '15 minutes' where id = a.id;
      perform platform.log(a, 'account.locked');
      return jsonb_build_object('ok', false, 'code', 'bo_locked', 'minutes', 15);
    end if;
    update platform.accounts set failed = failed + 1 where id = a.id returning 5 - failed into v_left;
    return jsonb_build_object('ok', false, 'code', 'bo_wrong_passphrase', 'left', v_left);
  end if;
  update platform.accounts set failed = 0, locked_until = null, last_sign_in = platform.now() where id = a.id;
  perform platform.log(a, 'account.signed_in');
  return jsonb_build_object('ok', true, 'id', a.id, 'name', a.name, 'role', a.role);
end $$;

create function public.bo_me(p_actor uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; s platform.settings; k platform.signing_keys;
begin
  a := platform.actor(p_actor);
  select * into s from platform.settings;
  select * into k from platform.signing_keys where is_active;
  return jsonb_build_object(
    'id', a.id, 'name', a.name, 'email', a.email, 'role', a.role, 'rights', platform.rights_of(a.role),
    'auto_lock_minutes', s.auto_lock_minutes,
    'has_key', k.public_key is not null, 'demo_key', coalesce(k.is_demo, false),
    'demo_loaded', s.demo_loaded,
    'seller', jsonb_build_object('name', s.seller_name, 'phone', s.seller_phone, 'whatsapp', s.seller_whatsapp, 'email', s.seller_email),
    'export_due', a.role = 'owner' and exists (select 1 from platform.clients)
                  and (s.last_export_at is null or s.last_export_at < platform.now() - interval '7 days'),
    'last_export_at', s.last_export_at);
end $$;

-- ── Accounts (the owner only) ─────────────────────────────────────────────────────────────

create function public.bo_accounts(p_actor uuid) returns jsonb
language plpgsql as $$
begin
  perform platform.actor(p_actor, 'accounts');
  return jsonb_build_object('accounts', coalesce((
    select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'email', email, 'role', role, 'is_active', is_active,
        'locked', locked_until is not null and locked_until > platform.now(), 'last_sign_in', last_sign_in, 'created_at', created_at)
      order by (role = 'owner') desc, name)
    from platform.accounts), '[]'::jsonb));
end $$;

-- p_account: {id?, name, email, role, is_active, salt?, iterations?, hash?}. A new account needs a passphrase;
-- giving one for an existing account replaces it (the owner helps someone who forgot).
create function public.bo_account_save(p_actor uuid, p_account jsonb) returns jsonb
language plpgsql as $$
declare a platform.accounts; t platform.accounts; v_id uuid := nullif(p_account->>'id', '')::uuid;
  v_name text := platform.clean(p_account->>'name'); v_email text := lower(trim(coalesce(p_account->>'email', '')));
  v_role text := p_account->>'role'; v_active boolean := coalesce((p_account->>'is_active')::boolean, true);
  v_new_secret boolean := coalesce(p_account->>'hash', '') <> '';
begin
  a := platform.actor(p_actor, 'accounts');
  if length(coalesce(v_name, '')) < 2 then perform platform.fail('bo_name_needed'); end if;
  if position('@' in v_email) < 2 then perform platform.fail('bo_email_wrong'); end if;
  if exists (select 1 from platform.accounts where lower(email) = v_email and id is distinct from v_id) then
    perform platform.fail('bo_email_taken', jsonb_build_object('email', v_email));
  end if;
  if v_new_secret then
    perform platform.check_secret(p_account->>'salt', (p_account->>'iterations')::integer, p_account->>'hash');
  end if;
  if v_id is null then
    if coalesce(v_role, '') not in ('sales', 'support') then perform platform.fail('bo_role_wrong'); end if;
    if not v_new_secret then perform platform.fail('bo_secret_wrong'); end if;
    insert into platform.accounts (name, email, role, salt, iterations, pass_hash, is_active)
    values (v_name, v_email, v_role, p_account->>'salt', (p_account->>'iterations')::integer, platform.stored(p_account->>'hash'), v_active)
    returning * into t;
    perform platform.log(a, 'account.added', null, jsonb_build_object('name', t.name, 'role', t.role));
  else
    select * into t from platform.accounts where id = v_id;
    if t.id is null then perform platform.fail('bo_not_found'); end if;
    if t.role = 'owner' then
      if coalesce(v_role, 'owner') <> 'owner' or not v_active then perform platform.fail('bo_owner_stays'); end if;
      v_role := 'owner';
    elsif coalesce(v_role, '') not in ('sales', 'support') then
      perform platform.fail('bo_role_wrong');
    end if;
    update platform.accounts set name = v_name, email = v_email, role = v_role, is_active = v_active,
      salt = case when v_new_secret then p_account->>'salt' else salt end,
      iterations = case when v_new_secret then (p_account->>'iterations')::integer else iterations end,
      pass_hash = case when v_new_secret then platform.stored(p_account->>'hash') else pass_hash end,
      failed = case when v_new_secret then 0 else failed end,
      locked_until = case when v_new_secret then null else locked_until end
    where id = v_id;
    perform platform.log(a, case when v_new_secret then 'account.passphrase_reset' else 'account.changed' end, null,
      jsonb_build_object('name', v_name, 'role', v_role, 'is_active', v_active));
    t.id := v_id;
  end if;
  return jsonb_build_object('id', t.id);
end $$;

create function public.bo_account_unlock(p_actor uuid, p_id uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; v_name text;
begin
  a := platform.actor(p_actor, 'accounts');
  update platform.accounts set failed = 0, locked_until = null where id = p_id returning name into v_name;
  if v_name is null then perform platform.fail('bo_not_found'); end if;
  perform platform.log(a, 'account.unlocked', null, jsonb_build_object('name', v_name));
  return jsonb_build_object('ok', true);
end $$;

-- One's own passphrase: the old one must be right.
create function public.bo_change_passphrase(p_actor uuid, p_old_hash text, p_salt text, p_iterations integer, p_hash text) returns jsonb
language plpgsql as $$
declare a platform.accounts;
begin
  a := platform.actor(p_actor);
  if a.pass_hash is distinct from platform.stored(coalesce(p_old_hash, '')) then perform platform.fail('bo_old_passphrase_wrong'); end if;
  perform platform.check_secret(p_salt, p_iterations, p_hash);
  update platform.accounts set salt = p_salt, iterations = p_iterations, pass_hash = platform.stored(p_hash) where id = a.id;
  perform platform.log(a, 'account.passphrase_changed');
  return jsonb_build_object('ok', true);
end $$;

-- ── Settings ──────────────────────────────────────────────────────────────────────────────

create function public.bo_settings(p_actor uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; s platform.settings; k platform.signing_keys;
begin
  a := platform.actor(p_actor);
  select * into s from platform.settings;
  select * into k from platform.signing_keys where is_active;
  return jsonb_build_object(
    'seller_name', s.seller_name, 'seller_phone', s.seller_phone, 'seller_whatsapp', s.seller_whatsapp, 'seller_email', s.seller_email,
    'trial_days', s.trial_days, 'auto_lock_minutes', s.auto_lock_minutes, 'keep_backups', s.keep_backups,
    'status_serial', s.status_serial, 'status_dirty', s.status_dirty, 'last_export_at', s.last_export_at, 'demo_loaded', s.demo_loaded,
    'key', case when k.public_key is null then null else jsonb_build_object('public_key', k.public_key, 'is_demo', k.is_demo, 'created_at', k.created_at) end,
    'old_keys', coalesce((select jsonb_agg(jsonb_build_object('public_key', public_key, 'is_demo', is_demo, 'created_at', created_at) order by created_at desc)
                          from platform.signing_keys where not is_active), '[]'::jsonb));
end $$;

create function public.bo_settings_save(p_actor uuid, p_settings jsonb) returns jsonb
language plpgsql as $$
declare a platform.accounts;
  v_trial integer := coalesce((p_settings->>'trial_days')::integer, 14);
  v_lock integer := coalesce((p_settings->>'auto_lock_minutes')::integer, 15);
  v_keep integer := coalesce((p_settings->>'keep_backups')::integer, 5);
begin
  a := platform.actor(p_actor, 'settings');
  if v_trial not between 1 and 90 then perform platform.fail('bo_number_wrong', jsonb_build_object('min', 1, 'max', 90)); end if;
  if v_lock not between 1 and 240 then perform platform.fail('bo_number_wrong', jsonb_build_object('min', 1, 'max', 240)); end if;
  if v_keep not between 1 and 50 then perform platform.fail('bo_number_wrong', jsonb_build_object('min', 1, 'max', 50)); end if;
  update platform.settings set
    seller_name = platform.clean(p_settings->>'seller_name'), seller_phone = platform.clean(p_settings->>'seller_phone'),
    seller_whatsapp = platform.clean(p_settings->>'seller_whatsapp'), seller_email = platform.clean(p_settings->>'seller_email'),
    trial_days = v_trial, auto_lock_minutes = v_lock, keep_backups = v_keep;
  perform platform.log(a, 'settings.changed');
  return jsonb_build_object('ok', true);
end $$;

-- ── The signing key ───────────────────────────────────────────────────────────────────────

-- Keeps the public half and the private half inside its passphrase box. A new key retires the one before:
-- shops that only know the old public key will refuse codes signed with the new one.
create function public.bo_key_save(p_actor uuid, p_public_key text, p_sealed jsonb, p_is_demo boolean default false) returns jsonb
language plpgsql as $$
declare a platform.accounts; v_old text;
begin
  a := platform.actor(p_actor, 'key');
  if coalesce(p_public_key, '') !~ '^[A-Za-z0-9_-]{40,200}$' then perform platform.fail('bo_key_wrong'); end if;
  if not coalesce(p_is_demo, false) and (p_sealed is null or p_sealed->>'box' is null or p_sealed->>'data' is null) then
    perform platform.fail('bo_key_wrong');
  end if;
  select public_key into v_old from platform.signing_keys where is_active;
  update platform.signing_keys set is_active = false where is_active;
  insert into platform.signing_keys (public_key, sealed, is_demo, is_active, created_by)
  values (p_public_key, case when coalesce(p_is_demo, false) then null else p_sealed end, coalesce(p_is_demo, false), true, a.id)
  on conflict (public_key) do update set is_active = true, sealed = excluded.sealed, is_demo = excluded.is_demo;
  perform platform.log(a, case when v_old is null then 'key.made' when v_old = p_public_key then 'key.resealed' else 'key.replaced' end, null,
    jsonb_build_object('demo', coalesce(p_is_demo, false)));
  return jsonb_build_object('public_key', p_public_key, 'replaced', v_old is not null and v_old <> p_public_key);
end $$;

-- The sealed box, for whoever may sign (it opens only with the signing passphrase).
create function public.bo_key_get(p_actor uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; k platform.signing_keys;
begin
  a := platform.actor(p_actor);
  if not (platform.can(a.role, 'licences') or platform.can(a.role, 'key')) then
    perform platform.fail('bo_not_allowed', jsonb_build_object('right', 'licences'));
  end if;
  select * into k from platform.signing_keys where is_active;
  if k.public_key is null then perform platform.fail('bo_no_key'); end if;
  return jsonb_build_object('public_key', k.public_key, 'sealed', k.sealed, 'is_demo', k.is_demo);
end $$;

create function public.bo_export_done(p_actor uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts;
begin
  a := platform.actor(p_actor, 'export');
  update platform.settings set last_export_at = platform.now();
  perform platform.log(a, 'export.made');
  return jsonb_build_object('ok', true);
end $$;

-- ── The journal (the owner reads all of it) ───────────────────────────────────────────────

create function public.bo_journal(p_actor uuid, p_filter jsonb default '{}'::jsonb) returns jsonb
language plpgsql as $$
declare v_q text := lower(coalesce(platform.clean(p_filter->>'q'), ''));
  v_limit integer := least(greatest(coalesce((p_filter->>'limit')::integer, 200), 1), 1000);
  v_before bigint := nullif(p_filter->>'before', '')::bigint;
  v_family text := nullif(p_filter->>'family', '');
begin
  perform platform.actor(p_actor, 'journal');
  return jsonb_build_object(
    'total', (select count(*) from platform.journal),
    'lines', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.id desc) from (
        select id, at, actor_name, action, client_id, client_name, data from platform.journal j
        where (v_before is null or j.id < v_before)
          and (v_family is null or split_part(j.action, '.', 1) = v_family)
          and (v_q = '' or lower(coalesce(j.client_name, '') || ' ' || coalesce(j.actor_name, '')) like '%' || v_q || '%')
        order by j.id desc limit v_limit) x), '[]'::jsonb));
end $$;
