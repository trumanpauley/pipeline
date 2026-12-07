# Commercial application: proposed architecture and schema

**Status: PROPOSAL for owner review (2026-12-07). Nothing here has been created.** No
Supabase project, Vercel project, domain or migration exists yet. Each step in §11
needs explicit approval.

> **Update (milestone 3, 2026-12-07):** the owner answered the §12 questions (framework A /
> Vite; one-sided private classification with consent before routing; target-confirmed
> completion with disputes; Google + email auth; one currency funded by org accounts;
> intermediaries see enough but nothing private). They are encoded, with tradeoffs, as
> D1–D10 in **`docs/V1_API_CONTRACT.md`**, which now supersedes this file wherever the
> two differ. The schema and RPCs are implemented **locally** in `apps/web/supabase/`
> (see its README) and the web foundation in `apps/web/`. Still nothing has been created
> in the cloud.

## 0. Decisions already made by the owner (2026-12-07)

- Keep the stack: React + TypeScript, Supabase, Vercel.
- The commercial product gets a **new Supabase project named "Pipeline V1"**, separate from **Pipeline Experiment** (the only existing project, holding the real research data). PitchIQ's separate Supabase account is unrelated and out of scope.
- pipeline-networking.com will host the commercial application itself, not just a landing page.
- Beta 1.1 is a local prototype with no real data. Events has no database. Neither constrains this design; reuse their code patterns where useful.
- Experiment data stays isolated. **Research participants are never auto-migrated** into commercial accounts.
- These run server-side:
  - route finding;
  - authorization;
  - relationship management;
  - karma transactions;
  - intro request processing.
- The frontend handles visualisation and interaction only.
- **One application** for students, enterprises and individuals. Differences come from permissions, community access and features.
- **Target domains:**
  - `pipeline-networking.com`: the product and public site;
  - `/app`, `/login`, `/signup`, `/enterprise`, `/universities` on that domain;
  - `experiments.` is preserved;
  - `demo.` holds the controlled demos.
- Build and test in a separate preview environment first. No changes to current domains or deployments yet.
- **Karma:**
  - It influences routes but never overrides strength, trust or comfort.
  - It is earned through meaningful help.
  - Lifetime is public; the balance is private.
  - Refunds happen when an intro is not completed.
  - **No expiration.**
  - All economics are configurable.
  - Accounting is transactional, auditable and manipulation-resistant.

---

## 1. Application shape

```
pipeline-networking.com  (one Vercel project: "pipeline-web", apps/web)
├── /                 public home (marketing; signed-in users get a "Open Pipeline" path, see §2)
├── /universities     public, prerendered
├── /enterprise       public, prerendered
├── /login  /signup   auth (Supabase Auth: email OTP/magic link; Google/Microsoft SSO later)
├── /auth/callback    PKCE code exchange
└── /app/*            authenticated SPA
    ├── /app                      Search + network map (home)
    ├── /app/p/:personHandle      person + routes
    ├── /app/c/:communitySlug     community (Pipeline)
    ├── /app/intros               sent / received requests
    └── /app/you                  profile, privacy, karma, settings
```

### Framework choice (decision needed: A is the recommendation)

| | **A. Vite SPA + prerendered public pages** (recommended) | B. Next.js (App Router) |
|---|---|---|
| Fits the "keep the stack" approval | Yes. It is the stack every app uses today. | Still React on Vercel, but a new framework. |
| Public pages SEO | Prerender `/`, `/universities` and `/enterprise` at build time (vite-plugin-ssg or a small prerender script). | Native SSG/SSR. |
| "Signed-in user lands in the app" | Client check on `/`: if a session exists, offer or redirect to `/app` (about 100 ms after load). | Server-side redirect via middleware and cookies. |
| Server-side logic | Postgres RPCs (SECURITY DEFINER), plus Supabase Edge Functions for email or webhooks. | Route handlers *or* the same RPCs. |
| Reuse of `demo/` components | Direct. | Needs client-component boundaries. |
| Risk | Low; known to the codebase. | Medium; new conventions. |

Sensitive logic lives in **Postgres** either way, so the framework choice does not
affect security. A can be migrated to B later without touching the database.

### Server-side placement

