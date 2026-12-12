-- HRI back office · 03 · Clients, their contract, what they owe and paid, their licence codes

-- ── Dates ─────────────────────────────────────────────────────────────────────────────────

-- The last paid day after p_count more months (or years). A contract that started on the 31st
-- ends on the last day of shorter months and comes back to the 31st afterwards.
create function platform.next_until(p_from date, p_kind text, p_count integer, p_anchor date) returns date
language plpgsql immutable as $$
declare
  v_anchor integer := extract(day from coalesce(p_anchor, p_from))::integer;
  v_from_last integer := extract(day from (date_trunc('month', p_from) + interval '1 month - 1 day'))::integer;
  v_day integer; v_month date; v_last integer;
begin
  if extract(day from p_from)::integer = least(v_anchor, v_from_last) then v_day := v_anchor;
  else v_day := extract(day from p_from)::integer; end if;
  v_month := (date_trunc('month', p_from) + make_interval(months => case p_kind when 'yearly' then 12 * p_count else p_count end))::date;
  v_last := extract(day from (v_month + interval '1 month - 1 day'))::integer;
  return v_month + (least(v_day, v_last) - 1);
end $$;

-- ── Where a client stands ─────────────────────────────────────────────────────────────────

create function platform.last_licence(p_client uuid) returns platform.licences language sql stable as $$
  select * from platform.licences where client_id = p_client order by made_at desc, id desc limit 1
$$;
create function platform.live_licence(p_client uuid) returns platform.licences language sql stable as $$
  select * from platform.licences where client_id = p_client and stopped_at is null order by made_at desc, id desc limit 1
$$;

-- trial · trial_ended · active · grace (date passed, still inside the days of grace) · ended · stopped · lost
create function platform.state_of(c platform.clients) returns text
language plpgsql stable as $$
declare l platform.licences; v_today date := platform.today();
begin
  if c.lost_on is not null then return 'lost'; end if;
  l := platform.last_licence(c.id);
  if l.id is not null and l.stopped_at is not null then return 'stopped'; end if;
  if c.kind = 'lifetime' then return 'active'; end if;
  if c.kind = 'trial' then return case when v_today <= c.paid_until then 'trial' else 'trial_ended' end; end if;
  if v_today <= c.paid_until then return 'active'; end if;
  if v_today <= c.paid_until + c.grace_days then return 'grace'; end if;
  return 'ended';
end $$;

-- none · outdated (the contract changed since the last code) · unsent · ok · stopped
create function platform.licence_status(c platform.clients) returns text
language plpgsql stable as $$
declare l platform.licences; v_last platform.licences;
begin
  v_last := platform.last_licence(c.id);
  if v_last.id is null then return 'none'; end if;
  if v_last.stopped_at is not null then return 'stopped'; end if;
  l := v_last;
  if l.kind <> c.kind or l.until is distinct from c.paid_until or l.grace <> c.grace_days or l.tills <> c.tills
     or not (l.modules @> c.modules and l.modules <@ c.modules)
     or l.service_until is distinct from (case when c.kind = 'lifetime' then c.service_until end) then
    return 'outdated';
  end if;
  if l.sent_at is null then return 'unsent'; end if;
  return 'ok';
end $$;

-- What was asked, what was paid, what is still owed and since when (oldest charge not covered yet).
create function platform.money_of(c platform.clients) returns jsonb
language plpgsql stable as $$
declare v_charged numeric; v_paid numeric; v_since date; v_owed numeric;
begin
  select coalesce(sum(amount), 0) into v_charged from platform.charges where client_id = c.id and cancelled_at is null;
  select coalesce(sum(amount), 0) into v_paid from platform.payments where client_id = c.id and voided_at is null;
  v_owed := greatest(v_charged - v_paid, 0);
  if v_owed > 0 then
    select x.charged_on into v_since from (
      select charged_on, sum(amount) over (order by charged_on, created_at, id) as cum
      from platform.charges where client_id = c.id and cancelled_at is null) x
    where x.cum > v_paid order by x.charged_on limit 1;
  end if;
  return jsonb_build_object('charged', v_charged, 'paid', v_paid, 'owed', v_owed, 'credit', greatest(v_paid - v_charged, 0),
    'owed_since', v_since, 'pay_late', v_owed > 0 and v_since is not null and v_since + c.grace_days < platform.today());
