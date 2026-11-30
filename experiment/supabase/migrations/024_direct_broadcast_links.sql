-- The Pipeline Experiment: Broadcast links (migration 024).
--
-- Three ways to send a seed link, from one-to-one to one-to-many:
--   Seed        (kind seed_personal)          a personal invitation to one person.
--   Group Chat  (kind seed_broadcast)         what was called "Broadcast" until now: one reusable link
--                                             for a group where people probably know the sender.
--                                             NOTHING about it changes except its label in the admin.
--   Broadcast   (kind seed_direct_broadcast)  NEW. One reusable link for a whole community (for example
--                                             an email chain) where people may not know the sender.
--
-- Someone who joins through a Broadcast link:
--   * goes through the same community confirmation and join form as everyone else,
--   * is NOT asked how they know the sender or how close they are (there is no sender to ask about),
--   * answers the three-situation ABC questions, where the introduction in the third situation comes
--     from "someone in their community whom they personally know" (intermediary_type community_member),
--   * then gets two ordinary invitation links like anyone else. Those links are kind 'standard', so
--     everyone they invite gets the original survey, including the closeness questions about their inviter.
--
-- Data: a Broadcast joiner's ABC answers stay in abc_v2_responses with link_kind 'seed_direct_broadcast'
-- and intermediary_type 'community_member', so they are always separable. They have no relationship
-- ratings, and nothing here ever writes a zero for a missing rating: connection_strength stays NULL.
-- Their rows are kept out of the ABC strength bands and the original paired comparisons, and are
-- reported on their own ("direct_broadcast" in admin_abc_v2_stats).
--
-- BACKWARD COMPATIBLE with the code that is live now (both use this one database):
--   * additive: two CHECK lists gain one value each; no table, column, index, policy or grant changes;
--   * every function below keeps its name, arguments and return type, and behaves exactly as before
--     for every existing link kind (verified by running the same scripted scenarios before and after);
--   * new fields in JSON results are only added, never renamed or removed;
--   * if the live site's older code ever opens a Broadcast link, the server itself refuses to record
--     relationship answers for it, so those people can never end up in the strength data.
--
-- Safe to run more than once. Run after 023. To undo: supabase/rollback/024_direct_broadcast_links_rollback.sql

begin;

-- ───────────── 1. Two CHECK lists gain one value each ─────────────
alter table public.invitations drop constraint if exists invitations_kind_check;
alter table public.invitations add constraint invitations_kind_check
  check (kind in ('seed_personal', 'seed_broadcast', 'seed_direct_broadcast', 'standard', 'additional'));

alter table public.abc_v2_responses drop constraint if exists abc_v2_responses_intermediary_type_check;
alter table public.abc_v2_responses add constraint abc_v2_responses_intermediary_type_check
  check (intermediary_type in ('inviter', 'seed_sender', 'broadcast_sender', 'community_member', 'none'));

-- ───────────── 2. Each person's private copy of a reusable link keeps the link's kind ─────────────
-- (Group Chat links behave exactly as before. A Broadcast link is copied the same way.)
create or replace function public.px_resolve_token(p_token text)
returns text language plpgsql volatile security definer set search_path = public as $$
declare
  m public.invitations;
  c public.invitations;
begin
  if p_token is null or auth.uid() is null then
    return p_token;
  end if;
  select * into m from public.invitations where token = p_token;
  if not found or m.kind is null or m.kind not in ('seed_broadcast', 'seed_direct_broadcast')
     or m.broadcast_parent is not null or m.status = 'revoked' then
    return p_token;
  end if;
  select * into c from public.invitations where broadcast_parent = m.id and claimed_by = auth.uid();
  if not found then
    perform set_config('px.seed_experiment', m.experiment_id::text, true);
    perform set_config('px.invite_kind', m.kind, true);
    insert into public.invitations (token, experiment_id, sender_name, admin_note, kind, broadcast_parent, claimed_by)
    values (public.px_new_token(), m.experiment_id, m.sender_name, m.admin_note, m.kind, m.id, auth.uid())
    on conflict (broadcast_parent, claimed_by) where broadcast_parent is not null do nothing;
    perform set_config('px.seed_experiment', '', true);
    perform set_config('px.invite_kind', '', true);
    select * into c from public.invitations where broadcast_parent = m.id and claimed_by = auth.uid();
  end if;
  return c.token;
