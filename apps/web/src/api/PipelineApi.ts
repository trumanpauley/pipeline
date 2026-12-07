import type {
  Community, IntroRequest, KarmaSummary, MyProfile, PublicConfig, PublicProfile, Relationship, Route, UUID, Visibility,
} from './types';

/**
 * The client view of the `api` schema. One method per RPC in docs/V1_API_CONTRACT.md §3, named as the
 * RPC in camelCase (`api.profile_upsert` → `profileUpsert`). Arguments keep the contract's order;
 * the `p_` prefix is dropped. Every method rejects with `ApiError` carrying the contract's error code.
 */
export interface PipelineApi {
  /** Which implementation this is. The UI shows a persistent notice for `local`. */
  readonly kind: 'local' | 'supabase';

  // Profiles and auth
  publicConfig(): Promise<PublicConfig>;
  profileUpsert(handle: string, displayName: string, headline: string | null, discoverable: Visibility): Promise<MyProfile>;
  profileMe(): Promise<MyProfile>;
  profileGet(handle: string): Promise<PublicProfile>;
  peopleSearch(query: string, limit?: number): Promise<PublicProfile[]>;

  // Communities
  communityListMine(): Promise<Community[]>;
  communityDiscover(query?: string | null): Promise<Community[]>;
  communityJoin(communityId: UUID): Promise<Community>;
  communityLeave(communityId: UUID): Promise<void>;
  communitySetRoutable(communityId: UUID, routable: boolean): Promise<void>;
  communityMembers(communityId: UUID, limit?: number, offset?: number): Promise<PublicProfile[]>;

  // Relationships (private)
  relationshipList(): Promise<Relationship[]>;
  /**
   * Overwrites every field (contract v0.2; open question 12). Consent is required here, although the RPC
   * defaults it to 'private', so a comfort edit can never silently reset someone's consent.
   */
  relationshipSet(person: UUID, comfort: number | null, closeness: number | null, routeConsent: Visibility): Promise<Relationship>;
  relationshipSetConsent(person: UUID, routeConsent: Visibility): Promise<Relationship>;
  relationshipHide(person: UUID, hidden: boolean): Promise<Relationship>;
  relationshipRemove(person: UUID): Promise<void>;

  // Routes
  routesFind(target: UUID, comfortOverrides?: Record<UUID, number> | null, limit?: number): Promise<Route[]>;

  // Introductions
  introRequest(target: UUID, routeId: string, message: string, funding: 'personal' | 'organization', orgId: UUID | null, idempotencyKey: string): Promise<IntroRequest>;
  introInbox(): Promise<IntroRequest[]>;
  introSent(): Promise<IntroRequest[]>;
  introForward(intro: UUID, note?: string | null): Promise<IntroRequest>;
  introDecline(intro: UUID): Promise<IntroRequest>;
  introAccept(intro: UUID): Promise<IntroRequest>;
  introConfirm(intro: UUID, idempotencyKey: string): Promise<IntroRequest>;
  introCancel(intro: UUID): Promise<IntroRequest>;
  introDispute(intro: UUID, reason: string): Promise<{ dispute_id: UUID }>;

  // Karma
  karmaSummary(): Promise<KarmaSummary>;
}

/** RPC names in the `api` schema, keyed by method. Used by the Supabase implementation and a contract test. */
export const RPC_NAMES = {
  publicConfig: 'public_config',
  profileUpsert: 'profile_upsert',
  profileMe: 'profile_me',
  profileGet: 'profile_get',
  peopleSearch: 'people_search',
  communityListMine: 'community_list_mine',
  communityDiscover: 'community_discover',
  communityJoin: 'community_join',
  communityLeave: 'community_leave',
  communitySetRoutable: 'community_set_routable',
  communityMembers: 'community_members',
  relationshipList: 'relationship_list',
  relationshipSet: 'relationship_set',
  relationshipSetConsent: 'relationship_set_consent',
  relationshipHide: 'relationship_hide',
  relationshipRemove: 'relationship_remove',
  routesFind: 'routes_find',
  introRequest: 'intro_request',
  introInbox: 'intro_inbox',
  introSent: 'intro_sent',
  introForward: 'intro_forward',
  introDecline: 'intro_decline',
  introAccept: 'intro_accept',
  introConfirm: 'intro_confirm',
  introCancel: 'intro_cancel',
  introDispute: 'intro_dispute',
  karmaSummary: 'karma_summary',
} as const satisfies Record<Exclude<keyof PipelineApi, 'kind'>, string>;
