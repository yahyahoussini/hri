-- HRI · 03 · API: the shop, its people and their access
-- Every function below is the app's only door to the data. Each one starts by
-- checking the caller (hri.require) and never trusts ids it is handed: every
-- lookup is tied to the caller's own shop (org_id).

-- ───────────────────────── Who am I, and what may I do ─────────────────────────
create or replace function public.my_context() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := hri.uid();
begin
  return jsonb_build_object(
    'user_id', v_uid,
    'email', (select email from auth.users where id = v_uid),
    'profile', (select jsonb_build_object('full_name', p.full_name, 'phone', p.phone, 'lang', p.lang) from hri.profiles p where p.user_id = v_uid),
    'is_platform_admin', exists (select 1 from hri.platform_admins a where a.user_id = v_uid),
    'memberships', coalesce((
      select jsonb_agg(jsonb_build_object(
        'org_id', o.id,
        'org_name', o.name,
        'org_status', o.status,
        'trial_ends_at', o.trial_ends_at,
        'licence', jsonb_build_object(
          'state', hri.licence_state(o.id), 'kind', o.licence_kind, 'until', o.licence_until, 'grace_days', o.licence_grace_days,
          'id', o.licence_id, 'client', o.licence_client, 'max_registers', o.max_registers, 'service_until', o.service_until),
        'modules', (select coalesce(jsonb_agg(md.key order by md.sort), '[]'::jsonb) from hri.modules md where hri.has_module(o.id, md.key)),
        'city', o.city,
        'role', m.role,
        'store_id', m.store_id,
        'has_pin', m.pin_hash is not null,
        'permissions', (select coalesce(jsonb_agg(p.key order by p.grp, p.sort), '[]'::jsonb)
                          from hri.permissions p where hri.role_allows(o.id, m.role, p.key)),
        'settings', jsonb_build_object(
          'allow_negative_stock', o.allow_negative_stock,
          'cashier_max_discount_pct', o.cashier_max_discount_pct,
          'default_vat_rate', o.default_vat_rate,
          'currency', o.currency,
          'default_lang', o.default_lang,
          'phone', o.phone,
          'ice', o.ice,
          'address', o.address,
          'ticket_footer', o.ticket_footer,
          'closing_time', to_char(o.closing_time, 'HH24:MI'),
          'report_email', o.report_email,
          'report_whatsapp', o.report_whatsapp),
        'stores', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'city', s.city) order by s.created_at), '[]'::jsonb)
                     from hri.stores s
                    where s.org_id = o.id and s.is_active and (m.store_id is null or s.id = m.store_id)),
        'warehouses', (select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name, 'kind', w.kind, 'store_id', w.store_id) order by w.created_at), '[]'::jsonb)
                         from hri.warehouses w
                        where w.org_id = o.id and w.is_active and (m.store_id is null or w.store_id is null or w.store_id = m.store_id)),
        'registers', (select coalesce(jsonb_agg(jsonb_build_object(
                          'id', r.id, 'name', r.name, 'code', r.code, 'store_id', r.store_id, 'warehouse_id', r.warehouse_id,
                          'open_session', (select jsonb_build_object('id', cs.id, 'opened_by', cs.opened_by, 'opened_at', cs.opened_at,
                                                    'opened_by_name', (select full_name from hri.profiles where user_id = cs.opened_by))
                                             from hri.cash_sessions cs where cs.register_id = r.id and cs.status = 'open')
                        ) order by r.created_at), '[]'::jsonb)
                        from hri.registers r
                       where r.org_id = o.id and r.is_active and (m.store_id is null or r.store_id = m.store_id))
      ) order by o.created_at)
      from hri.memberships m
      join hri.organizations o on o.id = m.org_id
     where m.user_id = v_uid and m.is_active), '[]'::jsonb),
    'invitations', coalesce((
      select jsonb_agg(jsonb_build_object('token', i.token, 'org_name', o.name, 'role', i.role, 'expires_at', i.expires_at))
        from hri.invitations i
        join hri.organizations o on o.id = i.org_id
       where i.status = 'pending' and i.expires_at > now()
         and lower(i.email) = lower((select email from auth.users where id = v_uid))), '[]'::jsonb)
  );
end $$;

