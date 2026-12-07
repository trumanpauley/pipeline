# Pipeline V1: API contract (v0.1, 2026-12-07)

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
| `api.community_members` | `p_community_id uuid, p_limit int, p_offset int` | `PublicProfile[]` (members only) |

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
- returns up to `p_limit` diverse routes, where alternates must differ in the first intermediary or share at most 50% of their nodes.

The returned `likelihood_band` buckets `route_p`. **Raw scores never leave the server.**

---

## 5. Karma ledger invariants (tested)

1. Every transaction's entries sum to 0, enforced by a deferred constraint trigger.
2. User accounts never go negative. Org accounts never go below 0 or past their policy caps.
3. A unique `idempotency_key` per transaction: no double rewards, no double refunds.
4. An intro holds once, and then either settles or refunds exactly once (a state machine under `FOR UPDATE`).
5. `karma_entries` is append-only: no UPDATE or DELETE grants, plus a trigger that raises.
6. Lifetime earned = the sum of positive `counts_as_earned` entries to the user's account. It never decreases.
7. Reconciliation: Σ all entries = 0, and the escrow balance = Σ open holds.
