-- Orders to suppliers (idea4): "Bon de commande", Achats › Commandes.
--
-- What to order from one supplier, worked out by the program, changed by the person, saved, sent, received:
--   · which products belong to a supplier: the product's usual supplier ("fournisseur habituel", a new field the
--     owner or the gérant sets on the product form), or else the supplier it was last bought from;
--   · what to order: the products under their alert level (stock ≤ minimum), and the products that will run out
--     within N days ("jours à couvrir", 7 by default) at the pace of the last 4 weeks' sales. The quantity covers
--     N days of sales plus the alert level, less the stock and less what was already ordered and has not come yet;
--     it is rounded up to whole packs when the product has a pack (the pack it was last bought in from this
--     supplier, else its biggest one). The pace counts whole days only, from 28 days before today to yesterday on
--     the shop's clock (fewer when the shop has sold for less than 4 weeks), so it does not move with the hour;
--   · an order: BC-2026-0001, numbered per shop and per year, with lines (packs and units), the last purchase price
--     of each line, a note and a wished delivery date. States: draft (brouillon), sent (envoyé), partial (reçu en
--     partie), received (reçu), cancelled (annulé). A partial order can be closed: it shows as received, with what
--     never came;
--   · receiving an order goes through receive_purchase itself (stock, cost, supplier account, payment: nothing is
--     done twice here) and ties the delivery to the order, in one step. Sending the same delivery twice (a retry)
--     saves it once. The order then shows what came and what is still missing.
-- Rights: purchases.manage, as for deliveries (owner and gérant by default; a caissier only if the owner gives it).
-- The usual supplier of a product: the owner or the gérant (with catalog.manage).

-- ───────────────────────── Tables ─────────────────────────
alter table hri.products add column if not exists supplier_id uuid references hri.suppliers (id) on delete set null;  -- usual supplier
alter table hri.products add column if not exists supplier_ref text;                                                   -- the supplier's own reference

create table if not exists hri.supplier_order_counters (
  org_id   uuid not null references hri.organizations (id) on delete cascade,
  year     integer not null,
  last_no  integer not null default 0,
  primary key (org_id, year)
);

create table if not exists hri.supplier_orders (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references hri.organizations (id) on delete cascade,
  client_uuid   uuid not null,                        -- made on the device: a retry never makes a second order
  year          integer not null,
  seq           integer not null,
  number        text not null,
  supplier_id   uuid not null references hri.suppliers (id),
  status        text not null default 'draft' check (status in ('draft', 'sent', 'partial', 'received', 'cancelled')),
  note          text,
  wanted_date   date,                                 -- the delivery the shop wishes
  days_cover    integer,                              -- the days the suggestion covered
  show_prices   boolean not null default false,       -- prices on the supplier's paper
  total         numeric(14,2) not null default 0,     -- at the last purchase prices: an estimate
  sent_at       timestamptz,
  sent_via      text check (sent_via in ('print', 'whatsapp')),
  closed_at     timestamptz,
  closed_short  boolean not null default false,       -- closed with goods that never came
  created_by    uuid not null,
  created_at    timestamptz not null default now(),
  updated_by    uuid,
  updated_at    timestamptz not null default now(),
  unique (org_id, year, seq),
  unique (org_id, number),
  unique (org_id, client_uuid)
);
create index if not exists supplier_orders_org_created on hri.supplier_orders (org_id, created_at desc);
create index if not exists supplier_orders_supplier on hri.supplier_orders (supplier_id, status);

create table if not exists hri.supplier_order_lines (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references hri.organizations (id) on delete cascade,
  order_id      uuid not null references hri.supplier_orders (id) on delete cascade,
  line_no       integer not null,
  product_id    uuid not null references hri.products (id),
  packaging_id  uuid references hri.product_packagings (id) on delete set null,
  pack_units    numeric(14,3),                        -- units in one pack the day it was ordered
  packs         numeric(14,3),                        -- how many packs, when ordered by the pack
  qty           numeric(14,3) not null check (qty > 0),   -- base units
  unit_cost     numeric(14,4) not null default 0 check (unit_cost >= 0),   -- last purchase price of one base unit
  amount        numeric(14,2) not null default 0,
  unique (order_id, line_no)
);
create index if not exists supplier_order_lines_order on hri.supplier_order_lines (order_id);
create index if not exists supplier_order_lines_product on hri.supplier_order_lines (org_id, product_id);

-- The deliveries that came for an order.
alter table hri.purchases add column if not exists order_id uuid references hri.supplier_orders (id) on delete set null;
create index if not exists purchases_order on hri.purchases (order_id) where order_id is not null;

alter table hri.supplier_order_counters enable row level security;
alter table hri.supplier_orders enable row level security;
alter table hri.supplier_order_lines enable row level security;
revoke all on hri.supplier_order_counters, hri.supplier_orders, hri.supplier_order_lines from public, anon, authenticated;

