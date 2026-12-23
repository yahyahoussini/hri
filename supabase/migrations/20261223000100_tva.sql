-- Shops outside VAT ("magasin non assujetti à la TVA").
--
-- One switch per shop, hri.organizations.vat_subject (on by default: nothing changes for a shop that never
-- touches it). When it is off:
--   · every new ticket and quote line is recorded at 0 %, whatever rate the product carries, so the ticket's VAT
--     total is 0 by itself in every function that sells (the counter, a quote sold, an annex's sale recorded);
--   · the products keep their own rates: switched on again, the shop finds them as they were;
--   · the ticket and the invoice show no VAT; the invoice carries the shop's own sentence (vat_mention).
-- The switch as it stood is kept on each ticket (hri.sales.vat_subject) and on each invoice (its seller block), so a
-- paper printed again later says what it said the first day. Purchases are untouched: the supplier's paper has its
-- VAT, and the cost HRI works with already includes it.
--
-- Which shops are outside VAT, and the exact sentence the law asks on their invoices, is for the shop's accountant.

alter table hri.organizations add column if not exists vat_subject boolean not null default true;
alter table hri.organizations add column if not exists vat_mention text;
alter table hri.sales         add column if not exists vat_subject boolean not null default true;
alter table hri.quotes        add column if not exists vat_subject boolean not null default true;

-- ───────────────────────── What is recorded ─────────────────────────
create or replace function hri.vat_stamp_doc() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.vat_subject := coalesce((select o.vat_subject from hri.organizations o where o.id = new.org_id), true);
  return new;
end $$;

create or replace function hri.vat_stamp_sale_line() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not coalesce((select s.vat_subject from hri.sales s where s.id = new.sale_id), true) then new.vat_rate := 0; end if;
  return new;
end $$;

create or replace function hri.vat_stamp_quote_line() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not coalesce((select q.vat_subject from hri.quotes q where q.id = new.quote_id), true) then new.vat_rate := 0; end if;
  return new;
end $$;

-- The invoice keeps, with the seller's name and numbers, whether its ticket was sold with VAT and the sentence of that day.
create or replace function hri.vat_stamp_invoice() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_subject boolean := coalesce((select s.vat_subject from hri.sales s where s.id = new.sale_id), true);
begin
  new.seller := coalesce(new.seller, '{}'::jsonb) || jsonb_build_object(
    'vat_subject', v_subject,
    'vat_mention', case when not v_subject then (select o.vat_mention from hri.organizations o where o.id = new.org_id) end);
  return new;
end $$;

drop trigger if exists vat_stamp on hri.sales;
create trigger vat_stamp before insert on hri.sales for each row execute function hri.vat_stamp_doc();
-- A quote saved again takes the switch of that day (save_quote writes customer_name each time, and its lines again).
drop trigger if exists vat_stamp on hri.quotes;
create trigger vat_stamp before insert or update of customer_name on hri.quotes for each row execute function hri.vat_stamp_doc();
drop trigger if exists vat_stamp on hri.sale_lines;
create trigger vat_stamp before insert on hri.sale_lines for each row execute function hri.vat_stamp_sale_line();
drop trigger if exists vat_stamp on hri.quote_lines;
create trigger vat_stamp before insert on hri.quote_lines for each row execute function hri.vat_stamp_quote_line();
drop trigger if exists vat_stamp on hri.invoices;
create trigger vat_stamp before insert on hri.invoices for each row execute function hri.vat_stamp_invoice();

revoke all on function hri.vat_stamp_doc() from public, anon, authenticated;
revoke all on function hri.vat_stamp_sale_line() from public, anon, authenticated;
revoke all on function hri.vat_stamp_quote_line() from public, anon, authenticated;
revoke all on function hri.vat_stamp_invoice() from public, anon, authenticated;

-- ───────────────────────── What the screens read ─────────────────────────
alter function hri.sale_json(uuid) rename to sale_json_before_tva;
create or replace function hri.sale_json(p_sale uuid) returns jsonb
language sql stable as $$
  select b || jsonb_build_object('vat_subject', coalesce((select s.vat_subject from hri.sales s where s.id = p_sale), true))
    from (select hri.sale_json_before_tva(p_sale) as b) j
$$;
revoke all on function hri.sale_json(uuid) from public, anon, authenticated;
revoke all on function hri.sale_json_before_tva(uuid) from public, anon, authenticated;

alter function hri.quote_json(uuid) rename to quote_json_before_tva;
create or replace function hri.quote_json(p_quote uuid) returns jsonb
language sql stable as $$
  select b || jsonb_build_object(
      'vat_subject', q.vat_subject,
      'seller', (b->'seller') || jsonb_build_object('vat_mention', case when not q.vat_subject then o.vat_mention end))
    from (select hri.quote_json_before_tva(p_quote) as b) j
    join hri.quotes q on q.id = p_quote
    join hri.organizations o on o.id = q.org_id
$$;
revoke all on function hri.quote_json(uuid) from public, anon, authenticated;
revoke all on function hri.quote_json_before_tva(uuid) from public, anon, authenticated;

-- my_context: the settings of each shop gain the switch and its sentence.
alter function public.my_context() set schema hri;
alter function hri.my_context() rename to my_context_before_tva;
revoke all on function hri.my_context_before_tva() from public, anon, authenticated;
create or replace function public.my_context() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := hri.uid();
  v     jsonb := hri.my_context_before_tva();
begin
  return v || jsonb_build_object('memberships', coalesce((
    select jsonb_agg(m.x || jsonb_build_object('settings', (m.x->'settings') || jsonb_build_object(
             'vat_subject', o.vat_subject, 'vat_mention', o.vat_mention)) order by m.i)
      from jsonb_array_elements(v->'memberships') with ordinality m(x, i)
      join hri.organizations o on o.id = (m.x->>'org_id')::uuid
     where v_uid is not null), '[]'::jsonb));
end $$;
revoke execute on function public.my_context() from public, anon;
grant execute on function public.my_context() to authenticated;

-- ───────────────────────── The owner's switch ─────────────────────────
-- p_settings gains vat_subject (true or false) and vat_mention (the sentence at the foot of invoices, 160 letters at
-- most). A quote still open is not changed; it follows the switch the next time it is saved.
alter function public.update_org_settings(uuid, jsonb) set schema hri;
alter function hri.update_org_settings(uuid, jsonb) rename to update_org_settings_before_tva;
revoke all on function hri.update_org_settings_before_tva(uuid, jsonb) from public, anon, authenticated;
create or replace function public.update_org_settings(p_org uuid, p_settings jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'org.manage', true);
begin
  if p_settings ? 'vat_subject' and jsonb_typeof(p_settings->'vat_subject') is distinct from 'boolean' then
    perform hri.fail('bad_value', jsonb_build_object('field', 'vat_subject'));
  end if;
  if length(coalesce(p_settings->>'vat_mention', '')) > 160 then
    perform hri.fail('bad_value', jsonb_build_object('field', 'vat_mention'));
  end if;
  perform hri.update_org_settings_before_tva(p_org, p_settings);
  update hri.organizations o set
    vat_subject = coalesce((p_settings->>'vat_subject')::boolean, o.vat_subject),
    vat_mention = case when p_settings ? 'vat_mention' then nullif(trim(p_settings->>'vat_mention'), '') else o.vat_mention end
  where o.id = p_org;
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.update_org_settings(uuid, jsonb) from public, anon;
grant execute on function public.update_org_settings(uuid, jsonb) to authenticated;