| Operation | Where | Why |
|---|---|---|
| Authorization | Postgres RLS + RPC caller checks | One enforcement point; works for every client. |
| Relationship management | RPCs `relationship_*` | Validation, privacy and audit in one place. |
| Karma transactions | RPCs `karma_*` in a single DB transaction | Atomicity, row locks, idempotency keys. |
| Intro request processing | RPCs `intro_*` + pg_cron for expiry | State machine and ledger changes stay transactional. |
| Route finding | RPC `find_routes()` (PL/pgSQL v1) → dedicated worker at scale (§6.4) | Needs private comfort data, so it never runs on the client. |
| Email / notifications | Edge Function triggered by a table or pg_net queue | Secrets (email API key) stay server-side. |

---

## 2. Domain migration path (later; needs approval)

1. **Now:** build `apps/web` in its own Vercel project with only a preview URL. Point it at a **Pipeline V1 staging** database (see §10). Use synthetic data only.
2. **Private beta:** add `beta.pipeline-networking.com` (or a `*.vercel.app` URL) with invite-only signup.
3. **Launch:** attach `pipeline-networking.com` to `pipeline-web`. The current static landing becomes the `/` route of `apps/web`, keeping the waitlist and leaderboard. Retire the separate landing Vercel project.

   The waitlist and the challenge leaderboard live in **Pipeline Experiment** today.
   - **Recommended:** at launch, new waitlist signups go to Pipeline V1. The existing `landing_waitlist` rows stay in Pipeline Experiment until the owner decides on a consented, one-time export of emails only.
   - `apps/web` may keep reading the leaderboard through Pipeline Experiment's existing anonymous, read-only RPC.
   - Pipeline V1 never holds a service key for Pipeline Experiment, and nothing is migrated automatically.
4. `experiments.` and `demo.` stay exactly as they are.

Signed-in users on `/`: the header shows "Open Pipeline". With a persisted session,
`/` redirects to `/app` unless they arrived through a marketing link.

---

## 3. Tenancy model: individuals, universities, enterprises

```
organization (type: university | enterprise)     ← optional; individuals have none
   └── community (a "Pipeline")                 ← can also be independent (no org)
          └── membership (user, role, status)
user ── relationship_edge ──► user               ← personal, directional, private
```

- A **user** is one person and one account, and can belong to several orgs (a student at Harvard who also interns at Northgate).
- An **organization** owns communities, controls who may join (verified email domain, SSO, invite), and holds an institutional karma account.
- A **community** (Pipeline) is the unit of trust and routing visibility.
- **Privacy rule:**
  - An enterprise admin sees aggregate activity and membership for their org's communities only.
  - **No org admin can see anyone's relationship edges, comfort ratings or private balance.**
  - Cross-org routes are possible only through communities both sides are members of, or through users' own personal edges, which only routing reads.

---

## 4. Proposed schema (v1)

All tables live in schema `app`. Only RPCs are exposed: a `public` wrapper or an
`api` schema exposed through PostgREST. RLS is on everywhere and denies by default.
Clients get **no direct INSERT, UPDATE or DELETE grants**.