-- ───────────────────────── What each product needs ─────────────────────────
-- One row per product followed in stock: its supplier, stock, pace, what is on order and what to order.
create or replace function hri.reorder_rows(p_org uuid, p_days integer)
returns table (product_id uuid, supplier_id uuid, source text, stock numeric, min_stock numeric, sold numeric, win integer,
               per_day numeric, on_order numeric, need numeric, is_alert boolean, runs_out boolean, suggested boolean)
language sql stable as $$
  with o as (
    select (now() at time zone x.timezone)::date as today, x.timezone as tz from hri.organizations x where x.id = p_org
  ), w as (
    select o.today, o.tz,
           coalesce(greatest(least(28, o.today - (select min((s.created_at at time zone o.tz)::date) from hri.sales s
                                                   where s.org_id = p_org and s.status = 'completed')), 1), 28) as win
      from o
  ), sold as (
    select l.product_id, sum(l.unit_qty * (l.qty - l.returned_qty) / l.qty) as units
      from w cross join hri.sales s join hri.sale_lines l on l.sale_id = s.id
     where s.org_id = p_org and s.status = 'completed' and l.product_id is not null
       and s.created_at >= ((w.today - w.win)::timestamp at time zone w.tz)
       and s.created_at < (w.today::timestamp at time zone w.tz)
     group by l.product_id
  ), last_sup as (
    select distinct on (pl.product_id) pl.product_id, pu.supplier_id
      from hri.purchase_lines pl join hri.purchases pu on pu.id = pl.purchase_id
     where pl.org_id = p_org and pu.supplier_id is not null
     order by pl.product_id, pu.created_at desc, pl.id desc
  ), ordered as (
    select so.id as order_id, ol.product_id, sum(ol.qty) as qty
      from hri.supplier_orders so join hri.supplier_order_lines ol on ol.order_id = so.id
     where so.org_id = p_org and so.status in ('sent', 'partial')
     group by so.id, ol.product_id
  ), came as (
    select pu.order_id, pl.product_id, sum(pl.qty) as qty
      from hri.purchases pu join hri.purchase_lines pl on pl.purchase_id = pu.id
     where pu.org_id = p_org and pu.order_id in (select x.order_id from ordered x)
     group by pu.order_id, pl.product_id
  ), pending as (
    select od.product_id, sum(greatest(od.qty - coalesce(c.qty, 0), 0)) as qty
      from ordered od left join came c on c.order_id = od.order_id and c.product_id = od.product_id
     group by od.product_id
  )
  select p.id,
         coalesce(p.supplier_id, ls.supplier_id),
         case when p.supplier_id is not null then 'usual' when ls.supplier_id is not null then 'last' end,
         st.qty, p.min_stock, coalesce(sd.units, 0), w.win, f.per_day, coalesce(pd.qty, 0),
         n.need, st.qty <= p.min_stock, f.runs_out,
         n.need > 0 and (st.qty <= p.min_stock or f.runs_out)
    from w
    cross join hri.products p
    left join last_sup ls on ls.product_id = p.id
    left join sold sd on sd.product_id = p.id
    left join pending pd on pd.product_id = p.id
    cross join lateral (select coalesce(sum(sl.qty), 0) as qty from hri.stock_levels sl where sl.product_id = p.id) st
    cross join lateral (select coalesce(sd.units, 0) / w.win as per_day) d
    cross join lateral (select d.per_day,
                               d.per_day > 0 and st.qty + coalesce(pd.qty, 0) < d.per_day * greatest(p_days, 1) as runs_out) f
    cross join lateral (select greatest(
                                 d.per_day * greatest(p_days, 1) + p.min_stock - st.qty - coalesce(pd.qty, 0),
                                 case when st.qty <= p.min_stock then p.min_stock - st.qty - coalesce(pd.qty, 0) + 1 else 0 end,
                                 0) as need) n
   where p.org_id = p_org and p.is_active and p.track_stock
$$;
revoke all on function hri.reorder_rows(uuid, integer) from public, anon, authenticated;

-- The pack an order uses for a product: the one it last came in from this supplier, else its biggest one.
create or replace function hri.reorder_pack(p_product uuid, p_supplier uuid) returns hri.product_packagings
language sql stable as $$
  select k.* from hri.product_packagings k
   where k.product_id = p_product and k.is_active
   order by (k.id = (select pl.packaging_id from hri.purchase_lines pl join hri.purchases pu on pu.id = pl.purchase_id
                      where pl.product_id = p_product and pu.supplier_id = p_supplier and pl.packaging_id is not null
                      order by pu.created_at desc, pl.id desc limit 1)) desc nulls last,
            k.units desc, k.id
   limit 1
$$;
revoke all on function hri.reorder_pack(uuid, uuid) from public, anon, authenticated;

