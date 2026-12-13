-- HRI on the shop's own computer: the owner's live view on their phone ("Ma boutique").
--
-- Loaded after the other local files. NEVER run this file on Supabase. Run again each time it changes, so every
-- statement must bear repeating. It adds to the tills' file (local_140_tills.sql) and changes nothing of it.
--
-- The figures are public.live_summary (supabase/migrations/20261213000400_live.sql), worked out on the MAIN till as
-- the person signed in on the phone, so their own rights apply. The program (src/lib/local/tills.ts) seals them with
-- the phone's key and leaves them in the phone's mailbox on the seller's server, which keeps only the newest.
--
-- On the MAIN till:
--   live_viewers   per paired phone: who is signed in there and wants the figures (the phone says so in a sealed
--                  letter when someone signs in or out, and when "Actualiser" is pressed)
--   meta 'live_gerant'   the owner's switch: gérants get the figures too (default: no, the owner only)
-- On a PHONE:
--   meta 'live_last'     the last figures received, kept in the phone's own database to show without internet

-- ───────────────────────── The main till ─────────────────────────
create table if not exists hri_local.live_viewers (
  device_id   uuid primary key references hri_local.mesh_devices (id) on delete cascade,
  user_id     uuid,                                      -- null: nobody who may see the figures is signed in there
  asked_at    timestamptz not null default now(),
  refresh     boolean not null default false,            -- "Actualiser" was pressed: answered at the next round
  sent_at     timestamptz
);

-- The owner's switch, read by the owner and the gérants on the screen "Caisses et téléphones".
create or replace function hri_local.live_settings(p_org uuid) returns jsonb
language plpgsql stable as $$
declare v_m hri.memberships := hri_local.mesh_manager(p_org);
begin
  return jsonb_build_object('gerant', coalesce(hri_local.get('live_gerant') = 'true'::jsonb, false), 'can_change', v_m.role = 'owner');
end $$;

-- Only the owner turns it on or off.
create or replace function hri_local.set_live_gerant(p_org uuid, p_on boolean) returns jsonb
language plpgsql as $$
declare v_m hri.memberships := hri.require(p_org);
begin
  if v_m.role <> 'owner' then perform hri.fail('live_owner_only'); end if;
  perform hri_local.put('live_gerant', to_jsonb(coalesce(p_on, false)));
  perform hri.audit(p_org, 'live.gerant', null, null, jsonb_build_object('on', coalesce(p_on, false)));
  return jsonb_build_object('gerant', coalesce(p_on, false));
end $$;

-- A phone says who is signed in there now (null: nobody, or someone who may not see the figures), and whether
-- "Actualiser" was pressed. Only a paired phone still in the shop is heard.
create or replace function hri_local.live_ask(p_device uuid, p_user uuid, p_refresh boolean) returns jsonb
language plpgsql as $$
begin
  if not exists (select 1 from hri_local.mesh_devices where id = p_device and removed_at is null and kind = 'phone') then
    perform hri.fail('mesh_unknown');
  end if;
  -- Someone new signed in there, or "Actualiser": answered at the next round. Otherwise the usual pace.
  insert into hri_local.live_viewers (device_id, user_id, asked_at, refresh)
  values (p_device, p_user, now(), p_user is not null)
  on conflict (device_id) do update
    set user_id = excluded.user_id, asked_at = excluded.asked_at,
        refresh = excluded.user_id is not null
                  and (coalesce(p_refresh, false) or hri_local.live_viewers.user_id is distinct from excluded.user_id or hri_local.live_viewers.refresh);
  update hri_local.mesh_devices set last_contact = now() where id = p_device;
  return jsonb_build_object('ok', true);
end $$;

-- The phones the figures go to: paired, not removed, someone signed in who asked within the last day.
create or replace function hri_local.live_targets() returns jsonb
language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('device_id', v.device_id, 'user_id', v.user_id, 'refresh', v.refresh, 'sent_at', v.sent_at)
                            order by d.number), '[]'::jsonb)
    from hri_local.live_viewers v
    join hri_local.mesh_devices d on d.id = v.device_id and d.removed_at is null and d.kind = 'phone'
   where v.user_id is not null and v.asked_at > now() - interval '1 day'
