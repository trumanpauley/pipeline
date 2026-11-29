-- The Pipeline Experiment: Group Competition (leaderboard + randomized A/B test).
--
-- An early proof of concept for "Pipeline Karma": does seeing how your group is doing next to other
-- groups make people more likely to take part and to refer others?
--
-- WHAT THIS ADDS
--   * group_competition_settings     one optional row per experiment (a "group"): on/off, A/B on/off,
--                                    public label, group size, which groups compete, ranking metric,
--                                    wording, and where the leaderboard shows.
--   * group_competition_assignments  who was shown which condition ('control' or 'competition'),
--                                    persisted so a refresh or a re-opened link never changes it.
--                                    Also records the inviter's condition, so referral chains can be
--                                    checked for spillover between conditions.
--   * get_group_leaderboard()        the participant-facing leaderboard: group totals only.
--   * admin_* functions              settings, live preview, A/B analytics and an anonymized export.
--
-- WHAT THIS DOES NOT CHANGE
--   * No existing table, column, row, link, token or setting is altered, and no data is moved.
--   * With no settings row (the state right after this migration) every experiment behaves exactly
--     as before: the wrappers below add nothing to any response.
--   * The ABC questions (V1 and V2) are untouched; no competitive wording reaches them.
--   * Competition code can never break the experiment: inside the wrappers it runs in its own
--     exception block, so any failure falls back to the original response (the control experience).
--
-- SCORING (kept simple, and never based on answers)
--   * participants  people who joined the group (not deleted or suspended)
--   * completed     of those, people who finished the experiment (participants.completed_at)
--   * referrals     people who joined through another participant's invitation. Creating or copying a
--                   link earns nothing; the invitee has to actually join. Same-network joins that the
--                   experiment already flags are not credited.
--   * rate          participants / group size, only when a group size has been entered
--   Nothing about how anyone answered the ABC or connection-strength questions is read.
--
-- A group's size never decides rank by itself: ranking by "participation_rate" divides by size, and
-- when any competing group has no (or, if required, unverified) size the board falls back to
-- "completion_rate" (completed / joined), which doesn't depend on group size.
--
-- ADDITIVE and safe to run more than once. Run after 021.

-- ───────────── 1. Per-group settings ─────────────
create table if not exists public.group_competition_settings (
  experiment_id uuid primary key references public.experiments(id) on delete cascade,
  enabled boolean not null default false,
  ab_enabled boolean not null default false,
  -- The name shown on the leaderboard. Falls back to the community name, then the experiment name.
  group_label text check (group_label is null or char_length(group_label) between 1 and 40),
  group_size integer check (group_size is null or group_size between 1 and 1000000),
  size_basis text check (size_basis is null or size_basis in ('estimated', 'verified')),
  -- true: participation rate is only used when every competing group's size is 'verified'.
  rate_needs_verified boolean not null default false,
  competitor_ids uuid[] not null default '{}',
  ranking_metric text not null default 'participation_rate'
    check (ranking_metric in ('participation_rate', 'completion_rate', 'participants', 'completed', 'referrals')),
  show_on_invite boolean not null default true,
  show_on_completion boolean not null default true,
  headline text check (headline is null or char_length(headline) <= 80),
  subline text check (subline is null or char_length(subline) <= 120),
  footer text check (footer is null or char_length(footer) <= 120),
  updated_at timestamptz not null default now(),
  check (group_size is null or size_basis is not null)
);

alter table public.group_competition_settings enable row level security;
revoke all on public.group_competition_settings from anon, authenticated;

-- ───────────── 2. Condition assignments ─────────────
-- One row per invitation opened in a group that has the leaderboard on, so the condition is fixed
-- before the person joins. A row is linked to the participant when they join. A second link opened
-- on a device that already has a condition in the same group carries that condition (carried = true).
create table if not exists public.group_competition_assignments (
  id uuid primary key default gen_random_uuid(),
  experiment_id uuid not null references public.experiments(id) on delete cascade,
  -- The link they arrived through. NULL only for a broadcast link opened before the visitor has a
  -- session of their own (that row is keyed by device until their own copy of the link exists).
  invitation_id uuid references public.invitations(id) on delete set null,
  participant_id uuid references public.participants(id) on delete set null,
  device_hash text,                  -- salted hash, never a raw device id or IP; cleared on erasure
  condition text not null check (condition in ('control', 'competition')),
  -- 'random': assigned by A/B. 'all': A/B was off, so everyone saw the leaderboard (not a randomized
  -- comparison; analytics leaves these out by default).
  method text not null check (method in ('random', 'all')),
  carried boolean not null default false,
  link_kind text,
  -- The inviter's condition at the time: control / competition, 'seed' (no inviter: a seed or
  -- broadcast link), or 'none' (the inviter was not part of this test).
  inviter_participant_id uuid references public.participants(id) on delete set null,
  inviter_condition text check (inviter_condition in ('control', 'competition', 'seed', 'none')),
  assigned_at timestamptz not null default now(),
  joined_at timestamptz
);

create unique index if not exists group_competition_assignment_invitation_idx
  on public.group_competition_assignments (invitation_id) where invitation_id is not null;
create unique index if not exists group_competition_assignment_participant_idx
  on public.group_competition_assignments (participant_id) where participant_id is not null;