-- What one base unit last cost: from this supplier, else from any, else the product's average cost.
create or replace function hri.reorder_cost(p_product uuid, p_supplier uuid) returns numeric
language sql stable as $$
  select coalesce(
    (select pl.unit_cost from hri.purchase_lines pl join hri.purchases pu on pu.id = pl.purchase_id
      where pl.product_id = p_product and pu.supplier_id = p_supplier order by pu.created_at desc, pl.id desc limit 1),
    (select pl.unit_cost from hri.purchase_lines pl join hri.purchases pu on pu.id = pl.purchase_id
      where pl.product_id = p_product order by pu.created_at desc, pl.id desc limit 1),
    (select p.cost_price from hri.products p where p.id = p_product), 0)
$$;
revoke all on function hri.reorder_cost(uuid, uuid) from public, anon, authenticated;

-- The code the supplier knows a product by: its own reference, else the barcode of the pack ordered, else the product's.
create or replace function hri.reorder_code(p_product uuid, p_pack uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'supplier_ref', (select nullif(trim(p.supplier_ref), '') from hri.products p where p.id = p_product),
    'barcode', coalesce(
      (select b.barcode from hri.product_barcodes b where p_pack is not null and b.packaging_id = p_pack order by b.barcode limit 1),
      (select b.barcode from hri.product_barcodes b where b.product_id = p_product and b.packaging_id is null order by b.barcode limit 1)))
$$;
revoke all on function hri.reorder_code(uuid, uuid) from public, anon, authenticated;

-- ───────────────────────── The suggestion ─────────────────────────
-- For one supplier: every product that belongs to it, the suggested ones first (suggested = true), each with its
-- stock, pace, what is on order, the quantity proposed (in packs and units), the last price and the line's amount.
create or replace function public.reorder_suggest(p_org uuid, p_supplier uuid, p_days integer default 7) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'purchases.manage');
  v_days integer := coalesce(p_days, 7);
  v_sup  hri.suppliers;
begin
  if v_days < 1 or v_days > 120 then perform hri.fail('bad_value', jsonb_build_object('field', 'days')); end if;
  select * into v_sup from hri.suppliers where id = p_supplier and org_id = p_org;
  if not found then perform hri.fail('supplier_not_found'); end if;
  return jsonb_build_object(
    'supplier', jsonb_build_object('id', v_sup.id, 'name', v_sup.name, 'phone', v_sup.phone, 'city', v_sup.city),
    'days', v_days,
    'lines', coalesce((
      select jsonb_agg(x.j order by x.suggested desc, x.is_alert desc, x.days_left nulls last, x.name)
        from (
          select r.suggested, r.is_alert, p.name,
                 case when r.per_day > 0 then floor(greatest(r.stock, 0) / r.per_day) end as days_left,
                 jsonb_build_object(
                   'product_id', p.id, 'name', p.name, 'name_ar', p.name_ar, 'unit', p.unit, 'source', r.source,
                   'stock', r.stock, 'min_stock', r.min_stock, 'sold', round(r.sold, 3), 'days_window', r.win,
                   'per_week', round(r.per_day * 7, 1),
                   'days_left', case when r.per_day > 0 then floor(greatest(r.stock, 0) / r.per_day) end,
                   'on_order', r.on_order, 'alert', r.is_alert, 'runs_out', r.runs_out, 'suggested', r.suggested,
                   'need', round(r.need, 3),
                   'pack', case when k.id is not null then jsonb_build_object('id', k.id, 'label', k.label, 'label_ar', k.label_ar, 'units', k.units) end,
                   'packs', case when r.suggested and k.id is not null then ceil(r.need / k.units) end,
                   'qty', case when not r.suggested then 0
                               when k.id is not null then ceil(r.need / k.units) * k.units
                               else ceil(r.need) end,
                   'unit_cost', c.cost,
                   'amount', case when not r.suggested then 0
                                  else round((case when k.id is not null then ceil(r.need / k.units) * k.units else ceil(r.need) end) * c.cost, 2) end
                 ) || hri.reorder_code(p.id, k.id) as j
            from hri.reorder_rows(p_org, v_days) r
            join hri.products p on p.id = r.product_id
            left join lateral (select * from hri.reorder_pack(p.id, p_supplier)) k on true
            cross join lateral (select round(hri.reorder_cost(p.id, p_supplier), 4) as cost) c
           where r.supplier_id = p_supplier) x), '[]'::jsonb));
end $$;

