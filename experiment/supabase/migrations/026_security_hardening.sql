-- The Pipeline Experiment: security hardening (migration 026).
--
-- NUMBERING: this is 026, not 022. 022 is reserved by the unmerged `feature/group-competition`
-- branch; using it here would collide when that branch lands. There is still no 022 on this branch.
--
-- STATUS: drafted and tested locally only (PGlite + a throwaway local Postgres 16). It has NOT been
-- applied to production. To apply it later, follow supabase/MIGRATION_026_RUNBOOK.md (backup first).
--
-- ADDITIVE, IDEMPOTENT, SAFE TO RE-RUN. Run after 025 (and after the root landing migration 003 if
-- that table should get its rate limit; see section 3b). Roll back with
-- supabase/rollback/026_security_hardening_rollback.sql.
--
-- WHAT IT DOES NOT CHANGE: the research instrument (questions, wording, scales, method assignment,
-- measurements), the participant experience, leaderboard results, or any existing row of research
-- data. No table or column is added, dropped or altered. Every replaced function keeps its name,
-- arguments, return type and grants. The only data written is two new keys merged into the
-- experiment_settings.rate_limits row (existing keys and owner overrides win).
--
-- ─────────────────────────────────────────────────────────────────────────────────────────────────
-- 1. is_admin() requires a CONFIRMED email.
--    Before: any auth user whose email matched an admins row passed, confirmed or not. With email
--    signups open and "Confirm email" off (or an admin email never claimed), a stranger could register
--    an admin's address and read every participant's data through the admin_* RPCs. Now the matching
--    auth.users row must have email_confirmed_at set. Both sides are compared lowercase (admins.email
--    already has a lowercase CHECK; lower() on both sides is belt and braces). px_require_admin() and
--    every admin_* RPC call is_admin(), so they all inherit the fix.
--
-- 2. Rate limits trust only platform-set headers and FAIL CLOSED.
--    px_client_ip() picks the caller IP from the request headers PostgREST exposes in the
--    `request.headers` GUC (a JSON object with lowercase header names; the existing code already reads
--    it). Order of trust:
--      a. cf-connecting-ip        Supabase's API sits behind Cloudflare, which overwrites this header
--                                 with the address that connected to it. A client cannot spoof it.
--      b. x-real-ip               set by the gateway in front of PostgREST.
--      c. x-vercel-forwarded-for  set (overwritten) by Vercel when a request passes through a Vercel
--                                 function. The experiment's browser code calls Supabase directly, so
--                                 in practice this only matters for server-side calls.
--      d. x-forwarded-for, LAST hop only. The first entry is whatever the client wrote; the last one
--                                 was appended by the nearest proxy. Never the first.
--    ASSUMPTIONS (marked [A]; Supabase docs could not be fetched from the drafting session):
--      [A] Supabase always forwards cf-connecting-ip to PostgREST, so b–d are fallbacks that should
--          never be reached in production. b–d are only as trustworthy as the hop that set them: if a
--          request ever reached PostgREST without Cloudflare in front, a client could choose them.
--          That is no worse than before (002 trusted the FIRST x-forwarded-for hop).
--      [A] Header names arrive lowercase (PostgREST lowercases them).
--    Anything that does not look like an IPv4/IPv6 address is ignored.
--    The runbook has a read-only pre-check (recent participants.ip_hash is not null) that shows
--    whether production really receives an IP today. Apply 026 only if it does.
--
--    px_rate_limit():
--      * Unknown IP (no usable header) no longer skips the limit. All such callers share ONE bucket
--        with the same limit a single IP gets, so it fails closed without lowering anyone's limit.
--        Escape hatch, configurable and off by default: set rate_limits.unknown_ip_bucket to "off"
--        to restore 002's fail-open behaviour without a rollback.
--      * Count-then-insert is serialised per (kind, bucket) with pg_advisory_xact_lock, so parallel
--        requests from one IP can no longer all pass the count before any of them inserts.
--      * A limit key missing from rate_limits still means "no limit" (unchanged; that is a config
--        choice, not an unknown caller).
--    px_name_gate() (counts rejected names per IP) uses the same unknown-IP bucket.
--    Limits for normal users are unchanged.
--
-- 3. Per-IP limits on the anonymous write paths that had only a global cap (or none).
--    a. submit_group_request (025): adds 3 requests per hour per IP (rate_limits.group_requests_per_ip_hour),
--       on top of the existing 3 per email per 24h and 60 per hour globally, so one person can no longer
--       exhaust the global cap for everyone. Same error ('rate_limited'), which the website already shows
--       as "We've received a lot of requests from this address. Please try again tomorrow."
--    b. landing_waitlist (root migration 003): anon inserts directly into the table with NO limit at
--       all. A BEFORE INSERT trigger now applies 10 per hour per IP (rate_limits.landing_waitlist_per_ip_hour).
--       It raises 'rate_limited' with SQLSTATE 54000 (HTTP 500 from PostgREST), which the landing page
--       shows as its generic "Something went wrong. Please try again." (a 400 would wrongly say
--       "Please enter a valid email address."). Duplicate emails still return 409 and are not counted.
--       Skipped if the table doesn't exist; re-run 026 after creating it.
--    The experiment's own waitlist/community RPCs (join_waitlist, join_community) already had per-IP
--    limits and are unchanged.
--
-- 4. Indexes on unindexed foreign keys / hot join columns (classifications.rater_id,
--    invitations.accepted_by, classification_events.participant_id + invitation_id,
--    feedback.participant_id, abc_responses.invitation_id + inviter_id,
--    abc_v2_responses.invitation_id + intermediary_participant_id, relationship_ratings.ratee_id).
--    Plain CREATE INDEX IF NOT EXISTS, deliberately NOT `concurrently`: CONCURRENTLY cannot run inside a
--    transaction (this file is one) and the tables are tiny (~160 participants), so each build takes
--    milliseconds under a brief SHARE lock that only blocks writes to that table.
--
-- 5. REVOKE CREATE ON SCHEMA public FROM PUBLIC, anon, authenticated (no-op where already revoked).
--    155 of the SECURITY DEFINER functions pin `search_path = public` rather than ''. That is safe only
--    while untrusted roles cannot create objects in public: otherwise a caller could create, say, a
--    function or operator that shadows one the definer code resolves through search_path, and have it
--    run with the definer's (owner's) privileges. Postgres 15+ and current Supabase already revoke this
--    by default; older projects may not. The table owner (postgres) and service_role are untouched.
--
-- 6. NOT here: the erasure scrub of the deleted inviter's first name in other participants'
--    abc_v2_responses. It rewrites stored research records (the exact wording shown), so it is in the
--    SEPARATE, OPTIONAL migration 027_erasure_scrub.sql for the owner to approve.
--
-- 7. NOT FIXED (documented only): "invitation opened" karma can be farmed. A participant can open their
--    own links from another browser or device (incognito, a second phone): opened_at is set and the
--    leaderboard counts +2 per link, capped at 10 per member (023's v_max_opens_each). Any SQL fix would
--    change existing leaderboard numbers, so none is made here. Options for the owner:
--      a. count an open only when the opener's device_hash AND ip_hash differ from the sender's
--         (changes counts for genuine opens on shared Wi-Fi);
--      b. count only opens that led to an inbound classification answer (a real person engaged);
--      c. count only accepted invitations (merges "opened" into "referral");
--      d. lower the per-member cap (e.g. 10 -> 4, the number of links most people have);
--      e. keep the rule and review outliers in the admin dashboard (no number changes).
--    Whichever is chosen should apply from a cut-off date so past standings don't move silently.

begin;

-- ───────────── 1. is_admin(): confirmed email only ─────────────
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.admins a
    join auth.users u on lower(u.email) = lower(a.email)
    where u.id = auth.uid()
      and u.email_confirmed_at is not null
  )
