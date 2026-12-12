-- HRI back office · 06 · The routine work, prepared
-- Nothing runs while the back office is closed: everything that is due is worked out the moment it opens,
-- each thing is done in one click and a batch in one click.
-- 1. The shop program's address (to build the links sent to the shops), the seller's business identity for
--    receipts, his own offers (templates of contracts), how long the opened signing key stays open, the
--    windows of "due soon", and the message templates.

-- ── Settings ──────────────────────────────────────────────────────────────────────────────

alter table platform.settings
  add column shop_url           text,
  add column biz_name           text,
  add column biz_ice            text,
  add column biz_address        text,
  add column biz_phone          text,
  add column sign_idle_minutes  integer not null default 5 check (sign_idle_minutes between 1 and 120),
  add column due_days           integer not null default 7 check (due_days between 1 and 60),
  add column trial_warn_days    integer not null default 3 check (trial_warn_days between 0 and 30),
  add column backup_days        integer not null default 30 check (backup_days between 1 and 365),
  add column templates          jsonb not null default '{}'::jsonb;

-- The seller's own offers: what he sells, at the price he sets. A new client starts from one of them.
create table platform.offers (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) between 2 and 80),
  kind        text not null check (kind in ('trial', 'lifetime', 'monthly', 'yearly')),
  price       numeric(12,2) not null default 0 check (price >= 0),
  modules     text[] not null default '{credit,stock,purchases,charges,staff,reports,backup}',
  tills       integer not null default 1 check (tills between 1 and 50),
  grace_days  integer not null default 7 check (grace_days between 0 and 60),
  is_active   boolean not null default true,
  created_by  uuid,
  created_at  timestamptz not null default now()
);

-- The address of the shop program as the shops open it: http(s) or file, no part after '#', no trailing '/'.
create or replace function platform.shop_url(p text) returns text
language plpgsql immutable as $$
declare v text := trim(coalesce(p, ''));
begin
  if v = '' then return null; end if;
  v := split_part(v, '#', 1);
  v := regexp_replace(v, '/+$', '');
  if length(v) > 300 or v !~ '^(https?|file)://[^\s<>"'']+$' or v ~ '^(https?)://$' then
    perform platform.fail('bo_url_wrong');
  end if;
  return v;
end $$;

create or replace function platform.setup_of(s platform.settings) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'shop_url', s.shop_url,
    'biz', jsonb_build_object('name', coalesce(s.biz_name, s.seller_name), 'ice', s.biz_ice, 'address', s.biz_address,
                              'phone', coalesce(s.biz_phone, s.seller_phone)),
    'biz_own', jsonb_build_object('name', s.biz_name, 'ice', s.biz_ice, 'address', s.biz_address, 'phone', s.biz_phone),
    'sign_idle_minutes', s.sign_idle_minutes, 'due_days', s.due_days, 'trial_warn_days', s.trial_warn_days,
    'backup_days', s.backup_days, 'templates', s.templates)
$$;

-- Who is signed in, and what every screen needs from the settings.
create or replace function public.bo_me(p_actor uuid) returns jsonb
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
    'last_export_at', s.last_export_at)
    || platform.setup_of(s);
end $$;

-- p_setup: any of {shop_url, biz_name, biz_ice, biz_address, biz_phone, sign_idle_minutes, due_days, trial_warn_days, backup_days}.
-- Only what is given changes.
create or replace function public.bo_setup_save(p_actor uuid, p_setup jsonb) returns jsonb
language plpgsql as $$
declare a platform.accounts; s platform.settings; v_n integer; k text;
begin
  a := platform.actor(p_actor, 'settings');
  select * into s from platform.settings;
  if p_setup ? 'shop_url' then s.shop_url := platform.shop_url(p_setup->>'shop_url'); end if;
  if p_setup ? 'biz_name' then s.biz_name := platform.clean(p_setup->>'biz_name'); end if;
  if p_setup ? 'biz_ice' then
    s.biz_ice := platform.clean(p_setup->>'biz_ice');
    if s.biz_ice is not null and s.biz_ice !~ '^[0-9 ]{6,20}$' then perform platform.fail('bo_ice_wrong'); end if;
  end if;
  if p_setup ? 'biz_address' then s.biz_address := platform.clean(p_setup->>'biz_address'); end if;
  if p_setup ? 'biz_phone' then s.biz_phone := platform.clean(p_setup->>'biz_phone'); end if;
  foreach k in array array['sign_idle_minutes', 'due_days', 'trial_warn_days', 'backup_days'] loop
    if p_setup ? k then
      v_n := nullif(p_setup->>k, '')::integer;
      if v_n is null
         or (k = 'sign_idle_minutes' and v_n not between 1 and 120) or (k = 'due_days' and v_n not between 1 and 60)
         or (k = 'trial_warn_days' and v_n not between 0 and 30) or (k = 'backup_days' and v_n not between 1 and 365) then
        perform platform.fail('bo_number_wrong', jsonb_build_object('min', case k when 'trial_warn_days' then 0 else 1 end,
          'max', case k when 'sign_idle_minutes' then 120 when 'due_days' then 60 when 'trial_warn_days' then 30 else 365 end));
      end if;
      case k
        when 'sign_idle_minutes' then s.sign_idle_minutes := v_n;
        when 'due_days' then s.due_days := v_n;
        when 'trial_warn_days' then s.trial_warn_days := v_n;
        else s.backup_days := v_n;
      end case;
    end if;
  end loop;
  update platform.settings set shop_url = s.shop_url, biz_name = s.biz_name, biz_ice = s.biz_ice, biz_address = s.biz_address,
    biz_phone = s.biz_phone, sign_idle_minutes = s.sign_idle_minutes, due_days = s.due_days, trial_warn_days = s.trial_warn_days,
    backup_days = s.backup_days;
  perform platform.log(a, 'settings.changed', null, (select jsonb_object_agg(x, true) from jsonb_object_keys(p_setup) x));
  return platform.setup_of(s);
