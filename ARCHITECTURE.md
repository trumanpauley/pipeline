# Pipeline — Architecture

Last updated: 2026-12-07 (initial technical assessment). This file describes the
system **as it is**, then the **target architecture** for the production product.
Statements marked *(assumption)* could not be verified from the repository: there
was no access to the Supabase dashboard, Vercel, or the live sites.

---

## 1. System overview

Pipeline is one repository (`trumanpauley/pipeline`) holding **five independent
front-ends**. No two of them share code or a build. Each deploys as its own Vercel project.

| App | Path | Stack | Backend | Purpose | Domain |
|---|---|---|---|---|---|
| Landing | `landing/` | Static HTML/CSS/vanilla JS, no build | Supabase (project ref in `landing/config.js`) via REST + RPC | Marketing, waitlist, Pipeline Challenge leaderboard, group requests | pipeline-networking.com |
| Product demo | `demo/` | Vite 5, React 18, TS (strict) | **None.** Fully synthetic, in-memory | Investor/user demo of the future product: search, routes, comfort, karma, intros, University and Enterprise modes | demo.pipeline-networking.com |
| Experiment | `experiment/` | Vite 5, React 18, TS, supabase-js, Vercel functions (`api/`) | Supabase: ~21 tables, ~170 functions, 24 migrations | The live referral experiment (~160 participants, real personal data) plus admin console | experiments.pipeline-networking.com |
| Events | `events/` | Vite 7, React 19, TS 5.9, react-router 7 | Designed for a separate project, but **none exists** (owner, 2026-12-07). No live database. | Invite-only event RSVP with two-invite referral chains (≤400 guests) | unknown *(not referenced anywhere)* |
| Beta 1.1 | repo root (`index.html`, `app.js`, `styles.css`, `supabase/`) | Vanilla JS, CDN scripts | Designed for Supabase (`supabase/migrations/001–002`). A **local** prototype with no real data (owner). | Original prototype: auth, profiles, resume parsing, groups, "Grid" | unknown; no Vercel config in repo *(likely retired)* |

`supabase/migrations/003_landing_waitlist.sql` sits in the root folder but belongs
to the **landing** site.

Design exploration that is not on `main`: `origin/design-lab` (unrelated history)
contains three Oct–Nov 2026 interface concepts (Grid-first, Discovery-first,
Pipeline-first). "Pipeline-first" became `demo/`.

---

## 2. Frontend architecture (current)

### demo/
- **Routing:** a small History-API router (`src/lib/router.tsx`). Routes are `/` and `/pipelines/:id`.
- **State:** one React context (`src/lib/store.tsx`). Karma state is a list of transactions and requests, and every number is derived by `derive()`. There is no persistence; "Reset demo" restores the seed.
- **Mode:** `src/lib/mode.ts` reads `?mode=` or localStorage once at load and exports the constant `ENTERPRISE`. Data modules branch on it at import time, and switching mode reloads the page. There are 104 `ENTERPRISE ?` ternaries across 20 files (debt).
- **Data:** `src/data/*` holds 51 fictional people, 6+7 Pipelines, the tie lists, the seeded ledger, and the scripted enterprise routes.
- **UI:**
  - bottom-sheet overlays (`components/bits.tsx` `Sheet`);
  - a pure-SVG network graph (`NetworkGraph.tsx`);
  - a circular comfort dial;
  - a guided tour (`lib/tour.tsx`).
  - Icons come from lucide-react through one wrapper. CSS is one global `styles.css` with custom properties.
- **Build:** one 323 kB JS chunk (99 kB gzip).

### experiment/
- **Routing:** a hand-written router (`src/lib/router.ts`). Hash mode is used for the offline demo build.
  - `/join/:token`, `/i/:token`, `/:slug/:token` → InvitePage
  - `/:slug` → ExperimentPage
  - `/admin` → AdminPage
  - anything else → HomePage
- **Data access:** all through `rpc()` in `src/lib/api.ts` (~70 RPCs). There are no direct table writes. Realtime listens on `invitations`, and one Storage upload handles preview images.
- **Vercel functions:** `api/page.js` injects per-experiment Open Graph tags into `index.html`, and `api/og.js` renders preview PNGs with `@vercel/og`. Both use only the publishable key.
- **Build:** one 591 kB JS chunk. The admin UI is bundled for every participant (no code splitting).
- **Offline demo mode:** `VITE_DEMO_LOCAL=1` swaps Supabase for an in-browser PGlite backend (`src/demo/localBackend.ts`).

