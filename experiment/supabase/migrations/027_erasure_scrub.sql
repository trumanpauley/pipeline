-- The Pipeline Experiment: erasure scrub of a deleted inviter's name (migration 027, OPTIONAL).
--
-- OWNER APPROVAL NEEDED. This is separate from 026 on purpose: it rewrites stored research records.
-- abc_v2_responses.scenario_text is documented (021) as "the exact wording shown", and this replaces
-- part of that wording in OTHER participants' rows. Apply it only once the owner (and, if relevant,
-- the research ethics owner) agrees that erasure of the inviter's name outweighs keeping a verbatim
-- copy of the stimulus. It has NOT been applied to production. See supabase/MIGRATION_026_RUNBOOK.md.
--
-- THE GAP: "Delete my data" erases a participant's own name, answers and account, but their first name
-- survives in the ABC V2 rows of the people THEY invited:
--   abc_v2_responses.intermediary_name   e.g. 'Dan'
--   abc_v2_responses.scenario_text       e.g. {"warm": {"contact": "Dan personally introduces you to Jane.", ...}}
-- (021 copies the inviter's approved first name into the invitee's row when the invitee starts V2.)
--
-- WHAT THIS DOES
--   * delete_my_data() is wrapped: before the existing erasure runs, every abc_v2_responses row whose
--     intermediary is the person being deleted (intermediary_type 'inviter') is scrubbed:
--       intermediary_name -> NULL
--       the name, as a whole word, in every text of scenario_text -> 'someone you know'
--       ('Someone you know' at the start of a text).
--     That is exactly what 021 itself stores when the inviter's name is hidden or flagged (its renderer
--     falls back to 'someone you know' and the name is NULL), so a scrubbed row has a shape the app,
--     the admin views and the CSV export already handle.
--   * One-time backfill: rows whose inviter was ALREADY deleted before 027 get the same scrub.
--
-- WHAT IT KEEPS (the invitee's own research data): the row itself, every answer (university,
--   shared_group, warm) and its timestamp, question_order, fictional_name (Jane/John), intermediary_type,
--   intermediary_participant_id (points at the erased, anonymous node, which is how an analyst can tell
--   a scrubbed row: join participants and check deleted_at), knows_*, connection_strength,
--   scenario_revision. Nothing is deleted. No V1 row stores the inviter's name (abc_responses.scenario
--   only fills {name}), so V1 needs nothing.
--
-- KNOWN LIMITATION: if the inviter's first name equals the hypothetical person's name (an inviter
--   called Jane or John), the scrub can't tell the two apart in the text and replaces both. The
--   fictional name is still stored in fictional_name, so no measurement is lost.
--
-- ADDITIVE, IDEMPOTENT, SAFE TO RE-RUN (the backfill finds nothing left the second time). Run after 026.
-- Roll back with supabase/rollback/027_erasure_scrub_rollback.sql (restores the wrapper only; scrubbed
-- names cannot be restored except from a backup taken before applying).
--
-- NOTE: re-running 021 after this would replace delete_my_data() with 021's version and drop the scrub.
-- Re-run 027 afterwards if that ever happens.

begin;

-- Scrubs the given (former) participants' first names from the ABC V2 rows that name them as the
-- inviter. Returns the number of rows changed.
create or replace function public.px_scrub_intermediary_names(p_ids uuid[])
returns integer language plpgsql volatile security definer set search_path = '' as $$
declare
  r record;
  v_pat text;
  v_text jsonb;
  n integer := 0;
begin
  if p_ids is null or cardinality(p_ids) = 0 then
    return 0;
  end if;
  for r in
    select a.participant_id, a.intermediary_name, a.scenario_text
    from public.abc_v2_responses a
    where a.intermediary_type = 'inviter'
      and a.intermediary_participant_id = any (p_ids)
      and a.intermediary_name is not null
    for update
  loop
    v_text := r.scenario_text;
    if nullif(btrim(r.intermediary_name), '') is not null then
      -- The name as a whole word, with regex metacharacters escaped.
      v_pat := regexp_replace(btrim(r.intermediary_name), '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g');
      select coalesce(jsonb_object_agg(q.key,
               case when jsonb_typeof(q.value) = 'object' then (
                 select coalesce(jsonb_object_agg(f.key,
                          case when jsonb_typeof(f.value) = 'string' then to_jsonb(
                            regexp_replace(regexp_replace(f.value #>> '{}',
                              '^' || v_pat || '\M', 'Someone you know'),
                              '\m' || v_pat || '\M', 'someone you know', 'g'))
                          else f.value end), '{}'::jsonb)
                 from jsonb_each(q.value) f)
               when jsonb_typeof(q.value) = 'string' then to_jsonb(
                 regexp_replace(regexp_replace(q.value #>> '{}',
                   '^' || v_pat || '\M', 'Someone you know'),
                   '\m' || v_pat || '\M', 'someone you know', 'g'))
               else q.value end), '{}'::jsonb)
        into v_text
        from jsonb_each(r.scenario_text) q;
    end if;
    update public.abc_v2_responses
       set intermediary_name = null,
           scenario_text = v_text
     where participant_id = r.participant_id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.px_scrub_intermediary_names(uuid[]) from public, anon, authenticated;

-- Wrap delete_my_data(): scrub first, then the existing erasure (021's chain), unchanged.
do $$ begin
  if to_regprocedure('public.px_delete_my_data_v27()') is null then
    alter function public.delete_my_data() rename to px_delete_my_data_v27;
  end if;
end $$;

create or replace function public.delete_my_data()
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  perform public.px_scrub_intermediary_names(
    array(select p.id from public.participants p where p.user_id = auth.uid() and p.deleted_at is null));
  return public.px_delete_my_data_v27();
end $$;

revoke execute on function public.px_delete_my_data_v27() from public, anon, authenticated;
revoke execute on function public.delete_my_data() from public, anon;
grant execute on function public.delete_my_data() to authenticated;

-- One-time backfill: inviters who were deleted before 027 existed.
select public.px_scrub_intermediary_names(
  array(select p.id from public.participants p where p.deleted_at is not null));

commit;