end $$;

-- ── Offers ────────────────────────────────────────────────────────────────────────────────

create or replace function platform.offer_line(o platform.offers) returns jsonb language sql stable as $$
  select jsonb_build_object('id', o.id, 'name', o.name, 'kind', o.kind, 'price', o.price, 'modules', to_jsonb(o.modules),
    'tills', o.tills, 'grace_days', o.grace_days, 'is_active', o.is_active)
$$;

-- Whoever sets contracts (and the owner, who defines them) reads the offers.
create or replace function public.bo_offers(p_actor uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts;
begin
  a := platform.actor(p_actor);
  if not (platform.can(a.role, 'contract') or platform.can(a.role, 'settings')) then
    perform platform.fail('bo_not_allowed', jsonb_build_object('right', 'contract'));
  end if;
  return jsonb_build_object('offers', coalesce((
    select jsonb_agg(platform.offer_line(o) order by o.is_active desc,
      array_position(array['trial', 'monthly', 'yearly', 'lifetime'], o.kind), o.price, lower(o.name))
    from platform.offers o), '[]'::jsonb));
end $$;

-- p_offer: {id?, name, kind, price, modules[], tills, grace_days, is_active?}
create or replace function public.bo_offer_save(p_actor uuid, p_offer jsonb) returns jsonb
language plpgsql as $$
declare a platform.accounts; o platform.offers; v_id uuid := nullif(p_offer->>'id', '')::uuid;
  v_name text := platform.clean(p_offer->>'name'); v_kind text := p_offer->>'kind';
  v_price numeric := coalesce(nullif(p_offer->>'price', '')::numeric, 0);
  v_tills integer := coalesce(nullif(p_offer->>'tills', '')::integer, 1);
  v_grace integer := coalesce(nullif(p_offer->>'grace_days', '')::integer, 7);
  v_all text[] := array['credit', 'stock', 'purchases', 'charges', 'staff', 'reports', 'backup'];
  v_modules text[]; v_bad text;
begin
  a := platform.actor(p_actor, 'settings');
  if length(coalesce(v_name, '')) < 2 then perform platform.fail('bo_name_needed'); end if;
  if coalesce(v_kind, '') not in ('trial', 'lifetime', 'monthly', 'yearly') then perform platform.fail('bo_kind_wrong'); end if;
  if v_price < 0 or v_price > 9999999 then perform platform.fail('bo_amount_wrong'); end if;
  if v_kind = 'trial' then v_price := 0; end if;
  if v_tills not between 1 and 50 then perform platform.fail('bo_number_wrong', jsonb_build_object('min', 1, 'max', 50)); end if;
  if v_grace not between 0 and 60 then perform platform.fail('bo_number_wrong', jsonb_build_object('min', 0, 'max', 60)); end if;
  select m into v_bad from jsonb_array_elements_text(coalesce(p_offer->'modules', '[]'::jsonb)) m where m <> all (v_all) limit 1;
  if v_bad is not null then perform platform.fail('bo_part_unknown', jsonb_build_object('part', v_bad)); end if;
  select coalesce(array_agg(p order by ord), '{}') into v_modules from unnest(v_all) with ordinality t(p, ord)
    where p in (select jsonb_array_elements_text(coalesce(p_offer->'modules', to_jsonb(v_all))));
  if v_id is not null then select * into o from platform.offers where id = v_id; end if;
  if o.id is null then
    insert into platform.offers (id, name, kind, price, modules, tills, grace_days, is_active, created_by)
    values (coalesce(v_id, gen_random_uuid()), v_name, v_kind, round(v_price, 2), v_modules, v_tills, v_grace,
      coalesce((p_offer->>'is_active')::boolean, true), a.id)
    returning * into o;
  else
    update platform.offers set name = v_name, kind = v_kind, price = round(v_price, 2), modules = v_modules, tills = v_tills,
      grace_days = v_grace, is_active = coalesce((p_offer->>'is_active')::boolean, is_active)
    where id = o.id returning * into o;
  end if;
  perform platform.log(a, 'offer.saved', null, jsonb_build_object('name', o.name, 'kind', o.kind, 'amount', o.price));
  return platform.offer_line(o);
end $$;

-- An offer is put aside, never removed: clients made from it keep their own contract.
create or replace function public.bo_offer_remove(p_actor uuid, p_id uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; o platform.offers;
begin
  a := platform.actor(p_actor, 'settings');
  update platform.offers set is_active = false where id = p_id and is_active returning * into o;
  if o.id is null then perform platform.fail('bo_not_found'); end if;
  perform platform.log(a, 'offer.removed', null, jsonb_build_object('name', o.name));
  return jsonb_build_object('ok', true);
end $$;

-- ── Message templates ─────────────────────────────────────────────────────────────────────

-- p_templates: {<message>: {fr?, ar?, en?}}. An empty text gives the program's own text back.
create or replace function public.bo_templates_save(p_actor uuid, p_templates jsonb) returns jsonb
language plpgsql as $$
declare a platform.accounts; v_out jsonb := '{}'::jsonb; k text; l text; v text;
begin
  a := platform.actor(p_actor, 'settings');
  if jsonb_typeof(coalesce(p_templates, '{}'::jsonb)) <> 'object' then perform platform.fail('bo_template_wrong'); end if;
  for k in select jsonb_object_keys(coalesce(p_templates, '{}'::jsonb)) loop
    if k not in ('invite', 'code', 'renewed', 'ending', 'trial', 'grace', 'late_soft', 'late_firm', 'backup')
       or jsonb_typeof(p_templates->k) <> 'object' then
      perform platform.fail('bo_template_wrong');
    end if;
    for l in select jsonb_object_keys(p_templates->k) loop
      v := p_templates->k->>l;
      if l not in ('fr', 'ar', 'en') or length(coalesce(v, '')) > 2000 then perform platform.fail('bo_template_wrong'); end if;
      if nullif(trim(coalesce(v, '')), '') is not null then
        v_out := jsonb_set(v_out, array[k], coalesce(v_out->k, '{}'::jsonb) || jsonb_build_object(l, v));
      end if;
    end loop;
  end loop;
  update platform.settings set templates = v_out;
  perform platform.log(a, 'settings.messages', null, jsonb_build_object('count', (select count(*) from jsonb_object_keys(v_out))));
  return jsonb_build_object('templates', v_out);
end $$;

-- ── 2. A new client in a few clicks: his reference, his language, the devices of his shop ──

-- A short reference the shop sends back in its activation request: 6 letters and digits that cannot be misread.
create or replace function platform.new_ref() returns text
language plpgsql volatile as $$
declare v text; v_abc text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; i integer;
begin
  loop
    v := '';
    for i in 1..6 loop v := v || substr(v_abc, 1 + floor(random() * length(v_abc))::integer, 1); end loop;
    exit when not exists (select 1 from platform.clients where ref = v);
  end loop;
  return v;
end $$;

alter table platform.clients
  add column ref        text,
  add column lang       text not null default 'fr' check (lang in ('fr', 'ar', 'en')),
  add column equipment  jsonb,                                  -- the devices of the shop, as in the invitation
  add column offer_id   uuid references platform.offers (id) on delete set null;
update platform.clients set ref = platform.new_ref() where ref is null;
alter table platform.clients alter column ref set default platform.new_ref();
alter table platform.clients alter column ref set not null;
alter table platform.clients add constraint clients_ref_form check (ref ~ '^[A-Z0-9]{4,12}$');
create unique index clients_ref on platform.clients (ref);

-- The devices of a shop, kept only in the form the invitation carries.
create or replace function platform.equipment(p jsonb) returns jsonb
language plpgsql immutable as $$
declare v_w integer; v_link text; v_out jsonb := '{}'::jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' then return null; end if;
  if jsonb_typeof(p->'printer') = 'object' then
    v_w := nullif(p->'printer'->>'width', '')::integer;
    v_link := p->'printer'->>'link';
    if v_w not in (58, 80) or coalesce(v_link, '') not in ('usb', 'serial', 'browser') then perform platform.fail('bo_devices_wrong'); end if;
    v_out := jsonb_build_object('printer', jsonb_build_object('width', v_w, 'link', v_link));
  end if;
  return v_out || jsonb_build_object('drawer', coalesce((p->>'drawer')::boolean, false), 'scanner', coalesce((p->>'scanner')::boolean, false),
    'card', coalesce((p->>'card')::boolean, false));
end $$;

-- One client as the lists show it (as before, with his reference and language).
create or replace function platform.client_line(c platform.clients, p_money boolean) returns jsonb
language plpgsql stable as $$
declare
  v_state text := platform.state_of(c);
  v_lic text := platform.licence_status(c);
  v_live platform.licences := platform.live_licence(c.id);
  v_money jsonb := platform.money_of(c);
  v_last timestamptz; v_days integer; v_left integer; v_todo text; v_today date := platform.today();
begin
  select max(made_at) into v_last from platform.backups where client_id = c.id;
  v_days := case when v_last is null then null else (v_today - (v_last at time zone 'UTC')::date) end;
  v_left := case when c.paid_until is null then null else c.paid_until - v_today end;
  v_todo := case
    when v_state in ('lost', 'stopped') then null
    when p_money and (v_money->>'pay_late')::boolean then 'collect'
    when v_state in ('ended', 'trial_ended') then 'call'
    when v_state = 'grace' then 'renew'
    when v_state = 'trial' and v_left <= 3 then 'convert'
    when c.kind = 'monthly' and v_left <= 7 then 'renew'
    when c.kind = 'yearly' and v_left <= 30 then 'renew'
    when v_lic in ('none', 'outdated') and c.kind <> 'trial' then 'make_code'
    when v_lic = 'unsent' then 'send_code'
    when 'backup' = any (c.modules) and c.kind <> 'trial' and c.started_on < v_today - 30 and (v_days is null or v_days > 30) then 'ask_backup'
    else null end;
  return jsonb_build_object(
    'id', c.id, 'ref', c.ref, 'lang', c.lang, 'shop_name', c.shop_name, 'owner_name', c.owner_name, 'city', c.city, 'phone', c.phone,
    'whatsapp', c.whatsapp, 'email', c.email, 'ice', c.ice,
    'kind', c.kind, 'started_on', c.started_on, 'paid_until', c.paid_until, 'grace_days', c.grace_days, 'tills', c.tills,
    'modules', to_jsonb(c.modules), 'service_until', c.service_until,
    'state', v_state, 'days_left', v_left, 'licence_status', v_lic, 'licence_id', v_live.id, 'licence_sent', v_live.sent_at is not null,
    'licence_device', v_live.device,
    'last_backup_at', v_last, 'backup_days', v_days, 'consent_on', c.consent_on, 'lost_on', c.lost_on, 'is_demo', c.is_demo, 'todo', v_todo)
    || case when p_money then jsonb_build_object('price', c.price, 'currency', c.currency) || v_money else '{}'::jsonb end;
end $$;

-- The client's file, as before, with the devices of his shop.
create or replace function public.bo_client(p_actor uuid, p_id uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; c platform.clients; v_money boolean; v_lic boolean;
begin
  a := platform.actor(p_actor, 'clients.read');
  v_money := platform.can(a.role, 'money'); v_lic := platform.can(a.role, 'licences');
  select * into c from platform.clients where id = p_id;
  if c.id is null then perform platform.fail('bo_not_found'); end if;
  return jsonb_build_object(
    'client', platform.client_line(c, v_money) || jsonb_build_object('address', c.address, 'ice', c.ice, 'notes', c.notes,
        'consent_how', c.consent_how, 'org_id', c.org_id, 'lost_reason', c.lost_reason, 'created_at', c.created_at,
        'equipment', c.equipment, 'offer_id', c.offer_id),
    'devices', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'code', code, 'name', name) order by created_at)
                         from platform.devices where client_id = c.id), '[]'::jsonb),
    'charges', case when v_money then coalesce((select jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'charged_on', charged_on, 'amount', amount,
                  'period_from', period_from, 'period_to', period_to, 'note', note, 'cancelled', cancelled_at is not null, 'cancel_reason', cancel_reason)
                  order by charged_on desc, created_at desc) from platform.charges where client_id = c.id), '[]'::jsonb) end,
    'payments', case when v_money then coalesce((select jsonb_agg(jsonb_build_object('id', id, 'receipt_no', receipt_no, 'paid_on', paid_on, 'amount', amount,
                  'method', method, 'period_from', period_from, 'period_to', period_to, 'note', note, 'voided', voided_at is not null, 'void_reason', void_reason)
                  order by paid_on desc, created_at desc) from platform.payments where client_id = c.id), '[]'::jsonb) end,
    'licences', case when v_lic then coalesce((select jsonb_agg(platform.licence_line(l) order by l.made_at desc, l.id desc)
                  from platform.licences l where l.client_id = c.id), '[]'::jsonb) end,
    'backups', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'file_name', file_name, 'made_at', made_at, 'received_at', received_at,
                  'size_bytes', size_bytes, 'sealed', sealed, 'counts', label->'counts', 'app_version', label->>'app_version') order by made_at desc)
                  from platform.backups where client_id = c.id), '[]'::jsonb),
    'journal', coalesce((select jsonb_agg(to_jsonb(j) order by j.id desc) from (
                  select id, at, actor_name, action, case when v_money then data end as data from platform.journal
                  where client_id = c.id
                    and (v_money or split_part(action, '.', 1) not in ('payment', 'charge', 'contract', 'licence', 'renewal'))
                  order by id desc limit 200) j), '[]'::jsonb));
