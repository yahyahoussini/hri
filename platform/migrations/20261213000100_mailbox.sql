-- HRI back office · The mailbox between a shop's devices (several tills and a phone on one shop's data)
--
-- A shop's main till stays the only place where the shop's data is true. Its other devices (a second till on
-- another computer, a phone for counting stock) talk to it through this server, which only RELAYS sealed letters:
--
--   - a letter is sealed on one device with a key that only the shop's devices hold (made at pairing by a
--     password-authenticated exchange, see src/lib/pairing.ts): this server cannot open it, and keeps no key;
--   - a letter is deleted as soon as the device it is for says it has it, and in any case after 7 days;
--   - product pictures never travel here.
--
-- What the server does see: which shop has how many devices, when each last called, how many letters wait and
-- how big they are, and the two public numbers of each pairing (which give nothing of the key).
--
-- A main till is a linked shop computer (platform.shop_links). Its devices each have their own secret, made on
-- the device: only its SHA-256 is kept here, as for the shop's own link. A device the main till removes is cut
-- off at once: its letters are deleted and every call it makes is refused.

-- A pairing that waits: opened by a main till, joined by one device, answered by the main till, read once.
create table platform.mesh_pairings (
  slot               text primary key check (slot ~ '^[0-9]{4}$'),
  client_id          uuid not null references platform.clients (id) on delete cascade,
  main_device        text not null check (main_device ~ '^[A-Z0-9]{4}-[A-Z0-9]{4}$'),
  main_msg           text not null check (main_msg ~ '^[0-9a-f]+$' and length(main_msg) = 512),
  device_msg         text check (device_msg ~ '^[0-9a-f]+$' and length(device_msg) = 512),
  device_token_hash  text unique check (device_token_hash ~ '^[0-9a-f]{64}$'),
  hello              text,                 -- sealed: the device's name and kind, readable by the main till only
  answer             text,                 -- sealed: the main till's yes or no, readable by the device only
  device_id          uuid,
  status             text not null default 'open' check (status in ('open', 'joined', 'accepted', 'refused')),
  created_at         timestamptz not null,
  expires_at         timestamptz not null
);
create index mesh_pairings_client on platform.mesh_pairings (client_id);

-- A device of a shop, other than its main till.
create table platform.mesh_devices (
  id           uuid primary key,
  client_id    uuid not null references platform.clients (id) on delete cascade,
  main_device  text not null check (main_device ~ '^[A-Z0-9]{4}-[A-Z0-9]{4}$'),
  token_hash   text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at   timestamptz not null,
  last_seen    timestamptz,
  removed_at   timestamptz
);
create index mesh_devices_client on platform.mesh_devices (client_id, main_device);

-- The letters waiting. box: 'main:<the main computer's code>' or a device's id. sender: 'main' or a device's id.
create table platform.mesh_letters (
  id           bigint generated always as identity primary key,
  client_id    uuid not null references platform.clients (id) on delete cascade,
  box          text not null,
  sender       text not null,
  replace_key  text check (replace_key is null or replace_key ~ '^[a-z]{1,20}$'),
  body         text not null,
  size         integer not null,
  created_at   timestamptz not null
);
create index mesh_letters_box on platform.mesh_letters (box, id);
create index mesh_letters_age on platform.mesh_letters (created_at);

-- Who calls: a main till (by its link's secret and its computer's code) or one of its devices (by its own secret).
create function platform.srv_mesh_who(p_token_hash text, p_device text, p_now timestamptz) returns jsonb
language plpgsql as $$
declare d platform.mesh_devices; k platform.shop_links;
begin
  select * into d from platform.mesh_devices where token_hash = coalesce(p_token_hash, '');
  if d.id is not null then
    if d.removed_at is not null or exists (select 1 from platform.clients where id = d.client_id and lost_on is not null) then
      perform platform.fail('srv_mesh_removed');
    end if;
    update platform.mesh_devices set last_seen = p_now where id = d.id;
    return jsonb_build_object('kind', 'device', 'id', d.id, 'client_id', d.client_id, 'box', d.id::text, 'main_box', 'main:' || d.main_device);
  end if;
  k := platform.srv_link(p_token_hash, p_device);
  return jsonb_build_object('kind', 'main', 'client_id', k.client_id, 'device', k.device, 'box', 'main:' || k.device);
end $$;

