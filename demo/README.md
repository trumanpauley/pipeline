# Pipeline — Interactive Future Product Demo

Standalone app for demo.pipeline-networking.com. Fully independent of `experiment/` and `landing/`:
no Supabase, no env vars, no production data. Everything is a fictional, in-browser dataset.

```
cd demo
npm install
npm run dev      # http://localhost:5180
npm run build    # typecheck + production build to dist/
```

## Deploy (Vercel)
Create a new Vercel project with **Root Directory = `demo`**, then add the domain `demo.pipeline-networking.com`.
`vercel.json` rewrites every path to `index.html` so `/pipeline-first` etc. work on refresh.

## Routes
`/` My Pipelines (home) · `/pipelines/:id` a single Pipeline, e.g. `/pipelines/baseball`.
Old `/pipeline-first` links redirect to `/`.

## Shared data (`src/data`)
- `people.ts` — John Harvard + 50 fictional profiles (same identity in every Pipeline)
- `pipelines.ts` — 6 of John's Pipelines, 7 discoverable ones, simulated posts, opportunities, notifications
- `graph.ts` — person-to-person ties and `introPaths()`, so every prototype gives the same introduction paths

All fictional content is labelled: a persistent "Demo · fictional data" badge and a "Fictional profile" note on every profile.


## Guided pitch, karma, and the route graph

- **Guided pitch:** an optional four-step tour (Your Pipelines, Find connections, Help someone, Earn karma) that drives the real screens. Start, restart, or skip it from the **Demo** button (bottom right). Hints can be switched off there too.
- **Karma:** helping a member (answer +10, introduction +25, referral +40; illustrative values) earns personal karma and Pipeline karma once the other person confirms in the demo. Each request can only earn once. Standings are under the karma chip in the header.
- **Route graph:** Search draws an animated path from You through the people who can introduce you, labelled with the shared Pipelines. Pure SVG + CSS (`src/components/NetworkGraph.tsx`); no graph library.
- **Reset demo:** Demo menu → Reset demo puts every score, post and sent message back to the start.
- Only new dependency: `lucide-react` (icons).

## Private comfort ratings and comfort-aware routes

- **Comfort, not strength.** The public connection-strength dots and labels are gone. Instead, John privately answers
  "How comfortable would you feel reaching out to [name] for help?" on the circular dial (0–100 stored, a qualitative
  label shown in the center). Answers can be skipped or marked "I do not know them"; an unrated person is never treated as 0.
- **Build your network** (People tab of every Pipeline) opens a one-at-a-time rating flow. It is never required, and a
  rating can be updated from any profile. Nothing about how anyone rated anyone is ever displayed.
- **Routes** (`data/graph.ts`, `routesTo(target, ratings)`) weigh directional comfort, confirmed ties, shared affiliations,
  the number of intermediaries and intro history. Sharing a Pipeline never creates a link on its own. Updating a rating can
  change the recommended route; "Why this route?" explains it using public facts only (`data/explain.ts`).
- Other people's comfort is a deterministic simulation (`data/comfort.ts`) and is never shown.
- Ratings live in the in-memory store for the session and are cleared by "Reset demo".

## Karma economy (simulated)

Principle: **searching your network is free; activating it costs karma.** Everything is illustrative, in-memory, and
configurable in `src/data/economy.ts` (prices, the university allocation, messaging refund rule, default membership).

### One ledger, four numbers
Karma is never stored as a number. `src/data/ledger.ts` holds a seeded history of completed-help transfers (every one with a
funding source), and the live session appends to it. Everything shown is derived:

| Number | Derived as | Visibility |
| --- | --- | --- |
| **Karma balance** | lifetime earned, minus help paid for from your own balance, minus pending holds | private |
| **Lifetime karma earned** | transfers where you are the helper; never falls when you spend | public (profiles) |
| **Contribution history** | help provided and received, with value tracked internally; never a net score | private view |
| **Collective Pipeline karma** | completed contributions attributed to that Pipeline (each to exactly one) | public |
| **Institutional reserve** | allocation, minus transfers it funded, minus pending holds | presenter only |

Each reward names its funding source: the requester's own balance, or their institution's reserve. Institutional karma never
enters anyone's personal wallet, and a larger allocation never changes a Pipeline's standing.

### Lifecycle (`store.requestKarma` / `store.resolveIntro`)
- **Pending:** the price is reserved from John's balance (independent) or the Harvard reserve (covered); the helper is notified.
- **Completed:** reserved karma transfers to the helper (their balance and lifetime rise; help received is recorded for John;
  the Pipeline total rises once).
- **Declined / expired:** the reserve is released in full to its source; no one earns anything.
- Each request resolves once, and a person can only have one live request of each kind, so nothing is charged, paid or
  refunded twice.

### Introductions and conversations
Introductions cost 25 karma per introducer. Starting a *new* conversation costs 10; later messages are free. Unanswered
conversations are refunded (set `messaging.refundIfUnanswered` to `false` to pay them out instead).

### Demo controls
- **Demo menu → Membership** (and the dashed row under search results) switches Harvard-sponsored (default) and Independent.
  The same history leaves a different balance (85 vs 35) with identical lifetime earned and help received.
- **Demo menu → How funding works** is the presenter view of the reserve, the four numbers, and the latest transfers.
- Pending requests show dashed "Demo" buttons to simulate Completed, Declined, or Expires (or Replies / No reply).
- The guided tour walks the whole sequence; it switches to Independent for the spend/refund steps, then back to sponsored.
