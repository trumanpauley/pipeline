# Pipeline — Project Status

**Last updated:** 2026-12-07 · **Milestone 4:** Pipeline V1 commercial beta readiness: full user journey, v0.3 backend (deletion, export, notifications, moderation, org admin, corrections), a synthetic preview that runs the real SQL in the browser, deployment guide. Nothing deployed.
**Working branch:** `claude/intelligent-feynman-pign49` (from `main` @ 278f460). **Not merged.** Review PRs: see §10 (owner approved preparing separate PRs on 2026-12-07; merging still needs approval).
Nothing on this branch is live: merging to `main` deploys every Vercel project, which needs owner approval.

Update this file after every major milestone. Future sessions start here.
Legend: **[V]** verified in code, tests or a browser · **[A]** assumption (no access to the live sites, Supabase or Vercel).

---

## 1. What exists today

| Surface | State | Real data? | Tests (all pass on this branch) |
|---|---|---|---|
| `landing/` (pipeline-networking.com) | Live *[A]* | Yes: waitlist emails, group requests | 13 checks |
| `demo/` (demo.pipeline-networking.com) | Live *[A]*; investor-facing | No (synthetic by design) | 50 vitest tests, typecheck, build |
| `experiment/` (experiments.pipeline-networking.com) | Live research *[A]* | **Yes**: ~160 participants, relationships, referral tree | typecheck, fresh-install 26, **hardening 70 (+2 on real Postgres)**, abc-v2 77, karma-ack 58, pipeline-challenge 41, e2e 546, mobile |
| **`apps/web/` (Pipeline V1 web)** | **Local only.** Not deployed; no Vercel project (steps: `docs/V1_DEPLOYMENT.md`) | No. Backends: `supabase` (real; unused until the project exists), `sql-preview` (the real V1 SQL in PGlite in the browser, synthetic users, "Act as"), `local` (in-memory). A production build **refuses** synthetic backends. | 142 vitest (incl. PGlite SQL journey, contract and strict TS↔SQL parity), e2e journey in Chromium at 390/820/1440, typecheck, builds |
| **`apps/web/supabase/` (Pipeline V1 database, new)** | **Local only.** The Pipeline V1 Supabase project does **not** exist yet | No: synthetic seed | **758** SQL assertions, concurrency races (incl. delete vs confirm), 12 migrations with rollbacks + fingerprint, privilege snapshot (119 functions), perf p95 ≈ 76–89 ms at 10k users (local Postgres 16) |
| `events/` | **No database exists** (owner: Pipeline Experiment is the only Supabase project). Not in production use; a Vercel project may exist [?] | **No** | 8 unit tests; DB suite incl. privilege snapshot and wrong-project guard (**new**), races |
| Root Beta 1.1 | Legacy **local** prototype, **no real personal data** (owner). Keep for its reusable parts; no repair work. | **No** | manual only |

The commercial product's **foundations** exist locally (milestone 3): the database in `apps/web/supabase/` and the web app in `apps/web/`. Both implement `docs/V1_API_CONTRACT.md` (v0.2). Nothing is deployed, and no cloud resource was created.

**Demo, intentionally simulated (KEEP):** demo badge, outcome buttons, membership switch,
FundingInspector, tour, Reset, HelpSheet auto-confirm, University/Enterprise toggle, synthetic data.

**Demo, hardcoded logic to replace in production:**
- `simulatedComfort`;
- `UNI_TIES` / `ENT_TIES`;
- `ENT_ROUTES` / `SCRIPTED_TARGET`;
- the seeded ledger;
- `institutionOf`;
- the economy constants;
- `TOUR_TARGET`;
- the "Harvard" strings.

---

## 2. Repository, branches, infrastructure

- Full inventory, with verified and assumed labels and the owner's checklist: **`docs/INFRASTRUCTURE.md`**.
- **Verified:** landing uses the **same Supabase project as the experiment** ("pipeline-experiment", ref `pkvc…`, commit da775ba).
- **Owner-confirmed (2026-12-07):**
  - **Pipeline Experiment is the only Supabase project.**
  - Beta 1.1 is local with no real data.
  - The demo has no database.
  - PitchIQ is unrelated, in a separate account.
  - **Pipeline V1** is the planned commercial project.
- **Consequence:** events has no database dependency.
- **Still unknown:** whether Vercel projects exist for `events/` or the repo root, and whether Beta 1.1's schema was ever pasted into Pipeline Experiment. That is a one-line check: `docs/SECURITY_REVIEW.md` §1a.

