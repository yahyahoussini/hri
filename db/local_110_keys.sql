-- HRI on the shop's own computer: the licence code in use, and the shop's licence values tied to it.
--
-- Loaded after local_100_shop.sql. NEVER run this file on Supabase. Run again each time it changes,
-- so every statement must bear repeating.
--
-- Facts kept in hri_local.meta by this file:
--   licence       the code in use: {code, licence, applied_at[, unverified]}
--   codes_seen    fingerprints (sha256) of every code this shop ever had, so a code serves once to reset the owner's PIN
--   licence_keys  the seller's public keys pinned for this shop (written by the program, see src/lib/local/shop.ts)

-- Saves a licence code whose signature, computer and date the program has just checked.
-- Asked by the owner from the settings; or, with nobody signed in, by an owner who forgot
-- their PIN and proves who they are with a NEW code from the seller (p_owner_pin is the new PIN):
-- not the code in use, not older than it, never had by this shop before.
create or replace function hri_local.apply_licence(p_org uuid, p_code text, p_licence jsonb, p_owner_pin text default null) returns jsonb
language plpgsql as $$
declare
  v_r     jsonb;
  v_owner uuid;
  v_salt  text := gen_random_uuid()::text;
  v_old   jsonb := hri_local.get('licence');
  v_seen  jsonb := coalesce(hri_local.get('codes_seen'), '[]'::jsonb);
  v_hash  text := encode(sha256(convert_to(coalesce(p_code, ''), 'UTF8')), 'hex');
begin
  if auth.uid() is not null then
    perform hri.require(p_org, 'org.manage');
  elsif p_owner_pin is null then
    perform hri.fail('not_signed_in');
  end if;
  if p_owner_pin is not null and p_owner_pin !~ '^[0-9]{4,6}$' then perform hri.fail('bad_pin'); end if;
  if coalesce(p_code, '') = '' or p_licence is null then perform hri.fail('licence_invalid'); end if;

  if auth.uid() is null then
    if v_seen ? v_hash
       or (v_old is not null and v_old->>'code' = p_code)
       or (v_old is not null and coalesce((v_old->>'unverified')::boolean, false) = false
           and (p_licence->>'issued') < (v_old->'licence'->>'issued')) then
      perform hri.fail('code_not_new');
    end if;
  end if;

  v_r := hri.apply_licence(p_org, p_licence);
  perform hri_local.put('licence', jsonb_build_object('code', p_code, 'licence', p_licence, 'applied_at', now()));
  if not v_seen ? v_hash then perform hri_local.put('codes_seen', v_seen || to_jsonb(v_hash)); end if;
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

-- At every start and after a restore, the program reads the saved code, checks its signature against the
-- trusted keys and hands the licence it carries here (p_licence), or null when there is no code or no trusted
-- key signs it. The shop's dates, parts and number of tills are then made to be exactly what that licence
-- gives, or, with no good code, what a shop without a code has: its trial (never longer than 90 days from
-- the shop's creation). Values changed by hand in the database, or carried in by an edited backup, do not hold.
create or replace function hri_local.settle_licence(p_org uuid, p_licence jsonb) returns jsonb
language plpgsql as $$
declare
  v_o       hri.organizations;
  v_saved   jsonb := hri_local.get('licence');
  v_seen    jsonb := coalesce(hri_local.get('codes_seen'), '[]'::jsonb);
  v_kind    text := p_licence->>'kind';
  v_until   timestamptz;
  v_serv    timestamptz;
  v_trial   timestamptz;
  v_differs boolean;
  v_hash    text;
begin
  select * into v_o from hri.organizations where id = p_org for update;
  if not found then return jsonb_build_object('changed', false, 'unverified', false); end if;

  if p_licence is null then
    v_trial := least(v_o.trial_ends_at, least(v_o.created_at, now()) + interval '90 days');
    v_differs := v_o.licence_kind <> 'trial' or v_o.status <> 'trial' or v_o.licence_id is not null or v_o.licence_until is not null
      or v_o.max_registers <> 1 or v_o.service_until is not null or v_o.trial_ends_at is distinct from v_trial
      or exists (select 1 from hri.org_modules om where om.org_id = p_org and not om.enabled);
    if v_saved is not null and not coalesce((v_saved->>'unverified')::boolean, false) then
      perform hri_local.put('licence', v_saved || jsonb_build_object('unverified', true));
    end if;
    if v_differs then
      update hri.organizations
         set licence_kind = 'trial', status = 'trial', licence_id = null, licence_client = null, licence_until = null,
             max_registers = 1, service_until = null, trial_ends_at = v_trial
       where id = p_org;
      delete from hri.org_modules where org_id = p_org;          -- no row = on, as for a new shop
      perform hri.audit(p_org, 'licence.unverified', 'organization', p_org,
        jsonb_build_object('kind', v_o.licence_kind, 'id', v_o.licence_id, 'had_code', v_saved is not null));
    end if;
    return jsonb_build_object('changed', v_differs, 'unverified', v_differs or v_saved is not null);
  end if;

  if v_kind is null or v_kind not in ('trial', 'lifetime', 'monthly', 'yearly') then perform hri.fail('licence_invalid'); end if;
  v_until := ((p_licence->>'until')::date + 1)::timestamp at time zone v_o.timezone;
  v_serv  := ((p_licence->>'service_until')::date + 1)::timestamp at time zone v_o.timezone;
  v_differs := v_o.licence_kind is distinct from v_kind
    or v_o.licence_id is distinct from p_licence->>'id'
    or v_o.licence_until is distinct from (case when v_kind in ('monthly', 'yearly') then v_until end)
    or v_o.max_registers is distinct from least(greatest(coalesce((p_licence->>'tills')::integer, 1), 1), 50)
    or v_o.licence_grace_days is distinct from least(greatest(coalesce((p_licence->>'grace')::integer, 7), 0), 60)
    or v_o.service_until is distinct from v_serv
    or (v_kind = 'trial' and (v_o.trial_ends_at is distinct from v_until or v_o.status not in ('trial', 'suspended')))
    or (v_kind <> 'trial' and v_o.status not in ('active', 'suspended'))
    or exists (select 1 from hri.modules m
                 left join hri.org_modules om on om.org_id = p_org and om.module = m.key
                where not m.core
                  and coalesce(om.enabled, true) is distinct from
                      (case when jsonb_typeof(p_licence->'modules') = 'array' then (p_licence->'modules') ? m.key else true end));
  if v_differs then
    perform hri.apply_licence(p_org, p_licence);
    -- A stop from the seller's list stays a stop.
    if v_o.status = 'suspended' then update hri.organizations set status = 'suspended' where id = p_org; end if;
    perform hri.audit(p_org, 'licence.corrected', 'organization', p_org, jsonb_build_object('id', p_licence->>'id', 'kind', v_kind));
  end if;
  if v_saved is not null then
    perform hri_local.put('licence', (v_saved - 'unverified') || jsonb_build_object('licence', p_licence));
    v_hash := encode(sha256(convert_to(coalesce(v_saved->>'code', ''), 'UTF8')), 'hex');
    if not v_seen ? v_hash then perform hri_local.put('codes_seen', v_seen || to_jsonb(v_hash)); end if;
  end if;
  return jsonb_build_object('changed', v_differs, 'unverified', false);
end $$;

revoke all on all tables in schema hri_local from public, anon, authenticated;
revoke execute on all functions in schema hri_local from public, anon, authenticated;
