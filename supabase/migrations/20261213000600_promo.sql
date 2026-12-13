-- Promotions by date and loyalty points (idea6/promo).
--
-- PROMOTIONS (Stock › Promotions; the right promos.manage: owner and gérant by default)
--   A promotion has a name, a first and a last day, and may hold to some hours (18:00 to 21:00) and some days
--   of the week. It applies to some products, a family or the whole shop, at the price levels it names
--   (détail only unless the owner says otherwise: the wholesale prices are already low), and is of one kind:
--     · percent   so much off the level's own price (the unit and its packs);
--     · price     a fixed promo price, for one product sold by the unit;
--     · x_for_y   "X achetés = Y payés" (3 for the price of 2), for one product sold by the unit, on the line's
--                 own quantity: 7 bought at 3 for 2 pay 5 (two free); the unit price stays, the free ones are
--                 taken off the line.
--   A promotion that would sell under the product's cost is refused with the list of what goes under
--   (promo_below_cost); only the owner may then save it, saying so (confirm_below_cost).
--
-- THE ONE RULE OF A LINE'S PRICE (hri.line_offer, used by create_sale; the till shows the same, src/lib/promo.ts)
--   1. The candidates: the line's level (the customer's, the ticket's or the line's own) and, when the ticket's
--      quantity of the product reaches a lower step (demi-gros from 6…), that lower level.
--   2. For each candidate: the level's own price, and the best promotion active at the sale's moment for that
--      level (the one that saves the most; at equal saving the oldest). A promotion is always worked out from the
--      level's OWN price, never from a price already lowered: two reductions never stack.
--   3. The cheapest line wins (at equal total, the lower unit price, then the line's own level).
--   4. A price typed by hand replaces all this (a price change, which needs the right sales.price_override or a
--      manager's code, as before), except when a promotion is on the line and costs the customer less than the
--      price typed: then the promotion stays. So the cheapest legal price always wins, and never two reductions.
--   A discount on the whole ticket and points used stay what they are: they come off the ticket, not a price.
--   The moment of the sale is now; for an annex's sale recorded later at the main till it is the moment the
--   annex made it (the settings hri.sale_at and hri.sale_replay, set by the program itself only, never reachable
--   from the API): a promotion over since is still applied, and the price the annex charged, with the promotion it
--   named, is kept as it was.
--
-- LOYALTY POINTS (Réglages › Fidélité, the owner only, off until switched on)
--   · Earned: one point per so many dirhams (10 DH by default) of what the customer PAID at the counter for the
--     lines sold at the détail price. What is left on credit earns nothing, now or when paid later: the rule is
--     simple and the customer sees it on the ticket. Rounded down.
--   · Used: at the payment, so many points are worth so many dirhams (100 points = 10 DH by default), from a
--     minimum; they come off the ticket like a discount (spread over the lines for VAT and returns) and are not
--     a discount of the cashier (no ceiling, no code).
--   · A card: a customer of the shop; a walk-in gets one at the till from a phone number (loyalty_card).
--   · Taken back: a voided ticket gives back the points used and takes back the points earned; a return does the
--     same for its share of the ticket. A card may then go below zero (points already spent).
-- Same arguments as before for every function redefined here: every caller keeps working.

-- ───────────────────────── Rights ─────────────────────────
insert into hri.permissions (key, grp, sort, gerant, caissier, locked, module) values
  ('promos.manage',           'stock',   35, true,  false, false, 'till'),   -- make, change and stop promotions
  ('sales.loyalty_card',      'till',    62, true,  true,  false, 'till')    -- give a walk-in a loyalty card at the till
on conflict (key) do nothing;

-- ───────────────────────── Tables ─────────────────────────
create table if not exists hri.promotions (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references hri.organizations (id) on delete cascade,
  name         text not null check (length(trim(name)) between 1 and 60),
  starts_on    date not null,
  ends_on      date not null,
  from_time    time,                                    -- both or neither: only between these hours (to_time not included)
  to_time      time,
  days         smallint[],                              -- days of the week, 1 Monday … 7 Sunday; null = every day
  scope        text not null check (scope in ('products', 'family', 'all')),
  product_ids  uuid[] not null default '{}',
  family_id    uuid references hri.families (id),
  levels       text[] not null default '{detail}',
  kind         text not null check (kind in ('percent', 'price', 'x_for_y')),
  value        numeric(12,2),                           -- percent: so much off (1 to 90); price: the promo price
  buy_qty      integer,                                 -- x_for_y: X bought
  pay_qty      integer,                                 --          Y paid
  below_cost   boolean not null default false,          -- the owner saved it knowing it sells under cost
  stopped_at   timestamptz,
  stopped_by   uuid,
  created_by   uuid,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (ends_on >= starts_on),
  check ((from_time is null) = (to_time is null) and (from_time is null or to_time > from_time))
);
create index if not exists promotions_org on hri.promotions (org_id, ends_on);

create table if not exists hri.loyalty (
  org_id        uuid primary key references hri.organizations (id) on delete cascade,
  enabled       boolean not null default false,
  dh_per_point  numeric(12,2) not null default 10 check (dh_per_point > 0),     -- spend this much, earn one point
  point_value   numeric(12,4) not null default 0.1 check (point_value > 0),     -- what one point is worth when used
  min_use       integer not null default 100 check (min_use >= 0),            -- the fewest points used at once
  updated_at    timestamptz not null default now(),
  updated_by    uuid
);

create table if not exists hri.points_ledger (
  id             bigint generated always as identity primary key,
  org_id         uuid not null references hri.organizations (id) on delete cascade,
  customer_id    uuid not null references hri.customers (id) on delete cascade,
  kind           text not null check (kind in ('earn', 'use', 'return', 'void', 'adjust')),
  points         integer not null,                    -- plus = the card gains, minus = it loses
  balance_after  integer not null,
  sale_id        uuid references hri.sales (id),
  return_id      uuid,
  note           text,
  created_by     uuid,
  created_at     timestamptz not null default now()
);
create index if not exists points_ledger_customer on hri.points_ledger (customer_id, id desc);

alter table hri.customers add column if not exists points integer not null default 0;
alter table hri.sale_lines add column if not exists promo_id uuid;                                  -- no link: an annex's copy is replaced whole
alter table hri.sale_lines add column if not exists promo_saving numeric(14,2) not null default 0;  -- what the promotion took off this line
alter table hri.sale_lines add column if not exists promo_free numeric(14,2) not null default 0;    -- x_for_y: the free units' value, off the line
alter table hri.sales add column if not exists points_used integer not null default 0;
alter table hri.sales add column if not exists points_value numeric(14,2) not null default 0;       -- what the points used took off the ticket
alter table hri.sales add column if not exists points_earned integer not null default 0;
alter table hri.sales add column if not exists points_back_used integer not null default 0;         -- given back by returns
alter table hri.sales add column if not exists points_back_earned integer not null default 0;       -- taken back by returns

alter table hri.promotions enable row level security;
alter table hri.loyalty enable row level security;
alter table hri.points_ledger enable row level security;
revoke all on hri.promotions, hri.loyalty, hri.points_ledger from public, anon, authenticated;

-- ───────────────────────── The rule ─────────────────────────
create or replace function hri.level_rank(p_level text) returns integer
language sql immutable as $$
  select case p_level when 'gros' then 3 when 'demi_gros' then 2 else 1 end
$$;
revoke all on function hri.level_rank(text) from public, anon, authenticated;

-- The moment a sale belongs to: now, or the moment an annex made it (set by the program itself, never by the API).
create or replace function hri.sale_moment() returns timestamptz
language sql stable as $$
  select coalesce(nullif(current_setting('hri.sale_at', true), '')::timestamptz, now())
$$;
revoke all on function hri.sale_moment() from public, anon, authenticated;

-- A promotion is on at a moment: between its days, on its days of the week, between its hours, not stopped before.
create or replace function hri.promo_on(pr hri.promotions, p_at timestamptz, p_tz text) returns boolean
language sql stable as $$
  select (pr.stopped_at is null or pr.stopped_at > p_at)
     and (p_at at time zone p_tz)::date between pr.starts_on and pr.ends_on
     and (pr.days is null or extract(isodow from (p_at at time zone p_tz))::smallint = any (pr.days))
     and (pr.from_time is null or ((p_at at time zone p_tz)::time >= pr.from_time and (p_at at time zone p_tz)::time < pr.to_time))
$$;
revoke all on function hri.promo_on(hri.promotions, timestamptz, text) from public, anon, authenticated;

-- A promotion takes this product (or this pack) at this level.
create or replace function hri.promo_takes(pr hri.promotions, p hri.products, pk hri.product_packagings, p_level text) returns boolean
language sql stable as $$
  select (pr.scope = 'all' or (pr.scope = 'family' and p.family_id = pr.family_id) or (pr.scope = 'products' and p.id = any (pr.product_ids)))
     and p_level = any (pr.levels)
     and (pr.kind = 'percent' or pk.id is null)
     and (pr.kind <> 'x_for_y' or not p.sold_by_weight)
$$;
revoke all on function hri.promo_takes(hri.promotions, hri.products, hri.product_packagings, text) from public, anon, authenticated;

-- What one promotion does to p_qty of this product at the level's own price p_base: the unit price charged, the
-- value taken off the line (x_for_y), the saving.
create or replace function hri.promo_apply(pr hri.promotions, p_qty numeric, p_base numeric) returns jsonb
language plpgsql immutable as $$
declare v_price numeric := p_base; v_free numeric := 0;
begin
  if pr.kind = 'percent' then v_price := round(p_base * (100 - pr.value) / 100, 2);
  elsif pr.kind = 'price' then v_price := least(pr.value, p_base);
  else v_free := round(floor(p_qty / pr.buy_qty) * (pr.buy_qty - pr.pay_qty) * p_base, 2);
  end if;
  return jsonb_build_object('promo_id', pr.id, 'kind', pr.kind, 'price', v_price, 'free', v_free,
                            'saving', round(p_qty * p_base, 2) - (round(p_qty * v_price, 2) - v_free));
end $$;
revoke all on function hri.promo_apply(hri.promotions, numeric, numeric) from public, anon, authenticated;

-- The best promotion on a line at one level, or null: the one that saves the most, at equal saving the oldest.
create or replace function hri.promo_line(p_org uuid, p hri.products, pk hri.product_packagings, p_level text, p_qty numeric, p_base numeric, p_at timestamptz)
returns jsonb
language plpgsql stable as $$
declare
  v_tz   text;
  pr     hri.promotions;
  v_o    jsonb;
  v_best jsonb;
begin
  select timezone into v_tz from hri.organizations where id = p_org;
  for pr in select * from hri.promotions x
             where x.org_id = p_org and x.ends_on >= ((p_at at time zone v_tz)::date) and x.starts_on <= ((p_at at time zone v_tz)::date)
             order by x.created_at, x.id loop
    continue when not hri.promo_on(pr, p_at, v_tz) or not hri.promo_takes(pr, p, pk, p_level);
    v_o := hri.promo_apply(pr, p_qty, p_base);
    if (v_o->>'saving')::numeric > 0 and (v_best is null or (v_o->>'saving')::numeric > (v_best->>'saving')::numeric) then v_best := v_o; end if;
  end loop;
  return v_best;
end $$;
revoke all on function hri.promo_line(uuid, hri.products, hri.product_packagings, text, numeric, numeric, timestamptz) from public, anon, authenticated;

-- THE rule of a line's price (see the head of this file). p_qty_ticket: the ticket's whole quantity of the product
-- in its own unit (for the steps); p_qty: the line's quantity. Answers { level, list (the level's own price),
-- price (the unit price charged), free, promo_id, promo_kind, saving, total }.
create or replace function hri.line_offer(p_org uuid, p hri.products, pk hri.product_packagings, p_level text, p_qty_ticket numeric, p_qty numeric, p_at timestamptz)
returns jsonb
language plpgsql stable as $$
declare
  v_earned text := hri.auto_level(p, p_qty_ticket);
  v_lv     text;
  v_levels text[] := array[p_level];
  v_base   numeric;
  v_o      jsonb;
  v_price  numeric;
  v_free   numeric;
  v_total  numeric;
  v_best   jsonb;
