-- Faster till moments (tillfast).
--
-- 1. Counting the drawer note by note at closing. The till sends how many of each Moroccan note and coin it
--    counted; the total is worked out here, to the centime, and closing goes on exactly as before through
--    public.close_cash_session (same rights, same expected cash, same gap, same journal line). The count's
--    lines are kept with the till's day, and so is the float left in the drawer for tomorrow ("fond de caisse
--    pour demain"): what was counted less that float is what goes to the bank or the safe.
--    A shop that does not want the grid sends one total, as before, and may still say what stays in the drawer.
-- 2. A sale and a payment on the customer's older debt in one go ("Payer aussi une partie de l'ancien crédit"):
--    public.create_sale then public.record_customer_payment, in one transaction. No money rule is written here.
--
-- The notes and coins of Bank Al-Maghrib in use: notes of 200, 100, 50 and 20 dirhams; coins of 10, 5, 2 and
-- 1 dirham, ½ dirham and 20, 10 and 5 centimes. The 20 dirham coin and the 20 dirham note count on one line.

alter table hri.cash_sessions
  add column if not exists count_detail jsonb,
  add column if not exists kept_float numeric(14,2);

do $$
begin
  alter table hri.cash_sessions add constraint cash_sessions_kept_float_ok
    check (kept_float is null or (kept_float >= 0 and (counted_cash is null or kept_float <= counted_cash)));
exception when duplicate_object then null;
end $$;

-- ───────────────────────── The notes and coins ─────────────────────────
create or replace function hri.cash_coins() returns numeric[]
language sql immutable as $$
  select array[200, 100, 50, 20, 10, 5, 2, 1, 0.50, 0.20, 0.10, 0.05]::numeric[]
$$;
revoke all on function hri.cash_coins() from public, anon, authenticated;

-- A count as the till sends it: [{ "value": 200, "count": 3 }, …]. Every value is one of the notes and coins
-- above, at most once; a count is a whole number from 0 to 100 000. Gives back the lines counted (largest
-- first, each with its amount) and their total.
create or replace function hri.read_cash_count(p_detail jsonb) returns jsonb
language plpgsql stable as $$
declare
  v_el    jsonb;
  v_value numeric;
  v_count numeric;
  v_seen  numeric[] := '{}';
  v_total numeric := 0;
  v_lines jsonb;
begin
  if p_detail is null or jsonb_typeof(p_detail) <> 'array' or jsonb_array_length(p_detail) > 30 then
    perform hri.fail('cash_count_bad');
  end if;
  for v_el in select e from jsonb_array_elements(p_detail) e loop
    if jsonb_typeof(v_el) <> 'object' or jsonb_typeof(v_el->'value') is distinct from 'number'
       or jsonb_typeof(v_el->'count') is distinct from 'number' then
      perform hri.fail('cash_count_bad');
    end if;
    v_value := (v_el->>'value')::numeric;
    v_count := (v_el->>'count')::numeric;
    if not (v_value = any (hri.cash_coins())) or v_value = any (v_seen)
       or v_count < 0 or v_count > 100000 or v_count <> trunc(v_count) then
      perform hri.fail('cash_count_bad', jsonb_build_object('value', v_value));
    end if;
    v_seen := v_seen || v_value;
    v_total := v_total + v_value * v_count;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('value', x.value, 'count', x.count, 'amount', round(x.value * x.count, 2))
                            order by x.value desc), '[]'::jsonb)
    into v_lines
    from (select (e->>'value')::numeric as value, (e->>'count')::integer as count
            from jsonb_array_elements(p_detail) e where (e->>'count')::numeric > 0) x;
  return jsonb_build_object('lines', v_lines, 'total', round(v_total, 2));
end $$;
revoke all on function hri.read_cash_count(jsonb) from public, anon, authenticated;

-- What a closed day keeps of its count: null when it was closed with neither a grid nor a float for tomorrow.
create or replace function hri.cash_count_of(p_session uuid) returns jsonb
language sql stable as $$
  select case when s.count_detail is null and s.kept_float is null then null else jsonb_build_object(
    'by_note', s.count_detail is not null,
    'lines', coalesce(s.count_detail, '[]'::jsonb),
    'counted', s.counted_cash,
    'keep', s.kept_float,
    'deposit', case when s.kept_float is null then null else s.counted_cash - s.kept_float end) end
    from hri.cash_sessions s where s.id = p_session
$$;
revoke all on function hri.cash_count_of(uuid) from public, anon, authenticated;

