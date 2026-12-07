# M4 screenshots: the full journey

These were captured from the local in-memory backend, which holds **synthetic data only**. They used Playwright with Chromium at deviceScaleFactor 2, in three viewports:
- mobile: 390×844;
- tablet: 820×1180;
- desktop: 1440×900.

The new account in steps 1–4 is the synthetic `sam.rivera@halden.example`. Every other screen is signed in as the persona Jordan Lee ("Continue with Google" on the local backend).

| # | File | Journey step |
|---|---|---|
| 1 | `01-signup-mobile.jpg` | Create an account (Google or email code) |
| 2 | `02-profile-mobile.jpg` | Profile: name, handle, headline, who can find you |
| 3 | `03-communities-pending-mobile.jpg` | Join communities: Halden joined by verified email; Founders Circle **Requested** (pending), with a moderator note |
| 4 | `04-people-consent-mobile.jpg` | "Who do you know here?": private comfort bands. Route consent is an explicit, separate choice, with a bulk default and an explanation |
| 5 | `05-search-empty-mobile.jpg` | Search pinned at the top, with headline suggestions ("Partner Tidewater") and your private network map |
| 6 | `06-search-headline-desktop.jpg` | Headline matching: "Partner Tidewater" finds Mira Castellanos. Three regions: rail, map, panel |
| 7 | `07-route-discovery-desktop.jpg` | Route discovery mid-draw: the target is shown first, then routes grow outward from You hop by hop |
| 8 | `08-routes-desktop.jpg` | Routes settled. The recommended route glows, alternates stay visible, and there is one pill per run of shared community |
| 9 | `09-alternate-route-desktop.jpg` | An alternate route selected: the map re-highlights it, and the reasons merge ("You, Aiko and Daniel are all in Climate Builders") |
| 10 | `10-routes-tablet.jpg` | Tablet: a portrait top-to-bottom map beside the route panel |
| 11 | `11-route-strip-mobile.jpg` | Phone: a compact route strip instead of the crowded map, an inline sheet and a sticky ask bar |
| 12 | `12-composer-mobile.jpg` | Request composer: an editable kind draft, a route summary and the karma funding choice |
| 13 | `13-sent-timeline-mobile.jpg` | Sent: karma held, who pays, the refund promise and a status timeline |
| 14 | `14-intermediary-inbox-desktop.jpg` | Go-between inbox: Waiting on you / Sent / History, the request detail, de-duplicated "Why you", and forward or decline quietly |
| 15 | `15-intermediary-inbox-tablet.jpg` | The same inbox at tablet width |
| 16 | `16-target-accept-mobile.jpg` | Target: "Happy to be introduced" or "Not this time" (a silent decline) |
| 17 | `17-history-refund-desktop.jpg` | History: an intro that couldn't go ahead (P6 `closed`), with 50 karma refunded in full on the timeline |
| 18 | `18-notifications-mobile.jpg` | Notification inbox with unread dots, plus the bell badge in the header |
| 19 | `19-privacy-consent-desktop.jpg` | Privacy and consent: per-relationship levels, bulk "Set everyone to", Hide, a level legend, discoverability and community routing |
| 20 | `20-moderation-mobile.jpg` | Moderation queue: Approve, or Decline (silent) |
| 21 | `21-org-admin-desktop.jpg` | Org admin: aggregates only, a communities table, members, and the one-per-org karma policy editor (P8) |
| 22 | `22-org-admin-tablet.jpg` | Org admin at tablet width (figures first, then the policy) |
| 23 | `23-delete-account-mobile.jpg` | Delete account: the consequences, then type your handle to confirm |
| 24 | `24-karma-debt-mobile.jpg` | Private karma debt, shown gently and only when > 0 (set in the local state for this capture) |
| 25 | `25-session-expired-mobile.jpg` | Expired session: back at /login with a note. Signing in returns to the original page (`/app/intros/…`) |

Reduced motion was also checked (desktop, `reducedMotion: 'reduce'`): routes appear fully drawn at once. That capture is not included here.
