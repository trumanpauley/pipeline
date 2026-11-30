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