### events/
- React 19 SPA. Email one-time-code (OTP) auth. All writes go through SECURITY DEFINER RPCs.

### landing/
- A static page with five scripts: a canvas animation, the waitlist form, the challenge leaderboard, and the group-request dialog. Fonts come from Google Fonts.

---

## 3. Backend architecture (current)

All backends are **Supabase** (Postgres + Auth + PostgREST + Realtime + Storage).
Hosting is **Vercel**. There are no other servers.

### Supabase projects *(partly assumption)*
- **Project A** is the ref in `landing/config.js`. Landing calls `pipeline_challenge_leaderboard` and
  `submit_group_request`, which are created by *experiment* migrations 023 and 025. Landing and
  experiment therefore almost certainly share this project. `landing/CHALLENGE.md`
  asks for this to be confirmed.
- **Owner-confirmed (2026-12-07):** project A, **Pipeline Experiment**, is the *only* Supabase project. Events and Beta 1.1 have no database.
  - Still to check: that Beta 1.1's schema was never pasted into Pipeline Experiment (`docs/SECURITY_REVIEW.md` §1a).
  - The commercial app will use a new project, **Pipeline V1**.
  - PitchIQ uses a separate, unrelated Supabase account.

### Experiment database (project A)

**Tables:**
- `participants`: holds `parent_id` and `depth`, which form the referral tree.
- `invitations`: holds the token, kind, status, opened/accepted fields, broadcast parent and claimed-by.
- `classifications`, `classification_events`, `relationship_ratings`: relationship strength, methods A–D.
- `abc_responses`, `abc_v2_responses`: survey responses.
- `experiments`: about 40 configuration columns per experiment.
- `experiment_settings`: key → jsonb, including `hash_salt`.
- `admins`.
- `waitlist`, `landing_waitlist`, `community_signups`.
- `experiment_feedback`, `feedback`, `group_requests`.
- `invitation_events`, `rate_events`.
- `moderation_terms`, `moderation_actions`.

**Views:** `connections` and `relationship_strength` (security_invoker, revoked from API roles).

**Security pattern (worth keeping):**
- RLS is on for every table, with SELECT-only policies: own rows or `is_admin()`.
- There are no write grants to API roles. All writes go through SECURITY DEFINER functions with a pinned `search_path` and explicit revoke/grant blocks.
- IP and device identifiers are hashed with a salt.

**Migration style:**
- Strictly additive. Behaviour changes by renaming the old function to `px_<fn>_vNN` and wrapping it. There are 52 such layers; `get_my_state` is 8 deep. This is hard to read and reason about.
- `supabase/setup.sql` is generated by `scripts/build-setup-sql.sh`. Regenerated 2026-12-07 with 023–025; CI runs `--check`. It is for fresh projects only and must never be run in production (it resets the 023 allowlist).
- **022 is missing on `main`.** It lives on the unmerged `feature/group-competition` branch.

### Events database (project B)
- Seven `event_*` tables, RLS select-only, all writes through RPCs with `search_path=''`.
- Execute rights are revoked on its own 21 functions, then re-granted selectively. Since 2026-12-07 the file runs in one transaction and aborts if experiment/landing tables exist; a test proves the grants are unchanged.
- Its DB test harness (`supabase/tests/run.sh`) runs on local Postgres and covers concurrency races.

### Beta 1.1 database
- **Tables:** profiles, profile_entries, groups, group_memberships, follows, acquaintances, opportunities and saved_opportunities.
- **Storage:** a private `profile-photos` bucket.
- **Weakness:** the `public_profiles` view is granted to `anon`, and `is_public` defaults to true.

---

## 4. Authentication (current)

| App | Method | Notes |
|---|---|---|
| Experiment | Supabase **anonymous sign-in**, optional email OTP, optional phone auth (`VITE_PHONE_AUTH`) | Implicit flow; session in localStorage. Admin = `auth.users.email` matched against the `admins` table (`is_admin()`, which does not check `email_confirmed_at`). `/admin` route itself is unprotected; every admin RPC calls `px_require_admin()` (verified: all 30 refuse non-admins). |
| Events | Email 6-digit OTP | Hosts are matched by verified email (`event_verified_email()` checks `email_confirmed_at`). Safe **only if** "Confirm email" is required and password signup is disabled in the project. |
| Landing | None (anon key) | Anonymous inserts and RPC calls only. |
| Beta 1.1 | Email + password | Username uniqueness, password reset, onboarding modal. |
| Demo | None | Synthetic data. |