-- ───────────────────────── Closing with a count ─────────────────────────
-- p_count = { "detail": [{ "value": 200, "count": 3 }, …] or null, "counted": 640.5 or null, "keep": 300 or null }
--   · with a detail, the total counted is the detail's; a "counted" sent with it must be the same amount;
--   · without one, "counted" is the total typed, as before;
--   · "keep" is the float left in the drawer for tomorrow: from 0 to what was counted.
-- The rights and the closing itself are public.close_cash_session's: a caissier closes their own day, a manager any.
create or replace function public.close_cash_session_counted(p_org uuid, p_session uuid, p_count jsonb, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m       hri.memberships := hri.require(p_org, 'cash.session', true);
  v_read    jsonb;
  v_counted numeric;
  v_keep    numeric;
  v_z       jsonb;
begin
  if p_count is null or jsonb_typeof(p_count) <> 'object' then perform hri.fail('cash_count_bad'); end if;
  if jsonb_typeof(p_count->'detail') = 'array' then
    v_read := hri.read_cash_count(p_count->'detail');
    v_counted := (v_read->>'total')::numeric;
    if jsonb_typeof(p_count->'counted') = 'number' and round((p_count->>'counted')::numeric, 2) <> v_counted then
      perform hri.fail('cash_count_mismatch', jsonb_build_object('total', v_counted));
    end if;
  elsif coalesce(jsonb_typeof(p_count->'detail'), 'null') <> 'null' then
    perform hri.fail('cash_count_bad');
  elsif jsonb_typeof(p_count->'counted') = 'number' then
    v_counted := round((p_count->>'counted')::numeric, 2);
  else
    perform hri.fail('bad_amount');
  end if;
  if jsonb_typeof(p_count->'keep') = 'number' then
    v_keep := round((p_count->>'keep')::numeric, 2);
    if v_keep < 0 then perform hri.fail('bad_amount'); end if;
    if v_keep > v_counted then perform hri.fail('keep_over_counted', jsonb_build_object('counted', v_counted)); end if;
  elsif coalesce(jsonb_typeof(p_count->'keep'), 'null') <> 'null' then
    perform hri.fail('bad_amount');
  end if;

  v_z := public.close_cash_session(p_org, p_session, v_counted, p_note);
  update hri.cash_sessions set count_detail = v_read->'lines', kept_float = v_keep where id = p_session;
  return v_z || jsonb_build_object('count', hri.cash_count_of(p_session));
end $$;
revoke execute on function public.close_cash_session_counted(uuid, uuid, jsonb, text) from public, anon;
grant execute on function public.close_cash_session_counted(uuid, uuid, jsonb, text) to authenticated;

-- A closed day's count, for Journées & chèques: those who see every till (cash.manage), in their own store.
create or replace function public.cash_session_count(p_org uuid, p_session uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'cash.manage');
  v_s hri.cash_sessions;
begin
  select * into v_s from hri.cash_sessions where id = p_session and org_id = p_org;
  if not found then perform hri.fail('session_not_found'); end if;
  perform hri.check_store(v_m, v_s.store_id);
  return jsonb_build_object('count', hri.cash_count_of(v_s.id));
end $$;
revoke execute on function public.cash_session_count(uuid, uuid) from public, anon;
grant execute on function public.cash_session_count(uuid, uuid) to authenticated;

-- The float this till's last day left in the drawer, to open the next day with it (null when none was said).
create or replace function public.till_next_float(p_org uuid, p_register uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m   hri.memberships := hri.require(p_org, 'cash.session');
  v_reg hri.registers;
begin
  select * into v_reg from hri.registers where id = p_register and org_id = p_org and is_active;
  if not found then perform hri.fail('register_not_found'); end if;
  perform hri.check_store(v_m, v_reg.store_id);
  return jsonb_build_object('keep', (
    select s.kept_float from hri.cash_sessions s
     where s.register_id = v_reg.id and s.status = 'closed'
     order by s.closed_at desc nulls last limit 1));
end $$;
revoke execute on function public.till_next_float(uuid, uuid) from public, anon;
grant execute on function public.till_next_float(uuid, uuid) to authenticated;

-- ───────────────────────── A sale and a debt payment, one visit ─────────────────────────
-- The customer hands more cash than the ticket and asks that the rest go on their older debt. The sale is
-- public.create_sale (its own rights, approvals and prices), the payment public.record_customer_payment (the
-- customers' screen's own function: oldest debt first, the cash into this till, the receipt and its number,
-- the journal), both or neither. The payment is in cash, into the ticket's till, for the ticket's customer;
-- a ticket left partly on credit cannot carry one.
-- p_payment = { "client_uuid": …, "amount": 200 }
create or replace function public.create_sale_with_payment(p_org uuid, p_sale jsonb, p_payment jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'payments.collect', true);
  v_sale jsonb;
  v_pay  jsonb;
begin
  if nullif(p_sale->>'customer_id', '') is null then perform hri.fail('customer_not_found'); end if;
  if p_payment is null or jsonb_typeof(p_payment->'amount') is distinct from 'number' then perform hri.fail('bad_amount'); end if;
  v_sale := public.create_sale(p_org, p_sale);
  if coalesce((v_sale->>'credit_amount')::numeric, 0) > 0 then
    perform hri.fail('bad_value', jsonb_build_object('field', 'versement'));
  end if;
  v_pay := public.record_customer_payment(p_org, jsonb_build_object(
    'client_uuid', p_payment->>'client_uuid',
    'customer_id', v_sale->'customer'->>'id',
    'amount', p_payment->'amount',
    'method', 'cash',
    'register_id', v_sale->'register'->>'id'));
  return v_sale || jsonb_build_object('versement', v_pay);
end $$;
revoke execute on function public.create_sale_with_payment(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.create_sale_with_payment(uuid, jsonb, jsonb) to authenticated;
