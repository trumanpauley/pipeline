# Pipeline V1: deployment guide (owner steps)

**Status (2026-12-07): nothing described here has been created.** This session has no Vercel or
Supabase access: the network policy blocks both APIs, and creating resources needs owner approval.
Follow these steps in order. Each phase can be tested on its own before the next one starts.

| Phase | What you get | Cost | Touches existing production? |
|---|---|---|---|
| **A. Synthetic preview** | `apps/web` on a Vercel preview URL, running the **real V1 SQL** inside the browser (PGlite) with synthetic users. You can act as several people. Data stays in your browser. | Free (Vercel Hobby; see note) | No |
| **B. Pipeline V1 Staging (Supabase)** | The same preview, now signed in with real Supabase Auth against a staging database | Free (Supabase free tier, if your org has a free slot) | No |
| **C. Pipeline V1 production** | The production project for real users | Supabase Pro (~$25/month) plus Vercel Pro if commercial | No (new project and domain wiring need separate approval) |

> **Vercel plan note:** Vercel's Hobby plan is for non-commercial use. Phase A is a private
> evaluation preview, which is generally fine on Hobby, but a commercial launch needs Vercel Pro.
> Please confirm the plan you want; nothing in this guide upgrades anything.

---

## Phase A: synthetic preview on Vercel (no Supabase)

### A1. Create the Vercel project
1. Vercel dashboard → **Add New… → Project**.
2. **Import Git Repository** → `trumanpauley/pipeline` (grant the Vercel GitHub app access to this repository if asked).
3. **Project Name:** `pipeline-v1-preview`. This name is new, so it cannot collide with the
   existing projects (landing, demo, experiment, `pipeline-experiment-dev`).
4. **Framework Preset:** Vite.
5. **Root Directory:** click *Edit* → choose **`apps/web`**.
   - Until this branch is merged, `apps/web` exists only on the development branch. If the
     folder picker shows only `main`, type `apps/web` manually.
6. **Build and Output Settings:** leave the defaults. `apps/web/vercel.json` sets
   `npm run build` and `dist`, the SPA rewrite and the security headers.
7. **Environment Variables:** add them in A2 **before** the first deploy, or redeploy afterwards.
8. Click **Deploy**.
   - The first deploy builds `main`, Vercel's production branch, where `apps/web` does not exist
     yet, so it **fails harmlessly**. That is expected; nothing is published.

### A2. Environment variables (Settings → Environment Variables)
| Name | Value | Environments | Why |
|---|---|---|---|
| `VITE_BACKEND` | `sql-preview` | **Preview only** | The in-browser PGlite backend that runs the real V1 migrations and synthetic seed |
| `VITE_ALLOW_SYNTHETIC` | `1` | **Preview only** | Explicit opt-in. Without it, any build with a synthetic backend fails. |

- Add **nothing** for Production yet.
- The build refuses to produce a production build with synthetic data: if `VERCEL_ENV=production`
  and `VITE_BACKEND` is not `supabase`, `vite build` fails. A synthetic build also always shows a
  persistent "Synthetic preview" notice on every screen. So synthetic data can never be served
  silently as the live product.
- No secrets are involved in phase A.

### A3. Deploy the development branch
1. Project → **Deployments** → *Create Deployment* (or push any commit) → branch
   **`claude/intelligent-feynman-pign49`**.
2. When it finishes, open the **branch URL**. It is stable across pushes:
   `pipeline-v1-preview-git-claude-intelligent-feynman-pign49-<team>.vercel.app` (Vercel shortens long names; copy it from the deployment page).
3. **Deployment Protection** (Settings → Deployment Protection): the default *Vercel
   Authentication / Standard Protection* keeps preview URLs private to your Vercel team. Keep it
   on. To let a tester in, use **Sharable Links** on that deployment rather than turning
   protection off.
