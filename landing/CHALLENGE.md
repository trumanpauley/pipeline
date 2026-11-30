# The Pipeline Challenge (experimental, not deployed)

A public leaderboard on the main site that ranks approved communities by collective **karma**.
Karma is an experimental measure of community engagement and contribution. It is not a validated
measure of relationship strength, and nothing anyone answers is ever scored.

Branch: `feature/pipeline-challenge` (from `main`). Nothing here is merged, deployed or applied to a database.

## Files
| File | Change |
|---|---|
| `experiment/supabase/migrations/023_pipeline_challenge.sql` | NEW. Adds one read-only function, `public.pipeline_challenge_leaderboard()`. |
| `experiment/supabase/rollback/023_pipeline_challenge_rollback.sql` | NEW. `drop function if exists public.pipeline_challenge_leaderboard();` |
| `experiment/test/pipeline-challenge.mjs`, `experiment/package.json` | NEW test (41 checks) and its npm script. |
| `landing/challenge-config.js` | NEW. The single place for karma weights, copy and refresh settings. |
| `landing/challenge.js` | NEW. Fetches the feed, computes karma from the weights, renders the leaderboard. |
| `landing/index.html`, `landing/styles.css` | A new section before the closing waitlist, plus its styles. Nothing existing was edited or removed. |
| `landing/test/challenge-core.test.mjs` | NEW. Karma and ranking tests (13 checks). |
| `landing/tools/challenge-preview-server.mjs` | NEW. Local preview with fictional, in-memory data. Not part of the site. |

No experiment page, link, seed link, table, policy or existing function is touched.

## How karma is calculated
The database reports verified counts; the website multiplies by the weights in `challenge-config.js`.
Changing a weight needs no database change.

| Action | Points | Counted as |
|---|---|---|
| Completed experiment response | +10 | Active participants with `participants.completed_at` set. One per person. |
| Unique invitation opened | +2 | Invitations a member sent that were opened (`opened_at`). Once per invitation however often it is opened; link previews and the sender's own device don't count; admin seed/broadcast links don't count; capped at 10 per member. |
| Successful referral → completed response | +15 | The joiner's own row must agree: `parent_id` = the sender, `invitation_id` = that invitation, `invitation.accepted_by` = the joiner, and the joiner has `completed_at`. Not based on `accepted_at` alone. Same-network joins the experiment already flags are excluded. Credited to the inviter. |
| Completed optional ABC | +5 | A finished ABC response, V1 or V2 (once per person). Only "finished" is read, never an answer. |
| Waitlist signup | +5, **off** | Not attributable to a community yet. The config line and the database field (`waitlist_signups`, always 0) exist so it can be switched on later. |

Deleted and suspended participants never count. Test experiments never appear.
Contributors = distinct active members with at least one of the actions above. Karma per contributor = karma ÷ contributors.

## Data sources used (read-only)
`experiments` (community name, test flag), `participants`, `invitations`, `abc_responses`, `abc_v2_responses`.
Everything is read inside the one function; the public key still cannot read any of these tables.

## Privacy and access
- Returns only: community name, and counts. No names, emails, ids, links, timestamps, relationship-strength or ABC answers.
- **Allowlist enforced in the database**, by experiment id, inside the function. It ships **empty**, so nothing is public until you add ids.
- The page ranks by total karma only and never shows how many people are in a group (the per-contributor view is switched off).
- Communities with fewer than 3 contributors return a name only (no counts), so a very small group can't reveal one person's activity.
- `security definer`, `search_path = ''`, every reference fully qualified, no arguments, `stable`. Execute is granted to `anon` and `authenticated` only (revoked from `public`).

## Applying it (after you approve)
1. **Confirm which Supabase project each environment uses** (see below). Do not run it until you have.
2. Open `023_pipeline_challenge.sql`, set `v_allowed` to the experiment ids you approve, e.g.
   `v_allowed uuid[] := array['<experiment-id-1>','<experiment-id-2>']::uuid[];`, and run it in that project's SQL editor.
   (Experiment id: the `id` column of `experiments`.) To change the list later, edit it and run the file again.
3. Rollback at any time: run `023_pipeline_challenge_rollback.sql`. The site then shows its "unavailable" state; nothing else changes.

## Which Supabase project? (needs your check)
- The repo contains exactly one project URL: `landing/config.js` → `pkvcgsyevyywajnvyrzj`. That is what the main site uses.
- The experiment's URL is a Vercel environment variable (`VITE_SUPABASE_URL`), not in the repo, so I can't tell which project the experiment
  (production or `pipeline-experiment-dev`) uses.
- Please compare the project reference in `VITE_SUPABASE_URL` for (a) the live experiment's Vercel project, (b) `pipeline-experiment-dev`, against
  `pkvcgsyevyywajnvyrzj`. **If any two share a reference, they share a database; tell me before anything is run.**
- To point a preview of the main site at a different project, fill `supabaseUrl` and `supabaseKey` in `landing/challenge-config.js`
  (public URL and publishable key only).

## Not calculable / residual risks
- Waitlist points: not attributable (above).
- "Invitation opened" is a proxy for "shared": it is the verifiable fact. A member could open their own link on a second device; this is bounded by the
  per-member cap and the experiment's existing invite limits.
- Karma can still be farmed with real second accounts completing the experiment; the experiment's existing duplicate-device and same-network checks are the defence.
- The endpoint has no extra rate limit; the page refreshes at most once a minute per open tab.
- Production starts with an empty allowlist, so the section will show "The Challenge is getting ready" until communities are approved.

## Verified
`npm run test:pipeline-challenge` (41), `node landing/test/challenge-core.test.mjs` (13), `npm run test:abc-v2` (77, unchanged), `tsc` clean.
Browser checks against the real function (fictional local data): desktop and mobile layout, toggle, expandable explanation, empty, error, slow and
offline states, no horizontal scroll, the response contains no emails/ids/tokens, other sections and the waitlist form unchanged.
