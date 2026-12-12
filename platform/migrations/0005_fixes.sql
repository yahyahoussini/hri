-- HRI back office · 05 · Fixes after the security review
-- 1. A client's backup file leaves the back office (opened, downloaded or handed back) only with his
--    recorded agreement, and each time writes a journal line.
-- 2. Only the owner signs: drafting and saving a code, and fetching the sealed signing key, need the right
--    'licences.sign', which only the owner has. Sales still sees a client's licences and prepares contracts.
-- 3. Passphrase hashes: at least 310 000 rounds of PBKDF2-SHA256 for every new or changed passphrase.
--    Accounts saved earlier with fewer rounds still sign in; the screen then saves a stronger hash.
-- 4. The public keys this back office ever used (not the public demonstration key), newest first, so the
--    shop program can trust codes signed with an older key.

create or replace function platform.rights_of(p_role text) returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(r), '[]'::jsonb) from unnest(array[
    'clients.read', 'clients.write', 'contract', 'payments', 'payments.void', 'licences', 'licences.sign', 'money', 'analytics',
    'backups.read', 'backups.write', 'backups.open', 'accounts', 'key', 'stoplist', 'settings', 'export', 'demo', 'journal'
  ]) r where platform.can(p_role, r)
$$;

-- The fewest PBKDF2 rounds a new passphrase hash may have.
create or replace function platform.min_rounds() returns integer language sql immutable as $$ select 310000 $$;

create or replace function platform.check_secret(p_salt text, p_iterations integer, p_hash text) returns void
language plpgsql as $$
begin
  if coalesce(p_salt, '') !~ '^[0-9a-f]{32}$' or coalesce(p_hash, '') !~ '^[0-9a-f]{64}$'
     or coalesce(p_iterations, 0) < platform.min_rounds() or p_iterations > 10000000 then
    perform platform.fail('bo_secret_wrong');
  end if;
end $$;

-- An unknown address gets a made-up salt and the rounds a new account would have, so nothing is revealed.
create or replace function public.bo_sign_in_start(p_email text) returns jsonb language sql stable as $$
  select coalesce(
    (select jsonb_build_object('salt', salt, 'iterations', iterations) from platform.accounts where lower(email) = lower(trim(p_email))),
    jsonb_build_object('salt', md5('hri' || lower(trim(coalesce(p_email, '')))),
                       'iterations', greatest(platform.min_rounds(), coalesce((select iterations from platform.accounts where role = 'owner'), 0))))
$$;

-- After a sign-in with an older, weaker hash: the screen sends the same passphrase hashed the new way.
-- The old hash proves it is the same passphrase.
create or replace function public.bo_passphrase_upgrade(p_actor uuid, p_old_hash text, p_salt text, p_iterations integer, p_hash text) returns jsonb
language plpgsql as $$
declare a platform.accounts;
begin
  a := platform.actor(p_actor);
  if a.pass_hash is distinct from platform.stored(coalesce(p_old_hash, '')) then perform platform.fail('bo_old_passphrase_wrong'); end if;
  perform platform.check_secret(p_salt, p_iterations, p_hash);
  if p_iterations <= a.iterations then return jsonb_build_object('ok', true, 'changed', false); end if;
  update platform.accounts set salt = p_salt, iterations = p_iterations, pass_hash = platform.stored(p_hash) where id = a.id;
  return jsonb_build_object('ok', true, 'changed', true);
end $$;

-- The sealed box, for the owner alone (it opens only with the signing passphrase).
create or replace function public.bo_key_get(p_actor uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; k platform.signing_keys;
begin
  a := platform.actor(p_actor, 'licences.sign');
  select * into k from platform.signing_keys where is_active;
  if k.public_key is null then perform platform.fail('bo_no_key'); end if;
  return jsonb_build_object('public_key', k.public_key, 'sealed', k.sealed, 'is_demo', k.is_demo);
end $$;

-- Every public key the shops must trust: the one in use first, then each earlier key of this back office.
-- The public demonstration key is left out unless it is the one in use.
create or replace function platform.trusted_keys() returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(public_key order by is_active desc, created_at desc), '[]'::jsonb)
  from platform.signing_keys where is_active or not is_demo
