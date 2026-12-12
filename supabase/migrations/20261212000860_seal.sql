-- The program's own safety checks (see docs/hardening.md).
--
--   1. hri.guard_event / hri.guard_refusal: how the checks of the installed program (src/lib/guard/) write
--      what they found in the journal, and refuse a sale when the two readings of the licence disagree.
--   2. The journal chain: each line carries a hash of itself and of the line before it, set by the database,
--      so a line changed, removed or slipped in by hand shows where the chain breaks.
--
-- Internal helpers live in schema hri (never callable by the app's roles: see 000900_security.sql).

-- ───────────────────────── 1. The checks' journal lines ─────────────────────────
-- p_event: repaired (database functions put back as shipped), mismatch (the shop's licence values did not
-- match the licence code and were set again), refused (a sale refused because the licence could not be verified).
create or replace function hri.guard_event(p_org uuid, p_event text, p_data jsonb default null) returns void
language plpgsql as $$
begin
  if p_org is null or not exists (select 1 from hri.organizations where id = p_org) then return; end if;
  if p_event = 'repaired' then
    perform hri.audit(p_org, 'guard.repaired', 'organization', p_org, p_data);
  elsif p_event = 'mismatch' then
    perform hri.audit(p_org, 'guard.mismatch', 'organization', p_org, p_data);
  elsif p_event = 'refused' then
    perform hri.audit(p_org, 'guard.refused', 'organization', p_org, p_data);
  end if;
end $$;

-- The refusal a sale meets when the program's second reading of the licence does not hold.
create or replace function hri.guard_refusal(p_reason text) returns void
language plpgsql as $$
begin
  perform hri.fail('guard_refused', jsonb_build_object('reason', p_reason));
end $$;

revoke all on function hri.guard_event(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function hri.guard_refusal(text) from public, anon, authenticated;

-- ───────────────────────── 2. The journal chain ─────────────────────────
-- Each line's seal is the SHA-256 of the seal of the line before it (in the same shop) and of the line's own
-- content: who, what, on what, the details and the exact instant. A line changed by hand, removed from the
-- middle or slipped in breaks the chain from that line on. Someone who rewrites the whole chain after a
-- change can hide it only from a check that has nothing to compare with: the short code of the chain's end
-- printed on each day's closing report is that something (see docs/hardening.md).
alter table hri.audit_log add column if not exists seal text;

-- The seal of one line, given the seal of the line before it ('' for a shop's first line).
create or replace function hri.audit_line_seal(p_prev text, p_id bigint, p_org uuid, p_user uuid, p_action text,
  p_entity text, p_entity_id uuid, p_data jsonb, p_at timestamptz) returns text
language sql stable as $$
  select encode(sha256(convert_to(concat_ws('|', 'hri-journal-1', coalesce(p_prev, ''), p_id::text, p_org::text,
    coalesce(p_user::text, ''), p_action, coalesce(p_entity, ''), coalesce(p_entity_id::text, ''),
    coalesce(p_data::text, ''), (extract(epoch from p_at) * 1000000)::bigint::text), 'UTF8')), 'hex')
$$;

-- Set by the database on every new line, whoever writes it: the seal given by the writer is ignored.
create or replace function hri.audit_seal() returns trigger
language plpgsql as $$
declare
  v_prev text;
begin
  -- One writer at a time per shop, so two lines never claim the same line before them.
  perform pg_advisory_xact_lock(hashtextextended('hri.audit:' || new.org_id::text, 0));
  select a.seal into v_prev from hri.audit_log a where a.org_id = new.org_id and a.id < new.id order by a.id desc limit 1;
  new.seal := hri.audit_line_seal(v_prev, new.id, new.org_id, new.user_id, new.action, new.entity, new.entity_id, new.data, new.created_at);
  return new;
end $$;

do $$
begin
  execute 'drop trigger if exists audit_seal on hri.audit_log';
  execute 'create trigger audit_seal before insert on hri.audit_log for each row execute function hri.audit_seal()';
end $$;

-- The short code of the chain's end (8 characters, as XXXX-XXXX), for the day's closing report.
-- Any later change to an earlier line changes every code after it, so a code printed on paper or sent
-- the evening before shows whether the journal was rewritten since.
create or replace function hri.audit_last_code(p_org uuid) returns text
language sql stable as $$
  select upper(substr(seal, 1, 4) || '-' || substr(seal, 5, 4))
    from hri.audit_log where org_id = p_org order by id desc limit 1
$$;

-- Checks a shop's whole chain in one pass. Gives {ok, lines, broken_id, broken_at, last_code}:
-- broken_id is the first line that does not follow the line before it (null when the chain is whole).
create or replace function hri.audit_check(p_org uuid) returns jsonb
language sql stable as $$
  with c as (
    select a.id, a.created_at, a.seal,
           a.seal is distinct from hri.audit_line_seal(lag(a.seal) over w, a.id, a.org_id, a.user_id, a.action, a.entity, a.entity_id, a.data, a.created_at) as bad
      from hri.audit_log a where a.org_id = p_org
    window w as (order by a.id)
  ), first_bad as (select id, created_at from c where bad order by id limit 1)
  select jsonb_build_object(
    'ok', not exists (select 1 from first_bad),
    'lines', (select count(*) from c),
    'broken_id', (select id from first_bad),
    'broken_at', (select created_at from first_bad),
    'last_code', hri.audit_last_code(p_org))
$$;

-- Seals again a whole shop's chain, in order. Only for the program's own use when it builds a demonstration
-- shop whose dates it moves on purpose, and for the lines written before the chain existed; never called by a screen.
create or replace function hri.audit_reseal(p_org uuid) returns void
language plpgsql as $$
declare
  v_prev text;
  r      hri.audit_log;
begin
  perform pg_advisory_xact_lock(hashtextextended('hri.audit:' || p_org::text, 0));
  for r in select * from hri.audit_log where org_id = p_org order by id loop
    v_prev := hri.audit_line_seal(v_prev, r.id, r.org_id, r.user_id, r.action, r.entity, r.entity_id, r.data, r.created_at);
    update hri.audit_log set seal = v_prev where id = r.id and seal is distinct from v_prev;
  end loop;
end $$;

-- The lines written before the chain existed get their seals now, shop by shop.
do $$
declare o uuid;
begin
  for o in select distinct org_id from hri.audit_log where seal is null loop
    perform hri.audit_reseal(o);
  end loop;
end $$;

-- For the screens: whether the journal is whole, where it breaks, and the code of its end.
create or replace function public.audit_chain(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'audit.view');
begin
  return hri.audit_check(p_org);
end $$;

revoke all on function hri.audit_line_seal(text, bigint, uuid, uuid, text, text, uuid, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function hri.audit_seal() from public, anon, authenticated;
revoke all on function hri.audit_check(uuid) from public, anon, authenticated;
revoke all on function hri.audit_last_code(uuid) from public, anon, authenticated;
revoke all on function hri.audit_reseal(uuid) from public, anon, authenticated;
revoke execute on function public.audit_chain(uuid) from public, anon;
grant execute on function public.audit_chain(uuid) to authenticated;
