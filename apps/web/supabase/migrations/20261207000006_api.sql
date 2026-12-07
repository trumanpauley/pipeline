-- Pipeline V1 — 0006 api: the client-facing RPCs (docs/V1_API_CONTRACT.md §3).
--
-- Every api.* function is SECURITY DEFINER with search_path = '', uses fully
-- qualified names, calls app.require_user()/app.require_profile(), validates
-- input and checks authorization. Each function is revoked from everyone and
-- granted to `authenticated` individually; only api.public_config() is also
-- granted to `anon`. Nothing here uses `on all functions in schema`.

begin;

-- ---------------------------------------------------------------------------
-- JSON builders (internal)
-- ---------------------------------------------------------------------------
-- PublicProfile. Callers decide visibility BEFORE calling this.
create or replace function app.profile_json(p_subject uuid, p_viewer uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', p.user_id,
    'handle', p.handle,
    'display_name', p.display_name,
    'headline', p.headline,
    'photo_url', p.photo_url,
    'lifetime_karma', coalesce((select a.lifetime_earned from app.karma_accounts a
                                where a.owner_kind = 'user' and a.owner_id = p.user_id), 0),
    'shared_communities', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.name)
      from app.communities c
      join app.community_members a on a.community_id = c.id and a.user_id = p.user_id and a.status = 'active'
      join app.community_members b on b.community_id = c.id and b.user_id = p_viewer and b.status = 'active'), '[]'::jsonb))
  from app.profiles p where p.user_id = p_subject
$$;

-- MyProfile: PublicProfile + private fields. Only ever called with subject = caller.
create or replace function app.my_profile_json(p_user uuid)
returns jsonb language sql stable set search_path = '' as $$
  select app.profile_json(p.user_id, p.user_id) || jsonb_build_object(
    'discoverable', p.discoverable,
    'onboarding_complete', p.onboarding_complete,
    'karma_balance', coalesce((select a.balance from app.karma_accounts a
                               where a.owner_kind = 'user' and a.owner_id = p.user_id), 0))
  from app.profiles p where p.user_id = p_user
$$;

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

-- Relationship: only for the rater's own edge.
create or replace function app.relationship_json(p_rater uuid, p_ratee uuid)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'person', app.profile_json(e.ratee_id, e.rater_id),
    'comfort', e.comfort,
    'band', app.comfort_band(e.comfort),
    'closeness', e.closeness,
    'route_consent', e.route_consent,
    'hidden_from_routing', e.hidden_from_routing,
    'updated_at', e.updated_at)
  from app.relationship_edges e where e.rater_id = p_rater and e.ratee_id = p_ratee
$$;