end $$;

-- ───────────── 3. Opening a link: tell the page what it is ─────────────
-- Adds `reusable` for a Broadcast link too, and `skip_relationship` (true only for a Broadcast link):
-- the page then skips "where do you know them from" and the closeness questions.
create or replace function public.open_invitation(p_token text, p_device text default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v jsonb := public.px_open_invitation_v19(public.px_resolve_token(p_token), p_device);
begin
  if exists (select 1 from public.invitations
             where token = p_token and kind in ('seed_broadcast', 'seed_direct_broadcast')
               and broadcast_parent is null and status <> 'revoked') then
    v := v || jsonb_build_object('reusable', true);
  end if;
  if exists (select 1 from public.invitations where token = p_token and kind = 'seed_direct_broadcast') then
    v := v || jsonb_build_object('skip_relationship', true);
  end if;
  return v;
end $$;

-- ───────────── 4. A Broadcast joiner never gets relationship answers recorded ─────────────
-- The page doesn't ask these questions for a Broadcast link. This makes the server refuse them too,
-- so older cached pages can't write a rating (or a "where do you know them from" answer) for someone
-- who has no sender. Every other link kind goes through the same functions as before.
create or replace function public.answer_invitation(p_token text, p_value text, p_response_ms integer default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  t text := public.px_resolve_token(p_token);
begin
  if exists (select 1 from public.invitations where token = t and kind = 'seed_direct_broadcast') then
    return jsonb_build_object('ok', true, 'skipped', true);
  end if;
  return public.px_answer_invitation_v19(t, p_value, p_response_ms);
end $$;

create or replace function public.rate_relationship(p_token text, p_closeness integer, p_comfort integer default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  t text := public.px_resolve_token(p_token);
begin
  if exists (select 1 from public.invitations where token = t and kind = 'seed_direct_broadcast') then
    return jsonb_build_object('ok', true, 'skipped', true);
  end if;
  return public.px_rate_relationship_v19(t, p_closeness, p_comfort);
end $$;

-- ───────────── 5. Admin: creating a Broadcast link ─────────────
-- p_kind: 'personal' (Seed), 'broadcast' (Group Chat, unchanged) or 'direct_broadcast' (Broadcast).
-- A Broadcast link needs the experiment to be on ABC V2 with a shared group set, and never has a
-- sender name (only the internal label).
create or replace function public.admin_create_experiment_seeds_v2(
  p_experiment_id uuid, p_count integer, p_sender_name text, p_label text, p_kind text default 'personal'
)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v jsonb;
  v_kind text := case p_kind when 'broadcast' then 'seed_broadcast' when 'personal' then 'seed_personal'
                             when 'direct_broadcast' then 'seed_direct_broadcast' end;
  v_label text := public.px_tidy_name(p_label);
  v_name text := case when p_kind = 'direct_broadcast' then null else nullif(public.px_tidy_name(p_sender_name), '') end;
  e public.experiments;
begin
  perform public.px_require_admin();
  if v_kind is null then
    raise exception 'invalid_value' using errcode = '22023';
  end if;
  select * into e from public.experiments where id = p_experiment_id;
  if not found then
    raise exception 'not_found' using errcode = '22023';
  end if;
  if char_length(coalesce(v_label, '')) > 80 then
    raise exception 'invalid_label' using errcode = '22023';
  end if;
  if v_kind = 'seed_direct_broadcast'
     and not (e.abc_enabled and e.abc_version = 'v2' and nullif(btrim(e.abc_v2_group), '') is not null) then
    raise exception 'abc_v2_required' using errcode = '22023';
  end if;
  -- Personal links always need a name; Group Chat links only when one is given; Broadcast links never.
  if v_kind <> 'seed_direct_broadcast' and (v_kind = 'seed_personal' or v_name is not null)
     and public.px_name_problem(p_sender_name) is not null then
    raise exception 'invalid_name' using errcode = '22023';
  end if;
  perform set_config('px.seed_experiment', p_experiment_id::text, true);
  perform set_config('px.invite_kind', v_kind, true);
  v := public.px_admin_create_seed_invitations_core(p_count, v_name, v_label);
  perform set_config('px.seed_experiment', '', true);
  perform set_config('px.invite_kind', '', true);
  return v;
end $$;

-- A Broadcast link keeps its kind (changing it would mix up its analytics); its label can still change.
create or replace function public.admin_update_seed(p_invitation_id uuid, p_label text, p_kind text default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  inv public.invitations;
  v_label text := public.px_tidy_name(p_label);
begin
  perform public.px_require_admin();
  if char_length(coalesce(v_label, '')) > 80 then
    raise exception 'invalid_label' using errcode = '22023';
  end if;
  select * into inv from public.invitations where id = p_invitation_id and sender_id is null;
  if not found then
    raise exception 'not_found' using errcode = '22023';
  end if;
  update public.invitations set admin_note = v_label where id = inv.id;
  if p_kind is not null and p_kind in ('personal', 'broadcast') and inv.kind <> 'seed_direct_broadcast' then
    if inv.status in ('created', 'opened') then
      update public.invitations set kind = case p_kind when 'broadcast' then 'seed_broadcast' else 'seed_personal' end
       where id = inv.id;
    end if;
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- A Broadcast link never shows a sender name.
CREATE OR REPLACE FUNCTION public.admin_set_seed_sender(p_invitation_id uuid, p_sender_name text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  inv public.invitations;
  v_name text := nullif(public.px_tidy_name(p_sender_name), '');
begin
  perform public.px_require_admin();
  select * into inv from public.invitations
    where id = p_invitation_id and sender_id is null and broadcast_parent is null;
  if not found then
    raise exception 'not_found' using errcode = '22023';
  end if;
  if inv.kind = 'seed_direct_broadcast' then
    -- A Broadcast link never shows a sender name.
    raise exception 'invalid_value' using errcode = '22023';
  end if;
  if inv.kind = 'seed_broadcast' then
    if v_name is not null and public.px_name_problem(p_sender_name) is not null then
      raise exception 'invalid_name' using errcode = '22023';
    end if;
  else
    -- A personal link has one recipient: its name can only change before they open it,
    -- and it can't be removed.
    if inv.status <> 'created' then
      raise exception 'invitation_used' using errcode = '22023';
    end if;
    if public.px_name_problem(p_sender_name) is not null then
      raise exception 'invalid_name' using errcode = '22023';
    end if;
  end if;
  update public.invitations set sender_name = v_name where id = inv.id;
  if inv.kind = 'seed_broadcast' then
    update public.invitations set sender_name = v_name
      where broadcast_parent = inv.id and status in ('created', 'opened');
  end if;
  return jsonb_build_object('ok', true, 'sender_name', v_name);
end $function$;

-- ───────────── 6. ABC V2: a Broadcast joiner is introduced by a fellow community member ─────────────
CREATE OR REPLACE FUNCTION public.px_abc_v2_context(me participants)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  e public.experiments;
  inv public.invitations;
  v_kind text;
  v_type text := 'none';
  v_pid uuid;
  v_name text;
  v_eligible boolean;
begin
  if me.id is null or me.deleted_at is not null or me.suspended_at is not null then
    return jsonb_build_object('eligible', false);
  end if;
  select * into e from public.experiments where id = me.experiment_id;
  -- Without the shared group, questions 1 and 2 would read the same: nobody gets V2 until it's set.
  if not found or not e.abc_enabled or e.abc_version <> 'v2' or nullif(btrim(e.abc_v2_group), '') is null then
    return jsonb_build_object('eligible', false);
  end if;
  -- Nobody answers both versions: someone who has answered (or started) V1 isn't asked V2.
  if exists (select 1 from public.abc_responses a where a.participant_id = me.id) then
    return jsonb_build_object('eligible', false);
  end if;
  select * into inv from public.invitations where id = me.invitation_id;
  v_kind := inv.kind;
  if me.parent_id is not null then
    v_type := 'inviter';
    v_pid := me.parent_id;
    -- The inviter's approved first name only (never a hidden or flagged one).
    select nullif(split_part(coalesce(s.display_name, ''), ' ', 1), '') into v_name
      from public.participants s
      where s.id = me.parent_id and s.name_status = 'ok' and s.suspended_at is null and s.deleted_at is null;
  else
    v_name := nullif(split_part(btrim(coalesce(inv.sender_name,
      (select m.sender_name from public.invitations m where m.id = inv.broadcast_parent), '')), ' ', 1), '');
    if v_kind = 'seed_direct_broadcast' then
      -- No sender to introduce anyone: the introducer is a fellow community member they know personally.
      v_type := 'community_member';
      v_name := null;
    elsif v_kind = 'seed_broadcast' then
      v_type := case when v_name is not null then 'broadcast_sender' else 'none' end;
    elsif v_name is not null then
      v_type := 'seed_sender';
    end if;
  end if;
  -- Broadcast-link joiners always qualify (that's the point of V2); everyone else from the
  -- experiment's starting generation.
  v_eligible := v_kind in ('seed_broadcast', 'seed_direct_broadcast') or me.depth >= e.abc_min_depth;
  return jsonb_build_object('eligible', v_eligible, 'link_kind', v_kind, 'type', v_type,
    'participant_id', v_pid, 'name', v_name);
end $function$;

CREATE OR REPLACE FUNCTION public.px_abc_v2_start(me participants, ctx jsonb, g jsonb)
 RETURNS abc_v2_responses
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  e public.experiments;
  r public.abc_v2_responses;
  v_type text := ctx ->> 'type';
  v_iname text := ctx ->> 'name';
  v_name text := public.px_abc_name(me.experiment_id);
  v_group text;
  v_warm boolean := v_type in ('inviter', 'seed_sender', 'broadcast_sender', 'community_member');
  v_knows boolean;
  v_source text;
  v_strength integer;
  v_order text[];
  v_text jsonb;
  v_direct text := coalesce(nullif(btrim(g ->> 'direct_contact'), ''), '{name} messages you directly.');
  v_intro text := coalesce(nullif(btrim(g ->> 'warm_contact'), ''), '{inviter} personally introduces you to {name}.');
  q text := 'How likely are you to respond?';
begin
  select * into e from public.experiments where id = me.experiment_id;
  if v_type = 'community_member' then
    -- Same hypothetical person and request as the other situations; only the introduction differs.
    -- {group} is the experiment's own phrase (e.g. "in Dunster House"), so this reads naturally for each community.
    v_intro := coalesce(nullif(btrim(g ->> 'community_contact'), ''),
                        'Someone {group} whom you personally know introduces you to {name}.');
  end if;
  v_group := e.abc_v2_group;
  if v_type in ('inviter', 'seed_sender', 'broadcast_sender') then
    -- Their own rating of the intermediary while joining (0–100), if there is one.
    select round(public.px_strength_score(c.method, c.value) * 100) into v_strength
      from public.classifications c
      where c.invitation_id = me.invitation_id and c.direction = 'inbound' limit 1;
    if v_strength is null then
      select (rr.closeness - 1) * 25 into v_strength
        from public.relationship_ratings rr
        where rr.invitation_id = me.invitation_id and rr.direction = 'inbound' and rr.closeness is not null limit 1;
    end if;
  end if;
  if v_type in ('inviter', 'seed_sender') then
    -- A personal link: this person invited them.
    v_knows := true;
    v_source := 'referral';
  end if;
  select array_agg(x order by random()) into v_order
    from unnest(case when v_warm then array['university', 'shared_group', 'warm']
                     else array['university', 'shared_group'] end) x;
  v_text := jsonb_build_object(
    'university', jsonb_build_object(
      'scenario', public.px_abc_v2_render(g ->> 'university', v_name, v_iname, v_group),
      'contact', public.px_abc_v2_render(v_direct, v_name, v_iname, v_group), 'question', q),
    'shared_group', jsonb_build_object(
      'scenario', public.px_abc_v2_render(g ->> 'group', v_name, v_iname, v_group),
      'contact', public.px_abc_v2_render(v_direct, v_name, v_iname, v_group), 'question', q));
  if v_warm then
    v_text := v_text || jsonb_build_object('warm', jsonb_build_object(
      'scenario', public.px_abc_v2_render(g ->> 'group', v_name, v_iname, v_group),
      'contact', public.px_abc_v2_render(v_intro, v_name, v_iname, v_group), 'question', q));
  end if;
  insert into public.abc_v2_responses (participant_id, experiment_id, invitation_id, link_kind, depth,
    classification, intermediary_type, intermediary_participant_id, intermediary_name,
    knows_intermediary, knows_source, connection_strength, strength_source,
    fictional_name, scenario_revision, scenario_text, question_order, warm_eligible)
  values (me.id, me.experiment_id, me.invitation_id, ctx ->> 'link_kind', me.depth,
    g ->> 'key', v_type, (ctx ->> 'participant_id')::uuid, v_iname,
    v_knows, v_source, v_strength,
    case when v_strength is null then null when v_type = 'broadcast_sender' then 'onboarding_rating' else 'referral_rating' end,
    v_name, e.abc_v2_revision, v_text, v_order, v_warm)
  on conflict (participant_id) do nothing
  returning * into r;
  if r.participant_id is null then
    select * into r from public.abc_v2_responses where participant_id = me.id;
  end if;
  return r;
end $function$;

-- ───────────── 7. Admin analytics ─────────────
-- Broadcast joiners are reported on their own. The existing sections (participation, paired comparisons,
-- strength bands, classifications) keep exactly their old meaning: they are computed without them, and
-- missing ratings are never counted as zero or as a band. `by_link` gains a third row.
CREATE OR REPLACE FUNCTION public.admin_abc_v2_stats(p_experiment_id uuid DEFAULT NULL::uuid, p_classification text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v jsonb;
begin
  perform public.px_require_admin();
  with ex as (
    select id from public.experiments
    where abc_version = 'v2' and (p_experiment_id is null and not is_test or id = p_experiment_id)
  ),
  r_all as (
    select a.*,
      case a.link_kind when 'seed_broadcast' then 'broadcast' when 'seed_direct_broadcast' then 'direct_broadcast'
                       else 'personal' end as link_group,
      case
        when not a.warm_eligible then 'no_intermediary'
        when a.connection_strength is null then 'unrated'
        when a.connection_strength < 25 then '0-24'
        when a.connection_strength < 50 then '25-49'
        when a.connection_strength < 75 then '50-74'
        else '75-100' end as strength_band
    from public.abc_v2_responses a
    join ex on ex.id = a.experiment_id
    join public.participants p on p.id = a.participant_id and p.deleted_at is null
    where p_classification is null or a.classification = p_classification
  ),
  r as (select * from r_all where link_group <> 'direct_broadcast'),
  rd as (select * from r_all where link_group = 'direct_broadcast'),
  pairs as (
    select
      count(*) filter (where university is not null and shared_group is not null) as n_group_uni,
      avg(shared_group - university) filter (where university is not null and shared_group is not null) as diff_group_uni,
      avg(university) filter (where university is not null and shared_group is not null) as uni_in_pair,
      avg(shared_group) filter (where university is not null and shared_group is not null) as group_in_pair,
      count(*) filter (where shared_group is not null and warm is not null) as n_warm_group,
      avg(warm - shared_group) filter (where shared_group is not null and warm is not null) as diff_warm_group,
      avg(shared_group) filter (where shared_group is not null and warm is not null) as group_in_warm_pair,
      avg(warm) filter (where shared_group is not null and warm is not null) as warm_in_pair,
      count(*) filter (where university is not null and warm is not null) as n_warm_uni,
      avg(warm - university) filter (where university is not null and warm is not null) as diff_warm_uni
    from r
  ),
  pairs_d as (
    select
      count(*) filter (where university is not null and shared_group is not null) as n_group_uni,
      avg(shared_group - university) filter (where university is not null and shared_group is not null) as diff_group_uni,
      avg(university) filter (where university is not null and shared_group is not null) as uni_in_pair,
      avg(shared_group) filter (where university is not null and shared_group is not null) as group_in_pair,
      count(*) filter (where shared_group is not null and warm is not null) as n_warm_group,
      avg(warm - shared_group) filter (where shared_group is not null and warm is not null) as diff_warm_group,
      avg(shared_group) filter (where shared_group is not null and warm is not null) as group_in_warm_pair,
      avg(warm) filter (where shared_group is not null and warm is not null) as warm_in_pair,
      count(*) filter (where university is not null and warm is not null) as n_warm_uni,
      avg(warm - university) filter (where university is not null and warm is not null) as diff_warm_uni
    from rd
  )
  select jsonb_build_object(
    'participation', jsonb_build_object(
      'started', (select count(*) from r),
      'completed', (select count(*) from r where completed_at is not null),
      'warm_eligible', (select count(*) from r where warm_eligible),
      'named_broadcast', (select count(*) from r where intermediary_type = 'broadcast_sender'),
      'unnamed_broadcast', (select count(*) from r where intermediary_type = 'none')),
    'paired', (select jsonb_build_object(
      'group_vs_university', jsonb_build_object('n', n_group_uni, 'a', round(uni_in_pair, 2), 'b', round(group_in_pair, 2), 'diff', round(diff_group_uni, 2)),
      'warm_vs_group', jsonb_build_object('n', n_warm_group, 'a', round(group_in_warm_pair, 2), 'b', round(warm_in_pair, 2), 'diff', round(diff_warm_group, 2)),
      'warm_vs_university', jsonb_build_object('n', n_warm_uni, 'diff', round(diff_warm_uni, 2))) from pairs),
    'by_strength', coalesce((select jsonb_agg(jsonb_build_object('band', band, 'n', n, 'completed', c,
        'avg_university', au, 'avg_group', ag, 'avg_warm', aw, 'group_minus_university', d1, 'warm_minus_group', d2)
        order by case band when 'no_intermediary' then 0 when '0-24' then 1 when '25-49' then 2 when '50-74' then 3 when '75-100' then 4 else 5 end)
      from (select strength_band as band, count(*) as n, count(*) filter (where completed_at is not null) as c,
              round(avg(university), 2) au, round(avg(shared_group), 2) ag, round(avg(warm), 2) aw,
              round(avg(shared_group - university), 2) d1, round(avg(warm - shared_group), 2) d2
            from r group by strength_band) b), '[]'::jsonb),
    'by_link', coalesce((select jsonb_agg(jsonb_build_object('link', l, 'n', n, 'completed', c,
        'avg_university', au, 'avg_group', ag, 'avg_warm', aw, 'group_minus_university', d1, 'warm_minus_group', d2) order by l)
      from (select link_group as l, count(*) n, count(*) filter (where completed_at is not null) c,
              round(avg(university), 2) au, round(avg(shared_group), 2) ag, round(avg(warm), 2) aw,
              round(avg(shared_group - university), 2) d1, round(avg(warm - shared_group), 2) d2
            from r_all group by link_group) x), '[]'::jsonb),
    'by_classification', coalesce((select jsonb_agg(jsonb_build_object('classification', k, 'n', n, 'completed', c,
        'avg_university', au, 'avg_group', ag, 'avg_warm', aw, 'group_minus_university', d1, 'warm_minus_group', d2) order by k)
      from (select classification as k, count(*) n, count(*) filter (where completed_at is not null) c,
              round(avg(university), 2) au, round(avg(shared_group), 2) ag, round(avg(warm), 2) aw,
              round(avg(shared_group - university), 2) d1, round(avg(warm - shared_group), 2) d2
            from r group by classification) x), '[]'::jsonb),
    'by_first_question', coalesce((select jsonb_agg(jsonb_build_object('first', f, 'n', n,
        'avg_university', au, 'avg_group', ag, 'avg_warm', aw) order by f)
      from (select question_order[1] as f, count(*) n,
              round(avg(university), 2) au, round(avg(shared_group), 2) ag, round(avg(warm), 2) aw
            from r group by question_order[1]) x), '[]'::jsonb),
    'by_revision', coalesce((select jsonb_agg(jsonb_build_object('revision', rv, 'n', n) order by rv)
      from (select scenario_revision rv, count(*) n from r group by scenario_revision) x), '[]'::jsonb),
    'direct_broadcast', jsonb_build_object(
      'started', (select count(*) from rd),
      'completed', (select count(*) from rd where completed_at is not null),
      'paired', (select jsonb_build_object(
        'group_vs_university', jsonb_build_object('n', n_group_uni, 'a', round(uni_in_pair, 2), 'b', round(group_in_pair, 2), 'diff', round(diff_group_uni, 2)),
        'warm_vs_group', jsonb_build_object('n', n_warm_group, 'a', round(group_in_warm_pair, 2), 'b', round(warm_in_pair, 2), 'diff', round(diff_warm_group, 2)),
        'warm_vs_university', jsonb_build_object('n', n_warm_uni, 'diff', round(diff_warm_uni, 2))) from pairs_d),
      'by_classification', coalesce((select jsonb_agg(jsonb_build_object('classification', k, 'n', n, 'completed', c,
          'avg_university', au, 'avg_group', ag, 'avg_warm', aw, 'group_minus_university', d1, 'warm_minus_group', d2) order by k)
        from (select classification as k, count(*) n, count(*) filter (where completed_at is not null) c,
                round(avg(university), 2) au, round(avg(shared_group), 2) ag, round(avg(warm), 2) aw,
                round(avg(shared_group - university), 2) d1, round(avg(warm - shared_group), 2) d2
              from rd group by classification) x), '[]'::jsonb))
  ) into v;
  return v;
end $function$;

CREATE OR REPLACE FUNCTION public.admin_experiment_detail(p_experiment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform public.px_require_admin();
  return jsonb_build_object(
    'seeds', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'token', s.token, 'sender_name', s.sender_name, 'note', s.admin_note,
        'kind', s.kind,
        'status', case when s.kind in ('seed_broadcast', 'seed_direct_broadcast') then 'created' else s.status end,
        'opened_at', s.opened_at, 'accepted_at', s.accepted_at,
        'reusable', s.kind in ('seed_broadcast', 'seed_direct_broadcast'),
        'uses', (select count(*) from public.invitations ch where ch.broadcast_parent = s.id),
        'joined', (select count(*) from public.invitations ch where ch.broadcast_parent = s.id and ch.status = 'accepted'),
        'created_at', s.created_at,
        'branch_size', (with recursive t as (
            select id from public.participants where invitation_id = s.id
            or invitation_id in (select ch.id from public.invitations ch where ch.broadcast_parent = s.id)
            union all select c2.id from public.participants c2 join t on c2.parent_id = t.id)
          select count(*) from t)
      ) order by s.created_at desc)
      from public.invitations s where s.sender_id is null and s.broadcast_parent is null and s.experiment_id = p_experiment_id), '[]'::jsonb),
    'tree', coalesce((
      with recursive roots as (
        select p.id, p.id as root_id, coalesce(i.broadcast_parent, i.id) as seed_id
        from public.participants p join public.invitations i on i.id = p.invitation_id
        where p.experiment_id = p_experiment_id and p.parent_id is null
        union all
        select c.id, r.root_id, r.seed_id
        from public.participants c join roots r on c.parent_id = r.id
      )
      select jsonb_agg(jsonb_build_object(
        'id', x.id, 'parent', x.parent_id, 'depth', x.depth, 'method', x.method,
        'category', x.category, 'deleted', x.deleted_at is not null,
        'kind', inv.kind, 'seed', rt.seed_id, 'group', x.classification,
        'completed', x.reveal_level >= 2,
        'strength', (select round(public.px_strength_score(c.method, c.value) * 100)
                     from public.classifications c
                     where c.invitation_id = x.invitation_id and c.direction = 'inbound' limit 1))
        order by x.depth, x.created_at)
      from public.participants x
      left join public.invitations inv on inv.id = x.invitation_id
      left join roots rt on rt.id = x.id
      where x.experiment_id = p_experiment_id), '[]'::jsonb),
    'secondary', coalesce((
      select jsonb_agg(jsonb_build_object('from', c.inviter_id, 'to', c.invitee_id))
      from public.connections c where c.experiment_id = p_experiment_id and not c.is_primary), '[]'::jsonb)
  );
end $function$;

CREATE OR REPLACE FUNCTION public.admin_launch_analytics(p_experiment_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v jsonb;
begin
  perform public.px_require_admin();
  with ex as (
    select id from public.experiments
    where not is_test and (p_experiment_id is null or id = p_experiment_id)
  ),
  inv as (
    select i.*, p.id as joined_id, p.reveal_level as joined_level, p.completed_at as joined_completed_at,
           p.deleted_at as joined_deleted
    from public.invitations i
    join ex on ex.id = i.experiment_id
    left join public.participants p on p.invitation_id = i.id
    where i.status <> 'revoked'
      and not (i.kind in ('seed_broadcast', 'seed_direct_broadcast') and i.broadcast_parent is null)   -- a reusable link is a template; each person who opens it counts
  ),
  by_kind as (
    select kind,
      count(*) as generated,
      count(*) filter (where shared_at is not null) as shared,
      count(*) filter (where opened_at is not null) as opened,
      count(*) filter (where joined_id is not null and joined_deleted is null) as started,
      count(*) filter (where joined_id is not null and joined_deleted is null and joined_level >= 2) as completed,
      count(*) filter (where status = 'duplicate') as duplicates
    from inv group by kind
  ),
  people as (
    select p.* from public.participants p join ex on ex.id = p.experiment_id where p.deleted_at is null
  ),
  done as (select * from people where reveal_level >= 2),
  extra as (
    select sender_id, count(*) as n from public.invitations i join ex on ex.id = i.experiment_id
    where i.kind = 'additional' and i.status <> 'revoked' group by sender_id
  ),
  waitlist as (
    select count(distinct c.email) as n
    from public.community_signups c join ex on ex.id = c.experiment_id
    join public.participants p on p.id = c.participant_id and p.deleted_at is null
    where c.updates and c.unsubscribed_at is null
  )
  select jsonb_build_object(
    'overview', jsonb_build_object(
      'seed_links', (select count(*) from public.invitations i join ex on ex.id = i.experiment_id
                     where i.sender_id is null and i.broadcast_parent is null and i.status <> 'revoked'),
      'participants', (select count(*) from people),
      'started', (select count(*) from people),
      'completed', (select count(*) from done),
      'completion_rate', jsonb_build_object('num', (select count(*) from done), 'den', (select count(*) from people)),
      'by_group', coalesce((select jsonb_agg(jsonb_build_object('group', g.grp, 'participants', g.n, 'completed', g.c) order by g.n desc)
                            from (select coalesce(classification, 'Not asked') as grp, count(*) as n,
                                         count(*) filter (where reveal_level >= 2) as c
                                  from people group by 1) g), '[]'::jsonb),
      'waitlist_from_experiment', (select n from waitlist),
      'waitlist_conversion', jsonb_build_object('num', (select n from waitlist), 'den', (select count(*) from done))
    ),
    'by_kind', coalesce((select jsonb_agg(jsonb_build_object(
        'kind', k.kind, 'generated', k.generated, 'shared', k.shared, 'opened', k.opened,
        'started', k.started, 'completed', k.completed, 'duplicates', k.duplicates,
        'opened_rate', jsonb_build_object('num', k.opened, 'den', k.generated),
        'started_rate', jsonb_build_object('num', k.started, 'den', k.opened),
        'completed_rate', jsonb_build_object('num', k.completed, 'den', k.started),
        'conversion', jsonb_build_object('num', k.completed, 'den', k.generated))
        order by case k.kind when 'seed_personal' then 1 when 'seed_broadcast' then 2 when 'seed_direct_broadcast' then 3 when 'standard' then 4 else 5 end)
      from by_kind k), '[]'::jsonb),
    'additional', jsonb_build_object(
      'generated', (select coalesce(sum(n), 0) from extra),
      'completed_with_any', jsonb_build_object('num', (select count(*) from done where id in (select sender_id from extra)),
                                               'den', (select count(*) from done)),
      'per_completed', jsonb_build_object('num', (select coalesce(sum(n), 0) from extra), 'den', (select count(*) from done))),
    'depth', jsonb_build_object(
      'max', (select coalesce(max(depth), 0) from people),
      'avg', (select round(avg(depth)::numeric, 2) from people)),
    'timing', jsonb_build_object(
      -- invitation created > the recipient completed. Only people who completed after this
      -- update have a completion time, so this fills in over time.
      'median_created_to_completed_s', (
        select round(percentile_cont(0.5) within group (order by extract(epoch from (joined_completed_at - created_at)))::numeric)
        from inv where joined_completed_at is not null and joined_deleted is null),
      'measured', (select count(*) from inv where joined_completed_at is not null and joined_deleted is null)),
    'overlap', jsonb_build_object(
      'people_invited_more_than_once', (select count(distinct accepted_by) from public.invitations i join ex on ex.id = i.experiment_id
                                        where i.status = 'duplicate'),
      'extra_invitations_received', (select count(*) from public.invitations i join ex on ex.id = i.experiment_id
                                     where i.status = 'duplicate'))
  ) into v;
  return v;
end $function$;

commit;
