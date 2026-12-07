# Pipeline V1 web app (`apps/web`)

The commercial Pipeline web app: search-first warm introductions with several routes,
Maps-style. Vite 5, React 18 and strict TypeScript.

**Status: local foundation only.** Nothing here is deployed. No Supabase or Vercel resources
exist for it yet. By default `npm run dev` runs the **real Pipeline V1 SQL inside the browser** (PGlite)
with **synthetic data**, and the UI says so on every screen.

## Run

```bash
cd apps/web
npm ci
npm run dev            # http://localhost:5190, sql-preview: the real SQL in PGlite, synthetic users
npm run dev:local      # the in-memory TypeScript backend instead
npm test               # all vitest: core, local API, build guard, and the PGlite SQL tests
npm run test:sql       # only the PGlite SQL tests: contract, end-to-end journeys, parity (~25 s)
npm run typecheck
VITE_BACKEND=supabase npm run build   # a real build (tsc --noEmit + vite build)
npm run build:preview  # a synthetic sql-preview build (VITE_BACKEND=sql-preview VITE_ALLOW_SYNTHETIC=1)
npm run preview        # serves dist/ on :5191
```

## Backend modes (`VITE_BACKEND`)

| Mode | What runs | Data |
|---|---|---|
| `sql-preview` (default for `npm run dev`) | `src/api/pglite/`: PGlite runs `supabase/tests/supabase_stub.sql`, every file in `supabase/migrations/` (globbed, so new migrations are picked up) and `supabase/seed/synthetic.sql`, unmodified. RPCs go through the production adapter `supabaseApi.ts` over a PostgREST-shaped shim. | Synthetic: 60 seed people, 2 orgs, 8 communities |
| `local` | `src/api/localApi.ts`: the in-memory TypeScript implementation of the contract over `src/api/local/seed.ts` | Synthetic: 41 people |
| `supabase` | `src/api/supabaseApi.ts`: RPCs in schema `api` using `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` | Real (Pipeline V1, not created yet) |

On `local`, **Continue with Google** signs in as the synthetic persona Jordan Lee, any email works with
code `000000` (`halden.example` / `northgate.example` join that organisation), and state lives in
`sessionStorage` (`pipeline-v1-local-state`) until the tab closes.

**Production safety** (`src/api/backendMode.ts`, unit-tested, enforced in `vite.config.ts`):
- `vite build` fails if `VITE_BACKEND` is unset or unknown.
- It fails if `VERCEL_ENV=production` and `VITE_BACKEND` is not `supabase`, whatever else is set.
- A synthetic build (`sql-preview` or `local`) also needs `VITE_ALLOW_SYNTHETIC=1`.
- A `supabase` build replaces both synthetic backends with a stub (`src/api/syntheticStub.ts`): PGlite,
  the SQL files and the seed data are not in `dist/` at all.
- At runtime every synthetic backend shows the persistent synthetic-data notice (`Backend.synthetic`).
- With `supabase`, missing or unsafe env vars show a configuration screen. There is never a fallback to synthetic data.

`src/api/supabaseClient.ts` refuses secret or service-role keys in the browser, using the same guard as `events/`.
`.env.example` holds placeholders only. Never commit `.env` values.

### The SQL preview (`sql-preview`)
- **Sign in:** "Continue with Google" acts as the seed user Ada Quispe. Any email with code `000000`
  signs in as that address; a new address creates a new synthetic user, who goes through the real
  onboarding (`api.profile_upsert`). Domains `college.harvard.example.edu` and `meridian.example.com`
  match the seed organisations.
- **Preview tools** (floating button, bottom left; `VITE_DEVPANEL=off` hides it): act as any synthetic
  user (the list shows who has requests waiting), create a new user, advance simulated time (+24 h,
  +72 h, +7 d), run the expiry job, check the ledger (`app.reconcile()`) and reset. This lets one browser
  play requester → intermediary → target.
- **Time:** PGlite has no pg_cron (migration 0006 skips scheduling). "Advance time" moves every intro's
  timestamps and rate-limit windows back by N hours, then runs `app.intro_expire_due()`. Append-only
  ledger and audit rows keep their real timestamps.
- **Persistence:** IndexedDB (`idb://pipeline-v1-preview`), rebuilt automatically when any SQL file
  changes; `VITE_PREVIEW_PERSIST=0` keeps it in memory. Use one tab at a time. Identity is per tab
  (sessionStorage). Reset (dev panel, or You → Reset) deletes the database.
- **Cost:** first load ~8 s locally (16 MB of WebAssembly and data, migrations, seed), reloads ~1.4 s.
  None of it loads in a supabase build.
- **Extensions:** citext, pg_trgm and pgcrypto come from PGlite's contrib bundle; nothing is patched.