create index if not exists group_competition_assignment_device_idx
  on public.group_competition_assignments (experiment_id, device_hash) where device_hash is not null;
create index if not exists group_competition_assignment_condition_idx
  on public.group_competition_assignments (experiment_id, condition, assigned_at);

alter table public.group_competition_assignments enable row level security;
revoke all on public.group_competition_assignments from anon, authenticated;

-- ───────────── 3. Scoring and the leaderboard ─────────────
-- Totals per group. Deleted and suspended participants never count.
create or replace function public.px_gc_stats(p_ids uuid[])
returns table (experiment_id uuid, participants integer, completed integer, referrals integer)
language sql stable security definer set search_path = public as $$
  select x.id,
    count(p.id)::integer,
    count(p.id) filter (where p.completed_at is not null)::integer,
    count(p.id) filter (where p.parent_id is not null and not p.flagged_same_network)::integer
  from unnest(p_ids) as x(id)
  left join public.participants p
    on p.experiment_id = x.id and p.deleted_at is null and p.suspended_at is null
  group by x.id
$$;

-- The leaderboard for one group's point of view. p_me = a participant of that group, or NULL (an
-- invitee who hasn't joined yet, or the admin preview). Totals only: no names, ids or answers.
create or replace function public.px_gc_board(p_experiment uuid, p_me uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  e public.experiments;
  s public.group_competition_settings;
  v_ids uuid[];
  v_requested text;
  v_metric text;
  v_fallback text;
  v_unit text;
  v_groups jsonb;
  v_me jsonb;
  v_size integer;
begin
  select * into e from public.experiments where id = p_experiment;
  if not found then return null; end if;
  select * into s from public.group_competition_settings where experiment_id = p_experiment;
  -- Only groups of the same kind compete: a test group never appears next to real ones.
  select array[p_experiment] || coalesce(array_agg(distinct x.id) filter (where x.id <> p_experiment), '{}')
    into v_ids
    from unnest(coalesce(s.competitor_ids, '{}'::uuid[])) c(id)
    join public.experiments x on x.id = c.id and x.is_test = e.is_test;

  v_requested := coalesce(s.ranking_metric, 'participation_rate');
  v_metric := v_requested;
  if v_requested = 'participation_rate' and exists (
       select 1 from unnest(v_ids) g(id)
       left join public.group_competition_settings gs on gs.experiment_id = g.id
       where gs.group_size is null or (coalesce(s.rate_needs_verified, false) and gs.size_basis is distinct from 'verified')) then
    v_metric := 'completion_rate';
    v_fallback := 'size_missing';
  end if;
  v_unit := case when v_metric in ('participation_rate', 'completion_rate') then 'percent' else 'count' end;

  with g as (
    select st.experiment_id, st.participants, st.completed, st.referrals,
      coalesce(nullif(btrim(gs.group_label), ''), nullif(btrim(ex.community_name), ''), ex.name) as label,
      gs.group_size, gs.size_basis,
      case v_metric
        when 'participants' then st.participants::numeric
        when 'completed' then st.completed::numeric
        when 'referrals' then st.referrals::numeric
        when 'completion_rate' then case when st.participants > 0 then st.completed::numeric / st.participants end
        else st.participants::numeric / nullif(gs.group_size, 0)
      end as value
    from public.px_gc_stats(v_ids) st
    join public.experiments ex on ex.id = st.experiment_id
    left join public.group_competition_settings gs on gs.experiment_id = st.experiment_id
  ), r as (
    select g.*,
      case when g.participants > 0 and g.value is not null
           then rank() over (order by g.value desc nulls last) end as rnk
    from g
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'label', r.label,
      'rank', r.rnk,
      'value', case when r.value is null then null else round(r.value, 4) end,
      'participants', r.participants,
      'completed', r.completed,
      'referrals', r.referrals,
      'size', r.group_size,
      'size_basis', r.size_basis,
      'rate', case when r.group_size is null then null else round(r.participants::numeric / r.group_size, 4) end,
      'is_mine', r.experiment_id = p_experiment)
    order by r.rnk nulls last, r.label), '[]'::jsonb)
  into v_groups
  from r;

  v_size := s.group_size;

  if p_me is not null then
    select jsonb_build_object(
      'joined', true,
      'completed', exists (select 1 from public.participants where id = p_me and completed_at is not null),
      'referrals', (select count(*) from public.participants c
                    where c.parent_id = p_me and c.deleted_at is null and c.suspended_at is null
                      and not c.flagged_same_network),
      -- What one person adds to the group's participation rate, in percentage points.
      'adds_pct', case when v_size is null then null else round(100.0 / v_size, 2) end)
    into v_me;
  else
    v_me := jsonb_build_object('joined', false,
      'adds_pct', case when v_size is null then null else round(100.0 / v_size, 2) end);
  end if;

  return jsonb_build_object(
    'metric', v_metric,
    'metric_requested', v_requested,
    'unit', v_unit,
    'fallback', v_fallback,
    'groups', v_groups,
    'me', v_me,
    'messaging', jsonb_build_object('headline', s.headline, 'subline', s.subline, 'footer', s.footer),
    'as_of', now());
end $$;