create or replace function public.update_profile(p_full_name text, p_phone text default null, p_lang text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := hri.uid();
begin
  if length(trim(coalesce(p_full_name, ''))) < 2 then perform hri.fail('name_required'); end if;
  if p_lang is not null and p_lang not in ('ar', 'fr', 'en') then perform hri.fail('bad_language'); end if;
  insert into hri.profiles as p (user_id, full_name, phone, lang)
  values (v_uid, trim(p_full_name), nullif(trim(p_phone), ''), coalesce(p_lang, 'fr'))
  on conflict (user_id) do update
     set full_name = excluded.full_name,
         phone = coalesce(excluded.phone, p.phone),
         lang = coalesce(p_lang, p.lang);
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── Opening a shop ─────────────────────────
-- The person who opens a shop becomes its owner. It starts as a 14-day trial with
-- one shop, one stock room and one till; the platform switches it to "active".
create or replace function public.create_organization(p_name text, p_city text default null, p_owner_name text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := hri.uid();
  v_org   uuid;
  v_store uuid;
  v_wh    uuid;
  v_reg   uuid;
begin
  if length(trim(coalesce(p_name, ''))) < 2 then perform hri.fail('name_required'); end if;
  if (select count(*) from hri.memberships where user_id = v_uid and role = 'owner') >= 5 then
    perform hri.fail('too_many_organizations');
  end if;

  insert into hri.organizations (name, city, status, trial_ends_at, created_by)
  values (trim(p_name), nullif(trim(p_city), ''), 'trial', now() + interval '14 days', v_uid)
  returning id into v_org;

  insert into hri.stores (org_id, name, city) values (v_org, trim(p_name), nullif(trim(p_city), '')) returning id into v_store;
  insert into hri.warehouses (org_id, store_id, name, kind) values (v_org, v_store, 'Magasin', 'shop') returning id into v_wh;
  insert into hri.registers (org_id, store_id, warehouse_id, name, code) values (v_org, v_store, v_wh, 'Caisse 1', 'C1') returning id into v_reg;
  insert into hri.memberships (org_id, user_id, role, created_by) values (v_org, v_uid, 'owner', v_uid);
  insert into hri.profiles (user_id, full_name) values (v_uid, coalesce(nullif(trim(p_owner_name), ''), ''))
  on conflict (user_id) do update set full_name = case when hri.profiles.full_name = '' then excluded.full_name else hri.profiles.full_name end;

  perform hri.audit(v_org, 'org.created', 'organization', v_org, jsonb_build_object('name', trim(p_name)));
  return jsonb_build_object('org_id', v_org, 'store_id', v_store, 'warehouse_id', v_wh, 'register_id', v_reg);
end $$;

create or replace function public.update_org_settings(p_org uuid, p_settings jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'org.manage', true);
begin
  if p_settings ? 'name' and length(trim(p_settings->>'name')) < 2 then perform hri.fail('name_required'); end if;
  if p_settings ? 'default_lang' and p_settings->>'default_lang' not in ('ar', 'fr', 'en') then perform hri.fail('bad_language'); end if;
  if p_settings ? 'cashier_max_discount_pct' and not ((p_settings->>'cashier_max_discount_pct')::numeric between 0 and 100) then
    perform hri.fail('bad_value', jsonb_build_object('field', 'cashier_max_discount_pct'));
  end if;
  if p_settings ? 'closing_time' and coalesce(p_settings->>'closing_time', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    perform hri.fail('bad_value', jsonb_build_object('field', 'closing_time'));
  end if;
  if nullif(trim(p_settings->>'report_email'), '') is not null and trim(p_settings->>'report_email') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    perform hri.fail('bad_value', jsonb_build_object('field', 'report_email'));
  end if;
  update hri.organizations o set
    name                     = coalesce(nullif(trim(p_settings->>'name'), ''), o.name),
    city                     = case when p_settings ? 'city' then nullif(trim(p_settings->>'city'), '') else o.city end,
    phone                    = case when p_settings ? 'phone' then nullif(trim(p_settings->>'phone'), '') else o.phone end,
    ice                      = case when p_settings ? 'ice' then nullif(trim(p_settings->>'ice'), '') else o.ice end,
    default_lang             = coalesce(p_settings->>'default_lang', o.default_lang),
    allow_negative_stock     = coalesce((p_settings->>'allow_negative_stock')::boolean, o.allow_negative_stock),
    cashier_max_discount_pct = coalesce((p_settings->>'cashier_max_discount_pct')::numeric, o.cashier_max_discount_pct),
    default_vat_rate         = coalesce((p_settings->>'default_vat_rate')::numeric, o.default_vat_rate),
    address                  = case when p_settings ? 'address' then nullif(trim(p_settings->>'address'), '') else o.address end,
    ticket_footer            = case when p_settings ? 'ticket_footer' then nullif(trim(p_settings->>'ticket_footer'), '') else o.ticket_footer end,
    closing_time             = coalesce((p_settings->>'closing_time')::time, o.closing_time),
    report_email             = case when p_settings ? 'report_email' then nullif(trim(p_settings->>'report_email'), '') else o.report_email end,
    report_whatsapp          = case when p_settings ? 'report_whatsapp' then nullif(trim(p_settings->>'report_whatsapp'), '') else o.report_whatsapp end
  where o.id = p_org;
  perform hri.audit(p_org, 'org.settings_changed', 'organization', p_org, p_settings);
  return jsonb_build_object('ok', true);
end $$;

-- A new shop comes with its own stock room and a first till.
create or replace function public.upsert_store(p_org uuid, p_store jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'org.manage', true);
  v_id   uuid := (p_store->>'id')::uuid;
  v_wh   uuid;
  v_code text;
begin
  if length(trim(coalesce(p_store->>'name', ''))) = 0 then perform hri.fail('name_required'); end if;
  if v_id is null then
    insert into hri.stores (org_id, name, city, address, phone)
    values (p_org, trim(p_store->>'name'), nullif(trim(p_store->>'city'), ''), nullif(trim(p_store->>'address'), ''), nullif(trim(p_store->>'phone'), ''))
    returning id into v_id;
    insert into hri.warehouses (org_id, store_id, name, kind) values (p_org, v_id, 'Magasin', 'shop') returning id into v_wh;
    select 'C' || (count(*) + 1) into v_code from hri.registers where org_id = p_org;
    insert into hri.registers (org_id, store_id, warehouse_id, name, code) values (p_org, v_id, v_wh, 'Caisse 1', v_code);
  else
    update hri.stores s set
      name = trim(p_store->>'name'),
      city = nullif(trim(p_store->>'city'), ''),
      address = nullif(trim(p_store->>'address'), ''),
      phone = nullif(trim(p_store->>'phone'), ''),
      is_active = coalesce((p_store->>'is_active')::boolean, s.is_active)
    where s.id = v_id and s.org_id = p_org;
    if not found then perform hri.fail('store_not_found'); end if;
  end if;
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.upsert_warehouse(p_org uuid, p_warehouse jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'org.manage', true);
  v_id    uuid := (p_warehouse->>'id')::uuid;
  v_store uuid := (p_warehouse->>'store_id')::uuid;
begin
  if length(trim(coalesce(p_warehouse->>'name', ''))) = 0 then perform hri.fail('name_required'); end if;
  if v_store is not null and not exists (select 1 from hri.stores where id = v_store and org_id = p_org) then
    perform hri.fail('store_not_found');
  end if;
  if v_id is null then
    insert into hri.warehouses (org_id, store_id, name, kind)
    values (p_org, v_store, trim(p_warehouse->>'name'), coalesce(p_warehouse->>'kind', 'depot'))
    returning id into v_id;
  else
    update hri.warehouses w set
      name = trim(p_warehouse->>'name'),
      store_id = v_store,
      kind = coalesce(p_warehouse->>'kind', w.kind),
      is_active = coalesce((p_warehouse->>'is_active')::boolean, w.is_active)
    where w.id = v_id and w.org_id = p_org;
    if not found then perform hri.fail('warehouse_not_found'); end if;
  end if;
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.upsert_register(p_org uuid, p_register jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'org.manage', true);
  v_id    uuid := (p_register->>'id')::uuid;
  v_store uuid := (p_register->>'store_id')::uuid;
  v_wh    uuid := (p_register->>'warehouse_id')::uuid;
  v_code  text := upper(trim(coalesce(p_register->>'code', '')));
begin
  if length(trim(coalesce(p_register->>'name', ''))) = 0 then perform hri.fail('name_required'); end if;
  if v_id is null then
    if not exists (select 1 from hri.stores where id = v_store and org_id = p_org) then perform hri.fail('store_not_found'); end if;
    if not exists (select 1 from hri.warehouses where id = v_wh and org_id = p_org) then perform hri.fail('warehouse_not_found'); end if;
    if v_code = '' then select 'C' || (count(*) + 1) into v_code from hri.registers where org_id = p_org; end if;
    if exists (select 1 from hri.registers where org_id = p_org and code = v_code) then perform hri.fail('code_taken'); end if;
    -- The licence says how many tills the shop may run.
    if (select count(*) from hri.registers where org_id = p_org and is_active) >= (select max_registers from hri.organizations where id = p_org) then
      perform hri.fail('till_limit', jsonb_build_object('max', (select max_registers from hri.organizations where id = p_org)));
    end if;
    insert into hri.registers (org_id, store_id, warehouse_id, name, code)
    values (p_org, v_store, v_wh, trim(p_register->>'name'), v_code) returning id into v_id;
  else
    -- The code and the ticket counter of an existing till never change.
    update hri.registers r set
      name = trim(p_register->>'name'),
      is_active = coalesce((p_register->>'is_active')::boolean, r.is_active)
    where r.id = v_id and r.org_id = p_org;
    if not found then perform hri.fail('register_not_found'); end if;
  end if;
  return jsonb_build_object('id', v_id);
end $$;

-- ───────────────────────── The platform switches shops on and off ─────────────────────────
create or replace function public.admin_set_org_status(p_org uuid, p_status text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := hri.uid();
begin
  if not exists (select 1 from hri.platform_admins where user_id = v_uid) then perform hri.fail('forbidden'); end if;
  if p_status not in ('trial', 'active', 'suspended') then perform hri.fail('bad_value', jsonb_build_object('field', 'status')); end if;
  update hri.organizations set
    status = p_status,
    activated_at = case when p_status = 'active' then coalesce(activated_at, now()) else activated_at end
  where id = p_org;
  if not found then perform hri.fail('org_not_found'); end if;
  perform hri.audit(p_org, 'org.status_changed', 'organization', p_org, jsonb_build_object('status', p_status));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_list_orgs() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := hri.uid();
begin
  if not exists (select 1 from hri.platform_admins where user_id = v_uid) then perform hri.fail('forbidden'); end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'city', o.city, 'status', o.status, 'plan', o.plan,
             'trial_ends_at', o.trial_ends_at, 'activated_at', o.activated_at, 'created_at', o.created_at,
             'members', (select count(*) from hri.memberships m where m.org_id = o.id and m.is_active)) order by o.created_at desc)
      from hri.organizations o), '[]'::jsonb);