end $$;

-- One client as the lists show it. Without p_money, nothing about prices or payments comes out.
create function platform.client_line(c platform.clients, p_money boolean) returns jsonb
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
    'id', c.id, 'shop_name', c.shop_name, 'owner_name', c.owner_name, 'city', c.city, 'phone', c.phone, 'whatsapp', c.whatsapp, 'email', c.email,
    'kind', c.kind, 'started_on', c.started_on, 'paid_until', c.paid_until, 'grace_days', c.grace_days, 'tills', c.tills,
    'modules', to_jsonb(c.modules), 'service_until', c.service_until,
    'state', v_state, 'days_left', v_left, 'licence_status', v_lic, 'licence_id', v_live.id, 'licence_sent', v_live.sent_at is not null,
    'last_backup_at', v_last, 'backup_days', v_days, 'consent_on', c.consent_on, 'lost_on', c.lost_on, 'is_demo', c.is_demo, 'todo', v_todo)
    || case when p_money then jsonb_build_object('price', c.price, 'currency', c.currency) || v_money else '{}'::jsonb end;
end $$;

-- ── The list and the file ─────────────────────────────────────────────────────────────────

-- p_filter: {q, state: trial|active|grace|ended|stopped|lost, city, kind, ending: true (ends within 30 days), late: true (payment late), todo}
create function public.bo_clients(p_actor uuid, p_filter jsonb default '{}'::jsonb) returns jsonb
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
        where (v_q = '' or lower(concat_ws(' ', c.shop_name, c.owner_name, c.city, c.phone, c.whatsapp, c.ice, c.email)) like '%' || v_q || '%')
          and (v_city is null or c.city = v_city) and (v_kind is null or c.kind = v_kind)) x
  where (v_state is null or x.line->>'state' = v_state or (v_state = 'ended' and x.line->>'state' = 'trial_ended'))
    and (not v_ending or (x.line->>'state' not in ('lost', 'stopped') and (x.line->>'days_left')::integer between 0 and 30))
    and (not v_late or (x.line->>'pay_late')::boolean)
    and (v_todo is null or x.line->>'todo' = v_todo);
  return jsonb_build_object('clients', v_lines, 'total', (select count(*) from platform.clients),
    'cities', coalesce((select jsonb_agg(city order by city) from (select distinct city from platform.clients where city is not null) t), '[]'::jsonb));
end $$;