### Parity: the SQL is the source of truth
`src/core/routing.ts` is a port of `app.hop_z` and `app.routes_find_core`; `src/core/routeGraph.ts`
mirrors the D4/D5 eligibility rules and the feature formulas; `src/core/funding.ts` mirrors
`app.funding_options`. `src/api/pglite/parity.test.ts` checks them against the SQL on hand-built,
random and seed graphs (route node sequences, order, recommended flag, band, price, funding options),
and checks that ledger outcomes after settle and refund match `localApi`. `localApi.ts` builds its
routing input with `routingInputFromSnapshot` and its funding options with `fundingOptions`, so
`routes_find` is checked strictly against the SQL too. v0.3 behaviours the SQL does not have yet
(closing a request when consent is revoked on an unreached hop, the export rate limit, `org_policy_set`
validation) assert the local side and print the SQL as pending; they become strict once the SQL has them.

## Architecture

```
src/
  api/
    types.ts                  contract types (docs/V1_API_CONTRACT.md §2), ApiError {code, detail}
    PipelineApi.ts            one method per RPC, plus RPC_NAMES
    supabaseApi.ts            RPC adapter (P0001 message → code, details → detail)
    backendMode.ts            VITE_BACKEND parsing and the build guard (pure, tested)
    pglite/                   sql-preview: db.ts (PGlite + the real SQL), pgliteApi.ts (supabaseApi over a
                              PostgREST shim), controls.ts + DevPanel.tsx (act as, time, reset), tests
    localApi.ts               local backend that enforces D4 consent, D5 privacy, D6 target-only confirm,
                              D10 visibility, v0.2 errors, cooldowns and disputes
    local/seed.ts, state.ts   synthetic orgs, communities, 41 people, edges, past intros run through the real ledger
    backend.ts                selects and lazy-loads a backend (supabase | sql-preview | local)
  core/                       pure logic with no React or I/O, unit-tested
    routing.ts                port of app.hop_z / app.routes_find_core: scoring, bounded search, diversity
    routeGraph.ts             D4/D5 eligibility and features from a table snapshot (as the SQL)
    funding.ts                port of app.funding_options
    sha256.ts                 sync sha256 for route ids (matches the SQL)
    ledger.ts                 double-entry ledger: idempotent hold → settle | refund, exactly once; reconcile
    intro.ts                  intro state machine (forward, decline, accept, confirm, cancel, expire, dispute)
    config.ts                 routing and economy config (placeholders mirror the DB seed; never hardcoded in logic)
    comfort.ts                comfort bands, shown only as words
  auth/                       AuthAdapter: Supabase (Google OAuth, email OTP), local, or syntheticAuth (act as)
  app/                        authenticated SPA under /app (code-split)
    pages/                    Search, Person (routes, what-if, composer), Intros, Communities, You, Onboarding
  components/                 NetworkMap, ComfortDial, Sheet (focus trap), UI atoms
  pages/                      public: /, /login, /signup
```

Routes: `/`, `/login`, `/signup`, `/app`, `/app/p/:handle`, `/app/c`, `/app/c/:slug`, `/app/intros`,
`/app/intros/:id`, `/app/notifications`, `/app/privacy`, `/app/org/:slug`, `/app/you`, `/app/onboarding`.

### Product rules the code keeps
- Comfort is private and directional. It is shown only as words, and only to the person who rated. No RPC returns anyone else's comfort.
- Lifetime karma is public. The balance appears only on the user's own chip and the You page.
- Declines are silent. The requester sees who holds a request while it is open, and nobody once it is resolved.
- A route that exists only under an unsaved what-if is refused by the server. The composer saves that comfort first and says so.
- Direct routes are free, and nothing is held for them.
- There is no feed, follower count or like.

## Verified vs assumed
- **Verified locally:** typecheck; `npm test` (core, local API v0.3, route text, build guard, and the PGlite SQL tests:
  contract, end-to-end journeys through the real SQL, routes_find parity SQL ↔ core on four graphs
  including the seed, ledger parity SQL ↔ local API); `VITE_BACKEND=supabase` and `sql-preview` builds;
  the build guard refusing `VERCEL_ENV=production` with a synthetic backend; a Playwright smoke test of
  the sql-preview build at 390×844, 820×1180 and 1440×900 (load, act as a seed user, search, routes)
  and of sign-up through onboarding, with no console errors.
- **Not verified:** `supabaseApi.ts` has never run against a real Supabase project (it has run against
  the same SQL in PGlite through a PostgREST-shaped shim, not PostgREST itself). Google OAuth and email
  OTP are simulated. `vercel.json` has not been deployed; its report-only CSP would need
  `'wasm-unsafe-eval'` for a hosted sql-preview build.
- **UI (M4):** Playwright journey at 390×844, 820×1180 and 1440×900 with no console errors (screenshots in `docs/screenshots/m4/`).

## Next steps to wire up Pipeline V1 (each needs owner approval)
1. Create the Pipeline V1 Supabase project, and apply `apps/web/supabase/` (owned by the database work).
2. Enable the Google provider and email OTP, then add the redirect URLs.
3. Set `VITE_BACKEND=supabase`, `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in a Vercel preview.
4. Run the UI against that preview, and add integration tests that run the local-API test cases against the SQL.