$$;

create or replace function public.bo_settings(p_actor uuid) returns jsonb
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
                          from platform.signing_keys where not is_active), '[]'::jsonb),
    'trusted_keys', platform.trusted_keys());
end $$;

-- A client's file, to read it or to hand it back: only with his recorded agreement, and written down each time.
create or replace function platform.backup_out(a platform.accounts, p_id uuid, p_action text) returns jsonb
language plpgsql as $$
declare b platform.backups; c platform.clients; v_content text;
begin
  select * into b from platform.backups where id = p_id;
  if b.id is null then perform platform.fail('bo_not_found'); end if;
  select * into c from platform.clients where id = b.client_id;
  if c.consent_on is null then perform platform.fail('bo_no_agreement', jsonb_build_object('client', c.shop_name)); end if;
  select content into v_content from platform.backup_files where backup_id = b.id;
  perform platform.log(a, p_action, b.client_id, jsonb_build_object('file', b.file_name, 'made_at', b.made_at));
  return jsonb_build_object('file_name', b.file_name, 'content', v_content, 'sealed', b.sealed, 'label', b.label,
    'client_id', c.id, 'shop_name', c.shop_name, 'made_at', b.made_at);
end $$;

-- Hands a file back as it was received (to give it to the client who lost his computer).
create or replace function public.bo_backup_file(p_actor uuid, p_id uuid) returns jsonb
language plpgsql as $$
begin
  return platform.backup_out(platform.actor(p_actor, 'backups.open'), p_id, 'backup.handed_back');
end $$;

-- Opening a client's data to read it.
create or replace function public.bo_backup_open(p_actor uuid, p_id uuid) returns jsonb
language plpgsql as $$
begin
  return platform.backup_out(platform.actor(p_actor, 'backups.open'), p_id, 'backup.opened');
end $$;

-- Drafting and saving a code: the owner alone (the same functions as before, with the right 'licences.sign').
create or replace function public.bo_licence_draft(p_actor uuid, p_client uuid, p_device text default null) returns jsonb
language plpgsql as $$
declare a platform.accounts; c platform.clients; k platform.signing_keys; prev platform.licences; v_no integer; v_reason text;
  v_device text := nullif(upper(trim(coalesce(p_device, ''))), '');
begin
  a := platform.actor(p_actor, 'licences.sign');
  select * into c from platform.clients where id = p_client;
  if c.id is null then perform platform.fail('bo_not_found'); end if;
  select * into k from platform.signing_keys where is_active;
  if k.public_key is null then perform platform.fail('bo_no_key'); end if;
  if c.lost_on is not null then perform platform.fail('bo_client_lost'); end if;
  if c.paid_until is not null and c.paid_until + c.grace_days < platform.today() then
    perform platform.fail('bo_contract_over', jsonb_build_object('until', c.paid_until));
  end if;
  if v_device is not null and not exists (select 1 from platform.devices where client_id = c.id and code = v_device) then
    perform platform.fail('bo_device_unknown', jsonb_build_object('code', v_device));
  end if;
  prev := platform.live_licence(c.id);
  v_reason := case when prev.id is null then 'new'
                   when prev.until is distinct from c.paid_until or prev.kind <> c.kind then 'renew'
                   when prev.device is distinct from v_device then 'move'
                   else 'change' end;
  update platform.settings set next_licence_no = next_licence_no + 1 returning next_licence_no - 1 into v_no;
  return jsonb_build_object(
    'licence', jsonb_build_object('v', 1, 'id', 'L-' || lpad(v_no::text, 6, '0'), 'client', c.shop_name, 'kind', c.kind,
      'issued', platform.today(), 'until', c.paid_until, 'grace', c.grace_days, 'tills', c.tills, 'modules', to_jsonb(c.modules),
      'device', v_device, 'service_until', case when c.kind = 'lifetime' then c.service_until end),
    'reason', v_reason, 'public_key', k.public_key, 'demo_key', k.is_demo, 'previous', prev.id,
    'client', jsonb_build_object('shop_name', c.shop_name, 'owner_name', c.owner_name, 'phone', c.phone, 'whatsapp', c.whatsapp, 'email', c.email, 'city', c.city));
