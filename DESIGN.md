# Pipeline — Design System

Read this file **before any frontend change**. It records the decisions that hold
Pipeline's look together. Where the code disagrees with this document, this
document is the target, and the gap is listed in the conformance section at the end.

Status: v0.1, 2026-12-07. Derived from the shipped `landing/` and `demo/` styles
and a rendered review of all five apps. Values marked **(proposed)** are new and
need owner approval before they are rolled out widely.

---

## 1. Brand identity

**What Pipeline is.** Google Maps for the networks you already belong to. Search
for a person, company or role, see the warm routes to them, and pick one.

**Personality.** Calm, precise, quietly confident. It is a navigation instrument,
not a social feed. It should feel like Linear's precision with Maps' obviousness.

**Logo.** The arc mark (three nodes on a curved path) plus the "Pipeline" wordmark.
- The source of truth is `landing/tools/build_brand.py` and `landing/tools/logo-geometry.json`.
- The SVG and PNG assets are byte-identical copies in `landing/`, `demo/public/` and `experiment/public/`.
- Logo gradient: `#5E74D4 → #BCCBFF`.
- Use the mark alone only where space is tight (mobile header, favicon). Use mark + wordmark on entry, auth and marketing surfaces.
- Never recolour it green or lime; Beta 1.1 and events currently do.

**The blue neon.** Pipeline has two blues with different jobs:
- **Periwinkle** (`--accent #8ea4f5`) is the brand voice: links, focus, route lines, the selected state.
- **Electric bolt blue** (`--bolt #3d8bff`) is reserved for **karma** and the **active route**. These are the only places a glow is allowed.

"Neon" means one luminous element on a dark field. It does not mean glow on everything.

**Voice.**
- Short, plain, and kind.
- Remove social pressure. Say "Ask Priya for an intro" rather than "Request connection". Say "Not available right now" rather than "Declined".
- Never shame. Never show anything that ranks people as people.

---

## 2. Color

Dark-first. A light theme is P3 and needs the same tokens.

### Core tokens (shipped in `demo/src/styles.css` and `landing/styles.css`)

| Token | Value | Use |
|---|---|---|
| `--bg` | `#05070d` | App background (near-black navy). |
| `--surface` | `#0f121a` | Raised planes: sheets, the search panel. |
| `--surface-2` | `#171b26` | Hover and pressed, inputs on a surface. |
| `--line` | `rgba(255,255,255,.08)` | Hairline dividers (prefer these to boxes). |
| `--line-strong` | `rgba(255,255,255,.18)` | Input borders, focus-adjacent. |
| `--text` | `#f2f5fb` | Primary text. |
| `--text-2` | `#a3abbd` | Secondary text (8.7:1 on bg, 7.5:1 on surface-2). |
| `--text-3` | `#8790a6` **(proposed; was `#6b7388`)** | Tertiary and fine print (5.4–6.3:1 on all surfaces). The old value fails AA on surface (3.95:1). |
| `--accent` | `#8ea4f5` | Brand periwinkle: links, route line, selection, focus ring. |
| `--accent-hi` | `#b9c7ff` | Accent text on dark, hover. |
| `--bolt` | `#3d8bff` | Karma and the active route only. |
| `--bolt-glow` | `rgba(61,139,255,.6)` | The only sanctioned glow. |
| `--good` | `#7fd6a4` | Completed, success. |
| `--warm` | `#e8c37a` | Pending, attention. |
| `--danger` | `#ff8a80` | Errors, destructive actions. |

Landing's `--faint` was `#5b6378` (3.36:1). It is now `#7a8399` (5.3:1, fixed 2026-12-07). Merge it into `--text-3` when the shared tokens land.