4. **Optional:** to stop this project building for commits that don't touch `apps/web`, go to
   Settings → Git → **Ignored Build Step** → *Custom* → `git diff HEAD^ HEAD --quiet -- .`
   (the command runs inside the Root Directory).

### A4. What to try in the preview
- **Sign in → "Act as":** pick a seed user, or create a new one and go through onboarding.
- **Test an introduction end to end with three identities:**
  1. As the requester: search, open a person, choose a route, request.
  2. Switch to the intermediary: open the inbox and forward.
  3. Switch to the target: accept, then confirm.
  4. Switch back: the karma has settled. Check the timeline and notifications.
- **Dev panel:** advance time to trigger expiry and refunds, and **Reset** to restore the seed.
- Data lives in your browser only (IndexedDB) and resets on Reset. Nothing is sent anywhere.

### Safety of phase A
- The existing Vercel projects already build preview deployments of this branch. That's harmless:
  their production deployments come only from `main`.
- A new project does **not** change any existing project, domain or environment variable.

---

## Phase B: connect Pipeline V1 Staging (Supabase)

Do this only after approving the creation of a Supabase project. Use a **separate project** for
staging, never Pipeline Experiment.

1. **Create the project:** follow `apps/web/supabase/README.md` → "Owner steps" §1, but name it
   **Pipeline V1 Staging**.
   - Use the free tier if your Supabase organization has a free project slot. If Pipeline
     Experiment already uses the org's free allowance, Supabase will ask for a paid plan: **stop and
     decide**.
   - Free projects pause after about a week of inactivity; that's acceptable for staging.
2. **Auth:** README §2.
   - Google provider (needs a Google Cloud OAuth client; README §2.2) and email OTP.
   - **Confirm email ON. Anonymous sign-ins OFF.** PKCE, which the app already uses.
3. **Redirect URLs** (Authentication → URL Configuration). Use exact URLs, **no `*.vercel.app` wildcard**:
   - **Site URL:** the branch URL from A3, e.g. `https://pipeline-v1-preview-git-…-<team>.vercel.app`
   - **Redirect URLs:**
     - `https://<that branch URL>/login`
     - `https://<that branch URL>/app/**`
     - `http://localhost:5190/**`
   - Add the Supabase callback `https://<staging-ref>.supabase.co/auth/v1/callback` to the
     Google OAuth client's authorised redirect URIs.
4. **Data API:** expose **`api` only** (README §3).
5. **pg_cron:** enable it before the migrations (README §4).
6. **Apply the migrations:** README §5. With the Supabase CLI:
   ```bash
   cd apps/web
   supabase link --project-ref <staging-ref>
   supabase db push --dry-run
   supabase db push
   ```
   - The dry run must list only the files in `apps/web/supabase/migrations/`: six from milestone 3,
     plus the milestone 4 additions numbered `…0007` and up.
   - Each file runs in its own transaction and aborts if it detects Pipeline Experiment, Events or
     landing tables.
   - **Optional, staging only:** load `seed/synthetic.sql` for test data. Never load it in production.
7. **Verify:** run the README §6 queries, then run the Security Advisor.
8. **Point the preview at staging** (Vercel → Settings → Environment Variables, Preview scope):
   | Name | Value |
   |---|---|
   | `VITE_BACKEND` | `supabase` |
   | `VITE_SUPABASE_URL` | `https://<staging-ref>.supabase.co` |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | the **publishable** key (`sb_publishable_…`) |

   - Delete `VITE_ALLOW_SYNTHETIC`, then redeploy.
   - **Never** paste a `service_role` or `sb_secret_` key; the app refuses to start with one.
9. **Test with real accounts:** sign up two or three real accounts (yours plus test inboxes) and
   repeat A4. Because staging is a real database, this is the first test of:
   - real Supabase Auth, sessions and PostgREST;
   - Supabase's own role and grant setup;
   - `account_delete` removing the `auth.users` row (see `apps/web/supabase/README.md` →
     "Account deletion on real Supabase").
   - Record the results in `PROJECT_STATUS.md`.

