# Security headers

Status: added on the development branch on 2026-12-07. **Not live** until the owner
approves merging to `main`, because merging deploys each Vercel project to production.

## What each app sends (from its `vercel.json`)

| Header | landing | experiment | demo | events |
|---|---|---|---|---|
| `X-Content-Type-Options: nosniff` | ✓ (existing) | ✓ new | ✓ new | ✓ (existing) |
| `Referrer-Policy` | strict-origin-when-cross-origin (existing) | strict-origin-when-cross-origin, new | strict-origin-when-cross-origin, new | no-referrer (existing) |
| `X-Frame-Options: DENY` | ✓ (existing) | ✓ new | — on purpose (see below) | ✓ (existing) |
| `Permissions-Policy` | camera, mic, geo off (existing) | camera, mic, geo, payment, usb off (new) | same, new | same, new |
| `Strict-Transport-Security: max-age=31536000` | new | new | new | new |
| `Content-Security-Policy-Report-Only` | new | new | new | new |

### Why the CSP is report-only

A Content-Security-Policy that is too strict silently breaks a live site, for example
by blocking Supabase, Turnstile, Google Fonts or PGlite's WebAssembly. Report-only
mode blocks nothing. It only prints violations in the browser console.

Enforce it per app only after a preview deployment shows no violations. To enforce,
rename the header key to `Content-Security-Policy`.

### Why HSTS has no `includeSubDomains` or `preload` yet

Every Pipeline subdomain is served by Vercel over HTTPS. Even so, `includeSubDomains`
on the apex would also cover any subdomain the owner adds later, such as an email or
link-tracking CNAME. Add it, and consider preload, once the domain inventory in
`docs/INFRASTRUCTURE.md` is confirmed.

### Why the demo allows framing

The demo holds no personal data, so clickjacking has nothing to steal. Investors or
partners might also embed it in a pitch tool. **Decision for the owner:** add
`X-Frame-Options: DENY` if embedding is never needed.

### Origins each policy allows

- **landing**
  - Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`).
  - The landing/experiment Supabase project. Its exact URL is in `landing/config.js`; update the CSP if that project ever changes.
  - The one inline script, allowed by its SHA-256 hash. **If you edit that inline script in `landing/index.html`, recompute the hash:**
    `printf '%s' "<script body>" | openssl dgst -sha256 -binary | base64`
- **experiment**
  - `*.supabase.co` over HTTPS and WSS, for Realtime. A wildcard is needed because the project URL comes from a Vercel env var. Narrow it to the exact project once confirmed.
  - Cloudflare Turnstile: script, frame and connect.
  - `wasm-unsafe-eval`, for the offline PGlite demo build.
  - `img-src https:`, because admins can set any preview-image URL.
- **events**: `*.supabase.co` over HTTPS and WSS.
- **demo**: self only.

## How these headers were tested (2026-12-07)

`/tmp/…/scratchpad/csp/serve-and-check.mjs` was a throwaway script. It served each
production build locally, applied the headers from that app's `vercel.json`, loaded
the pages in Chromium and collected CSP console reports.

| App | Build tested | Pages | Result |
|---|---|---|---|
| landing | static files | `/` | headers present; **0 CSP reports** |
| demo | `vite build` | `/`, `/pipelines/baseball`, `/?mode=enterprise` | rendered; **0 reports** |
| experiment | real build (dummy Supabase URL) and offline PGlite demo build | `/`, `/admin` | rendered; **0 reports** |
| events | `vite build` (dummy Supabase URL) | `/`, `/me` | rendered; **0 reports** |

**Not verified here.** The sandbox blocks Supabase, Turnstile and Google Fonts, so the
flows that depend on those responses could not run end to end: sign-in, Realtime and
the Turnstile widget. CSP is checked before a request is sent, so a violation on those
origins would still have shown up. Even so, these flows must be checked on a Vercel
**preview deployment**.

## Owner checklist for a preview deployment

1. Push the branch. If Vercel's Git integration is on, each project builds a preview URL automatically. Previews never touch the production domain.
2. Open each preview, then open DevTools → Console. Go through the main flows: experiment join → questions → invite; landing waitlist and leaderboard; events sign-in.
3. Look for messages starting with `[Report Only] Refused to …`. Send any you see to Claude so the policy can be adjusted.
4. Check the headers in DevTools → Network → the document request → Response Headers, or at securityheaders.com using the preview URL.
5. If a preview has no reports after real use, approve switching that app to the enforced `Content-Security-Policy`.

**Caveat:** experiment previews talk to whatever Supabase project their Preview env vars
point at. If those Preview variables are the production ones, testing a preview
writes real rows. Check Vercel → Project → Settings → Environment Variables →
"Preview" before you test.
