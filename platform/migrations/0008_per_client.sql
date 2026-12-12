-- HRI back office · 0008 · What the seller decides for each client on his server
--
-- Two accounts belong to the seller and are opened by him: a merchant account at a payment company (cards)
-- and a WhatsApp Business account at Meta (messages). Their keys live in the server's own settings file,
-- never in this database. What lives here is what he decides for EACH CLIENT from the back office:
--
--   pay_online       this client may pay by card on the payment company's page. Off: its payment requests
--                    still show in the shop, and the seller collects by hand and clicks "Paid".
--   auto_pay         (0007) the renewal is prepared by itself and a saved card is debited.
--   report_whatsapp  the server sends this client's reports by WhatsApp with nobody tapping. Off at first:
--                    Meta charges the seller for each message.
--   wa_number        the number those reports go to, when the seller types one. Otherwise the number the
--                    shop's owner typed in his shop (wa_shop), otherwise the phone in the client's file.
--
-- A number is kept as digits with its country code and no "+" (212661234567): the form Meta and wa.me take.

alter table platform.clients
  add column pay_online       boolean not null default true,
  add column report_whatsapp  boolean not null default false,
  add column wa_number        text check (wa_number is null or wa_number ~ '^[0-9]{8,15}$'),
  add column wa_shop          text check (wa_shop is null or wa_shop ~ '^[0-9]{8,15}$');

alter table platform.shop_reports
  add column brief     text,                  -- the report on one line, as the shop worded it (WhatsApp takes no line breaks)
  add column wa_at     timestamptz,
  add column wa_to     text,
  add column wa_error  text;