```sql
-- ---------- identity ----------
create table app.profiles (
  user_id        uuid primary key references auth.users on delete cascade,
  handle         citext unique not null check (handle ~ '^[a-z0-9-]{3,30}$'),
  display_name   text not null check (char_length(display_name) between 1 and 80),
  headline       text check (char_length(headline) <= 140),
  photo_path     text,
  discoverable   boolean not null default false,      -- opt-in, unlike Beta 1.1
  created_at     timestamptz not null default now()
);
create table app.profile_private (                    -- owner-only
  user_id uuid primary key references app.profiles on delete cascade,
  email_verified_domains text[] not null default '{}',
  settings jsonb not null default '{}'
);

-- ---------- tenancy ----------
create table app.organizations (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('university','enterprise')),
  name text not null, slug citext unique not null,
  verified_domains text[] not null default '{}',      -- e.g. {college.harvard.edu}
  plan text not null default 'pilot',
  created_at timestamptz not null default now()
);
create table app.org_members (
  org_id uuid references app.organizations on delete cascade,
  user_id uuid references app.profiles on delete cascade,
  role text not null check (role in ('member','admin')),
  verified_via text check (verified_via in ('email_domain','sso','invite','admin')),
  primary key (org_id, user_id)
);
create table app.communities (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references app.organizations on delete cascade,   -- null = independent
  name text not null, slug citext not null,
  visibility text not null check (visibility in ('public','org','invite')),
  join_policy text not null check (join_policy in ('open','domain','request','invite')),
  color_hue smallint check (color_hue between 0 and 359),
  unique (org_id, slug)
);
create table app.community_members (
  community_id uuid references app.communities on delete cascade,
  user_id uuid references app.profiles on delete cascade,
  role text not null default 'member' check (role in ('member','moderator','owner')),
  status text not null default 'active' check (status in ('pending','active','left','removed')),
  routable boolean not null default true,     -- user can opt out of being an intermediary here
  joined_at timestamptz not null default now(),
  primary key (community_id, user_id)
);
create index on app.community_members (user_id) where status = 'active';

-- ---------- relationships (private, directional) ----------
create table app.relationship_edges (
  rater_id uuid references app.profiles on delete cascade,
  ratee_id uuid references app.profiles on delete cascade,
  comfort smallint check (comfort between 0 and 100),   -- null = not rated; never coerced to 0
  closeness smallint check (closeness between 1 and 5),
  context text check (char_length(context) <= 140),     -- private note, e.g. "teammates 2025"
  hidden_from_routing boolean not null default false,   -- user control
  source text not null check (source in ('manual','import','intro_completed','community')),
  updated_at timestamptz not null default now(),
  primary key (rater_id, ratee_id), check (rater_id <> ratee_id)
);
create index on app.relationship_edges (ratee_id);
-- An edge "counts" for routing only if BOTH directions exist (mutual acknowledgement)
-- or one side exists and both share an active community. Decided in §6.

-- ---------- introductions ----------
create table app.intro_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references app.profiles,
  target_id    uuid not null references app.profiles,
  route        uuid[] not null,             -- intermediaries in order, snapshotted
  current_hop  smallint not null default 0,
  message      text not null check (char_length(message) <= 2000),
  status text not null check (status in
    ('pending','forwarded','completed','declined','expired','cancelled')),
  price        integer not null check (price >= 0),
  funding_account uuid not null,            -- personal or institutional karma account
  community_id uuid references app.communities,  -- attribution
  economy_version int not null,             -- which config priced it
  idempotency_key text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index on app.intro_requests (requester_id, status);
create index on app.intro_requests using gin (route);
create index on app.intro_requests (expires_at) where status in ('pending','forwarded');
create table app.intro_events (                -- append-only audit trail
  id bigint generated always as identity primary key,
  intro_id uuid not null references app.intro_requests,
  actor_id uuid, kind text not null, detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);

-- ---------- karma: double-entry ledger ----------
create table app.karma_accounts (
  id uuid primary key default gen_random_uuid(),
  owner_kind text not null check (owner_kind in ('user','organization','community','escrow','system')),
  owner_id uuid,                           -- null for system/escrow singletons
  unique (owner_kind, owner_id)
);
create table app.karma_txns (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in
    ('grant','earn_intro','earn_help','hold','release_refund','settle','adjustment')),
  idempotency_key text not null unique,    -- e.g. 'settle:<intro_id>' → no double reward
  intro_id uuid references app.intro_requests,
  community_id uuid references app.communities,
  economy_version int not null,
  created_by uuid, reason text,
  created_at timestamptz not null default now()
);
create table app.karma_entries (           -- append-only; no UPDATE/DELETE for anyone
  id bigint generated always as identity primary key,
  txn_id uuid not null references app.karma_txns,
  account_id uuid not null references app.karma_accounts,
  amount integer not null check (amount <> 0),
  counts_as_earned boolean not null default false   -- feeds public lifetime karma
);
create index on app.karma_entries (account_id);
-- Constraint trigger (deferrable, initially deferred): sum(amount) per txn_id = 0.
-- Posting function locks the debited account (SELECT … FOR UPDATE on karma_accounts)
-- and rejects if balance would go < 0 for user accounts → no double spending.
create materialized view app.karma_lifetime as     -- public; refreshed by trigger/cron
  select a.owner_id as user_id, sum(e.amount) as lifetime_earned
  from app.karma_entries e join app.karma_accounts a on a.id = e.account_id
  where a.owner_kind = 'user' and e.counts_as_earned and e.amount > 0
  group by a.owner_id;

-- ---------- configuration (no hardcoded economics) ----------
create table app.economy_config (
  version int primary key,
  effective_from timestamptz not null,
  params jsonb not null,                   -- validated by a CHECK function, see §7
  created_by uuid not null, note text
);
create table app.community_incentives (    -- per-community overrides
  community_id uuid references app.communities,
  version int references app.economy_config,
  params jsonb not null,
  primary key (community_id, version)
);
create table app.routing_config (
  version int primary key,
  effective_from timestamptz not null,
  weights jsonb not null,                  -- see §6.2
  created_by uuid not null, note text
);

-- ---------- notifications ----------
create table app.notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references app.profiles on delete cascade,
  kind text not null, payload jsonb not null, read_at timestamptz,
  created_at timestamptz not null default now()
);
create index on app.notifications (user_id, created_at desc);
```

