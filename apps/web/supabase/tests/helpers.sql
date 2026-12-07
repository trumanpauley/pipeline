-- Test helpers (test schema only; never part of a migration).
-- Fixture helpers are SECURITY DEFINER so a test can build data while it is
-- acting as `authenticated`; assertions about access always go through api.*
-- or direct table access as `authenticated`/`anon`.
set client_min_messages = warning;
create schema test;
create sequence test.assertions;

create function test.ok(p boolean, p_label text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p is not true then raise exception 'FAIL: %', p_label; end if;
  perform nextval('test.assertions');
end $$;

create function test.eq(p_got anyelement, p_want anyelement, p_label text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_got is distinct from p_want then
    raise exception 'FAIL: % (got %, want %)', p_label, p_got, p_want;
  end if;
  perform nextval('test.assertions');
end $$;

-- Runs p_sql as the CURRENT role and expects an error whose message matches p_pattern.
create function test.expect_error(p_sql text, p_pattern text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm !~* p_pattern then
      raise exception 'FAIL: expected error ~ "%" from [%], got "%"', p_pattern, p_sql, sqlerrm;
    end if;
    perform nextval('test.assertions');
    return;
  end;
  raise exception 'FAIL: expected error ~ "%" but [%] succeeded', p_pattern, p_sql;
end $$;

create function test.login(p_user uuid) returns uuid
language sql as $$
  select set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), false)::uuid
$$;

create function test.logout() returns void
language sql as $$ select set_config('request.jwt.claim.sub', '', false); select null::void $$;

-- Creates a confirmed auth user + profile through api.profile_upsert (so the
-- signup grant and karma account are created exactly as in production).
create function test.user(p_handle text, p_discoverable text default 'network',
                          p_name text default null, p_email_domain text default 'example.test')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_prev text := current_setting('request.jwt.claim.sub', true);
begin
  insert into auth.users (email, email_confirmed_at) values (p_handle || '@' || p_email_domain, now())
  returning id into v_id;
  perform set_config('request.jwt.claim.sub', v_id::text, false);
  perform api.profile_upsert(p_handle, coalesce(p_name, initcap(replace(p_handle, '-', ' '))), null, p_discoverable);
  perform set_config('request.jwt.claim.sub', coalesce(v_prev, ''), false);
  return v_id;
end $$;

create function test.edge(p_a uuid, p_b uuid, p_comfort int, p_closeness int default 3,
                          p_consent text default 'network', p_hidden boolean default false)
returns void language sql security definer set search_path = '' as $$
  insert into app.relationship_edges (rater_id, ratee_id, comfort, closeness, route_consent, hidden_from_routing)
  values (p_a, p_b, p_comfort, p_closeness, p_consent, p_hidden)
  on conflict (rater_id, ratee_id) do update
    set comfort = excluded.comfort, closeness = excluded.closeness,
        route_consent = excluded.route_consent, hidden_from_routing = excluded.hidden_from_routing;
$$;

create function test.org(p_name text, p_kind text default 'university', p_domains text[] default '{}')
returns uuid language sql security definer set search_path = '' as $$
  insert into app.organizations (kind, name, slug, verified_domains)
  values (p_kind, p_name, lower(replace(p_name, ' ', '-')), p_domains) returning id;
$$;

create function test.community(p_name text, p_org uuid default null, p_visibility text default 'public',
                               p_policy text default 'open')
returns uuid language sql security definer set search_path = '' as $$
  insert into app.communities (org_id, name, slug, visibility, join_policy)
  values (p_org, p_name, lower(replace(p_name, ' ', '-')), p_visibility, p_policy) returning id;
$$;

create function test.join(p_community uuid, p_user uuid, p_routable boolean default true)
returns void language sql security definer set search_path = '' as $$
  insert into app.community_members (community_id, user_id, routable) values (p_community, p_user, p_routable)
  on conflict (community_id, user_id) do update set status = 'active', routable = excluded.routable;
$$;

create function test.org_join(p_org uuid, p_user uuid) returns void
language sql security definer set search_path = '' as $$
  insert into app.org_members (org_id, user_id, verified_via) values (p_org, p_user, 'admin') on conflict do nothing;
$$;

create function test.balance(p_user uuid) returns int
language sql security definer set search_path = '' as $$
  select a.balance from app.karma_accounts a where a.owner_kind = 'user' and a.owner_id = p_user
$$;

create function test.lifetime(p_user uuid) returns int
language sql security definer set search_path = '' as $$
  select a.lifetime_earned from app.karma_accounts a where a.owner_kind = 'user' and a.owner_id = p_user
$$;

create function test.reconcile_ok() returns boolean
language sql security definer set search_path = '' as $$
  select bool_and(r.ok) from app.reconcile() r
$$;

-- Route nodes (as handles) for a requester/target via the public RPC.
create function test.route_handles(p_routes jsonb) returns text[]
language sql security definer set search_path = '' as $$
  select coalesce(array_agg(
           coalesce((select string_agg(p ->> 'handle', '>' order by o) from jsonb_array_elements(r -> 'people') with ordinality x(p, o)), '(direct)')
         order by ro), '{}')
  from jsonb_array_elements(p_routes) with ordinality y(r, ro)
$$;

-- The id of the route whose intermediaries' handles join to p_path ('a>b', or '(direct)').
create function test.route_id(p_routes jsonb, p_path text) returns text
language sql security definer set search_path = '' as $$
  select r ->> 'id' from jsonb_array_elements(p_routes) r
  where coalesce((select string_agg(p ->> 'handle', '>' order by o)
                  from jsonb_array_elements(r -> 'people') with ordinality x(p, o)), '(direct)') = p_path
$$;

-- Every object key appearing anywhere in a jsonb document.
create function test.all_keys(p jsonb) returns text[]
language sql immutable set search_path = '' as $$
  with recursive walk(v) as (
    select p
    union all
    select c.value from walk w
    cross join lateral (
      select e.value from jsonb_each(case when jsonb_typeof(w.v) = 'object' then w.v else '{}'::jsonb end) e
      union all
      select a.value from jsonb_array_elements(case when jsonb_typeof(w.v) = 'array' then w.v else '[]'::jsonb end) a) c)
  select coalesce(array_agg(distinct k.key), '{}')
  from walk w cross join lateral jsonb_object_keys(case when jsonb_typeof(w.v) = 'object' then w.v else '{}'::jsonb end) k(key)
$$;

-- Keys that must never appear in a payload describing other people.
create function test.leaks_ratings(p jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select test.all_keys(p) && array['comfort', 'closeness', 'band', 'score', 'route_p', 'hop_p', 'z', 'weight',
                                   'route_consent', 'hidden_from_routing', 'karma_balance', 'balance', 'held']
$$;

grant usage on schema test to anon, authenticated;
grant usage on sequence test.assertions to anon, authenticated;
grant execute on all functions in schema test to anon, authenticated;
