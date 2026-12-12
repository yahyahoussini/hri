-- HRI · 0770 · Security fixes in the core
--   1. PINs are kept with a slow hash (many rounds of SHA-256), marked with its version and cost.
--   2. A manager's approval names the act it was given for (and its ticket, till, sum or customer),
--      is used once, and the step that uses it checks all of that.
--   3. set_cheque_status checks the caller before it reads the cheque.

-- ───────────────────────── 1. A slow PIN hash ─────────────────────────
-- A PIN is kept as two values, as before: pin_salt and pin_hash (64 hex digits).
-- Today's kind is marked in the salt:  pin_salt = 'v2$<rounds>$<salt>'  and
--   pin_hash = SHA-256 applied <rounds> times to the first kind's hash, SHA-256(salt:PIN).
-- The first kind has a bare salt and pin_hash = SHA-256(salt:PIN), one round.
-- Because the extra rounds only take the previous result, a stored PIN is brought to a higher
-- cost without knowing it: the trigger below does that for any row written with a bare salt (an
-- older program file, a restored backup) or with fewer rounds than today's.
-- hri.pin_hash(salt, PIN) keeps its contract: for the right PIN it equals the stored pin_hash,
-- whatever the kind of the row (hri_local.sign_in compares with it).
--
-- The number of rounds: 200 000: one check took 115 to 220 ms in PGlite (in a busy test machine); less on a server.
-- To raise it later: replace this function, then
--   update hri.memberships set pin_hash = pin_hash where pin_hash is not null;
-- Tests may replace it with a small number to run faster.
create or replace function hri.pin_rounds() returns integer
language sql stable as $$ select 200000 $$;

-- The first kind: one round of SHA-256 over salt:PIN.
create or replace function hri.pin_hash_v1(p_salt text, p_pin text) returns text
language sql immutable as $$
  select encode(sha256(convert_to(coalesce(p_salt, '') || ':' || coalesce(p_pin, ''), 'UTF8')), 'hex')
$$;

create or replace function hri.pin_stretch(p_hex text, p_rounds integer) returns text
language plpgsql immutable as $$
declare
  h bytea := decode(p_hex, 'hex');
  i integer;
begin
  for i in 1 .. coalesce(p_rounds, 0) loop
    h := sha256(h);
  end loop;
  return encode(h, 'hex');
end $$;

-- The rounds a salt is marked with (0 for a bare salt of the first kind).
create or replace function hri.pin_salt_rounds(p_salt text) returns integer
language sql immutable as $$
  select case when p_salt ~ '^v2\$[0-9]{1,9}\$' then split_part(p_salt, '$', 2)::integer else 0 end
$$;

-- The salt without its mark.
create or replace function hri.pin_salt_bare(p_salt text) returns text
language sql immutable as $$
  select case when p_salt ~ '^v2\$[0-9]{1,9}\$' then substr(p_salt, length(split_part(p_salt, '$', 2)) + 5) else p_salt end
$$;

create or replace function hri.pin_hash(p_salt text, p_pin text) returns text
language sql immutable as $$
  select hri.pin_stretch(hri.pin_hash_v1(hri.pin_salt_bare(p_salt), p_pin), hri.pin_salt_rounds(p_salt))
$$;

-- Checks a person's PIN. After a right PIN, a row of the first kind (or of fewer rounds than
-- today's) is brought up at once, so an old value is accepted once at most.
create or replace function hri.pin_check(p_m hri.memberships, p_pin text) returns boolean
language plpgsql as $$
begin
  if p_m.pin_hash is null or p_m.pin_hash <> hri.pin_hash(p_m.pin_salt, coalesce(p_pin, '')) then
    return false;
  end if;
  if hri.pin_salt_rounds(p_m.pin_salt) < hri.pin_rounds() then
    update hri.memberships set pin_hash = pin_hash where id = p_m.id;     -- the trigger does the work
  end if;
  return true;
end $$;

-- Whatever writes a PIN, it is kept at today's cost.
create or replace function hri.pin_keep_strong() returns trigger
language plpgsql as $$
declare
  v_have integer;
  v_want integer := hri.pin_rounds();