### Rules
- **Contrast.** Body text must reach 4.5:1 and large text (≥ 18.66px bold or 24px) 3:1 against the surface it actually sits on, not just against `--bg`. Disabled controls still need 3:1 for their label.
- **Community color.** Each Pipeline (community) gets **one** identity hue, used as a 3px rail or a small dot. Never use it as a full gradient banner. The current rainbow gradient cards in `demo/` are the most "AI-template" element in the product; replace them.
- **Gradients.** One is allowed: the logo arc. Buttons are flat. Primary buttons are `--text` on dark, or `--accent` filled with `#05070d` text.
- **Status.** Never use color as the only signal. Pair it with a word or an icon.

---

## 3. Typography

- **Font.** Inter (400, 500, 600). `demo/` declares Inter but never loads it, so system fonts render. **Self-host Inter** (woff2, `font-display: swap`) in every app, and remove Google Fonts from landing.
- **Fallback:** `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`.
- **Numbers.** Use `font-variant-numeric: tabular-nums` for karma, counts and prices.
- **Mono:** `ui-monospace, SFMono-Regular, Menlo` (only for tokens and codes).

### Type scale (proposed — collapses about 11 ad-hoc sizes to 7)

| Token | Size / line-height | Weight | Tracking | Use |
|---|---|---|---|---|
| `--t-display` | clamp(36px, 6vw, 56px) / 1.05 | 650 | −0.035em | Landing hero, one per page. |
| `--t-title` | 24px / 1.2 | 640 | −0.02em | Screen titles. |
| `--t-h2` | 18px / 1.3 | 620 | −0.01em | Section headings. |
| `--t-body` | 15px / 1.5 | 400 | 0 | Default UI text. |
| `--t-body-strong` | 15px / 1.5 | 560 | 0 | Names, primary labels. |
| `--t-small` | 13px / 1.45 | 400 | 0 | Metadata, secondary. |
| `--t-micro` | 12px / 1.3 | 560 | +0.08em, uppercase | Eyebrows, section labels (sparingly). |

Do not go below 12px. Mobile body text is 15–16px, and inputs are 16px so iOS does not zoom.

---

## 4. Spacing and layout

**Spacing scale** (4px base, **proposed** tokens; the code currently has none):
`--s-1 4px · --s-2 8px · --s-3 12px · --s-4 16px · --s-5 24px · --s-6 32px · --s-7 48px · --s-8 64px`.

**Radii:**
- `--r-sm 8px` (inputs, chips)
- `--r-md 12px` (buttons, list rows on hover)
- `--r-lg 20px` (sheets, top corners only on mobile)
- `999px` (avatars, pills)

Retire the 14/16/18/26/28 sprawl.

**Shadows.** Use them only for things that float above the page (sheets, popovers): `0 20px 60px rgba(0,0,0,.55)`. Planes are separated by surface color and hairlines, not by shadow.

**Density.** Prefer **lists with hairline dividers** over grids of cards. A card is justified only when it is a draggable, selectable or independent object, such as a route option. Never nest a bordered box inside a bordered box.

### Breakpoints (consolidated from the code's 420/520/700/820/981)

| Name | Min width | Layout |
|---|---|---|
| `sm` | 0 | Mobile: single column, bottom tab bar, bottom sheets. |
| `md` | 700px | Tablet: two panes where useful; sheets become side panels. |
| `lg` | 1024px | Desktop: three-region layout (see §6). |
| `xl` | 1440px | Wider map canvas; never wider text measure (max 72ch). |

Also respect `max-height: 700px` (short phones, landscape): shrink the graph and never the controls.

---

## 5. Components

