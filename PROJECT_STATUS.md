# Pipeline — Project Status

**Last updated:** 2026-12-07 · **Milestone 2:** security investigation + low-risk foundations complete.
**Working branch:** `claude/intelligent-feynman-pign49` (from `main` @ 278f460). **Not merged; no PR yet.**
Nothing on this branch is live: merging to `main` deploys every Vercel project, which needs owner approval.

Update this file after every major milestone. Future sessions start here.
Legend: **[V]** verified in code, tests or a browser · **[A]** assumption (no access to the live sites, Supabase or Vercel).

---

## 1. What exists today

| Surface | State | Real data? | Tests (all pass on this branch) |
|---|---|---|---|
| `landing/` (pipeline-networking.com) | Live *[A]* | Yes: waitlist emails, group requests | 13 checks |
| `demo/` (demo.pipeline-networking.com) | Live *[A]*; investor-facing | No (synthetic by design) | **35 vitest tests (new)**, typecheck, build |
| `experiment/` (experiments.pipeline-networking.com) | Live research *[A]* | **Yes**: ~160 participants, relationships, referral tree | typecheck, fresh-install 22 (**new**), abc-v2 77, karma-ack 58, pipeline-challenge 41, e2e 546, mobile |
| `events/` | **No database exists** (owner: Pipeline Experiment is the only Supabase project). Not in production use; a Vercel project may exist [?] | **No** | 8 unit tests; DB suite incl. privilege snapshot and wrong-project guard (**new**), races |
| Root Beta 1.1 | Legacy **local** prototype, **no real personal data** (owner). Keep for its reusable parts; no repair work. | **No** | manual only |

The commercial product is not built yet. Its design is proposed in `docs/COMMERCIAL_ARCHITECTURE.md`.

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

---

## 4. Findings

### P0 candidates. Each is resolved by an owner dashboard check (`docs/SECURITY_REVIEW.md` §1a and §2)

Everything that is still active concerns **Pipeline Experiment**. #3 and #4 are **downgraded to not active** after the owner's clarification: there is no Beta or events database. A new check is added (#6).

| # | Finding | Status |
|---|---|---|
| 1 | **Experiment `is_admin()` ignores email confirmation** (`experiment/supabase/migrations/001_experiment_schema.sql:137`). Reproduced in PGlite: an unconfirmed account on an admin email ran admin RPCs. Live **only if** "Confirm email" is OFF in project A, or an admin email has no confirmed account. | [V] code; **owner check §2.2 #1 and the §2.4 admin query**. Hardening migration proposed (needs approval). |
| 2 | Redirect URL wildcards (e.g. `*.vercel.app`) together with the experiment's implicit flow could let an attacker steal sessions through genuine magic-link emails. | Owner check §2.2 #7 |
| 3 | Beta 1.1 `public_profiles` is readable by anonymous visitors. | **Not active.** Beta has no database (owner). See #6. |
| 4 | Events host takeover. | **Not active.** No events database exists. The migration now refuses to run in Pipeline Experiment. |
| 5 | The production leaderboard allowlist and migration 025 state; never re-run 023 or setup.sql in production. | **§2.4 query** |
| 6 | **Is Beta 1.1's schema inside Pipeline Experiment?** If yes, an anonymously readable `public_profiles` and an `auth.users` trigger that creates a row for every participant would expose the count and sign-up times of research accounts. A failing trigger could also block sign-ups. The experiment sends no name metadata [V], so no names. | **§1a fingerprint and trigger query** (P1 if present) |
| 7 | Schema `public` CREATE privilege for anon/authenticated. Relevant because 155 of 156 functions pin `search_path=public`. | **§1a query** |

### P1 (remaining)
1. **Approve the commercial architecture** (`docs/COMMERCIAL_ARCHITECTURE.md`), then build the ledger, intro and routing RPCs locally with tests.
2. **Experiment hardening migration (026)**, needs approval:
   - `is_admin()` checks `email_confirmed_at`;
   - rate limits fail closed and trust only the platform IP header;
   - indexes on unindexed foreign keys.
   - Coordinate the number with `feature/group-competition` (022).
3. **Alternate routes in University mode** and a promoted route panel (DESIGN.md §5–6).
4. **Brand unification** via `packages/brand` tokens.
5. **Enforce the CSP** per app after a clean preview.
6. Beta 1.1 and events: **no repair work** (owner). Extract reusable parts only when the commercial app needs them (`docs/REPO_RESTRUCTURE.md` §4).

### P2
- **Experiment**
  - Karma "opened link" farming.
  - The erasure gap (inviter name left in `abc_v2_responses`).
  - Anonymous leaderboard full scans.
  - No code splitting (591 kB).
  - Completion screen off-brand; typewriter delay.
  - `submit_group_request` global cap is blockable.
