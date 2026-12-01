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

Principle: **searching your network is free; activating it costs karma.** All of it is illustrative and in-memory.

- Search keeps the animated graph. When the route finishes drawing, a "Connection found!" moment appears with the option to
  request an introduction, priced next to the button (`Request introduction · 25 karma`) with a refund promise below it.
- Requesting reserves the karma and shows the request as pending. If the introduction is completed, the spend is finalized and
  the intermediary earns karma (never just for accepting). If it is declined or expires, the reservation is refunded in full.
  Each request resolves once (`store.resolveIntro`), so rewards and refunds cannot be duplicated.
- John is covered by his university ("Covered by Harvard"): the price is crossed out, nothing is reserved, and intermediaries
  still earn karma. The **Demo menu** (and a dashed "Demo" row under the search results) switches Harvard-sponsored / Independent.
- Demo controls (dashed "Demo" rows on pending requests, and the Demo menu) simulate Completed, Declined, or Expires.
- Balances, request statuses, the karma activity ledger, and notifications all update from the same store.
- Prices live in `src/data/economy.ts` (`ECONOMY.introPerIntermediary`). Spending never lowers a Pipeline's karma standing.