end $$;

-- The list, as before; the search also finds a client by his reference or his ICE.
create or replace function public.bo_clients(p_actor uuid, p_filter jsonb default '{}'::jsonb) returns jsonb
language plpgsql as $$
declare a platform.accounts; v_money boolean; v_lines jsonb;
  v_q text := lower(coalesce(platform.clean(p_filter->>'q'), ''));
  v_state text := nullif(p_filter->>'state', ''); v_city text := nullif(p_filter->>'city', ''); v_kind text := nullif(p_filter->>'kind', '');
  v_ending boolean := coalesce((p_filter->>'ending')::boolean, false); v_late boolean := coalesce((p_filter->>'late')::boolean, false);
  v_todo text := nullif(p_filter->>'todo', '');
begin
  a := platform.actor(p_actor, 'clients.read');
  v_money := platform.can(a.role, 'money');
  if v_late and not v_money then perform platform.fail('bo_not_allowed', jsonb_build_object('right', 'money')); end if;
  select coalesce(jsonb_agg(x.line order by (x.line->>'state' = 'lost'), lower(x.line->>'shop_name')), '[]'::jsonb) into v_lines
  from (select platform.client_line(c, v_money) as line, c from platform.clients c
        where (v_q = '' or lower(concat_ws(' ', c.shop_name, c.owner_name, c.city, c.phone, c.whatsapp, c.ice, c.email, c.ref)) like '%' || v_q || '%')
          and (v_city is null or c.city = v_city) and (v_kind is null or c.kind = v_kind)) x
  where (v_state is null or x.line->>'state' = v_state or (v_state = 'ended' and x.line->>'state' = 'trial_ended'))
    and (not v_ending or (x.line->>'state' not in ('lost', 'stopped') and (x.line->>'days_left')::integer between 0 and 30))
    and (not v_late or (x.line->>'pay_late')::boolean)
    and (v_todo is null or x.line->>'todo' = v_todo);
  return jsonb_build_object('clients', v_lines, 'total', (select count(*) from platform.clients),
    'cities', coalesce((select jsonb_agg(city order by city) from (select distinct city from platform.clients where city is not null) t), '[]'::jsonb));
