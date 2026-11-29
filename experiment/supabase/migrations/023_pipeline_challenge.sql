-- The Pipeline Challenge: a public, read-only leaderboard feed for the main website.
--
-- ADDS ONE FUNCTION and nothing else: public.pipeline_challenge_leaderboard().
-- It creates no table, changes no column, policy, grant on an existing object, or existing function,
-- and it writes nothing. Safe to run more than once (create or replace). Run after 021.
-- Roll back with:  drop function if exists public.pipeline_challenge_leaderboard();
--
-- WHAT IT RETURNS
--   Per approved community: its public name and a handful of whole-community counts. No participant
--   names, emails, ids, links, tokens, timestamps, relationship-strength answers or ABC answers.
--   Karma itself is NOT computed here. The database reports verifiable counts and the website applies
--   the weights from its own config file (landing/challenge-config.js), so the weights can change
--   without touching the database.
--
-- WHAT IS COUNTED (each person or invitation at most once)
--   completed_responses   active participants whose participants.completed_at is set.
--   abc_completed         active participants with a finished ABC response (V1 or V2, counted once).
--                         Only "is it finished" is read, never what was answered.
--   invitations_opened    invitations a member sent that someone actually opened (opened_at is set;
--                         link previews and the sender's own device don't set it). Each invitation
--                         counts once however many times it is opened, and a member is capped at
--                         10 (v_max_opens_each). Seed and broadcast links (admin-created) don't count.
--   referrals_completed   participants who joined through a member's invitation AND finished the
--                         experiment. Verified from the joiner's own row (parent, invitation and
--                         invitation.accepted_by must all agree), not from accepted_at alone.
--                         Same-network joins the experiment already flags are not counted.
--   contributors          distinct active members with at least one of the above (a referral is
--                         credited to the member who invited).
--   waitlist_signups      always 0 for now: waitlist signups aren't tied to a community yet. The
--                         field exists so they can be added later without changing the response shape.
--   Deleted and suspended participants never count. Test experiments never appear.
--
-- WHO IS ALLOWED TO APPEAR
--   Only communities listed in v_allowed below, matched by experiment id and enforced here on the
--   server. The list is EMPTY until you add ids: an empty list publishes nothing. To change it,
--   edit the array and run this file again.
--
-- SMALL GROUPS
--   A community with fewer than 3 contributors (v_min_contributors) is returned by name only, with
--   no counts ("hidden": true), so a very small group can't expose what one person did.

create or replace function public.pipeline_challenge_leaderboard()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  -- ► APPROVED COMMUNITIES (experiment ids). Example:
  --   v_allowed uuid[] := array['00000000-0000-0000-0000-000000000000']::uuid[];
  v_allowed uuid[] := array[]::uuid[];
  v_min_contributors constant integer := 3;
  v_max_opens_each constant integer := 10;
  v_out jsonb;
begin
  with ex as (
    select e.id,
           coalesce(nullif(btrim(e.community_name), ''), e.name) as label
    from public.experiments e
    where e.id = any (v_allowed) and not e.is_test
  ),
  active as (
    select p.id, p.experiment_id, p.completed_at, p.parent_id, p.invitation_id, p.flagged_same_network
    from public.participants p
    join ex on ex.id = p.experiment_id
    where p.deleted_at is null and p.suspended_at is null
  ),
  abc as (
    select a.participant_id from public.abc_responses a where a.completed_at is not null
    union
    select b.participant_id from public.abc_v2_responses b where b.completed_at is not null
  ),
  -- One row per (member, action type); the credited member is who the points would go to.
  completed as (
    select a.experiment_id, a.id as member, 1 as n from active a where a.completed_at is not null
  ),
  abc_done as (
    select a.experiment_id, a.id as member, 1 as n from active a where a.id in (select participant_id from abc)
  ),
  opens as (
    select i.experiment_id, i.sender_id as member, least(count(*), v_max_opens_each)::integer as n
    from public.invitations i
    join active s on s.id = i.sender_id and s.experiment_id = i.experiment_id
    where i.opened_at is not null
      and coalesce(i.kind, 'standard') in ('standard', 'additional')
    group by i.experiment_id, i.sender_id
  ),
  referrals as (
    select r.experiment_id, r.parent_id as member, count(*)::integer as n
    from active r
    join public.invitations i
      on i.id = r.invitation_id and i.sender_id = r.parent_id and i.accepted_by = r.id
    join active s on s.id = r.parent_id and s.experiment_id = r.experiment_id
    where r.completed_at is not null
      and not r.flagged_same_network
      and r.id <> r.parent_id
    group by r.experiment_id, r.parent_id
  ),
  people as (
    select experiment_id, member from completed
    union select experiment_id, member from abc_done
    union select experiment_id, member from opens
    union select experiment_id, member from referrals
  ),
  tot as (
    select ex.id, ex.label,
      coalesce((select sum(n) from completed c where c.experiment_id = ex.id), 0)::integer as completed_responses,
      coalesce((select sum(n) from abc_done c where c.experiment_id = ex.id), 0)::integer as abc_completed,
      coalesce((select sum(n) from opens c where c.experiment_id = ex.id), 0)::integer as invitations_opened,
      coalesce((select sum(n) from referrals c where c.experiment_id = ex.id), 0)::integer as referrals_completed,
      (select count(*) from people c where c.experiment_id = ex.id)::integer as contributors
    from ex
  )
  select jsonb_build_object(
    'communities', coalesce(jsonb_agg(
      case when t.contributors < v_min_contributors
        then jsonb_build_object('name', t.label, 'hidden', true)
        else jsonb_build_object(
          'name', t.label,
          'hidden', false,
          'contributors', t.contributors,
          'completed_responses', t.completed_responses,
          'abc_completed', t.abc_completed,
          'invitations_opened', t.invitations_opened,
          'referrals_completed', t.referrals_completed,
          'waitlist_signups', 0)
      end
      order by t.label), '[]'::jsonb),
    'as_of', now())
  into v_out
  from tot t;
  return v_out;
end $$;

-- Callable by the website's public key and by signed-in users; nobody else. No arguments, so a caller
-- cannot ask for a different community or table.
revoke all on function public.pipeline_challenge_leaderboard() from public;
grant execute on function public.pipeline_challenge_leaderboard() to anon, authenticated;
