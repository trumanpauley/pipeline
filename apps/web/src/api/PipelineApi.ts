import type {
  Community, IntroRequest, JoinRequest, KarmaSummary, MyProfile, Notification, OrgAdminOverview, OrgMember, OrgPolicy,
  OrgSummary, PublicConfig, PublicProfile, Relationship, Route, UUID, Visibility,
} from './types';

/**
 * The client view of the `api` schema. One method per RPC in docs/V1_API_CONTRACT.md §3, named as the
 * RPC in camelCase (`api.profile_upsert` → `profileUpsert`). Arguments keep the contract's order;
 * the `p_` prefix is dropped. Every method rejects with `ApiError` carrying the contract's error code.
 */
export interface PipelineApi {
  /**
   * Which implementation this is: `supabase` (production), `sql-preview` (the real SQL in PGlite,
   * synthetic data) or `local` (the in-memory TypeScript backend, synthetic data). Prefer
   * `Backend.synthetic` in the UI to decide whether to show the synthetic-data notice.
   */
  readonly kind: 'local' | 'sql-preview' | 'supabase';

  // Profiles and auth
  publicConfig(): Promise<PublicConfig>;
  profileUpsert(handle: string, displayName: string, headline: string | null, discoverable: Visibility): Promise<MyProfile>;
  profileMe(): Promise<MyProfile>;
  profileGet(handle: string): Promise<PublicProfile>;
  peopleSearch(query: string, limit?: number): Promise<PublicProfile[]>;
  /** v0.3 */
  profileCompleteOnboarding(): Promise<MyProfile>;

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
   * v0.3 (P1): `routeConsent` null/undefined keeps the current consent (a new edge starts 'private').
   */
  relationshipSet(person: UUID, comfort: number | null, closeness: number | null, routeConsent?: Visibility | null): Promise<Relationship>;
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

  /** v0.3: every intro the caller took part in, any role (D10 redaction, P6 status mapping). */
  introHistory(limit?: number, before?: string | null): Promise<IntroRequest[]>;

  // Karma
  karmaSummary(): Promise<KarmaSummary>;

  // Notifications (v0.3)
  notificationsList(limit?: number, before?: string | null): Promise<Notification[]>;
  notificationsUnreadCount(): Promise<{ unread: number }>;
  notificationsMarkRead(ids?: UUID[] | null): Promise<{ unread: number }>;

  // Moderation (v0.3)
  communityJoinRequests(communityId: UUID): Promise<JoinRequest[]>;
  communityJoinDecide(communityId: UUID, user: UUID, approve: boolean): Promise<void>;

  // Organizations (v0.3)
  orgListMine(): Promise<OrgSummary[]>;
  orgAdminOverview(orgId: UUID): Promise<OrgAdminOverview>;
  orgMembers(orgId: UUID, limit?: number, offset?: number): Promise<OrgMember[]>;
  orgPolicySet(orgId: UUID, policy: OrgPolicy): Promise<OrgPolicy>;

  // Account (v0.3)
  accountExport(): Promise<Record<string, unknown>>;
  accountDelete(confirmHandle: string): Promise<{ deleted: true }>;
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
  profileCompleteOnboarding: 'profile_complete_onboarding',
  introHistory: 'intro_history',
  notificationsList: 'notifications_list',
  notificationsUnreadCount: 'notifications_unread_count',
  notificationsMarkRead: 'notifications_mark_read',
  communityJoinRequests: 'community_join_requests',
  communityJoinDecide: 'community_join_decide',
  orgListMine: 'org_list_mine',
  orgAdminOverview: 'org_admin_overview',
  orgMembers: 'org_members',
  orgPolicySet: 'org_policy_set',
  accountExport: 'account_export',
  accountDelete: 'account_delete',
} as const satisfies Record<Exclude<keyof PipelineApi, 'kind'>, string>;
