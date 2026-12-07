# Repository restructuring: proposal and recovery plan

**Status: PROPOSAL (2026-12-07). Nothing has been moved, deleted or retagged.**

Per the owner (2026-12-07):
- Do not delete the 31 merged branches yet.
- Do not retire Beta 1.1 until it is verified.
- Do not change Vercel Root Directory settings until a migration plan is approved.
- Establish recovery points before any destructive change.

## 1. Target layout

```
pipeline/
├── apps/
│   ├── web/          NEW: commercial product (pipeline-networking.com later)
│   ├── landing/      ← landing/      (until absorbed into apps/web)
│   ├── demo/         ← demo/
│   ├── experiment/   ← experiment/
│   ├── events/       ← events/
│   └── beta/         ← root index.html, app.js, styles.css, supabase-*.js, supabase/  (frozen)
├── packages/
│   ├── brand/        logo SVGs and PNGs, tokens.css (DESIGN.md §2–4), build_brand.py
│   ├── ui/           Sheet, Button, Avatar, KarmaMark, ComfortDial, NetworkGraph (from demo/)
│   ├── core/         pure TS: routing scorer, karma rules, comfort bands, shared types (unit-tested)
│   └── supabase/     client factory with env validation and the secret-key guard (from events/)
├── docs/
├── .github/workflows/
└── package.json      npm workspaces: ["apps/*", "packages/*"]
```

**Step 0 needs no folder moves.** `apps/web` and `packages/*` can be added next to the
current folders, with npm workspaces covering both the old and new paths. Existing
Vercel projects keep working untouched.

## 2. Migration plan for existing apps (needs approval; one app at a time)

For each app, in the order demo → events → landing → experiment (riskiest last):

1. **Before the move**, check in Vercel that the project builds from `main` and note its Root Directory.
2. In one PR, use `git mv <app> apps/<app>`, update relative paths (experiment's `api/` and `includeFiles` paths, landing tools) and CI paths.
3. Open the PR. Vercel's preview build for that project will **fail** until its Root Directory changes. That is expected.
4. Coordinate the **owner action** just before merging: Vercel → project → Settings → General → Root Directory: `<app>` → `apps/<app>`.
5. Merge, watch the production deployment, and smoke-test the domain.
6. **Rollback:** revert the PR and set the Root Directory back. Both are instant.

The experiment goes last and only during a quiet period. Its invitation links must keep
working (`/join/:token`, `/:slug/:token`), so run the e2e suite against the preview before
merging.

## 3. Recovery points (before any destructive change)

Proposed commands, run **only after owner approval**:

```bash
# Tag main before restructuring
git tag -a pre-restructure-2026-12 origin/main -m "Recovery point before repo restructure"

# Preserve the unmerged / historical branches as tags (branches can then be deleted safely later)
git tag -a archive/design-lab              origin/design-lab              -m "Three UX concepts + original Beta history"
git tag -a archive/group-competition       origin/feature/group-competition -m "Migration 022 + group leaderboard A/B (unmerged)"
git tag -a archive/dunster-broadcast       origin/feature/dunster-broadcast -m "Early broadcast links (superseded by #36)"

git push origin --tags
```

- **Branch deletion** of the 31 squash-merged branches, listed in PROJECT_STATUS.md §2, comes **only after** these tags exist and the owner approves. Every one is patch-equivalent to a commit on `main` (verified with `git cherry`), so deleting them loses no code. Tagging them too costs nothing if extra caution is wanted.
- **Database recovery points:** before any production migration, take a Supabase backup (Database → Backups) or a `pg_dump --schema-only` + data export by the owner, and keep the rollback SQL file next to the migration.

## 4. Reusable functionality from earlier versions

| Source | What | Reuse in | Notes |
|---|---|---|---|
| Beta 1.1 `app.js` (resume parser: PDF.js + JSZip, positioned text, font-weight signals, section/entry JSON, review UI) | Fast profile creation from a resume | `apps/web` onboarding | Extract it into `packages/core/resume` as a pure module with tests. Load the libraries from npm rather than unpinned CDNs. |
| Beta 1.1 `supabase/migrations/001` RLS patterns | Users can't self-verify memberships; only the addressee can confirm acquaintances; owner-scoped storage | `apps/web` schema | Fix the anonymous `public_profiles` exposure in the reused version. |
| Beta 1.1 onboarding flow and the 17 seeded Harvard groups | First-run flow, a university seed | `apps/web` onboarding, a Harvard pilot seed | |
| Beta 1.1 Opportunities board (localStorage only) | Concept: jobs and collaborations within communities | Later feature (P3) | Must not become a feed. |
| `design-lab` `js/graph.js` (Dijkstra pathways, BFS degrees, deterministic recommendation scoring) and the three concepts | Graph utilities and UX references | `packages/core` tests and benchmarks, design reference | |
| `demo/` components (NetworkGraph, ComfortDial, Sheet, KarmaMark, AltRoutes, IntroSheet) and store/ledger rules | The product interaction model | `packages/ui` and `packages/core` | The demo keeps its own copies until it is ported, so the investor demo never breaks. |
| `experiment/` security pattern: RLS deny-by-default, SECURITY DEFINER with pinned `search_path`, explicit grants, salted IP/device hashes | DB conventions | `apps/web` migrations | Already codified in CLAUDE.md. |
| `experiment/` invitation model: 122-bit single-use tokens, lifecycle events, bot filtering, OG previews (`api/page.js`, `api/og.js`) | Viral invites with good link previews | `apps/web` invites | |
| `experiment/` ABC v2 response design: stored wording and order, null never coerced to 0 | Research-grade data capture | Comfort and relationship capture | |
| `events/` DB test harness: local Postgres, functional and concurrency races, privilege snapshot | Testing DB invariants | `apps/web` ledger and intro tests | |
| `events/` Supabase client secret-key guard and CSV formula-injection guard | Safety utilities | `packages/supabase`, `packages/core` | |
| `landing/tools/build_brand.py` + `logo-geometry.json` | A single source for the logo | `packages/brand` | Today it writes only to `landing/`; the other apps hold copies. |