**Branches not in `main`:**
- `feature/group-competition`: migration 022. Valuable, but it needs renumbering to 026, a rebase and a fresh-install test.
- `feature/dunster-broadcast`: superseded.
- `design-lab`: concepts and the original history.

There are 31 squash-merged branches, each patch-equivalent to a commit on `main` ([V] `git cherry`). **Do not delete them** (owner, 2026-12-07):
abc-v2, broadcast-links, broadcast-sender-name, claude/arc-on-invite, claude/demo-comfort,
claude/demo-hide-range, claude/demo-karma-economy, claude/demo-karma-ledger, claude/demo-pitch-karma,
claude/dreamy-shannon-3qzgco, claude/logo-i-arc, claude/pipeline-demo, claude/pipeline-events-mvp-3xlykk,
claude/pipeline-first-root, feature/animation-hold, feature/demo-lifetime-karma,
feature/enterprise-comfort-reroute, feature/enterprise-demo, feature/enterprise-demo-v2,
feature/hide-participant-counts, feature/invite-redesign, feature/karma-acknowledgment,
feature/karma-bolt-symbol, feature/karma-earned-card, feature/karma-in-profile-header,
feature/logo-scroll-group-requests, feature/pipeline-challenge, fix/enterprise-route-scroll,
landing-redesign, launch-page, launch-updates. The recovery tags to create first are proposed in `docs/REPO_RESTRUCTURE.md` §3.

**Agent worktrees:** `.claude/worktrees/` is now gitignored. Agents use it for isolated work. It can be deleted locally at any time.

---

## 3. Completed tasks