create function platform.srv_mesh_main(p_token_hash text, p_device text, p_now timestamptz) returns jsonb
language plpgsql as $$
declare w jsonb := platform.srv_mesh_who(p_token_hash, p_device, p_now);
begin
  if w->>'kind' <> 'main' then perform platform.fail('srv_bad_request'); end if;
  return w;
end $$;

-- ── Pairing ─────────────────────────────────────────────────────────────────────────────────

-- The main till opens a pairing with its public number. The server picks the four digits that find it.
create function platform.srv_pair_open(p_token_hash text, p_device text, p_msg text, p_now timestamptz) returns jsonb
language plpgsql as $$
declare w jsonb := platform.srv_mesh_main(p_token_hash, p_device, p_now); v_slot text; v_try integer := 0;
begin
  if coalesce(p_msg, '') !~ '^[0-9a-f]+$' or length(p_msg) <> 512 then perform platform.fail('srv_bad_request'); end if;
  delete from platform.mesh_pairings where expires_at < p_now and status in ('open', 'joined');
  -- One open code at a time for a main till: a new one replaces the one before.
  delete from platform.mesh_pairings where client_id = (w->>'client_id')::uuid and main_device = w->>'device' and status in ('open', 'joined');
  loop
    v_try := v_try + 1;
    v_slot := lpad((floor(random() * 10000))::integer::text, 4, '0');
    exit when not exists (select 1 from platform.mesh_pairings where slot = v_slot);
    if v_try > 60 then perform platform.fail('srv_too_many'); end if;
  end loop;
  insert into platform.mesh_pairings (slot, client_id, main_device, main_msg, created_at, expires_at)
  values (v_slot, (w->>'client_id')::uuid, w->>'device', p_msg, p_now, p_now + interval '10 minutes');
  return jsonb_build_object('slot', v_slot, 'expires_at', p_now + interval '10 minutes');
end $$;

-- A new device joins with the four digits, its own public number and the print of its new secret. One device per code.
create function platform.srv_pair_join(p_token_hash text, p_slot text, p_msg text, p_now timestamptz) returns jsonb
language plpgsql as $$
declare q platform.mesh_pairings;
begin
  if coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' or coalesce(p_msg, '') !~ '^[0-9a-f]+$' or length(p_msg) <> 512 or coalesce(p_slot, '') !~ '^[0-9]{4}$' then
    perform platform.fail('srv_bad_request');
  end if;
  if exists (select 1 from platform.shop_links where token_hash = p_token_hash)
     or exists (select 1 from platform.mesh_devices where token_hash = p_token_hash)
     or exists (select 1 from platform.mesh_pairings where device_token_hash = p_token_hash) then
    perform platform.fail('srv_bad_request');
  end if;
  select * into q from platform.mesh_pairings where slot = p_slot for update;
  if q.slot is null or q.status <> 'open' or q.expires_at < p_now
     or exists (select 1 from platform.clients where id = q.client_id and lost_on is not null) then
    perform platform.fail('srv_pair_unknown');
  end if;
  update platform.mesh_pairings set status = 'joined', device_msg = p_msg, device_token_hash = p_token_hash where slot = p_slot;
  return jsonb_build_object('main_msg', q.main_msg);
end $$;