end $$;

-- p_client: {id?, shop_name, owner_name, phone, whatsapp, email, city, address, ice, notes, lang?, equipment?, offer_id?}
-- (lang, equipment and offer_id are kept as they were when not given).
-- p_contract (needs the right to set contracts): as before. Answers the client's id and reference.
create or replace function public.bo_client_save(p_actor uuid, p_client jsonb, p_contract jsonb default null) returns jsonb
language plpgsql as $$
declare a platform.accounts; c platform.clients; s platform.settings;
  v_id uuid := nullif(p_client->>'id', '')::uuid; v_new boolean := false;
  v_name text := platform.clean(p_client->>'shop_name');
  v_lang text := nullif(p_client->>'lang', '');
  v_offer uuid := nullif(p_client->>'offer_id', '')::uuid;
begin
  a := platform.actor(p_actor, 'clients.write');
  if p_contract is not null and not platform.can(a.role, 'contract') then
    perform platform.fail('bo_not_allowed', jsonb_build_object('right', 'contract'));
  end if;
  if length(coalesce(v_name, '')) < 2 then perform platform.fail('bo_shop_name_needed'); end if;
  if v_lang is not null and v_lang not in ('fr', 'ar', 'en') then perform platform.fail('bo_lang_wrong'); end if;
  if v_offer is not null and not exists (select 1 from platform.offers where id = v_offer) then perform platform.fail('bo_not_found'); end if;
  select * into s from platform.settings;
  if v_id is not null then select * into c from platform.clients where id = v_id; end if;
  if c.id is null then
    v_new := true;
    insert into platform.clients (id, shop_name, owner_name, phone, whatsapp, email, city, address, ice, notes,
      kind, price, started_on, paid_until, grace_days, tills, created_by, lang, equipment, offer_id)
    values (coalesce(v_id, gen_random_uuid()), v_name, platform.clean(p_client->>'owner_name'), platform.clean(p_client->>'phone'),
      platform.clean(p_client->>'whatsapp'), platform.clean(p_client->>'email'), platform.clean(p_client->>'city'),
      platform.clean(p_client->>'address'), platform.clean(p_client->>'ice'), nullif(trim(coalesce(p_client->>'notes', '')), ''),
      'trial', 0, platform.today(), platform.today() + s.trial_days, 0, 1, a.id,
      coalesce(v_lang, 'fr'), platform.equipment(p_client->'equipment'), v_offer)
    returning * into c;
    perform platform.log(a, 'client.added', c.id, jsonb_build_object('city', c.city, 'ref', c.ref));
    if p_contract is null then
      perform platform.log(a, 'contract.set', c.id, jsonb_build_object('kind', 'trial', 'paid_until', c.paid_until));
    end if;
  else
    update platform.clients set shop_name = v_name, owner_name = platform.clean(p_client->>'owner_name'),
      phone = platform.clean(p_client->>'phone'), whatsapp = platform.clean(p_client->>'whatsapp'), email = platform.clean(p_client->>'email'),
      city = platform.clean(p_client->>'city'), address = platform.clean(p_client->>'address'), ice = platform.clean(p_client->>'ice'),
      notes = nullif(trim(coalesce(p_client->>'notes', '')), ''),
      lang = coalesce(v_lang, lang),
      equipment = case when p_client ? 'equipment' then platform.equipment(p_client->'equipment') else equipment end,
      offer_id = case when p_client ? 'offer_id' then v_offer else offer_id end,
      updated_at = platform.now()
    where id = c.id;
    perform platform.log(a, 'client.changed', c.id);
  end if;
  if p_contract is not null then perform platform.set_contract(a, c.id, p_contract, v_new); end if;
  return jsonb_build_object('id', c.id, 'new', v_new, 'ref', c.ref);
