-- HRI · 09 · Locks
-- Run last. It closes every door except the API functions:
--   1. row level security ON for every table in "hri", with NO policy: a direct
--      query from the app's roles returns nothing, whatever happens elsewhere;
--   2. the app's roles get no right on the "hri" schema or its tables at all;
--   3. the API functions in "public" can be called by signed-in users only.

do $$
declare
  t record;
begin
  for t in select schemaname, tablename from pg_tables where schemaname = 'hri' loop
    execute format('alter table %I.%I enable row level security', t.schemaname, t.tablename);
  end loop;
end $$;

revoke all on schema hri from public, anon, authenticated;
revoke all on all tables in schema hri from public, anon, authenticated;
revoke all on all sequences in schema hri from public, anon, authenticated;
revoke all on all functions in schema hri from public, anon, authenticated;

-- Anything created in "hri" later starts locked too.
alter default privileges in schema hri revoke all on tables from public, anon, authenticated;
alter default privileges in schema hri revoke all on functions from public, anon, authenticated;

-- The API: signed-in users only. (HRI is meant to have a database of its own;
-- these two lines cover every function in "public".)
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
