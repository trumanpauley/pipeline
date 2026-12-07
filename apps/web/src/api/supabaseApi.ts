import type { SupabaseClient } from '@supabase/supabase-js';
import { RPC_NAMES, type PipelineApi } from './PipelineApi';
import { API_ERROR_CODES, ApiError, type ApiErrorCode } from './types';

/**
 * PipelineApi over Supabase RPCs in the `api` schema (contract §3). Complete but unused until the
 * owner creates the Pipeline V1 project. Every sensitive rule runs in Postgres; this file only maps
 * method arguments to `p_*` parameters and RPC errors (`P0001` + snake_case message) to `ApiError`.
 */

type Args = Record<string, unknown>;

export function toApiError(err: { message?: string; code?: string; details?: string | null } | null | undefined): ApiError {
  const msg = (err?.message ?? '').trim();
  const code = API_ERROR_CODES.find((c) => msg === c || msg.startsWith(`${c}:`));
  // Contract §6: P0001, message = the code, details = an optional machine hint (e.g. handle_taken).
  if (code) return new ApiError(code as ApiErrorCode, err?.details?.trim() || null);
  if (err?.code === 'PGRST301' || /JWT/i.test(msg)) return new ApiError('not_authenticated', msg);
  return new ApiError('unknown', msg || 'request failed');
}

/** Drops undefined values so database defaults apply (e.g. `p_route_consent default 'private'`). */
const clean = (a: Args): Args => Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined));

export function createSupabaseApi(sb: SupabaseClient): PipelineApi {
  async function call<T>(name: string, args: Args = {}): Promise<T> {
    const { data, error } = await sb.schema('api').rpc(name, clean(args));
    if (error) throw toApiError(error);
    return data as T;
  }
  const N = RPC_NAMES;

  return {
    kind: 'supabase',
    publicConfig: () => call(N.publicConfig),
    profileUpsert: (handle, displayName, headline, discoverable) =>
      call(N.profileUpsert, { p_handle: handle, p_display_name: displayName, p_headline: headline, p_discoverable: discoverable }),
    profileMe: () => call(N.profileMe),
    profileGet: (handle) => call(N.profileGet, { p_handle: handle }),
    peopleSearch: (query, limit) => call(N.peopleSearch, { p_query: query, p_limit: limit }),

    communityListMine: () => call(N.communityListMine),
    communityDiscover: (query) => call(N.communityDiscover, { p_query: query ?? undefined }),
    communityJoin: (id) => call(N.communityJoin, { p_community_id: id }),
    communityLeave: (id) => call(N.communityLeave, { p_community_id: id }),
    communitySetRoutable: (id, routable) => call(N.communitySetRoutable, { p_community_id: id, p_routable: routable }),
    communityMembers: (id, limit, offset) => call(N.communityMembers, { p_community_id: id, p_limit: limit, p_offset: offset }),

    relationshipList: () => call(N.relationshipList),
    relationshipSet: (person, comfort, closeness, routeConsent) =>
      call(N.relationshipSet, { p_person: person, p_comfort: comfort, p_closeness: closeness, p_route_consent: routeConsent ?? undefined }),
    relationshipSetConsent: (person, routeConsent) => call(N.relationshipSetConsent, { p_person: person, p_route_consent: routeConsent }),
    relationshipHide: (person, hidden) => call(N.relationshipHide, { p_person: person, p_hidden: hidden }),
    relationshipRemove: (person) => call(N.relationshipRemove, { p_person: person }),

    routesFind: (target, overrides, limit) =>
      call(N.routesFind, { p_target: target, p_comfort_overrides: overrides ?? undefined, p_limit: limit }),

    introRequest: (target, routeId, message, funding, orgId, idempotencyKey) =>
      call(N.introRequest, { p_target: target, p_route_id: routeId, p_message: message, p_funding: funding, p_org_id: orgId, p_idempotency_key: idempotencyKey }),
    introInbox: () => call(N.introInbox),
    introSent: () => call(N.introSent),
    introForward: (intro, note) => call(N.introForward, { p_intro: intro, p_note: note ?? null }),
    introDecline: (intro) => call(N.introDecline, { p_intro: intro }),
    introAccept: (intro) => call(N.introAccept, { p_intro: intro }),
    introConfirm: (intro, key) => call(N.introConfirm, { p_intro: intro, p_idempotency_key: key }),
    introCancel: (intro) => call(N.introCancel, { p_intro: intro }),
    introDispute: (intro, reason) => call(N.introDispute, { p_intro: intro, p_reason: reason }),

    karmaSummary: () => call(N.karmaSummary),

    profileCompleteOnboarding: () => call(N.profileCompleteOnboarding),
    introHistory: (limit, before) => call(N.introHistory, { p_limit: limit, p_before: before ?? undefined }),
    notificationsList: (limit, before) => call(N.notificationsList, { p_limit: limit, p_before: before ?? undefined }),
    notificationsUnreadCount: () => call(N.notificationsUnreadCount),
    notificationsMarkRead: (ids) => call(N.notificationsMarkRead, { p_ids: ids ?? undefined }),
    communityJoinRequests: (id) => call(N.communityJoinRequests, { p_community_id: id }),
    communityJoinDecide: (id, user, approve) => call(N.communityJoinDecide, { p_community_id: id, p_user: user, p_approve: approve }),
    orgListMine: () => call(N.orgListMine),
    orgAdminOverview: (id) => call(N.orgAdminOverview, { p_org_id: id }),
    orgMembers: (id, limit, offset) => call(N.orgMembers, { p_org_id: id, p_limit: limit, p_offset: offset }),
    orgPolicySet: (id, policy) => call(N.orgPolicySet, { p_org_id: id, p_policy: policy }),
    accountExport: () => call(N.accountExport),
    accountDelete: (handle) => call(N.accountDelete, { p_confirm_handle: handle }),
  };
}
