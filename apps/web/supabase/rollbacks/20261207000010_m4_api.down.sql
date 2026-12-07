-- Rollback for migrations/20261207000010_m4_api.sql (LOCAL / PRE-LAUNCH ONLY).
-- Drops what that migration added and restores, verbatim, the earlier definition of
-- every function it replaced, so the database matches "migrations up to the previous
-- one" (tests/run.sh checks this with a schema fingerprint). Apply rollbacks in reverse
-- order. Never run against a project holding real data without an explicit owner
-- decision and a backup.
begin;
drop function if exists api.org_policy_set(uuid, jsonb);
drop function if exists api.org_members(uuid, int, int);
drop function if exists api.org_admin_overview(uuid);
drop function if exists api.org_list_mine();
drop function if exists api.community_join_decide(uuid, uuid, boolean);
drop function if exists api.community_join_requests(uuid);
drop function if exists api.profile_complete_onboarding();
drop function if exists app.org_policy_json(uuid);
drop function if exists app.org_summary_json(uuid, uuid);
drop function if exists app.require_org_admin(uuid, uuid);
drop function if exists app.org_role(uuid, uuid);
drop function if exists app.community_moderators(uuid);
drop function if exists app.can_moderate(uuid, uuid);
drop function if exists app.consent_log(uuid, uuid, text, text, text);

-- restored from 20261207000005_routing.sql
create or replace function app.hop_reasons(p_u uuid, p_v uuid, p_viewer uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_out text[] := '{}';
  v_comfort int;
begin
  if p_u = p_viewer then
    select e.comfort into v_comfort from app.relationship_edges e where e.rater_id = p_viewer and e.ratee_id = p_v;
    v_out := v_out || case when v_comfort >= 75 then 'You feel very comfortable asking'
                           when v_comfort >= 50 then 'You feel comfortable asking'
                           else 'Someone you know' end;
  end if;

  v_out := v_out || coalesce((
    select array_agg('Both in ' || q.name order by q.name)
    from (select c.name from app.communities c
          join app.community_members a on a.community_id = c.id and a.user_id = p_u and a.status = 'active'
          join app.community_members b on b.community_id = c.id and b.user_id = p_v and b.status = 'active'
          where p_viewer in (p_u, p_v) or exists (
            select 1 from app.community_members me
            where me.community_id = c.id and me.user_id = p_viewer and me.status = 'active')
          order by c.name limit 2) q), '{}');

  v_out := v_out || coalesce((
    select array_agg('Both at ' || q.name order by q.name)
    from (select o.name from app.organizations o
          join app.org_members a on a.org_id = o.id and a.user_id = p_u
          join app.org_members b on b.org_id = o.id and b.user_id = p_v
          where p_viewer in (p_u, p_v)
             or exists (select 1 from app.org_members me where me.org_id = o.id and me.user_id = p_viewer)
          order by o.name limit 1) q), '{}');

  if cardinality(v_out) = 0 then
    v_out := array['Connected on Pipeline'];
  end if;
  return to_jsonb(v_out);
end $$;

-- restored from 20261207000006_api.sql
create or replace function api.routes_find(p_target uuid, p_comfort_overrides jsonb default null, p_limit int default 5)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
  v_w jsonb := (select c.weights from app.routing_current() c);
  v_eco jsonb := (select c.params from app.economy_current() c);
  v_key text;
  v_val jsonb;
  v_out jsonb := '[]';
  v_first boolean := true;
  r record;
  v_chain uuid[];
  v_price int;
begin
  if p_target is null or p_target = v_uid then perform app.fail('invalid_input', 'p_target'); end if;
  if p_limit is null or p_limit not between 1 and 10 then perform app.fail('invalid_input', 'p_limit'); end if;
  if not app.can_see_profile(v_uid, p_target) then perform app.fail('not_found'); end if;

  -- What-if overrides: {person_id: 0..100} for the caller's OWN outgoing edges only.
  if p_comfort_overrides is not null and p_comfort_overrides <> 'null'::jsonb then
    if jsonb_typeof(p_comfort_overrides) <> 'object' then perform app.fail('invalid_input', 'p_comfort_overrides'); end if;
    for v_key, v_val in select o.key, o.value from jsonb_each(p_comfort_overrides) o loop
      if v_key !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        perform app.fail('invalid_input', 'override key');
      end if;
      if jsonb_typeof(v_val) <> 'number' or (v_val::text)::numeric <> trunc((v_val::text)::numeric)
         or (v_val::text)::numeric not between 0 and 100 then
        perform app.fail('invalid_input', 'override value');
      end if;
      if not exists (select 1 from app.relationship_edges e where e.rater_id = v_uid and e.ratee_id = v_key::uuid) then
        perform app.fail('forbidden', 'overrides apply to your own relationships only');
      end if;
    end loop;
  else
    p_comfort_overrides := null;
  end if;

  for r in select * from app.routes_find_core(v_uid, p_target, p_comfort_overrides, p_limit, true) loop
    v_chain := array[v_uid] || r.nodes || array[p_target];
    v_price := app.intro_price(r.intermediaries, v_eco);
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'id', r.route_id,
      'people', coalesce((select jsonb_agg(app.profile_json(n.id, v_uid) order by n.ord)
                          from unnest(r.nodes) with ordinality n(id, ord)), '[]'::jsonb),
      'hops', (select jsonb_agg(jsonb_build_object('from', v_chain[i], 'to', v_chain[i + 1],
                                                   'reasons', app.hop_reasons(v_chain[i], v_chain[i + 1], v_uid))
                                order by i)
               from generate_series(1, cardinality(v_chain) - 1) i),
      'intermediaries', r.intermediaries,
      'likelihood_band', case when r.route_p >= (v_w ->> 'band_high')::float8 then 'high'
                              when r.route_p >= (v_w ->> 'band_medium')::float8 then 'medium'
                              else 'low' end,
      'recommended', v_first,
      'price', v_price,
      'funding_options', app.funding_options(v_uid, v_price)));
    v_first := false;
  end loop;
  return v_out;
