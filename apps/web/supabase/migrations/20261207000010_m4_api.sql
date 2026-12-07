-- Pipeline V1 — 0010 milestone 4 API: onboarding, relationships (P1),
-- communities (my_routable, moderation), organizations (P8) and route reasons
-- (docs/V1_API_CONTRACT.md §7).
--
-- Same conventions as 0006: SECURITY DEFINER in `api`, search_path = '',
-- require_profile first, validate, authorize; per-function revoke + grant.

begin;

-- ---------------------------------------------------------------------------
-- Route reasons: distinct per hop, no duplicates across a route.
--   * "Both in <community>" / "Both at <org>" as before (only communities and
--     orgs the viewer belongs to, or the viewer's own pair).
--   * A community or org name appears at most once per route: on the first hop
--     that shares it. A later hop prefers other shared communities, and an org
--     whose name equals a community already named is dropped.
--   * A hop left with nothing gets "Connected on Pipeline".
-- ---------------------------------------------------------------------------
create or replace function app.hop_reason_list(p_u uuid, p_v uuid, p_viewer uuid, p_exclude text[] default '{}')
returns text[] language plpgsql stable set search_path = '' as $$
declare
  v_out text[] := '{}';
  v_names text[] := '{}';
  v_comfort int;
  n text;
begin
  if p_u = p_viewer then
    select e.comfort into v_comfort from app.relationship_edges e where e.rater_id = p_viewer and e.ratee_id = p_v;
    v_out := v_out || case when v_comfort >= 75 then 'You feel very comfortable asking'
                           when v_comfort >= 50 then 'You feel comfortable asking'
                           else 'Someone you know' end;
  end if;

  for n in
    select c.name from app.communities c
    join app.community_members a on a.community_id = c.id and a.user_id = p_u and a.status = 'active'
    join app.community_members b on b.community_id = c.id and b.user_id = p_v and b.status = 'active'
    where p_viewer in (p_u, p_v) or exists (
      select 1 from app.community_members me
      where me.community_id = c.id and me.user_id = p_viewer and me.status = 'active')
    order by c.name
  loop
    exit when cardinality(v_names) >= 2;
    continue when n = any (coalesce(p_exclude, '{}')) or n = any (v_names);
    v_names := v_names || n;
    v_out := v_out || ('Both in ' || n);
  end loop;

  for n in
    select o.name from app.organizations o
    join app.org_members a on a.org_id = o.id and a.user_id = p_u
    join app.org_members b on b.org_id = o.id and b.user_id = p_v
    where p_viewer in (p_u, p_v)
       or exists (select 1 from app.org_members me where me.org_id = o.id and me.user_id = p_viewer)
    order by o.name
  loop
    continue when n = any (coalesce(p_exclude, '{}')) or n = any (v_names);
    v_names := v_names || n;
    v_out := v_out || ('Both at ' || n);
    exit;
  end loop;

  if cardinality(v_out) = 0 then
    v_out := array['Connected on Pipeline'];
  end if;
  return v_out;
end $$;

-- Single hop (intro payloads): same rules, nothing excluded.
create or replace function app.hop_reasons(p_u uuid, p_v uuid, p_viewer uuid)
returns jsonb language sql stable set search_path = '' as $$
  select to_jsonb(app.hop_reason_list(p_u, p_v, p_viewer, '{}'))
$$;

-- RouteHop[] for a chain (viewer, intermediaries..., target).
create or replace function app.route_hops_json(p_chain uuid[], p_viewer uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_used text[] := '{}';
  v_r text[];
  v_out jsonb := '[]';
  x text;
  i int;
begin
  for i in 1 .. cardinality(p_chain) - 1 loop
    v_r := app.hop_reason_list(p_chain[i], p_chain[i + 1], p_viewer, v_used);
    foreach x in array v_r loop
      if x like 'Both in %' or x like 'Both at %' then
        v_used := v_used || substr(x, 9);
      end if;
    end loop;
    v_out := v_out || jsonb_build_array(jsonb_build_object('from', p_chain[i], 'to', p_chain[i + 1], 'reasons', to_jsonb(v_r)));
  end loop;
  return v_out;
end $$;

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
    v_price := app.intro_price(r.intermediaries, v_eco);
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'id', r.route_id,
      'people', coalesce((select jsonb_agg(app.profile_json(n.id, v_uid) order by n.ord)
                          from unnest(r.nodes) with ordinality n(id, ord)), '[]'::jsonb),
      'hops', app.route_hops_json(array[v_uid] || r.nodes || array[p_target], v_uid),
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

-- ---------------------------------------------------------------------------
-- Profiles and onboarding
-- ---------------------------------------------------------------------------
create or replace function app.community_json(p_community uuid, p_viewer uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', c.id, 'org_id', c.org_id, 'name', c.name, 'slug', c.slug::text,
    'visibility', c.visibility, 'join_policy', c.join_policy,
    'member_count', (select count(*) from app.community_members m where m.community_id = c.id and m.status = 'active'),
    'my_role', (select m.role from app.community_members m
                where m.community_id = c.id and m.user_id = p_viewer and m.status in ('active', 'pending')),
    'my_status', (select m.status from app.community_members m where m.community_id = c.id and m.user_id = p_viewer),
    'my_routable', (select m.routable from app.community_members m
                    where m.community_id = c.id and m.user_id = p_viewer and m.status in ('active', 'pending')))
  from app.communities c where c.id = p_community
$$;

-- onboarding_complete is now stored and set only by profile_complete_onboarding;
-- profile_upsert creates the profile with false and never changes it.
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
  if exists (select 1 from app.profiles p where p.user_id = v_uid and p.deleted_at is not null) then
    perform app.fail('forbidden', 'account deleted');
  end if;
  if v_handle !~ '^[a-z0-9-]{3,30}$' or v_handle like 'deleted-%' then perform app.fail('invalid_input', 'p_handle'); end if;
  if char_length(v_name) not between 1 and 80 then perform app.fail('invalid_input', 'p_display_name'); end if;
  if char_length(v_headline) > 140 then perform app.fail('invalid_input', 'p_headline'); end if;
  if p_discoverable is null or p_discoverable not in ('private', 'community', 'network') then
    perform app.fail('invalid_input', 'p_discoverable');
  end if;

  begin
    insert into app.profiles as p (user_id, handle, display_name, headline, discoverable, onboarding_complete)
    values (v_uid, v_handle, v_name, v_headline, p_discoverable, false)
    on conflict (user_id) do update
      set handle = excluded.handle, display_name = excluded.display_name, headline = excluded.headline,
          discoverable = excluded.discoverable, updated_at = now();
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

-- Requires a profile and at least one active or pending community. Idempotent.
create or replace function api.profile_complete_onboarding()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
begin
  if not exists (select 1 from app.community_members m
                 where m.user_id = v_uid and m.status in ('active', 'pending')) then
    perform app.fail('invalid_state', 'join or request a community first');
  end if;
  update app.profiles p set onboarding_complete = true, updated_at = now()
   where p.user_id = v_uid and not p.onboarding_complete;
  return app.my_profile_json(v_uid);
end $$;

-- ---------------------------------------------------------------------------
-- Relationships: P1 (null consent = keep) and a consent history.
-- ---------------------------------------------------------------------------
create or replace function app.consent_log(p_rater uuid, p_ratee uuid, p_field text, p_old text, p_new text)
returns void language sql set search_path = '' as $$
  insert into app.relationship_consent_log (rater_id, ratee_id, field, old_value, new_value)
  select p_rater, p_ratee, p_field, p_old, p_new where p_old is distinct from p_new;
$$;

create or replace function api.relationship_set(p_person uuid, p_comfort int, p_closeness int,
                                                p_route_consent text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
  v_lim int := (select (c.params #>> '{rate_limits,relationship_writes_per_hour}')::int from app.economy_current() c);
  v_old text;
  v_new text;
begin
  if p_person is null or p_person = v_uid then perform app.fail('invalid_input', 'p_person'); end if;
  if p_comfort is not null and p_comfort not between 0 and 100 then perform app.fail('invalid_input', 'p_comfort'); end if;
  if p_closeness is not null and p_closeness not between 1 and 5 then perform app.fail('invalid_input', 'p_closeness'); end if;
  if p_route_consent is not null and p_route_consent not in ('private', 'community', 'network') then
    perform app.fail('invalid_input', 'p_route_consent');
  end if;
  if not app.can_see_profile(v_uid, p_person)
     and not exists (select 1 from app.relationship_edges e where e.rater_id = v_uid and e.ratee_id = p_person) then
    perform app.fail('not_found');
  end if;
  perform app.rate_limit_hit(v_uid, 'relationship_write', v_lim, interval '1 hour');

  select e.route_consent into v_old from app.relationship_edges e
  where e.rater_id = v_uid and e.ratee_id = p_person for update;

  -- P1: a null consent keeps the current one; a brand-new edge starts private.
  insert into app.relationship_edges as e (rater_id, ratee_id, comfort, closeness, route_consent, source)
  values (v_uid, p_person, p_comfort, p_closeness, coalesce(p_route_consent, 'private'), 'manual')
  on conflict (rater_id, ratee_id) do update
    set comfort = excluded.comfort, closeness = excluded.closeness,
        route_consent = coalesce(p_route_consent, e.route_consent), updated_at = now()
  returning e.route_consent into v_new;
  perform app.consent_log(v_uid, p_person, 'route_consent', v_old, v_new);
  return app.relationship_json(v_uid, p_person);
end $$;

-- Revocation ('private') takes effect immediately: routes_find and
-- intro_request read live edges; in-flight intros close at their next
-- transition or sweep (0009).
create or replace function api.relationship_set_consent(p_person uuid, p_route_consent text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
  v_lim int := (select (c.params #>> '{rate_limits,relationship_writes_per_hour}')::int from app.economy_current() c);
  v_old text;
begin
  if p_route_consent is null or p_route_consent not in ('private', 'community', 'network') then
    perform app.fail('invalid_input', 'p_route_consent');
  end if;
  perform app.rate_limit_hit(v_uid, 'relationship_write', v_lim, interval '1 hour');
  select e.route_consent into v_old from app.relationship_edges e
  where e.rater_id = v_uid and e.ratee_id = p_person for update;
  if not found then perform app.fail('not_found'); end if;
  update app.relationship_edges e set route_consent = p_route_consent, updated_at = now()
   where e.rater_id = v_uid and e.ratee_id = p_person;
  perform app.consent_log(v_uid, p_person, 'route_consent', v_old, p_route_consent);
  return app.relationship_json(v_uid, p_person);
end $$;

create or replace function api.relationship_hide(p_person uuid, p_hidden boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
  v_lim int := (select (c.params #>> '{rate_limits,relationship_writes_per_hour}')::int from app.economy_current() c);
  v_old boolean;
begin
  if p_hidden is null then perform app.fail('invalid_input', 'p_hidden'); end if;
  perform app.rate_limit_hit(v_uid, 'relationship_write', v_lim, interval '1 hour');
  select e.hidden_from_routing into v_old from app.relationship_edges e
  where e.rater_id = v_uid and e.ratee_id = p_person for update;
  if not found then perform app.fail('not_found'); end if;
  update app.relationship_edges e set hidden_from_routing = p_hidden, updated_at = now()
   where e.rater_id = v_uid and e.ratee_id = p_person;
  perform app.consent_log(v_uid, p_person, 'hidden_from_routing', v_old::text, p_hidden::text);
  return app.relationship_json(v_uid, p_person);
end $$;

create or replace function api.relationship_remove(p_person uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
  v_old text;
begin
  delete from app.relationship_edges e where e.rater_id = v_uid and e.ratee_id = p_person
  returning e.route_consent into v_old;
  if not found then perform app.fail('not_found'); end if;
  perform app.consent_log(v_uid, p_person, 'removed', v_old, null);
end $$;

-- ---------------------------------------------------------------------------
-- Communities: moderation
-- ---------------------------------------------------------------------------
-- Moderators and owners of the community (active), or admins/owners of its org.
create or replace function app.can_moderate(p_user uuid, p_community uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from app.community_members m
                 where m.community_id = p_community and m.user_id = p_user
                   and m.status = 'active' and m.role in ('moderator', 'owner'))
      or exists (select 1 from app.communities c join app.org_members om on om.org_id = c.org_id
                 where c.id = p_community and om.user_id = p_user and om.role in ('admin', 'owner'))
$$;

create or replace function app.community_moderators(p_community uuid)
returns setof uuid language sql stable set search_path = '' as $$
  select m.user_id from app.community_members m
  where m.community_id = p_community and m.status = 'active' and m.role in ('moderator', 'owner')
  union
  select om.user_id from app.communities c join app.org_members om on om.org_id = c.org_id
  where c.id = p_community and om.role in ('admin', 'owner')
$$;

create or replace function api.community_join(p_community_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
  c app.communities;
  v_status text;
  v_existing text;
  v_org_domains text[];
  m uuid;
begin
  select * into c from app.communities x where x.id = p_community_id;
  if not found or not app.can_see_community(v_uid, c.id) then perform app.fail('not_found'); end if;

  select x.status into v_existing from app.community_members x where x.community_id = c.id and x.user_id = v_uid;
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

  insert into app.community_members as x (community_id, user_id, status)
  values (c.id, v_uid, v_status)
  on conflict (community_id, user_id) do update set status = excluded.status, joined_at = now();

  if v_status = 'pending' then
    for m in select app.community_moderators(c.id) loop
      perform app.notify(m, 'join_request', jsonb_build_object('community_id', c.id));
    end loop;
  end if;
  return app.community_json(c.id, v_uid);
end $$;

create or replace function api.community_join_requests(p_community_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
begin
  if p_community_id is null or not app.can_moderate(v_uid, p_community_id) then
    perform app.fail('forbidden');
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('user', app.profile_json(m.user_id, v_uid), 'requested_at', m.joined_at)
                     order by m.joined_at, m.user_id)
    from app.community_members m
    join app.profiles p on p.user_id = m.user_id and p.deleted_at is null
    where m.community_id = p_community_id and m.status = 'pending'), '[]'::jsonb);
end $$;

-- Approve -> active + join_approved notification. Reject -> the request is
-- removed silently (no notification; the person may ask again later).
create or replace function api.community_join_decide(p_community_id uuid, p_user uuid, p_approve boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
begin
  if p_community_id is null or p_user is null or p_approve is null then
    perform app.fail('invalid_input');
  end if;
  if not app.can_moderate(v_uid, p_community_id) then perform app.fail('forbidden'); end if;
  perform 1 from app.community_members m
  where m.community_id = p_community_id and m.user_id = p_user and m.status = 'pending'
  for update;
  if not found then perform app.fail('not_found'); end if;

  if p_approve then
    update app.community_members m set status = 'active', joined_at = now()
     where m.community_id = p_community_id and m.user_id = p_user;
    perform app.notify(p_user, 'join_approved', jsonb_build_object('community_id', p_community_id));
  else
    delete from app.community_members m where m.community_id = p_community_id and m.user_id = p_user;
  end if;
  perform app.audit(v_uid, 'join_request_decided', 'community', p_community_id::text,
                    jsonb_build_object('user_id', p_user, 'approved', p_approve));
end $$;

-- ---------------------------------------------------------------------------
-- Organizations (P8)
-- ---------------------------------------------------------------------------
create or replace function app.org_role(p_user uuid, p_org uuid)
returns text language sql stable set search_path = '' as $$
  select m.role from app.org_members m where m.org_id = p_org and m.user_id = p_user
$$;

create or replace function app.require_org_admin(p_user uuid, p_org uuid)
returns void language plpgsql stable set search_path = '' as $$
begin
  if p_org is null or coalesce(app.org_role(p_user, p_org), '') not in ('admin', 'owner') then
    perform app.fail('forbidden');
  end if;
end $$;

create or replace function app.org_summary_json(p_org uuid, p_viewer uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id', o.id, 'name', o.name, 'slug', o.slug::text, 'kind', o.kind,
                            'my_role', app.org_role(p_viewer, o.id))
  from app.organizations o where o.id = p_org
$$;

create or replace function app.org_policy_json(p_org uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('enabled', p.enabled, 'per_member_cap', p.per_member_cap, 'period', p.period,
                            'max_price_per_request', p.max_price_per_request,
                            'eligible_community_ids', to_jsonb(coalesce(p.eligible_community_ids, '{}'::uuid[])))
  from app.org_karma_policies p where p.org_id = p_org
$$;

create or replace function api.org_list_mine()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
begin
  return coalesce((
    select jsonb_agg(app.org_summary_json(o.id, v_uid) order by o.name, o.id)
    from app.organizations o join app.org_members m on m.org_id = o.id and m.user_id = v_uid), '[]'::jsonb);
end $$;

-- Aggregates only: counts and the org's own budget. Never members'
-- relationships, comfort, balances or individual intros.
create or replace function api.org_admin_overview(p_org_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
  v_policy app.org_karma_policies;
  v_period text;
  v_since timestamptz;
  v_acct app.karma_accounts;
begin
  perform app.require_org_admin(v_uid, p_org_id);
  select * into v_policy from app.org_karma_policies p where p.org_id = p_org_id;
  v_period := coalesce(v_policy.period, 'month');
  v_since := app.policy_period_start(v_period);
  select * into v_acct from app.karma_accounts a where a.owner_kind = 'organization' and a.owner_id = p_org_id;

  return jsonb_build_object(
    'org', app.org_summary_json(p_org_id, v_uid),
    'member_count', (select count(*) from app.org_members m join app.profiles p on p.user_id = m.user_id
                     where m.org_id = p_org_id and p.deleted_at is null),
    'communities', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'name', c.name,
               'member_count', (select count(*) from app.community_members m where m.community_id = c.id and m.status = 'active'),
               'pending_requests', (select count(*) from app.community_members m where m.community_id = c.id and m.status = 'pending'))
             order by c.name, c.id)
      from app.communities c where c.org_id = p_org_id), '[]'::jsonb),
    'budget', case when v_policy.org_id is null and v_acct.id is null then null else jsonb_build_object(
      'balance', coalesce(v_acct.balance, 0),
      'spent_this_period', (select coalesce(sum(r.price), 0) from app.intro_requests r
                            where r.funding_org = p_org_id and r.created_at >= v_since
                              and r.status not in ('declined', 'expired', 'cancelled', 'closed')),
      'period', v_period) end,
    'policy', app.org_policy_json(p_org_id),
    -- Org-funded requests this period. 'closed' covers declined, closed and
    -- cancelled (P6: nobody learns that someone declined).
    'intros_this_period', (
      select jsonb_build_object(
        'requested', count(*),
        'completed', count(*) filter (where r.status = 'completed'),
        'closed', count(*) filter (where r.status in ('declined', 'closed', 'cancelled')),
        'expired', count(*) filter (where r.status = 'expired'))
      from app.intro_requests r where r.funding_org = p_org_id and r.created_at >= v_since));
end $$;

create or replace function api.org_members(p_org_id uuid, p_limit int default 50, p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
begin
  perform app.require_org_admin(v_uid, p_org_id);
  if p_limit is null or p_limit not between 1 and 100 then perform app.fail('invalid_input', 'p_limit'); end if;
  if p_offset is null or p_offset < 0 then perform app.fail('invalid_input', 'p_offset'); end if;
  return coalesce((
    select jsonb_agg(app.profile_json(s.user_id, v_uid) || jsonb_build_object('role', s.role)
                     order by s.display_name, s.user_id)
    from (select p.user_id, p.display_name, m.role
          from app.org_members m join app.profiles p on p.user_id = m.user_id and p.deleted_at is null
          where m.org_id = p_org_id
          order by p.display_name, p.user_id
          limit p_limit offset p_offset) s), '[]'::jsonb);
end $$;

-- P8: one policy per org. Validated; audited (old and new values).
create or replace function api.org_policy_set(p_org_id uuid, p_policy jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
  v_key text;
  v_enabled boolean;
  v_cap int;
  v_period text;
  v_max int;
  v_ids uuid[];
  v_old jsonb;
  v_new jsonb;
  v_num jsonb;
begin
  perform app.require_org_admin(v_uid, p_org_id);
  if p_policy is null or jsonb_typeof(p_policy) <> 'object' then perform app.fail('invalid_input', 'p_policy'); end if;
  for v_key in select jsonb_object_keys(p_policy) loop
    if v_key not in ('enabled', 'per_member_cap', 'period', 'max_price_per_request', 'eligible_community_ids') then
      perform app.fail('invalid_input', 'p_policy.' || left(v_key, 40));
    end if;
  end loop;

  if jsonb_typeof(p_policy -> 'enabled') is distinct from 'boolean' then
    perform app.fail('invalid_input', 'p_policy.enabled');
  end if;
  v_enabled := (p_policy ->> 'enabled')::boolean;

  v_num := p_policy -> 'per_member_cap';
  if jsonb_typeof(v_num) is distinct from 'number' or (v_num::text)::numeric <> trunc((v_num::text)::numeric)
     or (v_num::text)::numeric not between 0 and 1000000 then
    perform app.fail('invalid_input', 'p_policy.per_member_cap');
  end if;
  v_cap := (v_num::text)::int;

  v_period := p_policy ->> 'period';
  if jsonb_typeof(p_policy -> 'period') is distinct from 'string' or v_period not in ('month', 'quarter', 'year') then
    perform app.fail('invalid_input', 'p_policy.period');
  end if;

  v_num := p_policy -> 'max_price_per_request';
  if v_num is not null and v_num <> 'null'::jsonb then
    if jsonb_typeof(v_num) <> 'number' or (v_num::text)::numeric <> trunc((v_num::text)::numeric)
       or (v_num::text)::numeric not between 0 and 1000000 then
      perform app.fail('invalid_input', 'p_policy.max_price_per_request');
    end if;
    v_max := (v_num::text)::int;
  end if;

  if p_policy ? 'eligible_community_ids' and p_policy -> 'eligible_community_ids' <> 'null'::jsonb then
    if jsonb_typeof(p_policy -> 'eligible_community_ids') <> 'array'
       or jsonb_array_length(p_policy -> 'eligible_community_ids') > 100
       or exists (select 1 from jsonb_array_elements(p_policy -> 'eligible_community_ids') x
                  where jsonb_typeof(x) <> 'string'
                     or (x #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
      perform app.fail('invalid_input', 'p_policy.eligible_community_ids');
    end if;
    select array_agg(distinct (x #>> '{}')::uuid order by (x #>> '{}')::uuid) into v_ids
    from jsonb_array_elements(p_policy -> 'eligible_community_ids') x;
    if exists (select 1 from unnest(coalesce(v_ids, '{}')) i
               where not exists (select 1 from app.communities c where c.id = i and c.org_id = p_org_id)) then
      perform app.fail('invalid_input', 'p_policy.eligible_community_ids');
    end if;
  end if;

  v_old := app.org_policy_json(p_org_id);
  insert into app.org_karma_policies as p (org_id, enabled, per_member_cap, period, eligible_community_ids,
                                           max_price_per_request, updated_at)
  values (p_org_id, v_enabled, v_cap, v_period, v_ids, v_max, now())
  on conflict (org_id) do update
    set enabled = excluded.enabled, per_member_cap = excluded.per_member_cap, period = excluded.period,
        eligible_community_ids = excluded.eligible_community_ids,
        max_price_per_request = excluded.max_price_per_request, updated_at = now();
  v_new := app.org_policy_json(p_org_id);
  perform app.audit(v_uid, 'org_policy_set', 'organization', p_org_id::text,
                    jsonb_build_object('old', v_old, 'new', v_new));
  return v_new;
end $$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
revoke all on function app.hop_reason_list(uuid, uuid, uuid, text[]) from public, anon, authenticated, service_role;
revoke all on function app.route_hops_json(uuid[], uuid) from public, anon, authenticated, service_role;
revoke all on function app.consent_log(uuid, uuid, text, text, text) from public, anon, authenticated, service_role;
revoke all on function app.can_moderate(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.community_moderators(uuid) from public, anon, authenticated, service_role;
revoke all on function app.org_role(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.require_org_admin(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.org_summary_json(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.org_policy_json(uuid) from public, anon, authenticated, service_role;

revoke all on function api.profile_complete_onboarding() from public, anon, authenticated, service_role;
grant execute on function api.profile_complete_onboarding() to authenticated;
revoke all on function api.community_join_requests(uuid) from public, anon, authenticated, service_role;
grant execute on function api.community_join_requests(uuid) to authenticated;
revoke all on function api.community_join_decide(uuid, uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function api.community_join_decide(uuid, uuid, boolean) to authenticated;
revoke all on function api.org_list_mine() from public, anon, authenticated, service_role;
grant execute on function api.org_list_mine() to authenticated;
revoke all on function api.org_admin_overview(uuid) from public, anon, authenticated, service_role;
grant execute on function api.org_admin_overview(uuid) to authenticated;
revoke all on function api.org_members(uuid, int, int) from public, anon, authenticated, service_role;
grant execute on function api.org_members(uuid, int, int) to authenticated;
revoke all on function api.org_policy_set(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function api.org_policy_set(uuid, jsonb) to authenticated;

commit;