| Date | Task | Evidence |
|---|---|---|
| 12-07 | Phase 1 technical assessment; CLAUDE.md, DESIGN.md, ARCHITECTURE.md | milestone 1 |
| 12-07 | 8 reviewed project skills in `.claude/skills/` | `.claude/skills/README.md` |
| 12-07 | **Diff audit.** Of the 36,009 added lines, 34,000+ are verbatim vendored skill files (impeccable 21.6k, of which `live-browser.js` is 13.9k; vercel-react-best-practices 8.1k). No secrets, no node_modules, no lockfiles, no binaries. No app code was touched in milestone 1. | §8 |
| 12-07 | **Supabase security review** and step-by-step dashboard checklist, with read-only count-only SQL | `docs/SECURITY_REVIEW.md` |
| 12-07 | **Infrastructure inventory** | `docs/INFRASTRUCTURE.md` |
| 12-07 | **Events migration made safe**: transactional, aborts in the wrong project, revokes only its own 21 functions. Grants are byte-identical to before (snapshot diff). | `events/supabase/tests/*` |
| 12-07 | **setup.sql regenerated** (adds 023–025). The generator gained `--check`, and fixes a bug where 024's own `commit` ended the outer transaction early. Documented as fresh-projects-only. | `experiment/scripts/build-setup-sql.sh` |
| 12-07 | **Fresh-install test**: RLS on all 19 tables, pinned search_path, an exact anon allowlist of 9 RPCs, migrations ≡ setup.sql | `experiment/test/fresh-install.mjs` |
| 12-07 | **Experiment slider fixed.** The real cause was a keyboard/screen-reader focus style that painted the whole ring, so 6% read as 100%. Stored values, wording and events are unchanged. | commit 604a4a1 |
| 12-07 | **Demo comfort dial**: the same focus bug, fixed | commit 3f4348e |
| 12-07 | **Demo copy bug fixed** ("connect me through Richard" → "introducing me to Richard"; "their team"; no more "interested in undefined") | `introDraft.test.ts` |
| 12-07 | **Demo enterprise completion** no longer shows the allocation dropping twice (display only) | commit fb40f8a |
| 12-07 | **Demo accessibility**: Sheet focus trap, Esc and focus return; `--text-3` AA; 44px touch targets; one-line priced CTA; floating chrome no longer covers cards; Inter actually loaded (variable font, 48 kB) | before/after screenshots |
| 12-07 | **Landing `--faint` contrast** 3.36 → 5.3:1 | commit 90b7648 |
| 12-07 | **Security headers** on all apps. HSTS, nosniff and permissions are enforced. CSP is **report-only**. 0 CSP reports in local browser tests. | `docs/SECURITY_HEADERS.md` |
| 12-07 | **GitHub CI** for all five test areas | `.github/workflows/ci.yml` |
| 12-07 | **Proposals:** commercial architecture and schema; repo restructure and recovery points; reusable functionality | `docs/COMMERCIAL_ARCHITECTURE.md`, `docs/REPO_RESTRUCTURE.md` |
| 12-07 | **M3 · V1 API contract** (v0.1, then v0.2 after the DB build): the owner's decisions D1–D10, RPC names and shapes, error codes, scoring, ledger invariants. Both V1 halves build against it. | `docs/V1_API_CONTRACT.md` |
| 12-07 | **M3 · Experiment hardening migration 026 (NOT applied to production).** `is_admin()` requires a confirmed email; IP from platform headers only (last `x-forwarded-for` hop as fallback); rate limits fail closed with a shared unknown-IP bucket and an advisory lock; per-IP limit on `submit_group_request`; first rate limit on `landing_waitlist`; 10 FK indexes; CREATE on `public` revoked. Research instrument, data and leaderboard unchanged. | `experiment/supabase/migrations/026_security_hardening.sql`, rollback, `test/hardening.mjs`, `supabase/MIGRATION_026_RUNBOOK.md` |
| 12-07 | **M3 · Optional migration 027 (erasure scrub), needs owner approval.** When an inviter deletes their data, their first name is also removed from invitees' `abc_v2_responses` (name → "someone you know"); the invitee's row and answers stay. It rewrites stored research wording, so it is separate. Irreversible except from a backup. | `027_erasure_scrub.sql` |
| 12-07 | **M3 · Pipeline V1 database (local).** Schemas `app` (tables, unexposed) and `api` (28 SECURITY DEFINER RPCs, `search_path=''`, per-function grants). 23 tables, all RLS on with no client grants. Double-entry ledger (deferred zero-sum trigger, append-only, idempotency keys, ordered `FOR UPDATE`, `app.reconcile()`). Intro state machine with holds, refunds, target-only confirm, disputes. Consent-aware meet-in-the-middle routing (≤3 intermediaries, bounded karma term, diverse alternates, what-if overrides). Rollbacks; synthetic seed. Perf: 10k users / 300k edges, `routes_find` p50 48 ms, p95 70 ms. | `apps/web/supabase/README.md` |
| 12-07 | **M3 · Pipeline V1 web foundation (local).** Vite + React 18 + TS. Login (Google, email code), onboarding (profile → communities → private comfort and per-person route consent), search, map with Maps-style route options and comfort what-if, intro composer with funding choice, inbox views per D10, You page (lifetime karma public, balance private). `PipelineApi` interface with a Supabase adapter (unused until a project exists) and an in-memory local backend. "Local development backend · synthetic data" strip on every screen. | `apps/web/README.md`, `apps/web/docs/screenshots/` |
| 12-07 | **M3 · Demo alternate-route panel** in University and Enterprise: recommended + up to 2 alternates visible as a radio group; selection highlights the route on the map and drives the intro; hover previews; comfort reroute in both modes; strength dots removed; desktop three columns (results / map / panel). Tour and scripted scenario intact. | `demo/src/components/RouteOptions.tsx`, `demo/src/data/routeOptions.ts`, `demo/docs/screenshots/` |
| 12-07 | **M4 · Contract v0.3** with the owner's provisional product decisions P1–P8 | `docs/V1_API_CONTRACT.md` §7 (and its implementation notes) |
| 12-07 | **M4 · V1 database v0.3** (migrations 0007–0012): consent kept on comfort edits (P1); immediate consent revocation, with in-flight intros over a revoked unreached hop closed and refunded; stored onboarding completion; `closed` status so declines stay private (P6); intro history (P5); notifications with an inbox and unread count; join-request moderation; org admin views (aggregates only) and one policy per org (P8); auditable karma corrections that can lower lifetime, with shortfall recorded as private debt repaid from future earnings (P3/P4); account export; atomic account deletion with refunds, tombstone and a scan proving no personal strings remain; deduplicated route reasons; configurable diversity threshold; deterministic seed. | `apps/web/supabase/README.md`, `tests/sql/06–11` |
| 12-07 | **M4 · Synthetic preview on the real SQL.** `VITE_BACKEND=sql-preview` runs every migration + the seed in PGlite in the browser; "Act as" any synthetic person (sign-in page and Preview tools), create users, advance time, check the ledger, reset. Build guard: `VERCEL_ENV=production` with a synthetic backend fails the build. | `apps/web/src/api/pglite/`, `src/api/backendMode.ts` |
| 12-07 | **M4 · TS↔SQL parity.** The TypeScript routing/funding reference was corrected to match SQL (weights, unknown comfort, helpfulness prior, meet-in-the-middle search, tie-breaking); localApi and SQL now agree on 462/462 route pairs and on ledger outcomes and v0.3 behaviours. | `src/api/pglite/parity.test.ts` |
| 12-07 | **M4 · Complete user journey and design**: sign-up → profile → communities (pending states) → "I know them" with comfort and consent → search (people, companies, roles) → animated route discovery → alternates → request → forward / decline / accept → confirm → settle or refund; notification inbox, privacy and consent screen, intro history, moderation queue, org admin, export and delete, private debt; mobile route strip; deduplicated reasons; accessibility pass. Verified end to end in Chromium on the real SQL with three identities. | `apps/web/docs/screenshots/m4/`, `apps/web/docs/screenshots/preview/`, `apps/web/e2e/preview-journey.mjs` |
| 12-07 | **M4 · Deployment guide** (Vercel synthetic preview → V1 Staging → production) and `pipeline-experiment-dev` checklist | `docs/V1_DEPLOYMENT.md` |
| 12-07 | **M3 · CI** gains experiment hardening (PGlite + real-Postgres concurrency), V1 database and V1 web jobs | `.github/workflows/ci.yml` |

