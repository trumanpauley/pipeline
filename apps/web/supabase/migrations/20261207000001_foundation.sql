-- Pipeline V1 — 0001 foundation: schemas, extensions, identity, tenancy,
-- configuration, staff, audit, shared helpers.
--
-- Target: the (not yet created) "Pipeline V1" Supabase project ONLY.
-- Never run against Pipeline Experiment, Pipeline Events or PitchIQ.
--
-- Access model (docs/V1_API_CONTRACT.md §1):
--   * schema `app` holds every table and internal function. It is NOT exposed
--     through PostgREST, and anon/authenticated have no USAGE on it.
--   * schema `api` holds SECURITY DEFINER RPCs (migration 0006). It is the only
--     schema to expose in the Data API settings.
--   * every table has RLS enabled with no policies (deny by default) and no
--     grants to anon/authenticated.
--   * every function created here gets an explicit, per-function revoke. Nothing
--     uses `on all functions in schema`.

begin;

-- ---------------------------------------------------------------------------
-- Wrong-project guard: abort if this database holds another Pipeline app.
-- ---------------------------------------------------------------------------
do $$
declare
  v_found text;
begin
  select string_agg(t, ', ') into v_found
  from unnest(array['public.participants', 'public.invitations', 'public.landing_waitlist',
                    'public.relationship_ratings', 'public.classifications',
                    'public.events', 'public.event_guests']) as t
  where to_regclass(t) is not null;
  if v_found is not null then
    raise exception 'Pipeline V1 migration aborted: found % in this database.', v_found
      using detail = 'These tables belong to Pipeline Experiment, Pipeline Events or the landing page. '
                     'The V1 migrations are meant for the separate "Pipeline V1" Supabase project only.',
            hint = 'Open the Pipeline V1 project and run them there. Nothing was changed.';
  end if;
end;
$$;

create schema if not exists extensions;
create extension if not exists citext with schema extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_trgm with schema extensions;

create schema if not exists app;
create schema if not exists api;

-- `app` is private: only the owner (postgres) and SECURITY DEFINER functions use it.
revoke all on schema app from public;
revoke all on schema app from anon, authenticated, service_role;
-- `api` is the exposed surface. USAGE alone grants nothing: each function is
-- granted individually.
revoke all on schema api from public;
grant usage on schema api to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Error helper. All client-visible errors use SQLSTATE P0001 and a stable
-- snake_case message (contract §1).
-- ---------------------------------------------------------------------------
create or replace function app.fail(p_code text, p_detail text default null)
returns void language plpgsql volatile set search_path = '' as $$
begin
  if p_code not in ('not_authenticated', 'forbidden', 'not_found', 'invalid_input',
                    'insufficient_karma', 'duplicate_request', 'invalid_state',
                    'rate_limited', 'consent_required', 'budget_exceeded') then
    raise exception 'app.fail: unknown error code %', p_code;
  end if;
  raise exception using errcode = 'P0001', message = p_code, detail = coalesce(p_detail, '');
end $$;

-- ---------------------------------------------------------------------------
-- Identity
-- ---------------------------------------------------------------------------
create table if not exists app.profiles (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  handle       text not null unique check (handle ~ '^[a-z0-9-]{3,30}$'),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 80),
  headline     text check (char_length(headline) <= 140),
  photo_url    text check (photo_url is null or photo_url ~ '^https://'),
  -- Who may find this profile (contract Visibility). Opt-in: default private.
  discoverable text not null default 'private' check (discoverable in ('private', 'community', 'network')),
  onboarding_complete boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists profiles_display_name_trgm on app.profiles using gin (display_name extensions.gin_trgm_ops);
create index if not exists profiles_handle_trgm on app.profiles using gin (handle extensions.gin_trgm_ops);
create index if not exists profiles_headline_trgm on app.profiles using gin (headline extensions.gin_trgm_ops);

