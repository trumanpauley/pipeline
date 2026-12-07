/**
 * Types from docs/V1_API_CONTRACT.md §2, implemented exactly. The SQL side returns jsonb with
 * these shapes. If you need to change one, change the contract in the same commit.
 */

export type UUID = string;
export type Visibility = 'private' | 'community' | 'network'; // route_consent / discoverable scope
export type Band = 'not_comfortable' | 'somewhat' | 'comfortable' | 'very_comfortable' | 'unrated';

export interface PublicProfile {
  id: UUID;
  handle: string;
  display_name: string;
  headline: string | null;
  photo_url: string | null;
  lifetime_karma: number;
  shared_communities: { id: UUID; name: string }[];
}

export interface MyProfile extends PublicProfile {
  discoverable: Visibility;
  onboarding_complete: boolean;
  karma_balance: number; /* private: only ever returned to the owner */
}

export interface Community {
  id: UUID;
  org_id: UUID | null;
  name: string;
  slug: string;
  visibility: 'public' | 'org' | 'invite';
  join_policy: 'open' | 'domain' | 'request' | 'invite';
  member_count: number;
  my_role: 'member' | 'moderator' | 'owner' | null;
  my_status: string | null;
  /** v0.3: whether the caller lets this community's edges route; null when not a member. */
  my_routable: boolean | null;
}

export interface Relationship {
  person: PublicProfile;
  comfort: number | null;
  band: Band;
  closeness: 1 | 2 | 3 | 4 | 5 | null;
  route_consent: Visibility;
  hidden_from_routing: boolean;
  updated_at: string;
}

export interface RouteHop {
  from: UUID;
  to: UUID;
  reasons: string[]; /* e.g. "Both in Harvard Baseball" */
}

export interface Route {
  id: string; /* stable hash of node list */
  people: PublicProfile[]; /* intermediaries in order */
  hops: RouteHop[];
  intermediaries: number;
  likelihood_band: 'high' | 'medium' | 'low';
  recommended: boolean;
  price: number;
  funding_options: FundingOption[];
}

export interface FundingOption {
  account: 'personal' | 'organization';
  org_id?: UUID;
  label: string;
  covers: number;
}

/** v0.3 (P6): non-decliners see a declined request as 'closed'. Only the decliner ever sees 'declined'. */
export type IntroStatus = 'pending' | 'forwarded' | 'accepted' | 'completed' | 'declined' | 'closed' | 'expired' | 'cancelled' | 'disputed';

export interface IntroRequest {
  id: UUID;
  status: IntroStatus;
  role: 'requester' | 'intermediary' | 'target';
  requester: PublicProfile;
  target: PublicProfile;
  next_person: PublicProfile | null;
  position: { hop: number; of: number } | null;
  message: string;
  reasons: string[];
  price: number;
  expires_at: string;
  created_at: string;
  resolved_at: string | null;
}

export interface KarmaSummary {
  balance: number;
  held: number;
  lifetime_earned: number;
  /** v0.3 (P4): private; karma owed after a correction, recovered from future earnings. Normally 0. */
  debt: number;
  recent: { id: UUID; kind: string; amount: number; created_at: string; label: string }[];
}

// ---- v0.3 additions (contract §7) ----

export type NotificationKind =
  | 'intro_received' | 'intro_forwarded_to_you' | 'intro_accepted' | 'intro_completed'
  | 'intro_closed' | 'intro_expired' | 'intro_reward' | 'intro_refund' | 'dispute_opened' | 'dispute_resolved'
  | 'join_request' | 'join_approved' | 'karma_correction';

export interface Notification {
  id: UUID;
  kind: NotificationKind;
  created_at: string;
  read_at: string | null;
  intro_id: UUID | null;
  community_id: UUID | null;
  org_id: UUID | null;
  title: string;
  body: string;
}

export interface JoinRequest { user: PublicProfile; requested_at: string }

export interface OrgSummary {
  id: UUID;
  name: string;
  slug: string;
  kind: 'university' | 'enterprise' | 'other';
  my_role: 'member' | 'admin' | 'owner';
}

export interface OrgPolicy {
  enabled: boolean;
  per_member_cap: number;
  period: 'month' | 'quarter' | 'year';
  max_price_per_request: number | null;
  eligible_community_ids: UUID[];
}

/** Aggregates only: never members' relationships, comfort, balances or individual intros. */
export interface OrgAdminOverview {
  org: OrgSummary;
  member_count: number;
  communities: { id: UUID; name: string; member_count: number; pending_requests: number }[];
  budget: { balance: number; spent_this_period: number; period: string } | null;
  policy: OrgPolicy | null;
  intros_this_period: { requested: number; completed: number; closed: number; expired: number };
}

export type OrgMember = PublicProfile & { role: 'member' | 'admin' | 'owner' };

/** `api.public_config()` */
export interface PublicConfig {
  economy_version: number;
  routing_version: number;
}

/** Stable error codes (contract §1). */
export type ApiErrorCode =
  | 'not_authenticated'
  | 'forbidden'
  | 'not_found'
  | 'invalid_input'
  | 'insufficient_karma'
  | 'duplicate_request'
  | 'invalid_state'
  | 'rate_limited'
  | 'consent_required'
  | 'budget_exceeded';

export const API_ERROR_CODES: readonly ApiErrorCode[] = [
  'not_authenticated', 'forbidden', 'not_found', 'invalid_input', 'insufficient_karma',
  'duplicate_request', 'invalid_state', 'rate_limited', 'consent_required', 'budget_exceeded',
];

/**
 * `code` is a contract §1 code. `detail` is the short machine hint from PostgREST `details`
 * (e.g. `handle_taken`); branch on it if needed, but never show it raw (contract §6).
 */
export class ApiError extends Error {
  readonly code: ApiErrorCode | 'unknown';
  readonly detail: string | null;
  constructor(code: ApiErrorCode | 'unknown', detail?: string | null) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'ApiError';
    this.code = code;
    this.detail = detail ?? null;
  }
}
