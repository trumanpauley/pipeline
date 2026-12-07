# CLAUDE.md — Pipeline

Pipeline is a **search-first warm-introduction networking platform**: "Google Maps
for the networks you already belong to." Users search for a person, company or
role and see **multiple introduction routes** through existing relationships and
shared communities. The routes are ranked by relationship strength, trust, comfort and karma.

**Read first, every session:**
1. `PROJECT_STATUS.md`: current state, priorities, open questions, owner decisions.
2. `ARCHITECTURE.md`: system design, schemas, algorithms.
3. `DESIGN.md`: **mandatory before any frontend change.**

Supporting docs in `docs/`:
- `INFRASTRUCTURE.md`: which app uses which Vercel and Supabase project; verified vs assumed.
- `SECURITY_REVIEW.md`: RLS/auth review and the owner's dashboard checklist.
- `SECURITY_HEADERS.md`: headers, report-only CSP, and how to test previews.
- `COMMERCIAL_ARCHITECTURE.md`: the proposed commercial app, schema, routing and karma design (needs approval before building).
- `REPO_RESTRUCTURE.md`: the proposed workspace layout, migration plan and recovery tags.
- `V1_API_CONTRACT.md`: the binding interface between the V1 database and web app (owner decisions D1–D10). Change both sides and this file together.

## Product principles (do not violate)
- Search-first. **Never** add a LinkedIn-style social feed, follower counts, likes or popularity metrics.
- Warm intros through existing relationships and communities. Show multiple routes, Maps-style.
- Routes weigh strength, trust, comfort and karma. Comfort ratings are **private and directional**, and are never shown as public numbers.
- Karma rewards helping:
  - **lifetime karma earned is public**;
  - **spendable balance is private**;
  - intro requests hold karma and **refund it if the intro isn't completed**.
- Contribution history builds trust. University **and** enterprise are both first-class use cases.
- Mobile usability is essential. Privacy and user control over relationships are fundamental.
- Minimise social friction and embarrassment. Declines are silent, and nobody sees who rated whom.

## Repository layout
| Path | What | Stack |
|---|---|---|
| `landing/` | pipeline-networking.com: waitlist, challenge leaderboard, group requests | Static HTML/JS, no build |
| `demo/` | demo.pipeline-networking.com: **synthetic** product demo (University and Enterprise) | Vite 5 + React 18 + TS |
| `experiment/` | experiments.pipeline-networking.com: **real participant data** | Vite 5 + React 18 + TS + Supabase + Vercel functions |
| `apps/web/` | **Pipeline V1** commercial app, **local only** (not deployed; steps in `docs/V1_DEPLOYMENT.md`). Implements `docs/V1_API_CONTRACT.md`. `VITE_BACKEND` = `supabase` (production), `sql-preview` (real SQL in PGlite, synthetic) or `local`; production builds refuse synthetic backends | Vite 5 + React 18 + TS |
| `apps/web/supabase/` | Pipeline V1 database migrations, synthetic seed and local-Postgres tests. **Never apply to Pipeline Experiment.** | SQL + bash |
| `events/` | Pipeline Events RSVP. **No database exists**; not in production use. | Vite 7 + React 19 + TS + Supabase |
| root `index.html`, `app.js`, `supabase/` | Legacy Beta 1.1 **local** prototype, no real data. Keep for reusable parts; don't repair. | Vanilla JS |
| `.claude/skills/` | Project skills (see below) | — |

Each app deploys as a separate Vercel project, with Root Directory set to its folder.
There is no root `package.json`; run commands inside each app.

## Commands
```bash
# demo (synthetic)
cd demo && npm ci && npm run dev          # :5180
cd demo && npm test && npm run build      # vitest; tsc --noEmit + vite build

# experiment
cd experiment && npm ci
npm run typecheck && npm run build
npm run test:abc-v2 && npm run test:karma-ack && npm run test:pipeline-challenge   # PGlite, offline
npm run test:e2e && npm run test:mobile   # local Postgres + mock Supabase + Chromium
npm run demo                              # offline demo backend (VITE_DEMO_LOCAL)
npm run test:fresh-install                # setup.sql loads cleanly; RLS/grant invariants
sh scripts/build-setup-sql.sh             # regenerate supabase/setup.sql from migrations
sh scripts/build-setup-sql.sh --check     # CI: fail if setup.sql is stale

# Pipeline V1 (local only)
cd apps/web && npm ci && npm run typecheck && npm test   # incl. PGlite SQL contract/parity/journey tests
npm run dev                               # :5190, synthetic SQL preview (alias dev:preview); dev:local = in-memory
VITE_BACKEND=supabase npm run build && npm run build:preview
npm run test:e2e                          # needs `npx vite preview --port 5191` of build:preview running
bash apps/web/supabase/tests/run.sh       # local Postgres; SKIP_PERF=1 to skip the perf run
cd experiment && npm run test:hardening   # migration 026/027 checks

# events
cd events && npm ci && npm test && npm run typecheck
npm run test:db                           # local Postgres 16 (/usr/lib/postgresql/16/bin)

# landing
node landing/test/challenge-core.test.mjs
cd landing && python3 -m http.server 4173
```
In cloud sessions, Chromium and Playwright are preinstalled. Never run `playwright install`.

## Development conventions
- TypeScript strict; no `any` without a comment. Keep pure logic (routing, karma, scoring) in plain modules with unit tests, separate from React.
- **Don't rewrite working code.** Extend and refactor in small, reviewed steps.
- Keep demo-only affordances (demo badge, outcome buttons, tour, Reset, mode toggle). Don't remove them because they use synthetic data.
- Copy: short, plain and kind. No gendered pronouns in templates ("their team").
- Mode-specific copy and config go in per-mode objects, not new `ENTERPRISE ?` ternaries.
- New UI follows DESIGN.md tokens. Before large UI work, run `/impeccable critique` or `/web-design-guidelines` on the target.

