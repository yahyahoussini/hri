-- HRI back office · 04 · Clients' backups, money, analytics, what to do today, the made-up examples

-- ── Backups received from clients ─────────────────────────────────────────────────────────

-- p_backup: {id, file_name, label (as read from the file), size_bytes, content (the file's text)}
-- The file goes to the client whose shop it comes from. The first time, the shop is not known yet:
-- the answer is bo_backup_client_needed and the screen asks which client it is (p_client).
create function public.bo_backup_import(p_actor uuid, p_backup jsonb, p_client uuid default null) returns jsonb
language plpgsql as $$
declare a platform.accounts; c platform.clients; s platform.settings; v_label jsonb := p_backup->'label';
  v_org uuid; v_made timestamptz; v_shop text := v_label #>> '{shop,name}'; v_id uuid := (p_backup->>'id')::uuid; v_removed integer;
begin
  a := platform.actor(p_actor, 'backups.write');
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

create function public.bo_backups(p_actor uuid, p_client uuid default null) returns jsonb
language plpgsql as $$
begin
  perform platform.actor(p_actor, 'backups.read');
  return jsonb_build_object(
    'total_bytes', (select coalesce(sum(size_bytes), 0) from platform.backups),
    'keep', (select keep_backups from platform.settings),
    'backups', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'client_id', b.client_id, 'shop_name', c.shop_name, 'file_name', b.file_name,
          'made_at', b.made_at, 'received_at', b.received_at, 'size_bytes', b.size_bytes, 'sealed', b.sealed,
          'counts', b.label->'counts', 'app_version', b.label->>'app_version', 'agreed', c.consent_on is not null) order by b.made_at desc)
      from platform.backups b join platform.clients c on c.id = b.client_id
      where p_client is null or b.client_id = p_client), '[]'::jsonb),
    'clients', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'shop_name', c.shop_name, 'city', c.city, 'count', x.n, 'last_backup_at', x.last_at,
          'days', case when x.last_at is null then null else platform.today() - (x.last_at at time zone 'UTC')::date end,
          'takes_backup', 'backup' = any (c.modules), 'agreed', c.consent_on is not null)
        order by x.last_at desc nulls last, lower(c.shop_name))
      from platform.clients c
      left join lateral (select count(*) as n, max(made_at) as last_at from platform.backups where client_id = c.id) x on true
      where c.lost_on is null), '[]'::jsonb));
end $$;

