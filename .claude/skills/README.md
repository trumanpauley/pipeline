# Project skills

Agent skills installed at the project level so every Claude Code session on this
repository can use them. Each folder is a verbatim copy of the upstream skill at
the commit listed below. Nothing here installs hooks, changes permissions, or
runs on its own.

Installed 2026-12-07 after reviewing each skill's files.

| Skill (invoke as) | Source | Commit | License | Use it for |
|---|---|---|---|---|
| `frontend-design` | github.com/anthropics/skills `skills/frontend-design` | c82f95b | see LICENSE.txt | Picking a visual direction and avoiding templated UI before you build or reshape a screen |
| `impeccable` | github.com/pbakaus/impeccable `.claude/skills/impeccable` | 2c8eadf (v4.13.1) | Apache-2.0 | Design critique, audit, polish, typesetting, layout and `DESIGN.md` work. Sub-commands include `/impeccable critique`, `audit`, `polish`, `typeset`, `layout`, `quieter` and `adapt` |
| `web-design-guidelines` | github.com/vercel-labs/agent-skills `skills/web-design-guidelines` | 5a37a63 | MIT (frontmatter) | Checking UI code against Vercel's Web Interface Guidelines: accessibility, forms, focus and motion |
| `vercel-react-best-practices` | github.com/vercel-labs/agent-skills `skills/react-best-practices` | 5a37a63 | MIT (frontmatter) | React performance: re-renders, bundle size and data fetching |
| `vercel-composition-patterns` | github.com/vercel-labs/agent-skills `skills/composition-patterns` | 5a37a63 | MIT (frontmatter) | Component API design: compound components, and reducing boolean-prop sprawl |
| `supabase` | github.com/supabase/agent-skills `skills/supabase` | c9be0e9 | see LICENSE | Any Supabase task: auth, RLS, migrations, supabase-js |
| `supabase-postgres-best-practices` | github.com/supabase/agent-skills `skills/supabase-postgres-best-practices` | c9be0e9 | see LICENSE | Schema, indexes, RLS policies, query performance and SQL functions |
| `webapp-testing` | github.com/anthropics/skills `skills/webapp-testing` | c82f95b | see LICENSE.txt | Driving local apps with Playwright, taking screenshots and reading console logs |

## How to invoke

- Type `/<skill-name>` in Claude Code, for example `/impeccable critique demo/src/pages/pipelineFirst/Home.tsx`.
- Or describe the task. Claude loads a skill automatically when its description matches.

## Notes and cautions (from review)

- **impeccable**: `scripts/impeccable` downloads a prebuilt engine binary from
  `github.com/pbakaus/impeccable/releases` on first use. It checks the download's
  SHA-256 against `scripts/engine-checksums.txt` before running it. If the network
  blocks the download, the skill falls back to reading DESIGN.md directly.
  Its design-detector **hooks are off**. Do not run `/impeccable hooks on` without
  the owner's approval, because that writes hooks into `.claude/settings.local.json`.
- **supabase**: tells the agent to read the Supabase changelog and docs online.
  It never needs production credentials. Follow the security rules in
  `CLAUDE.md`: no production writes and no service-role keys.
- **webapp-testing**: its examples use Python Playwright, which is not installed
  in the cloud container. Node Playwright is preinstalled (`require('playwright')`),
  so translate the patterns to Node.
- **web-design-guidelines**: may fetch the latest guideline text from
  raw.githubusercontent.com.

## Deliberately not installed

- `playwright-cli` (microsoft/playwright-cli): needs a separate global CLI, and
  its frontmatter pre-approves Bash tools (`allowed-tools`). That would widen
  permissions, so it was not installed.
- `deploy-to-vercel` and `vercel-cli-with-tokens` (vercel-labs): they can run
  production deploys. Deploys need the owner's explicit approval.
- `react-native-skills`: no native app yet.

To update a skill, re-clone the upstream repo, diff the folder against this one,
review any new scripts, copy it over, and update the commit column above.
