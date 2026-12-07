# Infrastructure inventory

Last updated: 2026-12-07. Sources: repository files and git history only. There was no
access to the Vercel or Supabase dashboards, and the live sites are blocked from this
environment's network.

Evidence labels:
- **[V-repo]**: verified in the repository (file or commit cited).
- **[A]**: an assumption or inference. It must be confirmed manually.
- **[?]**: unknown. See "Manual checks" at the end.

**Repository for every app:** `github.com/trumanpauley/pipeline`. Production branch is
`main` for all of them **[A: Vercel's default; confirm under each project's Settings → Git]**.

---

## Summary table

| App | Folder | Status | Domain | Vercel project | Supabase project | Auth | Real data? |
|---|---|---|---|---|---|---|---|
| Landing | `landing/` | **Live** | pipeline-networking.com **[V-repo]** (`landing/index.html` canonical) | Root Dir `landing` **[A]** | **"pipeline-experiment"**, ref `pkvc…` **[V-repo]** (`landing/config.js`, commit da775ba "Point landing waitlist at the pipeline-experiment Supabase project") | None (anon key) | **Yes**: waitlist emails, group requests |
| Experiment | `experiment/` | **Live, research** | experiments.pipeline-networking.com **[A: from owner]**. Also a `*.vercel.app` production URL; README mentions `pipeline-experiment.vercel.app` **[V-repo]** | Root Dir `experiment`, build `scripts/vercel-build.sh` **[V-repo]**. A second "demo" project with `PIPELINE_DEMO=1` may exist **[A]** | **"pipeline-experiment"**, the same project as landing **[V-repo, see above]** | Anonymous sign-in, optional email OTP, optional phone (`VITE_PHONE_AUTH`); admin by email allowlist | **Yes**: ~160 participants, relationships, referral tree, survey responses |
| Product demo | `demo/` | **Live, demo** | demo.pipeline-networking.com **[V-repo]** (`demo/README.md`) | Root Dir `demo` **[V-repo README]** | **None** **[V-repo]** | None | **No**: synthetic only |
| Events | `events/` | **[?] Unknown.** Built and tested. Last commit 2026-11-12; README example date 2026-12-05 | **[?]** No domain anywhere in the repo | Root Dir `events` **[V-repo README]**; whether it exists **[?]** | A **separate, dedicated** project per its README **[V-repo intent]**; whether it was created **[?]** | Email 6-digit OTP | **[?]** Possibly guest names and emails |
| Beta 1.1 | repo root | **[?] Status unknown. Treat as possibly live with real users.** Made public 2026-10-13 (commit 6e8cdb1 "made link public and started beta 1.1") | **[?]** | A root-directory Vercel project that runs `node generate-supabase-config.js` at build **[A]** (commit 6a14a67 "Updates so envi variables in Varcel work") | **[?]** Its own project, from Vercel env `SUPABASE_URL` / `VITE_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_URL`. The experiment README calls it "the existing Pipeline app" and advises a separate project **[V-repo]**, but sharing was possible **[A]** | Email + password, username, password reset | **[?] Possibly**: profiles, resume-derived entries, group memberships, profile photos |
| Design Lab | branch `design-lab` | Archived concept, not deployed **[A]** | — | — | None | — | No |

---

## Per-app detail

### Landing (pipeline-networking.com)
- **Deploy config:** `landing/vercel.json` (headers only; static site, no build).
- **Database dependencies** in project "pipeline-experiment":
  - the `landing_waitlist` table (root `supabase/migrations/003_landing_waitlist.sql`, extended by experiment 017);
  - the `pipeline_challenge_leaderboard()` RPC (experiment 023, needs a hand-maintained allowlist);
  - `submit_group_request()` (experiment 025; commit history says "not yet run" **[?]**).
- **Keys:** the publishable key is committed in `landing/config.js`. That is fine for browser code. There is no secret key **[V-repo]**.
- **Future:** per the owner's plan, pipeline-networking.com becomes the commercial product. The landing page moves to the product's public routes. That is not done yet and needs approval.