---

## 4. Findings

### P0 candidates. Each is resolved by an owner dashboard check (`docs/SECURITY_REVIEW.md` §1a and §2)

Everything that is still active concerns **Pipeline Experiment**. #3 and #4 are **downgraded to not active** after the owner's clarification: there is no Beta or events database. A new check is added (#6).

| # | Finding | Status |
|---|---|---|
| 1 | **Experiment `is_admin()` ignores email confirmation** (`experiment/supabase/migrations/001_experiment_schema.sql:137`). Reproduced in PGlite: an unconfirmed account on an admin email ran admin RPCs. | **Mitigated by the owner (2026-12-07):** the admin query showed 6 admin emails, 2 confirmed, 4 without accounts, 0 unconfirmed. The 4 were removed; only the owner's 2 confirmed accounts remain. **Code fix drafted in 026 (not applied).** "Confirm email" itself is not yet checked. |
| 2 | Redirect URL wildcards (e.g. `*.vercel.app`) together with the experiment's implicit flow could let an attacker steal sessions through genuine magic-link emails. | **Owner check §2.2 #7: not yet done** |
| 3 | Beta 1.1 `public_profiles` is readable by anonymous visitors. | **Not active.** Beta has no database (owner). See #6. |
| 4 | Events host takeover. | **Not active.** No events database exists. The migration now refuses to run in Pipeline Experiment. |
| 5 | The production leaderboard allowlist and migration 025 state; never re-run 023 or setup.sql in production. | **§2.4 query: not yet done** |
| 6 | **Is Beta 1.1's schema inside Pipeline Experiment?** | **Resolved (owner, 2026-12-07):** fingerprint `has_beta11_C=false`, `has_events_B=false`; `has_experiment_A=true`, `has_landing_A=true`. |
| 7 | Schema `public` CREATE privilege for anon/authenticated. Relevant because 155 of 156 functions pin `search_path=public`. | **§1a query: not yet done.** 026 revokes it either way (not applied). |

### P1 (remaining)
1. **Apply experiment migration 026 to production** (owner, with a backup first): follow `experiment/supabase/MIGRATION_026_RUNBOOK.md`. Run pre-checks 0a (2 of 2 admins confirmed) and 0b (recent `ip_hash` values exist, i.e. the IP header reaches Postgres). Decide on 027 separately.
2. **New experiment findings (M3, not fixed):** `open_invitation` called with a bot user-agent skips the rate limit and writes an `invitation_events` row each time; an invitee's name may survive in the inviter's `invitations.recipient_label` after the invitee deletes their data (unverified).
3. **Pipeline V1 on real Supabase (launch blockers):** everything so far ran on stock Postgres with a stub and in PGlite. Untested until V1 Staging exists: Supabase Auth (Google, email OTP, PKCE) and sessions; PostgREST exposing only `api`; whether `postgres` may delete `auth.users` rows (else use the Edge Function path in `apps/web/supabase/README.md`); a deleted user's JWT until expiry; pg_cron sweeps; the Security Advisor.
4. **Pipeline V1 launch blockers beyond that:** custom SMTP; enforced CSP (the preview needs `'wasm-unsafe-eval'` only for the synthetic build); privacy policy and terms; routing weights tuned on real data (the seed currently rates most routes "Long shot"); support and staff tooling for disputes and corrections (SQL-only today); monitoring (Sentry) and backups.
5. **Brand unification** via `packages/brand` tokens.
5. **Enforce the CSP** per app after a clean preview.
6. Beta 1.1 and events: **no repair work** (owner). Extract reusable parts only when the commercial app needs them (`docs/REPO_RESTRUCTURE.md` §4).

