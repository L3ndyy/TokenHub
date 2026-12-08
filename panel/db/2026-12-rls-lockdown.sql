-- The panel talks to Postgres directly (Hyperdrive / DATABASE_URL) as `postgres`,
-- which owns the tables and has BYPASSRLS. Supabase's public API is not used at all.
--
-- That means the public data API must be closed completely: Supabase grants `anon`
-- and `authenticated` full read/write on everything in `public` by default, so with
-- Row-Level Security off any visitor with the project URL could read and delete the
-- whole database (payments, access keys, audit). RLS with no policies denies
-- everything, and the app is unaffected because it never connects as those roles.
--
-- Safe to re-run.

-- 1. RLS on every table in the public schema (no policies => deny for anon/authenticated).
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public'
  loop
    execute format('alter table public.%I enable row level security', t);
    -- FORCE is not needed: the owner (postgres) bypasses RLS anyway, and forcing it
    -- would only risk locking the app out of its own tables.
  end loop;
end $$;

-- 2. Take the public API privileges away. The app is unaffected: it connects as the
--    owner, which does not need these grants.
revoke all on all tables in schema public from anon, authenticated, public;
revoke all on all sequences in schema public from anon, authenticated, public;
revoke all on all functions in schema public from anon, authenticated, public;

-- 3. Stop the defaults from re-opening the next table that gets created.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated;