-- The device's first sealed letter (its name and kind), which proves to the main till that it typed the right code.
create function platform.srv_pair_hello(p_token_hash text, p_slot text, p_hello text, p_now timestamptz) returns jsonb
language plpgsql as $$
begin
  if coalesce(p_hello, '') !~ '^(z1|p1)\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' or length(p_hello) > 4000 then perform platform.fail('srv_bad_request'); end if;
  update platform.mesh_pairings set hello = p_hello
   where slot = coalesce(p_slot, '') and device_token_hash = coalesce(p_token_hash, '') and status = 'joined' and hello is null and expires_at >= p_now;
  if not found then perform platform.fail('srv_pair_unknown'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- The main till looks at its code: still open, joined (with the device's number and letter), or gone.
create function platform.srv_pair_state(p_token_hash text, p_device text, p_slot text, p_now timestamptz) returns jsonb
language plpgsql as $$
declare w jsonb := platform.srv_mesh_main(p_token_hash, p_device, p_now); q platform.mesh_pairings;
begin
  select * into q from platform.mesh_pairings where slot = coalesce(p_slot, '') and client_id = (w->>'client_id')::uuid and main_device = w->>'device';
  if q.slot is null or (q.expires_at < p_now and q.status in ('open', 'joined')) then return jsonb_build_object('state', 'expired'); end if;
  return jsonb_build_object('state', q.status, 'device_msg', q.device_msg, 'hello', q.hello, 'expires_at', q.expires_at);
end $$;

-- The main till answers, sealed: yes (the device gets its id and may use the mailbox from now on) or no.
create function platform.srv_pair_answer(p_token_hash text, p_device text, p_slot text, p_accept boolean, p_device_id uuid, p_answer text, p_now timestamptz) returns jsonb
language plpgsql as $$
declare w jsonb := platform.srv_mesh_main(p_token_hash, p_device, p_now); q platform.mesh_pairings;
begin
  if coalesce(p_answer, '') !~ '^(z1|p1)\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' or length(p_answer) > 8000 then perform platform.fail('srv_bad_request'); end if;
  select * into q from platform.mesh_pairings where slot = coalesce(p_slot, '') and client_id = (w->>'client_id')::uuid and main_device = w->>'device' for update;
  if q.slot is null or q.status <> 'joined' or (p_accept and q.hello is null) then perform platform.fail('srv_pair_unknown'); end if;
  if p_accept then
    if p_device_id is null or exists (select 1 from platform.mesh_devices where id = p_device_id) then perform platform.fail('srv_bad_request'); end if;
    insert into platform.mesh_devices (id, client_id, main_device, token_hash, created_at, last_seen)
    values (p_device_id, q.client_id, q.main_device, q.device_token_hash, p_now, p_now);
  end if;
  update platform.mesh_pairings set status = case when p_accept then 'accepted' else 'refused' end, answer = p_answer,
         device_id = case when p_accept then p_device_id end,
         expires_at = greatest(expires_at, p_now + interval '10 minutes')
   where slot = q.slot;
  return jsonb_build_object('ok', true);
end $$;

-- The device reads the answer, once: the pairing is then gone.
create function platform.srv_pair_result(p_token_hash text, p_slot text, p_now timestamptz) returns jsonb
language plpgsql as $$
declare q platform.mesh_pairings;
begin
  select * into q from platform.mesh_pairings where slot = coalesce(p_slot, '') and device_token_hash = coalesce(p_token_hash, '');
  if q.slot is null or q.expires_at < p_now then
    delete from platform.mesh_pairings where slot = q.slot;
    return jsonb_build_object('state', 'expired');
  end if;
  if q.status in ('accepted', 'refused') then
    delete from platform.mesh_pairings where slot = q.slot;
    return jsonb_build_object('state', q.status, 'answer', q.answer, 'device_id', q.device_id);
  end if;
  return jsonb_build_object('state', 'waiting');
end $$;

-- ── The main till's devices ─────────────────────────────────────────────────────────────────

-- Each device of this main till: when it last called, and how many letters wait each way (and since when).
create function platform.srv_mesh_list(p_token_hash text, p_device text, p_now timestamptz) returns jsonb
language plpgsql as $$
declare w jsonb := platform.srv_mesh_main(p_token_hash, p_device, p_now);
begin
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', d.id, 'created_at', d.created_at, 'last_seen', d.last_seen,
      'to_main', (select count(*) from platform.mesh_letters l where l.box = w->>'box' and l.sender = d.id::text),
      'to_main_since', (select min(l.created_at) from platform.mesh_letters l where l.box = w->>'box' and l.sender = d.id::text),
      'to_device', (select count(*) from platform.mesh_letters l where l.box = d.id::text)) order by d.created_at)
    from platform.mesh_devices d
   where d.client_id = (w->>'client_id')::uuid and d.main_device = w->>'device' and d.removed_at is null), '[]'::jsonb);
end $$;

-- The main till removes a device: it is refused at once, and every letter to or from it is deleted.
create function platform.srv_mesh_remove(p_token_hash text, p_device text, p_id uuid, p_now timestamptz) returns jsonb
language plpgsql as $$
declare w jsonb := platform.srv_mesh_main(p_token_hash, p_device, p_now);
begin
  update platform.mesh_devices set removed_at = p_now
   where id = p_id and client_id = (w->>'client_id')::uuid and main_device = w->>'device' and removed_at is null;
  delete from platform.mesh_letters where client_id = (w->>'client_id')::uuid and (box = p_id::text or sender = p_id::text);
  return jsonb_build_object('ok', true);
end $$;

-- ── Letters ─────────────────────────────────────────────────────────────────────────────────

