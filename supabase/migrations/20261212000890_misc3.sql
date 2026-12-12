-- Round 3 fixes (misc3).
--
-- 1. Every payment a customer brings in on a debt now writes a line in the journal of sensitive actions:
--    a payment written by hand that never came in is a way to hide money, so the owner must see each one.
--    An AFTER INSERT trigger on hri.customer_payments goes through hri.audit, so the line is sealed in the
--    journal's chain like any other (see 000860_seal.sql) and public.record_customer_payment is not rewritten.

create or replace function hri.audit_customer_payment() returns trigger
language plpgsql as $$
declare
  v_kind text := new.method;
begin
  if new.cheque_id is not null then
    select c.kind into v_kind from hri.cheques c where c.id = new.cheque_id;
    v_kind := coalesce(v_kind, new.method);
  end if;
  perform hri.audit(new.org_id, 'customer.payment', 'customer_payment', new.id, jsonb_build_object(
    'customer', (select name from hri.customers where id = new.customer_id),
    'customer_id', new.customer_id,
    'amount', new.amount,
    'method', v_kind,
    'receipt_no', new.receipt_no));
  return null;
end $$;

do $$
begin
  execute 'drop trigger if exists audit_customer_payment on hri.customer_payments';
  execute 'create trigger audit_customer_payment after insert on hri.customer_payments for each row execute function hri.audit_customer_payment()';
end $$;

revoke all on function hri.audit_customer_payment() from public, anon, authenticated;

-- 3. The journal is read newest first by the time of each line (then by its place in the chain), so a line whose
--    time was set to the event it tells (the demonstration shop) sits at its date. The chain itself is still
--    checked in the order the lines were written (hri.audit_check).
create or replace function public.list_audit(p_org uuid, p_limit integer default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'audit.view');
begin
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id desc) from (
      select a.id, a.action, a.entity, a.entity_id, a.data, a.created_at,
             (select full_name from hri.profiles where user_id = a.user_id) as user_name
        from hri.audit_log a where a.org_id = p_org order by a.created_at desc, a.id desc limit least(greatest(p_limit, 1), 500)) x
  ), '[]'::jsonb);
end $$;

revoke execute on function public.list_audit(uuid, integer) from public, anon;
grant execute on function public.list_audit(uuid, integer) to authenticated;
