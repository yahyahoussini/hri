-- HRI · 01 · Tables
--
-- Every business table lives in the private schema "hri". The app never reads
-- or writes these tables directly: it calls the functions in "public" (see the
-- api_* migrations), and each function checks who is asking and what their
-- role allows. Row level security is switched on for every table at the end
-- (see 0900_security.sql) with no policy at all, so a direct query from a
-- signed-in user returns nothing even if the schema were exposed by mistake.
--
-- Two rules run through the whole model:
--   1. Stock, customer debt, supplier debt and till cash are LEDGERS. A balance
--      only changes by adding a movement line; nothing edits a balance by hand.
--   2. Every row carries org_id, the shop's own space. Nothing crosses it.

create schema if not exists hri;

-- ───────────────────────── The business (tenant) ─────────────────────────
create table hri.organizations (
  id                        uuid primary key default gen_random_uuid(),
  name                      text not null check (length(trim(name)) between 2 and 120),
  city                      text,
  phone                     text,
  ice                       text,                    -- Identifiant Commun de l'Entreprise
  currency                  text not null default 'MAD',
  timezone                  text not null default 'Africa/Casablanca',
  default_lang              text not null default 'fr' check (default_lang in ('ar', 'fr', 'en')),
  -- trial: testing · active: switched on after payment · suspended: read only
  status                    text not null default 'trial' check (status in ('trial', 'active', 'suspended')),
  plan                      text not null default 'start',
  trial_ends_at             timestamptz,
  activated_at              timestamptz,
  -- Rules the owner can tune
  allow_negative_stock      boolean not null default true,
  cashier_max_discount_pct  numeric(5,2) not null default 5 check (cashier_max_discount_pct between 0 and 100),
  default_vat_rate          numeric(5,2) not null default 20 check (default_vat_rate between 0 and 100),
  address                   text,
  ticket_footer             text,                    -- the line printed under every ticket
  closing_time              time not null default '21:00',   -- the day's report is due after this hour
  report_email              text,                    -- where the reports go
  report_whatsapp           text,
  -- The licence. The program is sold per shop: for life, by the month or by the year.
  -- These columns are only ever written by hri.apply_licence, after the code's signature was checked.
  licence_kind              text not null default 'trial' check (licence_kind in ('trial', 'lifetime', 'monthly', 'yearly')),
  licence_until             timestamptz,             -- end of the paid period (null for trial and lifetime)
  licence_grace_days        integer not null default 7 check (licence_grace_days between 0 and 60),
  licence_id                text,
  licence_client            text,
  max_registers             integer not null default 1 check (max_registers between 1 and 50),
  service_until             timestamptz,             -- updates and help included until then (lifetime licences)
  created_by                uuid,
  created_at                timestamptz not null default now()
);

-- ───────────────────────── The parts of the program ─────────────────────────
-- HRI is sold in parts. "core" parts are always on; the others are switched on
-- or off per shop by the licence (hri.org_modules). No row = on, so a shop on
-- trial sees everything.
create table hri.modules (
  key   text primary key,
  sort  integer not null,
  core  boolean not null default false
);

create table hri.org_modules (
  org_id      uuid not null references hri.organizations (id) on delete cascade,
  module      text not null references hri.modules (key) on delete cascade,
  enabled     boolean not null,
  updated_at  timestamptz not null default now(),
  primary key (org_id, module)
);

-- People who run the platform itself (they switch shops on after payment).
create table hri.platform_admins (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now()
);

create table hri.profiles (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  full_name   text not null default '',
  phone       text,
  lang        text not null default 'fr' check (lang in ('ar', 'fr', 'en')),
  created_at  timestamptz not null default now()
);