-- Per supplier: how many products to order and how many of them are under their alert level, and the open orders.
-- alert_suppliers counts the suppliers with at least one product under alert (the dashboard's "À commander").
create or replace function public.reorder_overview(p_org uuid, p_days integer default 7) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m    hri.memberships := hri.require(p_org, 'purchases.manage');
  v_days integer := least(greatest(coalesce(p_days, 7), 1), 120);
begin
  return (
    with r as (select * from hri.reorder_rows(p_org, v_days)),
    per as (
      select s.id, s.name, s.phone, s.is_active,
             (select count(*) from r where r.supplier_id = s.id and r.suggested) as suggested,
             (select count(*) from r where r.supplier_id = s.id and r.suggested and r.is_alert) as alert,
             (select count(*) from hri.supplier_orders so where so.supplier_id = s.id and so.status in ('draft', 'sent', 'partial')) as open_orders
        from hri.suppliers s where s.org_id = p_org)
    select jsonb_build_object(
      'days', v_days,
      'suppliers', coalesce((select jsonb_agg(jsonb_build_object('id', per.id, 'name', per.name, 'phone', per.phone, 'is_active', per.is_active,
                                                                'suggested', per.suggested, 'alert', per.alert, 'open_orders', per.open_orders)
                                              order by per.alert desc, per.suggested desc, per.name)
                               from per where per.is_active or per.open_orders > 0), '[]'::jsonb),
      'alert_suppliers', (select count(*) from per where per.is_active and per.alert > 0),
      'no_supplier', (select count(*) from r where r.supplier_id is null and r.suggested)));
end $$;

-- ───────────────────────── One order ─────────────────────────
-- The order as the screens and the paper read it: the shop, the supplier, each line with what came and what is
-- still missing, the products that came without being ordered, and the deliveries made from it.
create or replace function hri.supplier_order_json(p_order uuid) returns jsonb
language sql stable as $$
  with o as (select * from hri.supplier_orders where id = p_order),
  came as (
    select pl.product_id, sum(pl.qty) as qty
      from hri.purchases pu join hri.purchase_lines pl on pl.purchase_id = pu.id
     where pu.order_id = p_order group by pl.product_id
  ),
  lines as (
    select l.*, p.name, p.name_ar, p.unit, k.label as pack_label, k.label_ar as pack_label_ar,
           greatest(least(l.qty, coalesce(c.qty, 0) - coalesce(sum(l.qty) over (partition by l.product_id order by l.line_no
                                                                   rows between unbounded preceding and 1 preceding), 0)), 0) as got
      from hri.supplier_order_lines l join hri.products p on p.id = l.product_id
      left join hri.product_packagings k on k.id = l.packaging_id
      left join came c on c.product_id = l.product_id
     where l.order_id = p_order
  )
  select jsonb_build_object(
    'id', o.id, 'number', o.number, 'status', o.status, 'client_uuid', o.client_uuid,
    'supplier', (select jsonb_build_object('id', s.id, 'name', s.name, 'phone', s.phone, 'city', s.city, 'ice', s.ice)
                   from hri.suppliers s where s.id = o.supplier_id),
    'shop', (select jsonb_build_object('name', g.name, 'phone', g.phone, 'ice', g.ice, 'address', g.address, 'city', g.city)
               from hri.organizations g where g.id = o.org_id),
    'note', o.note, 'wanted_date', o.wanted_date, 'days_cover', o.days_cover, 'show_prices', o.show_prices, 'total', o.total,
    'created_at', o.created_at, 'created_by_name', (select full_name from hri.profiles where user_id = o.created_by),
    'sent_at', o.sent_at, 'sent_via', o.sent_via, 'closed_at', o.closed_at, 'closed_short', o.closed_short,
    'lines', coalesce((select jsonb_agg(jsonb_build_object(
                         'id', l.id, 'line_no', l.line_no, 'product_id', l.product_id, 'name', l.name, 'name_ar', l.name_ar, 'unit', l.unit,
                         'packaging_id', l.packaging_id, 'pack_label', l.pack_label, 'pack_label_ar', l.pack_label_ar,
                         'pack_units', l.pack_units, 'packs', l.packs, 'qty', l.qty, 'unit_cost', l.unit_cost, 'amount', l.amount,
                         'received', l.got, 'missing', l.qty - l.got) || hri.reorder_code(l.product_id, l.packaging_id) order by l.line_no)
                         from lines l), '[]'::jsonb),
    'extras', coalesce((select jsonb_agg(jsonb_build_object('product_id', c.product_id, 'name', p.name, 'name_ar', p.name_ar, 'unit', p.unit,
                                                            'qty', c.qty - coalesce((select sum(l.qty) from hri.supplier_order_lines l where l.order_id = p_order and l.product_id = c.product_id), 0))
                                         order by p.name)
                          from came c join hri.products p on p.id = c.product_id
                         where c.qty > coalesce((select sum(l.qty) from hri.supplier_order_lines l where l.order_id = p_order and l.product_id = c.product_id), 0)
                           and not exists (select 1 from hri.supplier_order_lines l where l.order_id = p_order and l.product_id = c.product_id)), '[]'::jsonb),
    'missing_lines', (select count(*) from lines l where l.got < l.qty),
    'deliveries', coalesce((select jsonb_agg(jsonb_build_object('id', pu.id, 'doc_no', pu.doc_no, 'doc_date', pu.doc_date, 'total', pu.total,
                                                                 'created_at', pu.created_at) order by pu.created_at)
                              from hri.purchases pu where pu.order_id = p_order), '[]'::jsonb),
    'received_total', (select coalesce(sum(pu.total), 0) from hri.purchases pu where pu.order_id = p_order))
  from o
$$;
revoke all on function hri.supplier_order_json(uuid) from public, anon, authenticated;

-- p_order = { id? (to change a draft or a sent order), client_uuid (a new order), supplier_id, note?, wanted_date?,
--             days_cover?, show_prices?, lines: [{ product_id, packaging_id? + packs | qty, unit_cost? }] }
-- A new order takes the next number of the year. The lines are replaced as a whole; the same product in the same
-- pack twice makes one line. A line's price is the one given, else the last purchase price.
create or replace function public.save_supplier_order(p_org uuid, p_order jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m       hri.memberships := hri.require(p_org, 'purchases.manage', true);
  v_id      uuid := nullif(p_order->>'id', '')::uuid;
  v_client  uuid := nullif(p_order->>'client_uuid', '')::uuid;
  v_sup     uuid := nullif(p_order->>'supplier_id', '')::uuid;
  v_org     hri.organizations;
  v_today   date;
  v_o       hri.supplier_orders;
  v_new     boolean := v_id is null;
  v_note    text := nullif(left(trim(coalesce(p_order->>'note', '')), 500), '');
  v_wanted  date := nullif(trim(coalesce(p_order->>'wanted_date', '')), '')::date;
  v_days    integer := nullif(trim(coalesce(p_order->>'days_cover', '')), '')::integer;
  v_line    jsonb;
  v_n       integer := 0;
  v_p       hri.products;
  v_k       hri.product_packagings;
  v_packs   numeric;
  v_qty     numeric;
  v_cost    numeric;
  v_year    integer;
  v_seq     integer;
  v_no      text;
  v_total   numeric := 0;
  v_ln      hri.supplier_order_lines;
begin
  select * into v_org from hri.organizations where id = p_org;
  v_today := (now() at time zone v_org.timezone)::date;
  if v_new then
    if v_client is null then perform hri.fail('client_uuid_required'); end if;
    select * into v_o from hri.supplier_orders where org_id = p_org and client_uuid = v_client;
    if found then return hri.supplier_order_json(v_o.id) || jsonb_build_object('duplicate', true); end if;
  else
    select * into v_o from hri.supplier_orders where id = v_id and org_id = p_org for update;
    if not found then perform hri.fail('order_not_found'); end if;
    if v_o.status not in ('draft', 'sent') then
      perform hri.fail('order_locked', jsonb_build_object('number', v_o.number));
    end if;
    v_sup := coalesce(v_sup, v_o.supplier_id);
    if v_o.status <> 'draft' and v_sup <> v_o.supplier_id then
      perform hri.fail('order_locked', jsonb_build_object('number', v_o.number));
    end if;
  end if;
  if v_sup is null or not exists (select 1 from hri.suppliers where id = v_sup and org_id = p_org
                                    and (is_active or (not v_new and id = v_o.supplier_id))) then
    perform hri.fail('supplier_not_found');
  end if;
  if v_wanted is not null and v_wanted < v_today and (v_new or v_wanted is distinct from v_o.wanted_date) then
    perform hri.fail('order_date_past');
  end if;
  if v_wanted is not null and v_wanted > v_today + 366 then perform hri.fail('bad_value', jsonb_build_object('field', 'wanted_date')); end if;
  if v_days is not null and (v_days < 1 or v_days > 120) then perform hri.fail('bad_value', jsonb_build_object('field', 'days')); end if;
  if jsonb_typeof(p_order->'lines') is distinct from 'array' or jsonb_array_length(p_order->'lines') = 0 then
    perform hri.fail('empty_order');
  end if;
  if jsonb_array_length(p_order->'lines') > 300 then perform hri.fail('bad_value', jsonb_build_object('field', 'lines')); end if;

  if v_new then
    v_year := extract(year from v_today)::integer;
    insert into hri.supplier_order_counters as k (org_id, year, last_no) values (p_org, v_year, 1)
    on conflict (org_id, year) do update set last_no = k.last_no + 1
    returning k.last_no into v_seq;
    v_no := 'BC-' || v_year || '-' || lpad(v_seq::text, 4, '0');
    insert into hri.supplier_orders (org_id, client_uuid, year, seq, number, supplier_id, note, wanted_date, days_cover, show_prices,
                                     created_by, updated_by)
    values (p_org, v_client, v_year, v_seq, v_no, v_sup, v_note, v_wanted, v_days, coalesce((p_order->>'show_prices')::boolean, false),
            v_m.user_id, v_m.user_id)
    returning * into v_o;
  else
    update hri.supplier_orders set supplier_id = v_sup, note = v_note, wanted_date = v_wanted, days_cover = coalesce(v_days, days_cover),
                                   show_prices = coalesce((p_order->>'show_prices')::boolean, show_prices),
                                   updated_by = v_m.user_id, updated_at = now()
     where id = v_o.id;
    delete from hri.supplier_order_lines where order_id = v_o.id;
  end if;

  for v_line in select * from jsonb_array_elements(p_order->'lines') loop
    v_n := v_n + 1;
    select * into v_p from hri.products where id = nullif(v_line->>'product_id', '')::uuid and org_id = p_org;
    if not found then perform hri.fail('product_not_found', jsonb_build_object('line', v_n)); end if;
    v_k := null;
    if nullif(v_line->>'packaging_id', '') is not null then
      select * into v_k from hri.product_packagings where id = (v_line->>'packaging_id')::uuid and product_id = v_p.id and org_id = p_org;
      if not found then perform hri.fail('packaging_not_found', jsonb_build_object('line', v_n)); end if;
      v_packs := round(nullif(trim(coalesce(v_line->>'packs', '')), '')::numeric, 3);
      if v_packs is null or v_packs <= 0 then perform hri.fail('bad_quantity', jsonb_build_object('line', v_n, 'label', v_p.name)); end if;
      v_qty := round(v_packs * v_k.units, 3);
    else
      v_packs := null;
      v_qty := round(nullif(trim(coalesce(v_line->>'qty', '')), '')::numeric, 3);
    end if;
    if v_qty is null or v_qty <= 0 then perform hri.fail('bad_quantity', jsonb_build_object('line', v_n, 'label', v_p.name)); end if;
    v_cost := round(coalesce(nullif(trim(coalesce(v_line->>'unit_cost', '')), '')::numeric, hri.reorder_cost(v_p.id, v_sup)), 4);
    if v_cost < 0 then perform hri.fail('bad_price', jsonb_build_object('line', v_n)); end if;
    -- The same product in the same pack twice: one line.
    select * into v_ln from hri.supplier_order_lines
     where order_id = v_o.id and product_id = v_p.id and packaging_id is not distinct from v_k.id;
    if found then
      update hri.supplier_order_lines set qty = qty + v_qty, packs = case when packs is not null then packs + v_packs end,
                                          amount = round((qty + v_qty) * unit_cost, 2)
       where id = v_ln.id;
    else
      insert into hri.supplier_order_lines (org_id, order_id, line_no, product_id, packaging_id, pack_units, packs, qty, unit_cost, amount)
      values (p_org, v_o.id, (select coalesce(max(line_no), 0) + 1 from hri.supplier_order_lines where order_id = v_o.id),
              v_p.id, v_k.id, v_k.units, v_packs, v_qty, v_cost, round(v_qty * v_cost, 2));
    end if;
  end loop;
  select coalesce(sum(amount), 0) into v_total from hri.supplier_order_lines where order_id = v_o.id;
  update hri.supplier_orders set total = v_total where id = v_o.id;
  perform hri.audit(p_org, 'order.saved', 'supplier_order', v_o.id,
    jsonb_build_object('number', v_o.number, 'supplier', (select name from hri.suppliers where id = v_sup), 'total', v_total, 'new', v_new));
  return hri.supplier_order_json(v_o.id);
end $$;

create or replace function public.list_supplier_orders(p_org uuid, p_filter jsonb default '{}') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'purchases.manage');
  v_sup    uuid := nullif(p_filter->>'supplier_id', '')::uuid;
  v_status text := nullif(p_filter->>'status', '');
  v_limit  integer := least(greatest(coalesce((p_filter->>'limit')::integer, 100), 1), 500);
begin
  return coalesce((
    select jsonb_agg(x.j order by x.created_at desc, x.seq desc) from (
      select o.created_at, o.seq, jsonb_build_object(
               'id', o.id, 'number', o.number, 'status', o.status, 'supplier_id', o.supplier_id,
               'supplier_name', (select s.name from hri.suppliers s where s.id = o.supplier_id),
               'total', o.total, 'lines', (select count(*) from hri.supplier_order_lines l where l.order_id = o.id),
               'created_at', o.created_at, 'sent_at', o.sent_at, 'wanted_date', o.wanted_date, 'closed_short', o.closed_short,
               'deliveries', (select count(*) from hri.purchases pu where pu.order_id = o.id)) as j
        from hri.supplier_orders o
       where o.org_id = p_org
         and (v_sup is null or o.supplier_id = v_sup)
         and (v_status is null or (v_status = 'open' and o.status in ('draft', 'sent', 'partial')) or o.status = v_status)
       order by o.created_at desc, o.seq desc
       limit v_limit) x), '[]'::jsonb);
end $$;

create or replace function public.get_supplier_order(p_org uuid, p_order uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'purchases.manage');
begin
  if not exists (select 1 from hri.supplier_orders where id = p_order and org_id = p_org) then perform hri.fail('order_not_found'); end if;
  return hri.supplier_order_json(p_order);
end $$;

-- Printed or handed to WhatsApp: the order is sent. A sent order sent again keeps its state, with the new time.
create or replace function public.mark_order_sent(p_org uuid, p_order uuid, p_via text default 'print') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'purchases.manage', true);
  v_o hri.supplier_orders;