$$;
-- Grants are kept by CREATE OR REPLACE; restated so a re-run converges on the same state.
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- ───────────── 2. Caller IP and rate limits ─────────────
-- Caller IP from platform-set headers only (see the header comment for the order and assumptions).
-- Returns NULL when no usable address is present. Not SECURITY DEFINER; reads only the GUC.
create or replace function public.px_client_ip()
returns text language plpgsql stable set search_path = '' as $$
declare
  h jsonb;
  v text;
  parts text[];
begin
  begin
    h := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    return null; -- malformed header JSON: treat as unknown (the caller then gets the shared bucket)
  end;
  if h is null or jsonb_typeof(h) <> 'object' then
    return null;
  end if;
  v := nullif(btrim(h ->> 'cf-connecting-ip'), '');
  if v is null then v := nullif(btrim(h ->> 'x-real-ip'), ''); end if;
  if v is null and nullif(btrim(h ->> 'x-vercel-forwarded-for'), '') is not null then
    parts := string_to_array(h ->> 'x-vercel-forwarded-for', ',');
    v := nullif(btrim(parts[array_upper(parts, 1)]), '');
  end if;
  if v is null and nullif(btrim(h ->> 'x-forwarded-for'), '') is not null then
    -- LAST hop only: the first is client-supplied.
    parts := string_to_array(h ->> 'x-forwarded-for', ',');
    v := nullif(btrim(parts[array_upper(parts, 1)]), '');
  end if;
  -- Only something shaped like an IPv4 or IPv6 address (hex digits, dots, colons; max 45 chars).
  if v is null or char_length(v) > 45 or v !~ '^[0-9A-Fa-f:.]+$' or v !~ '[0-9]' then
    return null;
  end if;
  return lower(v);