-- p_to: 'main' from a device; a device's id from its main till. A letter with p_replace takes the place of the one
-- of the same kind still waiting from the same sender (only the newest copy of the shop's data matters).
create function platform.srv_mail_send(p_token_hash text, p_device text, p_to text, p_body text, p_replace text, p_now timestamptz, p_box_bytes bigint) returns jsonb
language plpgsql as $$
declare w jsonb := platform.srv_mesh_who(p_token_hash, p_device, p_now); v_box text; v_sender text; v_size integer; v_id bigint;
begin
  if coalesce(p_body, '') !~ '^(z1|p1)\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' then perform platform.fail('srv_bad_request'); end if;
  if p_replace is not null and p_replace !~ '^[a-z]{1,20}$' then perform platform.fail('srv_bad_request'); end if;
  if w->>'kind' = 'device' then
    if p_to is distinct from 'main' then perform platform.fail('srv_bad_request'); end if;
    v_box := w->>'main_box'; v_sender := w->>'id';
  else
    if not exists (select 1 from platform.mesh_devices where id::text = coalesce(p_to, '') and client_id = (w->>'client_id')::uuid
                    and main_device = w->>'device' and removed_at is null) then
      perform platform.fail('srv_mesh_removed');
    end if;
    v_box := p_to; v_sender := 'main';
  end if;
  v_size := length(p_body);
  if p_replace is not null then
    delete from platform.mesh_letters where box = v_box and sender = v_sender and replace_key = p_replace;
  end if;
  if (select coalesce(sum(size), 0) from platform.mesh_letters where box = v_box) + v_size > p_box_bytes
     or (select count(*) from platform.mesh_letters where box = v_box) >= 5000 then
    perform platform.fail('srv_box_full');
  end if;
  insert into platform.mesh_letters (client_id, box, sender, replace_key, body, size, created_at)
  values ((w->>'client_id')::uuid, v_box, v_sender, p_replace, p_body, v_size, p_now)
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

-- The letters waiting for the caller, oldest first, up to p_max_bytes (at least one). Letters older than 7 days are gone.
create function platform.srv_mail_take(p_token_hash text, p_device text, p_now timestamptz, p_max_bytes bigint) returns jsonb
language plpgsql as $$
declare w jsonb := platform.srv_mesh_who(p_token_hash, p_device, p_now); v_out jsonb := '[]'::jsonb; v_sum bigint := 0; l platform.mesh_letters;
begin
  delete from platform.mesh_letters where box = w->>'box' and created_at < p_now - interval '7 days';
  for l in select * from platform.mesh_letters where box = w->>'box' order by id limit 200 loop
    exit when v_sum > 0 and v_sum + l.size > p_max_bytes;
    v_sum := v_sum + l.size;
    v_out := v_out || jsonb_build_object('id', l.id, 'from', l.sender, 'body', l.body, 'at', l.created_at);
  end loop;
  return jsonb_build_object('letters', v_out,
    'more', (select count(*) from platform.mesh_letters where box = w->>'box') > jsonb_array_length(v_out));
end $$;

-- The caller has the letters: they are deleted.
create function platform.srv_mail_ack(p_token_hash text, p_device text, p_ids jsonb, p_now timestamptz) returns jsonb
language plpgsql as $$
declare w jsonb := platform.srv_mesh_who(p_token_hash, p_device, p_now); v_n integer;
begin
  if jsonb_typeof(p_ids) is distinct from 'array' or jsonb_array_length(p_ids) > 500 then perform platform.fail('srv_bad_request'); end if;
  with gone as (
    delete from platform.mesh_letters
     where box = w->>'box' and id in (select (x #>> '{}')::bigint from jsonb_array_elements(p_ids) x where (x #>> '{}') ~ '^[0-9]{1,18}$')
    returning 1)
  select count(*) into v_n from gone;
  return jsonb_build_object('deleted', v_n);
end $$;

-- What the server forgets by itself: letters after 7 days, codes after their 10 minutes.
create function platform.srv_mesh_clean(p_now timestamptz) returns jsonb
language plpgsql as $$
declare v_letters integer; v_pairings integer;
begin
  with gone as (delete from platform.mesh_letters where created_at < p_now - interval '7 days' returning 1) select count(*) into v_letters from gone;
  with gone as (delete from platform.mesh_pairings where expires_at < p_now returning 1) select count(*) into v_pairings from gone;
  return jsonb_build_object('letters', v_letters, 'pairings', v_pairings);
end $$;
