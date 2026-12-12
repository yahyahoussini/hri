-- HRI back office · 07 · The online server
-- When the back office runs on the seller's own server, the shop programs talk to it by themselves:
--   · a shop links its computer once (its client reference and its device code), then checks in every few minutes;
--   · the server hands it its newest licence code and the signed list of stopped licences, so nothing is typed in the shop;
--   · the shop sends the day's figures (when the seller watches it), its kept reports and its sealed backups;
--   · a subscription is paid from the shop: the payment renews the contract, and the new code follows by itself.
-- The functions the shops reach are platform.srv_* (never public.bo_*): the screens of the back office cannot call
-- them, and they act as "Serveur" in the journal. Nothing here opens a shop's data: figures are totals, never names.

-- ── The server acts under its own name ────────────────────────────────────────────────────

create function platform.system() returns platform.accounts language plpgsql immutable as $$
declare a platform.accounts;
begin
  a.name := 'Serveur'; a.role := 'owner'; a.is_active := true;
  return a;
end $$;

-- ── What the server does like a person would: the same rules, written once ────────────────

create function platform.renew(a platform.accounts, p_client uuid, p_periods integer, p_amount numeric, p_payment jsonb) returns jsonb
language plpgsql as $$
declare c platform.clients; r jsonb; v_amount numeric; v_pay jsonb;
begin
  select * into c from platform.clients where id = p_client;
  if c.id is null then perform platform.fail('bo_not_found'); end if;
  if c.lost_on is not null then perform platform.fail('bo_client_lost'); end if;
  if c.kind not in ('monthly', 'yearly') then perform platform.fail('bo_not_a_subscription'); end if;
  if coalesce(p_periods, 0) not between 1 and 60 then perform platform.fail('bo_number_wrong', jsonb_build_object('min', 1, 'max', 60)); end if;
  if p_amount is not null and (p_amount < 0 or p_amount > 9999999) then perform platform.fail('bo_amount_wrong'); end if;
  r := platform.renewal(c, p_periods);
  v_amount := round(coalesce(p_amount, (r->>'amount')::numeric), 2);
  update platform.clients set paid_until = (r->>'until')::date, updated_at = platform.now() where id = c.id;
  if v_amount > 0 then
    insert into platform.charges (client_id, kind, charged_on, amount, period_from, period_to, created_by)
    values (c.id, 'period', platform.today(), v_amount, (r->>'from')::date, (r->>'until')::date, a.id);
  end if;
  perform platform.log(a, 'renewal.made', c.id, jsonb_build_object('periods', p_periods, 'from', r->>'from', 'until', r->>'until', 'amount', v_amount));
  if p_payment is not null then
    v_pay := platform.record_payment(a, c.id, p_payment || jsonb_build_object('period_from', r->>'from', 'period_to', r->>'until'));
  end if;
  return jsonb_build_object('paid_until', r->>'until', 'from', r->>'from', 'amount', v_amount, 'payment', v_pay);
end $$;

create or replace function public.bo_renew(p_actor uuid, p_client uuid, p_periods integer default 1, p_amount numeric default null, p_payment jsonb default null) returns jsonb
language plpgsql as $$
begin
  return platform.renew(platform.actor(p_actor, 'contract'), p_client, p_periods, p_amount, p_payment);
end $$;

create function platform.licence_draft(a platform.accounts, p_client uuid, p_device text) returns jsonb
language plpgsql as $$
declare c platform.clients; k platform.signing_keys; prev platform.licences; v_no integer; v_reason text;
  v_device text := nullif(upper(trim(coalesce(p_device, ''))), '');
begin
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

create or replace function public.bo_licence_draft(p_actor uuid, p_client uuid, p_device text default null) returns jsonb
language plpgsql as $$
begin
  return platform.licence_draft(platform.actor(p_actor, 'licences.sign'), p_client, p_device);
end $$;

create function platform.licence_save(a platform.accounts, p_client uuid, p_licence jsonb, p_code text, p_public_key text, p_reason text) returns jsonb
language plpgsql as $$
declare c platform.clients; k platform.signing_keys; l platform.licences; v_modules text[]; v_no integer;
begin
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

create or replace function public.bo_licence_save(p_actor uuid, p_client uuid, p_licence jsonb, p_code text, p_public_key text, p_reason text default 'new') returns jsonb
language plpgsql as $$
begin
  return platform.licence_save(platform.actor(p_actor, 'licences.sign'), p_client, p_licence, p_code, p_public_key, p_reason);
end $$;

create function platform.status_list_draft() returns jsonb
language plpgsql as $$
declare k platform.signing_keys; s platform.settings;
begin
  select * into k from platform.signing_keys where is_active;
  if k.public_key is null then perform platform.fail('bo_no_key'); end if;
  select * into s from platform.settings;
  return jsonb_build_object('public_key', k.public_key, 'demo_key', k.is_demo, 'dirty', s.status_dirty,
    'list', jsonb_build_object('serial', s.status_serial + 1, 'issued', to_char(platform.now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'stopped', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'reason', stopped_reason) order by id)
                           from platform.licences where stopped_at is not null), '[]'::jsonb)));
end $$;

create or replace function public.bo_status_list_draft(p_actor uuid) returns jsonb
language plpgsql as $$
begin
  perform platform.actor(p_actor, 'stoplist');
  return platform.status_list_draft() - 'dirty';
end $$;

create function platform.status_list_save(a platform.accounts, p_list jsonb, p_body text) returns jsonb
language plpgsql as $$
declare s platform.settings; v_serial integer := (p_list->>'serial')::integer;
begin
  select * into s from platform.settings;
  if v_serial is distinct from s.status_serial + 1 then
    perform platform.fail('bo_serial_out_of_order', jsonb_build_object('expected', s.status_serial + 1));
  end if;
  if coalesce(p_body, '') = '' then perform platform.fail('bo_not_found'); end if;
  insert into platform.status_lists (serial, issued, body, stopped, made_by, made_at)
  values (v_serial, (p_list->>'issued')::timestamptz, p_body, coalesce(p_list->'stopped', '[]'::jsonb), a.id, platform.now());
  update platform.settings set status_serial = v_serial, status_dirty = false;
  perform platform.log(a, 'stoplist.published', null, jsonb_build_object('serial', v_serial, 'stopped', jsonb_array_length(coalesce(p_list->'stopped', '[]'::jsonb))));
  return jsonb_build_object('serial', v_serial);
