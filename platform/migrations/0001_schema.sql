-- HRI back office · 01 · Tables
-- The seller's own books: his clients (the shops), what was agreed with each one,
-- the licence codes made for them, what they paid, the backups they sent, and a
-- journal of everything done. This database belongs to the back office alone; it
-- never holds a shop's sales (those stay in the shop, or inside its backup file).

create schema if not exists platform;

-- One row: the seller's own details and a few counters.
create table platform.settings (
  id                 boolean primary key default true check (id),
  seller_name        text,
  seller_phone       text,
  seller_whatsapp    text,
  seller_email       text,
  trial_days         integer not null default 14 check (trial_days between 1 and 90),
  auto_lock_minutes  integer not null default 15 check (auto_lock_minutes between 1 and 240),
  keep_backups       integer not null default 5 check (keep_backups between 1 and 50),
  next_licence_no    integer not null default 1,
  next_receipt_no    integer not null default 1,
  status_serial      integer not null default 0,        -- serial of the last published list of stopped licences
  status_dirty       boolean not null default false,    -- a licence was stopped or brought back since that list
  last_export_at     timestamptz,
  demo_loaded        boolean not null default false,
  created_at         timestamptz not null default now()
);
insert into platform.settings default values;

-- The people who may open the back office.
create table platform.accounts (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (length(trim(name)) between 2 and 80),
  email         text not null check (position('@' in email) > 1),
  role          text not null check (role in ('owner', 'sales', 'support')),
  salt          text not null,
  iterations    integer not null check (iterations >= 1000),
  pass_hash     text not null check (pass_hash ~ '^[0-9a-f]{64}$'),
  failed        integer not null default 0,
  locked_until  timestamptz,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  last_sign_in  timestamptz
);
create unique index accounts_email on platform.accounts (lower(email));
create unique index one_owner on platform.accounts ((true)) where role = 'owner';

-- The keys that sign licence codes. The private half only ever sits here inside a passphrase box.
create table platform.signing_keys (
  public_key  text primary key,
  sealed      jsonb,                                  -- null for the public demo key
  is_demo     boolean not null default false,
  is_active   boolean not null default true,
  created_by  uuid,
  created_at  timestamptz not null default now()
);
create unique index one_active_key on platform.signing_keys ((true)) where is_active;

-- A client: one shop, with what was agreed.
create table platform.clients (
  id             uuid primary key default gen_random_uuid(),
  shop_name      text not null check (length(trim(shop_name)) between 2 and 120),
  owner_name     text,
  phone          text,
  whatsapp       text,
  email          text,
  city           text,
  address        text,
  ice            text,
  notes          text,
  -- the contract
  kind           text not null default 'trial' check (kind in ('trial', 'lifetime', 'monthly', 'yearly')),
  price          numeric(12,2) not null default 0 check (price >= 0),   -- per month, per year, or once; agreed client by client
  currency       text not null default 'MAD',
  started_on     date not null,
  paid_until     date,                                 -- last paid day (last day of the trial); null for a lifetime licence
  grace_days     integer not null default 7 check (grace_days between 0 and 60),
  tills          integer not null default 1 check (tills between 1 and 50),
  service_until  date,                                 -- lifetime: help and updates included until then
  modules        text[] not null default '{credit,stock,purchases,charges,staff,reports,backup}',
  -- the client's agreement to let the seller open his data
  consent_on     date,
  consent_how    text,
  org_id         uuid,                                 -- the shop's own id, learnt from its first backup
  lost_on        date,
  lost_reason    text,
  is_demo        boolean not null default false,
  created_by     uuid,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (kind = 'lifetime' or paid_until is not null)
);
create unique index clients_org on platform.clients (org_id) where org_id is not null;
create index clients_name on platform.clients (lower(shop_name));

-- The computers of a client (the code each shop program shows in its settings).
create table platform.devices (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references platform.clients (id) on delete cascade,
  code        text not null check (code ~ '^[A-Z0-9]{4}-[A-Z0-9]{4}$'),
  name        text,
  created_at  timestamptz not null default now(),
  unique (client_id, code)
);

-- What a client was asked to pay…
create table platform.charges (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references platform.clients (id) on delete cascade,
  kind          text not null check (kind in ('first', 'period', 'lifetime', 'extra')),
  charged_on    date not null,
  amount        numeric(12,2) not null check (amount > 0),
  period_from   date,
  period_to     date,
  note          text,
  cancelled_at  timestamptz,
  cancel_reason text,
  created_by    uuid,
  created_at    timestamptz not null default now()
);
create index charges_client on platform.charges (client_id);

-- …and what he paid.
create table platform.payments (
  id           uuid primary key,                       -- made by the screen, so a double click saves once
  client_id    uuid not null references platform.clients (id) on delete cascade,
  receipt_no   text not null unique,
  paid_on      date not null,
  amount       numeric(12,2) not null check (amount > 0),
  method       text not null check (method in ('cash', 'transfer', 'cheque', 'card', 'other')),
  period_from  date,
  period_to    date,
  note         text,
  voided_at    timestamptz,
  void_reason  text,
  created_by   uuid,
  created_at   timestamptz not null default now()
);
create index payments_client on platform.payments (client_id);

-- Every licence code ever made.
create table platform.licences (
  id              text primary key check (id ~ '^L-D?[0-9]{6}$'),
  client_id       uuid not null references platform.clients (id) on delete cascade,
  reason          text not null check (reason in ('new', 'renew', 'change', 'move')),
  kind            text not null check (kind in ('trial', 'lifetime', 'monthly', 'yearly')),
  issued          date not null,
  until           date,
  grace           integer not null,
  tills           integer not null,
  modules         text[] not null,
  device          text,
  service_until   date,
  code            text not null,
  public_key      text not null,
  demo_key        boolean not null default false,
  made_by         uuid,
  made_by_name    text,
  made_at         timestamptz not null default now(),
  sent_at         timestamptz,
  sent_how        text,
  stopped_at      timestamptz,
  stopped_reason  text,
  replaced_by     text
);
create index licences_client on platform.licences (client_id, made_at desc);

-- The signed lists of stopped licences that were published.
create table platform.status_lists (
  serial    integer primary key,
  issued    timestamptz not null,
  body      text not null,
  stopped   jsonb not null,
  made_by   uuid,
  made_at   timestamptz not null default now()
);

-- Backups received from clients: the label in one table, the file itself in another.
create table platform.backups (
  id           uuid primary key,
  client_id    uuid not null references platform.clients (id) on delete cascade,
  file_name    text not null,
  made_at      timestamptz not null,
  received_at  timestamptz not null default now(),
  size_bytes   integer not null check (size_bytes > 0),
  sealed       boolean not null,
  label        jsonb not null,
  received_by  uuid,
  unique (client_id, made_at)
);
create table platform.backup_files (
  backup_id  uuid primary key references platform.backups (id) on delete cascade,
  content    text not null
);

-- Everything that was done, by whom and when. Nothing is ever removed from here.
create table platform.journal (
  id           bigint generated always as identity primary key,
  at           timestamptz not null default now(),
  actor_id     uuid,
  actor_name   text,
  action       text not null,
  client_id    uuid,
  client_name  text,
  data         jsonb
);
create index journal_client on platform.journal (client_id, id desc);