-- IntroRequest, shaped for the viewer's role (D10). Intermediaries see only
-- the adjacent next person, never the rest of the route; requesters never see
-- who declined.
create or replace function app.intro_json(p_intro uuid, p_viewer uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  r app.intro_requests;
  v_k int;
  v_role text;
  v_pos int;
  v_next uuid;
  v_position jsonb;
  v_reasons jsonb;
  v_open boolean;
begin
  select * into r from app.intro_requests i where i.id = p_intro;
  if not found then return null; end if;
  v_k := cardinality(r.route);
  v_open := r.status in ('pending', 'forwarded', 'accepted');

  if p_viewer = r.requester_id then
    v_role := 'requester';
    v_next := case when v_open then r.current_holder end;
    v_position := case when v_open then jsonb_build_object('hop', r.current_hop + 1, 'of', v_k + 1) end;
    v_reasons := app.hop_reasons(r.requester_id, coalesce(r.route[1], r.target_id), p_viewer);
  elsif p_viewer = r.target_id then
    v_role := 'target';
    v_reasons := app.hop_reasons(r.requester_id, r.target_id, p_viewer);
  else
    v_pos := array_position(r.route, p_viewer);
    if v_pos is null then return null; end if;
    v_role := 'intermediary';
    v_next := case when v_pos < v_k then r.route[v_pos + 1] else r.target_id end;
    v_position := jsonb_build_object('hop', v_pos, 'of', v_k);
    v_reasons := app.hop_reasons(p_viewer, v_next, p_viewer);
  end if;

  return jsonb_build_object(
    'id', r.id,
    'status', r.status,
    'role', v_role,
    'requester', app.profile_json(r.requester_id, p_viewer),
    'target', app.profile_json(r.target_id, p_viewer),
    'next_person', case when v_next is not null then app.profile_json(v_next, p_viewer) end,
    'position', v_position,
    'message', r.message,
    'reasons', v_reasons,
    'price', r.price,
    'expires_at', r.expires_at,
    'created_at', r.created_at,
    'resolved_at', r.resolved_at);
end $$;

create or replace function app.verified_email_domain(p_user uuid)
returns text language sql stable set search_path = '' as $$
  select lower(split_part(u.email, '@', 2)) from auth.users u
  where u.id = p_user and u.email_confirmed_at is not null and u.email like '%@%'
$$;

create or replace function app.domain_matches(p_domain text, p_allowed text[])
returns boolean language sql immutable set search_path = '' as $$
  select p_domain is not null and exists (
    select 1 from unnest(p_allowed) d
    where p_domain = lower(d) or right(p_domain, char_length(d) + 1) = '.' || lower(d))
$$;

-- Can p_viewer see (discover) this community?
create or replace function app.can_see_community(p_viewer uuid, p_community uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from app.communities c
    left join app.organizations o on o.id = c.org_id
    where c.id = p_community and (
      c.visibility = 'public'
      or exists (select 1 from app.community_members m
                 where m.community_id = c.id and m.user_id = p_viewer and m.status in ('active', 'pending'))
      or (c.visibility = 'org' and (
            exists (select 1 from app.org_members om where om.org_id = c.org_id and om.user_id = p_viewer)
            or app.domain_matches(app.verified_email_domain(p_viewer), o.verified_domains)))))
$$;

-- Org funding options for a price (used by routes_find).
create or replace function app.funding_options(p_user uuid, p_price int)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_out jsonb;
  v_bal int := coalesce((select a.balance from app.karma_accounts a
                         where a.owner_kind = 'user' and a.owner_id = p_user), 0);
  v_can boolean := coalesce((select (c.params #>> '{institutional,can_fund_member_requests}')::boolean
                             from app.economy_current() c), false);
begin
  v_out := jsonb_build_array(jsonb_build_object('account', 'personal', 'label', 'Your karma',
                                                'covers', least(p_price, v_bal)));
  if not v_can then return v_out; end if;
  return v_out || coalesce((
    select jsonb_agg(jsonb_build_object(
             'account', 'organization', 'org_id', o.id, 'label', o.name || ' budget',
             'covers', case when p.max_price_per_request is not null and p_price > p.max_price_per_request then 0
                            else greatest(0, least(p_price, coalesce(a.balance, 0),
                                   p.per_member_cap - coalesce((
                                     select sum(r.price) from app.intro_requests r
                                     where r.funding_org = o.id and r.requester_id = p_user
                                       and r.status not in ('declined', 'expired', 'cancelled')
                                       and r.created_at >= case p.period
                                         when 'week' then date_trunc('week', now())
                                         when 'month' then date_trunc('month', now())
                                         when 'year' then date_trunc('year', now())
                                         else '-infinity'::timestamptz end), 0))) end)
           order by o.name)
    from app.org_members m
    join app.organizations o on o.id = m.org_id
    join app.org_karma_policies p on p.org_id = o.id and p.enabled
    left join app.karma_accounts a on a.owner_kind = 'organization' and a.owner_id = o.id
    where m.user_id = p_user
      and (p.eligible_community_ids is null or exists (
             select 1 from app.community_members cm
             where cm.user_id = p_user and cm.status = 'active'
               and cm.community_id = any (p.eligible_community_ids)))), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------
-- Profiles and auth
-- ---------------------------------------------------------------------------
create or replace function api.public_config()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('economy_version', (select c.version from app.economy_current() c),
                            'routing_version', (select c.version from app.routing_current() c))
$$;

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

create or replace function api.profile_me()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_user();
begin
  if not exists (select 1 from app.profiles p where p.user_id = v_uid) then
    perform app.fail('not_found');                    -- frontend: go to onboarding
  end if;
  return app.my_profile_json(v_uid);
end $$;

create or replace function api.profile_get(p_handle text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
  v_subject uuid;
begin
  select p.user_id into v_subject from app.profiles p where p.handle = lower(btrim(coalesce(p_handle, '')));
  if v_subject is null or not app.can_see_profile(v_uid, v_subject) then
    perform app.fail('not_found');
  end if;
  return app.profile_json(v_subject, v_uid);
end $$;

create or replace function api.people_search(p_query text, p_limit int default 20)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
  v_q text := btrim(coalesce(p_query, ''));
  v_pat text;
begin
  if char_length(v_q) not between 2 and 100 then perform app.fail('invalid_input', 'p_query'); end if;
  if p_limit is null or p_limit not between 1 and 50 then perform app.fail('invalid_input', 'p_limit'); end if;
  v_pat := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return coalesce((
    select jsonb_agg(app.profile_json(s.user_id, v_uid) order by s.sim desc, s.display_name, s.user_id)
    from (select p.user_id, p.display_name,
                 greatest(extensions.similarity(p.display_name, v_q), extensions.similarity(p.handle, v_q)) as sim
          from app.profiles p
          where p.user_id <> v_uid
            and (p.display_name ilike v_pat or p.handle ilike v_pat or p.headline ilike v_pat)
            and app.can_see_profile(v_uid, p.user_id)
          order by sim desc, p.display_name, p.user_id
          limit p_limit) s), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------
-- Communities
-- ---------------------------------------------------------------------------
create or replace function api.community_list_mine()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
begin
  return coalesce((
    select jsonb_agg(app.community_json(c.id, v_uid) order by c.name, c.id)
    from app.communities c
    join app.community_members m on m.community_id = c.id and m.user_id = v_uid and m.status in ('active', 'pending')),
    '[]'::jsonb);
end $$;

create or replace function api.community_discover(p_query text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
  v_q text := nullif(btrim(coalesce(p_query, '')), '');
begin
  if char_length(v_q) > 100 then perform app.fail('invalid_input', 'p_query'); end if;
  return coalesce((
    select jsonb_agg(app.community_json(s.id, v_uid) order by s.name, s.id)
    from (select c.id, c.name from app.communities c
          where c.visibility in ('public', 'org')
            and app.can_see_community(v_uid, c.id)
            and (v_q is null or c.name ilike '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%')
          order by c.name, c.id limit 50) s), '[]'::jsonb);
end $$;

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

create or replace function api.community_leave(p_community_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
begin
  update app.community_members m set status = 'left'
   where m.community_id = p_community_id and m.user_id = v_uid and m.status in ('active', 'pending');
  if not found then perform app.fail('not_found'); end if;
end $$;

create or replace function api.community_set_routable(p_community_id uuid, p_routable boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
begin
  if p_routable is null then perform app.fail('invalid_input', 'p_routable'); end if;
  update app.community_members m set routable = p_routable
   where m.community_id = p_community_id and m.user_id = v_uid and m.status = 'active';
  if not found then perform app.fail('not_found'); end if;
end $$;

create or replace function api.community_members(p_community_id uuid, p_limit int default 50, p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
begin
  if p_limit is null or p_limit not between 1 and 100 then perform app.fail('invalid_input', 'p_limit'); end if;
  if p_offset is null or p_offset < 0 then perform app.fail('invalid_input', 'p_offset'); end if;
  if not exists (select 1 from app.community_members m
                 where m.community_id = p_community_id and m.user_id = v_uid and m.status = 'active') then
    perform app.fail('forbidden');
  end if;
  return coalesce((
    select jsonb_agg(app.profile_json(s.user_id, v_uid) order by s.display_name, s.user_id)
    from (select p.user_id, p.display_name
          from app.community_members m join app.profiles p on p.user_id = m.user_id
          where m.community_id = p_community_id and m.status = 'active'
            and app.can_see_profile(v_uid, p.user_id)
          order by p.display_name, p.user_id
          limit p_limit offset p_offset) s), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------
-- Relationships (caller's own edges only)
-- ---------------------------------------------------------------------------
create or replace function api.relationship_list()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
begin
  return coalesce((
    select jsonb_agg(app.relationship_json(e.rater_id, e.ratee_id) order by e.updated_at desc, e.ratee_id)
    from app.relationship_edges e where e.rater_id = v_uid), '[]'::jsonb);
end $$;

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

create or replace function api.relationship_remove(p_person uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
begin
  delete from app.relationship_edges e where e.rater_id = v_uid and e.ratee_id = p_person;
  if not found then perform app.fail('not_found'); end if;
end $$;

-- ---------------------------------------------------------------------------
-- Routes
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- Introductions
-- ---------------------------------------------------------------------------
create or replace function api.intro_request(p_target uuid, p_route_id text, p_message text, p_funding text,
                                             p_org_id uuid, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
  v_msg text := btrim(coalesce(p_message, ''));
  v_id uuid;
  v_nodes uuid[];
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 1 and 200 then
    perform app.fail('invalid_input', 'p_idempotency_key');
  end if;
  -- Replay first: the same key returns the original request with no new effect.
  select r.id into v_id from app.intro_requests r where r.requester_id = v_uid and r.idempotency_key = p_idempotency_key;
  if v_id is not null then return app.intro_json(v_id, v_uid); end if;

  if p_target is null or p_target = v_uid then perform app.fail('invalid_input', 'p_target'); end if;
  if char_length(v_msg) not between 1 and 2000 then perform app.fail('invalid_input', 'p_message'); end if;
  if p_funding is null or p_funding not in ('personal', 'organization') then perform app.fail('invalid_input', 'p_funding'); end if;
  if p_route_id is null then perform app.fail('invalid_input', 'p_route_id'); end if;
  if not app.can_see_profile(v_uid, p_target) then perform app.fail('not_found'); end if;

  -- Re-validate the route server-side with SAVED data (no what-if overrides).
  select c.nodes into v_nodes
  from app.routes_find_core(v_uid, p_target, null, 100000, false) c
  where c.route_id = p_route_id;
  if v_nodes is null then perform app.fail('consent_required', 'route is no longer available'); end if;

  v_id := app.intro_create(v_uid, p_target, v_nodes, p_route_id, v_msg, p_funding, p_org_id, p_idempotency_key);
  return app.intro_json(v_id, v_uid);
end $$;

create or replace function api.intro_inbox()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
begin
  return coalesce((
    select jsonb_agg(app.intro_json(r.id, v_uid) order by r.created_at desc, r.id)
    from app.intro_requests r
    where r.current_holder = v_uid and r.status in ('pending', 'forwarded', 'accepted')), '[]'::jsonb);
end $$;

create or replace function api.intro_sent()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
begin
  return coalesce((
    select jsonb_agg(app.intro_json(s.id, v_uid) order by s.created_at desc, s.id)
    from (select r.id, r.created_at from app.intro_requests r where r.requester_id = v_uid
          order by r.created_at desc limit 100) s), '[]'::jsonb);
end $$;

create or replace function api.intro_forward(p_intro uuid, p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
begin
  perform app.intro_forward(v_uid, p_intro, nullif(btrim(coalesce(p_note, '')), ''));
  return app.intro_json(p_intro, v_uid);
end $$;

create or replace function api.intro_decline(p_intro uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
begin
  perform app.intro_decline(v_uid, p_intro);
  return app.intro_json(p_intro, v_uid);
end $$;

create or replace function api.intro_accept(p_intro uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
begin
  perform app.intro_accept(v_uid, p_intro);
  return app.intro_json(p_intro, v_uid);
end $$;

create or replace function api.intro_confirm(p_intro uuid, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 1 and 200 then
    perform app.fail('invalid_input', 'p_idempotency_key');
  end if;
  perform app.intro_confirm(v_uid, p_intro, p_idempotency_key);
  return app.intro_json(p_intro, v_uid);
end $$;

create or replace function api.intro_cancel(p_intro uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
begin
  perform app.intro_cancel(v_uid, p_intro);
  return app.intro_json(p_intro, v_uid);
end $$;

create or replace function api.intro_dispute(p_intro uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
begin
  return jsonb_build_object('dispute_id', app.intro_dispute(v_uid, p_intro, p_reason));
end $$;

-- ---------------------------------------------------------------------------
-- Karma
-- ---------------------------------------------------------------------------
create or replace function api.karma_summary()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := app.require_profile();
  a app.karma_accounts;
begin
  select * into a from app.karma_accounts x where x.owner_kind = 'user' and x.owner_id = v_uid;
  return jsonb_build_object(
    'balance', coalesce(a.balance, 0),
    'held', (select coalesce(sum(r.price), 0) from app.intro_requests r
             where r.requester_id = v_uid and r.funding = 'personal'
               and r.status in ('pending', 'forwarded', 'accepted')),
    'lifetime_earned', coalesce(a.lifetime_earned, 0),
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'kind', s.kind, 'amount', s.amount,
                                          'created_at', s.created_at, 'label', s.label)
                       order by s.created_at desc, s.id)
      from (select t.id, t.kind, sum(e.amount)::int as amount, t.created_at,
                   case t.kind
                     when 'grant' then 'Welcome karma'
                     when 'hold' then 'Held for an intro request'
                     when 'refund' then 'Returned: intro not completed'
                     when 'settle' then 'Thanks for making an introduction'
                     when 'bonus' then 'Community bonus'
                     when 'adjustment' then 'Adjustment after review'
                     else 'Karma' end as label
            from app.karma_entries e join app.karma_txns t on t.id = e.txn_id
            where e.account_id = a.id
            group by t.id
            order by t.created_at desc, t.id
            limit 20) s), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------
-- Privileges: per function. Internal helpers: nobody. api.*: authenticated
-- (public_config also anon).
-- ---------------------------------------------------------------------------
revoke all on function app.profile_json(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.my_profile_json(uuid) from public, anon, authenticated, service_role;
revoke all on function app.community_json(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.relationship_json(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.intro_json(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.verified_email_domain(uuid) from public, anon, authenticated, service_role;
revoke all on function app.domain_matches(text, text[]) from public, anon, authenticated, service_role;
revoke all on function app.can_see_community(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.funding_options(uuid, int) from public, anon, authenticated, service_role;

revoke all on function api.public_config() from public, anon, authenticated, service_role;
grant execute on function api.public_config() to anon, authenticated;

revoke all on function api.profile_upsert(text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function api.profile_upsert(text, text, text, text) to authenticated;
revoke all on function api.profile_me() from public, anon, authenticated, service_role;
grant execute on function api.profile_me() to authenticated;
revoke all on function api.profile_get(text) from public, anon, authenticated, service_role;
grant execute on function api.profile_get(text) to authenticated;
revoke all on function api.people_search(text, int) from public, anon, authenticated, service_role;
grant execute on function api.people_search(text, int) to authenticated;

revoke all on function api.community_list_mine() from public, anon, authenticated, service_role;
grant execute on function api.community_list_mine() to authenticated;
revoke all on function api.community_discover(text) from public, anon, authenticated, service_role;
grant execute on function api.community_discover(text) to authenticated;
revoke all on function api.community_join(uuid) from public, anon, authenticated, service_role;
grant execute on function api.community_join(uuid) to authenticated;
revoke all on function api.community_leave(uuid) from public, anon, authenticated, service_role;
grant execute on function api.community_leave(uuid) to authenticated;
revoke all on function api.community_set_routable(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function api.community_set_routable(uuid, boolean) to authenticated;
revoke all on function api.community_members(uuid, int, int) from public, anon, authenticated, service_role;
grant execute on function api.community_members(uuid, int, int) to authenticated;

revoke all on function api.relationship_list() from public, anon, authenticated, service_role;
grant execute on function api.relationship_list() to authenticated;
revoke all on function api.relationship_set(uuid, int, int, text) from public, anon, authenticated, service_role;
grant execute on function api.relationship_set(uuid, int, int, text) to authenticated;
revoke all on function api.relationship_set_consent(uuid, text) from public, anon, authenticated, service_role;
grant execute on function api.relationship_set_consent(uuid, text) to authenticated;
revoke all on function api.relationship_hide(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function api.relationship_hide(uuid, boolean) to authenticated;
revoke all on function api.relationship_remove(uuid) from public, anon, authenticated, service_role;
grant execute on function api.relationship_remove(uuid) to authenticated;

revoke all on function api.routes_find(uuid, jsonb, int) from public, anon, authenticated, service_role;
grant execute on function api.routes_find(uuid, jsonb, int) to authenticated;

revoke all on function api.intro_request(uuid, text, text, text, uuid, text) from public, anon, authenticated, service_role;
grant execute on function api.intro_request(uuid, text, text, text, uuid, text) to authenticated;
revoke all on function api.intro_inbox() from public, anon, authenticated, service_role;
grant execute on function api.intro_inbox() to authenticated;
revoke all on function api.intro_sent() from public, anon, authenticated, service_role;
grant execute on function api.intro_sent() to authenticated;
revoke all on function api.intro_forward(uuid, text) from public, anon, authenticated, service_role;
grant execute on function api.intro_forward(uuid, text) to authenticated;
revoke all on function api.intro_decline(uuid) from public, anon, authenticated, service_role;
grant execute on function api.intro_decline(uuid) to authenticated;
revoke all on function api.intro_accept(uuid) from public, anon, authenticated, service_role;
grant execute on function api.intro_accept(uuid) to authenticated;
revoke all on function api.intro_confirm(uuid, text) from public, anon, authenticated, service_role;
grant execute on function api.intro_confirm(uuid, text) to authenticated;
revoke all on function api.intro_cancel(uuid) from public, anon, authenticated, service_role;
grant execute on function api.intro_cancel(uuid) to authenticated;
revoke all on function api.intro_dispute(uuid, text) from public, anon, authenticated, service_role;
grant execute on function api.intro_dispute(uuid, text) to authenticated;

revoke all on function api.karma_summary() from public, anon, authenticated, service_role;
grant execute on function api.karma_summary() to authenticated;

-- ---------------------------------------------------------------------------
-- Scheduled jobs (only if pg_cron is enabled; see README).
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname in ('v1_intro_expire', 'v1_reconcile');
    perform cron.schedule('v1_intro_expire', '*/5 * * * *', 'select app.intro_expire_due()');
    perform cron.schedule('v1_reconcile', '17 3 * * *',
      $job$insert into app.audit_log (action, target_kind, detail)
           select 'reconcile_failed', 'ledger', jsonb_agg(to_jsonb(r)) from app.reconcile() r
           where not r.ok having count(*) > 0$job$);
  else
    raise notice 'pg_cron is not enabled: schedule app.intro_expire_due() every 5 minutes after enabling it (README).';
  end if;
end $$;

commit;