begin
  if p_via is null or p_via not in ('print', 'whatsapp') then perform hri.fail('bad_value', jsonb_build_object('field', 'via')); end if;
  select * into v_o from hri.supplier_orders where id = p_order and org_id = p_org for update;
  if not found then perform hri.fail('order_not_found'); end if;
  if v_o.status not in ('draft', 'sent') then perform hri.fail('order_locked', jsonb_build_object('number', v_o.number)); end if;
  update hri.supplier_orders set status = 'sent', sent_at = now(), sent_via = p_via, updated_by = v_m.user_id, updated_at = now() where id = v_o.id;
  perform hri.audit(p_org, 'order.sent', 'supplier_order', v_o.id, jsonb_build_object('number', v_o.number, 'via', p_via,
    'supplier', (select name from hri.suppliers where id = v_o.supplier_id)));
  return hri.supplier_order_json(v_o.id);
end $$;

-- A draft or a sent order that will not be delivered.
create or replace function public.cancel_supplier_order(p_org uuid, p_order uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'purchases.manage', true);
  v_o hri.supplier_orders;
begin
  select * into v_o from hri.supplier_orders where id = p_order and org_id = p_org for update;
  if not found then perform hri.fail('order_not_found'); end if;
  if v_o.status = 'partial' then perform hri.fail('order_has_receipts', jsonb_build_object('number', v_o.number)); end if;
  if v_o.status not in ('draft', 'sent') then perform hri.fail('order_locked', jsonb_build_object('number', v_o.number)); end if;
  update hri.supplier_orders set status = 'cancelled', closed_at = now(), updated_by = v_m.user_id, updated_at = now() where id = v_o.id;
  perform hri.audit(p_org, 'order.cancelled', 'supplier_order', v_o.id, jsonb_build_object('number', v_o.number));
  return hri.supplier_order_json(v_o.id);