> **To keep a synthetic preview as well,** create a second Vercel project (e.g.
> `pipeline-v1-synthetic`) with the phase A variables. One project should never mix the two modes.

---

## Phase C: production (needs separate approval)

1. Create **Pipeline V1** (Pro plan) exactly as in phase B. Use a new Google OAuth client, or
   add the production origins to the existing one. Configure custom SMTP.
2. Vercel production for `pipeline-v1-preview`, or a renamed project:
   - Production environment variables: `VITE_BACKEND=supabase` plus the production URL and key.
   - The production branch stays `main`, so nothing goes live until you approve a merge.
3. Domains (pipeline-networking.com `/app`, `/login`, `/signup`) are a separate, approved change.
   That domain currently serves `landing/`, so moving it needs a routing plan
   (`docs/COMMERCIAL_ARCHITECTURE.md` §2).
4. Before real users:
   - Run the launch blockers in `PROJECT_STATUS.md` §7.
   - Turn the report-only CSP into an enforced one after a clean preview
     (`docs/SECURITY_HEADERS.md`).

---

## `pipeline-experiment-dev`: what the repository says, and what to check

**What the repository shows:**
- The only mention is in `landing/CHALLENGE.md`, written on 2026-11-29 for the Pipeline Challenge
  leaderboard. It refers to "the experiment (production or `pipeline-experiment-dev`)" and asks you
  to compare their `VITE_SUPABASE_URL` project references. So it is **a second Vercel project for
  the experiment app**, most likely with Root Directory `experiment`, used for development or
  testing.
- No file in the repo configures it. Vercel project settings live outside the repository.
- The experiment's build script (`experiment/scripts/vercel-build.sh`) supports two modes:
  - the real app, which needs `VITE_SUPABASE_URL` and the publishable key;
  - `PIPELINE_DEMO=1`, a browser-only demo with no Supabase.

  A dev project is configured as one of these two.
- There is only one Supabase project (Pipeline Experiment). So if `pipeline-experiment-dev` runs
  the real app, **it reads and writes the real research database**, unless its variables point
  nowhere.

**Risks if it uses Pipeline Experiment:**
1. Test sign-ups and answers mix into real research data.
2. Its URL is probably in Pipeline Experiment's Auth redirect allowlist, which widens the
   magic-link risk (SECURITY_REVIEW §2.2 #7).
3. Its builds may run older code (from whichever branch it tracks) against the live database.

**Please check in Vercel (read-only), then send back the answers.** Names and booleans only; never
send keys.

| # | Where | What to record |
|---|---|---|
| 1 | Project → Settings → General | Root Directory; Framework; Build Command override (if any) |
| 2 | Settings → Git | Connected repository; **Production Branch**; whether preview deployments are on |
| 3 | Settings → Environment Variables | Which names exist per environment (Production / Preview / Development). Does `PIPELINE_DEMO=1` exist? Does `VITE_SUPABASE_URL` contain the ref starting `pkvc…` (yes/no)? |
| 4 | Settings → Domains | Any custom domain, or only `*.vercel.app` |
| 5 | Deployments | Date and branch of the latest production deployment; is it still receiving deployments? |
| 6 | Settings → Deployment Protection | Standard, All Deployments, or off |
| 7 | Supabase (Pipeline Experiment) → Authentication → URL Configuration | Is any `pipeline-experiment-dev…vercel.app` URL in the redirect list? |

**Recommendation:**
- **If it uses the real database and has no current purpose:** pause it (Settings → General →
  Pause, if available, or remove its env vars and redeploy), and remove its URL from the redirect
  allowlist. **This changes a deployment, so do it only once you decide.**
- **If it is a `PIPELINE_DEMO=1` demo,** it is harmless. Keep it or delete it as you prefer.