## Testing requirements
- Every change runs the affected app's typecheck, build and test suites before commit. GitHub CI (`.github/workflows/ci.yml`) runs them all on every push and PR; keep it green.
- Database changes need tests: PGlite (experiment style) or the local-Postgres harness (events style). Include RLS denial tests and, for anything touching karma or invitations, concurrency tests.
- Frontend changes: check the rendered result at **390×844, 820×1180 and 1440×900** with Playwright (`webapp-testing` skill patterns in Node).
- Critical untested areas to cover first:
  - demo routing (`demo/src/data/graph.ts`) and karma derivation (`store.tsx`, `ledger.ts`);
  - experiment fresh install from `setup.sql`;
  - erasure completeness.
- Never claim something was tested if it wasn't run. Say what was verified and what is assumed.

## Owner decisions (2026-12-07)
- Keep the stack (React/TS, Supabase, Vercel).
- The commercial product uses a **new** Supabase project. Experiment data stays isolated, and participants are **never auto-migrated**.
- Route finding, authorization, relationships, karma and intros run **server-side**. The frontend only visualises and interacts.
- One app serves students, enterprises and individuals. Differences come from permissions, communities and features.
- **Infrastructure facts (owner):**
  - **Pipeline Experiment** is the *only* Supabase project, and it holds the real research data.
  - The commercial app will use a new project, **Pipeline V1**.
  - PitchIQ (a separate Supabase account) is unrelated; never touch it.
  - Beta 1.1 has no real data. The demo has no database.
- Planned domains: pipeline-networking.com (product, with `/app`, `/login`, `/signup`, `/enterprise`, `/universities`); experiments.* preserved; demo.* for demos. **No domain or deployment changes until approved.**
- **Karma:**
  - It informs routing but never overrides strength, trust or comfort.
  - No expiration.
  - Lifetime is public; the balance is private.
  - Refunds happen on non-completion.
  - Prices, rewards, money conversion, revenue share, routing weights and community incentives are **configurable, never hardcoded**.
- **Not yet approved:**
  - deleting the 31 merged branches;
  - deleting Beta 1.1 code (it is kept for reusable parts);
  - restructuring folders or Vercel Root Directories;
  - creating any Supabase or Vercel resources.

## Git and branches
- Work only on the assigned feature branch (currently `claude/intelligent-feynman-pign49`). Never push to `main`.
- **Do not merge to `main` or open PRs without the owner's explicit approval.**
- Small, focused commits; imperative messages prefixed by area (`Demo:`, `Experiment:`, `Landing:`, `Events:`, `Docs:`).
- Database migrations are **additive and numbered**. Check for numbering collisions with unmerged branches (e.g. `022` on `feature/group-competition`). Ship a rollback file with each migration, and regenerate `experiment/supabase/setup.sql` in the same commit.
- Don't delete remote branches without approval. PROJECT_STATUS.md lists the safe-to-delete ones.

## Security requirements (hard rules)
- **Production is off-limits without explicit owner approval.** That means: no production database writes, no migrations against production, no auth-settings changes, no Vercel deploys or env-var changes.
- `experiment/` holds **real personal data**. Never copy, export, print or commit participant data. Use synthetic fixtures only.
- Only publishable/anon keys may appear in browser code. **Never** commit or paste service-role / `sb_secret_` keys or `.env` values. Reuse the secret-key guard from `events/src/lib/supabase.ts`.
- All new tables: RLS on, deny by default. Writes go through SECURITY DEFINER RPCs with `set search_path = ''`, explicit `revoke`/`grant`, and caller checks.
- `events/supabase/migrations/0001_pipeline_events.sql` belongs only in the dedicated events project.
  - It now aborts if it detects experiment/landing tables, and it revokes only its own functions.
  - Still, never run it elsewhere.
  - New migrations must also scope every `revoke`/`grant` to the functions they create; never use `on all functions in schema`.
- Don't re-run experiment migration 023 in production: it resets the leaderboard allowlist.
- Anonymous endpoints need rate limits that fail closed, or captcha (Turnstile is already supported).
- If more access is needed (Supabase, Vercel, another repo), ask the owner and state exactly what and why. Prefer read-only.

## Installed skills (`.claude/skills/`, details in `.claude/skills/README.md`)
| Skill | When |
|---|---|
| `/impeccable` | Design critique, audit, polish, typeset, layout. Its hooks stay **off**; don't run `/impeccable hooks on` without approval. |
| `/frontend-design` | Choosing a visual direction for new UI. |
| `/web-design-guidelines` | Accessibility and interface-guideline review of UI code. |
| `/vercel-react-best-practices` | React performance: renders, bundles, data fetching. |
| `/vercel-composition-patterns` | Component API design and refactors. |
| `/supabase` | Any Supabase work (auth, RLS, migrations). |
| `/supabase-postgres-best-practices` | Schema, indexes, RLS policies, SQL functions, query performance. |
| `/webapp-testing` | Playwright-driven checks and screenshots (adapt the Python examples to Node). |

## Context compaction
When summarising or compacting this conversation, always preserve:
- **The product principles above**, and any new product decision the owner made, with its date.
- **Architectural decisions** (ARCHITECTURE.md §10 and PROJECT_STATUS.md §6) and anything newly agreed.
- **Unfinished tasks**: the current branch, uncommitted work, failing tests, and the next planned step.
- **Pending owner questions and approvals**: which actions were approved, and which were explicitly *not*.
- **Safety state**: that production must not be touched, and any access granted.
- File paths and line numbers of bugs being worked on.

Before ending a major milestone, update `PROJECT_STATUS.md` so the next session can resume without this conversation.