end $$;

-- The salted hash a rate limit counts under. An unknown caller (NULL/empty key) gets one shared
-- bucket instead of no limit. Never NULL.
create or replace function public.px_rate_key(p_key text)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(
    public.px_hash(coalesce(nullif(btrim(p_key), ''), 'px:unknown-client')),
    -- hash_salt missing (should never happen): one shared bucket rather than storing raw keys.
    'px:unsalted-shared-bucket')
$$;

create or replace function public.px_rate_limit(p_kind text, p_key text, p_limit_key text, p_window interval)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare
  v_limits jsonb := public.px_setting('rate_limits');
  v_limit integer := (v_limits ->> p_limit_key)::int;
  v_hash text;
begin
  if v_limit is null then
    return; -- no limit configured for this kind (unchanged from 002)
  end if;
  if nullif(btrim(p_key), '') is null and coalesce(v_limits ->> 'unknown_ip_bucket', 'on') = 'off' then
    return; -- owner switched the unknown-caller bucket off: 002's fail-open behaviour
  end if;
  v_hash := public.px_rate_key(p_key);
  -- Serialise count-then-insert for this bucket until the transaction ends.
  perform pg_advisory_xact_lock(hashtext('px_rate_limit'), hashtext(p_kind || ':' || v_hash));
  if (select count(*) from public.rate_events
      where kind = p_kind and key_hash = v_hash and created_at > now() - p_window) >= v_limit then
    raise exception 'rate_limited' using errcode = '22023';
  end if;
  insert into public.rate_events (kind, key_hash) values (p_kind, v_hash);
  if random() < 0.02 then
    delete from public.rate_events where created_at < now() - interval '2 days';
  end if;
end $$;

-- Rejected names are counted per IP (005); an unknown IP now counts in the shared bucket too.
create or replace function public.px_name_gate(p text, p_key text default null)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare
  v_limits jsonb := public.px_setting('rate_limits');
  v_limit integer := (v_limits ->> 'name_rejects_per_ip_hour')::int;
  v_raw text := coalesce(p_key, public.px_client_ip());
  v_key text;
begin
  if nullif(btrim(v_raw), '') is not null or coalesce(v_limits ->> 'unknown_ip_bucket', 'on') <> 'off' then
    v_key := public.px_rate_key(v_raw);
  end if;
  if v_key is not null and v_limit is not null and (
      select count(*) from public.rate_events
      where kind = 'name_reject' and key_hash = v_key and created_at > now() - interval '1 hour') >= v_limit then
    raise exception 'rate_limited' using errcode = '22023';
  end if;
  if public.px_name_problem(p) is not null then
    if v_key is not null then insert into public.rate_events (kind, key_hash) values ('name_reject', v_key); end if;
    return null;
  end if;
  return public.px_tidy_name(p);
end $$;

-- Grants: these helpers stay internal (same as before: no anon/authenticated execute).
revoke execute on function public.px_client_ip() from public, anon, authenticated;
revoke execute on function public.px_rate_key(text) from public, anon, authenticated;
revoke execute on function public.px_rate_limit(text, text, text, interval) from public, anon, authenticated;
revoke execute on function public.px_name_gate(text, text) from public, anon, authenticated;

-- ───────────── 3. Per-IP limits on anonymous writes ─────────────
-- New limit keys. Existing keys (and any owner override) win, so a re-run changes nothing.
update public.experiment_settings
   set value = jsonb_build_object('group_requests_per_ip_hour', 3, 'landing_waitlist_per_ip_hour', 10) || value
 where key = 'rate_limits'
   and not (value ? 'group_requests_per_ip_hour' and value ? 'landing_waitlist_per_ip_hour');