end $$;

-- ── Messages prepared and sent (the seller presses send in WhatsApp or his mail; this keeps the trace) ──

create table platform.messages (
  id         bigint generated always as identity primary key,
  client_id  uuid not null references platform.clients (id) on delete cascade,
  kind       text not null check (kind in ('invite', 'code', 'renewed', 'ending', 'trial', 'grace', 'late_soft', 'late_firm', 'backup')),
  how        text not null check (how in ('whatsapp', 'email', 'copy')),
  sent_on    date not null,
  sent_at    timestamptz not null default now(),
  sent_by    uuid
);
create index messages_client on platform.messages (client_id, kind, sent_on desc);

create or replace function public.bo_message_sent(p_actor uuid, p_client uuid, p_kind text, p_how text) returns jsonb
language plpgsql as $$
declare a platform.accounts;
begin
  a := platform.actor(p_actor, 'clients.write');
  if not exists (select 1 from platform.clients where id = p_client) then perform platform.fail('bo_not_found'); end if;
  if coalesce(p_kind, '') not in ('invite', 'code', 'renewed', 'ending', 'trial', 'grace', 'late_soft', 'late_firm', 'backup') then
    perform platform.fail('bo_template_wrong');
  end if;
  if coalesce(p_how, '') not in ('whatsapp', 'email', 'copy') then perform platform.fail('bo_method_wrong'); end if;
  insert into platform.messages (client_id, kind, how, sent_on, sent_at, sent_by) values (p_client, p_kind, p_how, platform.today(), platform.now(), a.id);
  perform platform.log(a, 'message.sent', p_client, jsonb_build_object('kind', p_kind, 'how', p_how));
  return jsonb_build_object('ok', true);