begin
  if hri.level_rank(v_earned) > hri.level_rank(p_level) then v_levels := v_levels || v_earned; end if;
  foreach v_lv in array v_levels loop
    v_base := hri.price_for(p, pk, v_lv);
    v_o := hri.promo_line(p_org, p, pk, v_lv, p_qty, v_base, p_at);
    v_price := coalesce((v_o->>'price')::numeric, v_base);
    v_free := coalesce((v_o->>'free')::numeric, 0);
    v_total := round(p_qty * v_price, 2) - v_free;
    if v_best is null or v_total < (v_best->>'total')::numeric
       or (v_total = (v_best->>'total')::numeric and v_price < (v_best->>'price')::numeric) then
      v_best := jsonb_build_object('level', v_lv, 'list', v_base, 'price', v_price, 'free', v_free, 'total', v_total,
                                   'promo_id', v_o->'promo_id', 'promo_kind', v_o->'kind',
                                   'saving', case when v_o is null then 0 else round(p_qty * v_base, 2) - v_total end);
    end if;
  end loop;
  return v_best;
end $$;
revoke all on function hri.line_offer(uuid, hri.products, hri.product_packagings, text, numeric, numeric, timestamptz) from public, anon, authenticated;

-- ───────────────────────── Points ─────────────────────────
-- The shop's loyalty settings, or the defaults (switched off).
create or replace function hri.loyalty_of(p_org uuid) returns hri.loyalty
language plpgsql stable as $$
declare v hri.loyalty;
begin
  select * into v from hri.loyalty where org_id = p_org;
  if not found then v := row(p_org, false, 10, 0.1, 100, now(), null)::hri.loyalty; end if;
  return v;
end $$;
revoke all on function hri.loyalty_of(uuid) from public, anon, authenticated;

-- A line on a customer's card, and the card's new count.
create or replace function hri.post_points(p_org uuid, p_customer uuid, p_kind text, p_points integer, p_sale uuid, p_return uuid, p_note text default null)
returns integer
language plpgsql as $$
declare v_after integer;
begin
  if coalesce(p_points, 0) = 0 then return (select points from hri.customers where id = p_customer); end if;
  update hri.customers set points = points + p_points where id = p_customer and org_id = p_org returning points into v_after;
  insert into hri.points_ledger (org_id, customer_id, kind, points, balance_after, sale_id, return_id, note, created_by)
  values (p_org, p_customer, p_kind, p_points, v_after, p_sale, p_return, p_note, hri.uid());
  return v_after;
end $$;
revoke all on function hri.post_points(uuid, uuid, text, integer, uuid, uuid, text) from public, anon, authenticated;

-- A voided ticket gives back the points used and takes back the points earned (a voided ticket has no returns).
create or replace function hri.points_on_void() returns trigger
language plpgsql as $$
begin
  if old.status = 'completed' and new.status = 'voided' and new.customer_id is not null
     and (new.points_used - new.points_back_used <> 0 or new.points_earned - new.points_back_earned <> 0) then
    perform hri.post_points(new.org_id, new.customer_id, 'void',
                            (new.points_used - new.points_back_used) - (new.points_earned - new.points_back_earned), new.id, null);
  end if;
  return new;
end $$;
revoke all on function hri.points_on_void() from public, anon, authenticated;
drop trigger if exists sales_points_void on hri.sales;
create trigger sales_points_void after update of status on hri.sales for each row execute function hri.points_on_void();

-- Goods brought back: the ticket's share that came back gives back as much of the points used and takes back as
-- much of the points earned (counted on the whole of what came back so far, so no point is lost to rounding).
create or replace function hri.points_on_return() returns trigger
language plpgsql as $$
declare
  s        hri.sales;
  v_share  numeric;
  v_used   integer;
  v_earned integer;
begin
  select * into s from hri.sales where id = (select sale_id from hri.sale_lines where id = new.sale_line_id);
  if s.id is null or s.customer_id is null or (s.points_used = 0 and s.points_earned = 0) then return new; end if;
  select case when s.total > 0 then least(sum(l.returned_amount) / s.total, 1)
              else least(sum(l.returned_qty) / nullif(sum(l.qty), 0), 1) end
    into v_share from hri.sale_lines l where l.sale_id = s.id;
  v_used := round(s.points_used * coalesce(v_share, 0))::integer - s.points_back_used;
  v_earned := round(s.points_earned * coalesce(v_share, 0))::integer - s.points_back_earned;
  if v_used <> 0 or v_earned <> 0 then
    update hri.sales set points_back_used = points_back_used + v_used, points_back_earned = points_back_earned + v_earned where id = s.id;
    perform hri.post_points(s.org_id, s.customer_id, 'return', v_used - v_earned, s.id, new.return_id);
  end if;
  return new;
end $$;
revoke all on function hri.points_on_return() from public, anon, authenticated;
drop trigger if exists sale_return_lines_points on hri.sale_return_lines;
create trigger sale_return_lines_points after insert on hri.sale_return_lines for each row execute function hri.points_on_return();