end $$;

-- restored from 20261207000006_api.sql
create or replace function app.community_json(p_community uuid, p_viewer uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'org_id', c.org_id, 'name', c.name, 'slug', c.slug::text,
    'visibility', c.visibility, 'join_policy', c.join_policy,
    'member_count', (select count(*) from app.community_members m where m.community_id = c.id and m.status = 'active'),
    'my_role', (select m.role from app.community_members m
                where m.community_id = c.id and m.user_id = p_viewer and m.status in ('active', 'pending')),
    'my_status', (select m.status from app.community_members m where m.community_id = c.id and m.user_id = p_viewer))
  from app.communities c where c.id = p_community
$$;

-- restored from 20261207000006_api.sql
create or replace function api.profile_upsert(p_handle text, p_display_name text, p_headline text,
                                              p_discoverable text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_user();
  v_handle text := lower(btrim(coalesce(p_handle, '')));
  v_name text := btrim(coalesce(p_display_name, ''));
  v_headline text := nullif(btrim(coalesce(p_headline, '')), '');
  v_domain text;
  v_grant int;
begin
  if v_handle !~ '^[a-z0-9-]{3,30}$' then perform app.fail('invalid_input', 'p_handle'); end if;
  if char_length(v_name) not between 1 and 80 then perform app.fail('invalid_input', 'p_display_name'); end if;
  if char_length(v_headline) > 140 then perform app.fail('invalid_input', 'p_headline'); end if;
  if p_discoverable is null or p_discoverable not in ('private', 'community', 'network') then
    perform app.fail('invalid_input', 'p_discoverable');
  end if;

  begin
    insert into app.profiles as p (user_id, handle, display_name, headline, discoverable, onboarding_complete)
    values (v_uid, v_handle, v_name, v_headline, p_discoverable, true)
    on conflict (user_id) do update
      set handle = excluded.handle, display_name = excluded.display_name, headline = excluded.headline,
          discoverable = excluded.discoverable, onboarding_complete = true, updated_at = now();
  exception when unique_violation then
    perform app.fail('duplicate_request', 'handle_taken');
  end;

  v_domain := app.verified_email_domain(v_uid);
  insert into app.profile_private as pp (user_id, email_verified_domains)
  values (v_uid, case when v_domain is null then '{}'::text[] else array[v_domain] end)
  on conflict (user_id) do update
    set email_verified_domains = case when v_domain is null or v_domain = any (pp.email_verified_domains)
                                      then pp.email_verified_domains
                                      else pp.email_verified_domains || v_domain end;

  perform app.ensure_account('user', v_uid);
  select (c.params ->> 'signup_grant')::int into v_grant from app.economy_current() c;
  perform app.grant_karma(v_uid, v_grant, 'signup:' || v_uid, 'signup grant', v_uid);   -- once per user
  return app.my_profile_json(v_uid);
end $$;

-- restored from 20261207000006_api.sql
create or replace function api.relationship_set(p_person uuid, p_comfort int, p_closeness int,
                                                p_route_consent text default 'private')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
  v_lim int := (select (c.params #>> '{rate_limits,relationship_writes_per_hour}')::int from app.economy_current() c);
begin
  if p_person is null or p_person = v_uid then perform app.fail('invalid_input', 'p_person'); end if;
  if p_comfort is not null and p_comfort not between 0 and 100 then perform app.fail('invalid_input', 'p_comfort'); end if;
  if p_closeness is not null and p_closeness not between 1 and 5 then perform app.fail('invalid_input', 'p_closeness'); end if;
  if p_route_consent is null or p_route_consent not in ('private', 'community', 'network') then
    perform app.fail('invalid_input', 'p_route_consent');
  end if;
  if not app.can_see_profile(v_uid, p_person)
     and not exists (select 1 from app.relationship_edges e where e.rater_id = v_uid and e.ratee_id = p_person) then
    perform app.fail('not_found');
  end if;
  perform app.rate_limit_hit(v_uid, 'relationship_write', v_lim, interval '1 hour');

  insert into app.relationship_edges as e (rater_id, ratee_id, comfort, closeness, route_consent, source)
  values (v_uid, p_person, p_comfort, p_closeness, p_route_consent, 'manual')
  on conflict (rater_id, ratee_id) do update
    set comfort = excluded.comfort, closeness = excluded.closeness,
        route_consent = excluded.route_consent, updated_at = now();
  return app.relationship_json(v_uid, p_person);
end $$;

-- restored from 20261207000006_api.sql
create or replace function api.relationship_set_consent(p_person uuid, p_route_consent text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
  v_lim int := (select (c.params #>> '{rate_limits,relationship_writes_per_hour}')::int from app.economy_current() c);
begin
  if p_route_consent is null or p_route_consent not in ('private', 'community', 'network') then
    perform app.fail('invalid_input', 'p_route_consent');
  end if;
  perform app.rate_limit_hit(v_uid, 'relationship_write', v_lim, interval '1 hour');
  update app.relationship_edges e set route_consent = p_route_consent, updated_at = now()
   where e.rater_id = v_uid and e.ratee_id = p_person;
  if not found then perform app.fail('not_found'); end if;
  return app.relationship_json(v_uid, p_person);
end $$;

-- restored from 20261207000006_api.sql
create or replace function api.relationship_hide(p_person uuid, p_hidden boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
  v_lim int := (select (c.params #>> '{rate_limits,relationship_writes_per_hour}')::int from app.economy_current() c);
begin
  if p_hidden is null then perform app.fail('invalid_input', 'p_hidden'); end if;
  perform app.rate_limit_hit(v_uid, 'relationship_write', v_lim, interval '1 hour');
  update app.relationship_edges e set hidden_from_routing = p_hidden, updated_at = now()
   where e.rater_id = v_uid and e.ratee_id = p_person;
  if not found then perform app.fail('not_found'); end if;
  return app.relationship_json(v_uid, p_person);
end $$;

-- restored from 20261207000006_api.sql
create or replace function api.relationship_remove(p_person uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
begin
  delete from app.relationship_edges e where e.rater_id = v_uid and e.ratee_id = p_person;
  if not found then perform app.fail('not_found'); end if;
end $$;

-- restored from 20261207000006_api.sql
create or replace function api.community_join(p_community_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
  c app.communities;
  v_status text;
  v_existing text;
  v_org_domains text[];
begin
  select * into c from app.communities x where x.id = p_community_id;
  if not found or not app.can_see_community(v_uid, c.id) then perform app.fail('not_found'); end if;

  select m.status into v_existing from app.community_members m where m.community_id = c.id and m.user_id = v_uid;
  if v_existing in ('active', 'pending') then return app.community_json(c.id, v_uid); end if;
  if v_existing = 'removed' then perform app.fail('forbidden'); end if;

  if c.join_policy = 'open' then
    v_status := 'active';
  elsif c.join_policy = 'domain' then
    select o.verified_domains into v_org_domains from app.organizations o where o.id = c.org_id;
    if not app.domain_matches(app.verified_email_domain(v_uid), v_org_domains) then
      perform app.fail('forbidden', 'verified email domain required');
    end if;
    v_status := 'active';
    insert into app.org_members (org_id, user_id, role, verified_via)
    values (c.org_id, v_uid, 'member', 'email_domain') on conflict do nothing;
  elsif c.join_policy = 'request' then
    v_status := 'pending';
  else
    perform app.fail('forbidden', 'invite only');
  end if;

  insert into app.community_members as m (community_id, user_id, status)
  values (c.id, v_uid, v_status)
  on conflict (community_id, user_id) do update set status = excluded.status, joined_at = now();
  return app.community_json(c.id, v_uid);
end $$;

drop function if exists app.route_hops_json(uuid[], uuid);
drop function if exists app.hop_reason_list(uuid, uuid, uuid, text[]);
commit;