end $$;

-- ───────────────────────── The team ─────────────────────────
create or replace function public.list_team(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'team.manage_cashiers');
begin
  return jsonb_build_object(
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', m.user_id,
        'full_name', coalesce(nullif(p.full_name, ''), u.email),
        'email', u.email,
        'phone', p.phone,
        'role', m.role,
        'store_id', m.store_id,
        'store_name', (select name from hri.stores s where s.id = m.store_id),
        'is_active', m.is_active,
        'has_pin', m.pin_hash is not null,
        'pin_locked', m.pin_locked_until is not null and m.pin_locked_until > now(),
        'is_me', m.user_id = v_m.user_id,
        'since', m.created_at
      ) order by case m.role when 'owner' then 0 when 'gerant' then 1 else 2 end, m.created_at)
      from hri.memberships m
      join auth.users u on u.id = m.user_id
      left join hri.profiles p on p.user_id = m.user_id
     where m.org_id = p_org), '[]'::jsonb),
    'invitations', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'email', i.email, 'full_name', i.full_name, 'role', i.role, 'store_id', i.store_id,
               'token', i.token, 'expires_at', i.expires_at, 'created_at', i.created_at) order by i.created_at desc)
        from hri.invitations i where i.org_id = p_org and i.status = 'pending' and i.expires_at > now()), '[]'::jsonb)
  );
