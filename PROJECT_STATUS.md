# Pipeline — Project Status

**Last updated:** 2026-12-07 · **Milestone:** Phase 1 technical assessment complete. Awaiting owner review.
**Working branch:** `claude/intelligent-feynman-pign49` (based on `main` @ 278f460).

Update this file after every major milestone (see CLAUDE.md). Keep "Current
priorities" and "Pending questions" truthful. Future sessions start here.

Legend: **[V]** verified in code or by running it · **[A]** assumption (no access to
the live sites, Supabase dashboard or Vercel).

---

## 1. What exists today

| Surface | State | Real data? | Tests |
|---|---|---|---|
| `landing/` (pipeline-networking.com) | Live *[A]*. Waitlist, Pipeline Challenge leaderboard, group-request dialog. | Yes: waitlist emails, group requests | 1 script, 13 checks, pass [V] |
| `demo/` (demo.pipeline-networking.com) | Live *[A]*. The most complete expression of the product: search, routes, comfort, karma, intros, University and Enterprise modes, guided tour. | **No.** Synthetic by design. | Typecheck and build only. **No tests.** [V] |
| `experiment/` (experiments.pipeline-networking.com) | Live *[A]*. Referral experiment: ~160 participants, 12 communities, 9 generations. Admin console. | **Yes: personal data, relationships, referral tree** | typecheck, abc-v2 (77), karma-ack (58), pipeline-challenge (41), e2e (545), mobile: **all pass** [V] |
| `events/` | Built, deployment unknown *[A]*. Invite-only RSVP with two-invite referral chains. | Unknown | 8 unit + 14 DB suites incl. concurrency, **all pass** [V] |
| Root Beta 1.1 (`index.html`, `app.js`) | Legacy prototype; no deploy config in repo. Probably retired *[A]*. | Possibly (Supabase profiles) *[A]* | Manual checklist only |

**Not yet built (production product):**
- real accounts in the product itself;
- a real relationship graph and server-side routing;
- a karma ledger;
- the intro request workflow with real notifications and refunds;
- community management;
- an enterprise tenant model;
- a privacy settings UI.

Everything in `demo/` that touches these is simulated.

### Demo: intentionally simulated (KEEP)
- the "Demo · fictional data" badge;
- the Completed / Declined / Expired outcome buttons;
- the membership switch and FundingInspector presenter view;
- the guided tour;
- Reset demo;
- HelpSheet auto-confirm;
- the University/Enterprise toggle;
- synthetic people, ties and ledger.

These are pitch tools and must not be removed for using synthetic data.

### Demo: hardcoded logic production must replace
- `simulatedComfort` (comfort.ts:50);
- the tie arrays `UNI_TIES` and `ENT_TIES`;
- the scripted enterprise routes `ENT_ROUTES` / `SCRIPTED_TARGET`;
- the seeded ledger `INTRO_TARGETS` / `BASE_PIPELINE_KARMA`;
- the `institutionOf` heuristic;
- hardcoded prices and allocations (economy.ts);
- `TOUR_TARGET`;
- the abbreviation map;
- "Harvard" and "his team" strings.

---

## 2. Repository and branch map

Single repo: `trumanpauley/pipeline`. 112 commits on `main` (Sep 30 – Dec 5 2026). 35 remote branches.

**Branches whose work is not in `main`:**

| Branch | What | Recommendation |
|---|---|---|
| `feature/group-competition` (3 commits, 11-29) | Migration **022** plus a group leaderboard A/B test, admin tab, CSV export, 129 checks. Never applied to a DB. | **Valuable, but do not merge as-is.** On a fresh install, 024 overwrites 022's `open_invitation` hook. Renumber to 026, rebase, regenerate setup.sql, add a fresh-install test. [V] |
| `feature/dunster-broadcast` (2 commits, 11-30) | Early broadcast-link work. | Superseded by PR #36 (migration 024) on main. Check the "hold loading screen until first ABC question" commit, then archive. [V] |
| `design-lab` (orphan history) | Three Oct–Nov interface concepts plus the original Beta history. | Archive as a tag (`archive/design-lab`). Concept C became `demo/`. [V] |