| Component | Rules |
|---|---|
| **Search bar** | The primary affordance on every main screen: top of the page, full width on mobile, centred over the map on desktop, 48px tall. Placeholder: "Search people, companies, roles". `/` focuses it on desktop. |
| **Result row** | Avatar 36px · name (body-strong) · role and org (small, text-2) · a quiet route hint on the right ("1 intro away · via Priya"). Hairline separated, no card. Lifetime karma appears here as a small bolt + number, in text-3 colour (never louder than the name). |
| **Route option** | The one sanctioned card. Contents: hops as avatars joined by the route line; a one-line "why" (shared communities); the intro cost; and **Ask for intro**. Recommended route first, with up to 2–3 alternates visible at once (not hidden behind a link). Selecting an alternate highlights it in the graph. |
| **Bottom sheet** (mobile) / **side panel** (≥ md) | Focus trap, initial focus, focus return, Esc to close, `aria-labelledby`. The current `Sheet` lacks all of these. One sheet at a time; no sheet on sheet. |
| **Comfort dial** | Private, directional, 0–100, shown only as five word bands. The track must visibly show the unfilled portion: experiment's slider currently paints the full ring blue at 6%. Must keep the hidden native `<input type=range>` for keyboard and screen readers. |
| **Karma mark** | A solid electric-blue bolt with tabular numerals. Lifetime is public (profiles, results); the balance is private (header chip, karma sheet only). Count-up animation only when the value changes. |
| **Buttons** | Heights 44px (mobile), 36px (dense desktop). One primary per view. Labels never wrap: shorten them ("Ask for intro · 25" plus a sub-label "Covered by Harvard"). |
| **Avatars** | Initials on a neutral surface tint, or a photo. Don't give every avatar a random saturated colour. |
| **Badges** | Only for counts the user must act on (unread intro requests). No "3 new" on every card. |
| **Toasts and hints** | Never cover primary content or the tab bar. Place them above the tab bar and dismiss them after one view. |

### V1 patterns (added in M4, `apps/web/src/styles/m4.css`)

| Pattern | Rules |
|---|---|
| **Route strip** (phones < 700px) | Replaces the map on a person page. One horizontal line: You → each go-between → target, 40px avatars (36px at 5+ nodes), first names under each, the selected segments in 2px `--bolt`. One quiet line under it: "Recommended · Likely to work · Halden University". While routes load it shows a dashed probe from You to the target. It never scrolls sideways; long routes shrink the avatars instead. |
| **Inline sheet** (phones) | The person panel sits under the strip as a non-modal sheet (rounded top, grab handle, close link back to search). The primary action ("Ask Priya for an intro · 50 karma") is a sticky bar above the tab bar. Modal `Sheet` is kept for focused tasks (composer on small screens, "I know them", delete account). |
| **Route reason** | One sentence per run of hops through the same place: "You, Priya, Arjun and Mira are all in Halden University", then " · Daniel and Mira are both in Halden University" when the place changes. Never repeat "Both in X" chips per hop. Map pills follow the same rule: one pill per run. |
| **Notification row** | Kind icon in a 32px neutral circle · title (body-strong, unread) or text-2 (read) · one plain line of what to do · relative time and an unread dot on the right. The whole row is the link. "Mark all as read" is the only bulk action. No counts other than the bell badge. |
| **Moderation row** | Avatar · name · headline · "asked 1 day ago" · **Approve** (primary, small) and **Decline** (ghost). A single footnote under the queue says declines are silent. Never show who else declined or why. |
| **Consent levels** | Always three, always in this order and wording: **Only me** · **My communities** · **Anyone on Pipeline** (short forms "Communities", "Anyone" inside dense rows). A segmented control, never a dropdown, with a plain explanation of the selected level next to it. Comfort is edited separately and never changes consent (contract P1). Bulk "Set everyone to" needs an explicit Apply. |
| **Admin aggregates** | A plain `dl` of figures with hairlines (label in small text-2, value in title weight, tabular numerals). No stat tiles, gauges or charts for a handful of numbers. A notice states that admins see totals only. Tables use `scope` headers and right-aligned numbers. |
| **Status timeline** | Vertical steps with a done / current / waiting marker. A stopped intro ends with one muted step ("Couldn't go ahead · 50 karma refunded in full · 6 days ago"), never a red error state and never who declined. |
| **Private debt** | Only when greater than zero, a single lock-prefixed sentence in the karma block. Never in the header chip, never red. |