---

## 5. Deployment infrastructure (current)

- Each app is a **separate Vercel project** with Root Directory set to its folder (per the READMEs). Vercel settings are not visible from here.
- `experiment/scripts/vercel-build.sh` is the build entry point. `PIPELINE_DEMO` switches to the offline demo build.
- Security headers (on the dev branch, 2026-12-07; live after merge): every app sends nosniff, Referrer-Policy, Permissions-Policy and HSTS, plus a **report-only** CSP. X-Frame-Options is DENY everywhere except the demo. See `docs/SECURITY_HEADERS.md`.
- **CI:** `.github/workflows/ci.yml` (added 2026-12-07) runs every app's typecheck, tests and build, plus the experiment e2e suite against Postgres 16. It never deploys.
- Environment variables are listed in each app's `.env.example` and in `experiment/README.md`. Never commit values.

---

## 6. Connection-routing algorithm

### Current (demo, synthetic)
`routesTo(target)` in `demo/src/data/graph.ts:147-165`:
1. It lists the direct tie plus **every 2-hop path** You → mid → target. **Only if none exist**, it lists every 3-hop path. Nothing beyond 3 hops is found.
2. Hop quality = `0.58·comfort/100 + 0.14·tie/5 + 0.12·min(1, sharedPipelines/2)`.
   - Comfort is the user's own private rating, or `simulatedComfort` for other people's edges. An unknown comfort counts as 5/100.
3. Path score = `0.5·weakestHop + 0.5·meanHop + 0.14·introHistory − 0.1·(hops−2)`.
4. All candidates are returned, sorted. The top one is the recommended route and the rest are the alternates.
5. In Enterprise mode, searching for the Meridian CFO returns 3 **scripted** routes (`ENT_ROUTES`), scored partly by the intermediaries' lifetime karma.

The demo has no separate trust term. Karma influences ranking only through intro history, or through lifetime karma in enterprise mode.

### Target (production) — proposal for approval
- **Where it runs: on the server.** It must run server-side, in a Postgres function or an Edge Function. Other people's comfort ratings are private, so they must never be shipped to a client.
- **Graph model:** a directed edge (u→v) exists when u has a confirmed relationship with v, or when they share a community (weaker, typed edge).
- **Edge cost:** `cost = −ln(quality)`, so the cheapest path maximises the product of hop qualities.
  - `quality = f(comfort of the person asked to make the intro, mutual strength, shared-community overlap, responsiveness/contribution history)`.
  - Use comfort of the requester only for the first hop. Use the intermediary's own (private) comfort for the hop they would forward.
- **Search:**
  - a bidirectional bounded-depth search (max 3 intermediaries, i.e. 4 hops);
  - for alternates, Yen's k-shortest loopless paths (k≈3–5) with a diversity penalty, so the alternates don't all go through the same person ("Maps-style" alternate routes).
- **Privacy gates:** a person appears as an intermediary only if they opted into being routable for that community, and never through edges the viewer cannot know about. The route reveals only the intermediaries' public profile fields.
- **Karma in ranking:** use a *responsiveness/contribution* signal with diminishing returns (log-scaled, capped weight). This avoids a rich-get-richer loop. It is an open product decision (see PROJECT_STATUS.md).
- **Caching:** cache each user's 2-hop neighbourhood (materialised and refreshed when edges change), then meet in the middle against the target's 2-hop neighbourhood.

### Scalability estimates
Assumptions: average degree d ≈ 150 relationship and community edges per user, power-law degree distribution, and one indexed `edges(src, dst)` table.

| Users | Edges (directed) | Expected behaviour |
|---|---|---|
| 1,000 | ~150k | Anything works, including the demo's enumeration. Single Postgres, plain recursive CTE < 50 ms. |
| 10,000 | ~1.5M | Bidirectional 2+2 search touches ~d² ≈ 22k nodes per side. Fine in Postgres with covering indexes, ~50–200 ms. The naïve 3-hop enumeration (~d³ ≈ 3.4M paths) is not. |
| 100,000 | ~15M | Hub nodes (degree in the thousands) dominate. Needs degree-capped expansion, precomputed 2-hop neighbourhoods (materialised, incremental) or an in-memory graph service (e.g. a small Rust/Go or Node worker, or Postgres + pgRouting / Apache AGE evaluated then). Route queries should be cached per (viewer, target) with invalidation on edge change. |