- **Experiment slider initial state:** before any touch, it reads "0% · Not well" and screen readers announce it, although no value is chosen. The ring and Continue are correctly empty and disabled. Changing this alters the research instrument's wording, so it is **an owner and research decision**.
- **Security (verified):** 155 of 156 experiment SECURITY DEFINER functions use `search_path=public` rather than `''`. That is safe only if `anon` and `authenticated` cannot CREATE in schema `public`; the owner should check this (SECURITY_REVIEW §2.5).
- **Demo**
  - Desktop three-region layout.
  - Gradient Pipeline cards and "N new" badges.
  - Strength dots in AltRoutes.
  - Other overlays (IntroMoment, KarmaEarned, search) lack focus trapping.
  - Graph node labels are 18px touch targets.
  - At 1440×900 the tour offer overlaps the second card row until you scroll.
  - Use real arc length in ComfortDial (`pathLength` on `<circle>` is unreliable in some browsers; the experiment already switched).
  - Unknown comfort still routes at 5/100.
  - No "no route" state beyond 3 hops.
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

**Engineering decisions (this milestone):**
- Events 0001 was edited in place rather than adding 0002. The danger is the file itself; the change only narrows revokes and adds a guard. Nothing needs to run on an existing events project.
- The CSP ships as **Report-Only** first. HSTS has no `includeSubDomains` yet.
- The demo allows framing (no `X-Frame-Options`) so it can be embedded in pitches. Owner to confirm.
- Inter is self-hosted as a variable font.
- Work stays on the single assigned branch, with one focused commit per item. These can be split into separate PRs on request.

---

## 7. Current priorities (next, in order)

1. **Owner:** run the dashboard checks and count queries in `docs/SECURITY_REVIEW.md` §2 and `docs/INFRASTRUCTURE.md`, and send back the results (counts and names only, never keys or data).
2. **Owner:** review this branch. Check the CI result, open the Vercel preview deployments if Git integration builds them, and look for `[Report Only]` CSP messages in the console.
3. **Approve** merging this branch, or a subset of it, to `main`. That deploys: demo fixes, slider fix, headers, landing contrast.
4. **Approve** the commercial architecture (framework A or B, plus the open questions in its §12).
5. Then: experiment hardening migration 026 (drafted and tested locally, applied only with approval); local implementation of the ledger, intro and routing RPCs; demo route panel (alternates in both modes).

---

## 8. Pending questions for the owner

1. **Pipeline Experiment dashboard results** (`docs/SECURITY_REVIEW.md` §1a, §2.2–2.4): Confirm email, signup and anonymous settings, redirect URLs, the admin-account query, the fingerprint and trigger query, the schema CREATE query, the 023/025 query.
2. **Vercel mapping:** which project serves which folder, the domains, and whether **Preview** env vars point at production Supabase (if they do, previews write real data).
3. **Vercel:** is there a project for `events/` or for the repo root (Beta 1.1)? If so, does either point at Pipeline Experiment? If they are unused, may they be paused?
4. **Slider initial state:** keep "0% · Not well" before any touch, or show a neutral prompt? This affects research comparability.
5. **Demo framing:** allow embedding (current) or deny?
6. **Commercial architecture:** framework A (recommended) or B; mutual vs one-sided edges; who confirms completion; launch sign-in methods; enterprise karma model; what intermediaries see.
7. **Group competition (022):** still wanted? If so, approve renumbering it.
8. **Recovery tags:** approve creating them (`docs/REPO_RESTRUCTURE.md` §3). This is non-destructive.
9. **Live-site access** for future sessions: allow the pipeline-networking.com hosts in this environment's network settings.

---

## 9. Technical limitations of this environment
- The live sites, supabase.com and Supabase/Vercel APIs are blocked by the network policy. Nothing was tested against production. Supabase menu paths come from the repo and recent UI knowledge, marked by confidence.
- Browser tests use Chromium only; no Safari, iOS or real touch devices.
- Supabase-specific behaviour (real PostgREST, Auth, Realtime, Storage) is approximated by PGlite and a mock. Preview deployments are the next level of verification.

---

## 10. Guide for independent reviewers (e.g. another AI agent with repo access)

**Scope of milestone 2.**
- Branch: `claude/intelligent-feynman-pign49`, compared against `main` @ `278f460`.
- No production systems were accessed. Every claim below is either reproducible from the repo or labelled as an owner statement or assumption.

**How to verify locally.** CI runs all of these; the latest green run is on GitHub Actions for this branch.

| Area | Command (run inside the folder) | Expected |
|---|---|---|
| landing | `node landing/test/challenge-core.test.mjs` | 13 checks passed |
| demo | `npm ci && npm run typecheck && npm test && npm run build` | 35 tests pass |
| events | `npm ci && npm run typecheck && npm test && npm run test:db` (needs local PostgreSQL 15+ binaries) | 8 unit tests pass; "all database tests passed", including the privilege snapshot and the wrong-project guard |
| experiment | `npm ci && npm run typecheck && sh scripts/build-setup-sql.sh --check && npm run test:fresh-install && npm run test:abc-v2 && npm run test:karma-ack && npm run test:pipeline-challenge` | 22 / 77 / 58 / 41 checks pass |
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
