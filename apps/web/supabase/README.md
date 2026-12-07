# Pipeline V1 database (`apps/web/supabase/`)

> **Nothing has been created.** There is no Pipeline V1 Supabase project, and these
> migrations have never been run against any cloud database. Everything here has run
> only in a throwaway local Postgres 16. Creating the project is an owner step (below)
> that still needs approval (CLAUDE.md: "creating any Supabase or Vercel resources" is
> not yet approved).

The interface is specified in [`docs/V1_API_CONTRACT.md`](../../../docs/V1_API_CONTRACT.md)
(owner decisions D1–D10; §6 lists the implementation details the frontend relies on;
§7 is milestone 4, P1–P8, implemented by migrations 0007–0012).
The design background is `docs/COMMERCIAL_ARCHITECTURE.md` §3–§9.

```
migrations/   20261207000001_foundation … 000012_m4_routing_config   (Supabase CLI naming; each runs in a transaction)
rollbacks/    one .down.sql per migration (pre-launch only; never picked up by the CLI)
seed/         synthetic.sql: 60 fictional people, 2 orgs, 8 communities (local/dev only; deterministic: md5-derived ids, hashed edge values)
tests/        run.sh + Supabase stub + SQL tests + concurrency + perf
```

## Running the tests

```bash
bash apps/web/supabase/tests/run.sh                 # everything (~2 min; perf builds a 10k-user graph)
SKIP_PERF=1 bash apps/web/supabase/tests/run.sh     # ~30 s
ONLY=03_routing bash apps/web/supabase/tests/run.sh # one SQL file
PERF_USERS=2000 bash apps/web/supabase/tests/run.sh
UPDATE_SNAPSHOT=1 …                                 # after reviewing an intended privilege change
```

Needs PostgreSQL 15+ binaries (`initdb`, `pg_ctl`, `psql`; defaults to the newest
`/usr/lib/postgresql/*/bin`). No network, no Docker, no Supabase CLI. `run.sh`:

1. starts a throwaway cluster, applies `tests/supabase_stub.sql` (roles `anon`,
   `authenticated`, `service_role`; `auth.users`; `auth.uid()` / `auth.jwt()` from
   GUCs). The stub is **hostile**: it pre-creates `app` and `api` with default
   privileges granting everything to the client roles, so the tests prove every
   migration revokes explicitly;
2. applies all migrations, re-applies them (idempotency), rolls them all back in
   reverse order, applies them again. After each rollback step it compares a schema
   fingerprint (`tests/schema_fingerprint.sql`: function bodies and ACLs, columns,
   constraints, indexes, triggers including on `auth.users`, RLS and table ACLs)
   with the fingerprint taken when only the earlier migrations were applied, so a
   rollback that forgets to restore a replaced function fails;
3. diffs a privilege snapshot of every `app`/`api` function, table and sequence
   against `tests/expected_privileges.txt`;
4. runs each `tests/sql/*.sql` in a fresh copy of the database
   (`01_grants`, `02_privacy`, `03_routing`, `04_ledger`, `05_intros`, and for
   milestone 4 `06_m4_consent`, `07_m4_notifications`, `08_m4_moderation_orgs`,
   `09_m4_corrections`, `10_m4_account`, `11_m4_routing_config`);
5. loads the synthetic seed and runs `app.reconcile()`;
6. runs `tests/concurrency.sh` (parallel psql sessions);
7. runs `tests/perf.sh` (prints p50/p95, never fails on timing).

## Schema overview

Two schemas. **`app`** holds every table and internal function and is never exposed
(no `USAGE` for `anon`/`authenticated`). **`api`** holds only SECURITY DEFINER RPCs and
is the only schema to expose through the Data API. Extensions `citext`, `pgcrypto` and
`pg_trgm` live in `extensions`.