Other current bottlenecks (experiment):
- `get_my_state` runs global counts on every home load.
- The admin tree returns every node in one JSON payload.
- The anonymous leaderboard does full scans with no caching.
- Several foreign keys have no index: `classifications.rater_id`, `invitations.accepted_by`, `relationship_ratings.ratee_id`, and others; see PROJECT_STATUS.md.
- `invitation_events` grows without bound.

---

## 7. Relationship strength and trust scoring

**Current data (experiment, real):**
- `classifications`: methods A–D, stored as text with a `question_version`. D is a 0–100 circular slider.
- `relationship_ratings`: directional (rater→ratee) closeness 1–5 and comfort 1–5.
- `abc_v2_responses`: connection_strength 0–100, plus wording and question order.
- `px_strength_score()`: normalises the methods to 0–1.

**Demo model:**
- Private, **directional comfort** from 0 to 100. It is shown only as 5 word bands and never as a number. Skip and unknown are distinct, and a skip never overwrites a real answer.

**Target model (proposal):**
- `relationship_edges(rater_id, ratee_id, comfort smallint 0–100 null, closeness, source, updated_at)`. This is directional and private to the rater, readable only by the rater and by server-side routing.
- **Trust** is separate from comfort. It is a derived, explainable score from verified shared communities, completed intros between the parties, and contribution history. It is shown to users only as qualitative reasons ("Both in Harvard Baseball · introduced 3 people this term"), never as a numeric rating of a person.
- Keep the experiment's best practices: store the wording and version shown, and never coerce NULL to 0.

---

## 8. Karma accounting and transaction integrity

**Current:**
- **Experiment.** Karma has no table; it is derived from counts in two places that disagree:
  - client-side in `experiment/src/lib/karma.ts`, which omits referrals;
  - server-side in the community totals, migration 023.
  - The "opened link" credit can be farmed from another browser.
- **Demo.** An append-only list of transfers, with balances derived. Escrow is derived from pending requests, and refunds flip a status rather than writing an entry. It is **not** double-entry: the seed data leaves 18 people with negative raw balances, hidden by `max(0)`, and `earn()` does not check balances.

**Target (proposal): a double-entry ledger in Postgres.**
- **Tables:**
  - `karma_accounts(id, owner_type user|institution|escrow|system, owner_id)`;
  - `karma_entries(id, txn_id, account_id, amount, created_at)`, append-only, no UPDATE or DELETE grants;
  - `karma_txns(id, kind, idempotency_key unique, intro_request_id, pipeline_id, created_by, created_at)`.
- **Invariants:**
  - The entries of every transaction sum to 0, enforced by a deferred constraint trigger.
  - User accounts can never go negative, enforced in the posting function under `SELECT … FOR UPDATE`.
- **Intro lifecycle:**
  - *request* = post requester → escrow (hold);
  - *complete* = escrow → intermediaries (split);
  - *decline / expire / cancel* = escrow → requester (refund).
  - Expiry runs on a schedule (pg_cron).
  - Every transition is a SECURITY DEFINER RPC with an idempotency key.
- **Two numbers:**
  - Lifetime karma earned = the sum of credits to the user's account from "earn" kinds. It never decreases and is **public**.
  - Spendable balance = the account balance. It is **private**: RLS lets only the owner read their account.
- **Institutional karma:** institution and enterprise allocations live in institution accounts. They fund requests but never flow into personal wallets as spendable balance.
- **Pipeline attribution:** each contribution is attributed to exactly one Pipeline (community).
- **Anti-abuse:** earning events must be server-verified (both parties confirm). The farmable "opened" credit is not carried over.

---

## 9. Security and privacy architecture

Principles for the production product:
1. **Deny by default.** RLS on every table. No direct table writes from clients; all writes go through SECURITY DEFINER RPCs with `set search_path = ''` and explicit grants. This continues the experiment's proven pattern.
2. **Private by default.**
   - Relationship and comfort data is visible only to its author.
   - Communities control member visibility.
   - Profiles are not visible to `anon`.
   - Spendable karma is owner-only.