$$;

-- The figures for one phone, worked out as the person signed in there: the owner, or a gérant when the owner allows
-- it. Anyone else gets a refusal, which tells the phone to forget the figures it holds for that person.
create or replace function hri_local.live_for(p_org uuid, p_device uuid) returns jsonb
language plpgsql as $$
declare
  v_user  uuid;
  v_role  text;
  v_out   jsonb;
  v_err   text;
begin
  select lv.user_id into v_user
    from hri_local.live_viewers lv join hri_local.mesh_devices d on d.id = lv.device_id and d.removed_at is null and d.kind = 'phone'
   where lv.device_id = p_device;
  if v_user is null then return jsonb_build_object('refused', 'live_nobody'); end if;
  select m.role into v_role from hri.memberships m where m.org_id = p_org and m.user_id = v_user and m.is_active;
  if v_role is null or v_role not in ('owner', 'gerant')
     or (v_role = 'gerant' and coalesce(hri_local.get('live_gerant') = 'true'::jsonb, false) is not true) then
    return jsonb_build_object('refused', 'live_not_allowed', 'for', v_user);
  end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_user)::text, true);
  begin
    v_out := jsonb_build_object('data', public.live_summary(p_org));
  exception when others then
    get stacked diagnostics v_err = message_text;
    v_out := jsonb_build_object('refused', coalesce(substring(v_err from '^hri:([a-z_]+)$'), 'error'));
  end;
  perform set_config('request.jwt.claims', '', true);
  return v_out || jsonb_build_object('for', v_user);
end $$;

-- A phone got its figures (or its refusal, after which nothing more goes to it until someone asks again).
create or replace function hri_local.live_sent(p_device uuid, p_refused boolean) returns void
language sql as $$
  update hri_local.live_viewers
     set sent_at = now(), refresh = false, user_id = case when coalesce(p_refused, false) then null else user_id end
   where device_id = p_device
$$;

-- ───────────────────────── A phone ─────────────────────────
-- Who is signed in here, when that person may want the figures (the owner or a gérant); null otherwise.
create or replace function hri_local.live_viewer() returns jsonb
language sql stable as $$
  select jsonb_build_object('user', m.user_id, 'role', m.role)
    from hri.memberships m
   where m.user_id = auth.uid() and m.is_active and m.role in ('owner', 'gerant')
   limit 1
$$;

-- The figures as the main till sent them: only the newest is kept, with the hour it arrived here.
create or replace function hri_local.live_keep(p_live jsonb) returns jsonb
language plpgsql as $$
begin
  if jsonb_typeof(p_live) is distinct from 'object' or jsonb_typeof(p_live->'data') is distinct from 'object'
     or coalesce(p_live->>'for', '') !~ '^[0-9a-f-]{36}$' then
    perform hri.fail('bad_value', jsonb_build_object('field', 'live'));
  end if;
  perform hri_local.put('live_last', jsonb_build_object('for', p_live->>'for', 'data', p_live->'data', 'got_at', now()));
  return jsonb_build_object('ok', true);
end $$;

-- The main till refused (the person may no longer see them): the figures kept for that person go.
create or replace function hri_local.live_forget(p_user uuid) returns void
language sql as $$
  delete from hri_local.meta
   where key = 'live_last' and (p_user is null or value->>'for' = p_user::text)
$$;

-- What the phone's screen shows: the owner reads the figures kept here; a gérant only the figures made for them;
-- a caissier never.
create or replace function hri_local.live_read(p_org uuid) returns jsonb
language plpgsql stable as $$
declare
  v_m  hri.memberships := hri.require(p_org);
  v    jsonb := hri_local.get('live_last');
begin
  if v_m.role not in ('owner', 'gerant') then perform hri.fail('live_not_allowed'); end if;
  if v is null or (v_m.role = 'gerant' and v->>'for' is distinct from v_m.user_id::text) then return null; end if;
  return v;
end $$;

revoke all on all tables in schema hri_local from public, anon, authenticated;
revoke execute on all functions in schema hri_local from public, anon, authenticated;