create function public.bo_client(p_actor uuid, p_id uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; c platform.clients; v_money boolean; v_lic boolean;
begin
  a := platform.actor(p_actor, 'clients.read');
  v_money := platform.can(a.role, 'money'); v_lic := platform.can(a.role, 'licences');
  select * into c from platform.clients where id = p_id;
  if c.id is null then perform platform.fail('bo_not_found'); end if;
  return jsonb_build_object(
    'client', platform.client_line(c, v_money) || jsonb_build_object('address', c.address, 'ice', c.ice, 'notes', c.notes,
        'consent_how', c.consent_how, 'org_id', c.org_id, 'lost_reason', c.lost_reason, 'created_at', c.created_at),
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

-- ── Saving a client and his contract ──────────────────────────────────────────────────────

create function platform.set_contract(a platform.accounts, p_client uuid, p_contract jsonb, p_new boolean) returns void
language plpgsql as $$
declare o platform.clients; s platform.settings;
  v_kind text := p_contract->>'kind'; v_price numeric := coalesce(nullif(p_contract->>'price', '')::numeric, 0);
  v_start date := coalesce(nullif(p_contract->>'started_on', '')::date, platform.today());
  v_until date := nullif(p_contract->>'paid_until', '')::date;
  v_grace integer := coalesce(nullif(p_contract->>'grace_days', '')::integer, 0);
  v_tills integer := coalesce(nullif(p_contract->>'tills', '')::integer, 1);
  v_service date := nullif(p_contract->>'service_until', '')::date;
  v_all text[] := array['credit', 'stock', 'purchases', 'charges', 'staff', 'reports', 'backup'];
  v_modules text[]; v_bad text; v_before jsonb; v_after jsonb;
begin
  select * into o from platform.clients where id = p_client;
  select * into s from platform.settings;
  if coalesce(v_kind, '') not in ('trial', 'lifetime', 'monthly', 'yearly') then perform platform.fail('bo_kind_wrong'); end if;
  if v_price < 0 or v_price > 9999999 then perform platform.fail('bo_amount_wrong'); end if;
  if v_kind = 'lifetime' then v_until := null;
  elsif v_until is null then
    v_until := case when v_kind = 'trial' then v_start + s.trial_days else platform.next_until(v_start, v_kind, 1, v_start) end;
  end if;
  if v_kind <> 'lifetime' then v_service := null; end if;
  if v_until is not null and v_until < v_start then perform platform.fail('bo_dates_wrong'); end if;
  if v_grace not between 0 and 60 then perform platform.fail('bo_number_wrong', jsonb_build_object('min', 0, 'max', 60)); end if;
  if v_tills not between 1 and 50 then perform platform.fail('bo_number_wrong', jsonb_build_object('min', 1, 'max', 50)); end if;
  if p_contract ? 'modules' then
    select m into v_bad from jsonb_array_elements_text(p_contract->'modules') m where m <> all (v_all) limit 1;
    if v_bad is not null then perform platform.fail('bo_part_unknown', jsonb_build_object('part', v_bad)); end if;
    select coalesce(array_agg(p order by ord), '{}') into v_modules from unnest(v_all) with ordinality t(p, ord)
      where p in (select jsonb_array_elements_text(p_contract->'modules'));
  else
    v_modules := o.modules;
  end if;

  v_before := jsonb_build_object('kind', o.kind, 'price', o.price, 'started_on', o.started_on, 'paid_until', o.paid_until,
    'grace_days', o.grace_days, 'tills', o.tills, 'service_until', o.service_until, 'modules', to_jsonb(o.modules));
  v_after := jsonb_build_object('kind', v_kind, 'price', v_price, 'started_on', v_start, 'paid_until', v_until,
    'grace_days', v_grace, 'tills', v_tills, 'service_until', v_service, 'modules', to_jsonb(v_modules));
  if v_before = v_after and not p_new then return; end if;

  update platform.clients set kind = v_kind, price = v_price, started_on = v_start, paid_until = v_until, grace_days = v_grace,
    tills = v_tills, service_until = v_service, modules = v_modules, updated_at = platform.now() where id = p_client;
  perform platform.log(a, case when p_new then 'contract.set' else 'contract.changed' end, p_client,
    case when p_new then v_after else jsonb_build_object('before', v_before, 'after', v_after) end);

  -- A paid contract that starts (or replaces another kind) is asked for at once; the seller can cancel the line.
  if v_kind in ('monthly', 'yearly', 'lifetime') and v_price > 0 and (p_new or o.kind is distinct from v_kind)
     and coalesce((p_contract->>'charge')::boolean, true) then
    insert into platform.charges (client_id, kind, charged_on, amount, period_from, period_to, created_by)
    values (p_client, case when v_kind = 'lifetime' then 'lifetime' else 'first' end, v_start, v_price, v_start, v_until, a.id);
    perform platform.log(a, 'charge.added', p_client, jsonb_build_object('amount', v_price, 'kind', v_kind));
  end if;
end $$;

-- p_client: {id?, shop_name, owner_name, phone, whatsapp, email, city, address, ice, notes}
-- p_contract (needs the right to set contracts): {kind, price, started_on, paid_until, grace_days, tills, service_until, modules[], charge?}
-- Without a contract a new client starts on trial for the number of days in the settings.
create function public.bo_client_save(p_actor uuid, p_client jsonb, p_contract jsonb default null) returns jsonb
language plpgsql as $$
declare a platform.accounts; c platform.clients; s platform.settings;
  v_id uuid := nullif(p_client->>'id', '')::uuid; v_new boolean := false;
  v_name text := platform.clean(p_client->>'shop_name');
begin
  a := platform.actor(p_actor, 'clients.write');
  if p_contract is not null and not platform.can(a.role, 'contract') then
    perform platform.fail('bo_not_allowed', jsonb_build_object('right', 'contract'));
  end if;
  if length(coalesce(v_name, '')) < 2 then perform platform.fail('bo_shop_name_needed'); end if;
  select * into s from platform.settings;
  if v_id is not null then select * into c from platform.clients where id = v_id; end if;
  if c.id is null then
    v_new := true;
    insert into platform.clients (id, shop_name, owner_name, phone, whatsapp, email, city, address, ice, notes,
      kind, price, started_on, paid_until, grace_days, tills, created_by)
    values (coalesce(v_id, gen_random_uuid()), v_name, platform.clean(p_client->>'owner_name'), platform.clean(p_client->>'phone'),
      platform.clean(p_client->>'whatsapp'), platform.clean(p_client->>'email'), platform.clean(p_client->>'city'),
      platform.clean(p_client->>'address'), platform.clean(p_client->>'ice'), nullif(trim(coalesce(p_client->>'notes', '')), ''),
      'trial', 0, platform.today(), platform.today() + s.trial_days, 0, 1, a.id)
    returning * into c;
    perform platform.log(a, 'client.added', c.id, jsonb_build_object('city', c.city));
    if p_contract is null then
      perform platform.log(a, 'contract.set', c.id, jsonb_build_object('kind', 'trial', 'paid_until', c.paid_until));
    end if;
  else
    update platform.clients set shop_name = v_name, owner_name = platform.clean(p_client->>'owner_name'),
      phone = platform.clean(p_client->>'phone'), whatsapp = platform.clean(p_client->>'whatsapp'), email = platform.clean(p_client->>'email'),
      city = platform.clean(p_client->>'city'), address = platform.clean(p_client->>'address'), ice = platform.clean(p_client->>'ice'),
      notes = nullif(trim(coalesce(p_client->>'notes', '')), ''), updated_at = platform.now()
    where id = c.id;
    perform platform.log(a, 'client.changed', c.id);
  end if;
  if p_contract is not null then perform platform.set_contract(a, c.id, p_contract, v_new); end if;
  return jsonb_build_object('id', c.id, 'new', v_new);
end $$;

create function public.bo_client_lost(p_actor uuid, p_id uuid, p_reason text default null) returns jsonb
language plpgsql as $$
declare a platform.accounts;
begin
  a := platform.actor(p_actor, 'contract');
  update platform.clients set lost_on = platform.today(), lost_reason = platform.clean(p_reason), updated_at = platform.now()
    where id = p_id and lost_on is null;
  if not found then perform platform.fail('bo_not_found'); end if;
  perform platform.log(a, 'client.lost', p_id, jsonb_build_object('reason', platform.clean(p_reason)));
  return jsonb_build_object('ok', true);
end $$;

create function public.bo_client_back(p_actor uuid, p_id uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts;
begin
  a := platform.actor(p_actor, 'contract');
  update platform.clients set lost_on = null, lost_reason = null, updated_at = platform.now() where id = p_id and lost_on is not null;
  if not found then perform platform.fail('bo_not_found'); end if;
  perform platform.log(a, 'client.back', p_id);
  return jsonb_build_object('ok', true);
end $$;

-- A file made by mistake can go, as long as no money and no code is attached to it.
create function public.bo_client_remove(p_actor uuid, p_id uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; v_name text;
begin
  a := platform.actor(p_actor, 'accounts');
  select shop_name into v_name from platform.clients where id = p_id;
  if v_name is null then perform platform.fail('bo_not_found'); end if;
  if exists (select 1 from platform.payments where client_id = p_id) or exists (select 1 from platform.licences where client_id = p_id) then
    perform platform.fail('bo_client_has_history');
  end if;
  perform platform.log(a, 'client.removed', p_id);
  delete from platform.clients where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- The client's word that the seller may open his data (p_on null takes it back).
create function public.bo_client_consent(p_actor uuid, p_client uuid, p_on date, p_how text default null) returns jsonb
language plpgsql as $$
declare a platform.accounts;
begin
  a := platform.actor(p_actor, 'clients.write');
  if p_on is not null and platform.clean(p_how) is null then perform platform.fail('bo_consent_how_needed'); end if;
  if p_on is not null and p_on > platform.today() then perform platform.fail('bo_dates_wrong'); end if;
  update platform.clients set consent_on = p_on, consent_how = case when p_on is null then null else platform.clean(p_how) end,
    updated_at = platform.now() where id = p_client;
  if not found then perform platform.fail('bo_not_found'); end if;
  perform platform.log(a, case when p_on is null then 'consent.withdrawn' else 'consent.recorded' end, p_client,
    jsonb_build_object('on', p_on, 'how', platform.clean(p_how)));
  return jsonb_build_object('ok', true);
end $$;

-- ── Computers ─────────────────────────────────────────────────────────────────────────────

create function public.bo_device_save(p_actor uuid, p_client uuid, p_code text, p_name text default null, p_id uuid default null) returns jsonb
language plpgsql as $$
declare a platform.accounts; v_raw text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')); v_code text; v_id uuid;
begin
  a := platform.actor(p_actor, 'clients.write');
  if not exists (select 1 from platform.clients where id = p_client) then perform platform.fail('bo_not_found'); end if;
  if length(v_raw) <> 8 then perform platform.fail('bo_device_code_wrong'); end if;
  v_code := substr(v_raw, 1, 4) || '-' || substr(v_raw, 5, 4);
  if exists (select 1 from platform.devices where client_id = p_client and code = v_code and id is distinct from p_id) then
    perform platform.fail('bo_device_exists', jsonb_build_object('code', v_code));
  end if;
  if p_id is null then
    insert into platform.devices (client_id, code, name) values (p_client, v_code, platform.clean(p_name)) returning id into v_id;
    perform platform.log(a, 'device.added', p_client, jsonb_build_object('code', v_code, 'name', platform.clean(p_name)));
  else
    update platform.devices set code = v_code, name = platform.clean(p_name) where id = p_id and client_id = p_client returning id into v_id;
    if v_id is null then perform platform.fail('bo_not_found'); end if;
    perform platform.log(a, 'device.changed', p_client, jsonb_build_object('code', v_code, 'name', platform.clean(p_name)));
  end if;
  return jsonb_build_object('id', v_id, 'code', v_code);
end $$;

create function public.bo_device_remove(p_actor uuid, p_id uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; d platform.devices;
begin
  a := platform.actor(p_actor, 'clients.write');
  delete from platform.devices where id = p_id returning * into d;
  if d.id is null then perform platform.fail('bo_not_found'); end if;
  perform platform.log(a, 'device.removed', d.client_id, jsonb_build_object('code', d.code));
  return jsonb_build_object('ok', true);
end $$;

-- ── Money asked and money received ────────────────────────────────────────────────────────

create function platform.record_payment(a platform.accounts, p_client uuid, p_payment jsonb) returns jsonb
language plpgsql as $$
declare v_id uuid := (p_payment->>'id')::uuid; p platform.payments; v_no integer;
  v_amount numeric := nullif(p_payment->>'amount', '')::numeric;
  v_on date := coalesce(nullif(p_payment->>'paid_on', '')::date, platform.today());
  v_method text := coalesce(nullif(p_payment->>'method', ''), 'cash');
begin
  if v_id is null then perform platform.fail('bo_not_found'); end if;
  select * into p from platform.payments where id = v_id;
  if p.id is not null then return jsonb_build_object('id', p.id, 'receipt_no', p.receipt_no, 'again', true); end if;
  if v_amount is null or v_amount <= 0 or v_amount > 9999999 then perform platform.fail('bo_amount_wrong'); end if;
  if v_method not in ('cash', 'transfer', 'cheque', 'card', 'other') then perform platform.fail('bo_method_wrong'); end if;
  if v_on > platform.today() then perform platform.fail('bo_date_in_future'); end if;
  update platform.settings set next_receipt_no = next_receipt_no + 1 returning next_receipt_no - 1 into v_no;
  insert into platform.payments (id, client_id, receipt_no, paid_on, amount, method, period_from, period_to, note, created_by)
  values (v_id, p_client, 'R-' || to_char(v_on, 'YYYY') || '-' || lpad(v_no::text, 5, '0'), v_on, round(v_amount, 2), v_method,
    nullif(p_payment->>'period_from', '')::date, nullif(p_payment->>'period_to', '')::date, platform.clean(p_payment->>'note'), a.id)
  returning * into p;
  perform platform.log(a, 'payment.recorded', p_client, jsonb_build_object('amount', p.amount, 'method', p.method, 'receipt_no', p.receipt_no));
  return jsonb_build_object('id', p.id, 'receipt_no', p.receipt_no, 'again', false);
end $$;

-- p_payment: {id (made by the screen), paid_on, amount, method, period_from?, period_to?, note?}
create function public.bo_payment_record(p_actor uuid, p_client uuid, p_payment jsonb) returns jsonb
language plpgsql as $$
declare a platform.accounts;
begin
  a := platform.actor(p_actor, 'payments');
  if not exists (select 1 from platform.clients where id = p_client) then perform platform.fail('bo_not_found'); end if;
  return platform.record_payment(a, p_client, p_payment);
end $$;

create function public.bo_payment_void(p_actor uuid, p_id uuid, p_reason text) returns jsonb
language plpgsql as $$
declare a platform.accounts; p platform.payments;
begin
  a := platform.actor(p_actor, 'payments.void');
  if platform.clean(p_reason) is null then perform platform.fail('bo_reason_needed'); end if;
  update platform.payments set voided_at = platform.now(), void_reason = platform.clean(p_reason)
    where id = p_id and voided_at is null returning * into p;
  if p.id is null then perform platform.fail('bo_not_found'); end if;
  perform platform.log(a, 'payment.voided', p.client_id, jsonb_build_object('amount', p.amount, 'receipt_no', p.receipt_no, 'reason', p.void_reason));
  return jsonb_build_object('ok', true);
end $$;

-- Something asked on top of the contract (set-up, training, a second till…): p_charge {amount, charged_on?, note}
create function public.bo_charge_add(p_actor uuid, p_client uuid, p_charge jsonb) returns jsonb
language plpgsql as $$
declare a platform.accounts; v_amount numeric := nullif(p_charge->>'amount', '')::numeric; v_id uuid;
begin
  a := platform.actor(p_actor, 'payments');
  if not exists (select 1 from platform.clients where id = p_client) then perform platform.fail('bo_not_found'); end if;
  if v_amount is null or v_amount <= 0 or v_amount > 9999999 then perform platform.fail('bo_amount_wrong'); end if;
  if platform.clean(p_charge->>'note') is null then perform platform.fail('bo_reason_needed'); end if;
  insert into platform.charges (client_id, kind, charged_on, amount, note, created_by)
  values (p_client, 'extra', coalesce(nullif(p_charge->>'charged_on', '')::date, platform.today()), round(v_amount, 2), platform.clean(p_charge->>'note'), a.id)
  returning id into v_id;
  perform platform.log(a, 'charge.added', p_client, jsonb_build_object('amount', round(v_amount, 2), 'note', platform.clean(p_charge->>'note')));
  return jsonb_build_object('id', v_id);
end $$;

create function public.bo_charge_cancel(p_actor uuid, p_id uuid, p_reason text) returns jsonb
language plpgsql as $$
declare a platform.accounts; ch platform.charges;
begin
  a := platform.actor(p_actor, 'payments');
  if platform.clean(p_reason) is null then perform platform.fail('bo_reason_needed'); end if;
  update platform.charges set cancelled_at = platform.now(), cancel_reason = platform.clean(p_reason)
    where id = p_id and cancelled_at is null returning * into ch;
  if ch.id is null then perform platform.fail('bo_not_found'); end if;
  perform platform.log(a, 'charge.cancelled', ch.client_id, jsonb_build_object('amount', ch.amount, 'reason', ch.cancel_reason));
  return jsonb_build_object('ok', true);
end $$;

-- ── Renewing a subscription ───────────────────────────────────────────────────────────────

-- Where a renewal of p_periods would lead, and what it costs at the agreed price. Changes nothing.
create function platform.renewal(c platform.clients, p_periods integer) returns jsonb
language plpgsql stable as $$
declare v_base date; v_until date; v_today date := platform.today();
begin
  -- Still running, or inside the days of grace: the new period follows the old one.
  -- Ended for longer: it starts again today.
  v_base := case when c.paid_until + c.grace_days >= v_today then c.paid_until else v_today end;
  v_until := platform.next_until(v_base, c.kind, p_periods, case when v_base = c.paid_until then c.started_on else v_base end);
  return jsonb_build_object('from', case when v_base = c.paid_until then v_base + 1 else v_base end, 'until', v_until,
    'amount', c.price * p_periods, 'restart', v_base <> c.paid_until);
end $$;

create function public.bo_renew_preview(p_actor uuid, p_client uuid, p_periods integer default 1) returns jsonb
language plpgsql as $$
declare c platform.clients;
begin
  perform platform.actor(p_actor, 'contract');
  select * into c from platform.clients where id = p_client;
  if c.id is null then perform platform.fail('bo_not_found'); end if;
  if c.kind not in ('monthly', 'yearly') then perform platform.fail('bo_not_a_subscription'); end if;
  if coalesce(p_periods, 0) not between 1 and 60 then perform platform.fail('bo_number_wrong', jsonb_build_object('min', 1, 'max', 60)); end if;
  return platform.renewal(c, p_periods);
end $$;

-- Moves "paid until" forward by p_periods months or years, asks for the price (or p_amount),
-- and records the payment in the same go when p_payment is given. The new code is made afterwards.
create function public.bo_renew(p_actor uuid, p_client uuid, p_periods integer default 1, p_amount numeric default null, p_payment jsonb default null) returns jsonb
language plpgsql as $$
declare a platform.accounts; c platform.clients; r jsonb; v_amount numeric; v_pay jsonb;
begin
  a := platform.actor(p_actor, 'contract');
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

-- ── Licence codes ─────────────────────────────────────────────────────────────────────────

create function platform.licence_line(l platform.licences) returns jsonb language sql stable as $$
  select jsonb_build_object('id', l.id, 'client_id', l.client_id, 'reason', l.reason, 'kind', l.kind, 'issued', l.issued, 'until', l.until,
    'grace', l.grace, 'tills', l.tills, 'modules', to_jsonb(l.modules), 'device', l.device, 'service_until', l.service_until,
    'code', l.code, 'public_key', l.public_key, 'demo_key', l.demo_key, 'made_by_name', l.made_by_name, 'made_at', l.made_at,
    'sent_at', l.sent_at, 'sent_how', l.sent_how, 'stopped_at', l.stopped_at, 'stopped_reason', l.stopped_reason, 'replaced_by', l.replaced_by,
    'status', case when l.stopped_at is not null then 'stopped'
                   when l.replaced_by is not null then 'replaced'
                   when l.until is not null and l.until + l.grace < platform.today() then 'over'
                   else 'live' end)
$$;

-- What the next code for this client must say, taken from his contract. The screen signs it, then saves it.
-- p_device: one of the client's computers (the code is then good on that one only), or null.
create function public.bo_licence_draft(p_actor uuid, p_client uuid, p_device text default null) returns jsonb
language plpgsql as $$
declare a platform.accounts; c platform.clients; k platform.signing_keys; prev platform.licences; v_no integer; v_reason text;
  v_device text := nullif(upper(trim(coalesce(p_device, ''))), '');
begin
  a := platform.actor(p_actor, 'licences');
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

-- Keeps a signed code. Refuses one that does not say what the contract says.
create function public.bo_licence_save(p_actor uuid, p_client uuid, p_licence jsonb, p_code text, p_public_key text, p_reason text default 'new') returns jsonb
language plpgsql as $$
declare a platform.accounts; c platform.clients; k platform.signing_keys; l platform.licences; v_modules text[]; v_no integer;
begin
  a := platform.actor(p_actor, 'licences');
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

create function public.bo_licence_sent(p_actor uuid, p_id text, p_how text) returns jsonb
language plpgsql as $$
declare a platform.accounts; l platform.licences;
begin
  a := platform.actor(p_actor, 'licences');
  if coalesce(p_how, '') not in ('whatsapp', 'email', 'file', 'print', 'copy', 'hand') then perform platform.fail('bo_method_wrong'); end if;
  update platform.licences set sent_at = platform.now(), sent_how = p_how where id = p_id returning * into l;
  if l.id is null then perform platform.fail('bo_not_found'); end if;
  perform platform.log(a, 'licence.sent', l.client_id, jsonb_build_object('id', l.id, 'how', p_how));
  return platform.licence_line(l);
end $$;

-- Every code ever made. p_filter: {q, status: live|replaced|over|stopped, client}
create function public.bo_licences(p_actor uuid, p_filter jsonb default '{}'::jsonb) returns jsonb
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
        select platform.licence_line(l) || jsonb_build_object('shop_name', c.shop_name, 'city', c.city, 'whatsapp', coalesce(c.whatsapp, c.phone), 'email', c.email) as line,
               l.made_at, l.id
        from platform.licences l join platform.clients c on c.id = l.client_id
        where (v_client is null or l.client_id = v_client)
          and (v_q = '' or lower(l.id || ' ' || c.shop_name || ' ' || coalesce(l.device, '')) like '%' || v_q || '%')) x
      where v_status is null or x.line->>'status' = v_status), '[]'::jsonb));
end $$;

-- ── Stopping a licence, and the signed list the shops read ────────────────────────────────

create function public.bo_licence_stop(p_actor uuid, p_id text, p_reason text) returns jsonb
language plpgsql as $$
declare a platform.accounts; l platform.licences;
begin
  a := platform.actor(p_actor, 'stoplist');
  if coalesce(p_reason, '') not in ('unpaid', 'moved', 'mistake', 'ended', 'other') then perform platform.fail('bo_reason_needed'); end if;
  update platform.licences set stopped_at = platform.now(), stopped_reason = p_reason where id = p_id and stopped_at is null returning * into l;
  if l.id is null then perform platform.fail('bo_not_found'); end if;
  update platform.settings set status_dirty = true;
  perform platform.log(a, 'licence.stopped', l.client_id, jsonb_build_object('id', l.id, 'reason', p_reason));
  return platform.licence_line(l);
end $$;

create function public.bo_licence_resume(p_actor uuid, p_id text) returns jsonb
language plpgsql as $$
declare a platform.accounts; l platform.licences;
begin
  a := platform.actor(p_actor, 'stoplist');
  update platform.licences set stopped_at = null, stopped_reason = null where id = p_id and stopped_at is not null returning * into l;
  if l.id is null then perform platform.fail('bo_not_found'); end if;
  update platform.settings set status_dirty = true;
  perform platform.log(a, 'licence.resumed', l.client_id, jsonb_build_object('id', l.id));
  return platform.licence_line(l);
end $$;

-- The list to sign: every stopped licence, with the next serial.
create function public.bo_status_list_draft(p_actor uuid) returns jsonb
language plpgsql as $$
declare k platform.signing_keys; s platform.settings;
begin
  perform platform.actor(p_actor, 'stoplist');
  select * into k from platform.signing_keys where is_active;
  if k.public_key is null then perform platform.fail('bo_no_key'); end if;
  select * into s from platform.settings;
  return jsonb_build_object('public_key', k.public_key, 'demo_key', k.is_demo,
    'list', jsonb_build_object('serial', s.status_serial + 1, 'issued', to_char(platform.now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'stopped', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'reason', stopped_reason) order by id)
                           from platform.licences where stopped_at is not null), '[]'::jsonb)));
end $$;

create function public.bo_status_list_save(p_actor uuid, p_list jsonb, p_body text) returns jsonb
language plpgsql as $$
declare a platform.accounts; s platform.settings; v_serial integer := (p_list->>'serial')::integer;
begin
  a := platform.actor(p_actor, 'stoplist');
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

create function public.bo_status_lists(p_actor uuid) returns jsonb
language plpgsql as $$
declare s platform.settings;
begin
  perform platform.actor(p_actor, 'stoplist');
  select * into s from platform.settings;
  return jsonb_build_object('serial', s.status_serial, 'dirty', s.status_dirty,
    'stopped', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'reason', l.stopped_reason, 'stopped_at', l.stopped_at, 'shop_name', c.shop_name) order by l.stopped_at desc)
                         from platform.licences l join platform.clients c on c.id = l.client_id where l.stopped_at is not null), '[]'::jsonb),
    'lists', coalesce((select jsonb_agg(jsonb_build_object('serial', serial, 'issued', issued, 'count', jsonb_array_length(stopped), 'body', body) order by serial desc)
                       from platform.status_lists), '[]'::jsonb));
end $$;