---

## 6. Navigation and screen layout

**Information architecture (production):**
1. **Search / Map** (home): search plus your network map.
2. **Communities**: your Pipelines.
3. **Intros**: sent and received requests and their status.
4. **You**: profile, privacy, karma.

**Mobile.**
- A bottom tab bar with those 4 items, 44px+ targets, and safe-area aware.
- The search field is pinned at the top of Search.
- Routes open in a sheet under a compact **route strip** (phones under 700px), like Maps' route preview. From 700px the map is shown beside or above the panel.

**Desktop (≥ 1024px).** Use the width. Three regions:
- **Left rail** (240px): communities, Slack-style. A list with unread dots, collapsible.
- **Centre:** the **network map canvas**, which fills the available space.
- **Right panel** (380–420px): search results, then the selected person, then route options and intro composer.

The map stays visible while you compare routes. The current demo puts the graph inside a card and leaves the right column mostly empty at 1440px. Fix that.

**Community page (desktop).** Members, asks and opportunities as tabs or a two-column layout with a member list. Not a single 960px feed. **No infinite social feed anywhere.** Activity is shown as "Ways to help" (actionable asks), never as a timeline to scroll.

---

## 7. Network visualization

- **Purpose.** Show *how* you are connected, not the whole graph. Default to an ego view: you, your first-degree people, and the route(s) to the current target.
- **Encoding:**
  - Nodes are 28–36px circles with initials or a photo. The target gets a ring, and "You" is labelled.
  - Edges are 1px `--line` by default. The active route is 2px `--bolt`, the only glowing element. Alternates are 1.5px `--accent` at 50% opacity, and the hovered alternate rises to full opacity.
  - Edge labels show the shared community ("Northgate") as small text-2 pills, only on route edges.
  - Comfort and strength are **never** drawn as public numbers or dots. The demo's AltRoutes still shows strength dots; remove them.
- **Layout.**
  - Use a deterministic left-to-right layout (You → … → target) for routes.
  - Use a force or radial layout only for an explore view.
  - On portrait mobile, the route runs top-to-bottom.
- **Motion: route discovery** (implemented in `NetworkMap.tsx` and `RouteStrip.tsx`):
  1. *Calculating:* a dashed probe line from You towards the target and two slow sonar rings on You. Nothing else moves.
  2. *Found:* the target node appears at once (it is what you searched for). Routes then draw **outward from You, 400ms per hop** (`HOP_MS`), all shown routes in parallel; each go-between node pops in as its line arrives. Pills fade in 300ms after their edge.
  3. *Selected:* a small bolt-coloured head travels the selected route once. Switching routes redraws only the newly selected segments (180ms per hop on the strip).
  4. It plays **once per target per session** (a module-level record survives re-renders, StrictMode and coming back to the page). Re-visits show the routes settled.
  5. `prefers-reduced-motion: reduce`: no probe animation, no draw, no head; routes appear fully drawn.
  6. A polite live region announces "Found 3 routes to Mira. Recommended: via Priya and Arjun." when routes arrive, so the motion is never the only signal.
- **Accessibility.** Every node is focusable (role=button, Enter or Space), and every route has a text equivalent ("You → Priya → Richard, through Northgate and Meridian Financial"). The demo already does both; keep them.
- **Scale.** Render at most about 60 nodes at once and cluster the rest ("+120 in Harvard Baseball"). Keep pure SVG up to that limit, and consider canvas or WebGL only if an explore view needs more.

---

## 8. Motion

- **Easing:** `--ease: cubic-bezier(.22,1,.36,1)` (shared by demo and landing).
- **Durations:** 150ms micro (hover, press), 250ms UI (sheet, panel), 400ms emphasis (route reveal step). Nothing over 700ms, except the one-time route draw.
- **Motion must explain something:** a route being found, karma moving, a sheet coming from where it was triggered. No decorative loops: landing's constellation background and bouncing chevron, and the experiment's typewriter subtitle, should go or become static.
- **Don't hide content until it scrolls into view.** Landing's sections are currently invisible until revealed.
- Always honour `prefers-reduced-motion: reduce` (demo and landing already do; keep it that way).