-- ───────────────────────── A sale ─────────────────────────
-- p_sale as before, and: points_used? (the points the customer uses on this ticket);
-- a line may carry promo_id? and promo_free? (only an annex's sale recorded at the main till reads them).
create or replace function public.create_sale(p_org uuid, p_sale jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m         hri.memberships := hri.require(p_org, 'sales.create', true);
  v_org       hri.organizations;
  v_client    uuid := (p_sale->>'client_uuid')::uuid;
  v_existing  uuid;
  v_reg       hri.registers;
  v_sess      hri.cash_sessions;
  v_cust      hri.customers;
  v_level     text := 'detail';
  v_line_lvl  text;
  v_sale_id   uuid := gen_random_uuid();
  v_no        integer;
  v_code      text;
  v_line      jsonb;
  v_misc      jsonb;
  v_label     text;
  v_vat_rate  numeric;
  v_p         hri.products;
  v_pk        hri.product_packagings;
  v_i         integer := 0;
  v_qty       numeric;
  v_unit_qty  numeric;
  v_list      numeric;
  v_price     numeric;
  v_gross     numeric;
  v_disc      numeric;
  v_new_qty   numeric;
  v_subtotal  numeric := 0;
  v_line_disc numeric := 0;
  v_lines_sum numeric := 0;
  v_global    numeric := round(coalesce((p_sale->>'discount')::numeric, 0), 2);
  v_total     numeric;
  v_vat       numeric;
  v_diff      numeric;
  v_pay       jsonb;
  v_method    text;
  v_amount    numeric;
  v_paid      numeric := 0;
  v_cash      numeric := 0;
  v_change    numeric := 0;
  v_credit    numeric := 0;
  v_needs     text[] := '{}';
  v_context   jsonb := '{}'::jsonb;
  v_approver  uuid;
  v_cheque    uuid;
  v_cash_left numeric;
  v_set_level boolean;
  v_pick      text := nullif(p_sale->>'price_level', '');
  v_qtys      jsonb;
  -- promotions and points
  v_at        timestamptz := hri.sale_moment();
  v_replay    boolean := coalesce(current_setting('hri.sale_replay', true), '') = 'on';
  v_offer     jsonb;
  v_typed     numeric;
  v_free      numeric;
  v_promo     uuid;
  v_saving    numeric;
  v_loy       hri.loyalty := hri.loyalty_of(p_org);
  v_pts_used  integer := 0;
  v_pts_value numeric := 0;
  v_pts_earn  integer := 0;
  v_pts_base  numeric;
begin
  if v_client is null then perform hri.fail('client_uuid_required'); end if;

  -- The same sale sent twice (a retry after a lost connection) is answered with the first ticket.
  select id into v_existing from hri.sales where org_id = p_org and client_uuid = v_client;
  if found then
    return hri.sale_json(v_existing) || jsonb_build_object('duplicate', true);
  end if;

  select * into v_org from hri.organizations where id = p_org;
  v_set_level := hri.role_allows(p_org, v_m.role, 'sales.price_level');

  -- Locking the till's row puts its sales in a queue: ticket numbers come out in order, without gaps.
  select * into v_reg from hri.registers where id = (p_sale->>'register_id')::uuid and org_id = p_org and is_active for update;
  if not found then perform hri.fail('register_not_found'); end if;
  perform hri.check_store(v_m, v_reg.store_id);
  v_sess := hri.open_session_of(p_org, v_reg.id);

  if p_sale->>'customer_id' is not null then
    select * into v_cust from hri.customers where id = (p_sale->>'customer_id')::uuid and org_id = p_org and is_active for update;
    if not found then perform hri.fail('customer_not_found'); end if;
    v_level := v_cust.price_level;
  end if;

  -- Points used: a whole number, on a customer's card, with the loyalty switched on, from the shop's minimum and
  -- within the card. An annex's sale recorded here keeps the points it used, even if the card here has fewer now.
  if coalesce(p_sale->>'points_used', '') <> '' then
    if (p_sale->>'points_used') !~ '^[0-9]{1,9}$' then perform hri.fail('bad_value', jsonb_build_object('field', 'points_used')); end if;
    v_pts_used := (p_sale->>'points_used')::integer;
  end if;
  if v_pts_used > 0 then
    if not v_loy.enabled then perform hri.fail('loyalty_off'); end if;
    if v_cust.id is null then perform hri.fail('points_need_customer'); end if;
    if not v_replay then
      if v_pts_used < v_loy.min_use then perform hri.fail('points_below_minimum', jsonb_build_object('min', v_loy.min_use)); end if;
      if v_pts_used > v_cust.points then perform hri.fail('points_not_enough', jsonb_build_object('points', v_cust.points)); end if;
    end if;
    v_pts_value := round(v_pts_used * v_loy.point_value, 2);
  end if;

  -- The till may choose the whole ticket's level: a shopkeeper with no card who buys at the gros price.
  -- A level other than the customer's is the right sales.price_level; without it, a price change to approve.
  if v_pick is not null then
    if v_pick not in ('detail', 'demi_gros', 'gros') then perform hri.fail('bad_value', jsonb_build_object('field', 'price_level')); end if;
    if v_pick <> v_level then
      if not v_set_level and not ('sales.price_override' = any (v_needs)) then v_needs := array_append(v_needs, 'sales.price_override'); end if;
      v_level := v_pick;
    end if;
  end if;

  -- How much of each product the whole ticket takes, in the product's own unit: the price by quantity looks
  -- at the ticket, so 6 and 6 on two lines count as 12, and a carton of 12 counts as 12.
  select coalesce(jsonb_object_agg(t.pid, t.q), '{}'::jsonb) into v_qtys from (
    select l->>'product_id' as pid,
           sum((l->>'qty')::numeric * coalesce((select k.units from hri.product_packagings k where k.id = (l->>'packaging_id')::uuid), 1)) as q
      from jsonb_array_elements(coalesce(p_sale->'lines', '[]'::jsonb)) l
     where l->>'product_id' is not null and jsonb_typeof(l->'misc') is distinct from 'object'
     group by 1) t;

  v_no := v_reg.next_ticket_no;
  v_code := v_reg.code || '-' || lpad(v_no::text, 6, '0');
  update hri.registers set next_ticket_no = next_ticket_no + 1 where id = v_reg.id;

  insert into hri.sales (id, org_id, store_id, register_id, cash_session_id, ticket_no, ticket_code, customer_id, price_level,
                         cashier_id, client_uuid, note)
  values (v_sale_id, p_org, v_reg.store_id, v_reg.id, v_sess.id, v_no, v_code, v_cust.id, v_level,
          v_m.user_id, v_client, nullif(left(trim(p_sale->>'note'), 200), ''));

  -- ── Lines ──
  for v_line in select * from jsonb_array_elements(coalesce(p_sale->'lines', '[]'::jsonb)) loop
    v_i := v_i + 1;
    v_qty := (v_line->>'qty')::numeric;
    if v_qty is null or v_qty <= 0 then perform hri.fail('bad_quantity', jsonb_build_object('line', v_i)); end if;
    v_disc := round(coalesce((v_line->>'discount')::numeric, 0), 2);
    v_misc := v_line->'misc';

    if jsonb_typeof(v_misc) = 'object' then
      -- An article "divers": no product, no stock, no promotion. Its price is the one typed; the shop tidies it up later.
      v_label := left(trim(coalesce(v_misc->>'name', '')), 60);
      v_price := round((v_misc->>'price')::numeric, 2);
      v_vat_rate := coalesce((v_misc->>'vat_rate')::numeric, v_org.default_vat_rate);
      if v_label = '' then perform hri.fail('name_required', jsonb_build_object('line', v_i)); end if;
      if v_price is null or v_price <= 0 then perform hri.fail('bad_price', jsonb_build_object('line', v_i)); end if;
      if v_vat_rate < 0 or v_vat_rate > 100 then perform hri.fail('bad_value', jsonb_build_object('field', 'vat_rate')); end if;
      if round(v_qty, 3) <> v_qty then perform hri.fail('bad_quantity', jsonb_build_object('line', v_i)); end if;
      if not ('sales.misc_line' = any (v_needs)) then v_needs := array_append(v_needs, 'sales.misc_line'); end if;
      v_gross := round(v_qty * v_price, 2);
      if v_disc < 0 or v_disc > v_gross then perform hri.fail('bad_discount', jsonb_build_object('line', v_i)); end if;
      v_subtotal := v_subtotal + v_gross;
      v_line_disc := v_line_disc + v_disc;
      insert into hri.sale_lines (org_id, sale_id, line_no, product_id, packaging_id, label, qty, unit_qty, list_price, unit_price,
                                  discount, vat_rate, line_total, net_total, unit_cost, misc_code)
      values (p_org, v_sale_id, v_i, null, null, v_label, v_qty, v_qty, v_price, v_price, v_disc, v_vat_rate,
              v_gross - v_disc, v_gross - v_disc, 0,
              nullif(left(regexp_replace(coalesce(v_misc->>'code', ''), '[^0-9A-Za-z._-]', '', 'g'), 64), ''));
      continue;
    end if;

    select * into v_p from hri.products where id = (v_line->>'product_id')::uuid and org_id = p_org and is_active;
    if not found then perform hri.fail('product_not_found', jsonb_build_object('line', v_i)); end if;

    v_pk := null;
    if v_line->>'packaging_id' is not null then
      select * into v_pk from hri.product_packagings
       where id = (v_line->>'packaging_id')::uuid and product_id = v_p.id and is_active;
      if not found then perform hri.fail('packaging_not_found', jsonb_build_object('line', v_i)); end if;
    end if;

    -- Only loose goods sold by weight take a decimal quantity.
    if (v_pk.id is not null or not v_p.sold_by_weight) and v_qty <> trunc(v_qty) then
      perform hri.fail('bad_quantity', jsonb_build_object('line', v_i, 'product', v_p.name));
    end if;
    v_unit_qty := round(v_qty * coalesce(v_pk.units, 1), 3);

    -- The line's own level, when the till chose one; else the customer's.
    v_line_lvl := coalesce(nullif(v_line->>'price_level', ''), v_level);
    if v_line_lvl not in ('detail', 'demi_gros', 'gros') then perform hri.fail('bad_value', jsonb_build_object('field', 'price_level')); end if;
    if v_line_lvl <> v_level and not v_set_level and not ('sales.price_override' = any (v_needs)) then
      v_needs := array_append(v_needs, 'sales.price_override');
    end if;

    -- The back end prices the line by itself: the one rule (hri.line_offer) of the level, the step the quantity
    -- earns and the promotion of the moment. A price typed by hand is a price change.
    v_offer := hri.line_offer(p_org, v_p, v_pk, v_line_lvl, coalesce((v_qtys->>(v_p.id::text))::numeric, v_unit_qty), v_qty, v_at);
    v_line_lvl := v_offer->>'level';
    v_list := (v_offer->>'list')::numeric;
    v_price := (v_offer->>'price')::numeric;
    v_free := (v_offer->>'free')::numeric;
    v_promo := (v_offer->>'promo_id')::uuid;
    v_typed := round((v_line->>'unit_price')::numeric, 2);
    if v_typed is not null and v_typed < 0 then perform hri.fail('bad_price', jsonb_build_object('line', v_i)); end if;
    if v_replay and v_typed is not null then
      -- An annex's line: the price it charged and the promotion it named stand, as they were at the annex.
      if v_typed <> v_price or coalesce(round((v_line->>'promo_free')::numeric, 2), 0) <> v_free then
        v_needs := array_append(v_needs, 'sales.price_override');
      end if;
      v_price := v_typed;
      v_free := least(coalesce(round((v_line->>'promo_free')::numeric, 2), 0), round(v_qty * v_typed, 2));
      v_promo := (select x.id from hri.promotions x where x.id = (v_line->>'promo_id')::uuid and x.org_id = p_org);
      if v_free > 0 and v_promo is null then v_free := 0; end if;
    elsif v_typed is not null and v_typed <> v_price then
      if v_promo is not null and round(v_qty * v_typed, 2) >= (v_offer->>'total')::numeric then
        null;                                       -- the promotion costs the customer less: it stays
      else
        v_price := v_typed;
        v_free := 0;
        v_promo := null;
        v_needs := array_append(v_needs, 'sales.price_override');
      end if;
    end if;

    v_gross := round(v_qty * v_price, 2) - v_free;
    v_saving := case when v_promo is null then 0 else greatest(round(v_qty * v_list, 2) - v_gross, 0) end;
    if v_disc < 0 or v_disc > v_gross then perform hri.fail('bad_discount', jsonb_build_object('line', v_i)); end if;
    v_subtotal := v_subtotal + v_gross;
    v_line_disc := v_line_disc + v_disc;

    insert into hri.sale_lines (org_id, sale_id, line_no, product_id, packaging_id, label, qty, unit_qty, list_price, unit_price,
                                discount, vat_rate, line_total, net_total, unit_cost, price_level, promo_id, promo_saving, promo_free)
    values (p_org, v_sale_id, v_i, v_p.id, v_pk.id,
            v_p.name || case when v_pk.id is not null then ' · ' || v_pk.label else '' end,
            v_qty, v_unit_qty, v_list, v_price, v_disc, v_p.vat_rate, v_gross - v_disc, v_gross - v_disc, v_p.cost_price,
            case when v_line_lvl <> v_level then v_line_lvl end, v_promo, v_saving, case when v_promo is null then 0 else v_free end);

    if v_p.track_stock then
      v_new_qty := hri.move_stock(p_org, v_reg.warehouse_id, v_p.id, -v_unit_qty, 'sale', 'sale', v_sale_id, v_p.cost_price, v_code);
      if v_new_qty < 0 and not v_org.allow_negative_stock then
        perform hri.fail('insufficient_stock', jsonb_build_object('product', v_p.name, 'available', v_new_qty + v_unit_qty));
      end if;
    end if;
  end loop;
  if v_i = 0 then perform hri.fail('empty_sale'); end if;

  -- ── Totals ──
  v_lines_sum := v_subtotal - v_line_disc;
  if v_global < 0 or v_global > v_lines_sum then perform hri.fail('bad_discount'); end if;
  -- The points come off what the ticket costs after its discount, never below zero.
  if v_pts_value > v_lines_sum - v_global then
    perform hri.fail('points_too_many', jsonb_build_object('max', floor((v_lines_sum - v_global) / v_loy.point_value)));
  end if;
  v_total := v_lines_sum - v_global - v_pts_value;

  -- Spread the ticket discount and the points over the lines (needed for VAT and for later returns); the cents left
  -- by rounding go to the biggest line.
  if v_global + v_pts_value > 0 and v_lines_sum > 0 then
    update hri.sale_lines set net_total = round(line_total * v_total / v_lines_sum, 2) where sale_id = v_sale_id;
    select v_total - sum(net_total) into v_diff from hri.sale_lines where sale_id = v_sale_id;
    if v_diff <> 0 then
      update hri.sale_lines set net_total = net_total + v_diff
       where id = (select id from hri.sale_lines where sale_id = v_sale_id order by line_total desc, line_no limit 1);
    end if;
  end if;
  -- Prices include VAT, so the VAT is the part already inside each line.
  select coalesce(sum(round(net_total * vat_rate / (100 + vat_rate), 2)), 0) into v_vat from hri.sale_lines where sale_id = v_sale_id;

  -- A discount above the cashier ceiling needs someone allowed to give it (a promotion or points are not one).
  if v_subtotal > 0 and (v_line_disc + v_global) * 100 / v_subtotal > v_org.cashier_max_discount_pct then
    v_needs := array_append(v_needs, 'sales.discount');
    v_context := v_context || jsonb_build_object('discount_pct', round((v_line_disc + v_global) * 100 / v_subtotal, 2),
                                                 'max_discount_pct', v_org.cashier_max_discount_pct);
  end if;

  -- ── Payments ──
  for v_pay in select * from jsonb_array_elements(coalesce(p_sale->'payments', '[]'::jsonb)) loop
    v_method := v_pay->>'method';
    v_amount := round((v_pay->>'amount')::numeric, 2);
    if v_method is null or v_method not in ('cash', 'card', 'cheque', 'transfer') or v_amount is null or v_amount <= 0 then
      perform hri.fail('bad_payment');
    end if;
    v_paid := v_paid + v_amount;
    if v_method = 'cash' then v_cash := v_cash + v_amount; end if;
  end loop;
  -- Money handed over above the total is change, and change only comes out of cash.
  if v_paid > v_total then
    v_change := v_paid - v_total;
    if v_change > v_cash then perform hri.fail('overpaid_non_cash'); end if;
    v_cash := v_cash - v_change;
    v_paid := v_total;
  end if;
  v_credit := v_total - v_paid;

  v_cash_left := v_cash;
  for v_pay in select * from jsonb_array_elements(coalesce(p_sale->'payments', '[]'::jsonb)) loop
    v_method := v_pay->>'method';
    v_amount := round((v_pay->>'amount')::numeric, 2);
    v_cheque := null;
    if v_method = 'cash' then
      -- Record what stays in the drawer, not what was handed over.
      v_amount := least(v_amount, v_cash_left);
      v_cash_left := v_cash_left - v_amount;
      continue when v_amount <= 0;
    elsif v_method = 'cheque' then
      if nullif(trim(v_pay->'cheque'->>'number'), '') is null or (v_pay->'cheque'->>'due_date') is null then
        perform hri.fail('cheque_details_required');
      end if;
      insert into hri.cheques (org_id, customer_id, bank, number, amount, due_date, source_type, source_id, created_by)
      values (p_org, v_cust.id, nullif(trim(v_pay->'cheque'->>'bank'), ''), trim(v_pay->'cheque'->>'number'), v_amount,
              (v_pay->'cheque'->>'due_date')::date, 'sale', v_sale_id, v_m.user_id)
      returning id into v_cheque;
    end if;
    insert into hri.sale_payments (org_id, sale_id, method, amount, cheque_id, reference)
    values (p_org, v_sale_id, v_method, v_amount, v_cheque,
            case when v_method in ('card', 'transfer') then nullif(left(trim(coalesce(v_pay->>'reference', '')), 40), '') end);
  end loop;

  -- ── Credit ──
  if v_credit > 0 then
    if v_cust.id is null then perform hri.fail('customer_required_for_credit'); end if;
    v_needs := array_append(v_needs, 'sales.credit');
    if v_cust.balance + v_credit > v_cust.credit_limit then
      v_needs := array_append(v_needs, 'sales.credit_over_limit');
      v_context := v_context || jsonb_build_object('customer', v_cust.name, 'credit_limit', v_cust.credit_limit,
                                                   'balance', v_cust.balance, 'credit', v_credit);
    end if;
  end if;

  -- Anything the cashier's own role does not allow needs a manager's approval.
  v_approver := hri.authorize(p_org, v_m, v_needs, (p_sale->>'approval_id')::uuid, 'sale ' || v_code, v_context);

  -- ── Points earned: on what was paid at the counter for the lines sold at the détail price ──
  if v_loy.enabled and v_cust.id is not null and v_total > 0 and v_paid > 0 then
    select coalesce(sum(net_total), 0) into v_pts_base from hri.sale_lines
     where sale_id = v_sale_id and coalesce(price_level, v_level) = 'detail';
    v_pts_earn := floor(v_pts_base * v_paid / v_total / v_loy.dh_per_point)::integer;
  end if;

  update hri.sales set
    subtotal = v_subtotal, discount_total = v_line_disc + v_global, vat_total = v_vat, total = v_total,
    paid_total = v_paid, change_given = v_change, credit_amount = v_credit, due_remaining = v_credit, approved_by = v_approver,
    points_used = v_pts_used, points_value = v_pts_value, points_earned = v_pts_earn
  where id = v_sale_id;

  if v_credit > 0 then
    perform hri.post_customer(p_org, v_cust.id, 'sale', v_credit, 'sale', v_sale_id, v_code);
  end if;
  perform hri.post_cash(p_org, v_sess.id, 'sale', v_cash, 'sale', v_sale_id, v_code);
  if v_pts_used > 0 then perform hri.post_points(p_org, v_cust.id, 'use', -v_pts_used, v_sale_id, null); end if;
  if v_pts_earn > 0 then perform hri.post_points(p_org, v_cust.id, 'earn', v_pts_earn, v_sale_id, null); end if;

  if cardinality(v_needs) > 0 and (v_approver is not null or v_line_disc + v_global > 0 or 'sales.price_override' = any (v_needs)) then
    perform hri.audit(p_org, 'sale.exception', 'sale', v_sale_id,
      jsonb_build_object('ticket', v_code, 'needs', to_jsonb(v_needs), 'approved_by', v_approver) || v_context);
  end if;

  return hri.sale_json(v_sale_id);
end $$;

revoke execute on function public.create_sale(uuid, jsonb) from public, anon;
grant execute on function public.create_sale(uuid, jsonb) to authenticated;

-- ───────────────────────── A ticket, as the screens and the printers read it ─────────────────────────
-- As before, plus: on each line its promotion (id, name, kind, what it took off); on the ticket the points used
-- (and what they took off), the points earned and the card's total after the ticket, and what the promotions took off.
alter function hri.sale_json(uuid) rename to sale_json_before_promo;
create or replace function hri.sale_json(p_sale uuid) returns jsonb
language sql stable as $$
  select b || jsonb_build_object(
    'lines', coalesce((
      select jsonb_agg(x.v || jsonb_build_object('promo_id', l.promo_id, 'promo_name', pr.name, 'promo_kind', pr.kind,
                                                 'promo_saving', coalesce(l.promo_saving, 0), 'promo_free', coalesce(l.promo_free, 0),
                                                 'buy_qty', pr.buy_qty, 'pay_qty', pr.pay_qty) order by x.i)
        from jsonb_array_elements(b->'lines') with ordinality x(v, i)
        left join hri.sale_lines l on l.id = (x.v->>'id')::uuid
        left join hri.promotions pr on pr.id = l.promo_id), '[]'::jsonb),
    'promo_saving', (select coalesce(sum(l.promo_saving), 0) from hri.sale_lines l where l.sale_id = p_sale),
    'points_used', s.points_used,
    'points_value', s.points_value,
    'points_earned', s.points_earned,
    'points_balance', case when s.customer_id is not null and (s.points_used > 0 or s.points_earned > 0)
                           then coalesce((select pl.balance_after from hri.points_ledger pl          -- the card's total right after this ticket
                                           where pl.sale_id = s.id and pl.kind in ('use', 'earn') order by pl.id desc limit 1),
                                         (select c.points from hri.customers c where c.id = s.customer_id)) end)
  from (select hri.sale_json_before_promo(p_sale) as b) j
  join hri.sales s on s.id = p_sale
$$;
revoke all on function hri.sale_json(uuid) from public, anon, authenticated;
revoke all on function hri.sale_json_before_promo(uuid) from public, anon, authenticated;

-- ───────────────────────── Promotions: the screen ─────────────────────────
create or replace function hri.promo_json(pr hri.promotions, p_today date) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'id', pr.id, 'name', pr.name, 'starts_on', pr.starts_on, 'ends_on', pr.ends_on,
    'from_time', to_char(pr.from_time, 'HH24:MI'), 'to_time', to_char(pr.to_time, 'HH24:MI'),
    'days', to_jsonb(pr.days), 'scope', pr.scope, 'product_ids', to_jsonb(pr.product_ids), 'family_id', pr.family_id,
    'levels', to_jsonb(pr.levels), 'kind', pr.kind, 'value', pr.value, 'buy_qty', pr.buy_qty, 'pay_qty', pr.pay_qty,
    'below_cost', pr.below_cost, 'stopped_at', pr.stopped_at, 'created_at', pr.created_at,
    'state', case when pr.stopped_at is not null then 'stopped' when pr.ends_on < p_today then 'ended'
                  when pr.starts_on > p_today then 'planned' else 'on' end)
$$;
revoke all on function hri.promo_json(hri.promotions, date) from public, anon, authenticated;

-- The products a promotion takes, with what it does to their price at each of its levels, and whether that goes
-- under the cost. The cost itself only for those who may see it.
create or replace function hri.promo_effect(p_org uuid, pr hri.promotions, p_see_cost boolean, p_limit integer default 300) returns jsonb
language sql stable as $$
  with items as (
    select p.id, p.name, p.name_ar, p.cost_price, lv.level, hri.price_for(p, null, lv.level) as base,
           (select coalesce(bool_or(hri.price_for(p, k, lv.level) * (100 - pr.value) / 100 < p.cost_price * k.units), false)
              from hri.product_packagings k where k.product_id = p.id and k.is_active and pr.kind = 'percent') as pack_under
      from hri.products p
      cross join unnest(pr.levels) lv(level)
     where p.org_id = p_org and p.is_active
       and (pr.scope = 'all' or (pr.scope = 'family' and p.family_id = pr.family_id) or (pr.scope = 'products' and p.id = any (pr.product_ids)))
       and (pr.kind <> 'x_for_y' or not p.sold_by_weight)
  ), priced as (
    select i.*, case pr.kind when 'percent' then round(i.base * (100 - pr.value) / 100, 2)
                             when 'price' then least(pr.value, i.base)
                             else round(i.base * pr.pay_qty / pr.buy_qty, 2) end as after
      from items i
  )
  select jsonb_build_object(
    'count', (select count(distinct id) from priced),
    'under', (select count(distinct id) from priced where cost_price > 0 and (after < cost_price or pack_under)),
    'items', coalesce((select jsonb_agg(jsonb_build_object('product_id', x.id, 'name', x.name, 'name_ar', x.name_ar, 'level', x.level,
                         'before', x.base, 'after', x.after, 'under_cost', x.cost_price > 0 and (x.after < x.cost_price or x.pack_under))
                         || case when p_see_cost then jsonb_build_object('cost', x.cost_price) else '{}'::jsonb end
                         order by (x.cost_price > 0 and (x.after < x.cost_price or x.pack_under)) desc, x.name, hri.level_rank(x.level))
                       from (select * from priced order by (cost_price > 0 and (after < cost_price or pack_under)) desc, name limit p_limit) x), '[]'::jsonb))
$$;
revoke all on function hri.promo_effect(uuid, hri.promotions, boolean, integer) from public, anon, authenticated;

create or replace function public.list_promotions(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'promos.manage');
  v_today date := hri.shop_today(p_org);
begin
  return coalesce((
    select jsonb_agg(hri.promo_json(pr, v_today) || jsonb_build_object(
             'products', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'name_ar', p.name_ar) order by p.name), '[]'::jsonb)
                            from hri.products p where p.id = any (pr.product_ids) and p.org_id = p_org),
             'family', (select jsonb_build_object('id', f.id, 'name', f.name, 'name_ar', f.name_ar) from hri.families f where f.id = pr.family_id),
             'used', (select jsonb_build_object('lines', count(*), 'tickets', count(distinct l.sale_id), 'saving', coalesce(sum(l.promo_saving), 0))
                        from hri.sale_lines l join hri.sales s on s.id = l.sale_id and s.status = 'completed'
                       where l.org_id = p_org and l.promo_id = pr.id))
           order by case when pr.stopped_at is not null or pr.ends_on < v_today then 1 else 0 end, pr.starts_on desc, pr.created_at desc)
      from hri.promotions pr where pr.org_id = p_org), '[]'::jsonb);
