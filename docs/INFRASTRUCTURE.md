# Infrastructure inventory

Last updated: 2026-12-07 (revised the same day after the owner's clarification).
There was no access from this environment to the Vercel or Supabase dashboards or
the live sites.

Evidence labels:
- **[O]**: confirmed by the owner (2026-12-07).
- **[V-repo]**: verified in the repository (file or commit cited).
- **[A]**: an assumption. It must be confirmed manually.
- **[?]**: unknown. See "Remaining manual checks".

**Repository for every app:** `github.com/trumanpauley/pipeline`. Production branch is
`main` **[A: Vercel default; confirm under Settings → Git]**.

---

## Supabase accounts and projects

| Account | Project | Used by | Data | Status |
|---|---|---|---|---|
| Owner's Harvard Supabase account | **Pipeline Experiment** (ref starts `pkvc…`) | experiment app **[V-repo]** and landing page **[V-repo]** (commit da775ba, "Point landing waitlist at the pipeline-experiment Supabase project") | **Real research participant data**, waitlist emails, group requests | **The only Supabase project** in this account **[O]**. **Must be preserved.** |
| Owner's Harvard Supabase account | **Pipeline V1** | the future commercial application | none yet | **Planned; not created** **[O]**. Creation needs approval of `docs/COMMERCIAL_ARCHITECTURE.md` §10. |
| A separate Supabase account | PitchIQ | an unrelated product | — | **Out of scope.** Unrelated to Pipeline **[O]**. Never touch it. |

**Consequences of "one project":**
- **Events has no database.** `events/supabase/migrations/0001_pipeline_events.sql` was never applied to a dedicated events project, because none exists **[O + inference]**. Any events deployment shows "Setup needed", or points at Pipeline Experiment if someone set its env vars to that project. The second case would be a misconfiguration; see the check below.
- **Beta 1.1 has no project of its own.** The owner confirms it holds no real personal data **[O]**. It was a local prototype. **One thing must still be confirmed:** that Beta 1.1's migrations (`supabase/migrations/001`, `002`) were **never run inside Pipeline Experiment**. If they were, an anonymously readable `public_profiles` view and an `auth.users` trigger would sit next to the research data. See `docs/SECURITY_REVIEW.md` §1a. This is a one-line read-only query.

---

## Applications

| App | Folder | Status | Domain | Vercel | Supabase | Auth | Real data |
|---|---|---|---|---|---|---|---|
| Landing | `landing/` | **Live** | pipeline-networking.com **[V-repo]** | Root Dir `landing` **[A]** | Pipeline Experiment **[V-repo]** | none (publishable key) | Yes: waitlist emails, group requests (stored in Pipeline Experiment) |
| Experiment | `experiment/` | **Live research. Protect.** | experiments.pipeline-networking.com **[O]**, plus its `*.vercel.app` production URL | Root Dir `experiment`, build `scripts/vercel-build.sh` **[V-repo]** | Pipeline Experiment **[O]** | anonymous sign-in, email OTP, optional phone; admins via email allowlist plus password | **Yes**: about 160 participants, relationships, referral tree, survey answers |
| `pipeline-experiment-dev` (Vercel project, named by ChatGPT's review) | probably `experiment/` **[A]** (only mention: `landing/CHALLENGE.md`) | Unknown: dev/test copy of the experiment | its own `*.vercel.app` **[A]** | Not in the repo | **Unknown: if it runs the real app, it uses Pipeline Experiment** (the only project) | as experiment | **Possibly** | 
| **Pipeline V1 (`apps/web`)** | `apps/web/` | **Local only; no Vercel project yet** | none | Root Dir `apps/web` (planned, `docs/V1_DEPLOYMENT.md`) | none yet; Pipeline V1 Staging planned | Google + email OTP (planned) | No |
| Investor demo | `demo/` | **Live demo** | demo.pipeline-networking.com **[V-repo, O]** | Vercel, Root Dir `demo` **[O, V-repo]** | **none**. No persistent user database **[O, V-repo]** | none | No (synthetic, in-browser) |
| Events | `events/` | **No database exists** **[O]**. Code is complete and tested. Treat it as **not in production use**. | none in the repo **[V-repo]** | **[?]** whether a Vercel project exists | none (would need its own project) | email OTP (designed) | **No** **[O + inference]** |
| Beta 1.1 | repo root | **Legacy local prototype, no real personal data** **[O]** | none | **[?]** A root-directory Vercel project may exist from Oct 2026 (commit 6a14a67) | none of its own **[O]** | email + password (designed) | **No** **[O]** |
| Design Lab | branch `design-lab` | archived concept | — | — | — | — | No |
| Commercial app (Pipeline V1) | (future `apps/web`) | **Planned** | pipeline-networking.com, eventually replacing the landing page **[O]** | new project, preview first | **Pipeline V1** (new) **[O]** | see COMMERCIAL_ARCHITECTURE §1 | — |

---

## Per-app detail

### Landing (pipeline-networking.com)
- **Deploy config:** `landing/vercel.json`. Static site, no build.
- **Dependencies in Pipeline Experiment:**
  - the `landing_waitlist` table (root `supabase/migrations/003_landing_waitlist.sql`, extended by experiment 017);
  - the `pipeline_challenge_leaderboard()` RPC (experiment 023, with a hand-maintained allowlist);
  - `submit_group_request()` (experiment 025; whether it is applied in production is **[?]**).
- **Future [O]:** pipeline-networking.com will host the commercial application itself. When that happens, the waitlist and leaderboard calls either stay pointed at Pipeline Experiment (read-only, anonymous RPCs) or move to Pipeline V1 with consent. See COMMERCIAL_ARCHITECTURE §2.

### Experiment (experiments.pipeline-networking.com)
- **Deploy config:** `experiment/vercel.json`. Invitation and slug rewrites go to `api/page`; `api/og` renders preview images.
- **Env var names (values never in the repo):** `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_PUBLIC_APP_URL`, `VITE_LANDING_URL`, `VITE_TURNSTILE_SITE_KEY`, `VITE_PHONE_AUTH`, `PIPELINE_DEMO`.
- **Database:** about 21 tables and 170 functions (migrations 001–021 and 023–025). See ARCHITECTURE.md §3.
- **Storage:** the `experiment-previews` bucket (public read, admin-only upload).
- **The highest-value asset in the company. All security work prioritises it.**

### Investor demo (demo.pipeline-networking.com)
- `demo/vercel.json`. No env vars, no backend, no persistent data **[O]**.
- Investor-facing: check changes on a Vercel preview before merging.

### Events
- **Database dependencies: none in practice.** Its schema targets a dedicated project that does not exist.
- **Live deployment:** unknown. The only remaining question is whether a Vercel project for `events/` exists; see the checks below.
- **Recommendation:**
  - Keep the code. It holds reusable patterns: OTP auth, the referral-chain invite model, and a DB test harness with concurrency tests.
  - Spend no further development time on it until there is a product decision.
  - If a Vercel project exists and is unused, pause or delete it, with approval.

### Beta 1.1
- No real data **[O]**. Development time stops here, except for:
  - (1) the one-line check that its schema is not inside Pipeline Experiment;
  - (2) salvaging reusable parts (resume parser, onboarding, RLS patterns), which `docs/REPO_RESTRUCTURE.md` §4 lists.
- Its anonymous `public_profiles` exposure is **not an active risk** unless that check finds its tables in Pipeline Experiment.

---

## Remaining manual checks (owner, read-only)

- **`pipeline-experiment-dev`:** the 7 checks in `docs/V1_DEPLOYMENT.md` → "pipeline-experiment-dev".

### Supabase: Pipeline Experiment
1. **Fingerprint query** (`docs/SECURITY_REVIEW.md` §2.1). It shows whether Beta 1.1 or events objects exist in this project. Expected result: `has_experiment_A = true`, `has_landing_A = true`, `has_events_B = false`, `has_beta11_C = false`.
2. The auth checklist and admin-account query in `docs/SECURITY_REVIEW.md` §2.2–2.4. These are the **top priority**.

### Vercel (vercel.com → your team)
For **each** project:
1. Project name and **Settings → General → Root Directory**: `landing`, `experiment`, `demo`, `events`, or blank (Beta 1.1).
2. **Settings → Domains.**
3. **Settings → Environment Variables:**
   - Note names only, and which environments use them.
   - For any `*SUPABASE_URL`, note only the first 4 characters of the ref.
   - **Check whether Preview uses Pipeline Experiment.** If it does, preview deployments of the experiment write real research rows when tested.
   - **For an events or Beta project, if one exists:** check that it does *not* point at Pipeline Experiment.
4. **Settings → Deployment Protection**: previews should be protected.
5. **Deployments**: the latest production deployment's commit, which shows whether production equals `main`.

### DNS
List every record for `pipeline-networking.com`. This is needed before HSTS `includeSubDomains`, and before the commercial app takes over the apex domain.

Send back names, the folder mapping, the first 4 ref characters and query results. **Never send keys, passwords or user data.**