end $$;

-- Managers who can approve a blocked step: they hold the rights and have set a PIN.
create or replace function public.list_approvers(p_org uuid, p_permissions jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'full_name', coalesce(nullif(p.full_name, ''), '—'), 'role', m.role)
             order by case m.role when 'owner' then 0 else 1 end, p.full_name)
      from hri.memberships m
      left join hri.profiles p on p.user_id = m.user_id
     where m.org_id = p_org and m.is_active and m.pin_hash is not null and m.user_id <> v_m.user_id
       and not exists (select 1 from jsonb_array_elements_text(p_permissions) n where not hri.role_allows(p_org, m.role, n))
  ), '[]'::jsonb);
end $$;

-- An owner invites gérants and caissiers; a gérant invites caissiers only.
create or replace function public.invite_member(p_org uuid, p_email text, p_role text, p_store_id uuid default null, p_full_name text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m     hri.memberships;
  v_email text := lower(trim(coalesce(p_email, '')));
  v_inv   hri.invitations;
begin
  if p_role not in ('gerant', 'caissier') then perform hri.fail('bad_role'); end if;
  v_m := hri.require(p_org, case p_role when 'gerant' then 'team.manage_all' else 'team.manage_cashiers' end, true);
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then perform hri.fail('bad_email'); end if;
  if p_store_id is not null and not exists (select 1 from hri.stores where id = p_store_id and org_id = p_org) then
    perform hri.fail('store_not_found');
  end if;
  if exists (select 1 from hri.memberships m join auth.users u on u.id = m.user_id where m.org_id = p_org and lower(u.email) = v_email) then
    perform hri.fail('already_member');
  end if;
  update hri.invitations set status = 'revoked' where org_id = p_org and lower(email) = v_email and status = 'pending';
  insert into hri.invitations (org_id, email, full_name, role, store_id, invited_by)
  values (p_org, v_email, nullif(trim(p_full_name), ''), p_role, p_store_id, v_m.user_id)
  returning * into v_inv;
  perform hri.audit(p_org, 'team.invited', 'invitation', v_inv.id, jsonb_build_object('email', v_email, 'role', p_role));
  return jsonb_build_object('id', v_inv.id, 'token', v_inv.token, 'expires_at', v_inv.expires_at);
end $$;

create or replace function public.revoke_invitation(p_org uuid, p_invitation uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m   hri.memberships := hri.require(p_org, 'team.manage_cashiers', true);
  v_inv hri.invitations;
begin
  select * into v_inv from hri.invitations where id = p_invitation and org_id = p_org and status = 'pending';
  if not found then perform hri.fail('invitation_invalid'); end if;
  if v_inv.role = 'gerant' and not hri.role_allows(p_org, v_m.role, 'team.manage_all') then
    perform hri.fail('forbidden', jsonb_build_object('permission', 'team.manage_all'));
  end if;
  update hri.invitations set status = 'revoked' where id = p_invitation;
  return jsonb_build_object('ok', true);
end $$;

-- Only the person whose email was invited can accept.
create or replace function public.accept_invitation(p_token uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := hri.uid();
  v_email text;
  v_inv   hri.invitations;
begin
  select lower(email) into v_email from auth.users where id = v_uid;
  select * into v_inv from hri.invitations where token = p_token for update;
  if not found or v_inv.status <> 'pending' or v_inv.expires_at < now() then perform hri.fail('invitation_invalid'); end if;
  if v_email is null or v_email <> lower(v_inv.email) then perform hri.fail('invitation_email_mismatch'); end if;
  if exists (select 1 from hri.memberships where org_id = v_inv.org_id and user_id = v_uid) then perform hri.fail('already_member'); end if;

  insert into hri.memberships (org_id, user_id, role, store_id, created_by)
  values (v_inv.org_id, v_uid, v_inv.role, v_inv.store_id, v_inv.invited_by);
  insert into hri.profiles (user_id, full_name) values (v_uid, coalesce(v_inv.full_name, ''))
  on conflict (user_id) do update set full_name = case when hri.profiles.full_name = '' then excluded.full_name else hri.profiles.full_name end;
  update hri.invitations set status = 'accepted', accepted_by = v_uid, accepted_at = now() where id = v_inv.id;
  perform hri.audit(v_inv.org_id, 'team.joined', 'membership', null, jsonb_build_object('role', v_inv.role));
  return jsonb_build_object('org_id', v_inv.org_id, 'role', v_inv.role);
end $$;

-- Rule shared by the functions below: nobody changes themselves or the owner;
-- touching a gérant takes the owner's right, touching a caissier takes the manager's.
create or replace function hri.manage_target(p_org uuid, p_user uuid) returns hri.memberships
language plpgsql as $$
declare
  v_m hri.memberships := hri.require(p_org, 'team.manage_cashiers', true);
  v_t hri.memberships;
begin
  select * into v_t from hri.memberships where org_id = p_org and user_id = p_user for update;
  if not found then perform hri.fail('member_not_found'); end if;
  if v_t.user_id = v_m.user_id then perform hri.fail('cannot_change_self'); end if;
  if v_t.role = 'owner' then perform hri.fail('cannot_change_owner'); end if;
  if v_t.role = 'gerant' and not hri.role_allows(p_org, v_m.role, 'team.manage_all') then
    perform hri.fail('forbidden', jsonb_build_object('permission', 'team.manage_all'));
  end if;
  return v_t;
end $$;

create or replace function public.set_member_role(p_org uuid, p_user uuid, p_role text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'team.manage_all', true);
  v_t hri.memberships;
begin
  if p_role not in ('gerant', 'caissier') then perform hri.fail('bad_role'); end if;
  v_t := hri.manage_target(p_org, p_user);
  update hri.memberships set role = p_role where id = v_t.id;
  perform hri.audit(p_org, 'team.role_changed', 'membership', v_t.id, jsonb_build_object('user', p_user, 'from', v_t.role, 'to', p_role));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.set_member_active(p_org uuid, p_user uuid, p_active boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_t hri.memberships := hri.manage_target(p_org, p_user);
begin
  update hri.memberships set is_active = p_active where id = v_t.id;
  perform hri.audit(p_org, case when p_active then 'team.reactivated' else 'team.paused' end, 'membership', v_t.id, jsonb_build_object('user', p_user));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.set_member_store(p_org uuid, p_user uuid, p_store_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_t hri.memberships := hri.manage_target(p_org, p_user);
begin
  if p_store_id is not null and not exists (select 1 from hri.stores where id = p_store_id and org_id = p_org) then
    perform hri.fail('store_not_found');
  end if;
  update hri.memberships set store_id = p_store_id where id = v_t.id;
  return jsonb_build_object('ok', true);
end $$;

-- Hands the shop to another member. The former owner becomes a gérant.
create or replace function public.transfer_ownership(p_org uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'team.manage_all', true);
  v_t hri.memberships;
begin
  if v_m.role <> 'owner' then perform hri.fail('forbidden'); end if;
  select * into v_t from hri.memberships where org_id = p_org and user_id = p_user and is_active for update;
  if not found then perform hri.fail('member_not_found'); end if;
  if v_t.user_id = v_m.user_id then perform hri.fail('cannot_change_self'); end if;
  update hri.memberships set role = 'gerant' where id = v_m.id;
  update hri.memberships set role = 'owner', store_id = null where id = v_t.id;
  perform hri.audit(p_org, 'team.ownership_transferred', 'membership', v_t.id, jsonb_build_object('to', p_user));
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── PINs and approvals ─────────────────────────
create or replace function public.set_my_pin(p_org uuid, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, null, true);
  v_salt text := gen_random_uuid()::text;
begin
  if coalesce(p_pin, '') !~ '^[0-9]{4,6}$' then perform hri.fail('bad_pin'); end if;
  update hri.memberships
     set pin_salt = v_salt, pin_hash = hri.pin_hash(v_salt, p_pin), pin_failed = 0, pin_locked_until = null
   where id = v_m.id;
  perform hri.audit(p_org, 'team.pin_set', 'membership', v_m.id);
  return jsonb_build_object('ok', true);
end $$;

-- A manager clears someone's PIN (and any lock); the person then chooses a new one.
create or replace function public.reset_member_pin(p_org uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_t hri.memberships := hri.manage_target(p_org, p_user);
begin
  update hri.memberships set pin_salt = null, pin_hash = null, pin_failed = 0, pin_locked_until = null where id = v_t.id;
  perform hri.audit(p_org, 'team.pin_reset', 'membership', v_t.id, jsonb_build_object('user', p_user));
  return jsonb_build_object('ok', true);
end $$;

-- A manager types their PIN on the cashier's screen to let one blocked step through.
-- A wrong PIN is an answer, not an error, so that the failed attempt is recorded:
-- five wrong PINs lock that manager's PIN for fifteen minutes.
create or replace function public.request_approval(p_org uuid, p_approver uuid, p_pin text, p_permissions jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, null, true);
  v_a     hri.memberships;
  v_perms text[];
  v_p     text;
  v_id    uuid;
  v_left  integer;
begin
  select coalesce(array_agg(x), '{}') into v_perms from jsonb_array_elements_text(coalesce(p_permissions, '[]'::jsonb)) x;
  if cardinality(v_perms) = 0 then perform hri.fail('bad_value', jsonb_build_object('field', 'permissions')); end if;

  select * into v_a from hri.memberships where org_id = p_org and user_id = p_approver for update;
  if not found or not v_a.is_active then
    return jsonb_build_object('ok', false, 'reason', 'approver_not_allowed');
  end if;
  foreach v_p in array v_perms loop
    if not hri.role_allows(p_org, v_a.role, v_p) then
      return jsonb_build_object('ok', false, 'reason', 'approver_not_allowed');
    end if;
  end loop;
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
    perform hri.audit(p_org, 'approval.wrong_pin', 'membership', v_a.id, jsonb_build_object('requested_by', v_m.user_id));
    if v_left <= 0 then
      return jsonb_build_object('ok', false, 'reason', 'locked', 'until', now() + interval '15 minutes');
    end if;
    return jsonb_build_object('ok', false, 'reason', 'wrong_pin', 'attempts_left', v_left);
  end if;

  update hri.memberships set pin_failed = 0, pin_locked_until = null where id = v_a.id;
  insert into hri.approvals (org_id, approver_id, requested_by, permissions, expires_at)
  values (p_org, v_a.user_id, v_m.user_id, v_perms, now() + interval '5 minutes')
  returning id into v_id;
  return jsonb_build_object('ok', true, 'approval_id', v_id);
end $$;

-- ───────────────────────── Who may do what (owner's switches) ─────────────────────────
create or replace function public.role_matrix(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'team.manage_cashiers');
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'key', p.key, 'group', p.grp, 'locked', p.locked,
      'owner', true,
      'gerant', hri.role_allows(p_org, 'gerant', p.key),
      'caissier', hri.role_allows(p_org, 'caissier', p.key),
      'default_gerant', p.gerant,
      'default_caissier', p.caissier) order by
        case p.grp when 'till' then 1 when 'credit' then 2 when 'cash' then 3 when 'stock' then 4 when 'reports' then 5 else 6 end, p.sort)
      from hri.permissions p
     where hri.has_module(p_org, p.module)), '[]'::jsonb);   -- rights of a part the shop does not have are not shown
end $$;

create or replace function public.set_role_permission(p_org uuid, p_role text, p_permission text, p_allowed boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'org.manage', true);
  v_p hri.permissions;
begin
  if p_role not in ('gerant', 'caissier') then perform hri.fail('bad_role'); end if;
  select * into v_p from hri.permissions where key = p_permission;
  if not found then perform hri.fail('permission_not_found'); end if;
  if v_p.locked then perform hri.fail('permission_locked'); end if;
  insert into hri.role_permissions (org_id, role, permission, allowed, updated_by)
  values (p_org, p_role, p_permission, p_allowed, v_m.user_id)
  on conflict (org_id, role, permission) do update set allowed = excluded.allowed, updated_by = excluded.updated_by, updated_at = now();
  perform hri.audit(p_org, 'team.permission_changed', null, null, jsonb_build_object('role', p_role, 'permission', p_permission, 'allowed', p_allowed));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.reset_role_permissions(p_org uuid, p_role text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'org.manage', true);
begin
  delete from hri.role_permissions where org_id = p_org and role = p_role;
  perform hri.audit(p_org, 'team.permissions_reset', null, null, jsonb_build_object('role', p_role));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.list_audit(p_org uuid, p_limit integer default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'audit.view');
begin
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.id desc) from (
      select a.id, a.action, a.entity, a.entity_id, a.data, a.created_at,
             (select full_name from hri.profiles where user_id = a.user_id) as user_name
        from hri.audit_log a where a.org_id = p_org order by a.id desc limit least(greatest(p_limit, 1), 500)) x
  ), '[]'::jsonb);
end $$;