end $$;

-- p_promo = { id?, name, starts_on, ends_on, from_time?, to_time?, days?: [1..7], scope: products|family|all,
--             product_ids?: [uuid], family_id?, levels?: [detail…], kind: percent|price|x_for_y, value?, buy_qty?, pay_qty?,
--             confirm_below_cost?, dry_run? }
-- dry_run: nothing saved, the answer says what the promotion would do (the screen shows it before saving).
create or replace function public.save_promotion(p_org uuid, p_promo jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m      hri.memberships := hri.require(p_org, 'promos.manage', not coalesce((p_promo->>'dry_run')::boolean, false));
  v_id     uuid := (p_promo->>'id')::uuid;
  v_old    hri.promotions;
  pr       hri.promotions;
  v_ids    uuid[];
  v_n      integer;
  v_effect jsonb;
  v_dry    boolean := coalesce((p_promo->>'dry_run')::boolean, false);
  v_ok     boolean := coalesce((p_promo->>'confirm_below_cost')::boolean, false);
begin
  if v_id is not null then
    select * into v_old from hri.promotions where id = v_id and org_id = p_org for update;
    if not found then perform hri.fail('promo_not_found'); end if;
  end if;
  pr.id := coalesce(v_id, gen_random_uuid());
  pr.org_id := p_org;
  pr.name := left(trim(coalesce(p_promo->>'name', '')), 60);
  if pr.name = '' then perform hri.fail('name_required'); end if;

  begin
    pr.starts_on := (p_promo->>'starts_on')::date;
    pr.ends_on := (p_promo->>'ends_on')::date;
    pr.from_time := nullif(p_promo->>'from_time', '')::time;
    pr.to_time := nullif(p_promo->>'to_time', '')::time;
  exception when others then perform hri.fail('promo_bad_dates');
  end;
  if pr.starts_on is null or pr.ends_on is null or pr.ends_on < pr.starts_on then perform hri.fail('promo_bad_dates'); end if;
  if (pr.from_time is null) <> (pr.to_time is null) or pr.to_time <= pr.from_time then perform hri.fail('promo_bad_hours'); end if;

  if jsonb_typeof(p_promo->'days') = 'array' and jsonb_array_length(p_promo->'days') > 0 then
    if exists (select 1 from jsonb_array_elements_text(p_promo->'days') d where d !~ '^[1-7]$') then perform hri.fail('promo_bad_days'); end if;
    select array_agg(distinct d::smallint order by d::smallint) into pr.days from jsonb_array_elements_text(p_promo->'days') d;
    if cardinality(pr.days) = 7 then pr.days := null; end if;
  end if;

  pr.levels := '{detail}';
  if jsonb_typeof(p_promo->'levels') = 'array' and jsonb_array_length(p_promo->'levels') > 0 then
    if exists (select 1 from jsonb_array_elements_text(p_promo->'levels') x where x not in ('detail', 'demi_gros', 'gros')) then
      perform hri.fail('bad_value', jsonb_build_object('field', 'levels'));
    end if;
    select array_agg(x order by hri.level_rank(x)) into pr.levels from (select distinct x from jsonb_array_elements_text(p_promo->'levels') x) y;
  end if;

  pr.scope := coalesce(p_promo->>'scope', 'products');
  if pr.scope not in ('products', 'family', 'all') then perform hri.fail('bad_value', jsonb_build_object('field', 'scope')); end if;
  pr.product_ids := '{}';
  if pr.scope = 'products' then
    if jsonb_typeof(p_promo->'product_ids') = 'array' then
      select coalesce(array_agg(distinct x::uuid), '{}') into v_ids from jsonb_array_elements_text(p_promo->'product_ids') x;
    end if;
    if coalesce(cardinality(v_ids), 0) = 0 then perform hri.fail('promo_no_product'); end if;
    select count(*) into v_n from hri.products where org_id = p_org and id = any (v_ids);
    if v_n <> cardinality(v_ids) then perform hri.fail('product_not_found'); end if;
    pr.product_ids := v_ids;
  elsif pr.scope = 'family' then
    pr.family_id := (p_promo->>'family_id')::uuid;
    if pr.family_id is null or not exists (select 1 from hri.families where id = pr.family_id and org_id = p_org) then perform hri.fail('family_not_found'); end if;
  end if;

  pr.kind := p_promo->>'kind';
  if pr.kind is null or pr.kind not in ('percent', 'price', 'x_for_y') then perform hri.fail('bad_value', jsonb_build_object('field', 'kind')); end if;
  if pr.kind = 'percent' then
    pr.value := round((p_promo->>'value')::numeric, 2);
    if pr.value is null or pr.value <= 0 or pr.value > 90 then perform hri.fail('promo_bad_value'); end if;
  else
    -- A fixed price and "X achetés = Y payés" are for one product, sold by the unit.
    if pr.scope <> 'products' or cardinality(pr.product_ids) <> 1 then perform hri.fail('promo_one_product'); end if;
    if exists (select 1 from hri.products where id = pr.product_ids[1] and sold_by_weight) then perform hri.fail('promo_one_product'); end if;
    if pr.kind = 'price' then
      pr.value := round((p_promo->>'value')::numeric, 2);
      if pr.value is null or pr.value <= 0 or pr.value >= (select price_detail from hri.products where id = pr.product_ids[1]) and pr.levels = '{detail}' then
        perform hri.fail('promo_bad_value');
      end if;
    else
      pr.buy_qty := (p_promo->>'buy_qty')::integer;
      pr.pay_qty := (p_promo->>'pay_qty')::integer;
      if pr.buy_qty is null or pr.pay_qty is null or pr.buy_qty < 2 or pr.buy_qty > 100 or pr.pay_qty < 1 or pr.pay_qty >= pr.buy_qty then
        perform hri.fail('promo_bad_x_for_y');
      end if;
    end if;
  end if;

  -- Under the cost: said before saving, and only the owner may save it, knowingly.
  v_effect := hri.promo_effect(p_org, pr, hri.role_allows(p_org, v_m.role, 'cost.view'));
  if v_dry then
    return jsonb_build_object('ok', true, 'effect', v_effect, 'owner_only', (v_effect->>'under')::integer > 0);
  end if;
  pr.below_cost := (v_effect->>'under')::integer > 0;
  if pr.below_cost then
    if v_m.role <> 'owner' then perform hri.fail('promo_below_cost_owner', jsonb_build_object('n', (v_effect->>'under')::integer)); end if;
    if not v_ok then perform hri.fail('promo_below_cost', jsonb_build_object('n', (v_effect->>'under')::integer)); end if;
  end if;

  if v_id is null then
    insert into hri.promotions (id, org_id, name, starts_on, ends_on, from_time, to_time, days, scope, product_ids, family_id, levels,
                                kind, value, buy_qty, pay_qty, below_cost, created_by)
    values (pr.id, p_org, pr.name, pr.starts_on, pr.ends_on, pr.from_time, pr.to_time, pr.days, pr.scope, pr.product_ids, pr.family_id, pr.levels,
            pr.kind, pr.value, pr.buy_qty, pr.pay_qty, pr.below_cost, v_m.user_id);
  else
    update hri.promotions set name = pr.name, starts_on = pr.starts_on, ends_on = pr.ends_on, from_time = pr.from_time, to_time = pr.to_time,
           days = pr.days, scope = pr.scope, product_ids = pr.product_ids, family_id = pr.family_id, levels = pr.levels, kind = pr.kind,
           value = pr.value, buy_qty = pr.buy_qty, pay_qty = pr.pay_qty, below_cost = pr.below_cost, updated_at = now()
     where id = v_id;
  end if;
  perform hri.audit(p_org, 'promo.saved', 'promotion', pr.id, jsonb_build_object('name', pr.name, 'kind', pr.kind, 'value', pr.value,
    'buy_qty', pr.buy_qty, 'pay_qty', pr.pay_qty, 'from', pr.starts_on, 'to', pr.ends_on, 'below_cost', pr.below_cost, 'new', v_id is null));
  return jsonb_build_object('id', pr.id, 'below_cost', pr.below_cost, 'effect', v_effect);
end $$;

-- Stopped now: the tickets already sold keep their promotion; nothing more gets it.
create or replace function public.stop_promotion(p_org uuid, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m  hri.memberships := hri.require(p_org, 'promos.manage', true);
  pr   hri.promotions;
begin
  select * into pr from hri.promotions where id = p_id and org_id = p_org for update;
  if not found then perform hri.fail('promo_not_found'); end if;
  if pr.stopped_at is null then
    update hri.promotions set stopped_at = now(), stopped_by = v_m.user_id, updated_at = now() where id = p_id;
    perform hri.audit(p_org, 'promo.stopped', 'promotion', p_id, jsonb_build_object('name', pr.name));
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Taken away for good, only if no ticket used it (else stop it: the reports keep its name).
create or replace function public.delete_promotion(p_org uuid, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m  hri.memberships := hri.require(p_org, 'promos.manage', true);
  pr   hri.promotions;
begin
  select * into pr from hri.promotions where id = p_id and org_id = p_org for update;
  if not found then perform hri.fail('promo_not_found'); end if;
  if exists (select 1 from hri.sale_lines where org_id = p_org and promo_id = p_id) then perform hri.fail('promo_used'); end if;
  delete from hri.promotions where id = p_id;
  perform hri.audit(p_org, 'promo.deleted', 'promotion', p_id, jsonb_build_object('name', pr.name));
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── The till ─────────────────────────
-- What the till needs to show the promotions and the points the way the back end will apply them: the shop's
-- clock (its time zone and the server's now), the loyalty settings, and the promotions not over yet.
create or replace function public.till_promos(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'sales.create');
  v_loy   hri.loyalty := hri.loyalty_of(p_org);
  v_today date := hri.shop_today(p_org);
begin
  return jsonb_build_object(
    'timezone', (select timezone from hri.organizations where id = p_org),
    'now', now(),
    'loyalty', jsonb_build_object('enabled', v_loy.enabled, 'dh_per_point', v_loy.dh_per_point, 'point_value', v_loy.point_value,
                                  'min_use', v_loy.min_use, 'can_card', hri.role_allows(p_org, v_m.role, 'sales.loyalty_card')),
    'promotions', coalesce((select jsonb_agg(hri.promo_json(pr, v_today) order by pr.created_at, pr.id)
                              from hri.promotions pr
                             where pr.org_id = p_org and pr.stopped_at is null and pr.ends_on >= v_today - 1), '[]'::jsonb));
end $$;

-- ───────────────────────── Loyalty ─────────────────────────
create or replace function public.loyalty_settings(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m   hri.memberships := hri.require(p_org);
  v_loy hri.loyalty := hri.loyalty_of(p_org);
begin
  return jsonb_build_object('enabled', v_loy.enabled, 'dh_per_point', v_loy.dh_per_point, 'point_value', v_loy.point_value,
                            'min_use', v_loy.min_use,
                            'cards', (select count(*) from hri.customers c where c.org_id = p_org and c.is_active and c.points <> 0),
                            'points_out', (select coalesce(sum(c.points), 0) from hri.customers c where c.org_id = p_org and c.is_active and c.points > 0));
end $$;

-- p_settings = { enabled, dh_per_point, point_value, min_use }. The owner only.
create or replace function public.set_loyalty(p_org uuid, p_settings jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'org.manage', true);
  v_on    boolean := coalesce((p_settings->>'enabled')::boolean, false);
  v_dh    numeric := round((p_settings->>'dh_per_point')::numeric, 2);
  v_val   numeric := round((p_settings->>'point_value')::numeric, 4);
  v_min   integer;
begin
  if v_m.role <> 'owner' then perform hri.fail('forbidden', jsonb_build_object('permission', 'org.manage')); end if;
  if coalesce(p_settings->>'min_use', '') !~ '^[0-9]{1,7}$' then perform hri.fail('loyalty_bad_value'); end if;
  v_min := (p_settings->>'min_use')::integer;
  if v_dh is null or v_dh <= 0 or v_dh > 100000 or v_val is null or v_val <= 0 or v_val > 100 then perform hri.fail('loyalty_bad_value'); end if;
  insert into hri.loyalty (org_id, enabled, dh_per_point, point_value, min_use, updated_at, updated_by)
  values (p_org, v_on, v_dh, v_val, v_min, now(), v_m.user_id)
  on conflict (org_id) do update set enabled = excluded.enabled, dh_per_point = excluded.dh_per_point, point_value = excluded.point_value,
         min_use = excluded.min_use, updated_at = now(), updated_by = excluded.updated_by;
  perform hri.audit(p_org, 'loyalty.changed', 'organization', p_org,
    jsonb_build_object('enabled', v_on, 'dh_per_point', v_dh, 'point_value', v_val, 'min_use', v_min));
  return public.loyalty_settings(p_org);
end $$;

-- A customer's card: the points, what they are worth, and the last lines.
create or replace function public.customer_points(p_org uuid, p_customer uuid, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_m   hri.memberships := hri.require(p_org, 'sales.create');
  v_c   hri.customers;
  v_loy hri.loyalty := hri.loyalty_of(p_org);
begin
  select * into v_c from hri.customers where id = p_customer and org_id = p_org;
  if not found then perform hri.fail('customer_not_found'); end if;
  return jsonb_build_object(
    'customer_id', v_c.id, 'points', v_c.points, 'enabled', v_loy.enabled,
    'value', round(greatest(v_c.points, 0) * v_loy.point_value, 2),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'points', x.points, 'balance_after', x.balance_after,
                                          'created_at', x.created_at, 'note', x.note, 'ticket', x.ticket_code) order by x.id desc)
        from (select pl.*, s.ticket_code from hri.points_ledger pl left join hri.sales s on s.id = pl.sale_id
               where pl.org_id = p_org and pl.customer_id = v_c.id order by pl.id desc
               limit least(greatest(coalesce(p_limit, 50), 1), 500)) x), '[]'::jsonb));
end $$;

-- The owner puts points on a card or takes them off (a paper card carried over, a mistake), with a reason.
create or replace function public.adjust_points(p_org uuid, p_customer uuid, p_points integer, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'org.manage', true);
  v_c     hri.customers;
  v_after integer;
begin
  if v_m.role <> 'owner' then perform hri.fail('forbidden', jsonb_build_object('permission', 'org.manage')); end if;
  if length(trim(coalesce(p_note, ''))) < 3 then perform hri.fail('reason_required'); end if;
  if p_points is null or p_points = 0 or abs(p_points) > 1000000 then perform hri.fail('bad_value', jsonb_build_object('field', 'points')); end if;
  select * into v_c from hri.customers where id = p_customer and org_id = p_org for update;
  if not found then perform hri.fail('customer_not_found'); end if;
  v_after := hri.post_points(p_org, v_c.id, 'adjust', p_points, null, null, left(trim(p_note), 120));
  perform hri.audit(p_org, 'points.adjusted', 'customer', v_c.id, jsonb_build_object('customer', v_c.name, 'points', p_points, 'note', trim(p_note)));
  return jsonb_build_object('points', v_after);
end $$;

-- A loyalty card from a phone number, at the till: the customer who has that number, or a new card for it
-- (détail price, no credit). Answers the customer as the till's customer list gives it, with the points.
create or replace function public.loyalty_card(p_org uuid, p_phone text, p_name text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_m     hri.memberships := hri.require(p_org, 'sales.loyalty_card', true);
  v_digits text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_c     hri.customers;
  v_new   boolean := false;
begin
  if not (hri.loyalty_of(p_org)).enabled then perform hri.fail('loyalty_off'); end if;
  if v_digits !~ '^0[5-7][0-9]{8}$' and v_digits !~ '^[1-9][0-9]{8,13}$' then perform hri.fail('bad_phone'); end if;
  select * into v_c from hri.customers c
   where c.org_id = p_org and c.is_active and regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g') = v_digits
   order by c.created_at limit 1;
  if not found then
    insert into hri.customers (org_id, name, phone, price_level, credit_limit, created_by)
    values (p_org, coalesce(nullif(left(trim(coalesce(p_name, '')), 80), ''), v_digits), v_digits, 'detail', 0, v_m.user_id)
    returning * into v_c;
    v_new := true;
    perform hri.audit(p_org, 'loyalty.card_given', 'customer', v_c.id, jsonb_build_object('customer', v_c.name, 'phone', v_digits));
  end if;
  return jsonb_build_object('id', v_c.id, 'name', v_c.name, 'phone', v_c.phone, 'price_level', v_c.price_level,
    'credit_limit', v_c.credit_limit, 'balance', v_c.balance, 'available_credit', greatest(v_c.credit_limit - v_c.balance, 0),
    'over_limit', v_c.balance > v_c.credit_limit, 'is_active', v_c.is_active, 'points', v_c.points, 'new', v_new);
end $$;

-- ───────────────────────── The report ─────────────────────────
-- What the promotions and the points gave away in a period: in all, and promotion by promotion (completed tickets;
-- returns are not taken off, as in the sales by level).
create or replace function hri.promo_figures(p_org uuid, p_start timestamptz, p_end timestamptz, p_store uuid default null) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'saving', (select coalesce(sum(l.promo_saving), 0) from hri.sale_lines l join hri.sales s on s.id = l.sale_id
                where s.org_id = p_org and s.status = 'completed' and l.promo_id is not null and s.created_at >= p_start and s.created_at < p_end
                  and (p_store is null or s.store_id = p_store)),
    'by_promo', (select coalesce(jsonb_agg(to_jsonb(x) order by x.saving desc, x.name), '[]'::jsonb) from (
                   select l.promo_id as id, coalesce(pr.name, '—') as name, pr.kind, count(*) as lines, count(distinct l.sale_id) as tickets,
                          sum(l.promo_saving) as saving, sum(l.net_total) as total
                     from hri.sale_lines l join hri.sales s on s.id = l.sale_id left join hri.promotions pr on pr.id = l.promo_id
                    where s.org_id = p_org and s.status = 'completed' and l.promo_id is not null and s.created_at >= p_start and s.created_at < p_end
                      and (p_store is null or s.store_id = p_store)
                    group by l.promo_id, pr.name, pr.kind) x),
    'points', (select jsonb_build_object('tickets', count(*) filter (where s.points_used > 0), 'used', coalesce(sum(s.points_used), 0),
                                         'worth', coalesce(sum(s.points_value), 0), 'earned', coalesce(sum(s.points_earned), 0))
                 from hri.sales s
                where s.org_id = p_org and s.status = 'completed' and s.created_at >= p_start and s.created_at < p_end
                  and (p_store is null or s.store_id = p_store)))
$$;
revoke all on function hri.promo_figures(uuid, timestamptz, timestamptz, uuid) from public, anon, authenticated;

-- Everything a period report shows, as before, with sales.promos: what the promotions and the points gave away.
alter function hri.period_figures(uuid, date, date, uuid) rename to period_figures_before_promo;
create or replace function hri.period_figures(p_org uuid, p_from date, p_to date, p_store uuid default null) returns jsonb
language plpgsql stable as $$
declare
  f    jsonb := hri.period_figures_before_promo(p_org, p_from, p_to, p_store);
  v_tz text := (select timezone from hri.organizations where id = p_org);
begin
  return jsonb_set(f, '{sales,promos}', hri.promo_figures(p_org, p_from::timestamp at time zone v_tz, (p_to + 1)::timestamp at time zone v_tz, p_store));
end $$;
revoke all on function hri.period_figures(uuid, date, date, uuid) from public, anon, authenticated;
revoke all on function hri.period_figures_before_promo(uuid, date, date, uuid) from public, anon, authenticated;

-- ───────────────────────── An annex's copy ─────────────────────────
-- What an annex till needs to sell like the main till: the promotions, the loyalty settings and the cards' points.
create or replace function hri.promo_copy(p_org uuid, p_cards boolean) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'promotions', coalesce((select jsonb_agg(to_jsonb(pr)) from hri.promotions pr where pr.org_id = p_org), '[]'::jsonb),
    'loyalty', to_jsonb(hri.loyalty_of(p_org)),
    'points', case when p_cards then coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'points', c.points))
                                                 from hri.customers c where c.org_id = p_org and c.points <> 0), '[]'::jsonb)
                   else '[]'::jsonb end)