end $$;

-- ── 3. Activation: the shop's request finds its client ────────────────────────────────────

-- p_ref: the reference in the request's line HRI-REQ:<ref>:<code> (null when the shop sent '-' or only its code).
-- p_client: the client whose file the seller is in, if any. Without a reference, a computer already known
-- on one client's file finds that client. Written in the journal; changes nothing else.
create or replace function public.bo_activation_find(p_actor uuid, p_ref text, p_code text, p_client uuid default null) returns jsonb
language plpgsql as $$
declare a platform.accounts; c platform.clients; v_raw text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_code text; v_ref text := nullif(upper(trim(coalesce(p_ref, ''))), ''); v_n integer;
begin
  a := platform.actor(p_actor, 'licences.sign');
  if length(v_raw) <> 8 then perform platform.fail('bo_device_code_wrong'); end if;
  v_code := substr(v_raw, 1, 4) || '-' || substr(v_raw, 5, 4);
  if v_ref is not null then
    select * into c from platform.clients where ref = v_ref;
    if c.id is null then perform platform.fail('bo_ref_unknown', jsonb_build_object('ref', v_ref)); end if;
    if p_client is not null and p_client <> c.id then
      perform platform.fail('bo_ref_other_client', jsonb_build_object('ref', v_ref, 'client', c.shop_name));
    end if;
  elsif p_client is not null then
    select * into c from platform.clients where id = p_client;
    if c.id is null then perform platform.fail('bo_not_found'); end if;
  else
    select count(distinct client_id) into v_n from platform.devices where code = v_code;
    if v_n <> 1 then perform platform.fail('bo_ref_needed'); end if;
    select cl.* into c from platform.clients cl join platform.devices d on d.client_id = cl.id where d.code = v_code limit 1;
  end if;
  perform platform.log(a, 'activation.asked', c.id, jsonb_build_object('code', v_code, 'ref', c.ref));
  return jsonb_build_object('code', v_code,
    'device_known', exists (select 1 from platform.devices where client_id = c.id and code = v_code),
    'client', platform.client_line(c, platform.can(a.role, 'money')) || jsonb_build_object('equipment', c.equipment));
