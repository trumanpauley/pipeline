# Pipeline V1: API contract (v0.2, 2026-12-07)

This is the **single source of truth** for the interface between the Pipeline V1
database (`apps/web/supabase/`) and the V1 frontend (`apps/web/src/`). Both sides
implement exactly these names and shapes. If either side needs a change, update this
file in the same commit.

It implements the owner's design decisions of 2026-12-07 (see §0). Everything here is
**local-only** until the owner approves creating the Pipeline V1 Supabase project.

---

## 0. Owner decisions encoded here (initial and reversible)

| # | Decision | How it is encoded | Tradeoff |
|---|---|---|---|
| D1 | Keep Vite and the existing stack | `apps/web` = Vite + React 18 + TS. DB = Supabase Postgres. All sensitive logic is in Postgres RPCs. | No server rendering. Public pages get prerendered later. |
| D2 | A separate Supabase project (Pipeline V1) | Migrations live in `apps/web/supabase/migrations/`. Nothing shares code or keys with Pipeline Experiment. | — |
| D3 | Users may privately classify relationships **without mutual acknowledgement** | `relationship_edges` rows are owned by the rater alone, and the other person is never notified. | One-sided claims could be wrong. Mitigated by D4: a claim is never *exposed* without consent. |
| D4 | **Consent before a relationship becomes a usable route** | An edge u→v can appear in **someone else's** route only when **u** has set `route_consent` to anything other than `'private'`, **and** v is reachable under v's own `discoverable` settings. Your own outgoing edges are always usable in **your own** searches, because they reveal nothing to anyone. | Fewer routes at first (cold start). The onboarding UI asks for consent per relationship, with a sensible bulk option per community. |
| D5 | Comfort and ratings stay private | No RPC ever returns another user's comfort, closeness or edge list. Routes return people and qualitative reasons only. | Ranking is less explainable. Reasons are generated from non-private facts (shared communities, completed intros). |
| D6 | Completion is confirmed by the recipient, with an auditable dispute | A request completes only when the **target** calls `intro_confirm`. The requester or an intermediary can open a dispute within `dispute_window_days`. Disputes are resolved by staff with an `adjustment` transaction, and everything is logged. | A target who never confirms means a refund on expiry. Intermediaries bear that risk; the dispute path covers bad faith. |
| D7 | Google OAuth and email authentication | Supabase Auth: Google provider plus email OTP/magic link, PKCE flow. A profile is created by an explicit `profile_upsert` during onboarding, not by an `auth.users` trigger. | Needs a Google Cloud OAuth client at project creation (owner step). |
| D8 | One ledger and one currency; configurable org budgets, restrictions and incentives | `karma_accounts` (user / org / escrow / system) and one `karma_entries` table. Org budgets are org accounts plus `org_karma_policies` (per-member cap, eligible communities, period). | Org funding rules add complexity to `intro_request`. They are kept in one function. |
| D9 | Configurable economics | `economy_config` (versioned jsonb) and `community_incentives`. Every transaction records `economy_version`. | — |
| D10 | Intermediaries see enough to decide, but nothing private | `intro_inbox` returns: requester's public profile, target's public profile, the message, the shared-community reasons for **their** hop, their position ("1 of 2"), and expiry. Never: anyone's ratings, the full route beyond the adjacent people, or the requester's other routes. | — |

---

## 1. Conventions

- **Schema `app`:** tables and internal functions. It is **not exposed** through PostgREST.
- **Schema `api`:** the only exposed schema. It holds `SECURITY DEFINER` RPC wrappers with `set search_path = ''`. Every function:
  - calls `app.require_user()`, which raises `not_authenticated` when there is no session;
  - validates its input;
  - checks authorization.

  Explicit `revoke … from public` and `grant execute … to authenticated` are scoped per function.
- **Anonymous (`anon`) users can execute nothing**, except `api.public_config()`.
- **Errors:** `raise exception using errcode = 'P0001', message = '<code>'`. Codes are stable snake_case strings: `not_authenticated`, `forbidden`, `not_found`, `invalid_input`, `insufficient_karma`, `duplicate_request`, `invalid_state`, `rate_limited`, `consent_required`, `budget_exceeded`.
- **IDs** are `uuid`, **timestamps** are `timestamptz`, **karma amounts** are `integer`.
- **Idempotency:** every mutating RPC that moves karma takes `p_idempotency_key text`. Repeating a call with the same key returns the original result and has no new effect.