end $$;

create or replace function public.bo_status_list_save(p_actor uuid, p_list jsonb, p_body text) returns jsonb
language plpgsql as $$
begin
  return platform.status_list_save(platform.actor(p_actor, 'stoplist'), p_list, p_body);
end $$;

create function platform.backup_import(a platform.accounts, p_backup jsonb, p_client uuid) returns jsonb
language plpgsql as $$
declare c platform.clients; s platform.settings; v_label jsonb := p_backup->'label';
  v_org uuid; v_made timestamptz; v_shop text := v_label #>> '{shop,name}'; v_id uuid := (p_backup->>'id')::uuid; v_removed integer;
begin
  if v_label is null or coalesce(v_label #>> '{shop,org_id}', '') !~ '^[0-9a-fA-F-]{36}$' or coalesce(v_label->>'made_at', '') = ''
     or coalesce(p_backup->>'content', '') = '' or v_id is null then
    perform platform.fail('bo_backup_unreadable');
  end if;
  v_org := (v_label #>> '{shop,org_id}')::uuid;
  v_made := (v_label->>'made_at')::timestamptz;
  select * into s from platform.settings;
  select * into c from platform.clients where org_id = v_org;
  if c.id is null then
    if p_client is null then
      perform platform.fail('bo_backup_client_needed', jsonb_build_object('shop', v_shop, 'city', v_label #>> '{shop,city}'));
    end if;
    select * into c from platform.clients where id = p_client;
    if c.id is null then perform platform.fail('bo_not_found'); end if;
    if c.org_id is not null and c.org_id <> v_org then
      perform platform.fail('bo_backup_other_shop', jsonb_build_object('shop', v_shop, 'client', c.shop_name));
    end if;
    update platform.clients set org_id = v_org, updated_at = platform.now() where id = c.id;
    perform platform.log(a, 'backup.shop_linked', c.id, jsonb_build_object('shop', v_shop));
  elsif p_client is not null and p_client <> c.id then
    perform platform.fail('bo_backup_other_shop', jsonb_build_object('shop', v_shop, 'client', c.shop_name));
  end if;
  if exists (select 1 from platform.backups where client_id = c.id and made_at = v_made) then
    perform platform.fail('bo_backup_exists', jsonb_build_object('client', c.shop_name));
  end if;
  insert into platform.backups (id, client_id, file_name, made_at, received_at, size_bytes, sealed, label, received_by)
  values (v_id, c.id, coalesce(platform.clean(p_backup->>'file_name'), 'backup.hribak'), v_made, platform.now(),
    coalesce((p_backup->>'size_bytes')::integer, length(p_backup->>'content')), coalesce((v_label->>'sealed')::boolean, false), v_label, a.id);
  insert into platform.backup_files (backup_id, content) values (v_id, p_backup->>'content');
  -- Keep the newest few for each client; older files leave.
  with gone as (
    delete from platform.backups where client_id = c.id and id in (
      select id from platform.backups where client_id = c.id order by made_at desc offset s.keep_backups)
    returning 1)
  select count(*) into v_removed from gone;
  perform platform.log(a, 'backup.received', c.id, jsonb_build_object('file', p_backup->>'file_name', 'made_at', v_made, 'older_removed', v_removed));
  return jsonb_build_object('id', v_id, 'client_id', c.id, 'client_name', c.shop_name, 'removed', v_removed);
end $$;

create or replace function public.bo_backup_import(p_actor uuid, p_backup jsonb, p_client uuid default null) returns jsonb
language plpgsql as $$
begin
  return platform.backup_import(platform.actor(p_actor, 'backups.write'), p_backup, p_client);
end $$;

-- ── Tables ────────────────────────────────────────────────────────────────────────────────

alter table platform.clients
  add column watch        boolean not null default true,     -- the shop sends the seller its day's totals
  add column auto_pay     boolean not null default true,     -- the next payment is prepared by itself before the end date
  add column report_mail  boolean not null default true;     -- the server e-mails the shop's kept reports to the client's address

-- A shop computer that may talk to the server. Only the print of its secret is kept.
create table platform.shop_links (
  id             uuid primary key default gen_random_uuid(),
  client_id      uuid not null references platform.clients (id) on delete cascade,
  device         text not null check (device ~ '^[A-Z0-9]{4}-[A-Z0-9]{4}$'),
  token_hash     text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at     timestamptz not null default now(),
  last_seen      timestamptz,
  app_version    text,
  licence_seen   text,                                      -- the code the shop said it runs on, at its last visit
  revoked_at     timestamptz,
  revoke_reason  text
);
create unique index shop_links_live on platform.shop_links (client_id, device) where revoked_at is null;

-- A computer the seller does not know yet (or one that asks again): it waits for his word.
create table platform.link_requests (
  id           uuid primary key default gen_random_uuid(),
  client_id    uuid not null references platform.clients (id) on delete cascade,
  device       text not null check (device ~ '^[A-Z0-9]{4}-[A-Z0-9]{4}$'),
  token_hash   text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  app_version  text,
  why          text not null check (why in ('new_device', 'again')),
  status       text not null default 'open' check (status in ('open', 'approved', 'refused')),
  created_at   timestamptz not null default now(),
  decided_at   timestamptz,
  decided_by   uuid
);
create index link_requests_open on platform.link_requests (client_id) where status = 'open';

-- The totals of a shop as of its last visit, and the last totals of each of its days.
create table platform.shop_now (
  client_id  uuid primary key references platform.clients (id) on delete cascade,
  at         timestamptz not null,
  figures    jsonb not null
);
create table platform.shop_days (
  client_id  uuid not null references platform.clients (id) on delete cascade,
  day        date not null,
  at         timestamptz not null,
  figures    jsonb not null,
  primary key (client_id, day)
);

-- The reports a shop kept after closing (day, week, month, year), as it worded them.
create table platform.shop_reports (
  id           uuid primary key default gen_random_uuid(),
  client_id    uuid not null references platform.clients (id) on delete cascade,
  kind         text not null check (kind in ('day', 'week', 'month', 'year')),
  period       text not null check (period ~ '^[0-9A-Za-z-]{4,12}$'),
  title        text,
  body         text not null,
  received_at  timestamptz not null default now(),
  mailed_at    timestamptz,
  mail_to      text,
  mail_error   text,
  unique (client_id, kind, period)
);

-- A payment asked of a client, to be made online.
create table platform.pay_requests (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references platform.clients (id) on delete cascade,
  periods       integer not null check (periods between 1 and 60),
  amount        numeric(12,2) not null check (amount > 0),
  currency      text not null default 'MAD',
  origin        text not null check (origin in ('shop', 'seller', 'auto')),
  status        text not null default 'open' check (status in ('open', 'paid', 'cancelled', 'expired', 'failed')),
  for_until     date,                                       -- the end date it was prepared for (one automatic request per end date)
  period_from   date,
  period_to     date,
  provider      text,
  provider_ref  text,
  pay_url       text,
  note          text,
  created_at    timestamptz not null default now(),
  paid_at       timestamptz,
  payment_id    uuid
);
create unique index pay_requests_open on platform.pay_requests (client_id) where status = 'open';
create index pay_requests_ref on platform.pay_requests (provider, provider_ref);

-- What the payment company gave to debit the same card again (never a card number). It leaves this table in no answer.
create table platform.pay_tokens (
  client_id  uuid primary key references platform.clients (id) on delete cascade,
  provider   text not null,
  token      text not null,
  saved_at   timestamptz not null default now()
);

-- ── A shop links its computer ─────────────────────────────────────────────────────────────

create function platform.device_code(p text) returns text language sql immutable as $$
  select case when length(x) = 8 then substr(x, 1, 4) || '-' || substr(x, 5, 4) end
  from (select upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')) as x) t
$$;

-- p_token_hash: the SHA-256 print of a secret the shop made and keeps. A reference nobody has gets the same
-- answer as a computer that waits, so the answers tell nothing about which references exist.
create function platform.srv_hello(p_ref text, p_device text, p_token_hash text, p_info jsonb default '{}'::jsonb) returns jsonb
language plpgsql as $$
declare c platform.clients; k platform.shop_links; q platform.link_requests; a platform.accounts := platform.system();
  v_ref text := upper(regexp_replace(coalesce(p_ref, ''), '[^A-Za-z0-9]', '', 'g'));
  v_device text := platform.device_code(p_device);
  v_version text := left(platform.clean(p_info->>'app_version'), 20);
  v_known boolean;
begin
  if coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' or v_device is null or length(v_ref) not between 4 and 12 then
    perform platform.fail('srv_bad_request');
  end if;
  select * into c from platform.clients where ref = v_ref and lost_on is null;
  if c.id is null then return jsonb_build_object('state', 'waiting'); end if;
  select * into k from platform.shop_links where token_hash = p_token_hash;
  if k.id is not null then
    if k.client_id <> c.id or k.device <> v_device then return jsonb_build_object('state', 'waiting'); end if;
    if k.revoked_at is not null then return jsonb_build_object('state', 'refused'); end if;
    return jsonb_build_object('state', 'linked', 'shop_name', c.shop_name);
  end if;
  select * into q from platform.link_requests where token_hash = p_token_hash;
  if q.id is not null then
    return jsonb_build_object('state', case when q.status = 'refused' and q.client_id = c.id then 'refused' else 'waiting' end);
  end if;
  v_known := exists (select 1 from platform.devices where client_id = c.id and code = v_device);
  -- Linked by itself only the first time: a computer that was linked before (its link cut by the seller, or its
  -- secret lost) asks again and waits for his word.
  if v_known and not exists (select 1 from platform.shop_links where client_id = c.id and device = v_device) then
    insert into platform.shop_links (client_id, device, token_hash, created_at, app_version)
    values (c.id, v_device, p_token_hash, platform.now(), v_version);
    perform platform.log(a, 'link.made', c.id, jsonb_build_object('device', v_device));
    return jsonb_build_object('state', 'linked', 'shop_name', c.shop_name);
  end if;
  if (select count(*) from platform.link_requests where client_id = c.id and status = 'open') >= 5 then
    return jsonb_build_object('state', 'waiting');
  end if;
  insert into platform.link_requests (client_id, device, token_hash, app_version, why, created_at)
  values (c.id, v_device, p_token_hash, v_version, case when v_known then 'again' else 'new_device' end, platform.now());
  perform platform.log(a, 'link.asked', c.id, jsonb_build_object('device', v_device));
  return jsonb_build_object('state', 'waiting');
end $$;

-- The link behind a secret's print, or a refusal. The device code must still be the one that was linked.
create function platform.srv_link(p_token_hash text, p_device text) returns platform.shop_links
language plpgsql as $$
declare k platform.shop_links;
begin
  select * into k from platform.shop_links where token_hash = coalesce(p_token_hash, '') and revoked_at is null;
  if k.id is null or k.device is distinct from platform.device_code(p_device)
     or exists (select 1 from platform.clients where id = k.client_id and lost_on is not null) then
    perform platform.fail('srv_not_linked');
  end if;
  return k;
end $$;

create function platform.pay_line(p platform.pay_requests) returns jsonb language sql stable as $$
  select jsonb_build_object('id', p.id, 'client_id', p.client_id, 'periods', p.periods, 'amount', p.amount, 'currency', p.currency,
    'origin', p.origin, 'status', p.status, 'from', p.period_from, 'until', p.period_to, 'provider', p.provider,
    'url', p.pay_url, 'note', p.note, 'created_at', p.created_at, 'paid_at', p.paid_at, 'payment_id', p.payment_id)
$$;

-- ── The visit of a shop, every few minutes ────────────────────────────────────────────────

-- p_info: {device, app_version, org_id, licence: {id}|null, list_serial, day, figures: {…}|null}
create function platform.srv_checkin(p_token_hash text, p_info jsonb) returns jsonb
language plpgsql as $$
declare k platform.shop_links; c platform.clients; l platform.licences; v_list platform.status_lists; p platform.pay_requests;
  v_org text := coalesce(p_info->>'org_id', ''); v_fig jsonb := p_info->'figures'; v_day text := coalesce(p_info->>'day', '');
  v_has text := nullif(left(coalesce(p_info #>> '{licence,id}', ''), 12), '');
  v_serial integer := case when coalesce(p_info->>'list_serial', '') ~ '^[0-9]{1,9}$' then (p_info->>'list_serial')::integer else 0 end;
begin
  k := platform.srv_link(p_token_hash, p_info->>'device');
  select * into c from platform.clients where id = k.client_id;
  update platform.shop_links set last_seen = platform.now(), licence_seen = v_has,
    app_version = coalesce(left(platform.clean(p_info->>'app_version'), 20), app_version) where id = k.id;
  if c.org_id is null and v_org ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
     and not exists (select 1 from platform.clients where org_id = v_org::uuid) then
    update platform.clients set org_id = v_org::uuid where id = c.id;
  end if;
  if c.watch and jsonb_typeof(v_fig) = 'object' and length(v_fig::text) <= 4000 then
    insert into platform.shop_now (client_id, at, figures) values (c.id, platform.now(), v_fig)
      on conflict (client_id) do update set at = excluded.at, figures = excluded.figures;
    if v_day ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      insert into platform.shop_days (client_id, day, at, figures) values (c.id, v_day::date, platform.now(), v_fig)
        on conflict (client_id, day) do update set at = excluded.at, figures = excluded.figures;
    end if;
  end if;
  -- The code this computer should run on: the newest one that is neither stopped nor replaced.
  select * into l from platform.licences where client_id = c.id and stopped_at is null and replaced_by is null
    and (device is null or device = k.device) order by made_at desc, id desc limit 1;
  if l.id is not null and l.id = v_has and l.sent_at is null then
    update platform.licences set sent_at = platform.now(), sent_how = 'server' where id = l.id;
  end if;
  select * into v_list from platform.status_lists order by serial desc limit 1;
  select * into p from platform.pay_requests where client_id = c.id and status = 'open';
  return jsonb_build_object(
    'shop_name', c.shop_name, 'time', platform.now(),
    'watch', c.watch, 'reports', c.report_mail, 'backup', 'backup' = any (c.modules),
    'licence', case when l.id is not null and l.id is distinct from v_has then jsonb_build_object('id', l.id, 'code', l.code) end,
    'stop_list', case when v_list.serial > v_serial then v_list.body end,
    'pay', case when p.id is not null then platform.pay_line(p) - 'client_id' - 'note' - 'payment_id' end,
    'contract', jsonb_build_object('kind', c.kind, 'paid_until', c.paid_until, 'state', platform.state_of(c), 'price', c.price,
      'currency', c.currency, 'can_pay', c.kind in ('monthly', 'yearly') and c.price > 0));
end $$;

-- p_report: {device, kind, period, title, body, to}. Kept once for each period; a second sending replaces the text.
-- "to" is the address the shop's owner chose for his reports: one address, and at most 12 mails a day for a shop.
create function platform.srv_report(p_token_hash text, p_report jsonb) returns jsonb
language plpgsql as $$
declare k platform.shop_links; c platform.clients; r platform.shop_reports;
  v_kind text := coalesce(p_report->>'kind', ''); v_period text := coalesce(p_report->>'period', ''); v_body text := coalesce(p_report->>'body', '');
  v_to text := lower(trim(coalesce(p_report->>'to', ''))); v_mail boolean;
begin
  k := platform.srv_link(p_token_hash, p_report->>'device');
  select * into c from platform.clients where id = k.client_id;
  if v_kind not in ('day', 'week', 'month', 'year') or v_period !~ '^[0-9A-Za-z-]{4,12}$' or length(v_body) not between 1 and 20000 then
    perform platform.fail('srv_bad_request');
  end if;
  insert into platform.shop_reports (client_id, kind, period, title, body, received_at)
  values (c.id, v_kind, v_period, left(platform.clean(p_report->>'title'), 160), v_body, platform.now())
  on conflict (client_id, kind, period) do update set title = excluded.title, body = excluded.body, received_at = excluded.received_at
  returning * into r;
  if v_to !~ '^[^[:space:]@<>,;:"]+@[^[:space:]@<>,;:"]+[.][a-z0-9-]{2,}$' or length(v_to) > 120 then v_to := null; end if;
  v_mail := c.report_mail and v_to is not null and r.mailed_at is null
    and (select count(*) from platform.shop_reports x where x.client_id = c.id and x.mailed_at > platform.now() - interval '1 day') < 12;
  return jsonb_build_object('id', r.id, 'mail', v_mail, 'already', r.mailed_at is not null, 'to', v_to, 'shop_name', c.shop_name,
    'lang', c.lang, 'title', r.title, 'body', r.body);
end $$;

create function platform.srv_report_mailed(p_id uuid, p_to text, p_error text default null) returns void
language sql as $$
  update platform.shop_reports set mailed_at = case when p_error is null then platform.now() else mailed_at end,
    mail_to = p_to, mail_error = left(p_error, 300) where id = p_id
$$;

-- A sealed backup sent by the shop. One that is already here is not an error.
create function platform.srv_backup(p_token_hash text, p_device text, p_backup jsonb) returns jsonb
language plpgsql as $$
declare k platform.shop_links; c platform.clients;
begin
  k := platform.srv_link(p_token_hash, p_device);
  select * into c from platform.clients where id = k.client_id;
  if not ('backup' = any (c.modules)) then perform platform.fail('srv_not_included'); end if;
  begin
    return platform.backup_import(platform.system(), p_backup, c.id) || jsonb_build_object('again', false);
  exception when sqlstate 'P0001' then
    if sqlerrm = 'bo:bo_backup_exists' then return jsonb_build_object('again', true); end if;
    raise;
  end;
end $$;

-- ── Paying online ─────────────────────────────────────────────────────────────────────────

-- One request at a time for a client. Asking again changes the number of periods while nobody started to pay.
create function platform.pay_open(a platform.accounts, p_client uuid, p_periods integer, p_origin text) returns platform.pay_requests
language plpgsql as $$
declare c platform.clients; p platform.pay_requests; r jsonb;
begin
  select * into c from platform.clients where id = p_client;
  if c.id is null then perform platform.fail('bo_not_found'); end if;
  if c.lost_on is not null then perform platform.fail('bo_client_lost'); end if;
  if c.kind not in ('monthly', 'yearly') then perform platform.fail('bo_not_a_subscription'); end if;
  if c.price <= 0 then perform platform.fail('bo_amount_wrong'); end if;
  if coalesce(p_periods, 0) not between 1 and 60 then perform platform.fail('bo_number_wrong', jsonb_build_object('min', 1, 'max', 60)); end if;
  r := platform.renewal(c, p_periods);
  select * into p from platform.pay_requests where client_id = c.id and status = 'open';
  if p.id is not null then
    if p.periods <> p_periods and p.provider_ref is null then
      update platform.pay_requests set periods = p_periods, amount = (r->>'amount')::numeric, period_from = (r->>'from')::date,
        period_to = (r->>'until')::date where id = p.id returning * into p;
    end if;
    return p;
  end if;
  insert into platform.pay_requests (client_id, periods, amount, currency, origin, for_until, period_from, period_to, created_at)
  values (c.id, p_periods, (r->>'amount')::numeric, c.currency, p_origin, c.paid_until, (r->>'from')::date, (r->>'until')::date, platform.now())
  returning * into p;
  perform platform.log(a, 'pay.asked', c.id, jsonb_build_object('amount', p.amount, 'periods', p.periods, 'origin', p.origin));
  return p;
end $$;

-- The owner of a shop asks to pay from his screen: the request, and what the payment page needs to name him.
create function platform.srv_pay_open(p_token_hash text, p_device text, p_periods integer default 1) returns jsonb
language plpgsql as $$
declare k platform.shop_links; c platform.clients; p platform.pay_requests;
begin
  k := platform.srv_link(p_token_hash, p_device);
  select * into c from platform.clients where id = k.client_id;
  p := platform.pay_open(platform.system(), c.id, coalesce(p_periods, 1), 'shop');
  return platform.pay_line(p) || jsonb_build_object('client', jsonb_build_object('ref', c.ref, 'shop_name', c.shop_name,
    'owner_name', c.owner_name, 'email', c.email, 'phone', c.phone, 'lang', c.lang, 'kind', c.kind));
end $$;

create function platform.srv_pay_started(p_id uuid, p_provider text, p_ref text, p_url text) returns void
language sql as $$
  update platform.pay_requests set provider = p_provider, provider_ref = p_ref, pay_url = p_url where id = p_id and status = 'open'
$$;

-- The payment company says the money arrived. Renews the contract and records the payment in one go; said twice, it
-- answers the same and changes nothing. Money that arrives for a request that was cancelled or expired is still honoured.
create function platform.pay_confirm(a platform.accounts, p_id uuid, p_provider text, p_ref text, p_amount numeric, p_method text, p_token text) returns jsonb
language plpgsql as $$
declare p platform.pay_requests; c platform.clients; r jsonb; v_pay uuid := gen_random_uuid();
  v_payment jsonb;
begin
  select * into p from platform.pay_requests where id = p_id for update;
  if p.id is null then perform platform.fail('srv_unknown'); end if;
  select * into c from platform.clients where id = p.client_id;
  if p.status = 'paid' then
    return jsonb_build_object('ok', true, 'again', true, 'client_id', c.id, 'paid_until', c.paid_until);
  end if;
  if p_amount is null or p_amount < p.amount then
    update platform.pay_requests set status = 'failed', provider = p_provider, provider_ref = p_ref,
      note = 'Montant reçu ' || coalesce(p_amount::text, '?') || ' au lieu de ' || p.amount::text where id = p.id;
    perform platform.log(a, 'pay.refused', c.id, jsonb_build_object('asked', p.amount, 'received', p_amount, 'provider', p_provider));
    return jsonb_build_object('ok', false, 'reason', 'amount', 'client_id', c.id);
  end if;
  v_payment := jsonb_build_object('id', v_pay, 'amount', p_amount, 'paid_on', platform.today(), 'method', p_method,
    'note', case when p_provider is null then 'Demande de paiement réglée'
                 else 'Paiement en ligne · ' || p_provider || ' · ' || coalesce(p_ref, '') end);
  if c.kind in ('monthly', 'yearly') and c.lost_on is null then
    r := platform.renew(a, c.id, p.periods, p.amount, v_payment);
  else
    -- The contract changed since the request: the money is recorded, nothing is renewed, the seller decides.
    r := jsonb_build_object('payment', platform.record_payment(a, c.id, v_payment), 'paid_until', c.paid_until);
  end if;
  update platform.pay_requests set status = 'paid', paid_at = platform.now(), provider = p_provider, provider_ref = p_ref, payment_id = v_pay
    where id = p.id;
  if p_token is not null and p_provider is not null and length(p_token) between 8 and 400 and c.auto_pay then
    insert into platform.pay_tokens (client_id, provider, token, saved_at) values (c.id, p_provider, p_token, platform.now())
      on conflict (client_id) do update set provider = excluded.provider, token = excluded.token, saved_at = excluded.saved_at;
  end if;
  perform platform.log(a, 'pay.received', c.id, jsonb_build_object('amount', p_amount, 'provider', p_provider, 'periods', p.periods,
    'until', r->>'paid_until', 'receipt_no', r #>> '{payment,receipt_no}'));
  return jsonb_build_object('ok', true, 'again', false, 'client_id', c.id, 'paid_until', r->>'paid_until',
    'receipt_no', r #>> '{payment,receipt_no}', 'renewed', c.kind in ('monthly', 'yearly') and c.lost_on is null);
end $$;

create function platform.srv_pay_confirm(p_id uuid, p_provider text, p_ref text, p_amount numeric, p_token text default null) returns jsonb
language sql as $$
  select platform.pay_confirm(platform.system(), p_id, p_provider, p_ref, p_amount, 'card', p_token)
$$;

create function platform.srv_pay_find(p_provider text, p_ref text) returns uuid language sql stable as $$
  select id from platform.pay_requests where provider = p_provider and provider_ref = p_ref order by created_at desc limit 1
$$;

-- ── What the server does by itself, every hour ────────────────────────────────────────────

-- Old requests leave; each subscription that ends soon gets its payment request (once for each end date), when
-- its shop is linked and its credit does not already cover the price. Answers the requests a saved card can pay.
create function platform.srv_daily() returns jsonb
language plpgsql as $$
declare s platform.settings; c platform.clients; p platform.pay_requests; a platform.accounts := platform.system();
  v_asked integer := 0; v_expired integer; v_charge jsonb[] := '{}';
begin
  select * into s from platform.settings;
  with gone as (
    update platform.pay_requests set status = 'expired' where status = 'open' and created_at < platform.now() - interval '30 days' returning 1)
  select count(*) into v_expired from gone;
  for c in select * from platform.clients where lost_on is null and auto_pay and kind in ('monthly', 'yearly') and price > 0
             and paid_until - platform.today() <= s.due_days order by paid_until loop
    continue when not exists (select 1 from platform.shop_links where client_id = c.id and revoked_at is null);
    continue when exists (select 1 from platform.pay_requests where client_id = c.id and status = 'open');
    continue when exists (select 1 from platform.pay_requests where client_id = c.id and origin = 'auto' and for_until = c.paid_until);
    continue when (platform.money_of(c)->>'credit')::numeric >= c.price;
    continue when exists (select 1 from platform.licences l where l.client_id = c.id and l.stopped_at is not null
                          and l.id = (platform.last_licence(c.id)).id);
    p := platform.pay_open(a, c.id, 1, 'auto');
    v_asked := v_asked + 1;
  end loop;
  for p in select q.* from platform.pay_requests q join platform.pay_tokens t on t.client_id = q.client_id
           where q.status = 'open' and q.provider_ref is null loop
    v_charge := array_append(v_charge, platform.pay_line(p) || (select jsonb_build_object('token', t.token, 'token_provider', t.provider,
      'shop_name', c2.shop_name, 'ref', c2.ref) from platform.pay_tokens t join platform.clients c2 on c2.id = t.client_id where t.client_id = p.client_id));
  end loop;
  return jsonb_build_object('asked', v_asked, 'expired', v_expired, 'charge', to_jsonb(v_charge));
end $$;

-- The clients whose running contract has no code that says it, and whose computer is linked: the server makes it
-- (when it holds the signing key), for the computer the last code was for, or the only one linked.
create function platform.srv_to_sign() returns jsonb
language plpgsql as $$
declare c platform.clients; prev platform.licences; v_device text; v_out jsonb[] := '{}'; v_n integer;
begin
  if not exists (select 1 from platform.signing_keys where is_active) then return '[]'::jsonb; end if;
  for c in select * from platform.clients where lost_on is null order by created_at loop
    continue when platform.licence_status(c) not in ('none', 'outdated') or platform.state_of(c) not in ('trial', 'active', 'grace');
    prev := platform.live_licence(c.id);
    v_device := null;
    if prev.device is not null and exists (select 1 from platform.shop_links where client_id = c.id and device = prev.device and revoked_at is null)
       and exists (select 1 from platform.devices where client_id = c.id and code = prev.device) then
      v_device := prev.device;
    else
      select count(*), min(k.device) into v_n, v_device from platform.shop_links k
        where k.client_id = c.id and k.revoked_at is null
          and exists (select 1 from platform.devices d where d.client_id = c.id and d.code = k.device);
      if v_n <> 1 then v_device := null; end if;
    end if;
    continue when v_device is null;
    v_out := array_append(v_out, jsonb_build_object('client_id', c.id, 'device', v_device, 'shop_name', c.shop_name));
  end loop;
  return to_jsonb(v_out);
end $$;

-- ── The seller's side: who is linked, what each shop does today, who asks to pay ──────────

create function platform.link_line(k platform.shop_links) returns jsonb language sql stable as $$
  select jsonb_build_object('id', k.id, 'device', k.device, 'created_at', k.created_at, 'last_seen', k.last_seen,
    'app_version', k.app_version, 'licence_seen', k.licence_seen,
    'minutes', case when k.last_seen is null then null else floor(extract(epoch from (platform.now() - k.last_seen)) / 60)::integer end,
    'online', k.last_seen is not null and k.last_seen > platform.now() - interval '15 minutes')
$$;

create function public.bo_supervision(p_actor uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; v_money boolean; v_today date := platform.today();
begin
  a := platform.actor(p_actor, 'clients.read');
  v_money := platform.can(a.role, 'money');
  return jsonb_build_object(
    'shops', coalesce((
      select jsonb_agg(jsonb_build_object(
          'client_id', c.id, 'shop_name', c.shop_name, 'city', c.city, 'ref', c.ref, 'kind', c.kind, 'state', platform.state_of(c),
          'paid_until', c.paid_until, 'days_left', case when c.paid_until is null then null else c.paid_until - v_today end,
          'licence_status', platform.licence_status(c), 'watch', c.watch, 'auto_pay', c.auto_pay, 'report_mail', c.report_mail,
          'has_email', c.email is not null, 'saved_card', exists (select 1 from platform.pay_tokens t where t.client_id = c.id),
          'link', (select platform.link_line(k) from platform.shop_links k where k.client_id = c.id and k.revoked_at is null
                   order by k.last_seen desc nulls last limit 1),
          'links', (select count(*) from platform.shop_links k where k.client_id = c.id and k.revoked_at is null),
          'figures', case when c.watch then n.figures end, 'figures_at', case when c.watch then n.at end,
          'today', case when c.watch then (select d.figures from platform.shop_days d where d.client_id = c.id and d.day = v_today) end,
          'pay', case when v_money then (select platform.pay_line(p) from platform.pay_requests p where p.client_id = c.id and p.status = 'open') end)
        order by (select max(k.last_seen) from platform.shop_links k where k.client_id = c.id and k.revoked_at is null) desc nulls last, lower(c.shop_name))
      from platform.clients c left join platform.shop_now n on n.client_id = c.id
      where c.lost_on is null), '[]'::jsonb),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object('id', q.id, 'client_id', q.client_id, 'shop_name', c.shop_name, 'city', c.city, 'device', q.device,
          'why', q.why, 'created_at', q.created_at, 'app_version', q.app_version) order by q.created_at)
      from platform.link_requests q join platform.clients c on c.id = q.client_id where q.status = 'open'), '[]'::jsonb),
    'pays', case when v_money then coalesce((
      select jsonb_agg(x.line order by x.created_at desc) from (
        select platform.pay_line(p) || jsonb_build_object('shop_name', c.shop_name) as line, p.created_at
        from platform.pay_requests p join platform.clients c on c.id = p.client_id order by p.created_at desc limit 30) x), '[]'::jsonb) end,
    'totals', jsonb_build_object(
      'clients', (select count(*) from platform.clients where lost_on is null),
      'linked', (select count(distinct client_id) from platform.shop_links k join platform.clients c on c.id = k.client_id
                 where k.revoked_at is null and c.lost_on is null),
      'online', (select count(distinct client_id) from platform.shop_links k join platform.clients c on c.id = k.client_id
                 where k.revoked_at is null and c.lost_on is null and k.last_seen > platform.now() - interval '15 minutes'),
      'sales_today', (select coalesce(sum(case when coalesce(d.figures->>'sales_total', '') ~ '^-?[0-9]+(\.[0-9]+)?$' then (d.figures->>'sales_total')::numeric else 0 end), 0)
                      from platform.shop_days d join platform.clients c on c.id = d.client_id where d.day = v_today and c.watch and c.lost_on is null),
      'tickets_today', (select coalesce(sum(case when coalesce(d.figures->>'tickets', '') ~ '^[0-9]+$' then (d.figures->>'tickets')::integer else 0 end), 0)
                        from platform.shop_days d join platform.clients c on c.id = d.client_id where d.day = v_today and c.watch and c.lost_on is null),
      'pay_open', (select count(*) from platform.pay_requests where status = 'open')));
end $$;

-- One shop closely: its links, its totals now, its last days, its last reports.
create function public.bo_shop_watch(p_actor uuid, p_client uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; c platform.clients;
begin
  a := platform.actor(p_actor, 'clients.read');
  select * into c from platform.clients where id = p_client;
  if c.id is null then perform platform.fail('bo_not_found'); end if;
  return jsonb_build_object(
    'client_id', c.id, 'shop_name', c.shop_name, 'ref', c.ref, 'watch', c.watch, 'auto_pay', c.auto_pay, 'report_mail', c.report_mail,
    'email', c.email, 'saved_card', exists (select 1 from platform.pay_tokens t where t.client_id = c.id),
    'links', coalesce((select jsonb_agg(platform.link_line(k) || jsonb_build_object('revoked_at', k.revoked_at) order by k.created_at desc)
                       from platform.shop_links k where k.client_id = c.id), '[]'::jsonb),
    'now', case when c.watch then (select jsonb_build_object('at', n.at, 'figures', n.figures) from platform.shop_now n where n.client_id = c.id) end,
    'days', case when c.watch then coalesce((select jsonb_agg(jsonb_build_object('day', d.day, 'figures', d.figures) order by d.day desc)
                 from (select * from platform.shop_days where client_id = c.id order by day desc limit 31) d), '[]'::jsonb) else '[]'::jsonb end,
    'reports', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'period', r.period, 'title', r.title,
                   'received_at', r.received_at, 'mailed_at', r.mailed_at, 'mail_to', r.mail_to, 'mail_error', r.mail_error) order by r.received_at desc)
                 from (select * from platform.shop_reports where client_id = c.id order by received_at desc limit 40) r), '[]'::jsonb),
    'pays', case when platform.can(a.role, 'money') then coalesce((select jsonb_agg(platform.pay_line(p) order by p.created_at desc)
                 from (select * from platform.pay_requests where client_id = c.id order by created_at desc limit 20) p), '[]'::jsonb) end);
end $$;

create function public.bo_shop_report(p_actor uuid, p_id uuid) returns jsonb
language plpgsql as $$
declare r platform.shop_reports;
begin
  perform platform.actor(p_actor, 'clients.read');
  select * into r from platform.shop_reports where id = p_id;
  if r.id is null then perform platform.fail('bo_not_found'); end if;
  return jsonb_build_object('id', r.id, 'client_id', r.client_id, 'kind', r.kind, 'period', r.period, 'title', r.title, 'body', r.body,
    'received_at', r.received_at, 'mailed_at', r.mailed_at, 'mail_to', r.mail_to);
end $$;

-- The seller says yes to a computer that asked: it joins the client's computers and is linked; one that was linked
-- under the same code before stops being trusted.
create function public.bo_link_approve(p_actor uuid, p_id uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; q platform.link_requests;
begin
  a := platform.actor(p_actor, 'clients.write');
  select * into q from platform.link_requests where id = p_id and status = 'open';
  if q.id is null then perform platform.fail('bo_not_found'); end if;
  if not exists (select 1 from platform.devices where client_id = q.client_id and code = q.device) then
    insert into platform.devices (client_id, code) values (q.client_id, q.device);
    perform platform.log(a, 'device.added', q.client_id, jsonb_build_object('code', q.device));
  end if;
  update platform.shop_links set revoked_at = platform.now(), revoke_reason = 'replaced'
    where client_id = q.client_id and device = q.device and revoked_at is null;
  insert into platform.shop_links (client_id, device, token_hash, created_at, app_version)
  values (q.client_id, q.device, q.token_hash, platform.now(), q.app_version);
  update platform.link_requests set status = 'approved', decided_at = platform.now(), decided_by = a.id where id = q.id;
  perform platform.log(a, 'link.approved', q.client_id, jsonb_build_object('device', q.device, 'why', q.why));
  return jsonb_build_object('client_id', q.client_id, 'device', q.device);
end $$;

create function public.bo_link_refuse(p_actor uuid, p_id uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; q platform.link_requests;
begin
  a := platform.actor(p_actor, 'clients.write');
  update platform.link_requests set status = 'refused', decided_at = platform.now(), decided_by = a.id
    where id = p_id and status = 'open' returning * into q;
  if q.id is null then perform platform.fail('bo_not_found'); end if;
  perform platform.log(a, 'link.refused', q.client_id, jsonb_build_object('device', q.device));
  return jsonb_build_object('ok', true);
end $$;

-- A linked computer stops being trusted (sold, stolen, replaced). The shop keeps working on its code; it only
-- stops talking to the server until it is linked again.
create function public.bo_link_revoke(p_actor uuid, p_id uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; k platform.shop_links;
begin
  a := platform.actor(p_actor, 'clients.write');
  update platform.shop_links set revoked_at = platform.now(), revoke_reason = 'seller'
    where id = p_id and revoked_at is null returning * into k;
  if k.id is null then perform platform.fail('bo_not_found'); end if;
  perform platform.log(a, 'link.revoked', k.client_id, jsonb_build_object('device', k.device));
  return jsonb_build_object('ok', true);
end $$;

-- p_options: any of {watch, auto_pay, report_mail}. Only what is given changes.
create function public.bo_shop_options(p_actor uuid, p_client uuid, p_options jsonb) returns jsonb
language plpgsql as $$
declare a platform.accounts; c platform.clients;
begin
  a := platform.actor(p_actor, case when p_options ? 'auto_pay' then 'contract' else 'clients.write' end);
  update platform.clients set
    watch = coalesce((p_options->>'watch')::boolean, watch),
    auto_pay = coalesce((p_options->>'auto_pay')::boolean, auto_pay),
    report_mail = coalesce((p_options->>'report_mail')::boolean, report_mail),
    updated_at = platform.now()
  where id = p_client returning * into c;
  if c.id is null then perform platform.fail('bo_not_found'); end if;
  if p_options ? 'watch' and not c.watch then
    -- watching is off: the server keeps none of this shop's figures, today's or past days'
    delete from platform.shop_now where client_id = c.id;
    delete from platform.shop_days where client_id = c.id;
  end if;
  if p_options ? 'auto_pay' and not c.auto_pay then
    delete from platform.pay_tokens where client_id = c.id;
  end if;
  perform platform.log(a, 'shop.options', c.id, p_options);
  return jsonb_build_object('watch', c.watch, 'auto_pay', c.auto_pay, 'report_mail', c.report_mail);
end $$;

-- The seller asks a client to pay online: the shop shows it at its next visit.
create function public.bo_pay_ask(p_actor uuid, p_client uuid, p_periods integer default 1) returns jsonb
language plpgsql as $$
begin
  return platform.pay_line(platform.pay_open(platform.actor(p_actor, 'payments'), p_client, p_periods, 'seller'));
end $$;

-- The client paid this request by hand: the contract is renewed and the payment recorded in one click.
create function public.bo_pay_paid(p_actor uuid, p_id uuid, p_method text default 'cash') returns jsonb
language plpgsql as $$
declare a platform.accounts; p platform.pay_requests;
begin
  a := platform.actor(p_actor, 'payments');
  if not platform.can(a.role, 'contract') then perform platform.fail('bo_not_allowed', jsonb_build_object('right', 'contract')); end if;
  if coalesce(p_method, '') not in ('cash', 'transfer', 'cheque', 'card', 'other') then perform platform.fail('bo_method_wrong'); end if;
  select * into p from platform.pay_requests where id = p_id and status = 'open';
  if p.id is null then perform platform.fail('bo_not_found'); end if;
  return platform.pay_confirm(a, p.id, null, null, p.amount, p_method, null);
end $$;

create function public.bo_pay_cancel(p_actor uuid, p_id uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; p platform.pay_requests;
begin
  a := platform.actor(p_actor, 'payments');
  update platform.pay_requests set status = 'cancelled' where id = p_id and status = 'open' returning * into p;
  if p.id is null then perform platform.fail('bo_not_found'); end if;
  perform platform.log(a, 'pay.cancelled', p.client_id, jsonb_build_object('amount', p.amount));
  return jsonb_build_object('ok', true);
end $$;

-- ── Signing on the server (only when it was given the signing passphrase) ─────────────────

create function platform.srv_key() returns jsonb language sql stable as $$
  select jsonb_build_object('public_key', k.public_key, 'sealed', k.sealed, 'is_demo', k.is_demo) from platform.signing_keys k where k.is_active
$$;

create function platform.srv_licence_draft(p_client uuid, p_device text) returns jsonb language sql as $$
  select platform.licence_draft(platform.system(), p_client, p_device)
$$;

create function platform.srv_licence_save(p_client uuid, p_licence jsonb, p_code text, p_public_key text, p_reason text) returns jsonb language sql as $$
  select platform.licence_save(platform.system(), p_client, p_licence, p_code, p_public_key, p_reason)
$$;

-- The list of stopped licences waiting to be signed again, or null when the published one still says it all.
create function platform.srv_list_draft() returns jsonb language plpgsql as $$
begin
  if not (select status_dirty from platform.settings) or not exists (select 1 from platform.signing_keys where is_active) then return null; end if;
  return platform.status_list_draft();
end $$;

create function platform.srv_list_save(p_list jsonb, p_body text) returns jsonb language sql as $$
  select platform.status_list_save(platform.system(), p_list, p_body)
$$;
