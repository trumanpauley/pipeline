# Runbook: applying migration 026 (and optional 027) to Pipeline Experiment

> **Status: NOT APPLIED.** 026 and 027 were drafted and tested only locally (in-memory PGlite and a
> throwaway local Postgres 16, synthetic data). Nothing here has touched production. Apply only with the
> owner's explicit approval, following the steps in order.

| File | What | Needs |
|---|---|---|
| `migrations/026_security_hardening.sql` | `is_admin()` requires a confirmed email; IP detection trusts platform headers and rate limits fail closed; per-IP limits on group requests and the landing waitlist; 10 foreign-key indexes; no CREATE on schema `public` for untrusted roles. | Owner approval |
| `migrations/027_erasure_scrub.sql` | **Optional.** "Delete my data" also removes the deleted inviter's first name from the ABC V2 rows of the people they invited, plus a one-time backfill for past deletions. Rewrites stored wording in other participants' research rows. | Owner approval, **separately** (research-data decision) |
| `rollback/026_security_hardening_rollback.sql` | Undo 026 (except the CREATE revoke, deliberately). | |
| `rollback/027_erasure_scrub_rollback.sql` | Undo 027's function changes. Scrubbed names come back only from a backup. | |

Every query below is **read-only** and returns **counts or booleans only**. None prints a name, email
or answer. Run them in **Supabase → SQL Editor** of **Pipeline Experiment** (never PitchIQ).

---

## Never do these

- Never run `supabase/setup.sql` against production, and never re-run `023` (it resets the leaderboard allowlist).
- Don't re-run `025` after 026: it would replace `submit_group_request` and drop the new per-IP limit. If that ever happens, re-run 026.
- Don't re-run `021` after 027: it would replace `delete_my_data` and drop the scrub. If that happens, re-run 027.

---

## Step 0. Pre-checks (read-only). Stop if any result is unexpected.

**0a. Both admins have confirmed accounts.** After 026, an admin whose account isn't confirmed loses `/admin`.

```sql
select count(*)                                                  as admin_rows,
       count(u.id)                                               as admin_accounts,
       count(u.id) filter (where u.email_confirmed_at is not null) as confirmed_admin_accounts
from public.admins a
left join auth.users u on lower(u.email) = lower(a.email);
```
Expected: `2, 2, 2` (the owner verified 2 confirmed admins on 2026-12-07). If `confirmed_admin_accounts`
is lower, confirm those accounts first (Authentication → Users), or remove stale `admins` rows.

**0b. Production really sees caller IPs.** 026 puts callers without a detectable IP into one shared
bucket. If production had no IP header at all, everyone would share one bucket (for example 20 joins per
hour in total) and the experiment would stall.

```sql
select count(*)                                    as recent_participants,
       count(*) filter (where ip_hash is not null) as with_ip_hash
from public.participants
where created_at > now() - interval '60 days' and deleted_at is null;
```
Expected: `with_ip_hash` equal (or very close) to `recent_participants`. **If `with_ip_hash` is 0 while
`recent_participants` is above 0, do not apply 026.** Report back instead. (`ip_hash` is written from
the same IP function at join time, so this shows the headers arrive today.)

**0c. Starting state (note the numbers for later).**

```sql
select has_schema_privilege('anon', 'public', 'CREATE')          as anon_can_create,
       has_schema_privilege('authenticated', 'public', 'CREATE') as authenticated_can_create,
       to_regclass('public.landing_waitlist') is not null        as landing_waitlist_exists,
       to_regprocedure('public.px_rate_key(text)') is not null   as already_has_026,
       (select count(*) from public.group_requests)              as group_requests,
       (select count(*) from public.participants)                as participants;
```
`already_has_026` should be `false`. The two counts must be the same after the migration.

## Step 1. Back up

**Database → Backups**: confirm a recent daily backup exists, and note its time. If the plan includes
point-in-time recovery, note the current time as well. If neither exists, **stop**: 027 in particular
cannot be undone without a backup.

## Step 2. Apply 026

1. Open `experiment/supabase/migrations/026_security_hardening.sql` from the approved branch.
2. Paste the **whole file** into a new SQL Editor tab and click **Run**. It runs in one transaction
   (`begin; … commit;`), so it either applies completely or changes nothing.
3. It is safe to run twice; a second run changes nothing.

## Step 3. Verify 026 (read-only)