end $$;

-- A partly received order whose rest will not come: it shows as received, with what is missing.
create or replace function public.close_supplier_order(p_org uuid, p_order uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'purchases.manage', true);
  v_o hri.supplier_orders;
begin
  select * into v_o from hri.supplier_orders where id = p_order and org_id = p_org for update;
  if not found then perform hri.fail('order_not_found'); end if;
  if v_o.status <> 'partial' then perform hri.fail('order_not_partial', jsonb_build_object('number', v_o.number)); end if;
  update hri.supplier_orders set status = 'received', closed_short = true, closed_at = now(), updated_by = v_m.user_id, updated_at = now()
   where id = v_o.id;
  perform hri.audit(p_org, 'order.closed', 'supplier_order', v_o.id, jsonb_build_object('number', v_o.number));
  return hri.supplier_order_json(v_o.id);
end $$;

-- The goods of an order came: p_purchase is what receive_purchase takes (the person corrected the quantities and the
-- prices on the form). The delivery is saved by receive_purchase and tied to the order in the same step; the order
-- becomes "received" when every line came in full, else "partial". The same delivery sent twice is saved once.
create or replace function public.receive_supplier_order(p_org uuid, p_order uuid, p_purchase jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m       hri.memberships := hri.require(p_org, 'purchases.manage', true);
  v_o       hri.supplier_orders;
  v_client  uuid := nullif(p_purchase->>'client_uuid', '')::uuid;
  v_prev    hri.purchases;
  v_res     jsonb;
  v_left    integer;
begin
  select * into v_o from hri.supplier_orders where id = p_order and org_id = p_org for update;
  if not found then perform hri.fail('order_not_found'); end if;
  if v_client is null then perform hri.fail('client_uuid_required'); end if;
  -- A retry of a delivery already saved for this order: the same answer, nothing more.
  select * into v_prev from hri.purchases where org_id = p_org and client_uuid = v_client;
  if found and v_prev.order_id = v_o.id then
    return jsonb_build_object('order', hri.supplier_order_json(v_o.id),
                              'purchase', jsonb_build_object('id', v_prev.id, 'total', v_prev.total, 'duplicate', true));
  end if;
  if found then perform hri.fail('order_locked', jsonb_build_object('number', v_o.number)); end if;
  if v_o.status not in ('draft', 'sent', 'partial') then perform hri.fail('order_locked', jsonb_build_object('number', v_o.number)); end if;
  if nullif(p_purchase->>'supplier_id', '') is not null and (p_purchase->>'supplier_id')::uuid <> v_o.supplier_id then
    perform hri.fail('order_wrong_supplier', jsonb_build_object('number', v_o.number));
  end if;

  v_res := public.receive_purchase(p_org, p_purchase || jsonb_build_object('supplier_id', v_o.supplier_id,
             'note', coalesce(nullif(trim(coalesce(p_purchase->>'note', '')), ''), v_o.number)));
  update hri.purchases set order_id = v_o.id where id = (v_res->>'id')::uuid and org_id = p_org and order_id is null;

  select count(*) into v_left from (
    select l.product_id, sum(l.qty) as qty from hri.supplier_order_lines l where l.order_id = v_o.id group by l.product_id) od
   where od.qty > coalesce((select sum(pl.qty) from hri.purchases pu join hri.purchase_lines pl on pl.purchase_id = pu.id
                             where pu.order_id = v_o.id and pl.product_id = od.product_id), 0);
  update hri.supplier_orders set status = case when v_left = 0 then 'received' else 'partial' end,
                                 closed_at = case when v_left = 0 then now() end,
                                 updated_by = v_m.user_id, updated_at = now()
   where id = v_o.id;
  perform hri.audit(p_org, 'order.received', 'supplier_order', v_o.id, jsonb_build_object('number', v_o.number,
    'purchase', v_res->>'id', 'doc_no', v_res->>'doc_no', 'total', v_res->'total', 'complete', v_left = 0));
  return jsonb_build_object('order', hri.supplier_order_json(v_o.id), 'purchase', v_res);
end $$;

-- ───────────────────────── The usual supplier of a product ─────────────────────────
create or replace function public.product_supplier(p_org uuid, p_product uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m hri.memberships := hri.require(p_org, 'catalog.manage');
  v_p hri.products;
begin
  select * into v_p from hri.products where id = p_product and org_id = p_org;
  if not found then perform hri.fail('product_not_found'); end if;
  return jsonb_build_object('supplier_id', v_p.supplier_id, 'supplier_ref', v_p.supplier_ref,
    'last', (select jsonb_build_object('id', s.id, 'name', s.name)
               from hri.purchase_lines pl join hri.purchases pu on pu.id = pl.purchase_id join hri.suppliers s on s.id = pu.supplier_id
              where pl.product_id = v_p.id order by pu.created_at desc, pl.id desc limit 1));
end $$;

-- The owner or the gérant names the supplier a product is usually ordered from, and the supplier's own reference.
create or replace function public.set_product_supplier(p_org uuid, p_product uuid, p_supplier uuid default null, p_ref text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m   hri.memberships := hri.require(p_org, 'catalog.manage', true);
  v_p   hri.products;
  v_ref text := nullif(left(trim(coalesce(p_ref, '')), 60), '');
begin
  if v_m.role not in ('owner', 'gerant') then perform hri.fail('forbidden', jsonb_build_object('permission', 'catalog.manage')); end if;
  select * into v_p from hri.products where id = p_product and org_id = p_org for update;
  if not found then perform hri.fail('product_not_found'); end if;
  if p_supplier is not null and not exists (select 1 from hri.suppliers where id = p_supplier and org_id = p_org) then
    perform hri.fail('supplier_not_found');
  end if;
  if v_p.supplier_id is not distinct from p_supplier and v_p.supplier_ref is not distinct from v_ref then
    return jsonb_build_object('supplier_id', p_supplier, 'supplier_ref', v_ref, 'changed', false);
  end if;
  update hri.products set supplier_id = p_supplier, supplier_ref = v_ref, updated_at = now() where id = v_p.id;
  perform hri.audit(p_org, 'product.supplier_set', 'product', v_p.id, jsonb_build_object('product', v_p.name,
    'supplier', (select name from hri.suppliers where id = p_supplier), 'ref', v_ref));
  return jsonb_build_object('supplier_id', p_supplier, 'supplier_ref', v_ref, 'changed', true);
end $$;

-- ───────────────────────── Grants ─────────────────────────
revoke execute on function public.reorder_suggest(uuid, uuid, integer) from public, anon;
grant execute on function public.reorder_suggest(uuid, uuid, integer) to authenticated;
revoke execute on function public.reorder_overview(uuid, integer) from public, anon;
grant execute on function public.reorder_overview(uuid, integer) to authenticated;
revoke execute on function public.save_supplier_order(uuid, jsonb) from public, anon;
grant execute on function public.save_supplier_order(uuid, jsonb) to authenticated;
revoke execute on function public.list_supplier_orders(uuid, jsonb) from public, anon;
grant execute on function public.list_supplier_orders(uuid, jsonb) to authenticated;
revoke execute on function public.get_supplier_order(uuid, uuid) from public, anon;
grant execute on function public.get_supplier_order(uuid, uuid) to authenticated;
revoke execute on function public.mark_order_sent(uuid, uuid, text) from public, anon;
grant execute on function public.mark_order_sent(uuid, uuid, text) to authenticated;
revoke execute on function public.cancel_supplier_order(uuid, uuid) from public, anon;
grant execute on function public.cancel_supplier_order(uuid, uuid) to authenticated;
revoke execute on function public.close_supplier_order(uuid, uuid) from public, anon;
grant execute on function public.close_supplier_order(uuid, uuid) to authenticated;
revoke execute on function public.receive_supplier_order(uuid, uuid, jsonb) from public, anon;
grant execute on function public.receive_supplier_order(uuid, uuid, jsonb) to authenticated;
revoke execute on function public.product_supplier(uuid, uuid) from public, anon;
grant execute on function public.product_supplier(uuid, uuid) to authenticated;
revoke execute on function public.set_product_supplier(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.set_product_supplier(uuid, uuid, uuid, text) to authenticated;