end $$;

-- Every code ever made, as before, with the client's language and reference (for the message that carries it).
create or replace function public.bo_licences(p_actor uuid, p_filter jsonb default '{}'::jsonb) returns jsonb
language plpgsql as $$
declare v_q text := lower(coalesce(platform.clean(p_filter->>'q'), '')); v_status text := nullif(p_filter->>'status', '');
  v_client uuid := nullif(p_filter->>'client', '')::uuid; s platform.settings;
begin
  perform platform.actor(p_actor, 'licences');
  select * into s from platform.settings;
  return jsonb_build_object(
    'status_serial', s.status_serial, 'status_dirty', s.status_dirty,
    'stopped_count', (select count(*) from platform.licences where stopped_at is not null),
    'licences', coalesce((
      select jsonb_agg(x.line order by x.made_at desc, x.id desc) from (
        select platform.licence_line(l) || jsonb_build_object('shop_name', c.shop_name, 'city', c.city, 'whatsapp', coalesce(c.whatsapp, c.phone),
                 'email', c.email, 'lang', c.lang, 'ref', c.ref) as line,
               l.made_at, l.id
        from platform.licences l join platform.clients c on c.id = l.client_id
        where (v_client is null or l.client_id = v_client)
          and (v_q = '' or lower(l.id || ' ' || c.shop_name || ' ' || c.ref || ' ' || coalesce(l.device, '')) like '%' || v_q || '%')) x
      where v_status is null or x.line->>'status' = v_status), '[]'::jsonb));
end $$;

-- ── 4. What is due today, prepared ────────────────────────────────────────────────────────

