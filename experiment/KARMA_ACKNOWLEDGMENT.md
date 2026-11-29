# Karma acknowledgment (end of the experiment)

A small card on the completion screen: "You've strengthened your Pipeline. +N Karma. You've contributed to the
<community> Pipeline." with a button to The Pipeline Challenge on the public site. Display only.

- Appears on the existing completion screen, so it only shows after the participant has finished (two invitations, or the
  "answer one question instead" skip). Same screen for every experiment variant (ABC V1, V2, no ABC).
- Community name: `community_name`, else the experiment name (the same name the leaderboard shows). Nothing is hard-coded.
- Link: `https://www.pipeline-networking.com/?source=experiment#challenge` (`CHALLENGE_LINK` in `src/config/experiment.ts`;
  `VITE_LANDING_URL` overrides the site for a preview).
- Reads only the participant's own home state (`get_my_state`). No new request, no write, no stored value, so loading or
  refreshing the screen cannot change anyone's karma. If anything is missing, the card simply isn't shown.
- No database, policy, weight or existing question/referral/waitlist change.

## Earned vs. still to earn (display only)
- **Before finishing** (home screen): a pending card, "+10 Karma to earn: send two links to earn it for the <community> Pipeline".
  It is never worded as earned, because nothing is credited until the second link is sent.
- **After finishing** (home screen and completion screen): "+N Karma Earned" with a count-up, a check and a soft green glow (plays once
  each time the card appears, skipped under reduced motion), then "You've added karma to the <community> Pipeline."
- **More karma to earn** (dashed, lighter): rows come from the real weights and only appear when they apply: the extra questions
  (+5, only if offered for that variant and not yet answered), each opened invitation (+2, until the cap of 10), and a friend who
  completes it (+15). Nothing says "ABC".
- **Rank link** ("How does your Pipeline rank?"): a quiet text link on the home screen, a secondary button on the completion screen.
  Opens in a new tab.

## How the number is worked out (src/lib/karma.ts)
| Action | Points | From |
|---|---|---|
| Completed the experiment | +10 | `participant.reveal_level >= 2` (what the database uses to set `completed_at`) |
| Completed the optional ABC | +5 | `abc.completed` |
| Each invitation that was opened | +2 each, max 10 | own links with `opened_at` (and extra links that are opened/accepted); once per link |
| Referral that led to a completed response | +15 each | **NOT INCLUDED** (see below) |

Weights are the same as the website's `landing/challenge-config.js`; `npm run test:karma-ack` fails if they ever differ.

## Known gap: referral karma
The participant's home state says who joined through their links but not whether those people finished (or whether the join
was flagged as same-network), so the +15 can't be calculated accurately on the page. The card therefore counts only the
actions above. A participant who has completed referrals will see less than their share of the leaderboard. Fixing this needs a
small read-only backend function (a count of the caller's own completed referrals); it is not built and needs your approval.
`myKarma(state, referralsCompleted)` already accepts that count.

## Tests
`npm run test:karma-ack` (30 checks); `tsc`; `npm run build`; `npm run test:abc-v2` (77); `npm run test:mobile`. Browser run on the demo
build through a full join, two invitations and completion: no card before completion, +10 and the community name after, correct link.