create table if not exists app.profile_private (           -- owner-only
  user_id uuid primary key references app.profiles (user_id) on delete cascade,
  email_verified_domains text[] not null default '{}',
  settings jsonb not null default '{}'
);

-- ---------------------------------------------------------------------------
-- Tenancy
-- ---------------------------------------------------------------------------
create table if not exists app.organizations (
  id   uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('university', 'enterprise')),
  name text not null check (char_length(name) between 1 and 120),
  slug extensions.citext not null unique,
  verified_domains text[] not null default '{}',
  plan text not null default 'pilot',
  created_at timestamptz not null default now()
);

create table if not exists app.org_members (
  org_id  uuid not null references app.organizations (id) on delete cascade,
  user_id uuid not null references app.profiles (user_id) on delete cascade,
  role    text not null default 'member' check (role in ('member', 'admin')),
  verified_via text check (verified_via in ('email_domain', 'sso', 'invite', 'admin')),
  joined_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index if not exists org_members_user_idx on app.org_members (user_id);

create table if not exists app.communities (
  id     uuid primary key default gen_random_uuid(),
  org_id uuid references app.organizations (id) on delete cascade,   -- null = independent
  name   text not null check (char_length(name) between 1 and 120),
  slug   extensions.citext not null,
  description text check (char_length(description) <= 500),
  visibility  text not null check (visibility in ('public', 'org', 'invite')),
  join_policy text not null check (join_policy in ('open', 'domain', 'request', 'invite')),
  color_hue smallint check (color_hue between 0 and 359),
  created_at timestamptz not null default now(),
  unique nulls not distinct (org_id, slug)
);
create index if not exists communities_org_idx on app.communities (org_id);
create index if not exists communities_name_trgm on app.communities using gin (name extensions.gin_trgm_ops);

create table if not exists app.community_members (
  community_id uuid not null references app.communities (id) on delete cascade,
  user_id      uuid not null references app.profiles (user_id) on delete cascade,
  role   text not null default 'member' check (role in ('member', 'moderator', 'owner')),
  status text not null default 'active' check (status in ('pending', 'active', 'left', 'removed')),
  -- false = "don't route intros through me via this community" (user control).
  routable boolean not null default true,
  joined_at timestamptz not null default now(),
  primary key (community_id, user_id)
);
create index if not exists community_members_user_active_idx
  on app.community_members (user_id, community_id) where status = 'active';
create index if not exists community_members_comm_active_idx
  on app.community_members (community_id, user_id) where status = 'active';

-- ---------------------------------------------------------------------------
-- Configuration (no hardcoded economics or routing weights; contract D9)
-- ---------------------------------------------------------------------------
create or replace function app.economy_params_valid(p jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
begin
  return jsonb_typeof(p) = 'object'
     and (p #>> '{intro_price,per_intermediary}')::numeric >= 0
     and (p #>> '{intro_price,min}')::numeric >= 0
     and (p #>> '{intro_price,max}')::numeric >= (p #>> '{intro_price,min}')::numeric
     and (p ->> 'signup_grant')::numeric >= 0
     and (p #>> '{expiry_hours,per_hop}')::numeric > 0
     and (p #>> '{expiry_hours,confirm}')::numeric > 0
     and (p ->> 'dispute_window_days')::numeric >= 0
     and (p ->> 'retry_cooldown_hours')::numeric >= 0
     and (p #>> '{rate_limits,intro_requests_per_day}')::numeric >= 1
     and (p #>> '{rate_limits,relationship_writes_per_hour}')::numeric >= 1
     -- V1 implements full refunds only (contract §5.4).
     and (p #>> '{refund,on_decline}')::numeric = 1
     and (p #>> '{refund,on_expire}')::numeric = 1
     and (p #>> '{refund,on_cancel_before_forward}')::numeric = 1
     and (p #>> '{rewards,intro_completed_split}') = 'equal'
     -- Money stays off until legal/finance review (COMMERCIAL_ARCHITECTURE §7).
     and coalesce((p #>> '{monetary,enabled}')::boolean, false) = false;
exception when others then
  return false;
end $$;

create or replace function app.routing_weights_valid(w jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
begin
  return jsonb_typeof(w) = 'object'
     and (w ->> 'w_comfort')::float8 >= 0
     and (w ->> 'w_strength')::float8 >= 0
     and (w ->> 'w_trust')::float8 >= 0
     and (w ->> 'w_help')::float8 >= 0
     and (w ->> 'w_karma')::float8 >= 0
     and (w ->> 'karma_cap')::float8 >= 0
     -- Karma guardrail: sigma' <= 0.25, so |w_karma * karma_term| <= 0.2 bounds
     -- the karma influence on hop_p to <= 0.05 (contract §4).
     and (w ->> 'w_karma')::float8 * (w ->> 'karma_cap')::float8 <= 0.2
     and (w ->> 'bias') is not null and (w ->> 'bias')::float8 is not null
     and (w ->> 'hop_penalty')::float8 between 0 and 0.9
     and (w ->> 'comfort_floor')::int between 0 and 100
     and (w ->> 'unknown_comfort')::float8 between 0 and 1
     and (w ->> 'max_intermediaries')::int between 0 and 3
     and (w ->> 'degree_cap')::int between 5 and 1000
     and (w ->> 'helpfulness_prior_a')::float8 > 0
     and (w ->> 'helpfulness_prior_b')::float8 > 0
     and (w ->> 'band_medium')::float8 > 0
     and (w ->> 'band_high')::float8 > (w ->> 'band_medium')::float8
     and (w ->> 'band_high')::float8 < 1;
exception when others then
  return false;
end $$;

create table if not exists app.economy_config (
  version        int primary key check (version > 0),
  effective_from timestamptz not null default now(),
  params         jsonb not null check (app.economy_params_valid(params)),
  created_by     uuid,
  note           text,
  created_at     timestamptz not null default now()
);

create table if not exists app.routing_config (
  version        int primary key check (version > 0),
  effective_from timestamptz not null default now(),
  weights        jsonb not null check (app.routing_weights_valid(weights)),
  created_by     uuid,
  note           text,
  created_at     timestamptz not null default now()
);

create table if not exists app.community_incentives (     -- per-community overrides
  community_id uuid not null references app.communities (id) on delete cascade,
  version      int not null references app.economy_config (version),
  -- Supported keys: bonus_per_intermediary (int >= 0), paid by the system
  -- account on settlement and counted as earned.
  params       jsonb not null check (jsonb_typeof(params) = 'object'),
  effective_from  timestamptz not null default now(),
  effective_until timestamptz,
  primary key (community_id, version)
);

create table if not exists app.org_karma_policies (
  org_id  uuid primary key references app.organizations (id) on delete cascade,
  enabled boolean not null default true,
  per_member_cap integer not null check (per_member_cap >= 0),
  period  text not null default 'month' check (period in ('week', 'month', 'year', 'none')),
  eligible_community_ids uuid[],                 -- null = any community
  max_price_per_request integer check (max_price_per_request >= 0),
  updated_at timestamptz not null default now()
);

create or replace function app.economy_current(out version int, out params jsonb)
language sql stable set search_path = '' as $$
  select c.version, c.params from app.economy_config c
  where c.effective_from <= now() order by c.version desc limit 1
$$;

create or replace function app.routing_current(out version int, out weights jsonb)
language sql stable set search_path = '' as $$
  select c.version, c.weights from app.routing_config c
  where c.effective_from <= now() order by c.version desc limit 1
$$;

-- Seeded defaults. EVERY VALUE IS A PLACEHOLDER to be tuned by user testing
-- (COMMERCIAL_ARCHITECTURE §7). Change by inserting version 2, never by editing v1.
insert into app.economy_config (version, params, note) values (1, '{
  "_placeholder": true,
  "currency": "karma",
  "intro_price": { "per_intermediary": 25, "new_conversation": 0, "min": 0, "max": 500 },
  "rewards": { "intro_completed_split": "equal", "answer_helpful": 10, "referral_joined": 0 },
  "refund": { "on_decline": 1.0, "on_expire": 1.0, "on_cancel_before_forward": 1.0 },
  "expiry_hours": { "per_hop": 72, "confirm": 168 },
  "dispute_window_days": 14,
  "retry_cooldown_hours": 168,
  "rate_limits": { "intro_requests_per_day": 20, "relationship_writes_per_hour": 300 },
  "signup_grant": 100,
  "expiration": null,
  "monetary": { "enabled": false, "usd_per_karma": null, "revenue_share_intermediary": null, "revenue_share_platform": null },
  "institutional": { "can_fund_member_requests": true, "credits_personal_wallets": false }
}'::jsonb, 'v1 placeholder defaults (not tuned)')
on conflict (version) do nothing;

insert into app.routing_config (version, weights, note) values (1, '{
  "_placeholder": true,
  "w_comfort": 3.0,
  "w_strength": 1.5,
  "w_trust": 1.0,
  "w_help": 0.5,
  "w_karma": 0.04,
  "karma_cap": 5.0,
  "bias": -2.0,
  "hop_penalty": 0.10,
  "comfort_floor": 25,
  "unknown_comfort": 0.30,
  "max_intermediaries": 3,
  "degree_cap": 200,
  "helpfulness_prior_a": 2.0,
  "helpfulness_prior_b": 2.0,
  "band_high": 0.55,
  "band_medium": 0.30
}'::jsonb, 'v1 placeholder weights (not tuned)')
on conflict (version) do nothing;

-- ---------------------------------------------------------------------------
-- Staff, audit, notifications, rate limits
-- ---------------------------------------------------------------------------
create table if not exists app.staff (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('support', 'admin')),
  created_at timestamptz not null default now()
);

create table if not exists app.audit_log (               -- append-only
  id bigint generated always as identity primary key,
  actor_id uuid,
  action text not null,
  target_kind text not null,
  target_id text,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists audit_log_target_idx on app.audit_log (target_kind, target_id);

create table if not exists app.notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references app.profiles (user_id) on delete cascade,
  kind text not null,
  payload jsonb not null default '{}',
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on app.notifications (user_id, created_at desc);

create table if not exists app.rate_limits (
  user_id uuid not null references app.profiles (user_id) on delete cascade,
  bucket text not null,
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (user_id, bucket)
);

-- Generic append-only guard (audit_log, intro_events, karma_txns, karma_entries).
create or replace function app.forbid_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = 'P0001',
    message = 'invalid_state', detail = format('%s is append-only (%s blocked)', tg_table_name, tg_op);
end $$;

drop trigger if exists audit_log_append_only on app.audit_log;
create trigger audit_log_append_only before update or delete on app.audit_log
  for each row execute function app.forbid_mutation();
drop trigger if exists audit_log_no_truncate on app.audit_log;
create trigger audit_log_no_truncate before truncate on app.audit_log
  for each statement execute function app.forbid_mutation();

create or replace function app.audit(p_actor uuid, p_action text, p_target_kind text,
                                     p_target_id text, p_detail jsonb default '{}')
returns void language sql set search_path = '' as $$
  insert into app.audit_log (actor_id, action, target_kind, target_id, detail)
  values (p_actor, p_action, p_target_kind, p_target_id, coalesce(p_detail, '{}'));
$$;

-- Fixed-window limiter. Fails closed: raises rate_limited when over the limit.
create or replace function app.rate_limit_hit(p_user uuid, p_bucket text, p_limit int, p_window interval)
returns void language plpgsql set search_path = '' as $$
declare
  v_hits int;
begin
  insert into app.rate_limits as r (user_id, bucket, window_start, hits)
  values (p_user, p_bucket, now(), 1)
  on conflict (user_id, bucket) do update
    set hits = case when r.window_start < now() - p_window then 1 else r.hits + 1 end,
        window_start = case when r.window_start < now() - p_window then now() else r.window_start end
  returning hits into v_hits;
  if v_hits > p_limit then
    perform app.fail('rate_limited');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Session helpers
-- ---------------------------------------------------------------------------
-- Returns the caller's user id; raises not_authenticated for no session or an
-- anonymous Supabase session (anonymous sign-in must stay OFF, this is defence
-- in depth).
create or replace function app.require_user()
returns uuid language plpgsql stable set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    perform app.fail('not_authenticated');
  end if;
  return v_uid;
end $$;

-- As require_user, but also requires a completed profile (onboarding).
create or replace function app.require_profile()
returns uuid language plpgsql stable set search_path = '' as $$
declare
  v_uid uuid := app.require_user();
begin
  if not exists (select 1 from app.profiles p where p.user_id = v_uid) then
    perform app.fail('forbidden', 'complete onboarding (profile_upsert) first');
  end if;
  return v_uid;
end $$;

-- ---------------------------------------------------------------------------
-- Visibility (contract D4/D5)
-- ---------------------------------------------------------------------------
create or replace function app.shares_active_community(p_a uuid, p_b uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1
    from app.community_members a
    join app.community_members b on b.community_id = a.community_id
    where a.user_id = p_a and a.status = 'active'
      and b.user_id = p_b and b.status = 'active')
$$;

-- Can p_viewer see p_subject's public profile?
--   self                     -> yes
--   discoverable='network'   -> any signed-in user with a profile
--   discoverable='community' -> viewers who share an active community
--   discoverable='private'   -> nobody else (intro participants see each other
--                               through intro payloads only, not via search)
create or replace function app.can_see_profile(p_viewer uuid, p_subject uuid)
returns boolean language sql stable set search_path = '' as $$
  select p_viewer = p_subject or exists (
    select 1 from app.profiles p
    where p.user_id = p_subject
      and (p.discoverable = 'network'
           or (p.discoverable = 'community' and app.shares_active_community(p_viewer, p_subject))))
$$;

-- ---------------------------------------------------------------------------
-- RLS on, deny by default, no client grants.
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['profiles', 'profile_private', 'organizations', 'org_members', 'communities',
                           'community_members', 'economy_config', 'routing_config', 'community_incentives',
                           'org_karma_policies', 'staff', 'audit_log', 'notifications', 'rate_limits']
  loop
    execute format('alter table app.%I enable row level security', t);
    execute format('revoke all on table app.%I from public, anon, authenticated, service_role', t);
  end loop;
end $$;
revoke all on sequence app.audit_log_id_seq, app.notifications_id_seq from public, anon, authenticated, service_role;

-- Function privileges: explicit and per function.
revoke all on function app.fail(text, text) from public, anon, authenticated, service_role;
revoke all on function app.economy_params_valid(jsonb) from public, anon, authenticated, service_role;
revoke all on function app.routing_weights_valid(jsonb) from public, anon, authenticated, service_role;
revoke all on function app.economy_current() from public, anon, authenticated, service_role;
revoke all on function app.routing_current() from public, anon, authenticated, service_role;
revoke all on function app.forbid_mutation() from public, anon, authenticated, service_role;
revoke all on function app.audit(uuid, text, text, text, jsonb) from public, anon, authenticated, service_role;
revoke all on function app.rate_limit_hit(uuid, text, int, interval) from public, anon, authenticated, service_role;
revoke all on function app.require_user() from public, anon, authenticated, service_role;
revoke all on function app.require_profile() from public, anon, authenticated, service_role;
revoke all on function app.shares_active_community(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function app.can_see_profile(uuid, uuid) from public, anon, authenticated, service_role;

commit;