-- Everything due, client by client, each with the action that settles it:
--   renew_paid  a subscription ending within N days that the money already received covers: renew and send the code
--   ending      a subscription ending within N days, not paid yet: a payment reminder
--   trial       a trial ending within N days, or ended: an offer
--   grace       a licence in its days of grace, or ended: a message
--   late        a late payer: a reminder, gentle or firm (it takes the place of "ending" and "grace": one message about money)
--   backup      no backup received for N days: a message asking for one
--   unsent      a code made but never sent: the message that carries it
--   to_make     a running contract without a code that says it (none yet, or outdated): make it and send it
-- Each item says whether its message already went today. Without the right to see money, an item about
-- money is not given, and no amount comes out.
create or replace function public.bo_due(p_actor uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; s platform.settings; v_today date := platform.today();
  v_money boolean; v_contract boolean; v_lic boolean; v_items jsonb[] := '{}'; c platform.clients; l jsonb; v_show jsonb;
  v_kind text; v_tpl text[]; v_offer jsonb; v_first jsonb; v_live platform.licences;
begin
  a := platform.actor(p_actor, 'clients.read');
  v_money := platform.can(a.role, 'money'); v_contract := platform.can(a.role, 'contract'); v_lic := platform.can(a.role, 'licences');
  select * into s from platform.settings;
  select platform.offer_line(o) into v_first from platform.offers o where o.is_active and o.kind <> 'trial'
    order by array_position(array['monthly', 'yearly', 'lifetime'], o.kind), o.price, lower(o.name) limit 1;
  for c in select * from platform.clients where lost_on is null order by paid_until nulls last, lower(shop_name) loop
    l := platform.client_line(c, true);
    v_show := case when v_money then l else platform.client_line(c, false) end || jsonb_build_object('offer_id', c.offer_id);
    foreach v_kind in array array['renew_paid', 'ending', 'trial', 'grace', 'late', 'backup', 'unsent', 'to_make'] loop
      continue when v_kind = 'renew_paid' and not (v_contract and v_money and c.kind in ('monthly', 'yearly') and c.price > 0
        and l->>'state' in ('active', 'grace') and (l->>'days_left')::integer <= s.due_days
        and (l->>'credit')::numeric >= c.price);
      continue when v_kind = 'ending' and not (v_money and c.kind in ('monthly', 'yearly') and l->>'state' = 'active'
        and (l->>'days_left')::integer between 0 and s.due_days and (l->>'credit')::numeric < greatest(c.price, 0.01)
        and not (l->>'pay_late')::boolean);
      continue when v_kind = 'trial' and not (l->>'state' = 'trial_ended' or (l->>'state' = 'trial' and (l->>'days_left')::integer <= s.trial_warn_days));
      continue when v_kind = 'grace' and not (v_money and l->>'state' in ('grace', 'ended') and not (l->>'pay_late')::boolean);
      continue when v_kind = 'late' and not (v_money and (l->>'pay_late')::boolean);
      continue when v_kind = 'backup' and not ('backup' = any (c.modules) and c.kind <> 'trial' and l->>'state' in ('active', 'grace')
        and c.started_on < v_today - s.backup_days and (l->>'backup_days' is null or (l->>'backup_days')::integer > s.backup_days));
      continue when v_kind = 'unsent' and not (v_lic and l->>'licence_status' = 'unsent' and l->>'state' in ('trial', 'active', 'grace'));
      continue when v_kind = 'to_make' and not (v_lic and l->>'licence_status' in ('none', 'outdated') and l->>'state' in ('trial', 'active', 'grace')
        and not (v_contract and v_money and c.kind in ('monthly', 'yearly') and c.price > 0 and (l->>'days_left')::integer <= s.due_days
                 and (l->>'credit')::numeric >= c.price));
      v_tpl := case v_kind when 'renew_paid' then array['renewed'] when 'late' then array['late_soft', 'late_firm']
                           when 'unsent' then array['code', 'renewed'] when 'to_make' then array['code', 'renewed'] else array[v_kind] end;
      v_offer := null;
      if v_kind = 'trial' then
        select platform.offer_line(o) into v_offer from platform.offers o where o.id = c.offer_id and o.kind <> 'trial';
        v_offer := coalesce(v_offer, v_first);
      end if;
      v_live := null;
      if v_kind = 'unsent' then v_live := platform.live_licence(c.id); end if;
      v_items := array_append(v_items, jsonb_build_object(
        'kind', v_kind, 'client', v_show, 'offer', v_offer,
        'licence', case when v_live.id is not null then platform.licence_line(v_live) end,
        'tone', case when v_kind = 'late' then case when (l->>'owed_since')::date + c.grace_days + 30 < v_today then 'firm' else 'soft' end end,
        'last_sent', (select max(sent_on) from platform.messages m where m.client_id = c.id and m.kind = any (v_tpl)),
        'done_today', exists (select 1 from platform.messages m where m.client_id = c.id and m.kind = any (v_tpl) and m.sent_on = v_today)));
    end loop;
  end loop;
  return jsonb_build_object('items', coalesce(to_jsonb(v_items), '[]'::jsonb),
    'clients', (select count(*) from platform.clients where lost_on is null),
    'windows', jsonb_build_object('due_days', s.due_days, 'trial_warn_days', s.trial_warn_days, 'backup_days', s.backup_days),
    'flags', jsonb_build_object(
      'no_key', not exists (select 1 from platform.signing_keys where is_active),
      'no_url', s.shop_url is null,
      'publish_list', platform.can(a.role, 'stoplist') and s.status_dirty,
      'stopped_count', (select count(*) from platform.licences where stopped_at is not null),
      'export_due', a.role = 'owner' and exists (select 1 from platform.clients)
                    and (s.last_export_at is null or s.last_export_at < platform.now() - interval '7 days'),
      'last_export_at', case when a.role = 'owner' then s.last_export_at end));
end $$;

-- ── 5. Receipts ───────────────────────────────────────────────────────────────────────────

-- One payment as its receipt shows it: its number (given in order, never twice, never skipped: a voided
-- payment keeps its number and its receipt says it was voided), the seller's business, the client, the period.
create or replace function public.bo_receipt(p_actor uuid, p_id uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; p platform.payments; c platform.clients; s platform.settings;
begin
  a := platform.actor(p_actor, 'payments');
  select * into p from platform.payments where id = p_id;
  if p.id is null then perform platform.fail('bo_not_found'); end if;
  select * into c from platform.clients where id = p.client_id;
  select * into s from platform.settings;
  return jsonb_build_object(
    'payment', jsonb_build_object('id', p.id, 'receipt_no', p.receipt_no, 'paid_on', p.paid_on, 'amount', p.amount, 'method', p.method,
      'period_from', p.period_from, 'period_to', p.period_to, 'note', p.note, 'voided', p.voided_at is not null, 'void_reason', p.void_reason,
      'made_by', (select name from platform.accounts where id = p.created_by)),
    'client', jsonb_build_object('id', c.id, 'ref', c.ref, 'lang', c.lang, 'shop_name', c.shop_name, 'owner_name', c.owner_name, 'city', c.city,
      'address', c.address, 'ice', c.ice, 'phone', coalesce(c.phone, c.whatsapp), 'kind', c.kind, 'currency', c.currency),
    'biz', platform.setup_of(s)->'biz');
end $$;

-- ── 6. Fast with hundreds of clients ──────────────────────────────────────────────────────
create index if not exists devices_client on platform.devices (client_id);
create index if not exists licences_live on platform.licences (client_id) where stopped_at is null and replaced_by is null;
