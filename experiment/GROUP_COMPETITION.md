# Group Competition (experimental, development only)

Status: built and tested locally. **Not applied to any database, not pushed, not deployed.**

## What it adds
- Migration `supabase/migrations/022_group_competition.sql` (additive, idempotent, backward-compatible; `setup.sql` regenerated).
- Participant leaderboard (compact on the invitation page, full on the completion page), admin "Group Competition" tab (settings, preview, analytics, anonymized CSV export).
- Off by default: nothing changes for any group until its leaderboard is enabled. Control participants receive the original responses unchanged.

## Applying to the dev project (manual)
1. Confirm you are in the **dev** Supabase project, then run `022_group_competition.sql` in the SQL editor.
2. Deploy the front end to the dev site only.
3. In Admin → Group Competition, use test groups (marked as test) and enable per group.

## Definitions / judgment calls
- Score uses only: unique participants, completed experiments, referrals that produced new participants, participation % (joined ÷ size). Link generation and ABC answers earn nothing.
- Participation rate falls back to completion rate if any competing group lacks a size (or a verified size when required). Larger groups gain no advantage under rates.
- Survey completion = ABC `completed_at`; experiment completion = `participants.completed_at`.
- Same-network-flagged joins are not credited as referrals.
- People who joined before a test started, and broadcast-link visitors without a device id, are not enrolled.
- A/B-off visits are excluded from the comparison by default.
- No DB-level rate limiting on the leaderboard endpoint.
- Admin sample-data preview is generated in the browser, labelled "Sample data", never stored.

## Tests
`npm run test:group-competition` (129 checks), `npm run test:abc-v2`.
Demo note: the in-browser demo database can lose writes across rapid reloads, so A/B persistence is verified by the PGlite suite, not the demo.