$$;
revoke all on function hri.promo_copy(uuid, boolean) from public, anon, authenticated;

-- On the annex: the copy taken as it came (a copy from an older main till, with none of it, changes nothing).
create or replace function hri.promo_take_copy(p_org uuid, p_copy jsonb) returns void
language plpgsql as $$
begin
  if jsonb_typeof(p_copy) is distinct from 'object' then return; end if;
  delete from hri.promotions where org_id = p_org;
  insert into hri.promotions (id, org_id, name, starts_on, ends_on, from_time, to_time, days, scope, product_ids, family_id, levels,
                              kind, value, buy_qty, pay_qty, below_cost, stopped_at, created_at, updated_at)
  select x.id, p_org, x.name, x.starts_on, x.ends_on, x.from_time, x.to_time, x.days, x.scope, x.product_ids,
         case when exists (select 1 from hri.families f where f.id = x.family_id) then x.family_id end, x.levels,
         x.kind, x.value, x.buy_qty, x.pay_qty, x.below_cost, x.stopped_at, x.created_at, x.updated_at
    from jsonb_populate_recordset(null::hri.promotions, coalesce(p_copy->'promotions', '[]'::jsonb)) x;
  if jsonb_typeof(p_copy->'loyalty') = 'object' then
    insert into hri.loyalty (org_id, enabled, dh_per_point, point_value, min_use)
    select p_org, x.enabled, x.dh_per_point, x.point_value, x.min_use from jsonb_populate_record(null::hri.loyalty, p_copy->'loyalty') x
    on conflict (org_id) do update set enabled = excluded.enabled, dh_per_point = excluded.dh_per_point,
           point_value = excluded.point_value, min_use = excluded.min_use, updated_at = now();
  end if;
  update hri.customers set points = 0 where org_id = p_org and points <> 0;
  update hri.customers c set points = (x->>'points')::integer
    from jsonb_array_elements(coalesce(p_copy->'points', '[]'::jsonb)) x where c.id = (x->>'id')::uuid and c.org_id = p_org;