-- ───────────────────────── Shops, stock rooms, tills ─────────────────────────
create table hri.stores (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references hri.organizations (id) on delete cascade,
  name        text not null check (length(trim(name)) > 0),
  city        text,
  address     text,
  phone       text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

-- A place where stock sits: the shop floor (comptoir) or a depot.
create table hri.warehouses (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references hri.organizations (id) on delete cascade,
  store_id    uuid references hri.stores (id) on delete set null,
  name        text not null check (length(trim(name)) > 0),
  kind        text not null default 'shop' check (kind in ('shop', 'depot')),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

-- A till. Each till numbers its own tickets and its own closing (Z) reports.
create table hri.registers (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references hri.organizations (id) on delete cascade,
  store_id        uuid not null references hri.stores (id),
  warehouse_id    uuid not null references hri.warehouses (id),   -- sales take stock from here
  name            text not null,
  code            text not null check (code ~ '^[A-Z0-9]{1,6}$'),
  next_ticket_no  integer not null default 1,
  next_z_no       integer not null default 1,
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  unique (org_id, code)
);

-- ───────────────────────── People and access ─────────────────────────
-- Three access levels: owner (propriétaire), gerant (admin / gérant), caissier (la caisse).
create table hri.memberships (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references hri.organizations (id) on delete cascade,
  user_id           uuid not null references auth.users (id) on delete cascade,
  role              text not null check (role in ('owner', 'gerant', 'caissier')),
  store_id          uuid references hri.stores (id) on delete set null,  -- when set, this person works in that shop only
  is_active         boolean not null default true,
  -- PIN used to approve a blocked step at the till. Only a salted hash is kept.
  pin_salt          text,
  pin_hash          text,
  pin_failed        integer not null default 0,
  pin_locked_until  timestamptz,
  created_by        uuid,
  created_at        timestamptz not null default now(),
  unique (org_id, user_id)
);
create unique index one_owner_per_org on hri.memberships (org_id) where role = 'owner';

create table hri.invitations (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references hri.organizations (id) on delete cascade,
  email        text not null,
  full_name    text,
  role         text not null check (role in ('gerant', 'caissier')),
  store_id     uuid references hri.stores (id) on delete set null,
  token        uuid not null default gen_random_uuid() unique,
  status       text not null default 'pending' check (status in ('pending', 'accepted', 'revoked')),
  invited_by   uuid not null,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null default now() + interval '14 days',
  accepted_by  uuid,
  accepted_at  timestamptz
);
create unique index one_pending_invitation_per_email on hri.invitations (org_id, lower(email)) where status = 'pending';

-- The list of things a role may be allowed to do, with the default for each role.
-- The owner always has everything. "locked" rights can never be given to another role.
create table hri.permissions (
  key       text primary key,
  grp       text not null,
  sort      integer not null,
  gerant    boolean not null,
  caissier  boolean not null,
  locked    boolean not null default false,
  module    text not null default 'till' references hri.modules (key)   -- the part of the program this right belongs to
);

-- What an owner changed from the defaults, for their own shop only.
create table hri.role_permissions (
  org_id      uuid not null references hri.organizations (id) on delete cascade,
  role        text not null check (role in ('gerant', 'caissier')),
  permission  text not null references hri.permissions (key) on delete cascade,
  allowed     boolean not null,
  updated_by  uuid,
  updated_at  timestamptz not null default now(),
  primary key (org_id, role, permission)
);

-- One-time approvals: a manager types their PIN at the till to let one blocked step through.
create table hri.approvals (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references hri.organizations (id) on delete cascade,
  approver_id   uuid not null,
  requested_by  uuid not null,
  permissions   text[] not null,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null,
  used_at       timestamptz,
  used_for      text
);

-- ───────────────────────── Catalogue ─────────────────────────
create table hri.families (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references hri.organizations (id) on delete cascade,
  name        text not null check (length(trim(name)) > 0),
  name_ar     text,
  color       text,
  sort        integer not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

-- Prices include VAT (TTC), as shown to the customer.
-- Three price levels: détail, demi-gros, gros. A missing level falls back to the one above it.
create table hri.products (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references hri.organizations (id) on delete cascade,
  family_id        uuid references hri.families (id) on delete set null,
  name             text not null check (length(trim(name)) > 0),
  name_ar          text,
  sku              text,
  unit             text not null default 'piece' check (unit in ('piece', 'kg', 'l', 'm')),
  sold_by_weight   boolean not null default false,          -- decimal quantities allowed
  vat_rate         numeric(5,2) not null default 20 check (vat_rate between 0 and 100),
  price_detail     numeric(14,2) not null check (price_detail >= 0),
  price_demi_gros  numeric(14,2) check (price_demi_gros >= 0),
  price_gros       numeric(14,2) check (price_gros >= 0),
  cost_price       numeric(14,4) not null default 0 check (cost_price >= 0),  -- weighted average cost per base unit
  track_stock      boolean not null default true,
  min_stock        numeric(14,3) not null default 0,
  is_active        boolean not null default true,
  created_by       uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create unique index products_sku_per_org on hri.products (org_id, lower(sku)) where sku is not null;
create index products_org_family on hri.products (org_id, family_id);

-- Other ways to sell the same product: a carton of 12, a sack of 25 kg…
create table hri.product_packagings (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references hri.organizations (id) on delete cascade,
  product_id       uuid not null references hri.products (id) on delete cascade,
  label            text not null check (length(trim(label)) > 0),
  label_ar         text,
  units            numeric(14,3) not null check (units > 0),   -- base units inside one pack
  price_detail     numeric(14,2) check (price_detail >= 0),    -- empty = unit price × units
  price_demi_gros  numeric(14,2) check (price_demi_gros >= 0),
  price_gros       numeric(14,2) check (price_gros >= 0),
  is_active        boolean not null default true
);
create index packagings_product on hri.product_packagings (product_id);

create table hri.product_barcodes (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references hri.organizations (id) on delete cascade,
  product_id    uuid not null references hri.products (id) on delete cascade,
  packaging_id  uuid references hri.product_packagings (id) on delete cascade,
  barcode       text not null check (length(trim(barcode)) > 0),
  unique (org_id, barcode)
);

-- ───────────────────────── Stock (ledger) ─────────────────────────
create table hri.stock_movements (
  id            bigint generated always as identity primary key,
  org_id        uuid not null references hri.organizations (id) on delete cascade,
  warehouse_id  uuid not null references hri.warehouses (id),
  product_id    uuid not null references hri.products (id),
  qty_delta     numeric(14,3) not null check (qty_delta <> 0),
  kind          text not null check (kind in ('opening', 'sale', 'return', 'void', 'purchase', 'supplier_return', 'transfer_in', 'transfer_out', 'adjustment', 'inventory', 'loss')),
  ref_type      text,
  ref_id        uuid,
  unit_cost     numeric(14,4),
  note          text,
  created_by    uuid,
  created_at    timestamptz not null default now()
);
create index stock_movements_product on hri.stock_movements (org_id, product_id, created_at desc);

-- The running total per stock room, kept in step by hri.move_stock only.
create table hri.stock_levels (
  org_id        uuid not null references hri.organizations (id) on delete cascade,
  warehouse_id  uuid not null references hri.warehouses (id),
  product_id    uuid not null references hri.products (id) on delete cascade,
  qty           numeric(14,3) not null default 0,
  updated_at    timestamptz not null default now(),
  primary key (warehouse_id, product_id)
);
create index stock_levels_org_product on hri.stock_levels (org_id, product_id);

-- ───────────────────────── Customers and their credit book ─────────────────────────
create table hri.customers (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references hri.organizations (id) on delete cascade,
  name          text not null check (length(trim(name)) > 0),
  phone         text,
  city          text,
  address       text,
  ice           text,
  price_level   text not null default 'detail' check (price_level in ('detail', 'demi_gros', 'gros')),
  credit_limit  numeric(14,2) not null default 0 check (credit_limit >= 0),
  balance       numeric(14,2) not null default 0 check (balance >= 0),          -- what the customer owes now
  opening_due   numeric(14,2) not null default 0 check (opening_due >= 0),      -- unpaid part of the debt carried over from the paper book
  is_active     boolean not null default true,
  note          text,
  created_by    uuid,
  created_at    timestamptz not null default now()
);
create index customers_org_name on hri.customers (org_id, lower(name));

create table hri.customer_ledger (
  id             bigint generated always as identity primary key,
  org_id         uuid not null references hri.organizations (id) on delete cascade,
  customer_id    uuid not null references hri.customers (id) on delete cascade,
  kind           text not null check (kind in ('opening', 'sale', 'payment', 'return', 'void', 'cheque_bounced', 'adjustment')),
  amount         numeric(14,2) not null,          -- plus = owes more, minus = owes less
  balance_after  numeric(14,2) not null,
  ref_type       text,
  ref_id         uuid,
  note           text,
  created_by     uuid,
  created_at     timestamptz not null default now()
);
create index customer_ledger_customer on hri.customer_ledger (customer_id, id desc);

-- ───────────────────────── The till: sessions and cash ─────────────────────────
create table hri.cash_sessions (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references hri.organizations (id) on delete cascade,
  store_id       uuid not null references hri.stores (id),
  register_id    uuid not null references hri.registers (id),
  status         text not null default 'open' check (status in ('open', 'closed')),
  opened_by      uuid not null,
  opened_at      timestamptz not null default now(),
  opening_float  numeric(14,2) not null default 0 check (opening_float >= 0),
  closed_by      uuid,
  closed_at      timestamptz,
  expected_cash  numeric(14,2),
  counted_cash   numeric(14,2),
  difference     numeric(14,2),
  z_no           integer,
  note           text
);
create unique index one_open_session_per_register on hri.cash_sessions (register_id) where status = 'open';

create table hri.cash_movements (
  id               bigint generated always as identity primary key,
  org_id           uuid not null references hri.organizations (id) on delete cascade,
  cash_session_id  uuid not null references hri.cash_sessions (id) on delete cascade,
  kind             text not null check (kind in ('sale', 'debt_payment', 'refund', 'void', 'cash_in', 'cash_out', 'expense', 'supplier_payment', 'salary')),
  amount           numeric(14,2) not null,        -- plus = into the drawer, minus = out of it
  ref_type         text,
  ref_id           uuid,
  note             text,
  created_by       uuid,
  created_at       timestamptz not null default now()
);
create index cash_movements_session on hri.cash_movements (cash_session_id);

-- ───────────────────────── Cheques ─────────────────────────
create table hri.suppliers (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references hri.organizations (id) on delete cascade,
  name        text not null check (length(trim(name)) > 0),
  phone       text,
  city        text,
  ice         text,
  balance     numeric(14,2) not null default 0,   -- what the shop owes this supplier
  is_active   boolean not null default true,
  note        text,
  created_at  timestamptz not null default now()
);

create table hri.cheques (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references hri.organizations (id) on delete cascade,
  direction     text not null default 'received' check (direction in ('received', 'issued')),
  customer_id   uuid references hri.customers (id) on delete set null,
  supplier_id   uuid references hri.suppliers (id) on delete set null,
  bank          text,
  number        text not null,
  amount        numeric(14,2) not null check (amount > 0),
  due_date      date not null,
  status        text not null default 'holding' check (status in ('holding', 'deposited', 'cleared', 'bounced', 'cancelled')),
  source_type   text,                              -- 'sale' or 'customer_payment'
  source_id     uuid,
  created_by    uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index cheques_org_due on hri.cheques (org_id, status, due_date);

-- ───────────────────────── Sales ─────────────────────────
create table hri.sales (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references hri.organizations (id) on delete cascade,
  store_id         uuid not null references hri.stores (id),
  register_id      uuid not null references hri.registers (id),
  cash_session_id  uuid not null references hri.cash_sessions (id),
  ticket_no        integer not null,
  ticket_code      text not null,
  customer_id      uuid references hri.customers (id),
  price_level      text not null check (price_level in ('detail', 'demi_gros', 'gros')),
  status           text not null default 'completed' check (status in ('completed', 'voided')),
  subtotal         numeric(14,2) not null default 0,
  discount_total   numeric(14,2) not null default 0,
  vat_total        numeric(14,2) not null default 0,
  total            numeric(14,2) not null default 0,
  paid_total       numeric(14,2) not null default 0,
  change_given     numeric(14,2) not null default 0,
  credit_amount    numeric(14,2) not null default 0,   -- part of the ticket put on the customer's account
  due_remaining    numeric(14,2) not null default 0 check (due_remaining >= 0),  -- still unpaid from that part
  cashier_id       uuid not null,
  approved_by      uuid,
  client_uuid      uuid not null,                       -- made by the till; sending the same sale twice saves it once
  note             text,
  created_at       timestamptz not null default now(),
  voided_at        timestamptz,
  voided_by        uuid,
  void_reason      text,
  unique (org_id, client_uuid),
  unique (register_id, ticket_no)
);
create index sales_org_created on hri.sales (org_id, created_at desc);
create index sales_customer_due on hri.sales (customer_id, created_at) where due_remaining > 0;
create index sales_session on hri.sales (cash_session_id);

create table hri.sale_lines (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references hri.organizations (id) on delete cascade,
  sale_id       uuid not null references hri.sales (id) on delete cascade,
  line_no       integer not null,
  product_id    uuid not null references hri.products (id),
  packaging_id  uuid references hri.product_packagings (id),
  label         text not null,
  qty           numeric(14,3) not null check (qty > 0),        -- as sold (units or packs)
  unit_qty      numeric(14,3) not null check (unit_qty > 0),   -- in base units, for stock
  list_price    numeric(14,2) not null,                        -- price of the customer's level at that moment
  unit_price    numeric(14,2) not null,                        -- price actually charged
  discount      numeric(14,2) not null default 0,
  vat_rate      numeric(5,2) not null,
  line_total    numeric(14,2) not null,                        -- qty × unit_price − discount
  net_total     numeric(14,2) not null,                        -- after the ticket-level discount share
  unit_cost     numeric(14,4) not null default 0,              -- cost per base unit at that moment
  returned_qty  numeric(14,3) not null default 0,
  returned_amount numeric(14,2) not null default 0
);
create index sale_lines_sale on hri.sale_lines (sale_id);
create index sale_lines_product on hri.sale_lines (org_id, product_id);

create table hri.sale_payments (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references hri.organizations (id) on delete cascade,
  sale_id    uuid not null references hri.sales (id) on delete cascade,
  method     text not null check (method in ('cash', 'card', 'cheque', 'transfer')),
  amount     numeric(14,2) not null check (amount > 0),
  cheque_id  uuid references hri.cheques (id)
);
create index sale_payments_sale on hri.sale_payments (sale_id);

-- Money a customer brings in later to pay down their debt (versement).
create table hri.customer_payments (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references hri.organizations (id) on delete cascade,
  customer_id      uuid not null references hri.customers (id),
  store_id         uuid references hri.stores (id),
  cash_session_id  uuid references hri.cash_sessions (id),
  method           text not null check (method in ('cash', 'card', 'cheque', 'transfer')),
  amount           numeric(14,2) not null check (amount > 0),
  cheque_id        uuid references hri.cheques (id),
  status           text not null default 'valid' check (status in ('valid', 'bounced')),
  received_by      uuid not null,
  note             text,
  client_uuid      uuid not null,
  created_at       timestamptz not null default now(),
  unique (org_id, client_uuid)
);
create index customer_payments_customer on hri.customer_payments (customer_id, created_at desc);

-- Which unpaid ticket each payment went to. The oldest debt is paid first.
create table hri.payment_allocations (
  id           bigint generated always as identity primary key,
  org_id       uuid not null references hri.organizations (id) on delete cascade,
  customer_id  uuid not null references hri.customers (id) on delete cascade,
  payment_id   uuid references hri.customer_payments (id) on delete cascade,
  sale_id      uuid references hri.sales (id),   -- empty = the debt carried over from the paper book
  amount       numeric(14,2) not null check (amount > 0),
  source       text not null default 'payment' check (source in ('payment', 'return', 'adjustment'))
);
create index payment_allocations_payment on hri.payment_allocations (payment_id);

create table hri.sale_returns (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references hri.organizations (id) on delete cascade,
  sale_id          uuid not null references hri.sales (id),
  store_id         uuid not null references hri.stores (id),
  register_id      uuid references hri.registers (id),
  cash_session_id  uuid references hri.cash_sessions (id),
  total            numeric(14,2) not null,
  debt_reduced     numeric(14,2) not null default 0,
  cash_refunded    numeric(14,2) not null default 0,
  reason           text,
  created_by       uuid not null,
  approved_by      uuid,
  client_uuid      uuid not null,
  created_at       timestamptz not null default now(),
  unique (org_id, client_uuid)
);

create table hri.sale_return_lines (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references hri.organizations (id) on delete cascade,
  return_id     uuid not null references hri.sale_returns (id) on delete cascade,
  sale_line_id  uuid not null references hri.sale_lines (id),
  product_id    uuid not null references hri.products (id),
  qty           numeric(14,3) not null check (qty > 0),
  unit_qty      numeric(14,3) not null,
  amount        numeric(14,2) not null,
  restocked     boolean not null default true
);

-- ───────────────────────── Suppliers and purchases ─────────────────────────
create table hri.supplier_ledger (
  id             bigint generated always as identity primary key,
  org_id         uuid not null references hri.organizations (id) on delete cascade,
  supplier_id    uuid not null references hri.suppliers (id) on delete cascade,
  kind           text not null check (kind in ('opening', 'purchase', 'payment', 'return', 'cheque_bounced', 'adjustment')),
  amount         numeric(14,2) not null,          -- plus = the shop owes more
  balance_after  numeric(14,2) not null,
  ref_type       text,
  ref_id         uuid,
  note           text,
  created_by     uuid,
  created_at     timestamptz not null default now()
);

create table hri.purchases (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references hri.organizations (id) on delete cascade,
  supplier_id   uuid references hri.suppliers (id),
  warehouse_id  uuid not null references hri.warehouses (id),
  ref_no        text,
  total         numeric(14,2) not null default 0,
  paid          numeric(14,2) not null default 0,
  note          text,
  created_by    uuid not null,
  client_uuid   uuid not null,
  created_at    timestamptz not null default now(),
  unique (org_id, client_uuid)
);

create table hri.purchase_lines (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references hri.organizations (id) on delete cascade,
  purchase_id  uuid not null references hri.purchases (id) on delete cascade,
  product_id   uuid not null references hri.products (id),
  qty          numeric(14,3) not null check (qty > 0),      -- base units
  unit_cost    numeric(14,4) not null check (unit_cost >= 0),
  line_total   numeric(14,2) not null
);

-- ───────────────────────── Stock room work ─────────────────────────
create table hri.stock_transfers (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references hri.organizations (id) on delete cascade,
  from_warehouse_id  uuid not null references hri.warehouses (id),
  to_warehouse_id    uuid not null references hri.warehouses (id),
  note               text,
  created_by         uuid not null,
  created_at         timestamptz not null default now(),
  check (from_warehouse_id <> to_warehouse_id)
);

create table hri.stock_transfer_lines (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references hri.organizations (id) on delete cascade,
  transfer_id  uuid not null references hri.stock_transfers (id) on delete cascade,
  product_id   uuid not null references hri.products (id),
  qty          numeric(14,3) not null check (qty > 0)
);

create table hri.inventory_counts (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references hri.organizations (id) on delete cascade,
  warehouse_id  uuid not null references hri.warehouses (id),
  note          text,
  created_by    uuid not null,
  created_at    timestamptz not null default now()
);

create table hri.inventory_count_lines (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references hri.organizations (id) on delete cascade,
  count_id      uuid not null references hri.inventory_counts (id) on delete cascade,
  product_id    uuid not null references hri.products (id),
  expected_qty  numeric(14,3) not null,
  counted_qty   numeric(14,3) not null,
  difference    numeric(14,3) not null
);

create table hri.expenses (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references hri.organizations (id) on delete cascade,
  store_id         uuid references hri.stores (id),
  cash_session_id  uuid references hri.cash_sessions (id),   -- set when the money came out of a till
  category         text not null,
  amount           numeric(14,2) not null check (amount > 0),
  note             text,
  created_by       uuid not null,
  created_at       timestamptz not null default now()
);

-- ───────────────────────── Who did what ─────────────────────────
create table hri.audit_log (
  id          bigint generated always as identity primary key,
  org_id      uuid not null references hri.organizations (id) on delete cascade,
  user_id     uuid,
  action      text not null,
  entity      text,
  entity_id   uuid,
  data        jsonb,
  created_at  timestamptz not null default now()
);
create index audit_log_org on hri.audit_log (org_id, id desc);

create index stores_org on hri.stores (org_id);
create index warehouses_org on hri.warehouses (org_id);
create index memberships_user on hri.memberships (user_id);
create index families_org on hri.families (org_id);
create index suppliers_org on hri.suppliers (org_id);
create index expenses_org on hri.expenses (org_id, created_at desc);