### P2
- **Experiment**
  - Karma "opened link" farming (five options written up in the 026 header; not changed, because it would alter leaderboard numbers).
  - The erasure gap (inviter name left in `abc_v2_responses`): fixed by optional 027, pending approval.
  - Anonymous leaderboard full scans.
  - No code splitting (591 kB).
  - Completion screen off-brand; typewriter delay.
  - `submit_group_request` global cap is blockable: fixed in 026 (per-IP limit), not applied.
- **Experiment slider initial state:** before any touch, it reads "0% · Not well" and screen readers announce it, although no value is chosen. The ring and Continue are correctly empty and disabled. Changing this alters the research instrument's wording, so it is **an owner and research decision**.
- **Security (verified):** 155 of 156 experiment SECURITY DEFINER functions use `search_path=public` rather than `''`. That is safe only if `anon` and `authenticated` cannot CREATE in schema `public`; the owner should check this (SECURITY_REVIEW §2.5).
- **Demo**
  - Gradient Pipeline cards and "N new" badges; the "Connection found!" banner still has a gradient and sheen.
  - Route panel follow-ups: faint background links cross long alternate curves on desktop; "Covered" could replace the struck-through price; the tour coach bar overlaps the bottom of the desktop panel; long reasons are cut off at 390px.
  - Other overlays (IntroMoment, KarmaEarned, search) lack focus trapping.
  - Graph node labels are 18px touch targets.
  - At 1440×900 the tour offer overlaps the second card row until you scroll.
  - Use real arc length in ComfortDial (`pathLength` on `<circle>` is unreliable in some browsers; the experiment already switched).
  - Unknown comfort still routes at 5/100.
  - No "no route" state beyond 3 hops.
- **V1 web:** route reasons repeat the community for both hops ("…both in Halden University · then Halden University"); the mobile route map is cramped with 3 intermediaries; no photos, join-request moderation or notification UI yet.
- **Landing:** no privacy-policy link next to email collection; scroll-reveal hides content.

### P3
- npm workspaces and shared packages; align React/Vite versions.
- Collapse the experiment's migration onion when the experiment is archived.
- Type-scale and spacing tokens.
- `invitation_events` retention.
- `npm audit` (dev-only vite/esbuild/ws; `@vercel/og` → satori).
- Light theme; PWA.
- robots.txt, sitemap and JSON-LD.
- Events: declined guests can see private details; 513 kB bundle; no logo.
- HSTS `includeSubDomains` after the DNS inventory.

---

## 5. Scalability summary
See ARCHITECTURE.md §6 and COMMERCIAL_ARCHITECTURE.md §6.4.
- **1k users:** the current approaches work.
- **10k users:** server-side bidirectional search, FK indexes, paginated admin views.
- **100k users:** precomputed 2-hop frontiers or a graph worker, degree caps, caching.

The stack is appropriate throughout.

---

## 6. Decisions

**Owner decisions (2026-12-07):**
- Keep the stack.
- The commercial product uses a **new Supabase project**. Experiment data stays isolated, with **no auto-migration** of participants.
- Server-side route finding, authorization, relationships, karma and intros.
- One unified app for university, enterprise and individual users.
- Planned domains: pipeline-networking.com (product + `/app`, `/login`, `/signup`, `/enterprise`, `/universities`), experiments.* preserved, demo.* for demos. **No domain or deployment changes yet.** Build in a preview environment first.
- **Karma**
  - Influences routing but never overrides strength, trust or comfort.
  - **No expiration.**
  - Lifetime is public; the balance is private.
  - Refunds on non-completion.
  - Prices, rewards, money conversion, revenue share, routing weights and community incentives are configurable. Exact values come from user testing.
- **Routing factors:** strength, comfort, trust, number of intermediaries, historical helpfulness, lifetime karma, estimated success likelihood. Recommend the most *appropriate* route. Keep Maps-style alternates and comfort what-ifs.
- **Not approved yet:**
  - deleting branches;
  - retiring Beta 1.1;
  - restructuring folders or Vercel Root Directories;
  - creating Supabase or Vercel resources;
  - production migrations;
  - auth-setting changes.

**Owner product decisions, milestone 4 (2026-12-07, provisional and reversible).** Encoded as P1–P8 in `docs/V1_API_CONTRACT.md` §7:
- P1 Editing comfort keeps existing route consent unless the user changes it explicitly.
- P2 Direct connections are free.
- P3 Lifetime karma is a historical metric, but fraudulent rewards are reversible through an auditable correction.
- P4 Disputes never create unaccounted karma and never silently take balances below zero (shortfall = private debt, repaid from future earnings).
- P5 Intermediaries get an introduction history.
- P6 Declines stay private (everyone but the decliner sees `closed`).
- P7 Nobody sees another person's comfort rating.
- P8 One configurable karma policy per organization.
- No real-money karma purchases yet.