end $$;
revoke all on function hri.promo_take_copy(uuid, jsonb) from public, anon, authenticated;

-- ───────────────────────── Grants ─────────────────────────
revoke execute on function public.list_promotions(uuid) from public, anon;
grant execute on function public.list_promotions(uuid) to authenticated;
revoke execute on function public.save_promotion(uuid, jsonb) from public, anon;
grant execute on function public.save_promotion(uuid, jsonb) to authenticated;
revoke execute on function public.stop_promotion(uuid, uuid) from public, anon;
grant execute on function public.stop_promotion(uuid, uuid) to authenticated;
revoke execute on function public.delete_promotion(uuid, uuid) from public, anon;
grant execute on function public.delete_promotion(uuid, uuid) to authenticated;
revoke execute on function public.till_promos(uuid) from public, anon;
grant execute on function public.till_promos(uuid) to authenticated;
revoke execute on function public.loyalty_settings(uuid) from public, anon;
grant execute on function public.loyalty_settings(uuid) to authenticated;
revoke execute on function public.set_loyalty(uuid, jsonb) from public, anon;
grant execute on function public.set_loyalty(uuid, jsonb) to authenticated;
revoke execute on function public.customer_points(uuid, uuid, integer) from public, anon;
grant execute on function public.customer_points(uuid, uuid, integer) to authenticated;
revoke execute on function public.adjust_points(uuid, uuid, integer, text) from public, anon;
grant execute on function public.adjust_points(uuid, uuid, integer, text) to authenticated;
revoke execute on function public.loyalty_card(uuid, text, text) from public, anon;
grant execute on function public.loyalty_card(uuid, text, text) to authenticated;