-- A phone number as digits with its country: a Moroccan 06… becomes 2126…, a leading 00 or + leaves.
create function platform.wa_digits(p text) returns text language sql immutable as $$
  select case when x ~ '^[0-9]{8,15}$' then x end from (
    select case when d like '00%' then substr(d, 3)
                when length(d) = 10 and d like '0%' then '212' || substr(d, 2)
                else d end as x
    from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') as d) t) u
$$;

-- The number a client's reports go to, and who gave it: the seller, the shop's owner, or the client's file.
create function platform.wa_for(c platform.clients) returns jsonb language sql stable as $$
  select case
    when c.wa_number is not null then jsonb_build_object('number', c.wa_number, 'from', 'seller')
    when c.wa_shop is not null then jsonb_build_object('number', c.wa_shop, 'from', 'shop')
    when platform.wa_digits(c.phone) is not null then jsonb_build_object('number', platform.wa_digits(c.phone), 'from', 'file')
  end
$$;

-- ── The visit of a shop: it learns whether its reports also go by WhatsApp ────────────────

create or replace function platform.srv_checkin(p_token_hash text, p_info jsonb) returns jsonb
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
  select * into l from platform.licences where client_id = c.id and stopped_at is null and replaced_by is null
    and (device is null or device = k.device) order by made_at desc, id desc limit 1;
  if l.id is not null and l.id = v_has and l.sent_at is null then
    update platform.licences set sent_at = platform.now(), sent_how = 'server' where id = l.id;
  end if;
  select * into v_list from platform.status_lists order by serial desc limit 1;
  select * into p from platform.pay_requests where client_id = c.id and status = 'open';
  return jsonb_build_object(
    'shop_name', c.shop_name, 'time', platform.now(),
    'watch', c.watch, 'reports', c.report_mail or c.report_whatsapp, 'reports_wa', c.report_whatsapp, 'backup', 'backup' = any (c.modules),
    'licence', case when l.id is not null and l.id is distinct from v_has then jsonb_build_object('id', l.id, 'code', l.code) end,
    'stop_list', case when v_list.serial > v_serial then v_list.body end,
    'pay', case when p.id is not null then platform.pay_line(p) - 'client_id' - 'note' - 'payment_id' end,
    'contract', jsonb_build_object('kind', c.kind, 'paid_until', c.paid_until, 'state', platform.state_of(c), 'price', c.price,
      'currency', c.currency, 'can_pay', c.kind in ('monthly', 'yearly') and c.price > 0));
end $$;

-- ── A report handed by a shop ─────────────────────────────────────────────────────────────

-- p_report: {device, kind, period, title, body, brief, channel, to}. Kept once for each period; a second
-- sending replaces the text. channel says what the shop wants done with it:
--   email     "to" is the address the shop's owner chose: one address, at most 12 mails a day for a shop.
--   whatsapp  "to" is the number the shop's owner typed in his shop.
--   server    the owner typed nothing: the report is handed because the seller switched WhatsApp on for this client.
-- A WhatsApp message goes for the last two only, once for each report, at most 8 a day for a shop, and only
-- when the seller switched it on for this client. The answer never tells the shop which number is used.
create or replace function platform.srv_report(p_token_hash text, p_report jsonb) returns jsonb
language plpgsql as $$
declare k platform.shop_links; c platform.clients; r platform.shop_reports;
  v_kind text := coalesce(p_report->>'kind', ''); v_period text := coalesce(p_report->>'period', ''); v_body text := coalesce(p_report->>'body', '');
  v_channel text := coalesce(nullif(p_report->>'channel', ''), 'email');
  v_given text := trim(coalesce(p_report->>'to', ''));
  v_brief text := left(platform.clean(p_report->>'brief'), 700);
  v_to text; v_mail boolean := false; v_wa_to text; v_wa boolean := false;
begin
  k := platform.srv_link(p_token_hash, p_report->>'device');
  select * into c from platform.clients where id = k.client_id;
  if v_kind not in ('day', 'week', 'month', 'year') or v_period !~ '^[0-9A-Za-z-]{4,12}$' or length(v_body) not between 1 and 20000
     or v_channel not in ('email', 'whatsapp', 'server') then
    perform platform.fail('srv_bad_request');
  end if;
  insert into platform.shop_reports (client_id, kind, period, title, body, brief, received_at)
  values (c.id, v_kind, v_period, left(platform.clean(p_report->>'title'), 160), v_body, v_brief, platform.now())
  on conflict (client_id, kind, period) do update set title = excluded.title, body = excluded.body,
    brief = coalesce(excluded.brief, platform.shop_reports.brief), received_at = excluded.received_at
  returning * into r;
  if v_channel = 'email' then
    v_to := lower(v_given);
    if v_to !~ '^[^[:space:]@<>,;:"]+@[^[:space:]@<>,;:"]+[.][a-z0-9-]{2,}$' or length(v_to) > 120 then v_to := null; end if;
    v_mail := c.report_mail and v_to is not null and r.mailed_at is null
      and (select count(*) from platform.shop_reports x where x.client_id = c.id and x.mailed_at > platform.now() - interval '1 day') < 12;
  else
    if v_channel = 'whatsapp' and platform.wa_digits(v_given) is not null and platform.wa_digits(v_given) is distinct from c.wa_shop then
      update platform.clients set wa_shop = platform.wa_digits(v_given) where id = c.id returning * into c;
    end if;
    v_wa_to := platform.wa_for(c)->>'number';
    v_wa := c.report_whatsapp and v_wa_to is not null and r.wa_at is null
      and (select count(*) from platform.shop_reports x where x.client_id = c.id and x.wa_at > platform.now() - interval '1 day') < 8;
  end if;
  return jsonb_build_object('id', r.id, 'channel', v_channel, 'mail', v_mail, 'already', r.mailed_at is not null, 'to', v_to,
    'wa', v_wa, 'wa_to', case when v_wa then v_wa_to end, 'wa_already', r.wa_at is not null,
    'shop_name', c.shop_name, 'lang', c.lang, 'title', r.title, 'body', r.body, 'brief', r.brief);
end $$;

create function platform.srv_report_whatsapped(p_id uuid, p_to text, p_error text default null) returns void
language sql as $$
  update platform.shop_reports set wa_at = case when p_error is null then platform.now() else wa_at end,
    wa_to = p_to, wa_error = left(p_error, 300) where id = p_id
$$;

-- The seller sends a kept report again from the back office, by e-mail or by WhatsApp: what the server needs to
-- do it. By e-mail it goes to the address it went to before, or to the one in the client's file.
create function platform.srv_report_again(p_actor uuid, p_id uuid, p_channel text) returns jsonb
language plpgsql as $$
declare a platform.accounts; r platform.shop_reports; c platform.clients; v_to text;
begin
  a := platform.actor(p_actor, 'clients.write');
  select * into r from platform.shop_reports where id = p_id;
  if r.id is null or coalesce(p_channel, '') not in ('email', 'whatsapp') then perform platform.fail('bo_not_found'); end if;
  select * into c from platform.clients where id = r.client_id;
  if p_channel = 'whatsapp' then
    v_to := platform.wa_for(c)->>'number';
  else
    v_to := coalesce(r.mail_to, lower(platform.clean(c.email)));
  end if;
  if v_to is null then perform platform.fail('bo_no_address', jsonb_build_object('channel', p_channel)); end if;
  perform platform.log(a, 'report.sent_again', c.id, jsonb_build_object('channel', p_channel, 'kind', r.kind, 'period', r.period));
  return jsonb_build_object('id', r.id, 'channel', p_channel, 'to', v_to, 'shop_name', c.shop_name, 'lang', c.lang,
    'title', r.title, 'body', r.body, 'brief', r.brief);
end $$;

-- ── Paying online, client by client ───────────────────────────────────────────────────────

-- The owner of a shop asks to pay from his screen. "online" says whether the seller lets this client pay by card.
create or replace function platform.srv_pay_open(p_token_hash text, p_device text, p_periods integer default 1) returns jsonb
language plpgsql as $$
declare k platform.shop_links; c platform.clients; p platform.pay_requests;
begin
  k := platform.srv_link(p_token_hash, p_device);
  select * into c from platform.clients where id = k.client_id;
  p := platform.pay_open(platform.system(), c.id, coalesce(p_periods, 1), 'shop');
  return platform.pay_line(p) || jsonb_build_object('online', c.pay_online, 'client', jsonb_build_object('ref', c.ref, 'shop_name', c.shop_name,
    'owner_name', c.owner_name, 'email', c.email, 'phone', c.phone, 'lang', c.lang, 'kind', c.kind));
end $$;

-- As in 0007; a card is kept for the next payments only when the seller lets this client pay by card AND renew by itself.
create or replace function platform.pay_confirm(a platform.accounts, p_id uuid, p_provider text, p_ref text, p_amount numeric, p_method text, p_token text) returns jsonb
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
    r := jsonb_build_object('payment', platform.record_payment(a, c.id, v_payment), 'paid_until', c.paid_until);
  end if;
  update platform.pay_requests set status = 'paid', paid_at = platform.now(), provider = p_provider, provider_ref = p_ref, payment_id = v_pay
    where id = p.id;
  if p_token is not null and p_provider is not null and length(p_token) between 8 and 400 and c.auto_pay and c.pay_online then
    insert into platform.pay_tokens (client_id, provider, token, saved_at) values (c.id, p_provider, p_token, platform.now())
      on conflict (client_id) do update set provider = excluded.provider, token = excluded.token, saved_at = excluded.saved_at;
  end if;
  perform platform.log(a, 'pay.received', c.id, jsonb_build_object('amount', p_amount, 'provider', p_provider, 'periods', p.periods,
    'until', r->>'paid_until', 'receipt_no', r #>> '{payment,receipt_no}'));
  return jsonb_build_object('ok', true, 'again', false, 'client_id', c.id, 'paid_until', r->>'paid_until',
    'receipt_no', r #>> '{payment,receipt_no}', 'renewed', c.kind in ('monthly', 'yearly') and c.lost_on is null);
end $$;

-- As in 0007; a saved card is debited only for a client who may still pay by card.
create or replace function platform.srv_daily() returns jsonb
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
           join platform.clients c3 on c3.id = q.client_id
           where q.status = 'open' and q.provider_ref is null and c3.pay_online and c3.auto_pay and c3.lost_on is null loop
    v_charge := array_append(v_charge, platform.pay_line(p) || (select jsonb_build_object('token', t.token, 'token_provider', t.provider,
      'shop_name', c2.shop_name, 'ref', c2.ref) from platform.pay_tokens t join platform.clients c2 on c2.id = t.client_id where t.client_id = p.client_id));
  end loop;
  return jsonb_build_object('asked', v_asked, 'expired', v_expired, 'charge', to_jsonb(v_charge));
end $$;

-- ── The seller's side ─────────────────────────────────────────────────────────────────────

-- One shop closely, with what the seller set for it and what became of each report on each road.
create or replace function public.bo_shop_watch(p_actor uuid, p_client uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; c platform.clients;
begin
  a := platform.actor(p_actor, 'clients.read');
  select * into c from platform.clients where id = p_client;
  if c.id is null then perform platform.fail('bo_not_found'); end if;
  return jsonb_build_object(
    'client_id', c.id, 'shop_name', c.shop_name, 'ref', c.ref, 'kind', c.kind, 'watch', c.watch, 'auto_pay', c.auto_pay, 'report_mail', c.report_mail,
    'report_whatsapp', c.report_whatsapp, 'pay_online', c.pay_online, 'wa_number', c.wa_number, 'wa', platform.wa_for(c),
    'email', c.email, 'saved_card', exists (select 1 from platform.pay_tokens t where t.client_id = c.id),
    'links', coalesce((select jsonb_agg(platform.link_line(k) || jsonb_build_object('revoked_at', k.revoked_at) order by k.created_at desc)
                       from platform.shop_links k where k.client_id = c.id), '[]'::jsonb),
    'now', case when c.watch then (select jsonb_build_object('at', n.at, 'figures', n.figures) from platform.shop_now n where n.client_id = c.id) end,
    'days', case when c.watch then coalesce((select jsonb_agg(jsonb_build_object('day', d.day, 'figures', d.figures) order by d.day desc)
                 from (select * from platform.shop_days where client_id = c.id order by day desc limit 31) d), '[]'::jsonb) else '[]'::jsonb end,
    'reports', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'period', r.period, 'title', r.title,
                   'received_at', r.received_at, 'mailed_at', r.mailed_at, 'mail_to', r.mail_to, 'mail_error', r.mail_error,
                   'wa_at', r.wa_at, 'wa_to', r.wa_to, 'wa_error', r.wa_error) order by r.received_at desc)
                 from (select * from platform.shop_reports where client_id = c.id order by received_at desc limit 40) r), '[]'::jsonb),
    'pays', case when platform.can(a.role, 'money') then coalesce((select jsonb_agg(platform.pay_line(p) order by p.created_at desc)
                 from (select * from platform.pay_requests where client_id = c.id order by created_at desc limit 20) p), '[]'::jsonb) end);
end $$;

-- p_options: any of {watch, auto_pay, report_mail, report_whatsapp, pay_online, wa_number}. Only what is given changes.
-- wa_number: a phone number, or an empty text to go back to the shop's own number.
create or replace function public.bo_shop_options(p_actor uuid, p_client uuid, p_options jsonb) returns jsonb
language plpgsql as $$
declare a platform.accounts; c platform.clients; v_wa text;
begin
  a := platform.actor(p_actor, case when p_options ? 'auto_pay' or p_options ? 'pay_online' then 'contract' else 'clients.write' end);
  if p_options ? 'wa_number' and platform.clean(p_options->>'wa_number') is not null then
    v_wa := platform.wa_digits(p_options->>'wa_number');
    if v_wa is null then perform platform.fail('bo_phone_wrong'); end if;
  end if;
  update platform.clients set
    watch = coalesce((p_options->>'watch')::boolean, watch),
    auto_pay = coalesce((p_options->>'auto_pay')::boolean, auto_pay),
    report_mail = coalesce((p_options->>'report_mail')::boolean, report_mail),
    report_whatsapp = coalesce((p_options->>'report_whatsapp')::boolean, report_whatsapp),
    pay_online = coalesce((p_options->>'pay_online')::boolean, pay_online),
    wa_number = case when p_options ? 'wa_number' then v_wa else wa_number end,
    updated_at = platform.now()
  where id = p_client returning * into c;
  if c.id is null then perform platform.fail('bo_not_found'); end if;
  if p_options ? 'watch' and not c.watch then
    -- watching is off: the server keeps none of this shop's figures, today's or past days'
    delete from platform.shop_now where client_id = c.id;
    delete from platform.shop_days where client_id = c.id;
  end if;
  if (p_options ? 'auto_pay' and not c.auto_pay) or (p_options ? 'pay_online' and not c.pay_online) then
    delete from platform.pay_tokens where client_id = c.id;
  end if;
  if p_options ? 'pay_online' and not c.pay_online then
    -- no payment page for this client any more: a request that waits stays, to be collected by hand
    update platform.pay_requests set pay_url = null where client_id = c.id and status = 'open';
  end if;
  perform platform.log(a, 'shop.options', c.id, p_options);
  return jsonb_build_object('watch', c.watch, 'auto_pay', c.auto_pay, 'report_mail', c.report_mail,
    'report_whatsapp', c.report_whatsapp, 'pay_online', c.pay_online, 'wa_number', c.wa_number);
end $$;

-- The card a client let the payment company keep is forgotten: the next renewal waits for a payment by hand or a new card.
create function public.bo_pay_forget_card(p_actor uuid, p_client uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; v_n integer;
begin
  a := platform.actor(p_actor, 'contract');
  if not exists (select 1 from platform.clients where id = p_client) then perform platform.fail('bo_not_found'); end if;
  with gone as (delete from platform.pay_tokens where client_id = p_client returning 1)
  select count(*) into v_n from gone;
  if v_n > 0 then perform platform.log(a, 'pay.card_forgotten', p_client, null); end if;
  return jsonb_build_object('ok', true, 'had', v_n > 0);
end $$;