**Squash-merged and safe to delete (patch-equivalent on main, [V] via `git cherry`):**
abc-v2, broadcast-links, broadcast-sender-name, claude/arc-on-invite, claude/demo-comfort,
claude/demo-hide-range, claude/demo-karma-economy, claude/demo-karma-ledger,
claude/demo-pitch-karma, claude/dreamy-shannon-3qzgco, claude/logo-i-arc,
claude/pipeline-demo, claude/pipeline-events-mvp-3xlykk, claude/pipeline-first-root,
feature/animation-hold, feature/demo-lifetime-karma, feature/enterprise-comfort-reroute,
feature/enterprise-demo, feature/enterprise-demo-v2, feature/hide-participant-counts,
feature/invite-redesign, feature/karma-acknowledgment, feature/karma-bolt-symbol,
feature/karma-earned-card, feature/karma-in-profile-header,
feature/logo-scroll-group-requests, feature/pipeline-challenge, fix/enterprise-route-scroll,
landing-redesign, launch-page, launch-updates.

Deleting them needs owner approval.

**Deployments** (from READMEs; Vercel not visible):

| Vercel project root | Domain |
|---|---|
| `landing` | pipeline-networking.com |
| `demo` | demo.pipeline-networking.com |
| `experiment` | experiments.pipeline-networking.com |
| `events` | unknown |
| root | unknown |

**Supabase:**
- landing and experiment share one project *[A, strongly implied]*;
- events is separate *[A, per docs]*;
- the Beta 1.1 project is unknown.

---

## 3. Completed tasks

- 2026-12-07: Full technical assessment of all five apps, with parallel audits and every local test suite run.
- 2026-12-07: Installed 8 reviewed project-level skills in `.claude/skills/` (see `.claude/skills/README.md`).
- 2026-12-07: Created CLAUDE.md, DESIGN.md, ARCHITECTURE.md and PROJECT_STATUS.md.

---

## 4. Prioritized findings

### P0: critical security or functionality issues
No confirmed P0 was found. No secrets were committed in any branch or history [V]. Every experiment table has RLS and all 30 admin RPCs refuse non-admins [V].

These need **owner verification** because they could be P0 depending on live configuration:

| # | Item | Why it matters | Status |
|---|---|---|---|
| P0-? 1 | Confirm **Supabase Auth settings** in the experiment/landing and events projects: "Confirm email" ON, password signup OFF if unused. | `is_admin()` matches by email without checking `email_confirmed_at`. Events hosts are matched by email before they sign in. If unconfirmed signups were allowed, someone could claim an admin or host email. | [A], dashboard check |
| P0-? 2 | Confirm the deployed `pipeline_challenge_leaderboard` allowlist, and that **no one re-runs migration 023 or setup.sql** in production. | The repo copy has an empty allowlist. Re-running it silently unpublishes every community. `setup.sql` is stale and lacks 023–025. | [V] code, [A] prod |
| P0-? 3 | Confirm **migration 025** (group requests) is applied in production. | Landing's "Submit a new group" calls it. If it isn't applied, every submission fails. | [A] |
| P0-? 4 | Confirm Beta 1.1's Supabase project. If it still has real users, `public_profiles` is readable by **anonymous** visitors (`is_public` defaults to true). | User enumeration. | [V] code, [A] whether live |

### P1: high-priority architecture and product
1. **Write down the production architecture and get it approved** (ARCHITECTURE.md §10): a new Supabase project for the product, a clean baseline schema, and server-side routing. Keep the experiment's real data isolated.
2. **Karma ledger.** Double-entry, append-only, with idempotent hold → pay or refund, and overdraft constraints. The demo model is not double-entry: 18 seeded people have negative raw balances hidden by `max(0)`, and `earn()` skips balance checks [V]. The experiment has no ledger, and its karma calculations disagree between client and server [V].
3. **Server-side routing.** Bidirectional bounded search plus k-diverse alternates. Private comfort never reaches clients. The demo enumerates 2-hop paths, then 3-hop, and nothing beyond, all client-side [V].
4. **Alternate routes in University mode** too, and promoted visually. This is the core "Maps" promise [V].
5. **Fix the experiment's stale `setup.sql`**: regenerate it to include 023–025 [V].
6. **Events migration hazard.** A global `revoke execute … from anon, authenticated` would break the experiment project if run there by mistake. Scope it to `event_*` functions [V].
7. **CI.** GitHub Actions for typecheck, the existing suites, and a Playwright smoke test. There is no CI today [V].
8. **Brand unification.** Shared tokens and assets package. There are currently three palettes (landing/demo navy-periwinkle, experiment neutral `#0b0b0c`/`#8ab4ff`, events green) plus Beta lime [V].
9. **Experiment circular slider** paints the full ring at low values. It collects research data, so a misleading visual may bias answers [V, screenshot].
10. **Retire the root Beta 1.1 app.** Salvage the resume parser, the RLS patterns and the group seed first.