---

## 2. Types (TypeScript view; SQL returns `jsonb` with these shapes)

```ts
type UUID = string;
type Visibility = 'private' | 'community' | 'network';   // route_consent / discoverable scope
type Band = 'not_comfortable' | 'somewhat' | 'comfortable' | 'very_comfortable' | 'unrated';

interface PublicProfile { id: UUID; handle: string; display_name: string; headline: string | null;
  photo_url: string | null; lifetime_karma: number; shared_communities: { id: UUID; name: string }[] }

interface MyProfile extends PublicProfile { discoverable: Visibility; onboarding_complete: boolean;
  karma_balance: number /* private: only ever returned to the owner */ }

interface Community { id: UUID; org_id: UUID | null; name: string; slug: string;
  visibility: 'public' | 'org' | 'invite'; join_policy: 'open' | 'domain' | 'request' | 'invite';
  member_count: number; my_role: 'member' | 'moderator' | 'owner' | null; my_status: string | null }

interface Relationship { person: PublicProfile; comfort: number | null; band: Band;
  closeness: 1|2|3|4|5|null; route_consent: Visibility; hidden_from_routing: boolean; updated_at: string }

interface RouteHop { from: UUID; to: UUID; reasons: string[] /* e.g. "Both in Harvard Baseball" */ }
interface Route { id: string /* stable hash of node list */; people: PublicProfile[] /* intermediaries in order */;
  hops: RouteHop[]; intermediaries: number; likelihood_band: 'high' | 'medium' | 'low';
  recommended: boolean; price: number; funding_options: FundingOption[] }
interface FundingOption { account: 'personal' | 'organization'; org_id?: UUID; label: string; covers: number }

type IntroStatus = 'pending' | 'forwarded' | 'accepted' | 'completed' | 'declined' | 'expired' | 'cancelled' | 'disputed';
interface IntroRequest { id: UUID; status: IntroStatus; role: 'requester' | 'intermediary' | 'target';
  requester: PublicProfile; target: PublicProfile; next_person: PublicProfile | null;
  position: { hop: number; of: number } | null; message: string; reasons: string[];
  price: number; expires_at: string; created_at: string; resolved_at: string | null }

interface KarmaSummary { balance: number; held: number; lifetime_earned: number;
  recent: { id: UUID; kind: string; amount: number; created_at: string; label: string }[] }
```

---

## 3. RPCs (`api` schema; all require an authenticated user unless noted)

### Profiles and auth
| RPC | Args | Returns | Notes |
|---|---|---|---|
| `api.public_config()` | — | `{ economy_version, routing_version }` | anon allowed |
| `api.profile_upsert` | `p_handle text, p_display_name text, p_headline text, p_discoverable text` | `MyProfile` | Creates the profile on first call (onboarding) and the user's karma account; grants `signup_grant` once (idempotent by user). |
| `api.profile_me` | — | `MyProfile` | |
| `api.profile_get` | `p_handle text` | `PublicProfile` | `not_found` unless visible to the caller (D4/D5). |
| `api.people_search` | `p_query text, p_limit int default 20` | `PublicProfile[]` | Only people visible to the caller. Trigram on display_name/handle/headline. |

