-- HRI on the shop's own computer: the link with the seller's server, when the settings file names one.
--
-- Loaded after local_120_setup.sql. NEVER run this file on Supabase. Run again each time it changes,
-- so every statement must bear repeating.
--
-- Facts kept in hri_local.meta by this file:
--   server_link  what the last visits to the seller's server told: {server, state, shop_name, watch, reports,
--                backup, contract, pay, last_ok, last_try, problem}
--
-- The secret this computer shows the server is NOT kept here: it stays in the program's own store on this
-- computer (see src/lib/local/serverLink.ts), so that no backup file carries it.

create or replace function hri_local.link() returns jsonb
language sql stable as $$
  select hri_local.get('server_link')
$$;

create or replace function hri_local.link_keep(p_link jsonb) returns jsonb
language plpgsql as $$
begin
  if p_link is null or jsonb_typeof(p_link) <> 'object' then
    perform hri_local.forget('server_link');
  else
    perform hri_local.put('server_link', p_link);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- The owner types the reference the seller gave (a shop that was not opened from an invitation has none).
create or replace function hri_local.set_client_ref(p_org uuid, p_ref text) returns jsonb
language plpgsql as $$
declare
  v_ref text := upper(regexp_replace(coalesce(p_ref, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  perform hri.require(p_org, 'org.manage');
  if v_ref !~ '^[A-Z0-9]{4,12}$' then perform hri.fail('bad_value', jsonb_build_object('field', 'client_ref')); end if;
  perform hri_local.put('client_ref', to_jsonb(v_ref));
  perform hri.audit(p_org, 'setup.invite_kept', 'organization', p_org, jsonb_build_object('kept', jsonb_build_array('ref'), 'ref', v_ref));
  return jsonb_build_object('ref', v_ref);
end $$;

-- What the seller sees of the day when he follows this shop: totals only. No customer, no supplier,
-- no product and no person is named.
create or replace function hri_local.figures(p_org uuid) returns jsonb
language plpgsql stable as $$
declare
  v_h   jsonb;
  v_out bigint;
  v_low bigint;
begin
  if not exists (select 1 from hri.organizations where id = p_org) then return null; end if;
  v_h := hri.period_headline(p_org, hri.day_start(p_org, 0), hri.day_start(p_org, -1));
  select c.p_out, c.p_low into v_out, v_low from hri.stock_alert_counts(p_org) c;
  return jsonb_build_object(
    'day', hri.shop_today(p_org),
    'figures', jsonb_build_object(
      'sales_total', coalesce((v_h->>'sales_total')::numeric, 0),
      'tickets', coalesce((v_h->>'tickets')::bigint, 0),
      'credit_given', coalesce((v_h->>'credit_given')::numeric, 0),
      'credit_collected', coalesce((v_h->>'credit_collected')::numeric, 0),
      'customers_owe', (select coalesce(sum(c.balance), 0) from hri.customers c where c.org_id = p_org),
      'stock_out', coalesce(v_out, 0),
      'stock_low', coalesce(v_low, 0),
      'cash_open', exists (select 1 from hri.cash_sessions cs where cs.org_id = p_org and cs.status = 'open'),
      'last_sale_at', (select max(s.created_at) from hri.sales s where s.org_id = p_org)));
end $$;

-- The shop's owner, in whose name the program keeps and sends the reports when nobody is at the keyboard.
create or replace function hri_local.owner_of(p_org uuid) returns uuid
language sql stable as $$
  select m.user_id from hri.memberships m
   where m.org_id = p_org and m.role = 'owner' and m.is_active
   order by m.created_at limit 1
$$;

-- Keeps the reports that are due (the same step the screens take every few minutes) and answers the ones
-- waiting to go to the owner's e-mail address, with their figures. Reports for WhatsApp stay for the screen:
-- only a person can send those.
create or replace function hri_local.reports_to_mail(p_org uuid) returns jsonb
language plpgsql as $$
declare
  v_o     hri.organizations;
  v_owner uuid := hri_local.owner_of(p_org);
  v_r     jsonb;
  v_round integer := 0;
begin
  select * into v_o from hri.organizations where id = p_org;
  if not found or v_owner is null then return jsonb_build_object('lines', '[]'::jsonb); end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner)::text, true);
  loop
    v_r := public.close_due_reports(p_org);
    v_round := v_round + 1;
    exit when v_round >= 25 or not coalesce((v_r->>'more')::boolean, false);
  end loop;
  return jsonb_build_object(
    'shop', v_o.name,
    'lang', v_o.default_lang,
    'lines', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.period_end desc, x.kind) from (
        select ob.id as outbox_id, ob.send_to as "to", ob.tries, a.kind, a.period_start, a.period_end,
               hri.report_seen(a.figures, true, true) as figures
          from hri.report_outbox ob
          join hri.report_archive a on a.id = ob.report_id
         where ob.org_id = p_org and ob.channel = 'email' and ob.status in ('pending', 'failed') and ob.tries < 5
         order by a.period_end desc
         limit 6) x), '[]'::jsonb));
end $$;

-- The seller's server said what became of a report it was handed.
create or replace function hri_local.report_mailed(p_org uuid, p_outbox uuid, p_ok boolean, p_error text default null) returns jsonb
language plpgsql as $$
declare
  v_owner uuid := hri_local.owner_of(p_org);
begin
  if v_owner is null then return jsonb_build_object('ok', false); end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner)::text, true);
  return public.mark_report_sent(p_org, p_outbox, p_ok, p_error);
end $$;

-- A licence code the seller's server handed over (a renewal after a payment, a first code after the link).
-- The program has just checked its signature against the seller's keys, the computer it is for and its dates,
-- exactly as for a code typed by the owner; here it is only saved. An older code than the one in use is refused.
create or replace function hri_local.apply_licence_from_server(p_org uuid, p_code text, p_licence jsonb) returns jsonb
language plpgsql as $$
declare
  v_r    jsonb;
  v_old  jsonb := hri_local.get('licence');
  v_seen jsonb := coalesce(hri_local.get('codes_seen'), '[]'::jsonb);
  v_hash text := encode(sha256(convert_to(coalesce(p_code, ''), 'UTF8')), 'hex');
begin
  if coalesce(p_code, '') = '' or p_licence is null then perform hri.fail('licence_invalid'); end if;
  if v_old is not null and coalesce((v_old->>'unverified')::boolean, false) = false
     and (p_licence->>'issued') < (v_old->'licence'->>'issued') then
    perform hri.fail('code_not_new');
  end if;
  v_r := hri.apply_licence(p_org, p_licence);
  perform hri_local.put('licence', jsonb_build_object('code', p_code, 'licence', p_licence, 'applied_at', now(), 'from', 'server'));
  if not v_seen ? v_hash then perform hri_local.put('codes_seen', v_seen || to_jsonb(v_hash)); end if;
  perform hri_local.forget('stopped');
  return v_r;
end $$;

revoke all on all tables in schema hri_local from public, anon, authenticated;
revoke execute on all functions in schema hri_local from public, anon, authenticated;