-- Hands a file back as it was received (to give it to the client who lost his computer).
create function public.bo_backup_file(p_actor uuid, p_id uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; b platform.backups; v_content text;
begin
  a := platform.actor(p_actor, 'backups.write');
  select * into b from platform.backups where id = p_id;
  if b.id is null then perform platform.fail('bo_not_found'); end if;
  select content into v_content from platform.backup_files where backup_id = b.id;
  perform platform.log(a, 'backup.handed_back', b.client_id, jsonb_build_object('file', b.file_name, 'made_at', b.made_at));
  return jsonb_build_object('file_name', b.file_name, 'content', v_content);
end $$;

-- Opening a client's data to read it: only when his agreement is on file, and written down each time.
create function public.bo_backup_open(p_actor uuid, p_id uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; b platform.backups; c platform.clients; v_content text;
begin
  a := platform.actor(p_actor, 'backups.open');
  select * into b from platform.backups where id = p_id;
  if b.id is null then perform platform.fail('bo_not_found'); end if;
  select * into c from platform.clients where id = b.client_id;
  if c.consent_on is null then perform platform.fail('bo_no_agreement', jsonb_build_object('client', c.shop_name)); end if;
  select content into v_content from platform.backup_files where backup_id = b.id;
  perform platform.log(a, 'backup.opened', b.client_id, jsonb_build_object('file', b.file_name, 'made_at', b.made_at));
  return jsonb_build_object('file_name', b.file_name, 'content', v_content, 'sealed', b.sealed, 'label', b.label,
    'client_id', c.id, 'shop_name', c.shop_name, 'made_at', b.made_at);
end $$;

create function public.bo_backup_remove(p_actor uuid, p_id uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; b platform.backups;
begin
  a := platform.actor(p_actor, 'backups.write');
  delete from platform.backups where id = p_id returning * into b;
  if b.id is null then perform platform.fail('bo_not_found'); end if;
  perform platform.log(a, 'backup.removed', b.client_id, jsonb_build_object('file', b.file_name, 'made_at', b.made_at));
  return jsonb_build_object('ok', true);
end $$;

-- ── Money ─────────────────────────────────────────────────────────────────────────────────

-- p_filter: {from, to} narrows the list of payments (the totals are for all time).
create function public.bo_money(p_actor uuid, p_filter jsonb default '{}'::jsonb) returns jsonb
language plpgsql as $$
declare v_lines jsonb; v_today date := platform.today();
  v_from date := nullif(p_filter->>'from', '')::date; v_to date := nullif(p_filter->>'to', '')::date;
  v_mrr numeric;
begin
  perform platform.actor(p_actor, 'money');
  select coalesce(jsonb_agg(platform.client_line(c, true) order by lower(c.shop_name)), '[]'::jsonb) into v_lines from platform.clients c;
  select coalesce(sum(case l->>'kind' when 'monthly' then (l->>'price')::numeric when 'yearly' then (l->>'price')::numeric / 12 else 0 end), 0)
    into v_mrr from jsonb_array_elements(v_lines) l where l->>'state' in ('active', 'grace');
  return jsonb_build_object(
    'totals', jsonb_build_object(
      'charged', (select coalesce(sum(amount), 0) from platform.charges where cancelled_at is null),
      'paid', (select coalesce(sum(amount), 0) from platform.payments where voided_at is null),
      'owed', (select coalesce(sum((l->>'owed')::numeric), 0) from jsonb_array_elements(v_lines) l),
      'late_count', (select count(*) from jsonb_array_elements(v_lines) l where (l->>'pay_late')::boolean),
      'late_amount', (select coalesce(sum((l->>'owed')::numeric), 0) from jsonb_array_elements(v_lines) l where (l->>'pay_late')::boolean),
      'mrr', round(v_mrr, 2), 'arr', round(v_mrr * 12, 2),
      'monthly_count', (select count(*) from jsonb_array_elements(v_lines) l where l->>'state' in ('active', 'grace') and l->>'kind' = 'monthly'),
      'yearly_count', (select count(*) from jsonb_array_elements(v_lines) l where l->>'state' in ('active', 'grace') and l->>'kind' = 'yearly'),
      'lifetime_count', (select count(*) from platform.charges where kind = 'lifetime' and cancelled_at is null),
      'lifetime_amount', (select coalesce(sum(amount), 0) from platform.charges where kind = 'lifetime' and cancelled_at is null),
      'this_month', (select coalesce(sum(amount), 0) from platform.payments where voided_at is null and date_trunc('month', paid_on) = date_trunc('month', v_today))),
    'by_month', (
      select jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'),
          'paid', (select coalesce(sum(amount), 0) from platform.payments where voided_at is null and date_trunc('month', paid_on) = m),
          'count', (select count(*) from platform.payments where voided_at is null and date_trunc('month', paid_on) = m)) order by m)
      from generate_series(date_trunc('month', v_today) - interval '11 months', date_trunc('month', v_today), interval '1 month') m),
    'clients', (select coalesce(jsonb_agg(l order by (l->>'owed')::numeric desc, lower(l->>'shop_name')), '[]'::jsonb) from jsonb_array_elements(v_lines) l
                where (l->>'charged')::numeric > 0 or (l->>'paid')::numeric > 0),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'client_id', p.client_id, 'shop_name', c.shop_name, 'receipt_no', p.receipt_no, 'paid_on', p.paid_on,
          'amount', p.amount, 'method', p.method, 'period_from', p.period_from, 'period_to', p.period_to, 'note', p.note, 'voided', p.voided_at is not null)
        order by p.paid_on desc, p.created_at desc)
      from platform.payments p join platform.clients c on c.id = p.client_id
      where (v_from is null or p.paid_on >= v_from) and (v_to is null or p.paid_on <= v_to)), '[]'::jsonb));
