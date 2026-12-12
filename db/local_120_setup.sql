-- HRI on the shop's own computer: what the seller's invitation leaves with the shop.
--
-- Loaded after local_110_keys.sql. NEVER run this file on Supabase. Run again each time it changes,
-- so every statement must bear repeating.
--
-- Facts kept in hri_local.meta by this file:
--   client_ref  the client's reference at the seller (4 to 12 of A-Z 0-9), sent back in the activation request
--   seller      the seller's contact {name, phone, whatsapp, email} from the invitation
--               (a settings file that names a seller wins over it: see src/lib/local/shop.ts)

-- Keeps the invitation's details with the shop. Right after the shop is created (p_only_missing = false) the
-- shop's ICE and language are set too; later (an invitation opened on a computer that already has its shop)
-- only a reference or a seller's contact the shop does not have yet is added, and nothing else changes.
create or replace function hri_local.keep_invite(p_org uuid, p_ref text, p_seller jsonb, p_ice text default null, p_lang text default null, p_only_missing boolean default true)
returns jsonb language plpgsql as $$
declare
  v_ref    text := upper(trim(coalesce(p_ref, '')));
  v_seller jsonb;
  v_kept   text[] := '{}';
begin
  if not exists (select 1 from hri.organizations where id = p_org) then perform hri.fail('no_shop'); end if;
  if p_seller is not null and jsonb_typeof(p_seller) = 'object' then
    select jsonb_object_agg(k, left(trim(p_seller->>k), case when k = 'email' then 120 when k = 'name' then 120 else 40 end))
      into v_seller
      from unnest(array['name', 'phone', 'whatsapp', 'email']) k
     where jsonb_typeof(p_seller->k) = 'string' and trim(p_seller->>k) <> '';
  end if;
  if v_ref ~ '^[A-Z0-9]{4,12}$' and (not p_only_missing or hri_local.get('client_ref') is null) then
    perform hri_local.put('client_ref', to_jsonb(v_ref));
    v_kept := v_kept || 'ref'::text;
  end if;
  if v_seller is not null and (not p_only_missing or hri_local.get('seller') is null) then
    perform hri_local.put('seller', v_seller);
    v_kept := v_kept || 'seller'::text;
  end if;
  if not p_only_missing then
    update hri.organizations
       set ice = coalesce(nullif(regexp_replace(coalesce(p_ice, ''), '\s', '', 'g'), ''), ice),
           default_lang = case when p_lang in ('fr', 'ar', 'en') then p_lang else default_lang end
     where id = p_org;
  end if;
  if array_length(v_kept, 1) > 0 then
    perform hri.audit(p_org, 'setup.invite_kept', 'organization', p_org, jsonb_build_object('kept', to_jsonb(v_kept), 'ref', hri_local.get('client_ref')));
  end if;
  return jsonb_build_object('kept', to_jsonb(v_kept));
end $$;

-- What the shop knows from its invitation.
create or replace function hri_local.setup_facts() returns jsonb
language sql stable as $$
  select jsonb_build_object('client_ref', hri_local.get('client_ref'), 'seller', hri_local.get('seller'))
$$;

revoke all on all tables in schema hri_local from public, anon, authenticated;
revoke execute on all functions in schema hri_local from public, anon, authenticated;