3. **User control.** Users can hide any relationship from routing, leave any community, decline intros without the requester seeing why, and fully export or delete their data. Deletion must also scrub denormalised copies; the experiment currently leaves inviter names in `abc_v2_responses`.
4. **Low social friction.** Declines are silent: the requester sees "not available right now" plus a refund. Nobody can see who rated whom.
5. **Secrets.**
   - Browser code uses only the publishable/anon key.
   - The service-role key is used only in server code (Vercel functions or Edge Functions) and never committed.
   - The events client already refuses secret keys (`events/src/lib/supabase.ts`); reuse that guard everywhere.
6. **Headers.** Add a CSP, HSTS, nosniff, Referrer-Policy and frame-ancestors to every Vercel project.
7. **Abuse.**
   - Per-IP and per-user rate limits that fail closed. Trust only the `cf-connecting-ip` / Vercel-provided header, not a client `x-forwarded-for`.
   - Captcha (Turnstile is already wired) on anonymous write endpoints.
8. **Environment separation.** Separate Supabase projects for production experiment data, product staging and product production. **The experiment's real data never shares a project with new product development.**

---

## 10. Target architecture (recommendation, pending approval)

> **Status (milestone 3, 2026-12-07):** the target is partly built **locally**. `apps/web/`
> is the first app in the `apps/*` layout (no existing folder moved). Its database lives in
> `apps/web/supabase/` (schemas `app` + `api`, ledger, intros, routing; 347 SQL assertions)
> and implements `docs/V1_API_CONTRACT.md`. The web app talks to it only through
> `apps/web/src/api/PipelineApi.ts`; today it runs on an in-memory local backend because the
> Pipeline V1 Supabase project does not exist. CI runs both. The `packages/*` extraction has
> not started: shared pieces were copied from `demo/` rather than shared.
>
> **Milestone 4 (2026-12-07):** the database is at contract v0.3 (12 migrations, 758 SQL
> assertions). The web app picks a backend at build time with `VITE_BACKEND`:
> - `supabase`: the real adapter (`supabaseApi.ts`). The only mode a production build accepts.
> - `sql-preview`: PGlite (Postgres compiled to WebAssembly) runs every V1 migration and the
>   synthetic seed **in the browser**, behind a small Supabase stub; "Act as" switches synthetic
>   identities; data persists in IndexedDB. Same SQL as production, so the preview tests the real
>   routing, ledger and RLS-equivalent RPC checks.
> - `local`: the in-memory TypeScript backend, kept for fast unit tests and as the parity reference.
>
> Guard (`src/api/backendMode.ts`, enforced in `vite.config.ts`): a synthetic backend needs
> `VITE_ALLOW_SYNTHETIC=1`, always shows a "Synthetic preview" notice, and `vite build` fails if
> `VERCEL_ENV=production` with any backend other than `supabase`. Parity tests check that the
> TypeScript routing and the SQL return the same routes and ledger outcomes.

- **Keep:** Supabase (Postgres, Auth, RLS, RPC), Vercel, React + TypeScript + Vite. The team already uses this stack and it can carry Pipeline to roughly 100k users with the routing caveats above. A rewrite to another stack is not justified.
- **Monorepo:** turn the repository into npm workspaces:
  - `apps/landing`, `apps/demo`, `apps/experiment`, `apps/events`, and a new `apps/web` (the production product);
  - `packages/brand` (tokens, logo assets, generated by `landing/tools/build_brand.py`);
  - `packages/ui` (Sheet, Button, KarmaMark, ComfortDial, NetworkGraph — extracted from `demo/`);
  - `packages/supabase` (client factory with env validation and the secret-key guard);
  - `packages/core` (routing scorer, karma rules, shared types, pure and unit-tested).
  - Moving folders changes the Vercel Root Directory settings, so **do it only with owner approval** and coordinate it with Vercel.
- **Production app:** `apps/web` grows out of the `demo/` interaction model, which is the most mature product expression. It runs against a **new** Supabase project with a clean baseline schema (profiles, communities, memberships, relationship_edges, intro_requests, karma ledger, notifications). The experiment's migration onion is not ported.
- **CI:** GitHub Actions running typecheck, unit tests, the experiment PGlite/e2e suites, the events DB tests, and a Playwright smoke test at mobile and desktop sizes.
- Keep the Beta 1.1 code frozen (no repair work) and salvage the resume parser and RLS patterns when needed. **Archive** stale branches.