-- 3a. submit_group_request: 025's body, unchanged, plus the per-IP limit before anything else.
create or replace function public.submit_group_request(p_group_name text, p_description text, p_email text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_name  text := btrim(coalesce(p_group_name, ''));
  v_desc  text := btrim(coalesce(p_description, ''));
  v_email text := btrim(coalesce(p_email, ''));
begin
  if char_length(v_name) < 2 or char_length(v_name) > 120
     or char_length(v_desc) < 10 or char_length(v_desc) > 1500
     or char_length(v_email) > 254 or v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' then
    raise exception 'invalid_request' using errcode = '22023';
  end if;

  -- New in 026: at most group_requests_per_ip_hour per IP (unknown IPs share one bucket). If anything
  -- below fails, the transaction rolls back and this attempt isn't counted.
  perform public.px_rate_limit('group_request', public.px_client_ip(), 'group_requests_per_ip_hour', interval '1 hour');

  -- Same request again: succeed quietly, store nothing new.
  if exists (select 1 from public.group_requests
             where lower(email) = lower(v_email) and lower(group_name) = lower(v_name)
               and created_at > now() - interval '24 hours') then
    return jsonb_build_object('ok', true);
  end if;

  if (select count(*) from public.group_requests where lower(email) = lower(v_email) and created_at > now() - interval '24 hours') >= 3
     or (select count(*) from public.group_requests where created_at > now() - interval '1 hour') >= 60 then
    raise exception 'rate_limited' using errcode = '54000';
  end if;

  insert into public.group_requests (group_name, description, email) values (v_name, v_desc, v_email);
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.submit_group_request(text, text, text) from public;
grant execute on function public.submit_group_request(text, text, text) to anon, authenticated;

-- 3b. landing_waitlist: per-IP limit on the direct anon insert.
create or replace function public.px_landing_waitlist_guard()
returns trigger language plpgsql volatile security definer set search_path = '' as $$
begin
  begin
    perform public.px_rate_limit('landing_waitlist', public.px_client_ip(), 'landing_waitlist_per_ip_hour', interval '1 hour');
  exception when sqlstate '22023' then
    if sqlerrm = 'rate_limited' then
      raise exception 'rate_limited' using errcode = '54000';
    end if;
    raise;
  end;
  return new;
end $$;
revoke execute on function public.px_landing_waitlist_guard() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.landing_waitlist') is not null
     and not exists (select 1 from pg_trigger
                     where tgrelid = to_regclass('public.landing_waitlist') and tgname = 'landing_waitlist_rate_limit') then
    create trigger landing_waitlist_rate_limit
      before insert on public.landing_waitlist
      for each row execute function public.px_landing_waitlist_guard();
  end if;
end $$;

-- ───────────── 4. Indexes on foreign keys and hot join columns ─────────────
-- Not CONCURRENTLY: it can't run in a transaction, and these tables are small (see header).
create index if not exists classifications_rater_idx on public.classifications (rater_id);
create index if not exists invitations_accepted_by_idx on public.invitations (accepted_by);
create index if not exists classification_events_participant_idx on public.classification_events (participant_id);
create index if not exists classification_events_invitation_idx on public.classification_events (invitation_id);
create index if not exists feedback_participant_idx on public.feedback (participant_id);
create index if not exists abc_responses_invitation_idx on public.abc_responses (invitation_id);
create index if not exists abc_responses_inviter_idx on public.abc_responses (inviter_id);
create index if not exists abc_v2_responses_invitation_idx on public.abc_v2_responses (invitation_id);
create index if not exists abc_v2_responses_intermediary_idx on public.abc_v2_responses (intermediary_participant_id);
create index if not exists relationship_ratings_ratee_idx on public.relationship_ratings (ratee_id);

-- ───────────── 5. No CREATE on schema public for untrusted roles ─────────────
-- Why: see the header (155 SECURITY DEFINER functions resolve names through search_path = public).
-- Only revokes; a no-op where the privilege is already gone. postgres (owner) and service_role keep theirs.
do $$
begin
  if exists (select 1 from pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
             where n.nspname = 'public' and a.grantee = 0 and a.privilege_type = 'CREATE') then
    revoke create on schema public from public;
  end if;
  if has_schema_privilege('anon', 'public', 'CREATE') then
    revoke create on schema public from anon;
  end if;
  if has_schema_privilege('authenticated', 'public', 'CREATE') then
    revoke create on schema public from authenticated;
  end if;
end $$;

commit;