-- What an invitee (before joining) is allowed to see: only when they were assigned 'competition'
-- and the group shows the leaderboard on the invitation page.
create or replace function public.px_gc_invite_payload(a public.group_competition_assignments)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if a.id is null or a.condition <> 'competition' then return null; end if;
  if not exists (select 1 from public.group_competition_settings s
                 where s.experiment_id = a.experiment_id and s.enabled and s.show_on_invite) then
    return null;
  end if;
  return jsonb_build_object('placement', 'invite', 'condition', 'competition')
    || jsonb_build_object('board', public.px_gc_board(a.experiment_id, null));
end $$;

-- What a participant sees on the completion page.
create or replace function public.px_gc_participant_payload(me public.participants)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  a public.group_competition_assignments;
begin
  if me.id is null then return null; end if;
  select * into a from public.group_competition_assignments where participant_id = me.id;
  if not found or a.condition <> 'competition' then return null; end if;
  if not exists (select 1 from public.group_competition_settings s
                 where s.experiment_id = me.experiment_id and s.enabled and s.show_on_completion) then
    return null;
  end if;
  return jsonb_build_object('placement', 'completion', 'condition', 'competition')
    || jsonb_build_object('board', public.px_gc_board(me.experiment_id, me.id));
end $$;

-- ───────────── 4. Condition assignment ─────────────
-- Fixes the condition for an invitation the first time it is opened, then returns the same row
-- every time. Order: this invitation → an existing participant → this device in this group → new
-- random draw. Returns NULL when the group isn't running the leaderboard (nothing is recorded).
create or replace function public.px_gc_assign(inv public.invitations, p_device text)
returns public.group_competition_assignments
language plpgsql volatile security definer set search_path = public as $$
declare
  s public.group_competition_settings;
  a public.group_competition_assignments;
  me public.participants;
  v_device text := public.px_hash(nullif(p_device, ''));
  v_master boolean := inv.kind = 'seed_broadcast' and inv.broadcast_parent is null;
  v_condition text;
  v_method text;
  v_inviter_condition text;
begin
  select * into s from public.group_competition_settings where experiment_id = inv.experiment_id and enabled;
  if not found then return null; end if;

  -- 1. This invitation already has a condition.
  if not v_master then
    select * into a from public.group_competition_assignments where invitation_id = inv.id;
    if found then return a; end if;
  end if;

  -- 2. Someone who is already a participant keeps their own condition (a repeat visit or a
  --    second link). People who joined before this test started are simply not part of it.
  me := public.px_me();
  if me.id is not null and me.experiment_id = inv.experiment_id then
    select * into a from public.group_competition_assignments where participant_id = me.id;
    if found then return a; end if;
    return null;
  end if;

  -- A shared broadcast link has no owner until the visitor has a session: without a device there is
  -- nothing stable to key the condition on, so they are not enrolled.
  if v_master and v_device is null then return null; end if;

  perform pg_advisory_xact_lock(hashtextextended(inv.experiment_id::text || ':' || coalesce(v_device, inv.id::text), 0));
  if not v_master then
    select * into a from public.group_competition_assignments where invitation_id = inv.id;
    if found then return a; end if;
  end if;

  -- 3. This device already has a condition in this group: reuse it (repeat visits, a second link,
  --    a visitor who opened a broadcast link and now has their own copy of it).
  if v_device is not null then
    select * into a from public.group_competition_assignments
      where experiment_id = inv.experiment_id and device_hash = v_device
      order by assigned_at, id limit 1;
    if found then
      if v_master then return a; end if;
      if a.invitation_id is null then
        update public.group_competition_assignments set invitation_id = inv.id where id = a.id returning * into a;
        return a;
      end if;
      insert into public.group_competition_assignments
        (experiment_id, invitation_id, device_hash, condition, method, carried, link_kind,
         inviter_participant_id, inviter_condition)
      values (inv.experiment_id, inv.id, v_device, a.condition, a.method, true, inv.kind,
         inv.sender_id,
         case when inv.sender_id is null then 'seed'
              else coalesce((select x.condition from public.group_competition_assignments x
                             where x.participant_id = inv.sender_id), 'none') end)
      on conflict (invitation_id) where invitation_id is not null do nothing;
      select * into a from public.group_competition_assignments where invitation_id = inv.id;
      return a;
    end if;
  end if;

  -- 4. A new person: draw a condition.
  if s.ab_enabled then
    v_method := 'random';
    v_condition := case when random() < 0.5 then 'competition' else 'control' end;
  else
    v_method := 'all';
    v_condition := 'competition';
  end if;
  v_inviter_condition := case when inv.sender_id is null then 'seed'
    else coalesce((select x.condition from public.group_competition_assignments x
                   where x.participant_id = inv.sender_id), 'none') end;

  insert into public.group_competition_assignments
    (experiment_id, invitation_id, device_hash, condition, method, link_kind,
     inviter_participant_id, inviter_condition)
  values (inv.experiment_id, case when v_master then null else inv.id end, v_device, v_condition, v_method,
     inv.kind, inv.sender_id, v_inviter_condition)
  on conflict (invitation_id) where invitation_id is not null do nothing;

  if v_master then
    select * into a from public.group_competition_assignments
      where experiment_id = inv.experiment_id and device_hash = v_device and invitation_id is null
      order by assigned_at, id limit 1;
  else
    select * into a from public.group_competition_assignments where invitation_id = inv.id;
  end if;
  return a;