**Owner design decisions (2026-12-07, initial and reversible).** Encoded as D1–D10 in `docs/V1_API_CONTRACT.md` §0, with tradeoffs:
- Keep Vite (D1). A separate Pipeline V1 Supabase project (D2). pipeline-networking.com will host the product. Research and demo environments stay separate.
- Users may privately classify relationships **without mutual acknowledgement** (D3).
- **Consent before a relationship becomes a usable route** for anyone else (D4).
- Comfort and ratings stay private; no RPC returns another user's ratings (D5).
- Completion is **confirmed by the recipient**, with an auditable dispute mechanism (D6).
- Google OAuth and email authentication (D7).
- One ledger and one currency, with configurable org budgets, restrictions and incentives (D8). Configurable economics (D9).
- Intermediaries see enough to decide, without private ratings or unnecessary network information (D10).

**Owner security results (2026-12-07):** `has_experiment_A=true`, `has_landing_A=true`, `has_events_B=false`, `has_beta11_C=false`. Admins: 6 authorized, 2 confirmed, 4 without accounts, 0 unconfirmed; the 4 were removed. **The remaining dashboard checks will be done later; do not assume they passed.**

**Engineering decisions (milestone 3):**
- Experiment hardening is **026** (022 is reserved by `feature/group-competition`). The erasure scrub is a separate optional **027**, because it rewrites stored research wording.
- 026 fails closed with a shared bucket for unknown IPs, and has a config escape hatch (`rate_limits.unknown_ip_bucket = "off"`) in case production turns out not to receive IP headers.
- V1 keeps tables in `app` (never exposed) and RPCs in `api` (the only exposed schema); no RLS policies at all, so clients have no table access.
- V1 escrow and system balances are derived from entries, not cached, so they never become a hot row; user and org balances are cached and locked in account-id order.
- V1 direct routes (0 intermediaries) are allowed and free. The target may decline after accepting. Upheld disputes never reduce lifetime karma. (Contract v0.2 §6 lists all 13 deviations.)
- V1 web is in `apps/web/`, the first app in the proposed `apps/*` layout, so no existing folder or Vercel Root Directory moved.
- Recovery tags exist **locally only**: the session's git proxy refuses tag pushes (HTTP 403, a policy denial). The owner can push them (§7).

**Engineering decisions (milestone 2):**
- Events 0001 was edited in place rather than adding 0002. The danger is the file itself; the change only narrows revokes and adds a guard. Nothing needs to run on an existing events project.
- The CSP ships as **Report-Only** first. HSTS has no `includeSubDomains` yet.
- The demo allows framing (no `X-Frame-Options`) so it can be embedded in pitches. Owner to confirm.
- Inter is self-hosted as a variable font.
- Work stays on the single assigned branch, with one focused commit per item. These can be split into separate PRs on request.

---

## 7. Current priorities (next, in order)

