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