### RLS / access matrix

| Data | Owner | Other members | Org admin | Anonymous | Server routing |
|---|---|---|---|---|---|
| `profiles` (public fields) | rw via RPC | read if `discoverable` or a shared community | read for org members | **none** | read |
| `profile_private` | rw | — | — | — | — |
| `relationship_edges` | rw (own `rater_id` rows) | **never** | **never** | — | read |
| `community_members` | read own; leave | read members of communities they belong to (subject to visibility) | read for org communities | — | read |
| `intro_requests` | requester, the intermediaries on the route and the target read the fields relevant to them | — | aggregates only | — | — |
| `karma_entries` / balance | read own account only | — | own org account | — | — |
| `karma_lifetime` | read | read | read | read via the public profile only if discoverable | read |
| `economy_config`, `routing_config` | read (transparency) | read | read | — | read |
| writes to all of the above | **only through SECURITY DEFINER RPCs** with `set search_path = ''` | | | | |

**Platform admin** (Pipeline staff) access works through a separate `app.staff` table
plus RPCs that log to `app.audit_log`. Staff cannot read relationship edges
except through an audited break-glass function.

---

## 5. Introduction workflow (state machine)

```
            request (hold: requester → escrow)
 [draft] ───────────────────────────────► pending ──(intermediary forwards)──► forwarded …
                                             │                                      │
                      decline / expire / cancel                         target accepts / meets
                                             ▼                                      ▼
                         declined | expired | cancelled                         completed
                     (release_refund: escrow → requester)       (settle: escrow → intermediaries
                                                                 + earn entries counts_as_earned)
```

- Every transition is an RPC: `intro_request`, `intro_forward`, `intro_decline`, `intro_complete`, `intro_cancel`.
  - Each takes an `idempotency_key`.
  - Each runs in one transaction that updates the request, appends an `intro_events` row and posts the ledger txn.
- **Expiry:** pg_cron calls `intro_expire_due()` every 5 minutes. It uses `FOR UPDATE SKIP LOCKED`.
- **Silent declines:** the requester sees "not available right now" and the refund, never who declined.
- **Completion needs confirmation** from the target, or the intermediary plus the target. One party cannot mint karma alone.
- **Retries** after a decline or expiry are allowed, with a cooldown per (requester, target) pair from config.

---

## 6. Route finding

### 6.1 What gets recommended
The owner asked for "the most appropriate route, not the shortest or the one through the
highest-karma person". Each candidate route gets an **estimated success likelihood**
built from the factors the owner listed. The ranking is primarily by that estimate,
with a bounded karma term.

### 6.2 Scoring

For a route `You → m1 → … → mk → Target`:

| Factor | Per hop or per route | Source | Default weight (configurable) |
|---|---|---|---|
| Comfort (asker's comfort asking the next person) | per hop, required | `relationship_edges.comfort` (private) | high |
| Relationship strength | per hop | closeness + mutual edge + shared communities | high |
| Trust | per hop | verified shared org or community, completed intros between the pair | medium |
| Number of intermediaries | route | k | penalty per hop |
| Historical helpfulness | per intermediary | intro completion rate and response time (smoothed with a Bayesian prior so new users aren't punished) | medium |
| Lifetime karma earned | per intermediary | `karma_lifetime`, **log-scaled and capped** | low |
| Estimated success likelihood | route | product of per-hop forward probabilities | used for ranking |

```
hop_p(u→v)  = σ( w_c·comfort(u,v) + w_s·strength(u,v) + w_t·trust(u,v)
                 + w_h·helpfulness(v) + w_k·min(cap, log1p(lifetime_karma(v))) + b )
route_p     = Π hop_p  ×  (1 − hop_penalty)^(k−1)
score       = route_p
```

**Guardrails** so that karma never overrides strength, trust or comfort:
- `w_k` is bounded in `routing_config` validation, so the karma term can move `hop_p` by at most ±0.05.
- A hop with comfort below a floor (default "Not comfortable"), or a hidden edge, is **excluded**, never rescued by karma.
- The first hop uses **your** comfort. Later hops use the intermediary's own private comfort toward the next person. If that is unknown, they use strength-only with a penalty; the demo's "unknown = 5/100 but allowed" rule is replaced.
- **Diversity:** alternates must differ in their first intermediary, or share at most 50% of their nodes (Maps-style genuinely different routes).
- The UI shows qualitative reasons ("Priya is comfortable asking Richard · both at Meridian"), never numbers about people.

### 6.3 What-if comfort (preserving the demo experience)
`find_routes(target, comfort_overrides jsonb default null)`. The caller may override only
**their own** outgoing comfort values. The function recomputes and returns routes
without saving anything. The comfort dial calls it as you drag, debounced, and
"Save" persists the change through `relationship_set_comfort`.

### 6.4 Algorithm and scale
- **v1 (PL/pgSQL or SQL):**
  - bidirectional bounded search (≤ 3 intermediaries) over the eligible-edge set;
  - forward from You for 2 hops, backward from the target for 2 hops, meeting in the middle;
  - then Yen-style k-best (k = 5) with the diversity filter;
  - the cost is `−ln(hop_p)`, so the shortest path equals the most likely route.
- **Indexes:** `relationship_edges(rater_id)` (the PK) and `(ratee_id)`, `community_members(user_id)`.
- **Degree caps:** take the top 200 edges per node by `hop_p` during expansion.
- **Projected performance:** fine to about 10k users (on the order of 22k nodes touched per side).
- **At about 100k users:**
  - materialise each user's top-N 2-hop frontier (refreshed incrementally on edge changes);
  - or move `find_routes` to a small stateless worker (Edge Function or container) that holds the eligible-edge graph in memory and is called by the RPC through pg_net or HTTP.
  - The contract (inputs, outputs, privacy) stays the same.
- **Tests:**
  - correctness on hand-built graphs (cycles, ties, disconnected, hidden edges, the comfort floor, karma bound);
  - property tests (no route revisits a node; every hop is eligible);
  - a 10k synthetic-user benchmark (p95 target < 300 ms).

---

## 7. Configurable economics (no hardcoding)

`economy_config.params`, validated by a CHECK function. These are **initial placeholders,
to be tuned by user testing**:

```json
{
  "currency": "karma",
  "intro_price": { "per_intermediary": 25, "new_conversation": 10, "min": 0, "max": 500 },
  "rewards": { "intro_completed_split": "equal", "answer_helpful": 10, "referral_joined": 0 },
  "refund": { "on_decline": 1.0, "on_expire": 1.0, "on_cancel_before_forward": 1.0 },
  "expiry_hours": { "per_hop": 72 },
  "retry_cooldown_hours": 168,
  "signup_grant": 50,
  "expiration": null,
  "monetary": { "enabled": false, "usd_per_karma": null, "revenue_share_intermediary": null, "revenue_share_platform": null },
  "institutional": { "can_fund_member_requests": true, "credits_personal_wallets": false }
}
```

- `community_incentives` can override rewards and prices per community, for example "double karma for alumni intros this month".
- Every txn records `economy_version`, so history stays auditable after the config changes.
- Monetary conversion and revenue sharing are **disabled** until there is a legal and finance review. Paying users for introductions has regulatory and tax implications.

---

## 8. Anti-manipulation and integrity

- **No double rewards:** a unique `idempotency_key` per txn (`settle:<intro_id>`, `refund:<intro_id>`).
- **No double spending:** row lock on the debited account; balance ≥ 0 check inside the posting function; the hold happens at request time.
- **No self-dealing:**
  - the requester cannot be an intermediary or the target;
  - completion needs the target's confirmation;
  - rings (A↔B repeatedly) are rate-limited by config and flagged by an audit query.
- **Server-verified earning only.** There are no client-claimed events; the experiment's farmable "opened link" credit is not carried over.
- **Append-only ledger:** no UPDATE or DELETE grants; corrections are `adjustment` txns with a reason and actor.
- **Reconciliation:** a nightly job asserts Σ entries = 0 overall and that escrow balance = the sum of open holds, and alerts on any mismatch.
- **Rate limits:** a per-user limit on intro requests and relationship writes, and a per-IP limit on anonymous endpoints. They fail closed.
- **Audit:** `intro_events`, `karma_txns` and `audit_log` together give a full trail for any balance.

---

## 9. Privacy and user control (product requirements)

- Profiles are not discoverable by default; users opt in per community.
- Edges and comfort are visible only to their author and to the routing function.
- Users can hide any relationship from routing, opt out of being routable per community, and leave any community.
- Users can export their data (JSON) and delete their account. Deletion cascades and scrubs intro messages, keeping anonymised ledger rows for integrity.
- Enterprise and university admins see aggregates only (minimum group size 5).
- Research-experiment participants are invited, never imported. They can join with consent, and their experiment data stays in the experiment project.

---

## 10. Infrastructure requirements (to approve before creation)

| Resource | Purpose | Notes |
|---|---|---|
| Supabase project **Pipeline V1** | Commercial production | **Pro tier** recommended: daily backups, PITR add-on later, no pausing, custom SMTP. Created only when §11 step 7 is approved. |
| **Pipeline V1 staging** | Development and preview | Either a second project ("Pipeline V1 Staging", Free tier is fine) or a Supabase **branch** of Pipeline V1 (Pro feature). **Recommendation:** a separate free project now, so staging exists before production. Synthetic data only. **Never** point staging or previews at Pipeline Experiment. |
| Supabase Auth config (both) | Email OTP or magic link, PKCE, confirm email ON, anonymous OFF, redirect allowlist = exact domains only, Turnstile CAPTCHA, leaked-password protection | Same checklist as `docs/SECURITY_REVIEW.md`. |
| Extensions | `citext`, `pg_cron`, `pg_net` (later), `pgcrypto` | All available on Supabase. |
| SMTP provider | Auth and notification email from `@pipeline-networking.com` | Resend, Postmark or SES. Needs SPF, DKIM and DMARC DNS records. |
| Vercel project `pipeline-web` | `apps/web` | Preview deployments use the **Pipeline V1 staging** env vars only. Production env vars are added at launch. Deployment Protection is on for previews. |
| Cloudflare Turnstile site | Signup and anonymous endpoints | Already used by the experiment; a new site key. |
| Error monitoring | Sentry (or similar) for the frontend and Edge Functions | PII scrubbing on. |
| GitHub | CI (added on this branch), branch protection on `main`, required checks | Owner enables branch protection in repo settings. |
| Migrations | Supabase CLI migrations under `apps/web/supabase/migrations`, tested in CI with PGlite or Postgres | Applied to staging by CI or by hand; to production only with owner approval. |

---

## 11. Rollout plan (each step needs approval)

1. **Approve this document** and the framework choice (A or B).
2. Scaffold `apps/web`, inside the existing repo with no change to the other apps' folders, plus a **local-only** database: migrations run in PGlite or local Postgres in CI. **No cloud resources.**
3. Implement and test the ledger RPCs, the intro state machine and `find_routes` locally, with concurrency tests, RLS denial tests and the routing benchmark.
4. **Approval needed:** create **Pipeline V1 Staging** (Supabase) and the `pipeline-web` Vercel project with preview deployments only.
5. Port the demo's interaction model into `apps/web` and apply DESIGN.md.
6. Closed beta on a beta subdomain with one community.
7. **Approval needed:** create **Pipeline V1** (production), then later move `pipeline-networking.com` (§2).

## 12. Open questions for the owner

*Answered 2026-12-07; see `docs/V1_API_CONTRACT.md` §0. Kept for history.*

1. Framework: A (Vite + prerender, recommended) or B (Next.js)?
2. Edge eligibility: must relationships be **mutual** (both people acknowledge) to be routable, or is one-sided plus a shared community enough?
3. Who confirms completion: the target only, or the intermediary plus the target?
4. Sign-in methods at launch: email OTP only, or also Google and Microsoft (SSO for enterprises later)?
5. Is enterprise karma a separate currency, or the same karma funded by org accounts? (The proposal assumes the same karma.)
6. Should intermediaries see the requester's message before accepting, or only a summary?
