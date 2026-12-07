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

export type IntroStatus = 'pending' | 'forwarded' | 'accepted' | 'completed' | 'declined' | 'expired' | 'cancelled' | 'disputed';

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
  recent: { id: UUID; kind: string; amount: number; created_at: string; label: string }[];
}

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
