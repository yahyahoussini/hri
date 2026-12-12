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
