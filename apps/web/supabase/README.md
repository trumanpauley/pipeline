# Pipeline V1 database (`apps/web/supabase/`)

> **Nothing has been created.** There is no Pipeline V1 Supabase project, and these
> migrations have never been run against any cloud database. Everything here has run
> only in a throwaway local Postgres 16. Creating the project is an owner step (below)
> that still needs approval (CLAUDE.md: "creating any Supabase or Vercel resources" is
> not yet approved).

The interface is specified in [`docs/V1_API_CONTRACT.md`](../../../docs/V1_API_CONTRACT.md)
(owner decisions D1–D10; §6 lists the implementation details the frontend relies on).
The design background is `docs/COMMERCIAL_ARCHITECTURE.md` §3–§9.

```
migrations/   20261207000001_foundation … 000006_api   (Supabase CLI naming; each runs in a transaction)
rollbacks/    one .down.sql per migration (pre-launch only; never picked up by the CLI)
seed/         synthetic.sql: 60 fictional people, 2 orgs, 8 communities (local/dev only)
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
   reverse order, applies them again;
3. diffs a privilege snapshot of every `app`/`api` function, table and sequence
   against `tests/expected_privileges.txt`;
4. runs each `tests/sql/*.sql` in a fresh copy of the database
   (`01_grants`, `02_privacy`, `03_routing`, `04_ledger`, `05_intros`);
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
| `profiles` | Public profile: handle, name, headline, photo URL, `discoverable` (`private` default / `community` / `network`). |
| `profile_private` | Owner-only: verified email domains, settings. |
| `organizations` | University or enterprise; `verified_domains` for domain joins. |
| `org_members` | Org membership (`member`/`admin`, how verified). |
| `communities` | A "Pipeline": optional org, `visibility` (public/org/invite), `join_policy` (open/domain/request/invite). |
| `community_members` | Role, status (pending/active/left/removed) and `routable` (opt out of being an intermediary via this community). |
| `relationship_edges` | Directional, private: comfort 0–100 or null, closeness 1–5 or null, `route_consent` (private/community/network), `hidden_from_routing`. |
| `intro_requests` | A request: snapshotted route (intermediaries), `current_hop`, `current_holder`, status, price, funding account, attribution community, config versions, idempotency key, expiry. |
| `intro_events` | Append-only audit trail of every transition (actor recorded, never shown to requesters). |
| `intro_disputes` | One per intro: opener, reason, previous status, resolution, adjustment txn. |
| `karma_accounts` | `user` / `organization` (balance + lifetime cached) and the `escrow` / `system` singletons (balances derived from entries, so they are never a hot row). |
| `karma_txns` | One per posting: kind, **unique `idempotency_key`**, intro, community, `economy_version`, actor, reason. Append-only. |
| `karma_entries` | Double-entry lines (`amount <> 0`, `counts_as_earned` only on credits). Append-only. |
| `org_karma_policies` | Per org: enabled, per-member cap per period, eligible communities, max price per request. |
| `economy_config` | Versioned jsonb economics (prices, grants, expiry, cooldowns, rate limits); CHECK-validated. v1 is a placeholder. |
| `community_incentives` | Per-community bonus per intermediary (paid by the system account at settlement). |
| `routing_config` | Versioned routing weights; CHECK enforces the karma bound. v1 is a placeholder. |
| `pair_history`, `intermediary_stats` | Server-side routing signals from completed intros (trust, helpfulness). |
| `notifications` | Rows written by the state machine (no RPC reads them yet, see limitations). |
| `staff` | Pipeline staff allowed to resolve disputes. |
| `audit_log` | Append-only: org funding, disputes, reconcile failures. |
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
| Staff | `app.dispute_resolve(staff_id, …)` from the SQL editor or a backend; not granted to clients. |
| pg_cron (`postgres`) | `app.intro_expire_due()` every 5 min; nightly `app.reconcile()` (failures written to `audit_log`). |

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
6. Lifetime earned = sum of positive `counts_as_earned` entries; debits and clawbacks
   never reduce it.
7. `app.reconcile()` checks: Σ entries = 0, every txn balanced, cached balances and
   lifetimes match entries, no negative balances, **escrow = Σ open holds**, and every
   priced intro has exactly one hold and (if resolved) exactly one settle or refund.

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
  route, it differs in the first intermediary or shares ≤ 50% of intermediaries.
- **Output**: people (public profiles), hops with qualitative reasons, intermediary
  count, a `likelihood_band`, price and funding options. No scores, no ratings, no
  consent flags. What-if overrides apply to the caller's own edges only and are never
  saved.
- **Measured** (local, PG16, 10k users, ~300k edges, 47 random queries): p50 ≈ 48 ms,
  p95 ≈ 76 ms.

## Known limitations

- **Account deletion / erasure** is not implemented: `intro_requests` reference
  profiles without cascade, so deleting an `auth.users` row with intros fails. Needs an
  `app.erase_user()` that scrubs messages and anonymises ledger rows (COMMERCIAL_ARCHITECTURE §9).
- No RPCs yet for notifications, data export, community moderation (approving
  `request` joins, invites), org admin aggregates, staff tooling or `community_incentives`
  management. Staff use SQL.
- The `context` note on edges is stored but not exposed.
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
supabase db push --dry-run                       # lists the 6 migrations; check nothing else
supabase db push
```
Or in the SQL editor: paste each file in `migrations/` **in order** (0001 → 0006). Each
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