---

## 9. Accessibility (minimum bar, WCAG 2.2 AA)

- Contrast as in §2. Measure fine print on the surface it sits on.
- Touch targets ≥ 44×44px on mobile. Currently failing: info icons (24px), "Why this route?" (20px), and graph node names (18px). Use padding to extend hit areas.
- Visible `:focus-visible` ring: 2px `--accent` plus a 2px offset.
- Sheets and dialogs: focus trap, Esc, and focus return. Use the native `<dialog>` where possible, as landing does.
- Label every input; announce status changes with `aria-live` (as landing does).
- No information carried by colour alone. Keyboard paths through search → result → route → request.

---

## 10. Desktop and mobile conventions

| | Mobile | Desktop |
|---|---|---|
| Primary nav | Bottom tab bar | Left rail |
| Details | Bottom sheet over a dimmed map | Right panel; the map stays interactive |
| Route comparison | Swipeable route options in the sheet; the selected one shown on the map | All options listed in the panel; hover previews on the map |
| Density | 15–16px body, 44px targets | 14–15px body allowed in dense lists, 36px targets |
| Demo chrome | "Demo · fictional data" pill in the header, never floating over content | Same |

---

## 11. Patterns to avoid

- Rounded cards on rounded cards; bordered boxes inside sheets; dashed "helper" boxes.
- Gradient banners, decorative watermark glyphs, and glows anywhere except karma and the active route.
- Generic dashboards: "Good morning" plus stat tiles plus "people to know" (the Beta 1.1 pattern).
- A social feed, follower counts, likes, or public popularity metrics.
- Badges on everything; an icon in front of every label.
- Leaderboards that rank individuals. Community-level aggregates with minimum-size thresholds are acceptable.
- Hiding the core feature (alternate routes) behind a text link below the fold.
- Text walls of reassurance. Use one line, plus a "Why?" link.
- Animations that delay content (typewriters, scroll-reveal of primary content).
- Centred ragged paragraphs on desktop; a 420px column in a 1440px void.

---

## 12. Conformance gaps (current code vs. this doc)

| App | Gap | Priority |
|---|---|---|
| demo | Alternate routes are enterprise-only and hidden below the fold; university mode has none. | P1 |
| demo | Rainbow gradient Pipeline cards; "N new" badges; card-heavy home. | P2 |
| demo | Desktop search leaves the right column empty; the graph is boxed in a card. | P2 |
| demo | ~~`Sheet` focus management; `--text-3` contrast; touch targets~~ **fixed 2026-12-07**. Still open: focus trapping in IntroMoment, KarmaEarned and the search overlay; 18px graph-label targets. | P2 |
| demo | ~~Inter not loaded~~ **fixed** (self-hosted variable font). Still open: 11 ad-hoc font sizes, no spacing tokens. | P3 |
| experiment | Off-brand palette (`#0b0b0c`, `#8ab4ff`, green completion glow); plain-text header. | P2 |
| experiment | ~~Slider ring painted full on keyboard focus~~ **fixed 2026-12-07** (same fix in the demo dial). Open decision: the pre-touch readout says "0% · Not well". | owner decision |
| landing | ~~`--faint` contrast~~ **fixed** (#7a8399, 5.3:1). Still open: scroll-reveal hides content; decorative canvas loop. | P2 |
| events | Green palette, no logo. | P3 |
| Beta 1.1 | Lime palette, dashboard layout. Retire rather than fix. | — |

Recommended next step: extract §2–4 into `packages/brand/tokens.css`, which every app
imports, so the apps stop drifting (see ARCHITECTURE.md §10).