end $$;

-- ── Analytics across all clients ──────────────────────────────────────────────────────────

create function public.bo_analytics(p_actor uuid, p_months integer default 12) returns jsonb
language plpgsql as $$
declare v_lines jsonb; v_today date := platform.today(); v_n integer := least(greatest(coalesce(p_months, 12), 3), 36);
begin
  perform platform.actor(p_actor, 'analytics');
  select coalesce(jsonb_agg(platform.client_line(c, true) order by lower(c.shop_name)), '[]'::jsonb) into v_lines from platform.clients c;
  return jsonb_build_object(
    'counts', jsonb_build_object(
      'total', jsonb_array_length(v_lines),
      'active', (select count(*) from jsonb_array_elements(v_lines) l where l->>'state' = 'active'),
      'trial', (select count(*) from jsonb_array_elements(v_lines) l where l->>'state' = 'trial'),
      'grace', (select count(*) from jsonb_array_elements(v_lines) l where l->>'state' = 'grace'),
      'ended', (select count(*) from jsonb_array_elements(v_lines) l where l->>'state' in ('ended', 'trial_ended')),
      'stopped', (select count(*) from jsonb_array_elements(v_lines) l where l->>'state' = 'stopped'),
      'lost', (select count(*) from jsonb_array_elements(v_lines) l where l->>'state' = 'lost'),
      'late_pay', (select count(*) from jsonb_array_elements(v_lines) l where (l->>'pay_late')::boolean)),
    'months', (
      select jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'),
          'new', (select count(*) from platform.clients where date_trunc('month', started_on) = m),
          'lost', (select count(*) from platform.clients where lost_on is not null and date_trunc('month', lost_on) = m),
          'revenue', (select coalesce(sum(amount), 0) from platform.payments where voided_at is null and date_trunc('month', paid_on) = m),
          -- recurring revenue of the month: each subscription period that covers the month's last day, spread over its months
          'recurring', (select coalesce(round(sum(amount / greatest(1, round((period_to - period_from) / 30.4375))), 2), 0)
                        from platform.charges where kind in ('first', 'period') and cancelled_at is null
                          and period_from <= (m + interval '1 month - 1 day')::date and period_to >= least((m + interval '1 month - 1 day')::date, v_today)
                          and period_from <= v_today)) order by m)
      from generate_series(date_trunc('month', v_today) - make_interval(months => v_n - 1), date_trunc('month', v_today), interval '1 month') m),
    'ending', (select coalesce(jsonb_agg(jsonb_build_object('id', l->>'id', 'shop_name', l->>'shop_name', 'city', l->>'city', 'kind', l->>'kind',
                  'paid_until', l->>'paid_until', 'days_left', (l->>'days_left')::integer) order by (l->>'days_left')::integer), '[]'::jsonb)
               from jsonb_array_elements(v_lines) l
               where l->>'state' not in ('lost', 'stopped') and (l->>'days_left')::integer between 0 and 30),
    'parts', (select jsonb_agg(jsonb_build_object('part', p, 'count',
                  (select count(*) from platform.clients c where c.lost_on is null and p = any (c.modules))) order by ord)
              from unnest(array['credit', 'stock', 'purchases', 'charges', 'staff', 'reports', 'backup']) with ordinality t(p, ord)),
    'live_clients', (select count(*) from platform.clients where lost_on is null),
    'cities', coalesce((select jsonb_agg(jsonb_build_object('city', x.city, 'count', x.n) order by x.n desc, x.city)
                        from (select coalesce(city, '') as city, count(*) as n from platform.clients where lost_on is null group by 1) x), '[]'::jsonb),
    'kinds', (select jsonb_agg(jsonb_build_object('kind', k, 'count',
                  (select count(*) from platform.clients c where c.lost_on is null and c.kind = k)) order by ord)
              from unnest(array['trial', 'monthly', 'yearly', 'lifetime']) with ordinality t(k, ord)),
    'backups', (select coalesce(jsonb_agg(jsonb_build_object('id', l->>'id', 'shop_name', l->>'shop_name', 'last_backup_at', l->>'last_backup_at',
                   'days', (l->>'backup_days')::integer) order by (l->>'backup_days')::integer desc nulls first, lower(l->>'shop_name')), '[]'::jsonb)
                from jsonb_array_elements(v_lines) l where l->>'state' not in ('lost', 'stopped') and l->'modules' ? 'backup'));