### P2: design, usability and hardening
- **Demo**
  - Alternate-route rows misaligned and text-link-gated.
  - Rainbow gradient cards and badges.
  - The desktop right column wasted and the graph boxed.
  - The tour toast and demo pill overlap content on mobile.
  - Nested scrolling and a two-line primary button.
  - `Sheet` has no focus trap or restore.
  - `--text-3` contrast 3.95:1.
  - Touch targets 18–34px.
  - 104 `ENTERPRISE` ternaries (move them into per-mode config objects).
  - `IntroMoment` shows a false second −price in enterprise completion.
  - Unknown comfort still routes at 5/100.
  - No "no route found" state beyond 3 hops.
  - Lifetime karma used in enterprise ranking risks a rich-get-richer loop.
- **Demo copy bug** (IntroSheet.tsx:17-18): on a one-intermediary route the draft says "connect me through Richard" (the target), and it hardcodes "his team" [V].
- **Experiment**
  - "Opened link" karma can be farmed from another browser (leaderboard integrity).
  - `delete_my_data` leaves the inviter's name in invitees' `abc_v2_responses` (erasure gap).
  - Rate limiting trusts `x-forwarded-for` and fails open on a null IP.
  - The anonymous leaderboard does full scans with no cache.
  - Missing foreign-key indexes: `classifications.rater_id`, `invitations.accepted_by`, `classification_events.participant_id` / `invitation_id`, `feedback.participant_id`, `abc_*.invitation_id`, `abc_v2.intermediary_participant_id`, `relationship_ratings.ratee_id`.
  - Completion screen off-brand; typewriter delay; 420px desktop column.
  - No code splitting (the admin UI is shipped to participants; 591 kB chunk).
- **Landing**
  - `submit_group_request` has a global cap of 60 per hour, so anyone can block it (needs a per-IP limit or captcha).
  - No privacy-policy link next to email collection.
  - `--faint` contrast 3.36:1.
  - Scroll-reveal hides content.
- **Events.** Host takeover is possible if email confirmation is off. Document it as a hard requirement.
- **Security headers.** No CSP or HSTS anywhere; experiment has no headers at all.
- **CDN scripts without SRI** in Beta 1.1 (moot if it is retired).

### P3: longer term
- npm workspaces monorepo with `packages/{brand,ui,supabase,core}`; align React/Vite versions (events uses React 19 / Vite 7, the others React 18 / Vite 5).
- Collapse the experiment's 52-layer `px_*_vNN` migration onion into a documented baseline when the experiment is archived.
- Self-host Inter; normalise the type scale; spacing tokens.
- `invitation_events` retention policy; pagination of the admin tree and export.
- `npm audit`: dev-only vite/esbuild/ws advisories; upgrade `@vercel/og` (satori advisory).
- Light theme; native app shell (PWA first).
- robots.txt, sitemap and JSON-LD on landing.
- Events: private details visible to declined guests; 513 kB bundle; no logo.

---

## 5. Scalability summary
See ARCHITECTURE.md §6.
- **1k users:** the current approaches work.
- **10k users:** needs server-side bidirectional search, FK indexes, and paginated admin views.
- **100k users:** needs precomputed 2-hop neighbourhoods or a graph worker, degree-capped expansion, route caching, materialised community aggregates, and leaderboard caching.

Supabase and Postgres remain appropriate throughout. The bottleneck is algorithmic, not the stack.

---

## 6. Important decisions (made so far)

- 2026-12-07: **Keep the stack**: Supabase, Vercel, React, TypeScript, Vite. No rewrite. *(Recommendation, pending owner approval.)*
- 2026-12-07: The experiment's real data stays in its own Supabase project. New product development uses new projects (staging and production). *(Recommendation.)*
- 2026-12-07: `demo/` is the reference for product interaction. Its simulated features are kept.
- 2026-12-07: `playwright-cli`, `deploy-to-vercel` and `vercel-cli-with-tokens` skills are **not** installed (permission and deploy risk).

---

## 7. Current priorities (proposed order, pending approval)

