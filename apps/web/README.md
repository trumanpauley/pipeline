# Pipeline V1 web app (`apps/web`)

The commercial Pipeline web app: search-first warm introductions with several routes,
Maps-style. Vite 5, React 18 and strict TypeScript.

**Status: local foundation only.** Nothing here is deployed. No Supabase or Vercel resources
exist for it yet. By default it runs against an in-memory **local development backend with
synthetic data**, and the UI says so on every screen.

## Run

```bash
cd apps/web
npm ci
npm run dev        # http://localhost:5190 (local backend, synthetic data)
npm test           # vitest: routing, ledger, intro state machine, local API (consent, privacy, errors)
npm run typecheck
npm run build      # tsc --noEmit + vite build
npm run preview    # :5191
```

On the local backend, **Continue with Google** signs you in as the synthetic persona Jordan Lee.
An email code works for any address; the code is always `000000`. If the address is on
`halden.example` or `northgate.example`, you join that organisation, as a verified domain would.
State lives in `sessionStorage` (`pipeline-v1-local-state`). Close the tab to reset it.

## Backend switch

| `VITE_BACKEND` | Behaviour |
|---|---|
| `local` (the default in `npm run dev`) | `src/api/localApi.ts`: an in-memory implementation of the contract over `src/api/local/seed.ts` |
| `supabase` (the default in production builds) | `src/api/supabaseApi.ts`: calls RPCs in schema `api` using `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` |

`src/api/supabaseClient.ts` refuses secret or service-role keys in the browser, using the same guard as `events/`.
`.env.example` holds placeholders only. Never commit `.env` values.

## Architecture

```
src/
  api/
    types.ts                  contract types (docs/V1_API_CONTRACT.md §2), ApiError {code, detail}
    PipelineApi.ts            one method per RPC, plus RPC_NAMES
    supabaseApi.ts            RPC adapter (P0001 message → code, details → detail)
    localApi.ts               local backend that enforces D4 consent, D5 privacy, D6 target-only confirm,
                              D10 visibility, v0.2 errors, cooldowns and disputes
    local/seed.ts, state.ts   synthetic orgs, communities, 41 people, edges, past intros run through the real ledger
    backend.ts                selects and lazy-loads a backend
  core/                       pure logic with no React or I/O, unit-tested
    routing.ts                hop/route probability, karma clamped to ±0.05, diverse alternates, direct routes
    sha256.ts                 sync sha256 for route ids (matches the SQL)
    ledger.ts                 double-entry ledger: idempotent hold → settle | refund, exactly once; reconcile
    intro.ts                  intro state machine (forward, decline, accept, confirm, cancel, expire, dispute)
    config.ts                 routing and economy config (placeholders mirror the DB seed; never hardcoded in logic)
    comfort.ts                comfort bands, shown only as words
  auth/                       AuthAdapter: Supabase (Google OAuth, email OTP) or local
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
- **Verified locally:** typecheck, 100 unit tests (local API v0.3, route text) and the production build. Playwright journey at 390×844, 820×1180 and 1440×900 with no console errors (M4 set in `docs/screenshots/m4/`).
- **Not verified:** `supabaseApi.ts` has never run against a real database, because Pipeline V1 doesn't exist yet. Google OAuth and email OTP are simulated on the local backend. `vercel.json` (SPA rewrite, headers, report-only CSP) has not been deployed.

## Next steps to wire up Pipeline V1 (each needs owner approval)
1. Create the Pipeline V1 Supabase project, and apply `apps/web/supabase/` (owned by the database work).
2. Enable the Google provider and email OTP, then add the redirect URLs.
3. Set `VITE_BACKEND=supabase`, `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in a Vercel preview.
4. Run the UI against that preview, and add integration tests that run the local-API test cases against the SQL.
