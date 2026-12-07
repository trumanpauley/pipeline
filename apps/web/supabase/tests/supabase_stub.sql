-- Minimal stand-in for the parts of Supabase the Pipeline V1 migrations rely on.
-- Used only by the local test runner; never run this against a Supabase project.
--
-- It is deliberately hostile: it pre-creates the `app` and `api` schemas with
-- default privileges that grant everything to anon/authenticated (worse than
-- Supabase's real defaults), so the tests prove that every migration revokes
-- table and function privileges explicitly instead of relying on defaults.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
  end if;
end $$;

create schema auth;
create schema extensions;
grant usage on schema public, extensions, auth to anon, authenticated, service_role;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  email_confirmed_at timestamptz,
  is_anonymous boolean not null default false
);

create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

-- Supabase's auth.jwt() returns the decoded JWT claims. The stub builds a
-- minimal claim set from the test GUCs.
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::jsonb,
    jsonb_build_object('sub', nullif(current_setting('request.jwt.claim.sub', true), ''),
                       'is_anonymous', coalesce(nullif(current_setting('request.jwt.claim.is_anonymous', true), ''), 'false')::boolean)
  )
$$;
grant execute on function auth.uid(), auth.jwt() to anon, authenticated;

-- Supabase's default: API roles get full privileges on new public objects.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

-- Hostile defaults for the V1 schemas (see header).
create schema app;
create schema api;
alter default privileges in schema app grant all on tables to anon, authenticated, service_role;
alter default privileges in schema app grant all on functions to anon, authenticated, service_role;
alter default privileges in schema app grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema api grant all on tables to anon, authenticated, service_role;
alter default privileges in schema api grant all on functions to anon, authenticated, service_role;
grant usage on schema app, api to anon, authenticated, service_role;