| Table | Purpose |
|---|---|
| `profiles` | Public profile: handle, name, headline, photo URL, `discoverable` (`private` default / `community` / `network`), stored `onboarding_complete`, `deleted_at` (tombstone). No FK to `auth.users` since 0007 (deletion goes through a trigger, below). |
| `profile_private` | Owner-only: verified email domains, settings. |
| `organizations` | University or enterprise; `verified_domains` for domain joins. |
| `org_members` | Org membership (`member`/`admin`/`owner`, how verified). |
| `communities` | A "Pipeline": optional org, `visibility` (public/org/invite), `join_policy` (open/domain/request/invite). |
| `community_members` | Role, status (pending/active/left/removed) and `routable` (opt out of being an intermediary via this community). |
| `relationship_edges` | Directional, private: comfort 0–100 or null, closeness 1–5 or null, `route_consent` (private/community/network), `hidden_from_routing`. |
| `relationship_consent_log` | Append-style history of the rater's own consent/hide/remove changes (for export; never shown to the ratee). |
| `intro_requests` | A request: snapshotted route (intermediaries), `current_hop`, `current_holder`, status (adds `closed` in 0007: consent withdrawn or a participant deleted, always refunded), price, funding account, attribution community, config versions, idempotency key, expiry. |
| `intro_events` | Append-only audit trail of every transition (actor recorded, never shown to requesters). |
| `intro_disputes` | One per intro: opener, reason, previous status, resolution, adjustment txn. |
| `karma_accounts` | `user` / `organization` (balance + lifetime cached), per-user `receivable` (balance ≤ 0 = minus the user's debt) and the `escrow` / `system` singletons (balances derived from entries, so they are never a hot row). |
| `karma_txns` | One per posting: kind (adds `correction`, `forfeit`), **unique `idempotency_key`**, intro, community, `economy_version`, actor, reason. Append-only. |
| `karma_entries` | Double-entry lines (`amount <> 0`; `counts_as_earned` on credits, and on negative lines only in `correction` txns, enforced by trigger). Append-only. |
| `org_karma_policies` | Per org: enabled, per-member cap per period (week/month/quarter/year), eligible communities, max price per request. |
| `economy_config` | Versioned jsonb economics (prices, grants, expiry, cooldowns, rate limits); CHECK-validated. v1 is a placeholder. |
| `community_incentives` | Per-community bonus per intermediary (paid by the system account at settlement). |
| `routing_config` | Versioned routing weights; CHECK enforces the karma bound. v1 is a placeholder. |
| `pair_history`, `intermediary_stats` | Server-side routing signals from completed intros (trust, helpfulness). |
| `notifications` | Written only by `app.notify` (state machine, moderation, corrections, disputes): public uuid, kind (13), intro/community/org ids, plain title/body. Never names a decliner or carries ratings. |
| `staff` | Pipeline staff allowed to resolve disputes and post karma corrections. |
| `audit_log` | Append-only: org funding, disputes, corrections, join decisions, org policy changes, deletions, reconcile failures. |
| `rate_limits` | Fixed-window counters (fail closed). |

## Access matrix

Every table: RLS **on**, **no policies**, **no grants** to `anon`, `authenticated` or
`service_role`. There are no views. All reads and writes go through `api.*`.

| Who | Can do |
|---|---|
| `anon` | `api.public_config()` only. Nothing else (snapshot-tested). |
| `authenticated`, no profile yet | `profile_upsert`; `profile_me` → `not_found`; everything else → `forbidden`. |
| `authenticated` | Every `api.*` RPC. Each checks the caller: own edges only; profiles only when discoverable to the caller; intros only as a participant (and only the current holder/target/requester may act); balance only their own. |
| Anonymous Supabase session | Treated as `not_authenticated` (and anonymous sign-in must stay OFF). |
| Community moderator/owner (active) or admin/owner of the community's org | `community_join_requests`, `community_join_decide` for that community; anyone else → `forbidden`. |
| Org admin/owner | `org_admin_overview` (aggregates only, no per-person numbers), `org_members`, `org_policy_set` for that org; members → `forbidden`. |
| Staff | `app.dispute_resolve(staff_id, …)` and `app.karma_correction(txn_id, reason, staff_id)` from the SQL editor or a backend; not granted to clients. |
| Deleted account (JWT still valid) | `not_authenticated` once the auth row is gone; `forbidden` while only the profile is tombstoned. `profile_upsert` cannot revive it. |
| pg_cron (`postgres`) | `app.intro_expire_due()` every 5 min (also closes open intros whose remaining route lost consent, via `app.intro_close_unroutable`); nightly `app.reconcile()` (failures written to `audit_log`). |

Function rules (enforced by `tests/sql/01_grants.sql` and the snapshot): every function
pins `search_path = ''` and uses schema-qualified names; every `api` function is
SECURITY DEFINER; every function is revoked from `public, anon, authenticated,
service_role` individually and then granted to `authenticated` individually;
nothing uses `on all functions in schema`. The deferred ledger trigger is SECURITY
DEFINER because it fires at COMMIT, outside the RPC's definer context.

## Ledger invariants

1. Each txn's entries sum to 0 (deferred constraint trigger `karma_entries_balanced`).
2. User and org balances never go below 0: `app.post_txn` locks every balance-tracked
   account it touches with `SELECT … FOR UPDATE` **in account-id order** (no deadlocks),
   checks, then posts; a CHECK constraint is the backstop. Org caps are checked in
   `app.intro_create` under the same locks.
3. `idempotency_key` is unique: a retry returns the original txn and posts nothing
   (`hold:<intro>`, `refund:<intro>`, `settle:<intro>`, `bonus:<intro>`,
   `dispute:<id>`, `signup:<user>`).
4. An intro holds once at request and then settles or refunds exactly once (intro row
   locked `FOR UPDATE` first, then accounts).
5. `karma_entries`, `karma_txns`, `intro_events` and `audit_log` are append-only
   (UPDATE/DELETE/TRUNCATE raise, even for the owner).
6. *(amended in 0008, contract §7 P3)* Lifetime earned = Σ of all `counts_as_earned`
   entries. Spending, holds, clawbacks and forfeits never reduce it; **only a staff
   `correction` txn** may post negative earned entries (trigger
   `karma_entries_earned_guard`).
7. `app.reconcile()` runs 9 checks: `entries_sum_zero`, `every_txn_balanced`,
   `cached_balances_match` (receivables included), `lifetime_matches_earned_entries`,
   `no_negative_balances`, `receivables_hold_only_debt`,
   `negative_earned_only_in_corrections`, `escrow_equals_open_holds`,
   `holds_settled_or_refunded_once` (`closed` counts as refunded).

### Corrections and debt (P3, P4)

- `app.karma_correction(txn, reason, staff)` reverses the earned part of a settle or
  bonus txn: for each rewarded user it posts −earned on lifetime, takes
  `min(balance, earned)` from the balance and records the rest as debt on the user's
  `receivable` account; the system account absorbs the other side. Idempotent
  (`correction:<txn>`), audited, notifies each user without naming anyone or the
  reason. It does not re-take what an upheld dispute already reclaimed, and a
  correction cannot be corrected.
- An upheld dispute on a completed intro now claws back each intermediary's full
  share (balance first, the rest as debt) and refunds the funder exactly; lifetime is
  unchanged (only corrections lower it).
- **Repayment**: whenever `post_txn` credits *earned* karma to a user with debt, the
  same txn moves `min(earned, debt)` from the user to the receivable. Grants, refunds,
  corrections and forfeits do not repay. `KarmaSummary.debt` shows the debt (private,
  like the balance).
- Deleting an account forfeits the balance to the system and writes off the debt in
  one `forfeit:<user>` txn.

Settlement splits the price equally; the integer remainder goes to the **first**
intermediary (e.g. 50 over 3 → 18/16/16).

## Routing algorithm (`app.routes_find_core`, `api.routes_find`)

- **Eligible edges** for requester R: R's own outgoing edges always; any other edge
  u→v only if `u.route_consent` is `network`, or `community` and u shares an active
  community with R in which u is `routable`; v at intermediary position ≥ 2 must be
  discoverable to R. Hidden edges and comfort below `comfort_floor` are excluded
  everywhere; R and the target never appear as intermediaries; no node repeats.
- **Search** (≤ 3 intermediaries, meet in the middle): F1 = R's edges, B1 = eligible
  edges into T, F2 = F1 + one hop, B2 = eligible edges into B1 restricted to F2's
  frontier. Paths: direct, F1⋈B1, F2⋈B1, F2⋈B2. Each expansion is degree-capped
  (`degree_cap`, default 200) by comfort/closeness before scoring.
- **Score**: `hop_p = σ(w_c·comfort + w_s·strength + w_t·trust + w_h·helpfulness +
  w_k·min(cap, ln(1+lifetime)) + b)`; `route_p = Π hop_p · (1 − hop_penalty)^(k−1)`.
  Strength = closeness, a reverse edge and shared communities; trust = shared org and
  completed intros between the pair; helpfulness = Bayesian-smoothed completion rate.
  Unknown comfort uses `unknown_comfort` (a penalty). The karma term applies only to
  intermediaries and config validation caps `w_k·cap ≤ 0.2`, i.e. ≤ ±0.05 on `hop_p`.
- **Diversity**: in score order, an alternate is kept only if, against every kept
  route, it differs in the first intermediary or shares at most `diversity_max_shared` of
  intermediaries (routing_config key, 0–1, default 0.5 when absent; read from config since 0012).
- **Output**: people (public profiles), hops with qualitative reasons, intermediary
  count, a `likelihood_band`, price and funding options. No scores, no ratings, no
  consent flags. What-if overrides apply to the caller's own edges only and are never
  saved.
- **Measured** (local, PG16, 10k users, ~300k edges, 47 random queries): p50 ≈ 48 ms,
  p95 ≈ 76 ms.

## Milestone 4 functions (migrations 0007–0011, contract §7)

| RPC (`api.*`, `authenticated`) | What |
|---|---|
| `relationship_set` (changed) | `p_route_consent` null keeps the current value; a new edge starts `private` (P1). Consent, hide and remove are logged in `relationship_consent_log`. |
| `profile_complete_onboarding()` | Sets the stored `onboarding_complete`; `invalid_state` without an active or pending community; idempotent. `profile_upsert` never sets it. |
| `community_*` (changed) | `Community.my_routable` (null when not a member). |
| `intro_history(p_limit, p_before)` | Intros the caller reached (requester, target, or intermediary who held it), newest first, P6 statuses. |
| `notifications_list`, `notifications_unread_count`, `notifications_mark_read(ids or null = all)` | Own rows only; other users' ids are ignored. |
| `community_join_requests`, `community_join_decide` | Moderators: list pending requests; approve (→ active, `join_approved` notice) or reject (row deleted silently, the user may ask again). |
| `org_list_mine`, `org_admin_overview`, `org_members`, `org_policy_set` | Org admins: aggregates, members, policy (validated keys; audited old/new). |
| `account_export()` | Everything held about the caller (below). Rate limit `account_exports_per_day`, default 5. |
| `account_delete(p_confirm_handle)` | Erases the caller (below). Rate limit `account_deletes_per_hour`, default 5. |

Internal: `app.notify` (the only writer of notifications), `app.intro_close`,
`app.intro_close_unroutable`, `app.intro_status_for` (P6), `app.karma_correction`,
`app.account_erase`, `app.on_auth_user_delete`, `app.hop_reason_list` (distinct reasons
per hop, each name used once per route; a hop with nothing shared gets
"Connected on Pipeline").

**Consent revocation (P2).** Removing, hiding or making an edge private takes effect
for the next `routes_find` and `intro_request` immediately. In-flight intros whose
*remaining* hops lose consent are closed (status `closed`, refund, `intro_closed`
notice to the requester) at the next forward or by the 5-minute sweep. Hops already
passed are not re-checked.

**Status mapping (P6).** A requester (and anyone but the decliner) sees `declined` as
`closed`; the decliner sees `declined`. Notifications follow the same rule.

### Export semantics
`account_export` returns: profile (with timestamps), account email, private settings,
community and org memberships, the caller's **own outgoing** edges with their own
ratings, context and source, their consent history, intros they reached (shaped by role
exactly as the app shows them), disputes they opened, karma summary plus every entry
on their personal and debt accounts, notifications, staff role. It never includes
other people's ratings of the caller, other people's dispute reasons, or route details
the caller never saw.

### Deletion semantics
`account_delete` (and any delete of the `auth.users` row, through the BEFORE DELETE
trigger `pipeline_v1_erase_before_delete`) runs `app.account_erase`, in one
transaction:
1. advisory lock on the user (serialises with `intro_create`), then every open or
   disputed intro the user takes part in, locked in id order;
2. the user's own open requests → `cancelled` + refund; intros where the user is an
   intermediary or target → `closed` + refund + `intro_closed` to the requester (no
   reason given); disputes the user opened are withdrawn; disputes others opened stay
   for staff;
3. redacts the user's name (and each word of it), handle, headline and email from
   intro messages, intro events, disputes, txn reasons and audit details (the
   append-only guard allows this one UPDATE via a transaction-local flag); the user's
   own messages and notes are removed;
4. deletes edges **from and to** the user, consent history, memberships,
   notifications, private profile, rate limits, staff role, pair history and stats;
5. forfeits the balance and writes off debt (`forfeit` txn);
6. turns the profile into a tombstone (`deleted-<16 hex>`, "Deleted account",
   private, `deleted_at`) so intro and ledger rows stay valid; lifetime history stays
   on the tombstone;
7. audits counts only.

Then `account_delete` deletes the `auth.users` row. `tests/sql/10_m4_account.sql`
scans every text, citext, jsonb and text[] column in `app` for the user's strings
afterwards and expects zero hits.

**On real Supabase (unverified here).** The stub runs migrations as a superuser, so
locally the function owner can delete from `auth.users` and create the trigger. On
Supabase, migrations run as `postgres`, which historically has `DELETE` on
`auth.users` and may create triggers on it (the common `on_auth_user_created`
pattern), but Supabase has been tightening the `auth` schema. Check both after the
first push:
```sql
select has_table_privilege('postgres', 'auth.users', 'delete');                   -- expect true
select tgname from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal; -- pipeline_v1_erase_before_delete
```
If `postgres` cannot delete, `account_delete` still erases everything, commits, and
records `auth_user_deleted {"deleted": false}` in `audit_log`; the session is then
`forbidden` everywhere. Remove the auth user with an **Edge Function** that verifies
the caller's JWT, calls `api.account_delete` as the user, and then calls
`supabase.auth.admin.deleteUser(uid)` with the service-role key held only in the
function's secrets (the trigger then finds the profile already erased). If the trigger
cannot be created, deletes from the dashboard skip erasure: always delete through the
RPC or the Edge Function. A deleted user's JWT stays valid until expiry; every RPC
rejects it because `app.require_user` checks that the auth row exists.

## Known limitations

- No RPCs yet for community invites, staff tooling (beyond SQL) or
  `community_incentives` management.
- The `context` note on edges is stored and exported, but not editable through an RPC.
- Notification copy is fixed English in `app.notification_copy`.
- Erasure redaction is literal string matching (name, each word of it, handle,
  headline, email). A nickname or misspelling in someone else's message survives.
- No anonymous endpoints exist besides `public_config`, so there is no captcha/IP rate
  limit; per-user limits cover intro requests and relationship writes.
- Routing reads live tables per query (no cached 2-hop frontier). Fine at 10k users;
  beyond ~100k see COMMERCIAL_ARCHITECTURE §6.4.
- Hub nodes are capped by a cheap proxy (comfort, closeness) before scoring, not by
  full `hop_p`.
- Routes found under what-if overrides must be saved before requesting
  (`consent_required` otherwise).
- All economics and weights are placeholders.
- Tested on stock Postgres 16 with a stub, not on Supabase itself; Supabase-specific
  behaviour (PostgREST exposure, pg_cron, auth) is verified only by the owner steps below.

## Owner steps: creating "Pipeline V1" later (needs approval first)

Do these only after approving the creation of the project. Never use the Pipeline
Experiment project or the PitchIQ account. Never run `seed/synthetic.sql` in this
project once real users exist (it aborts if it sees non-example emails). Supabase's
dashboard labels change often: check each step against the current Supabase docs.

### 1. Create the project
1. Supabase dashboard → **New project** in the Pipeline organization (not PitchIQ).
   Name **Pipeline V1**; region close to users (e.g. East US); generate a strong
   database password and keep it in the password manager (never in the repo).
2. Note the project ref and the **publishable** key (browser-safe). The secret /
   service-role key must never go into browser code, the repo or chat.

### 2. Auth
1. **Authentication → Sign In / Providers**
   - **Allow new users to sign up**: ON.
   - **Allow anonymous sign-ins**: **OFF**.
   - **Email**: enabled; **Confirm email: ON**; secure email change ON. Use email
     OTP / magic link: edit the *Magic Link* email template to include `{{ .Token }}`
     if the frontend uses 6-digit codes. Set a short OTP expiry (e.g. 10 minutes).
   - Configure custom SMTP before launch (the built-in sender is rate-limited).
2. **Google OAuth**
   1. Google Cloud Console → a new project "Pipeline V1" → **OAuth consent screen**:
      external, app name Pipeline, support email, scopes `openid`, `email`, `profile`,
      authorised domain `pipeline-networking.com`.
   2. **Credentials → Create OAuth client ID → Web application**.
      Authorised JavaScript origins: `https://pipeline-networking.com`,
      `http://localhost:5173` (or the `apps/web` dev port).
      Authorised redirect URI: `https://<project-ref>.supabase.co/auth/v1/callback`.
   3. Paste the client ID and secret into Supabase → **Providers → Google** and enable it.
3. **Authentication → URL Configuration** (domains are planned, not yet approved):
   - Site URL: `https://pipeline-networking.com`
   - Redirect URLs: `https://pipeline-networking.com/app/**`,
     `https://pipeline-networking.com/login`, `http://localhost:5173/**`, and any
     specific preview URL you approve (avoid broad wildcards).
4. The frontend uses supabase-js with `flowType: 'pkce'`.

### 3. Data API
**Project Settings → Data API** (or Integrations → Data API):
- **Exposed schemas: `api` only.** Remove `public` and `graphql_public`.
- Leave "extra search path" at its default; every function pins `search_path = ''`.
- Optionally disable the GraphQL extension (`pg_graphql`); nothing uses it.

### 4. Extensions and cron
**Database → Extensions**: enable **pg_cron** (citext, pgcrypto and pg_trgm are created
by migration 0001 in the `extensions` schema). If pg_cron is enabled **before** the
migrations run, migration 0006 schedules the jobs itself. If after, run once in the
SQL editor:
```sql
select cron.schedule('v1_intro_expire', '*/5 * * * *', 'select app.intro_expire_due()');
select cron.schedule('v1_reconcile', '17 3 * * *', $$insert into app.audit_log (action, target_kind, detail)
  select 'reconcile_failed', 'ledger', jsonb_agg(to_jsonb(r)) from app.reconcile() r where not r.ok having count(*) > 0$$);
```

### 5. Apply the migrations
Preferred, with the Supabase CLI and a **scoped** access token (limited to this project):
```bash
cd apps/web
supabase login                                   # scoped token
supabase link --project-ref <pipeline-v1-ref>    # if it asks for config.toml, run `supabase init` here first
supabase db push --dry-run                       # lists the 12 migrations; check nothing else
supabase db push
```
Or in the SQL editor: paste each file in `migrations/` **in order** (0001 → 0012). Each
runs in its own transaction and aborts without changes if it detects Pipeline
Experiment, Events or landing tables. Do not run anything from `rollbacks/` or `seed/`
on a project with real users.

### 6. Verify
Run in the SQL editor; each comment gives the expected result.
```sql
select nspname from pg_namespace where nspname in ('app', 'api');               -- 2 rows
select count(*) from pg_class where relnamespace = 'app'::regnamespace
  and relkind = 'r' and not relrowsecurity;                                     -- 0
select count(*) from pg_class c where relnamespace = 'app'::regnamespace and relkind = 'r'
  and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('authenticated', c.oid, 'select')); -- 0
select p.proname from pg_proc p where pronamespace = 'api'::regnamespace
  and has_function_privilege('anon', p.oid, 'execute');                         -- public_config only
select count(*) from pg_proc p where pronamespace in ('app'::regnamespace, 'api'::regnamespace)
  and proconfig is distinct from array['search_path=""'];                        -- 0
select version, params ->> '_placeholder' from app.economy_config;              -- 1 | true
select version from app.routing_config;                                         -- 1
select * from app.reconcile();                                                  -- all ok = true
select jobname, schedule from cron.job;                                         -- v1_intro_expire, v1_reconcile
select tgname from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal; -- pipeline_v1_erase_before_delete
select has_table_privilege('postgres', 'auth.users', 'delete');                 -- true (else see Deletion semantics)
```
Then from a terminal, with the publishable key:
```bash
curl -s "https://<ref>.supabase.co/rest/v1/rpc/public_config" -X POST \
  -H "apikey: <publishable-key>" -H "Content-Profile: api" -H "Content-Type: application/json" -d '{}'
# → {"economy_version": 1, "routing_version": 1}
curl -s "https://<ref>.supabase.co/rest/v1/rpc/profile_me" -X POST \
  -H "apikey: <publishable-key>" -H "Content-Profile: api" -H "Content-Type: application/json" -d '{}'
# → permission denied (anon cannot call it)
```
Finally run the Supabase **Security Advisor**. Expect notices that `api` functions are
SECURITY DEFINER in an exposed schema; that is the design (each checks the caller).
Anything else (RLS disabled, exposed tables) is a bug.

### 7. Configuration changes later
Never edit `economy_config` / `routing_config` rows: insert a new `version` (CHECK
validation rejects unsafe values such as an unbounded karma weight). Fund an org with
`select app.org_fund('<org-id>', 5000, 'fund:<slug>:<n>', 'reason');` and add staff with
`insert into app.staff (user_id, role) values ('<auth-user-id>', 'support');`.