### Experiment (experiments.pipeline-networking.com)
- **Deploy config:** `experiment/vercel.json`. Rewrites `/join/:token`, `/i/:token`, `/:slug` and `/:slug/:token` to the `api/page` function (Open Graph tags). `api/og` renders preview images.
- **Env var names (values never in the repo):**
  - `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`;
  - `VITE_PUBLIC_APP_URL`, `VITE_LANDING_URL`;
  - `VITE_TURNSTILE_SITE_KEY`, `VITE_PHONE_AUTH`, `PIPELINE_DEMO`.
  - The functions also accept `SUPABASE_URL` / `SUPABASE_PUBLISHABLE_KEY`.
- **Database:** about 21 tables and 170 functions (migrations 001–021 and 023–025; 022 is unmerged); see ARCHITECTURE.md §3. It also hosts landing's objects.
- **Storage:** the preview-image bucket from migration 016. It is public-read, and only admins can upload.
- **Auth settings it relies on:** anonymous sign-ins ON; email OTP; optionally phone. Site URL and redirect URLs must include the production domain (README §1.4).

### Demo (demo.pipeline-networking.com)
- **Deploy config:** `demo/vercel.json` (SPA rewrite). No env vars, no backend. Investor-facing: **don't break it**. Changes should be checked on a preview URL before merging.

### Events
- **Deploy config:** `events/vercel.json` (SPA rewrite and headers).
- **Env vars:** `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`.
- **Database:** seven `event_*` tables. Hosts are created only from the SQL editor (`admin_create_event`, `admin_add_host`).
- **Auth settings it relies on:** email OTP with the custom template `supabase/templates/otp-code.html`. "Confirm email" must be ON.

### Beta 1.1
- **Deploy config:** no `vercel.json` or `package.json` in the repo. The build command must be set in the Vercel dashboard **[A]**.
- **Database:**
  - tables: profiles, profile_entries, groups (17 seeded Harvard groups), group_memberships, follows, acquaintances, opportunities, saved_opportunities;
  - a trigger that creates a `profiles` row for every new auth user;
  - a private `profile-photos` bucket;
  - the `public_profiles` view, readable by anonymous visitors.
- **Unique functionality worth keeping:**
  - the in-browser resume parser (PDF.js + JSZip, with structure-preserving extraction and a review flow);
  - the onboarding flow;
  - RLS patterns that block self-verification and allow confirmation only by the addressee;
  - the Opportunities board concept.
- **Do not retire** until the checks below are done (owner instruction, 2026-12-07).

---

## Manual checks (owner)

Each check is read-only. **Don't change anything while checking.**

### Vercel (vercel.com → your team)
For **each** project in the team list:
1. **Project name**, and **Settings → General → Root Directory**. This maps the project to a folder: `landing`, `experiment`, `demo`, `events`, or blank, meaning the repo root and Beta 1.1.
2. **Settings → Git**: connected repository and **Production Branch** (expected `main`).
3. **Settings → Domains**: every domain attached. Note any `*.vercel.app` production URL too.
4. **Settings → Environment Variables**:
   - Note **names only** and which environments (Production / Preview / Development) each is set for.
   - For `VITE_SUPABASE_URL` or `SUPABASE_URL`, note only the **first 4 characters of the project ref**, e.g. `pkvc`. That identifies the Supabase project without sharing it.
   - **Important:** check whether **Preview** uses the same Supabase URL as Production. If it does, preview deployments write to production data.
5. **Settings → Deployment Protection**: whether Vercel Authentication protects preview URLs. It should, so previews stay private.
6. **Deployments** tab: the date of the latest production deployment and its commit. This tells us whether production equals current `main`.
7. Build settings for the root-directory project (Beta 1.1): its **Build Command** and **Output Directory**.

### Supabase (supabase.com/dashboard)
For **each** project in the organization:
1. **Project name** and the first 4 characters of its ref (in the URL `…/project/<ref>`). Match these to the Vercel env vars above.
2. Run the read-only, **counts-only** queries in `docs/SECURITY_REVIEW.md`. They show whether a project has real users (Beta 1.1, events) without exposing anyone.
3. The auth settings checklist in `docs/SECURITY_REVIEW.md`.

### DNS (your domain registrar or Vercel DNS)
List every record for `pipeline-networking.com`, including any subdomain that is not on Vercel. This is needed before HSTS `includeSubDomains`.

Send the results (names, folder mapping, the first 4 ref characters, counts) back to Claude. **Never send keys, passwords or user data.**