end $$;

-- ── What to do today ──────────────────────────────────────────────────────────────────────

create function public.bo_todo(p_actor uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; v_lines jsonb; v_money boolean; v_lic boolean; s platform.settings; v_today date := platform.today();
begin
  a := platform.actor(p_actor, 'clients.read');
  v_money := platform.can(a.role, 'money'); v_lic := platform.can(a.role, 'licences');
  select * into s from platform.settings;
  select coalesce(jsonb_agg(platform.client_line(c, v_money) || jsonb_build_object('late_start', c.started_on < v_today - 30)
                            order by c.paid_until nulls last, lower(c.shop_name)), '[]'::jsonb)
    into v_lines from platform.clients c where c.lost_on is null;
  return jsonb_build_object(
    'ending', (select coalesce(jsonb_agg(l), '[]'::jsonb) from jsonb_array_elements(v_lines) l
               where l->>'state' in ('active', 'grace') and ((l->>'kind' = 'monthly' and (l->>'days_left')::integer <= 7)
                  or (l->>'kind' = 'yearly' and (l->>'days_left')::integer <= 30))),
    'ended', (select coalesce(jsonb_agg(l), '[]'::jsonb) from jsonb_array_elements(v_lines) l where l->>'state' = 'ended'),
    'trials', (select coalesce(jsonb_agg(l), '[]'::jsonb) from jsonb_array_elements(v_lines) l
               where l->>'state' = 'trial_ended' or (l->>'state' = 'trial' and (l->>'days_left')::integer <= 3)),
    'collect', case when v_money then (select coalesce(jsonb_agg(l), '[]'::jsonb) from jsonb_array_elements(v_lines) l where (l->>'pay_late')::boolean) end,
    'no_backup', (select coalesce(jsonb_agg(l), '[]'::jsonb) from jsonb_array_elements(v_lines) l
                  where l->>'state' in ('active', 'grace') and l->>'kind' <> 'trial' and l->'modules' ? 'backup' and (l->>'late_start')::boolean
                    and (l->>'backup_days' is null or (l->>'backup_days')::integer > 30)),
    'unsent', case when v_lic then (select coalesce(jsonb_agg(l), '[]'::jsonb) from jsonb_array_elements(v_lines) l
                  where l->>'licence_status' = 'unsent' and l->>'state' in ('trial', 'active', 'grace')) end,
    'to_make', case when v_lic then (select coalesce(jsonb_agg(l), '[]'::jsonb) from jsonb_array_elements(v_lines) l
                  where l->>'licence_status' in ('none', 'outdated') and l->>'state' in ('active', 'grace')) end,
    'flags', jsonb_build_object(
      'no_key', not exists (select 1 from platform.signing_keys where is_active),
      'publish_list', a.role = 'owner' and s.status_dirty,
      'export_due', a.role = 'owner' and jsonb_array_length(v_lines) > 0
                    and (s.last_export_at is null or s.last_export_at < platform.now() - interval '7 days')),
    'clients', jsonb_array_length(v_lines));
end $$;

-- ── Made-up examples ──────────────────────────────────────────────────────────────────────

-- Loads invented shops (built and signed with the demo key by the screen) into an empty back office.
create function public.bo_demo_load(p_actor uuid, p_data jsonb) returns jsonb
language plpgsql as $$
declare a platform.accounts; x jsonb; y jsonb; v_id uuid; v_n integer := 0; v_r integer := 0;
begin
  a := platform.actor(p_actor, 'demo');
  if exists (select 1 from platform.clients) then perform platform.fail('bo_not_empty'); end if;
  for x in select * from jsonb_array_elements(coalesce(p_data->'clients', '[]'::jsonb)) loop
    insert into platform.clients (shop_name, owner_name, phone, whatsapp, email, city, address, ice, notes, kind, price, started_on, paid_until,
      grace_days, tills, service_until, modules, consent_on, consent_how, lost_on, lost_reason, is_demo, created_by)
    values (x->>'shop_name', x->>'owner_name', x->>'phone', x->>'whatsapp', x->>'email', x->>'city', x->>'address', x->>'ice', x->>'notes',
      x->>'kind', (x->>'price')::numeric, (x->>'started_on')::date, nullif(x->>'paid_until', '')::date, (x->>'grace_days')::integer,
      (x->>'tills')::integer, nullif(x->>'service_until', '')::date,
      (select coalesce(array_agg(m), '{}') from jsonb_array_elements_text(x->'modules') m),
      nullif(x->>'consent_on', '')::date, x->>'consent_how', nullif(x->>'lost_on', '')::date, x->>'lost_reason', true, a.id)
    returning id into v_id;
    v_n := v_n + 1;
    for y in select * from jsonb_array_elements(coalesce(x->'devices', '[]'::jsonb)) loop
      insert into platform.devices (client_id, code, name) values (v_id, y->>'code', y->>'name');
    end loop;
    for y in select * from jsonb_array_elements(coalesce(x->'charges', '[]'::jsonb)) loop
      insert into platform.charges (client_id, kind, charged_on, amount, period_from, period_to, note, created_by)
      values (v_id, y->>'kind', (y->>'charged_on')::date, (y->>'amount')::numeric, nullif(y->>'period_from', '')::date,
        nullif(y->>'period_to', '')::date, y->>'note', a.id);
    end loop;
    for y in select * from jsonb_array_elements(coalesce(x->'payments', '[]'::jsonb)) loop
      v_r := v_r + 1;
      insert into platform.payments (id, client_id, receipt_no, paid_on, amount, method, period_from, period_to, created_by)
      values (gen_random_uuid(), v_id, 'RD-' || lpad(v_r::text, 4, '0'), (y->>'paid_on')::date, (y->>'amount')::numeric, y->>'method',
        nullif(y->>'period_from', '')::date, nullif(y->>'period_to', '')::date, a.id);
    end loop;
    for y in select * from jsonb_array_elements(coalesce(x->'licences', '[]'::jsonb)) loop
      insert into platform.licences (id, client_id, reason, kind, issued, until, grace, tills, modules, device, service_until, code, public_key,
        demo_key, made_by, made_by_name, made_at, sent_at, sent_how, stopped_at, stopped_reason, replaced_by)
      values (y->>'id', v_id, y->>'reason', y->>'kind', (y->>'issued')::date, nullif(y->>'until', '')::date, (y->>'grace')::integer,
        (y->>'tills')::integer, (select coalesce(array_agg(m), '{}') from jsonb_array_elements_text(y->'modules') m),
        nullif(y->>'device', ''), nullif(y->>'service_until', '')::date, y->>'code', p_data->>'public_key', true, a.id, a.name,
        (y->>'issued')::date + interval '10 hours', case when y->>'sent_how' is not null then (y->>'issued')::date + interval '11 hours' end,
        y->>'sent_how', case when y->>'stopped_reason' is not null then platform.now() - interval '2 days' end, y->>'stopped_reason',
        nullif(y->>'replaced_by', ''));
    end loop;
  end loop;
  update platform.settings set demo_loaded = true;
  perform platform.log(a, 'demo.loaded', null, jsonb_build_object('clients', v_n));
  return jsonb_build_object('clients', v_n);
end $$;

create function public.bo_demo_remove(p_actor uuid) returns jsonb
language plpgsql as $$
declare a platform.accounts; v_n integer;
begin
  a := platform.actor(p_actor, 'demo');
  with gone as (delete from platform.clients where is_demo returning 1) select count(*) into v_n from gone;
  update platform.settings set demo_loaded = false;
  perform platform.log(a, 'demo.removed', null, jsonb_build_object('clients', v_n));
  return jsonb_build_object('clients', v_n);
end $$;