end $$;

-- ───────────── 5. Wrappers around existing functions (fail-open) ─────────────
-- Opening a link: add the leaderboard to the response only for people in the competition condition.
-- Control (and everyone in a group without the leaderboard) gets the original response, key for key.
do $$ begin
  if to_regprocedure('public.px_open_invitation_v22(text, text)') is null then
    alter function public.open_invitation(text, text) rename to px_open_invitation_v22;
  end if;
end $$;

create or replace function public.open_invitation(p_token text, p_device text default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v jsonb := public.px_open_invitation_v22(p_token, p_device);
  inv public.invitations;
  a public.group_competition_assignments;
  extra jsonb;
begin
  if v ->> 'state' is distinct from 'ok' then return v; end if;
  begin
    select * into inv from public.invitations where token = public.px_resolve_token(p_token);
    if found then
      perform public.px_scope(inv.experiment_id);
      a := public.px_gc_assign(inv, p_device);
      if a.id is not null then
        extra := public.px_gc_invite_payload(a);
        if extra is not null then
          v := v || jsonb_build_object('competition', extra);
        end if;
      end if;
    end if;
  exception when others then
    raise warning 'group competition skipped on open: %', sqlerrm;
    return v;
  end;
  return v;
end $$;

-- Joining: link the condition that was fixed when the invitation was opened to the new participant.
do $$ begin
  if to_regprocedure('public.px_accept_invitation_v22(text, text, boolean, boolean, text, text, boolean)') is null then
    alter function public.accept_invitation(text, text, boolean, boolean, text, text, boolean)
      rename to px_accept_invitation_v22;
  end if;
end $$;

create or replace function public.accept_invitation(
  p_token text, p_display_name text, p_research_consent boolean, p_marketing_consent boolean default false,
  p_device text default null, p_category text default null, p_eligible boolean default null
)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v jsonb := public.px_accept_invitation_v22(p_token, p_display_name, p_research_consent,
    p_marketing_consent, p_device, p_category, p_eligible);
  inv public.invitations;
  me public.participants;
begin
  begin
    select * into inv from public.invitations where token = public.px_resolve_token(p_token);
    if found then
      perform public.px_scope(inv.experiment_id);
      me := public.px_me();
      if me.id is not null and me.invitation_id = inv.id then
        update public.group_competition_assignments
           set participant_id = me.id, joined_at = coalesce(joined_at, now())
         where invitation_id = inv.id and participant_id is null
           and not exists (select 1 from public.group_competition_assignments x where x.participant_id = me.id);
      end if;
    end if;
  exception when others then
    raise warning 'group competition skipped on accept: %', sqlerrm;
  end;
  return v;
end $$;

-- The participant's own state: the completion-page leaderboard.
do $$ begin
  if to_regprocedure('public.px_get_my_state_v22()') is null then
    alter function public.get_my_state() rename to px_get_my_state_v22;
  end if;
end $$;

create or replace function public.get_my_state()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v jsonb := public.px_get_my_state_v22();
  me public.participants := public.px_me();
  extra jsonb;
begin
  if me.id is null then return v; end if;
  begin
    extra := public.px_gc_participant_payload(me);
  exception when others then
    return v;
  end;
  if extra is not null then
    v := v || jsonb_build_object('competition', extra);
  end if;
  return v;
end $$;

-- Erasure: forget the device the condition was keyed on. (The participant row is already anonymized
-- by the existing function; the condition itself carries no identity.)
do $$ begin
  if to_regprocedure('public.px_delete_my_data_v22()') is null then
    alter function public.delete_my_data() rename to px_delete_my_data_v22;
  end if;
end $$;

create or replace function public.delete_my_data()
returns jsonb language plpgsql volatile security definer set search_path = public as $$
begin
  update public.group_competition_assignments set device_hash = null
   where participant_id in (select id from public.participants where user_id = auth.uid() and deleted_at is null);
  return public.px_delete_my_data_v22();
end $$;

-- ───────────── 6. Public leaderboard (refreshes without reloading) ─────────────
-- p_token: an invitation link (before joining). No token: the signed-in participant. It only ever
-- returns the condition that person was assigned; it never assigns one, and control sees nothing.
create or replace function public.get_group_leaderboard(p_token text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  inv public.invitations;
  a public.group_competition_assignments;
  me public.participants;
  v jsonb;
begin
  if p_token is not null then
    select * into inv from public.invitations where token = p_token and status <> 'revoked';
    if not found then return jsonb_build_object('visible', false); end if;
    -- A broadcast link's owner is whoever is signed in; the shared master link has none.
    if inv.kind = 'seed_broadcast' and inv.broadcast_parent is null then
      select i.* into inv from public.invitations i where i.broadcast_parent = inv.id and i.claimed_by = auth.uid();
      if not found then return jsonb_build_object('visible', false); end if;
    end if;
    select * into a from public.group_competition_assignments where invitation_id = inv.id;
    if not found then return jsonb_build_object('visible', false); end if;
    v := public.px_gc_invite_payload(a);
  else
    me := public.px_me();
    v := public.px_gc_participant_payload(me);
  end if;
  if v is null then return jsonb_build_object('visible', false); end if;
  return jsonb_build_object('visible', true) || v;
end $$;

-- ───────────── 7. Admin: settings ─────────────
create or replace function public.admin_group_competition_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public.px_require_admin();
  return jsonb_build_object('experiments', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', e.id, 'name', e.name, 'community_name', e.community_name, 'is_test', e.is_test,
      'status', e.status, 'abc_enabled', e.abc_enabled, 'abc_version', e.abc_version,
      'participants', st.participants, 'completed', st.completed, 'referrals', st.referrals,
      'settings', case when s.experiment_id is null then null else to_jsonb(s) - 'experiment_id' end)
      order by e.is_test, e.created_at)
    from public.experiments e
    cross join lateral (select * from public.px_gc_stats(array[e.id])) st
    left join public.group_competition_settings s on s.experiment_id = e.id), '[]'::jsonb));