```sql
select
  pg_get_functiondef('public.is_admin()'::regprocedure) like '%email_confirmed_at is not null%' as is_admin_requires_confirmed,
  has_schema_privilege('anon', 'public', 'CREATE')            as anon_can_create,              -- expect false
  has_schema_privilege('authenticated', 'public', 'CREATE')   as authenticated_can_create,     -- expect false
  (select count(*) from pg_indexes where schemaname = 'public' and indexname in (
     'classifications_rater_idx', 'invitations_accepted_by_idx', 'classification_events_participant_idx',
     'classification_events_invitation_idx', 'feedback_participant_idx', 'abc_responses_invitation_idx',
     'abc_responses_inviter_idx', 'abc_v2_responses_invitation_idx', 'abc_v2_responses_intermediary_idx',
     'relationship_ratings_ratee_idx'))                       as new_indexes,                  -- expect 10
  (select count(*) from pg_trigger where tgname = 'landing_waitlist_rate_limit') as landing_trigger, -- expect 1 if landing_waitlist exists
  (select value ? 'group_requests_per_ip_hour' and value ? 'landing_waitlist_per_ip_hour'
     from public.experiment_settings where key = 'rate_limits') as new_limits_present,         -- expect true
  has_function_privilege('anon', 'public.submit_group_request(text,text,text)', 'execute') as anon_can_submit_group_request, -- expect true
  has_function_privilege('anon', 'public.px_rate_key(text)', 'execute')                    as anon_can_call_internal_helper, -- expect false
  (select count(*) from public.group_requests) as group_requests,                           -- same as 0c
  (select count(*) from public.participants)   as participants;                             -- same as 0c
```

If `anon_can_create` or `authenticated_can_create` is still `true`, the grant was made by a role the SQL
Editor can't revoke for (Postgres then only warns). Nothing is broken; report back.

**Smoke test (no data created):**
- Both admins sign in at `/admin` and the dashboard loads.
- Open the live experiment home page as a visitor; it loads normally.

**Watch for one hour** (read-only). If one bucket dominates, IPs aren't being detected:

```sql
select coalesce(sum(n), 0)  as events_last_hour,
       count(*)             as buckets,
       max(n)               as biggest_bucket,
       count(*) filter (where n >= 15) as buckets_near_join_limit
from (select kind, key_hash, count(*) as n
      from public.rate_events where created_at > now() - interval '1 hour'
      group by kind, key_hash) b;
```
A healthy result has `biggest_bucket` small compared to `events_last_hour`. If the experiment is busy and
one bucket holds nearly everything, flip the escape hatch (one `update`, no rollback needed, restores the
pre-026 fail-open behaviour for unknown IPs only):

```sql
update public.experiment_settings set value = value || '{"unknown_ip_bucket": "off"}' where key = 'rate_limits';
```

## Step 4 (optional, separately approved). Apply 027

Only after the owner has approved changing stored research wording (see the header of 027).

**4a. Count what the backfill will change (read-only):**

```sql
select count(*) as rows_to_scrub
from public.abc_v2_responses a
join public.participants p on p.id = a.intermediary_participant_id
where a.intermediary_type = 'inviter' and p.deleted_at is not null and a.intermediary_name is not null;
```

**4b.** Confirm the Step 1 backup is still the latest point you can restore to. Then paste the whole of
`experiment/supabase/migrations/027_erasure_scrub.sql` and click **Run** (one transaction).

**4c. Verify (read-only):** the 4a query now returns `0`, and

```sql
select to_regprocedure('public.px_delete_my_data_v27()') is not null                         as wrapper_installed,
       has_function_privilege('authenticated', 'public.delete_my_data()', 'execute')         as participants_can_delete, -- expect true
       has_function_privilege('anon', 'public.delete_my_data()', 'execute')                  as anon_can_delete,         -- expect false
       has_function_privilege('authenticated', 'public.px_scrub_intermediary_names(uuid[])', 'execute') as helper_exposed, -- expect false
       (select count(*) from public.abc_v2_responses)                                        as abc_v2_rows;             -- unchanged: nothing is deleted
```

## Rollback

Roll back only if something broke, and in reverse order:

1. 027 (if applied): paste `experiment/supabase/rollback/027_erasure_scrub_rollback.sql` and run. This
   restores the previous `delete_my_data`. **Scrubbed names are not restored**; only the Step 1 backup has them.
2. 026: paste `experiment/supabase/rollback/026_security_hardening_rollback.sql` and run. This restores
   the previous functions, removes the trigger, the indexes and the two new limit keys. It **re-opens**
   the unconfirmed-admin hole, so fix forward quickly. It deliberately does **not** grant CREATE on
   `public` back.
3. Re-run the Step 0c query: `already_has_026` should be `false` again.

Both rollback files are safe to run twice. Neither touches research data.

## What was verified locally, and what is assumed

Verified (synthetic data, `npm run test:hardening`, `test:fresh-install`, `test:e2e`):
- an unconfirmed account on an admin email is refused by the admin RPCs; a confirmed one is allowed;
- the header order, last-hop `x-forwarded-for` and the shared bucket for unknown IPs;
- per-IP limits on group requests and the landing waitlist, with other IPs unaffected;
- the indexes exist, and CREATE on `public` is revoked;
- the scrub and the backfill;
- re-runs are no-ops; the rollbacks restore the previous function definitions and grants;
- with 25 parallel requests, exactly the limit passes (real Postgres 16);
- the full end-to-end suite passes with 026 and 027 applied.

Assumed (not testable from the repo):
- Supabase forwards `cf-connecting-ip` to PostgREST in `request.headers`. Step 0b checks this indirectly.
- The SQL Editor role (`postgres`) owns the functions and schema grants it replaces or revokes.