begin
  if new.pin_hash is null or new.pin_hash !~ '^[0-9a-f]{64}$' then
    return new;
  end if;
  v_have := hri.pin_salt_rounds(new.pin_salt);
  if v_have < v_want then
    new.pin_hash := hri.pin_stretch(new.pin_hash, v_want - v_have);
    new.pin_salt := 'v2$' || v_want || '$' || coalesce(hri.pin_salt_bare(new.pin_salt), '');
  end if;
  return new;
end $$;

-- (Created through a constant text: the trigger's own "execute function" clause is not dynamic SQL.)
drop trigger if exists memberships_pin_strong on hri.memberships;
do $$
begin
  execute 'create trigger memberships_pin_strong before insert or update of pin_hash, pin_salt on hri.memberships for each row execute function hri.pin_keep_strong()';
end $$;

-- Every PIN already kept is taken up now, without waiting for its owner's next check.
update hri.memberships set pin_hash = pin_hash where pin_hash is not null and hri.pin_salt_rounds(pin_salt) < hri.pin_rounds();

-- ───────────────────────── 2. An approval is for one act ─────────────────────────
alter table hri.approvals add column if not exists scope jsonb;

-- What a step is, as an approval names it: the act (the function that uses the approval), its
-- ticket or till ("target"), and the figures the manager allows (sum, credit, discount, customer).
-- Built from what the step already hands hri.authorize: 'drawer R1', 'void R1-000012', 'cash_out R1'…
create or replace function hri.approval_scope(p_used_for text, p_context jsonb default null) returns jsonb
language sql immutable as $$
  with w as (select split_part(coalesce(p_used_for, ''), ' ', 1) as word, coalesce(p_used_for, '') as txt)
  select jsonb_strip_nulls(jsonb_build_object(
    'act', case w.word when 'drawer' then 'open_drawer' when 'sale' then 'create_sale' when 'void' then 'void_sale'
                       when 'return' then 'create_sale_return' else nullif(w.word, '') end,
    -- a sale's ticket number is given only when it is saved: a sale is held by its figures instead
    'target', case when w.word = 'sale' then null else nullif(trim(substr(w.txt, length(w.word) + 2)), '') end,
    'amount', p_context->'amount',
    'credit', p_context->'credit',
    'discount_pct', p_context->'discount_pct',
    'customer', p_context->'customer'))
  from w
$$;

-- Whether an approval given for p_given covers the step p_now: same act, same ticket or till and
-- customer, and figures no larger than those approved.
create or replace function hri.approval_covers(p_given jsonb, p_now jsonb) returns boolean
language plpgsql immutable as $$
declare
  k text;
begin
  if p_given is null then
    -- Asked without saying what for (an older caller): never good for a step that moves a sum.
    return not (p_now ? 'amount');
  end if;
  if (p_given->>'act') is distinct from (p_now->>'act') then return false; end if;
  foreach k in array array['target', 'customer'] loop
    if (p_given->>k) is distinct from (p_now->>k) then return false; end if;
  end loop;
  foreach k in array array['amount', 'credit', 'discount_pct'] loop
    if p_now ? k and not (jsonb_typeof(p_given->k) = 'number' and jsonb_typeof(p_now->k) = 'number'
                          and (p_now->>k)::numeric <= (p_given->>k)::numeric) then
      return false;
    end if;
  end loop;
  return true;
end $$;

-- Uses up a one-time approval. It must belong to this caller, be fresh, unused, cover every right
-- that is needed and the step itself, and the approver must still hold those rights.
create or replace function hri.consume_approval(p_org uuid, p_approval uuid, p_needs text[], p_used_for text, p_scope jsonb)
returns uuid language plpgsql as $$
declare
  v_a   hri.approvals;
  v_m   hri.memberships;
  v_p   text;
begin
  select * into v_a from hri.approvals where id = p_approval and org_id = p_org for update;
  if not found
     or v_a.requested_by <> hri.uid()
     or v_a.used_at is not null
     or v_a.expires_at < now()
     or not (p_needs <@ v_a.permissions)
     or not hri.approval_covers(v_a.scope, p_scope) then
    perform hri.fail('approval_invalid');
  end if;
  select * into v_m from hri.memberships where org_id = p_org and user_id = v_a.approver_id;
  if not found or not v_m.is_active then
    perform hri.fail('approval_invalid');
  end if;
  foreach v_p in array p_needs loop
    if not hri.role_allows(p_org, v_m.role, v_p) then
      perform hri.fail('approval_invalid');
    end if;
  end loop;
  update hri.approvals set used_at = now(), used_for = p_used_for where id = p_approval;
  perform hri.audit(p_org, 'approval.used', 'approval', p_approval,
    jsonb_build_object('approver', v_a.approver_id, 'permissions', to_jsonb(p_needs), 'for', p_used_for, 'scope', p_scope));
  return v_a.approver_id;
end $$;

-- The older form, for any caller that still uses it: the step is read from p_used_for alone.
create or replace function hri.consume_approval(p_org uuid, p_approval uuid, p_needs text[], p_used_for text)
returns uuid language sql as $$
  select hri.consume_approval(p_org, p_approval, p_needs, p_used_for, hri.approval_scope(p_used_for, null))
$$;

-- Checks a list of rights for a step. Rights the caller's own role holds pass. The others need a
-- manager's approval: without one the call is refused with the rights to approve and, under "for",
-- the step itself, which the till shows the manager and sends back with the PIN.
create or replace function hri.authorize(p_org uuid, p_m hri.memberships, p_needs text[], p_approval uuid, p_used_for text, p_context jsonb default null)
returns uuid language plpgsql as $$
declare
  v_missing text[];
  v_scope   jsonb := hri.approval_scope(p_used_for, p_context);
begin
  select coalesce(array_agg(distinct n), '{}') into v_missing
    from unnest(p_needs) n
   where not hri.role_allows(p_org, p_m.role, n);
  if cardinality(v_missing) = 0 then
    return null;
  end if;
  if p_approval is null then
    perform hri.fail('approval_required', jsonb_build_object('permissions', to_jsonb(v_missing)) || coalesce(p_context, '{}'::jsonb)
      || jsonb_build_object('for', v_scope,
                            'requested_by', (select nullif(full_name, '') from hri.profiles where user_id = p_m.user_id)));
  end if;
  return hri.consume_approval(p_org, p_approval, v_missing, p_used_for, v_scope);
end $$;

-- A manager's PIN for one step. p_for is the step, as the refusal handed it ("for").
drop function if exists public.request_approval(uuid, uuid, text, jsonb);
create or replace function public.request_approval(p_org uuid, p_approver uuid, p_pin text, p_permissions jsonb, p_for jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, null, true);
  v_a     hri.memberships;
  v_perms text[];
  v_p     text;
  v_id    uuid;
  v_left  integer;
  v_for   jsonb;
begin
  select coalesce(array_agg(x), '{}') into v_perms from jsonb_array_elements_text(coalesce(p_permissions, '[]'::jsonb)) x;
  if cardinality(v_perms) = 0 then perform hri.fail('bad_value', jsonb_build_object('field', 'permissions')); end if;
  if p_for is not null and jsonb_typeof(p_for) <> 'null' then
    if jsonb_typeof(p_for) <> 'object' or jsonb_typeof(p_for->'act') is distinct from 'string'
       or exists (select 1 from unnest(array['target', 'customer']) k where p_for ? k and jsonb_typeof(p_for->k) <> 'string')
       or exists (select 1 from unnest(array['amount', 'credit', 'discount_pct']) k where p_for ? k and jsonb_typeof(p_for->k) <> 'number') then
      perform hri.fail('bad_value', jsonb_build_object('field', 'for'));
    end if;
    v_for := jsonb_strip_nulls(jsonb_build_object('act', p_for->'act', 'target', p_for->'target', 'customer', p_for->'customer',
      'amount', p_for->'amount', 'credit', p_for->'credit', 'discount_pct', p_for->'discount_pct'));
  end if;

  select * into v_a from hri.memberships where org_id = p_org and user_id = p_approver for update;
  if not found or not v_a.is_active then
    return jsonb_build_object('ok', false, 'reason', 'approver_not_allowed');
  end if;
  foreach v_p in array v_perms loop
    if not hri.role_allows(p_org, v_a.role, v_p) then
      return jsonb_build_object('ok', false, 'reason', 'approver_not_allowed');
    end if;
  end loop;
  if v_a.pin_hash is null then
    return jsonb_build_object('ok', false, 'reason', 'no_pin');
  end if;
  if v_a.pin_locked_until is not null and v_a.pin_locked_until > now() then
    return jsonb_build_object('ok', false, 'reason', 'locked', 'until', v_a.pin_locked_until);
  end if;

  if not hri.pin_check(v_a, p_pin) then
    v_left := 4 - v_a.pin_failed;
    update hri.memberships
       set pin_failed = case when v_left <= 0 then 0 else pin_failed + 1 end,
           pin_locked_until = case when v_left <= 0 then now() + interval '15 minutes' else null end
     where id = v_a.id;
    perform hri.audit(p_org, 'approval.wrong_pin', 'membership', v_a.id, jsonb_build_object('requested_by', v_m.user_id));
    if v_left <= 0 then
      return jsonb_build_object('ok', false, 'reason', 'locked', 'until', now() + interval '15 minutes');
    end if;
    return jsonb_build_object('ok', false, 'reason', 'wrong_pin', 'attempts_left', v_left);
  end if;

  update hri.memberships set pin_failed = 0, pin_locked_until = null where id = v_a.id;
  insert into hri.approvals (org_id, approver_id, requested_by, permissions, expires_at, scope)
  values (p_org, v_a.user_id, v_m.user_id, v_perms, now() + interval '5 minutes', v_for)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'approval_id', v_id);