end $$;

create or replace function public.bo_licence_save(p_actor uuid, p_client uuid, p_licence jsonb, p_code text, p_public_key text, p_reason text default 'new') returns jsonb
language plpgsql as $$
declare a platform.accounts; c platform.clients; k platform.signing_keys; l platform.licences; v_modules text[]; v_no integer;
begin
  a := platform.actor(p_actor, 'licences.sign');
  select * into c from platform.clients where id = p_client;
  if c.id is null then perform platform.fail('bo_not_found'); end if;
  select * into k from platform.signing_keys where is_active;
  if k.public_key is null then perform platform.fail('bo_no_key'); end if;
  if k.public_key <> coalesce(p_public_key, '') then perform platform.fail('bo_key_changed'); end if;
  if coalesce(p_code, '') !~ '^[A-Za-z0-9._-]{40,}$' then perform platform.fail('bo_licence_mismatch', jsonb_build_object('field', 'code')); end if;
  if coalesce(p_licence->>'id', '') !~ '^L-[0-9]{6}$' then perform platform.fail('bo_licence_mismatch', jsonb_build_object('field', 'id')); end if;
  v_no := substr(p_licence->>'id', 3)::integer;
  if v_no >= (select next_licence_no from platform.settings) then perform platform.fail('bo_licence_mismatch', jsonb_build_object('field', 'id')); end if;
  if exists (select 1 from platform.licences where id = p_licence->>'id') then
    perform platform.fail('bo_licence_exists', jsonb_build_object('id', p_licence->>'id'));
  end if;
  select coalesce(array_agg(m), '{}') into v_modules from jsonb_array_elements_text(coalesce(p_licence->'modules', '[]'::jsonb)) m;
  if p_licence->>'kind' is distinct from c.kind then perform platform.fail('bo_licence_mismatch', jsonb_build_object('field', 'kind')); end if;
  if nullif(p_licence->>'until', '')::date is distinct from c.paid_until then perform platform.fail('bo_licence_mismatch', jsonb_build_object('field', 'until')); end if;
  if (p_licence->>'grace')::integer is distinct from c.grace_days then perform platform.fail('bo_licence_mismatch', jsonb_build_object('field', 'grace')); end if;
  if (p_licence->>'tills')::integer is distinct from c.tills then perform platform.fail('bo_licence_mismatch', jsonb_build_object('field', 'tills')); end if;
  if not (v_modules @> c.modules and v_modules <@ c.modules) then perform platform.fail('bo_licence_mismatch', jsonb_build_object('field', 'modules')); end if;
  if nullif(p_licence->>'service_until', '')::date is distinct from (case when c.kind = 'lifetime' then c.service_until end) then
    perform platform.fail('bo_licence_mismatch', jsonb_build_object('field', 'service_until'));
  end if;
  if nullif(p_licence->>'device', '') is not null
     and not exists (select 1 from platform.devices where client_id = c.id and code = p_licence->>'device') then
    perform platform.fail('bo_device_unknown', jsonb_build_object('code', p_licence->>'device'));
  end if;
  insert into platform.licences (id, client_id, reason, kind, issued, until, grace, tills, modules, device, service_until,
    code, public_key, demo_key, made_by, made_by_name, made_at)
  values (p_licence->>'id', c.id, case when p_reason in ('new', 'renew', 'change', 'move') then p_reason else 'new' end, c.kind,
    coalesce(nullif(p_licence->>'issued', '')::date, platform.today()), c.paid_until, c.grace_days, c.tills, c.modules,
    nullif(p_licence->>'device', ''), case when c.kind = 'lifetime' then c.service_until end,
    p_code, k.public_key, k.is_demo, a.id, a.name, platform.now())
  returning * into l;
  update platform.licences set replaced_by = l.id where client_id = c.id and id <> l.id and replaced_by is null and stopped_at is null;
  perform platform.log(a, 'licence.made', c.id, jsonb_build_object('id', l.id, 'kind', l.kind, 'until', l.until, 'device', l.device, 'reason', l.reason));
  return platform.licence_line(l);
end $$;
