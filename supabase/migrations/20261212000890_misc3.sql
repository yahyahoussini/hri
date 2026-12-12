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
