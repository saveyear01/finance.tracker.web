-- The two bits of Supabase the schema leans on, for a plain local Postgres.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
end $$;
create schema auth;
-- `password` is plain on purpose: only this test database ever has it.
create table auth.users (id uuid primary key, email text, password text);
create table auth.sessions (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade
);