1. **Owner: try the synthetic preview.** Either locally (`cd apps/web && npm ci && npm run dev`, then open http://localhost:5190/login) or on Vercel by following `docs/V1_DEPLOYMENT.md` phase A (free; no Supabase).
2. **Owner: review the pull requests** (§10) and CI. Merging still needs your approval: it deploys the demo and experiment frontends and headers through the existing Vercel projects, applies **no** migration, and `apps/web` deploys nowhere until its Vercel project exists.
3. **Owner: `pipeline-experiment-dev`:** the 7 read-only checks in `docs/V1_DEPLOYMENT.md`.
4. **Owner: Pipeline Experiment checks** still open (`docs/SECURITY_REVIEW.md`): Confirm email, redirect URLs, schema CREATE privilege, the 023/025 query, Preview env vars. Then 026 via its runbook (backup first); 027 stays separate until decided.
5. **Owner: approve V1 Staging** (phase B). Then run the preview journey with real accounts and record the results here.
6. **Engineering next:** invite flow and community incentives RPCs; staff tooling for disputes and corrections; route-weight calibration; per-viewer "acted" flag for go-between history; Sentry; prerendered public pages.
7. **Optional:** push the local recovery tags (this session cannot push tags):
   ```bash
   git push origin pre-milestone3-2026-12-07 archive/design-lab archive/group-competition archive/dunster-broadcast milestone2-2026-12-07
   ```

---

## 8. Pending questions for the owner

1. **Vercel plan:** Hobby is fine for a private preview; a commercial launch needs Pro. Which do you want?
2. **Supabase:** may V1 Staging use the free tier (only if your org has a free slot)? Approve creating it.
3. **Remaining Pipeline Experiment dashboard results**, and the `pipeline-experiment-dev` answers. Counts and booleans only.
4. **026:** approve applying it to production (runbook). **027:** decide whether to rewrite stored research wording.
5. **Default route consent** in onboarding: "My communities" (bulk step) vs "Only me" ("I know them"). Pick one default.
6. **Requester visibility:** a requester sees who currently holds the request while it is open (nobody once resolved). Keep?
7. **Account deletion:** a deleted user's karma balance is forfeited to the system account and their lifetime karma stays on an anonymous tombstone. Acceptable?
8. Carried over: slider initial state; demo framing; group competition (022 → 028+); demo University behaviour change; live-site access for future sessions.

---

## 9. Technical limitations of this environment
- The live sites, supabase.com and Supabase/Vercel APIs are blocked by the network policy. Nothing was tested against production. Supabase menu paths come from the repo and recent UI knowledge, marked by confidence.
- Browser tests use Chromium only; no Safari, iOS or real touch devices.
- Supabase-specific behaviour (real PostgREST, Auth, Realtime, Storage) is approximated by PGlite and a mock. Preview deployments are the next level of verification.

---

## 10. Guide for independent reviewers (e.g. another AI agent with repo access)

### Milestone 4 (commits after `e05c82f`)

| Area | Command | Expected |
|---|---|---|
| V1 database | `bash apps/web/supabase/tests/run.sh` (`SKIP_PERF=1` to skip perf) | "all Pipeline V1 database tests passed (758 SQL assertions)" |
| V1 web | `cd apps/web && npm ci && npm run typecheck && npm test && VITE_BACKEND=supabase npm run build && npm run build:preview` | 142 tests; both builds succeed |
| Build guard | `VERCEL_ENV=production VITE_BACKEND=sql-preview VITE_ALLOW_SYNTHETIC=1 npx vite build` | **fails** |
| Preview journey | `npm run build:preview && npx vite preview --port 5191 &` then `npm run test:e2e` | "✓ preview journey passed" for desktop and mobile |

What to check: `docs/V1_API_CONTRACT.md` §7 (decisions and every implementation deviation); `apps/web/supabase/tests/sql/10_*` (deletion leaves no personal strings); `src/api/pglite/parity.test.ts` (TS and SQL agree); `src/api/backendMode.ts` (synthetic never silent); `docs/V1_DEPLOYMENT.md`.

**Not done, by design:** no Vercel or Supabase resource created (no access, and approval needed); no production migration; nothing merged.

### Milestone 3 (commits `01030ef`…`e05c82f`, after `85b9f33`)

**Additional verification commands:**

| Area | Command | Expected |
|---|---|---|
| experiment hardening | `cd experiment && npm run test:hardening` (add `PX_DATABASE_URL=…` for the real-Postgres race) | 70 checks (72 with Postgres) |
| V1 database | `bash apps/web/supabase/tests/run.sh` (PostgreSQL 15+ binaries; `SKIP_PERF=1` to skip perf) | "all Pipeline V1 database tests passed (347 SQL assertions)" plus concurrency and perf lines |
| V1 web | `cd apps/web && npm ci && npm run typecheck && npm test && npm run build` | 78 tests pass |
| demo | as below | 50 tests pass |

| Commit(s) | Claim | How to check |
|---|---|---|
| 01030ef | Contract encoding D1–D10 | `docs/V1_API_CONTRACT.md` §0 |
| f4d9a5a | 026: additive, idempotent, no instrument change | Read the header; `test:hardening` covers re-run no-op and rollback restoring old functions exactly; e2e 546 unchanged |
| 8d04a21 | 027 separate and optional | File header; hardening tests |
| b009a6c, 2452d07 | Tests; runbook says "not applied" | `experiment/supabase/MIGRATION_026_RUNBOOK.md` |
| c834ac3…5d30e8e | V1 DB per contract; deviations listed | Contract §6; `apps/web/supabase/tests/expected_privileges.txt` (anon: only `public_config`); `grep -n "all functions in schema" apps/web/supabase/migrations` returns nothing |
| 0449156…855ab0d | Demo route panel; no dots; narrative intact | `demo/src/data/routeOptions.test.ts`; screenshots in `demo/docs/screenshots/` |
| a027bef…12c7c36 | V1 web per contract; local backend labelled | `apps/web/src/api/types.ts` vs the contract §2; `apps/web/src/core/*.test.ts`; screenshots in `apps/web/docs/screenshots/` |
| 419f140, 40220c7, 3018563 | CI jobs | `.github/workflows/ci.yml` |

**Not done in milestone 3, by design:** applying any migration to production; creating Pipeline V1 or any cloud resource; deploying `apps/web`; changing domains or Vercel; merging; deleting branches; retiring Beta 1.1; migrating participants; changing the research instrument.

### Milestone 2

**Scope of milestone 2.**
- Branch: `claude/intelligent-feynman-pign49`, compared against `main` @ `278f460`.
- No production systems were accessed. Every claim below is either reproducible from the repo or labelled as an owner statement or assumption.

**How to verify locally.** CI runs all of these; the latest green run is on GitHub Actions for this branch.

| Area | Command (run inside the folder) | Expected |
|---|---|---|
| landing | `node landing/test/challenge-core.test.mjs` | 13 checks passed |
| demo | `npm ci && npm run typecheck && npm test && npm run build` | 50 tests pass (35 at M2) |
| events | `npm ci && npm run typecheck && npm test && npm run test:db` (needs local PostgreSQL 15+ binaries) | 8 unit tests pass; "all database tests passed", including the privilege snapshot and the wrong-project guard |
| experiment | `npm ci && npm run typecheck && sh scripts/build-setup-sql.sh --check && npm run test:fresh-install && npm run test:abc-v2 && npm run test:karma-ack && npm run test:pipeline-challenge` | 26 / 77 / 58 / 41 checks pass (fresh-install grew from 22 in M3) |
| experiment e2e | `PX_DATABASE_URL=postgres://postgres@127.0.0.1:54329/px npm run test:e2e && npm run test:mobile` (Postgres 16 on 54329; Playwright and Chromium) | 546 checks pass |

**Commits on the branch, oldest first, with what to check:**

| Commit | Claim | How to check |
|---|---|---|
| 3d1b1c9 | 8 skills vendored verbatim; no hooks or permissions | `.claude/skills/README.md` lists upstream commits; diff against upstream; `git show --stat`; no `settings.json` |
| 26fc2ed | Initial docs | — |
| af72404 | Headers added; no other change to `vercel.json` semantics | Parse old and new JSON and compare everything except `headers`. Test method: `docs/SECURITY_HEADERS.md` |
| 136c634 | Inventory; `.gitignore` adds worktrees and env files | — |
| 7bec6ab | Events revoke scoped to 21 functions; guard; same grants | `events/supabase/tests/expected_privileges.txt` and `wrong_project.sh`; `npm run test:db` |
| 0b76939 | Proposals only | No code |
| 90b7648 | Landing `--faint` #5b6378 → #7a8399 | WCAG contrast 5.31:1 on #05070d, 5.08:1 on #0b0e17 |
| 4342a9e, 104fd06 | Docs | SQL in `docs/SECURITY_REVIEW.md` is read-only (no DML or DDL), and its owner queries return counts and booleans only |
| 7fefdbf…7177232 | Demo fixes; karma logic moved to `demo/src/lib/karmaCore.ts` **unchanged** | `demo/src/**/*.test.ts`; compare `store.tsx` before and after |
| 604a4a1 | Experiment slider: the focus style no longer paints the whole track; values, wording and events unchanged | `git show 604a4a1` touches only `CircularSlider.tsx` and CSS; e2e passes |
| e70c63f | `setup.sql` regenerated (24 migrations); `--check`; drops 024's inner `begin/commit` so the file stays one transaction | `sh scripts/build-setup-sql.sh --check` |
| b3f0ac4 | Fresh-install invariants | `npm run test:fresh-install` |
| 3f4348e | The same focus fix in the demo dial | — |
| 146e989 | CI | `.github/workflows/ci.yml`; Actions tab |
| be8d491 + this commit | Docs updated for the owner's clarification | — |

**Known limitations a reviewer should weigh:**
- Supabase behaviour is emulated (PGlite, a mock PostgREST, local Postgres); real Auth, Realtime and Storage were not exercised.
- Supabase dashboard menu names are best-effort, each marked with a confidence level.
- Browser tests are Chromium only.
- The CSP was checked only locally; it ships report-only.
- The demo's "before" screenshots had Inter installed system-wide on the test machine.

**Deliberately not done** (needs owner approval):
- production migrations;
- auth-setting changes;
- creating Supabase or Vercel resources;
- deleting branches;
- folder restructuring;
- feature development for the commercial app.