1. Owner answers the pending questions (§9), especially the P0-? checks.
2. Low-risk fixes on dev branches, with no production database changes:
   - regenerate `setup.sql`;
   - scope the events revoke;
   - fix the demo copy bug and the slider visual;
   - add CI;
   - security headers.
3. Design foundation: `packages/brand` tokens; apply DESIGN.md to `demo/` (routes panel, alternates in both modes, desktop three-region layout, accessible sheets).
4. Production schema design doc and baseline migration for a **new** project: profiles, communities, memberships, relationship_edges, intro_requests, karma ledger.
5. Server-side routing function plus tests; karma ledger RPCs plus tests (pgTAP or PGlite).
6. `apps/web` MVP: auth → join community → rate comfort → search → routes → request intro → complete or refund.

---

## 8. Roadmap (proposed)

| Phase | Scope | Exit criteria |
|---|---|---|
| **0. Safety (1 week)** | Answer the P0-? checks, CI, headers, setup.sql, events revoke scope, branch cleanup | CI green on main; no open P0 |
| **1. Foundations (2–3 weeks)** | Monorepo workspaces, brand tokens, shared UI primitives from demo, DESIGN.md applied to demo | Demo passes DESIGN.md conformance at 390/820/1440 |
| **2. Core backend (3–4 weeks)** | New Supabase project; baseline schema; RLS; karma ledger; routing RPC; pgTAP/PGlite tests incl. concurrency | Ledger invariants and routing correctness tested; RLS tests prove privacy rules |
| **3. MVP app (4–6 weeks)** | `apps/web`: auth, communities, comfort, search, routes, intro requests and refunds, notifications (email) | Closed beta with one university community, migrated by invitation (not by copying experiment data) |
| **4. Enterprise (later)** | Tenancy (org → communities), SSO, institutional karma accounts, admin | One pilot org |
| **5. Scale (later)** | 2-hop precompute, caching, graph worker evaluation, PWA/native | p95 route query < 300 ms at 100k synthetic users |

---

## 9. Pending questions for the owner

1. **Supabase Auth:** in each project, is "Confirm email" required and password signup disabled? (P0-? 1)
2. **Projects:** do landing and experiment share one Supabase project? Which project does Beta 1.1 use, and does it hold real users? Is events deployed, and where?
3. **Production state:** is migration 025 applied? Which communities are in the live leaderboard allowlist? Has 022 ever been run anywhere?
4. **Root Beta 1.1:** may it be retired (and its Vercel project, if any, removed)?
5. **Experiment data:** may (consented) experiment participants be invited into the product, and does the experiment consent text allow using their relationship data there? (Recommendation: re-consent and re-collect; do not copy.)
6. **Group competition (022):** do you still want this A/B test? If so, approve the renumber-and-rebase plan.
7. **Karma economics:**
   - Should karma influence route ranking, and how strongly?
   - What are the earning values and intro prices?
   - Should karma expire?
   - Can institutions fund intros, and how does enterprise karma differ from university karma?
8. **Monorepo move:** approve moving apps to `apps/*`? (This requires updating each Vercel project's Root Directory.)
9. **Branch cleanup:** approve deleting the 31 squash-merged branches and tagging `design-lab`?
10. **Live-site access:** add `pipeline-networking.com`, `demo.`, `experiments.` and `events.` to this environment's allowed network hosts so future sessions can compare deployed vs repo, or confirm that `main` equals what is deployed.
11. **Access for deeper audit (optional, read-only):**
    - a Supabase **read-only** role or a schema dump (`supabase db dump --schema-only`) for each project;
    - a Vercel **read-only** token or screenshots of project settings (root dirs, env var *names*, domains).
    - Never share service-role keys in chat.
12. **Design direction:** approve DESIGN.md's proposed changes: `--text-3` value, type scale, the three-region desktop layout, and replacing gradient community cards.

---

## 10. Recommended next steps (immediately after approval)
1. Open small PRs on dev branches, one per item, each with tests:
   - regenerate `setup.sql`;
   - scope the events revoke;
   - demo IntroSheet copy fix;
   - experiment slider track;
   - add `.github/workflows/ci.yml`;
   - security headers.
2. Draft `docs/production-schema.md` (tables, RLS matrix, ledger invariants, routing RPC signature) for review before writing any migration.
3. Prototype the routing RPC and ledger in PGlite against a synthetic 10k-user graph to validate performance assumptions.