### Communities
| RPC | Args | Returns |
|---|---|---|
| `api.community_list_mine` | — | `Community[]` |
| `api.community_discover` | `p_query text default null` | `Community[]` (public, or the caller's org) |
| `api.community_join` | `p_community_id uuid` | `Community` (open → active; domain → active if a verified email domain matches; request → pending) |
| `api.community_leave` | `p_community_id uuid` | `void` |
| `api.community_set_routable` | `p_community_id uuid, p_routable bool` | `void` |
| `api.community_members` | `p_community_id uuid, p_limit int default 50, p_offset int default 0` | `PublicProfile[]` (members only) |

### Relationships (private, D3/D4/D5)
| RPC | Args | Returns |
|---|---|---|
| `api.relationship_list` | — | `Relationship[]` (caller's own edges only) |
| `api.relationship_set` | `p_person uuid, p_comfort int null, p_closeness int null, p_route_consent text default 'private'` | `Relationship` |
| `api.relationship_set_consent` | `p_person uuid, p_route_consent text` | `Relationship` |
| `api.relationship_hide` | `p_person uuid, p_hidden bool` | `Relationship` |
| `api.relationship_remove` | `p_person uuid` | `void` |

### Routes (D4/D5; server-side only)
| RPC | Args | Returns |
|---|---|---|
| `api.routes_find` | `p_target uuid, p_comfort_overrides jsonb default null, p_limit int default 5` | `Route[]`. The first has `recommended=true`. `p_comfort_overrides` maps `{person_id: 0..100}` for the **caller's own** outgoing edges only. It is a what-if: nothing is saved. |

### Introductions (D6/D10)
| RPC | Args | Returns |
|---|---|---|
| `api.intro_request` | `p_target uuid, p_route_id text, p_message text, p_funding text ('personal'\|'organization'), p_org_id uuid null, p_idempotency_key text` | `IntroRequest`. Re-validates the route server-side, prices it from config and **holds** karma into escrow. |
| `api.intro_inbox` | — | `IntroRequest[]` where the caller is the **current** intermediary or the target |
| `api.intro_sent` | — | `IntroRequest[]` sent by the caller |
| `api.intro_forward` | `p_intro uuid, p_note text null` | `IntroRequest`. Only the current intermediary can forward; it advances the hop. |
| `api.intro_decline` | `p_intro uuid` | `IntroRequest`. Current intermediary or target; **refunds in full** and is silent to the requester ("not available"). |
| `api.intro_accept` | `p_intro uuid` | `IntroRequest`. The target agrees to be introduced → `accepted`. |
| `api.intro_confirm` | `p_intro uuid, p_idempotency_key text` | `IntroRequest`. **Target only**, after `accepted` → `completed`. Settles escrow to the intermediaries; lifetime karma rises for them. |
| `api.intro_cancel` | `p_intro uuid` | `IntroRequest`. Requester, before any forward → refund. |
| `api.intro_dispute` | `p_intro uuid, p_reason text` | `{ dispute_id }`. Requester or an intermediary, within the window. |

### Karma
| RPC | Args | Returns |
|---|---|---|
| `api.karma_summary` | — | `KarmaSummary` (owner only) |

### Internal / scheduled (not granted to clients)
`app.intro_expire_due()` (run by pg_cron), `app.post_txn(...)`, `app.reconcile()`,
`app.dispute_resolve(...)` (staff only, via `app.staff`).

---

## 4. Route scoring (implemented in `app.routes_find_core`)

As in `docs/COMMERCIAL_ARCHITECTURE.md` §6.2:

```
hop_p   = σ(w_c·comfort + w_s·strength + w_t·trust + w_h·helpfulness + w_k·min(cap, ln(1+lifetime)) + b)
route_p = Π hop_p · (1 − hop_penalty)^(k−1)
```

The weights come from `routing_config`. The karma term has a bounded influence of at most ±0.05 on `hop_p`.

**Exclusions:**
- hidden edges;
- comfort below the floor;
- edges not consented under D4;
- the requester, or the target, appearing as an intermediary;
- revisited nodes.

**Search:**
- at most 3 intermediaries;
- returns up to `p_limit` diverse routes, where alternates must differ in the first intermediary or share at most `diversity_max_shared` of their nodes (`routing_config`, 0–1, default 0.5).

The returned `likelihood_band` buckets `route_p`. **Raw scores never leave the server.**

---

## 5. Karma ledger invariants (tested)

1. Every transaction's entries sum to 0, enforced by a deferred constraint trigger.
2. User accounts never go negative. Org accounts never go below 0 or past their policy caps.
3. A unique `idempotency_key` per transaction: no double rewards, no double refunds.
4. An intro holds once, and then either settles or refunds exactly once (a state machine under `FOR UPDATE`).
5. `karma_entries` is append-only: no UPDATE or DELETE grants, plus a trigger that raises.
6. *(amended v0.3, P3)* Lifetime earned = the sum of all `counts_as_earned` entries to the user's account. Spending, holds, dispute clawbacks and forfeits never reduce it; only a staff `correction` txn may post negative `counts_as_earned` entries (enforced by trigger, checked by reconcile).
7. Reconciliation: Σ all entries = 0, and the escrow balance = Σ open holds. *(v0.3)* Receivable accounts hold only debt (balance ≤ 0).

---

## 6. Database implementation notes (v0.2, binding)

The database in `apps/web/supabase/` implements §1–§5. These notes pin down
behaviour that v0.1 left open. Where they extend v0.1, they are marked **(v0.2)**.

### Calling convention
- Expose only the `api` schema. In supabase-js: `createClient(url, publishableKey, { db: { schema: 'api' } })`, then `supabase.rpc('routes_find', { p_target })`.
- Every RPC returns `jsonb` (arrays are JSON arrays), except `community_leave`, `community_set_routable` and `relationship_remove`, which return `void`.
- Errors arrive as PostgREST errors with `code = 'P0001'` and `message` = one of the §1 codes. `details` may hold a short machine hint (e.g. `handle_taken`, `p_message`); never show it raw.

### Onboarding and errors **(v0.2)**
- Before `profile_upsert`, `profile_me` raises `not_found` (go to onboarding). Every other RPC except `public_config` and `profile_upsert` raises `forbidden`.
- `profile_upsert`: a handle used by someone else raises `duplicate_request` (details `handle_taken`). Handles are lowercased; `^[a-z0-9-]{3,30}$`. `discoverable` is required. The signup grant is posted once per user (placeholder 100).
- Intro transitions: a caller who is not a participant gets `not_found` (existence is not revealed); a participant who may not act gets `forbidden`; the wrong status gets `invalid_state`.
- Anonymous Supabase sessions (`is_anonymous`) are treated as `not_authenticated`.

### Visibility (D4/D5)
- `discoverable`: `network` = any signed-in user; `community` = users sharing an active community; `private` = nobody (default).
- `profile_get`, `routes_find` (target) and `relationship_set` (person) answer `not_found`, and `people_search` and `community_members` omit hidden people, so existence is never revealed. `community_members` raises `forbidden` for a caller who is not an active member.
- `people_search`: `p_query` 2–100 characters, `p_limit` 1–50; excludes the caller.
- Intro payloads show the requester's and target's public profiles to participants regardless of `discoverable` (D10).
- `PublicProfile.shared_communities` lists active communities shared with the caller. `Community.my_role` is null unless the caller is active or pending.

### Routes **(v0.2)**
- A **direct** route (0 intermediaries, `people: []`, price 0) is returned when the caller has an eligible edge to the target. `intro_request` accepts it (no hold).
- `Route.id` = the first 32 hex characters of sha256(`requester,intermediaries…,target`).
- `price` = `per_intermediary × intermediaries`, clamped to `[min, max]` from `economy_config`. `new_conversation` is reserved (0). Per-community incentives are paid as a **bonus** from the system account at settlement, never added to the price.
- `p_limit` 1–10. Overrides: keys must be UUIDs of people the caller has an outgoing edge to (else `forbidden`); values integers 0–100 (else `invalid_input`). A what-if may push a hop below the comfort floor, which removes it.
- An intermediary at position ≥ 2 must be discoverable to the requester. The first intermediary (the caller's own contact) need not be.
- `intro_request` re-runs the search with **saved** data only. A route that exists only under what-if overrides, or whose consent changed, raises `consent_required`; the UI should save comfort first and re-fetch routes.
- Reasons are plain strings: `"Both in <community>"` (communities the caller belongs to), `"Both at <org>"` (orgs the caller belongs to), and, for the caller's own first hop only, a phrase from the caller's own comfort (`"You feel comfortable asking"`). Fallback: `"Connected on Pipeline"`.

### Introductions **(v0.2)**
- `IntroRequest.next_person`: for the requester, the person currently holding the request while it is open (null once resolved, so a decline never reveals who declined); for an intermediary, the adjacent next person; for the target, null.
- `IntroRequest.position`: intermediary `{hop: i, of: k}`; requester `{hop: forwards_so_far + 1, of: k + 1}` while open, else null; target null.
- `IntroRequest.reasons`: the hop reasons for the viewer's own hop (requester → first person; intermediary → next person; target: requester ↔ target shared communities visible to the target).
- `intro_forward` resets `expires_at` to now + `expiry_hours.per_hop`; `intro_accept` sets it to now + `expiry_hours.confirm` (placeholder 168 h). `p_note` is stored in the audit trail only and is not shown to anyone in v1.
- `intro_decline`: the current holder while `pending`/`forwarded`, **or the target while `accepted`** (changed their mind before confirming). Full refund, once.
- `intro_cancel`: requester only, while `pending` with no forward yet.
- `intro_confirm` is idempotent: a repeat by the target returns the completed request and pays nothing.
- Settlement: equal split; the remainder goes to the **first** intermediary.
- One open request per (requester, target) (`duplicate_request`); after a decline or expiry, a retry waits `retry_cooldown_hours` (`rate_limited`); at most `rate_limits.intro_requests_per_day` requests per day (`rate_limited`).
- Disputes: the **requester** may dispute a `completed` intro; an **intermediary** may dispute an `expired` intro that had been `accepted`. Within `dispute_window_days` of resolution, one dispute per intro (`duplicate_request`). While open, the status is `disputed`; staff resolution (`app.dispute_resolve`) restores the previous status. Upheld on completed: the requester is refunded from the system account and intermediaries' shares are clawed back up to their current balance (lifetime earned is not reduced). Upheld on expired: intermediaries are paid their shares from the system account.

### Organization funding **(v0.2)**
- `funding_options` lists `personal` (`covers` = min(price, balance)) and one entry per org the caller belongs to whose `org_karma_policies` row is enabled. `covers` = min(price, org balance, remaining per-member cap), or 0 if the price exceeds `max_price_per_request`.
- `p_funding = 'organization'` requires org membership and an enabled policy (`forbidden`), and fails with `budget_exceeded` past the per-member cap for the period, past `max_price_per_request`, or when the org balance is too low. If the policy lists `eligible_community_ids`, the requester must be an active member of one (`forbidden`); that community becomes the attribution. Refunds return to the org account and free the cap.

### Karma
- `KarmaSummary.held` = open personally funded holds. `recent` = the last 20 transactions on the caller's account; `id` is the transaction id; `kind` ∈ `grant | hold | refund | settle | bonus | adjustment`.

### Configuration keys added to `economy_config` **(v0.2)**
`expiry_hours.confirm`, `dispute_window_days`, `rate_limits.intro_requests_per_day`,
`rate_limits.relationship_writes_per_hour`. `routing_config` holds `w_comfort, w_strength,
w_trust, w_help, w_karma, karma_cap, bias, hop_penalty, comfort_floor, unknown_comfort,
max_intermediaries, degree_cap, helpfulness_prior_a/b, band_high, band_medium`. Validation
rejects `w_karma × karma_cap > 0.2` (the ±0.05 bound). All seeded values are placeholders.


---

## 7. Milestone 4 additions (v0.3, binding)

Owner product decisions of 2026-12-07 (milestone 4), provisional and reversible:

| # | Decision | Encoding |
|---|---|---|
| P1 | Editing comfort keeps the existing route consent unless the user explicitly changes it | `relationship_set.p_route_consent` defaults to **null = keep**. A brand-new edge with null consent starts `private`. |
| P2 | Direct connections are free | Direct route price 0 (already v0.2). `new_conversation` stays 0. |
| P3 | Lifetime karma is a historical contribution metric, but fraudulent rewards are reversible through an auditable correction | Staff-only `app.karma_correction(...)` posts a `correction` txn with **negative** `counts_as_earned` entries. Lifetime earned = Σ counts_as_earned entries, so it falls only through an audited correction. Invariant 6 is amended accordingly. |
| P4 | Disputes and corrections never create unaccounted karma and never silently take a balance below zero | A clawback takes at most the available balance. The shortfall is recorded as **debt** on a per-user `receivable` account (double-entry, sums to zero), shown privately to the user in `KarmaSummary.debt`, and recovered automatically from that user's future earnings before they become spendable. Reconciliation checks receivables. |
| P5 | Intermediaries get an introduction history | `api.intro_history` (below). |
| P6 | Declines stay private | Everyone except the person who declined sees a declined request as status **`closed`**. The requester is told only that it "couldn't go ahead" and that karma was refunded. |
| P7 | Nobody sees another person's comfort | Unchanged (D5). Export returns only the caller's own ratings. |
| P8 | One configurable karma policy per organization | Unchanged schema (one `org_karma_policies` row per org), editable by org admins via `api.org_policy_set`. |
| — | No real-money karma purchases | Not implemented. |

### Types (additions)
```ts
type IntroStatus = /* v0.2 values */ | 'closed';     // what non-decliners see for 'declined' (P6)
interface MyProfile { /* … */ onboarding_complete: boolean }   // now stored, set by profile_complete_onboarding
interface Community { /* … */ my_routable: boolean | null }    // null when not a member
interface KarmaSummary { /* … */ debt: number }               // private; 0 normally (P4)
interface Notification { id: UUID; kind: NotificationKind; created_at: string; read_at: string | null;
  intro_id: UUID | null; community_id: UUID | null; org_id: UUID | null;
  title: string; body: string }   // plain copy, no private data, no names of decliners
type NotificationKind = 'intro_received' | 'intro_forwarded_to_you' | 'intro_accepted' | 'intro_completed'
  | 'intro_closed' | 'intro_expired' | 'intro_reward' | 'intro_refund' | 'dispute_opened' | 'dispute_resolved'
  | 'join_request' | 'join_approved' | 'karma_correction';
interface JoinRequest { user: PublicProfile; requested_at: string }
interface OrgSummary { id: UUID; name: string; slug: string; kind: 'university' | 'enterprise' | 'other';
  my_role: 'member' | 'admin' | 'owner' }
interface OrgAdminOverview { org: OrgSummary; member_count: number;
  communities: { id: UUID; name: string; member_count: number; pending_requests: number }[];
  budget: { balance: number; spent_this_period: number; period: string } | null;
  policy: OrgPolicy | null;
  intros_this_period: { requested: number; completed: number; closed: number; expired: number } }  // aggregates only
interface OrgPolicy { enabled: boolean; per_member_cap: number; period: 'month' | 'quarter' | 'year';
  max_price_per_request: number | null; eligible_community_ids: UUID[] }
```

### RPCs (additions; all authenticated, `api` schema, same conventions as §1)
| RPC | Args | Returns | Notes |
|---|---|---|---|
| `api.profile_complete_onboarding` | — | `MyProfile` | Requires a profile and ≥1 active or pending community; sets `onboarding_complete`. Idempotent. |
| `api.relationship_set` | as v0.2, `p_route_consent text default null` | `Relationship` | **P1:** null keeps the current consent. |
| `api.relationship_set_consent` | as v0.2 | `Relationship` | Revocation (`'private'`) takes effect **immediately** for every new `routes_find` / `intro_request`. In-flight intros already past that hop are unaffected; a not-yet-reached hop over a revoked edge makes the intro `closed` with a refund at the next transition or expiry sweep. |
| `api.intro_history` | `p_limit int default 50, p_before timestamptz default null` | `IntroRequest[]` | Every intro the caller took part in, any role, including ones an intermediary already forwarded. D10 redaction applies; P6 status mapping applies. |
| `api.notifications_list` | `p_limit int default 50, p_before timestamptz default null` | `Notification[]` | Caller's own only. |
| `api.notifications_unread_count` | — | `{ unread: number }` | |
| `api.notifications_mark_read` | `p_ids uuid[] default null` | `{ unread: number }` | null = all. |
| `api.community_join_requests` | `p_community_id uuid` | `JoinRequest[]` | Moderators/owners of the community, or admins of its org; else `forbidden`. |
| `api.community_join_decide` | `p_community_id uuid, p_user uuid, p_approve boolean` | `void` | Approve → active + `join_approved` notification. Reject → removed silently (no notification). |
| `api.org_list_mine` | — | `OrgSummary[]` | |
| `api.org_admin_overview` | `p_org_id uuid` | `OrgAdminOverview` | Org admins/owners only. **Aggregates only:** never members' relationships, comfort, balances or individual intros. |
| `api.org_members` | `p_org_id uuid, p_limit int default 50, p_offset int default 0` | `(PublicProfile & { role })[]` | Org admins/owners only. |
| `api.org_policy_set` | `p_org_id uuid, p_policy jsonb` | `OrgPolicy` | Org admins/owners only; validated; audited. |
| `api.account_export` | — | `jsonb` | Everything held about the caller: profile (incl. private), memberships, **own** outgoing relationships with own ratings, intros as participant (D10-redacted), karma transactions and entries on own account, notifications, consent history. Never other people's ratings. Rate limited. |
| `api.account_delete` | `p_confirm_handle text` | `{ deleted: true }` | Must equal the caller's handle (`invalid_input`). Atomically: cancels/closes every open intro the caller is part of **with refunds**; deletes all relationship edges **from and to** the caller, memberships, notifications, private profile data and staff/org roles; replaces the public profile with a tombstone (no name, handle, headline or photo) kept only so ledger rows stay valid; writes an audit row without personal data; finally deletes the `auth.users` row. Karma balance is forfeited to the system account (audited). Irreversible. |

### Internal (not granted to clients)
`app.karma_correction(p_txn_id uuid, p_reason text, p_staff uuid)` (P3/P4), `app.notify(...)`.

### Errors
New uses of existing codes only. `account_delete` and `account_export` are rate limited (`rate_limited`).

### Implementation notes (v0.3, database)
Where `apps/web/supabase/` (migrations 0007–0012) settles something §7 left open:

- **Status `closed` is stored**, not only displayed: an intro closed because a
  not-yet-reached hop lost consent, or because an intermediary/target deleted their
  account, has status `closed` (always refunded, `intro_closed` notice). `declined` is
  still stored as `declined` and mapped to `closed` for everyone but the decliner.
  `intro_history` lists intros the caller has *reached* (an intermediary sees an
  intro only once it has been forwarded to them).
- **`Notification.id`** is a public uuid (the internal row id is never exposed).
  `notifications_mark_read` ignores ids that are not the caller's and rejects more
  than 500 ids (`invalid_input`).
- **Rejecting a join request** deletes the pending membership; the user may ask again.
- **`OrgPolicy.period`**: `org_policy_set` accepts `month`/`quarter`/`year` only;
  existing `week` rows stay valid and are honoured by caps. `OrgSummary.my_role`
  includes `owner`. In `OrgAdminOverview`, `intros_this_period` counts org-funded
  intros only, `closed` = declined + closed + cancelled, and `spent_this_period`
  excludes refunded holds; `budget` is null with no policy and no org account.
- **Handles starting `deleted-`** are reserved for tombstones (`invalid_input`).
- **Rate limits**: `account_exports_per_day` and `account_deletes_per_hour` are read
  from `economy_config.rate_limits` and default to 5 while v1 lacks them.
- **Corrections and debt**: repayment takes only from *earned* credits (settlement
  shares, bonuses); grants and refunds are never used to repay. An upheld dispute on a
  completed intro claws back each share (balance first, the rest as debt) and leaves
  lifetime unchanged; only `karma_correction` lowers lifetime, and it does not re-take
  what a dispute already reclaimed. `KarmaSummary.recent` may contain kind
  `correction` ("Correction after review").
- **Deletion**: the user's open disputes are withdrawn; disputes others opened stay
  open for staff. Free text naming the user (name and each word of it, handle,
  headline, email) is redacted in other people's messages, notes, dispute reasons, txn
  reasons and audit details; the user's own messages are removed. Debt is written off
  with the forfeited balance. Lifetime history stays on the (undiscoverable) tombstone.
  A delete of the `auth.users` row by any route erases first (trigger). If the
  database owner may not delete from `auth.users`, `account_delete` still erases,
  returns `{ deleted: true }` and audits `auth_user_deleted {deleted:false}`; an Edge
  Function must then remove the auth user (see `apps/web/supabase/README.md`). A
  deleted user's still-valid JWT gets `not_authenticated` (or `forbidden` while only
  the profile is erased) from every RPC.
- **Export** also contains the account email, the debt account's entries, disputes the
  caller opened and their staff role.
- **Route reasons** (§6): reasons are distinct per hop and a community or org name is
  used at most once per route; a hop with nothing shared reads "Connected on Pipeline".