end $$;
-- On a database where 0900 ran already, a new function would otherwise be open to everyone.
revoke execute on function public.request_approval(uuid, uuid, text, jsonb, jsonb) from public, anon;
grant execute on function public.request_approval(uuid, uuid, text, jsonb, jsonb) to authenticated;

-- Cash in or out of the drawer: the approval names the till and the sum.
create or replace function public.cash_in_out(p_org uuid, p_session uuid, p_kind text, p_amount numeric, p_note text, p_approval_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m        hri.memberships := hri.require(p_org, 'cash.session', true);
  v_s        hri.cash_sessions;
  v_code     text;
  v_approver uuid;
begin
  if p_kind not in ('cash_in', 'cash_out') then perform hri.fail('bad_value', jsonb_build_object('field', 'kind')); end if;
  if p_amount is null or p_amount <= 0 then perform hri.fail('bad_amount'); end if;
  if length(trim(coalesce(p_note, ''))) < 3 then perform hri.fail('reason_required'); end if;
  select * into v_s from hri.cash_sessions where id = p_session and org_id = p_org and status = 'open' for update;
  if not found then perform hri.fail('no_open_session'); end if;
  perform hri.check_store(v_m, v_s.store_id);
  select code into v_code from hri.registers where id = v_s.register_id;
  v_approver := hri.authorize(p_org, v_m, array['cash.manage'], p_approval_id, p_kind || ' ' || coalesce(v_code, ''),
                              jsonb_build_object('amount', round(p_amount, 2)));
  perform hri.post_cash(p_org, v_s.id, p_kind, case p_kind when 'cash_in' then round(p_amount, 2) else -round(p_amount, 2) end, null, null, trim(p_note));
  perform hri.audit(p_org, 'cash.' || p_kind, 'cash_session', v_s.id, jsonb_build_object('amount', round(p_amount, 2), 'note', trim(p_note), 'approved_by', v_approver));
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── 3. set_cheque_status: the caller first ─────────────────────────
-- A cheque received from a customer: holding → deposited → cleared, or → bounced.
--   A bounced one puts the money back on the customer's debt: on the ticket it paid, or on the tickets its payment had cleared.
-- A cheque or effet given to a supplier: holding → cleared, or → bounced, or → cancelled (taken back before the bank saw it).
--   Bounced or cancelled, it pays nothing any more: the debt comes back and the invoices it had paid are open again.
-- The caller must be a member allowed to handle one kind of cheque or the other before any cheque is read;
-- the right of the cheque's own kind is checked next.
create or replace function public.set_cheque_status(p_org uuid, p_cheque uuid, p_status text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, null, true);
  v_c    hri.cheques;
  v_s    hri.sales;
  v_pay  hri.supplier_payments;
  r      record;
begin
  -- Neither right: refused before any cheque is read (with the buying part's refusal when that part is off).
  if not (hri.role_allows(p_org, v_m.role, 'cash.manage') or hri.role_allows(p_org, v_m.role, 'purchases.manage')) then
    perform hri.require(p_org, case when hri.has_module(p_org, 'purchases') then 'cash.manage' else 'purchases.manage' end, true);
  end if;
  select * into v_c from hri.cheques where id = p_cheque and org_id = p_org for update;
  if v_c.id is null then perform hri.fail('cheque_not_found'); end if;
  v_m := hri.require(p_org, case when v_c.direction = 'issued' then 'purchases.manage' else 'cash.manage' end, true);
  if (v_c.direction = 'received' and p_status not in ('deposited', 'cleared', 'bounced'))
     or (v_c.direction = 'issued' and p_status not in ('cleared', 'bounced', 'cancelled')) or p_status is null then
    perform hri.fail('bad_value', jsonb_build_object('field', 'status'));
  end if;
  if v_c.status in ('cleared', 'bounced', 'cancelled') or v_c.status = p_status
     or (v_c.status = 'deposited' and p_status = 'deposited') then
    perform hri.fail('cheque_status_final', jsonb_build_object('status', v_c.status));
  end if;

  if p_status = 'bounced' and v_c.direction = 'received' then
    if v_c.source_type = 'sale' then
      select * into v_s from hri.sales where id = v_c.source_id for update;
      if v_s.customer_id is not null and v_s.status = 'completed' then
        update hri.sales set due_remaining = due_remaining + v_c.amount, credit_amount = credit_amount + v_c.amount,
               paid_total = paid_total - v_c.amount where id = v_s.id;
        perform hri.post_customer(p_org, v_s.customer_id, 'cheque_bounced', v_c.amount, 'cheque', v_c.id, v_c.number);
      end if;
    elsif v_c.source_type = 'customer_payment' then
      -- Give back to each ticket what this payment had cleared.
      for r in select * from hri.payment_allocations where payment_id = v_c.source_id loop
        if r.sale_id is null then
          update hri.customers set opening_due = opening_due + r.amount where id = r.customer_id;
        else
          update hri.sales set due_remaining = due_remaining + r.amount where id = r.sale_id;
        end if;
      end loop;
      delete from hri.payment_allocations where payment_id = v_c.source_id;
      update hri.customer_payments set status = 'bounced' where id = v_c.source_id;
      perform hri.post_customer(p_org, v_c.customer_id, 'cheque_bounced', v_c.amount, 'cheque', v_c.id, v_c.number);
    end if;
  end if;

  if p_status in ('bounced', 'cancelled') and v_c.direction = 'issued' and v_c.source_type = 'supplier_payment' then
    select * into v_pay from hri.supplier_payments where id = v_c.source_id and org_id = p_org for update;
    if found and v_pay.status = 'valid' then
      -- Give back to each invoice what this payment had paid.
      for r in select * from hri.supplier_allocations where payment_id = v_pay.id loop
        if r.purchase_id is null then
          update hri.suppliers set opening_due = opening_due + r.amount where id = v_pay.supplier_id;
        else
          update hri.purchases set due_remaining = due_remaining + r.amount, paid = paid - r.amount where id = r.purchase_id;
        end if;
      end loop;
      delete from hri.supplier_allocations where payment_id = v_pay.id;
      update hri.suppliers set advance = advance - v_pay.unallocated where id = v_pay.supplier_id;
      update hri.supplier_payments set status = p_status, unallocated = 0 where id = v_pay.id;
      perform hri.post_supplier(p_org, v_pay.supplier_id, 'cheque_bounced', v_pay.amount, 'cheque', v_c.id, v_c.number);
      -- A credit still waiting with this supplier now has something to pay.
      perform hri.use_supplier_advance(p_org, v_pay.supplier_id);
    end if;
  end if;

  update hri.cheques set status = p_status, updated_at = now() where id = v_c.id;
  perform hri.audit(p_org, 'cheque.' || p_status, 'cheque', v_c.id, jsonb_build_object('number', v_c.number, 'amount', v_c.amount));
  return jsonb_build_object('ok', true, 'status', p_status);
end $$;
