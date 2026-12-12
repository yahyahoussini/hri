-- HRI · 085 · A licence that ends in the middle of a rush
--
-- A trial or a licence (its days of grace included) that reaches its end while a till day is open does not
-- stop the till in the customer's face: that till day may finish. Selling, taking a customer's payment, cash
-- in and out and closing the day go on until every till day opened before the end is closed, and at most
-- until 12 hours after the end. Opening a new till day is refused, as before, and so is everything else.
-- A licence stopped by the seller (suspended) stops at once, as before.

-- When the shop's right to write ended or ends: the trial's end, or the paid period's end plus its days of grace.
-- Null for a licence for life.
create or replace function hri.licence_end(p_org uuid) returns timestamptz
language sql stable as $$
  select case
    when o.status = 'trial' then o.trial_ends_at
    when o.licence_until is null or o.licence_kind = 'lifetime' then null
    else o.licence_until + make_interval(days => o.licence_grace_days)
  end
  from hri.organizations o where o.id = p_org
$$;

-- The extra time: until when the till day open at the end may still be worked, or null when there is none
-- (the licence has not ended, was stopped by the seller, no till day opened before the end is still open,
-- or the 12 hours are over).
create or replace function hri.licence_overtime(p_org uuid) returns timestamptz
language sql stable as $$
  select e.at + interval '12 hours'
    from (select hri.licence_end(p_org) as at) e
   where e.at is not null
     and hri.licence_state(p_org) in ('trial_ended', 'ended')
     and now() < e.at + interval '12 hours'
     and exists (select 1 from hri.cash_sessions cs
                  where cs.org_id = p_org and cs.status = 'open' and cs.opened_at < e.at)
$$;

-- The caller's membership in this shop, or a refusal.
--   p_perm   a right the caller's role must have (null = any active member)
--   p_write  true when the call changes something: a suspended shop, an ended trial or an ended licence is read only,
--            except the till's own work during the extra time above.
create or replace function hri.require(p_org uuid, p_perm text default null, p_write boolean default false)
returns hri.memberships
language plpgsql stable as $$
declare
  v_uid uuid := hri.uid();
  v_m     hri.memberships;
  v_mod   text;
  v_state text;
begin
  select * into v_m from hri.memberships where org_id = p_org and user_id = v_uid;
  if not found or not v_m.is_active then
    perform hri.fail('not_a_member');
  end if;
  if p_perm is not null and not hri.role_allows(p_org, v_m.role, p_perm) then
    select module into v_mod from hri.permissions where key = p_perm;
    if v_mod is not null and not hri.has_module(p_org, v_mod) then
      perform hri.fail('module_off', jsonb_build_object('module', v_mod));
    end if;
    perform hri.fail('forbidden', jsonb_build_object('permission', p_perm));
  end if;
  if p_write then
    v_state := hri.licence_state(p_org);
    if v_state in ('trial_ended', 'ended')
       and p_perm in ('sales.create', 'cash.session', 'payments.collect')
       and hri.licence_overtime(p_org) is not null then
      null;   -- the till day open when the licence ended finishes (a new one cannot be opened: see below)
    elsif v_state = 'suspended' then
      perform hri.fail('org_suspended');
    elsif v_state = 'trial_ended' then
      perform hri.fail('trial_ended');
    elsif v_state = 'ended' then
      perform hri.fail('licence_ended');
    end if;
  end if;
  return v_m;
end $$;

-- A new till day is never opened once the licence has ended, extra time or not.
create or replace function hri.cash_session_licence() returns trigger
language plpgsql as $$
declare
  v_state text := hri.licence_state(new.org_id);
begin
  if v_state = 'suspended' then
    perform hri.fail('org_suspended');
  elsif v_state = 'trial_ended' then
    perform hri.fail('trial_ended');
  elsif v_state = 'ended' then
    perform hri.fail('licence_ended');
  end if;
  return new;
end $$;

drop trigger if exists cash_sessions_licence on hri.cash_sessions;
do $$
begin
  execute 'create trigger cash_sessions_licence before insert on hri.cash_sessions for each row execute function hri.cash_session_licence()';
end $$;

-- For the bar on every screen: until when the open till day may still be worked ({"until": null} when not).
create or replace function public.licence_overtime(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform hri.require(p_org);
  return jsonb_build_object('until', hri.licence_overtime(p_org));
end $$;

revoke all on function hri.licence_end(uuid) from public, anon, authenticated;
revoke all on function hri.licence_overtime(uuid) from public, anon, authenticated;
revoke all on function hri.cash_session_licence() from public, anon, authenticated;
revoke execute on function public.licence_overtime(uuid) from public, anon;
grant execute on function public.licence_overtime(uuid) to authenticated;