end $$;

-- Partial update: only the keys present in p_settings change. Never touches the experiment itself.
create or replace function public.admin_save_group_competition(p_experiment_id uuid, p_settings jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  e public.experiments;
  cur public.group_competition_settings;
  n public.group_competition_settings;
  j jsonb := coalesce(p_settings, '{}'::jsonb);
  v_competitors uuid[];
  v_size integer;
  v_basis text;
  v_metric text;
begin
  perform public.px_require_admin();
  select * into e from public.experiments where id = p_experiment_id;
  if not found then raise exception 'unknown_experiment' using errcode = '22023'; end if;
  select * into cur from public.group_competition_settings where experiment_id = p_experiment_id;

  v_metric := case when j ? 'ranking_metric' then j ->> 'ranking_metric' else coalesce(cur.ranking_metric, 'participation_rate') end;
  if v_metric not in ('participation_rate', 'completion_rate', 'participants', 'completed', 'referrals') then
    raise exception 'invalid_metric' using errcode = '22023';
  end if;

  if j ? 'competitor_ids' then
    select coalesce(array_agg(distinct x.id), '{}') into v_competitors
      from jsonb_array_elements_text(coalesce(nullif(j -> 'competitor_ids', 'null'::jsonb), '[]'::jsonb)) c(id)
      join public.experiments x on x.id = c.id::uuid and x.id <> p_experiment_id;
    if exists (select 1 from unnest(v_competitors) c(id)
               join public.experiments x on x.id = c.id where x.is_test is distinct from e.is_test) then
      raise exception 'competitor_test_mismatch' using errcode = '22023';
    end if;
  else
    v_competitors := coalesce(cur.competitor_ids, '{}');
  end if;

  v_size := case when j ? 'group_size' then nullif(j ->> 'group_size', '')::integer else cur.group_size end;
  v_basis := case when j ? 'size_basis' then nullif(j ->> 'size_basis', '') else cur.size_basis end;
  if v_size is null then v_basis := null;
  elsif v_basis is null then v_basis := 'estimated';
  end if;

  n.experiment_id := p_experiment_id;
  n.enabled := case when j ? 'enabled' then coalesce((j ->> 'enabled')::boolean, false) else coalesce(cur.enabled, false) end;
  n.ab_enabled := case when j ? 'ab_enabled' then coalesce((j ->> 'ab_enabled')::boolean, false) else coalesce(cur.ab_enabled, false) end;
  n.group_label := case when j ? 'group_label' then nullif(btrim(j ->> 'group_label'), '') else cur.group_label end;
  n.group_size := v_size;
  n.size_basis := v_basis;
  n.rate_needs_verified := case when j ? 'rate_needs_verified' then coalesce((j ->> 'rate_needs_verified')::boolean, false) else coalesce(cur.rate_needs_verified, false) end;
  n.competitor_ids := v_competitors;
  n.ranking_metric := v_metric;
  n.show_on_invite := case when j ? 'show_on_invite' then coalesce((j ->> 'show_on_invite')::boolean, true) else coalesce(cur.show_on_invite, true) end;
  n.show_on_completion := case when j ? 'show_on_completion' then coalesce((j ->> 'show_on_completion')::boolean, true) else coalesce(cur.show_on_completion, true) end;
  n.headline := case when j ? 'headline' then nullif(btrim(j ->> 'headline'), '') else cur.headline end;
  n.subline := case when j ? 'subline' then nullif(btrim(j ->> 'subline'), '') else cur.subline end;
  n.footer := case when j ? 'footer' then nullif(btrim(j ->> 'footer'), '') else cur.footer end;

  if n.enabled and coalesce(array_length(n.competitor_ids, 1), 0) = 0 then
    raise exception 'needs_competitors' using errcode = '22023';
  end if;

  insert into public.group_competition_settings
    (experiment_id, enabled, ab_enabled, group_label, group_size, size_basis, rate_needs_verified,
     competitor_ids, ranking_metric, show_on_invite, show_on_completion, headline, subline, footer, updated_at)
  values (n.experiment_id, n.enabled, n.ab_enabled, n.group_label, n.group_size, n.size_basis, n.rate_needs_verified,
     n.competitor_ids, n.ranking_metric, n.show_on_invite, n.show_on_completion, n.headline, n.subline, n.footer, now())
  on conflict (experiment_id) do update set
    enabled = excluded.enabled, ab_enabled = excluded.ab_enabled, group_label = excluded.group_label,
    group_size = excluded.group_size, size_basis = excluded.size_basis,
    rate_needs_verified = excluded.rate_needs_verified, competitor_ids = excluded.competitor_ids,
    ranking_metric = excluded.ranking_metric, show_on_invite = excluded.show_on_invite,
    show_on_completion = excluded.show_on_completion, headline = excluded.headline,
    subline = excluded.subline, footer = excluded.footer, updated_at = now();

  return (select to_jsonb(s) - 'experiment_id' from public.group_competition_settings s where s.experiment_id = p_experiment_id);
end $$;

-- The real board for a group, exactly as participants would get it (even while the leaderboard is
-- switched off), plus anything the admin should fix first.
create or replace function public.admin_group_leaderboard_preview(p_experiment_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  e public.experiments;
  s public.group_competition_settings;
  b jsonb;
  w jsonb := '[]'::jsonb;
  r record;
begin
  perform public.px_require_admin();
  select * into e from public.experiments where id = p_experiment_id;
  if not found then raise exception 'unknown_experiment' using errcode = '22023'; end if;
  select * into s from public.group_competition_settings where experiment_id = p_experiment_id;
  b := public.px_gc_board(p_experiment_id, null);

  if s.experiment_id is null or coalesce(array_length(s.competitor_ids, 1), 0) = 0 then
    w := w || to_jsonb('no_competitors'::text);
  end if;
  if b ->> 'fallback' = 'size_missing' then
    w := w || to_jsonb('size_missing_fallback'::text);
  end if;
  for r in
    select coalesce(nullif(btrim(gs.group_label), ''), nullif(btrim(ex.community_name), ''), ex.name) as label,
           gs.group_label is null and nullif(btrim(ex.community_name), '') is null as internal_name,
           gs.group_size, st.participants
      from unnest(array[p_experiment_id] || coalesce(s.competitor_ids, '{}')) u(id)
      join public.experiments ex on ex.id = u.id and ex.is_test = e.is_test
      left join public.group_competition_settings gs on gs.experiment_id = ex.id
      cross join lateral (select * from public.px_gc_stats(array[ex.id])) st
  loop
    if r.internal_name then w := w || to_jsonb('internal_name:' || r.label); end if;
    if r.group_size is not null and r.participants > r.group_size then
      w := w || to_jsonb('size_below_participants:' || r.label);
    end if;
    if r.group_size is null and coalesce(s.ranking_metric, 'participation_rate') = 'participation_rate' then
      w := w || to_jsonb('size_missing:' || r.label);
    end if;
  end loop;
  if s.enabled and not s.ab_enabled then
    w := w || to_jsonb('everyone_sees_leaderboard'::text);
  end if;
  return jsonb_build_object('board', b, 'warnings', w, 'is_test', e.is_test);
end $$;

-- ───────────── 8. Admin: A/B analytics and export ─────────────
-- Shared filters. Analysis is always inside one kind of data (real or test), and by default only
-- randomized assignments (method = 'random'): rows from times when A/B was off are not a comparison.
--   p_type: NULL (all), 'abc' (V1), 'abc_v2', or 'none' (no ABC questions)
--   p_min_age_hours: leave out people assigned too recently to have had time to finish
create or replace function public.px_gc_filtered(
  p_experiment_ids uuid[], p_from timestamptz, p_to timestamptz, p_type text, p_data text,
  p_random_only boolean, p_min_age_hours integer
) returns setof public.group_competition_assignments
language sql stable security definer set search_path = public as $$
  select a.* from public.group_competition_assignments a
  join public.experiments e on e.id = a.experiment_id
  where (p_experiment_ids is null or cardinality(p_experiment_ids) = 0 or a.experiment_id = any(p_experiment_ids))
    and e.is_test = (coalesce(p_data, 'real') = 'test')
    and (p_from is null or a.assigned_at >= p_from)
    and (p_to is null or a.assigned_at < p_to)
    and a.assigned_at <= now() - make_interval(hours => greatest(coalesce(p_min_age_hours, 0), 0))
    and (not coalesce(p_random_only, true) or a.method = 'random')
    and (p_type is null or p_type = '' or p_type = case when not e.abc_enabled then 'none'
                                                        when e.abc_version = 'v2' then 'abc_v2' else 'abc' end)
    and not exists (select 1 from public.participants d where d.id = a.participant_id and d.deleted_at is not null)
$$;

create or replace function public.admin_group_competition_stats(
  p_experiment_ids uuid[] default null, p_from timestamptz default null, p_to timestamptz default null,
  p_type text default null, p_data text default 'real', p_random_only boolean default true,
  p_min_age_hours integer default 0
) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v jsonb;
begin
  perform public.px_require_admin();
  with a as (
    select * from public.px_gc_filtered(p_experiment_ids, p_from, p_to, p_type, p_data, p_random_only, p_min_age_hours)
  ), vis as (
    select a.condition,
      count(*) as assignments,
      count(distinct coalesce(a.device_hash, a.id::text)) as visitors,
      coalesce(sum(greatest(coalesce(i.open_count, 1) - 1, 0)), 0) as repeat_opens,
      count(*) filter (where a.carried) as carried
    from a left join public.invitations i on i.id = a.invitation_id
    group by a.condition
  ), j as (
    select a.condition, a.inviter_condition, p.id as pid,
      p.created_at as p_created, p.completed_at as p_completed,
      (r1.participant_id is not null or r2.participant_id is not null) as s_started,
      coalesce(r1.completed_at, r2.completed_at) as s_completed,
      coalesce(r1.started_at, r2.started_at) as s_started_at,
      (p.email is not null
        or exists (select 1 from public.community_signups cs where cs.participant_id = p.id)
        or exists (select 1 from public.waitlist w where w.participant_id = p.id)) as has_email,
      (select count(*) from public.invitations x where x.sender_id = p.id and x.kind in ('standard', 'additional')) as inv_gen,
      (select count(*) from public.invitations x where x.sender_id = p.id and x.kind in ('standard', 'additional')
                                                  and x.status = 'accepted') as inv_acc
    from a
    join public.participants p on p.id = a.participant_id and p.deleted_at is null
    left join public.abc_responses r1 on r1.participant_id = p.id
    left join public.abc_v2_responses r2 on r2.participant_id = p.id
  ), agg as (
    select condition,
      count(*) as joined,
      count(*) filter (where s_started) as survey_started,
      count(*) filter (where s_completed is not null) as survey_completed,
      count(*) filter (where p_completed is not null) as experiment_completed,
      avg(extract(epoch from s_completed - s_started_at)) filter (where s_completed is not null) as mean_survey_seconds,
      percentile_cont(0.5) within group (order by extract(epoch from s_completed - s_started_at))
        filter (where s_completed is not null) as median_survey_seconds,
      avg(extract(epoch from p_completed - p_created)) filter (where p_completed is not null) as mean_experiment_seconds,
      percentile_cont(0.5) within group (order by extract(epoch from p_completed - p_created))
        filter (where p_completed is not null) as median_experiment_seconds,
      coalesce(sum(inv_gen), 0) as invitations_generated,
      count(*) filter (where inv_gen > 0) as inviters,
      coalesce(sum(inv_acc), 0) as referral_conversions,
      count(*) filter (where has_email) as provided_email
    from j group by condition
  ), sp as (
    select a.inviter_condition, a.condition, count(*) as assigned,
      count(distinct coalesce(a.device_hash, a.id::text)) as visitors,
      count(p.id) as joined,
      count(p.id) filter (where coalesce(r1.completed_at, r2.completed_at) is not null) as survey_completed
    from a
    left join public.participants p on p.id = a.participant_id and p.deleted_at is null
    left join public.abc_responses r1 on r1.participant_id = p.id
    left join public.abc_v2_responses r2 on r2.participant_id = p.id
    group by a.inviter_condition, a.condition
  )
  select jsonb_build_object(
    'conditions', coalesce((
      select jsonb_object_agg(c.condition, to_jsonb(vis) - 'condition' || coalesce(to_jsonb(agg) - 'condition', '{}'::jsonb))
      from (select distinct condition from vis) c
      left join vis on vis.condition = c.condition
      left join agg on agg.condition = c.condition), '{}'::jsonb),
    'spillover', coalesce((select jsonb_agg(to_jsonb(sp) order by sp.inviter_condition, sp.condition) from sp), '[]'::jsonb),
    'methods', coalesce((
      select jsonb_object_agg(m.method, m.n) from (
        select a.method, count(*) n
        from public.group_competition_assignments a
        join public.experiments e on e.id = a.experiment_id
        where (p_experiment_ids is null or cardinality(p_experiment_ids) = 0 or a.experiment_id = any(p_experiment_ids))
          and e.is_test = (coalesce(p_data, 'real') = 'test')
          and (p_from is null or a.assigned_at >= p_from) and (p_to is null or a.assigned_at < p_to)
        group by a.method) m), '{}'::jsonb),
    'data', coalesce(p_data, 'real'),
    'random_only', coalesce(p_random_only, true))
  into v;
  return v;
end $$;

-- Anonymized, one row per assignment (visitors who never joined are included, so join rates can be
-- recomputed). Random ids and a pseudonymous visitor key only: no names, emails, device hashes or IPs.
create or replace function public.admin_group_competition_export(
  p_experiment_ids uuid[] default null, p_from timestamptz default null, p_to timestamptz default null,
  p_type text default null, p_data text default 'real', p_random_only boolean default true,
  p_min_age_hours integer default 0
) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v jsonb;
begin
  perform public.px_require_admin();
  with recursive a as (
    select * from public.px_gc_filtered(p_experiment_ids, p_from, p_to, p_type, p_data, p_random_only, p_min_age_hours)
  ), cond as (
    -- Each participant's condition, whatever the filters (chains cross filtered-out rows).
    select x.participant_id, x.condition from public.group_competition_assignments x where x.participant_id is not null
  ), chain as (
    select p.id, p.id as root_id, 0 as ancestors, 0 as comp_ancestors
    from public.participants p where p.parent_id is null
    union all
    select c.id, ch.root_id, ch.ancestors + 1,
           ch.comp_ancestors + (case when (select cd.condition from cond cd where cd.participant_id = ch.id) = 'competition' then 1 else 0 end)
    from public.participants c join chain ch on c.parent_id = ch.id
  )
  select coalesce(jsonb_agg(row_to_json(x) order by x.assigned_at, x.assignment_id), '[]'::jsonb) into v from (
    select a.id as assignment_id, a.experiment_id, e.name as experiment, e.is_test as test_experiment,
      case when not e.abc_enabled then 'none' when e.abc_version = 'v2' then 'abc_v2' else 'abc' end as experiment_type,
      a.condition, a.method as assignment_method, a.carried,
      substr(md5(coalesce(a.device_hash, a.id::text)), 1, 12) as visitor_key,
      greatest(coalesce(i.open_count, 1) - 1, 0) as repeat_opens,
      a.link_kind, a.assigned_at,
      p.id is not null as joined, p.id as participant_id, a.joined_at, p.depth as generation,
      a.inviter_participant_id, a.inviter_condition,
      ch.root_id as root_participant_id, (select cd.condition from cond cd where cd.participant_id = ch.root_id) as root_condition,
      ch.comp_ancestors as ancestors_in_competition,
      (a.condition = 'control' and coalesce(ch.comp_ancestors, 0) > 0) as possible_spillover,
      case when r2.participant_id is not null then 'v2' when r1.participant_id is not null then 'v1' end as abc_version,
      coalesce(r1.started_at, r2.started_at) as survey_started_at,
      coalesce(r1.completed_at, r2.completed_at) as survey_completed_at,
      round(extract(epoch from coalesce(r1.completed_at, r2.completed_at) - coalesce(r1.started_at, r2.started_at))::numeric, 1) as survey_seconds,
      p.completed_at as experiment_completed_at,
      round(extract(epoch from p.completed_at - p.created_at)::numeric, 1) as experiment_seconds,
      (select count(*) from public.invitations x where x.sender_id = p.id and x.kind in ('standard', 'additional')) as invitations_generated,
      (select count(*) from public.invitations x where x.sender_id = p.id and x.kind in ('standard', 'additional') and x.status = 'accepted') as referral_conversions,
      (p.id is not null and (p.email is not null
        or exists (select 1 from public.community_signups cs where cs.participant_id = p.id)
        or exists (select 1 from public.waitlist w where w.participant_id = p.id))) as provided_email
    from a
    join public.experiments e on e.id = a.experiment_id
    left join public.invitations i on i.id = a.invitation_id
    left join public.participants p on p.id = a.participant_id and p.deleted_at is null
    left join chain ch on ch.id = p.id
    left join public.abc_responses r1 on r1.participant_id = p.id
    left join public.abc_v2_responses r2 on r2.participant_id = p.id) x;
  return v;
end $$;

-- ───────────── 9. Access ─────────────
-- Internals: nobody calls these directly.
revoke execute on function public.px_gc_stats(uuid[]) from public, anon, authenticated;
revoke execute on function public.px_gc_board(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.px_gc_invite_payload(public.group_competition_assignments) from public, anon, authenticated;
revoke execute on function public.px_gc_participant_payload(public.participants) from public, anon, authenticated;
revoke execute on function public.px_gc_assign(public.invitations, text) from public, anon, authenticated;
revoke execute on function public.px_gc_filtered(uuid[], timestamptz, timestamptz, text, text, boolean, integer) from public, anon, authenticated;
revoke execute on function public.px_open_invitation_v22(text, text) from public, anon, authenticated;
revoke execute on function public.px_accept_invitation_v22(text, text, boolean, boolean, text, text, boolean) from public, anon, authenticated;
revoke execute on function public.px_get_my_state_v22() from public, anon, authenticated;
revoke execute on function public.px_delete_my_data_v22() from public, anon, authenticated;

-- The wrapped functions keep exactly the access they had.
revoke execute on function public.open_invitation(text, text) from public;
grant execute on function public.open_invitation(text, text) to anon, authenticated;
revoke execute on function public.accept_invitation(text, text, boolean, boolean, text, text, boolean) from public, anon;
grant execute on function public.accept_invitation(text, text, boolean, boolean, text, text, boolean) to authenticated;
revoke execute on function public.get_my_state() from public, anon;
grant execute on function public.get_my_state() to authenticated;
revoke execute on function public.delete_my_data() from public, anon;
grant execute on function public.delete_my_data() to authenticated;

-- The leaderboard: invitees (not signed in yet) and participants.
revoke execute on function public.get_group_leaderboard(text) from public;
grant execute on function public.get_group_leaderboard(text) to anon, authenticated;

-- Admin only (each checks px_require_admin itself).
revoke execute on function public.admin_group_competition_overview() from public, anon;
revoke execute on function public.admin_save_group_competition(uuid, jsonb) from public, anon;
revoke execute on function public.admin_group_leaderboard_preview(uuid) from public, anon;
revoke execute on function public.admin_group_competition_stats(uuid[], timestamptz, timestamptz, text, text, boolean, integer) from public, anon;
revoke execute on function public.admin_group_competition_export(uuid[], timestamptz, timestamptz, text, text, boolean, integer) from public, anon;
grant execute on function public.admin_group_competition_overview() to authenticated;
grant execute on function public.admin_save_group_competition(uuid, jsonb) to authenticated;
grant execute on function public.admin_group_leaderboard_preview(uuid) to authenticated;
grant execute on function public.admin_group_competition_stats(uuid[], timestamptz, timestamptz, text, text, boolean, integer) to authenticated;
grant execute on function public.admin_group_competition_export(uuid[], timestamptz, timestamptz, text, text, boolean, integer) to authenticated;
