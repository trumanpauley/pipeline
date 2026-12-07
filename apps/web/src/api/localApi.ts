import type { PipelineApi } from './PipelineApi';
import {
  ApiError, type Community, type FundingOption, type IntroRequest, type IntroStatus, type JoinRequest, type KarmaSummary, type MyProfile,
  type Notification, type NotificationKind, type OrgAdminOverview, type OrgMember, type OrgPolicy, type OrgSummary, type PublicProfile,
  type Relationship, type Route, type RouteHop, type UUID, type Visibility,
} from './types';
import { DEFAULT_ECONOMY, DEFAULT_ROUTING, introPrice, splitReward, type EconomyConfig, type RoutingConfig } from '../core/config';
import { bandOf } from '../core/comfort';
import { IntroError, atTarget, currentActor, isOpen, transition, type IntroAction } from '../core/intro';
import {
  LedgerError, balance, ensureAccount, heldFrom, holdForIntro, lifetimeEarned, orgAccountId, postTxn, refundIntro, settleIntro, SYSTEM, userAccountId,
} from '../core/ledger';
import { findCandidates, findRoutes, likelihoodBand, type EligibleEdge, type NodeFacts, type RoutingInput, type ScoredRoute } from '../core/routing';
import { seedState, type Edge, type LocalIntro, type LocalNotification, type LocalState, type LocalUser, type OrgRole } from './local/state';

/**
 * LOCAL DEVELOPMENT BACKEND. An in-memory implementation of docs/V1_API_CONTRACT.md over a synthetic
 * dataset. It enforces the same rules the SQL will: consent before an edge becomes a route (D4), no
 * RPC returns anyone else's comfort, closeness or edges (D5), target-only confirmation (D6), silent
 * declines with refunds, and an idempotent double-entry ledger. It is not a live service.
 */

export interface LocalApiOptions {
  state?: LocalState;
  /** The signed-in user id (from the local auth adapter), or null. */
  currentUser: () => string | null;
  now?: () => Date;
  routing?: RoutingConfig;
  economy?: EconomyConfig;
  /** Called after every mutation (e.g. to snapshot into sessionStorage). */
  onChange?: (s: LocalState) => void;
}

export interface LocalApi extends PipelineApi {
  readonly kind: 'local';
  /** Test and dev helpers. Not part of the contract. */
  readonly state: LocalState;
  /** Creates (or finds) an auth user for an email, as Supabase Auth would. Returns the user id. */
  authUserFor(email: string): string;
  /** Runs lazy expiry now (pg_cron's job in production). */
  expireDue(): number;
}

const VIS: Visibility[] = ['private', 'community', 'network'];
const HANDLE_RE = /^[a-z0-9-]{3,30}$/;

export function createLocalApi(opts: LocalApiOptions): LocalApi {
  const s: LocalState = opts.state ?? seedState();
  const now = opts.now ?? (() => new Date());
  const R = opts.routing ?? DEFAULT_ROUTING;
  const E = opts.economy ?? DEFAULT_ECONOMY;
  const L = s.ledger;
  // v0.3 fields, filled in for snapshots saved before they existed.
  s.notifications ??= [];
  s.debts ??= {};
  s.consentLog ??= [];
  s.exports ??= {};
  s.orgPolicies ??= Object.fromEntries(s.orgs.map((o) => [o.id, { enabled: true, per_member_cap: o.per_member_cap, period: 'quarter' as const, max_price_per_request: null, eligible_community_ids: [] }]));

  const changed = () => opts.onChange?.(s);
  const nextId = (prefix: string) => `${prefix}-${(++s.seq).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const fail = (code: ConstructorParameters<typeof ApiError>[0], detail?: string): never => { throw new ApiError(code, detail); };

  // ---------- identity and visibility ----------
  const me = (): LocalUser => {
    const id = opts.currentUser();
    // A deleted account has no auth row any more (account_delete removes it).
    if (!id || !s.users[id] || s.users[id].deleted) return fail('not_authenticated');
    return s.users[id];
  };
  /** Contract §6 (v0.2): before profile_upsert every RPC except public_config, profile_upsert and profile_me answers forbidden. */
  const meWithProfile = (): LocalUser => {
    const u = me();
    if (!u.has_profile) fail('forbidden', 'onboarding');
    return u;
  };
  const activeComms = (userId: string) => new Set(s.members.filter((m) => m.user_id === userId && m.status === 'active').map((m) => m.community_id));
  const sharedComms = (a: string, b: string) => { const A = activeComms(a); return [...activeComms(b)].filter((c) => A.has(c)); };
  const orgsOf = (userId: string) => s.orgMembers.filter((m) => m.user_id === userId).map((m) => m.org_id);
  const orgRole = (userId: string, orgId: string): OrgRole | null => { const m = s.orgMembers.find((x) => x.user_id === userId && x.org_id === orgId); return m ? m.role ?? 'member' : null; };
  const isOrgAdmin = (userId: string, orgId: string | null) => !!orgId && ['admin', 'owner'].includes(orgRole(userId, orgId) ?? '');
  const policyOf = (orgId: string): OrgPolicy => s.orgPolicies![orgId] ?? { enabled: true, per_member_cap: s.orgs.find((o) => o.id === orgId)?.per_member_cap ?? 0, period: 'quarter', max_price_per_request: null, eligible_community_ids: [] };
  const periodStart = (period: OrgPolicy['period']): number => {
    const t = now();
    const m = period === 'month' ? t.getUTCMonth() : period === 'quarter' ? t.getUTCMonth() - (t.getUTCMonth() % 3) : 0;
    return Date.UTC(t.getUTCFullYear(), m, 1);
  };
  const community = (id: string) => s.communities.find((c) => c.id === id);

  /** Profile visibility (D4/D5): yourself, `network` to any signed-in user, `community` to people who share an active community. */
  const canSee = (viewer: string, subject: string): boolean => {
    if (viewer === subject) return true;
    const u = s.users[subject];
    if (!u?.has_profile) return false;
    if (u.discoverable === 'network') return true;
    if (u.discoverable === 'community') return sharedComms(viewer, subject).length > 0;
    return false;
  };
  /** A community is visible when public, in the viewer's org, or the viewer is a member (any status). */
  const canSeeCommunity = (viewer: string, cid: string): boolean => {
    const c = community(cid);
    if (!c) return false;
    if (c.visibility === 'public') return true;
    if (s.members.some((m) => m.community_id === cid && m.user_id === viewer && m.status !== 'left' && m.status !== 'removed')) return true;
    return c.visibility === 'org' && !!c.org_id && orgsOf(viewer).includes(c.org_id);
  };

  const lifetime = (userId: string) => lifetimeEarned(L, userAccountId(userId));
  const publicProfile = (viewer: string, subjectId: string): PublicProfile => {
    const u = s.users[subjectId];
    if (u.deleted) return { id: u.id, handle: '', display_name: 'Deleted account', headline: null, photo_url: null, lifetime_karma: 0, shared_communities: [] };
    return {
      id: u.id, handle: u.handle ?? '', display_name: u.display_name, headline: u.headline, photo_url: null,
      lifetime_karma: lifetime(u.id),
      shared_communities: viewer === subjectId ? [] : sharedComms(viewer, subjectId).map((c) => ({ id: c, name: community(c)!.name })),
    };
  };
  const myProfile = (u: LocalUser): MyProfile => ({
    ...publicProfile(u.id, u.id),
    shared_communities: [],
    discoverable: u.discoverable,
    // v0.3: stored, set only by profile_complete_onboarding.
    onboarding_complete: !!u.onboarding_complete,
    karma_balance: balance(L, userAccountId(u.id)),
  });

  // ---------- communities ----------
  const toCommunity = (viewer: string, cid: string): Community => {
    const c = community(cid)!;
    const mine = s.members.find((m) => m.community_id === cid && m.user_id === viewer && m.status !== 'left' && m.status !== 'removed');
    return {
      id: c.id, org_id: c.org_id, name: c.name, slug: c.slug, visibility: c.visibility, join_policy: c.join_policy,
      member_count: s.members.filter((m) => m.community_id === cid && m.status === 'active').length,
      my_role: mine ? mine.role : null, my_status: mine ? mine.status : null,
      my_routable: mine ? (mine as { routable?: boolean }).routable ?? true : null,
    };
  };

  // ---------- relationships ----------
  const edgeOf = (rater: string, ratee: string) => s.edges.find((e) => e.rater === rater && e.ratee === ratee);
  const toRelationship = (viewer: string, e: Edge): Relationship => ({
    person: publicProfile(viewer, e.ratee), comfort: e.comfort, band: bandOf(e.comfort), closeness: e.closeness,
    route_consent: e.route_consent, hidden_from_routing: e.hidden, updated_at: e.updated_at,
  });
  const checkComfort = (v: number | null) => { if (v !== null && (!Number.isInteger(v) || v < 0 || v > 100)) fail('invalid_input', 'comfort'); };
  const checkCloseness = (v: number | null) => { if (v !== null && (!Number.isInteger(v) || v < 1 || v > 5)) fail('invalid_input', 'closeness'); };
  const checkVis = (v: string): Visibility => (VIS.includes(v as Visibility) ? (v as Visibility) : fail('invalid_input', 'visibility'));
  const requireOwnEdge = (viewer: string, person: string) => edgeOf(viewer, person) ?? fail('not_found');

  // ---------- routing (server-side; D4 eligibility, then core/routing) ----------
  const completedBetween = (a: string, b: string) => s.intros.filter((i) => i.status === 'completed' && hopPairs(i).some(([x, y]) => (x === a && y === b) || (x === b && y === a))).length;
  const hopPairs = (i: LocalIntro): [string, string][] => { const n = [i.requester, ...i.route, i.target]; return n.slice(1).map((v, k) => [n[k], v]); };
  const routableSomewhere = (u: string) => { const m = s.members.filter((x) => x.user_id === u && x.status === 'active'); return m.length === 0 || m.some((x) => x.routable); };
  const routableWith = (u: string, requester: string) => {
    const A = activeComms(requester);
    return s.members.some((m) => m.user_id === u && m.status === 'active' && m.routable && A.has(m.community_id));
  };

  /** D4: may this edge appear in a route for `requester`? Own edges always; others need the rater's consent and the ratee's visibility. */
  const edgeUsableFor = (e: Edge, requester: string): boolean => {
    if (!s.users[e.rater]?.has_profile || !s.users[e.ratee]?.has_profile) return false;
    if (e.rater === requester) return true;
    if (!canSee(requester, e.ratee)) return false;
    if (e.route_consent === 'private') return false;
    if (e.route_consent === 'community') return routableWith(e.rater, requester);
    return routableSomewhere(e.rater);
  };

  const strengthOf = (e: Edge) => {
    const close = e.closeness === null ? 0.35 : (e.closeness - 1) / 4;
    const mutual = edgeOf(e.ratee, e.rater) ? 1 : 0;
    const shared = Math.min(3, sharedComms(e.rater, e.ratee).length) / 3;
    return 0.6 * close + 0.2 * mutual + 0.2 * shared;
  };
  const trustOf = (e: Edge) => {
    const org = orgsOf(e.rater).some((o) => orgsOf(e.ratee).includes(o)) ? 0.5 : 0;
    return Math.min(1, org + (completedBetween(e.rater, e.ratee) > 0 ? 0.5 : 0));
  };
  const helpfulness = (u: string) => {
    const involved = s.intros.filter((i) => i.route.includes(u) && !isOpen(i.status) && i.status !== 'cancelled');
    const done = involved.filter((i) => i.status === 'completed').length;
    return (done + 2) / (involved.length + 4); // Bayesian prior of 0.5 so new people are not punished
  };

  const routingInput = (requester: string, target: string, overrides: Record<string, number> | null): RoutingInput => {
    const edges: EligibleEdge[] = [];
    const nodes: Record<string, NodeFacts> = {};
    for (const e of s.edges) {
      if (!edgeUsableFor(e, requester)) continue;
      edges.push({ from: e.rater, to: e.ratee, comfort: e.comfort, strength: strengthOf(e), trust: trustOf(e), hidden: e.hidden });
      if (!nodes[e.ratee]) nodes[e.ratee] = { helpfulness: helpfulness(e.ratee), lifetime_karma: lifetime(e.ratee) };
    }
    return { source: requester, target, edges, nodes, comfortOverrides: overrides };
  };

  /**
   * Mirrors app.hop_reasons (contract §6): the viewer's OWN comfort for their own hop only, communities the
   * viewer belongs to (or a party's own), orgs the viewer belongs to. Never another person's rating.
   */
  const reasonsFor = (viewer: string, a: string, b: string): string[] => {
    const out: string[] = [];
    if (a === viewer) {
      const c = edgeOf(viewer, b)?.comfort ?? null;
      out.push(c !== null && c >= 75 ? 'You feel very comfortable asking' : c !== null && c >= 50 ? 'You feel comfortable asking' : 'Someone you know');
    }
    const mine = activeComms(viewer);
    const partyIsViewer = viewer === a || viewer === b;
    out.push(...sharedComms(a, b).filter((c) => partyIsViewer || mine.has(c)).map((c) => community(c)!.name).sort().slice(0, 2).map((n) => `Both in ${n}`));
    const myOrgs = orgsOf(viewer);
    const org = s.orgs.filter((o) => orgsOf(a).includes(o.id) && orgsOf(b).includes(o.id) && (partyIsViewer || myOrgs.includes(o.id))).map((o) => o.name).sort()[0];
    if (org) out.push(`Both at ${org}`);
    return out.length ? out : ['Connected on Pipeline'];
  };

  const fundingOptions = (u: string, price: number): FundingOption[] => {
    const out: FundingOption[] = [{ account: 'personal', label: 'Your karma', covers: Math.min(price, Math.max(0, balance(L, userAccountId(u)))) }];
    for (const orgId of orgsOf(u)) {
      const org = s.orgs.find((o) => o.id === orgId)!;
      const pol = policyOf(orgId);
      if (!pol.enabled || !eligibleFor(pol, u)) continue;
      const room = Math.min(balance(L, orgAccountId(orgId)), pol.per_member_cap - orgSpendBy(orgId, u));
      const tooDear = pol.max_price_per_request !== null && price > pol.max_price_per_request;
      if (room > 0) out.push({ account: 'organization', org_id: orgId, label: `Covered by ${org.name}`, covers: tooDear ? 0 : Math.min(price, room) });
    }
    return out;
  };
  const eligibleFor = (pol: OrgPolicy, u: string) => !pol.eligible_community_ids.length || pol.eligible_community_ids.some((c) => activeComms(u).has(c));
  /** Org karma committed by one member this policy period (open holds plus settled): the policy cap applies to this. */
  const orgSpendBy = (orgId: string, u: string) => s.intros
    .filter((i) => i.requester === u && i.funding_org === orgId && Date.parse(i.created_at) >= periodStart(policyOf(orgId).period) && (isOpen(i.status) || i.status === 'completed' || i.status === 'disputed'))
    .reduce((a, i) => a + i.price, 0);

  const toRoute = (viewer: string, r: ScoredRoute, recommended: boolean): Route => {
    const price = introPrice(r.intermediaries.length, E);
    const hops: RouteHop[] = r.nodes.slice(1).map((to, i) => ({ from: r.nodes[i], to, reasons: reasonsFor(viewer, r.nodes[i], to) }));
    return {
      id: r.id, people: r.intermediaries.map((p) => publicProfile(viewer, p)), hops, intermediaries: r.intermediaries.length,
      likelihood_band: likelihoodBand(r.score, R), recommended, price, funding_options: fundingOptions(viewer, price),
    };
  };

  const parseOverrides = (viewer: string, raw: Record<UUID, number> | null | undefined): Record<string, number> | null => {
    if (!raw) return null;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (!edgeOf(viewer, k)) fail('forbidden', 'override'); // only the caller's own outgoing edges (contract §6)
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 100) fail('invalid_input', 'override');
      out[k] = v;
    }
    return out;
  };

  // ---------- intros ----------
  const intro = (id: string) => s.intros.find((i) => i.id === id) ?? fail('not_found');
  const roleOf = (i: LocalIntro, u: string): IntroRequest['role'] | null =>
    i.requester === u ? 'requester' : i.target === u ? 'target' : i.route.includes(u) ? 'intermediary' : null;

  /** D10: what each party may see. The requester never learns who declined; intermediaries see only their hop. */
  const toIntro = (i: LocalIntro, viewer: string): IntroRequest => {
    const role = roleOf(i, viewer)!;
    let next: PublicProfile | null = null;
    let position: IntroRequest['position'] = null;
    let reasons: string[];
    if (role === 'intermediary') {
      const idx = i.route.indexOf(viewer);
      const nextId = i.route[idx + 1] ?? i.target;
      next = publicProfile(viewer, nextId);
      position = { hop: idx + 1, of: i.route.length };
      reasons = reasonsFor(viewer, viewer, nextId);
    } else if (role === 'target') {
      reasons = reasonsFor(viewer, i.requester, viewer);
    } else {
      // Requester (v0.2): who holds it now while open, null once resolved, so a decline never reveals who declined.
      const holder = currentActor(i);
      if (holder) {
        next = publicProfile(viewer, holder);
        position = { hop: i.current_hop + 1, of: i.route.length + 1 };
      }
      reasons = reasonsFor(viewer, viewer, i.route[0] ?? i.target);
    }
    return {
      id: i.id, status: viewStatus(i, viewer), role, requester: publicProfile(viewer, i.requester), target: publicProfile(viewer, i.target),
      next_person: next, position, message: i.message, reasons, price: i.price, expires_at: i.expires_at, created_at: i.created_at, resolved_at: i.resolved_at,
    };
  };

  /** P6: only the person who declined ever sees 'declined'; everyone else sees 'closed'. */
  const decliner = (i: LocalIntro) => [...s.events].reverse().find((e) => e.intro_id === i.id && e.kind === 'decline')?.actor ?? null;
  const viewStatus = (i: LocalIntro, viewer: string): IntroStatus => (i.status === 'declined' && decliner(i) !== viewer ? 'closed' : i.status);
  /** Has the request reached this participant (so it is part of their history)? */
  const reached = (i: LocalIntro, u: string) => {
    if (i.requester === u) return true;
    if (i.target === u) return atTarget(i);
    const idx = i.route.indexOf(u);
    return idx >= 0 && idx <= i.current_hop;
  };

  // ---------- notifications (app.notify) ----------
  const notify = (user: string, kind: NotificationKind, ref: { intro?: string; community?: string; org?: string }, title: string, body: string) => {
    if (!s.users[user] || s.users[user].deleted) return;
    s.notifications!.push({ id: nextId('n'), user_id: user, kind, created_at: now().toISOString(), read_at: null, intro_id: ref.intro ?? null, community_id: ref.community ?? null, org_id: ref.org ?? null, title, body });
  };
  const nameOf = (u: string) => s.users[u]?.display_name || 'Someone';
  const refundLine = (i: LocalIntro) => (i.price === 0 ? 'Nothing was held for it.' : i.funding_org ? `The ${i.price} karma went back to ${s.orgs.find((o) => o.id === i.funding_org)?.name ?? 'your organisation'}’s budget.` : `The ${i.price} karma it held is back in your balance.`);
  /** Tells whoever holds the request now. Plain copy, no private data, never who declined. */
  const notifyHolder = (i: LocalIntro, first: boolean) => {
    const holder = currentActor(i);
    if (!holder) return;
    const kind = first ? 'intro_received' : 'intro_forwarded_to_you';
    if (holder === i.target) {
      notify(holder, kind, { intro: i.id }, `${nameOf(i.requester)} would like to meet you`, 'Accept, or decline quietly. Nobody is told if you say no.');
    } else {
      const left = i.route.length - i.route.indexOf(holder);
      notify(holder, kind, { intro: i.id }, `${nameOf(i.requester)} would like an intro to ${nameOf(i.target)}`,
        left === 1 ? `You know ${nameOf(i.target).split(' ')[0]}, so you’d introduce them directly.` : 'Pass it on, or decline quietly.');
    }
  };
  const notifyAfter = (i: LocalIntro, action: IntroAction, actor: string) => {
    const t = nameOf(i.target);
    switch (action) {
      case 'forward': notifyHolder(i, false); break;
      case 'accept': notify(i.requester, 'intro_accepted', { intro: i.id }, `${t} is happy to be introduced`, 'Karma is paid once the introduction is confirmed.'); break;
      case 'confirm': {
        notify(i.requester, 'intro_completed', { intro: i.id }, `You’ve been introduced to ${t}`, i.price ? `Your ${i.price} karma went to the people who helped.` : 'Enjoy the conversation.');
        const { perHop } = splitReward(i.price, i.route.length, E);
        i.route.forEach((u, h) => { if (perHop[h] > 0) notify(u, 'intro_reward', { intro: i.id }, `You earned ${perHop[h]} karma`, `Thanks for helping ${nameOf(i.requester)} meet ${t}.`); });
        break;
      }
      case 'decline': if (actor !== i.requester) notify(i.requester, 'intro_closed', { intro: i.id }, `Your request to ${t} couldn’t go ahead`, `${refundLine(i)} Nobody is told why, and that’s okay.`); break;
      case 'expire': notify(i.requester, 'intro_expired', { intro: i.id }, `Your request to ${t} expired`, refundLine(i)); break;
      case 'dispute': notify(actor, 'dispute_opened', { intro: i.id }, 'We’re looking into your report', 'Pipeline staff will review it. Karma stays where it is until then.'); break;
      default: break;
    }
  };

  /**
   * Contract §7: a not-yet-reached hop over a revoked (private, hidden or removed) edge closes the request with a
   * refund. The requester's own first hop never counts: own edges are always usable in one's own requests.
   */
  const sweepRevoked = (): number => {
    let n = 0;
    for (const i of s.intros) {
      if (!isOpen(i.status) || i.status === 'accepted') continue;
      const nodes = [i.requester, ...i.route, i.target];
      for (let k = i.current_hop + 1; k < nodes.length - 1; k++) {
        const e = edgeOf(nodes[k], nodes[k + 1]);
        if (e && e.route_consent !== 'private' && !e.hidden) continue;
        refundIntro(L, i.id, E.version, refundLabel, now().toISOString());
        Object.assign(i, { status: 'closed' as IntroStatus, resolved_at: now().toISOString() });
        s.events.push({ intro_id: i.id, actor: null, kind: 'closed_revoked', detail: {}, at: now().toISOString() });
        notify(i.requester, 'intro_closed', { intro: i.id }, `Your request to ${nameOf(i.target)} couldn’t go ahead`, `${refundLine(i)} Nobody is told why, and that’s okay.`);
        n++;
        break;
      }
    }
    return n;
  };

  const expireDue = (): number => {
    let n = 0;
    const t = now();
    for (const i of s.intros) {
      if (!isOpen(i.status) || t.getTime() < Date.parse(i.expires_at)) continue;
      apply(i, 'expire', 'system');
      n++;
    }
    n += sweepRevoked();
    if (n) changed();
    return n;
  };

  const timing = { perHopHours: E.expiry_hours.per_hop, confirmHours: E.expiry_hours.confirm, disputeWindowDays: E.dispute_window_days };
  const settleLabel = 'Thanks for making an introduction';
  const refundLabel = 'Returned: intro not completed';
  const apply = (i: LocalIntro, action: IntroAction, actor: string, detail: Record<string, string> = {}) => {
    let res;
    try {
      res = transition(i, action, actor, now(), timing);
    } catch (err) {
      if (err instanceof IntroError) fail(err.code);
      throw err;
    }
    // Ledger first, then state: a ledger failure leaves the intro unchanged (one transaction in SQL).
    if (res.effect === 'refund') refundIntro(L, i.id, E.version, refundLabel, now().toISOString());
    if (res.effect === 'settle') {
      const { perHop } = splitReward(i.price, i.route.length, E);
      settleIntro(L, i.id, i.route.map((u, h) => ({ account_id: ensureAccount(L, 'user', u), amount: perHop[h] })), E.version, settleLabel, now().toISOString());
    }
    Object.assign(i, { status: res.next.status, current_hop: res.next.current_hop, resolved_at: res.next.resolved_at, expires_at: res.next.expires_at, accepted_at: res.next.accepted_at });
    s.events.push({ intro_id: i.id, actor: actor === 'system' ? null : actor, kind: action, detail, at: now().toISOString() });
    notifyAfter(i, action, actor);
  };

  const wrap = async <T>(fn: () => T): Promise<T> => {
    try {
      expireDue();
      return structuredCloneSafe(fn());
    } catch (err) {
      if (err instanceof LedgerError) throw new ApiError(err.code, err.message);
      throw err;
    }
  };
  const mutate = async <T>(fn: () => T): Promise<T> => {
    const out = await wrap(fn);
    changed();
    return out;
  };

  const api: LocalApi = {
    kind: 'local',
    state: s,

    authUserFor(email: string) {
      const e = email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) fail('invalid_input', 'email');
      const found = Object.values(s.users).find((u) => u.email === e);
      if (found) return found.id;
      const id = nextId('u');
      s.users[id] = { id, email: e, handle: null, display_name: '', headline: null, discoverable: 'private', has_profile: false, created_at: now().toISOString() };
      // Verified email domains grant org membership (domain join policy).
      const domain = e.split('@')[1];
      for (const o of s.orgs) if (o.domains.includes(domain)) s.orgMembers.push({ org_id: o.id, user_id: id });
      changed();
      return id;
    },
    expireDue,

    // ---------- profiles ----------
    publicConfig: async () => ({ economy_version: E.version, routing_version: R.version }),

    profileUpsert: (handle, displayName, headline, discoverable) => mutate(() => {
      const u = me();
      const h = handle.trim().toLowerCase();
      if (!HANDLE_RE.test(h)) fail('invalid_input', 'handle');
      const name = displayName.trim();
      if (name.length < 1 || name.length > 80) fail('invalid_input', 'display_name');
      const head = headline?.trim() || null;
      if (head && head.length > 140) fail('invalid_input', 'headline');
      const vis = checkVis(discoverable);
      if (Object.values(s.users).some((x) => x.id !== u.id && x.handle === h)) fail('duplicate_request', 'handle_taken');
      const first = !u.has_profile;
      Object.assign(u, { handle: h, display_name: name, headline: head, discoverable: vis, has_profile: true });
      const acct = ensureAccount(L, 'user', u.id);
      if (first) {
        postTxn(L, { kind: 'grant', idempotency_key: `signup:${u.id}`, economy_version: E.version, label: 'Welcome to Pipeline', now: now().toISOString(),
          entries: [{ account_id: SYSTEM, amount: -E.signup_grant }, { account_id: acct, amount: E.signup_grant }] });
      }
      return myProfile(u);
    }),

    profileMe: () => wrap(() => {
      const u = me();
      if (!u.has_profile) fail('not_found', 'profile'); // the client sends the user to onboarding
      return myProfile(u);
    }),

    profileGet: (handle) => wrap(() => {
      const u = meWithProfile();
      const subject = Object.values(s.users).find((x) => x.has_profile && x.handle === handle.trim().toLowerCase());
      if (!subject || !canSee(u.id, subject.id)) fail('not_found');
      return publicProfile(u.id, subject!.id);
    }),

    peopleSearch: (query, limit = 20) => wrap(() => {
      const u = meWithProfile();
      const q = query.trim();
      if (q.length < 2 || q.length > 100) fail('invalid_input', 'p_query');
      const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
      const n = Math.max(1, Math.min(50, limit));
      return Object.values(s.users)
        .filter((x) => x.has_profile && x.id !== u.id && canSee(u.id, x.id))
        .filter((x) => { const hay = `${x.display_name} ${x.handle} ${x.headline ?? ''}`.toLowerCase().normalize('NFD').replace(/\p{M}/gu, ''); return terms.every((t) => hay.includes(t.normalize('NFD').replace(/\p{M}/gu, ''))); })
        .map((x) => publicProfile(u.id, x.id))
        .sort((a, b) => b.shared_communities.length - a.shared_communities.length || a.display_name.localeCompare(b.display_name))
        .slice(0, n);
    }),

    // ---------- communities ----------
    communityListMine: () => wrap(() => {
      const u = meWithProfile();
      return s.members.filter((m) => m.user_id === u.id && (m.status === 'active' || m.status === 'pending')).map((m) => toCommunity(u.id, m.community_id));
    }),

    communityDiscover: (query) => wrap(() => {
      const u = meWithProfile();
      const q = query?.trim().toLowerCase();
      return s.communities
        .filter((c) => c.visibility !== 'invite' && canSeeCommunity(u.id, c.id))
        .filter((c) => !q || c.name.toLowerCase().includes(q))
        .map((c) => toCommunity(u.id, c.id));
    }),

    communityJoin: (cid) => mutate(() => {
      const u = meWithProfile();
      const c = community(cid);
      if (!c || !canSeeCommunity(u.id, cid)) return fail('not_found');
      let m = s.members.find((x) => x.community_id === cid && x.user_id === u.id);
      if (m && (m.status === 'active' || m.status === 'pending')) return toCommunity(u.id, cid);
      if (m?.status === 'removed') fail('forbidden');
      let status: 'active' | 'pending';
      if (c.join_policy === 'open') status = 'active';
      else if (c.join_policy === 'domain') {
        const org = s.orgs.find((o) => o.id === c.org_id);
        if (!org || !org.domains.includes(u.email.split('@')[1])) fail('forbidden', 'domain');
        status = 'active';
      } else if (c.join_policy === 'request') status = 'pending';
      else return fail('forbidden', 'invite only');
      const requested_at = status === 'pending' ? now().toISOString() : undefined;
      if (m) Object.assign(m, { status, role: 'member', requested_at });
      else { m = { community_id: cid, user_id: u.id, role: 'member', status, routable: true, requested_at }; s.members.push(m); }
      if (status === 'pending') {
        for (const mod of s.members.filter((x) => x.community_id === cid && x.status === 'active' && (x.role === 'moderator' || x.role === 'owner'))) {
          notify(mod.user_id, 'join_request', { community: cid }, `${u.display_name} asked to join ${c.name}`, 'Approve, or decline quietly. Nobody is told about a decline.');
        }
      }
      return toCommunity(u.id, cid);
    }),

    communityLeave: (cid) => mutate(() => {
      const u = meWithProfile();
      const m = s.members.find((x) => x.community_id === cid && x.user_id === u.id && (x.status === 'active' || x.status === 'pending'));
      if (!m) fail('not_found');
      m!.status = 'left';
    }),

    communitySetRoutable: (cid, routable) => mutate(() => {
      const u = meWithProfile();
      const m = s.members.find((x) => x.community_id === cid && x.user_id === u.id && x.status === 'active');
      if (!m) fail('not_found');
      m!.routable = !!routable;
      s.consentLog!.push({ user_id: u.id, subject: cid, scope: 'community', value: routable ? 'routable' : 'not_routable', at: now().toISOString() });
    }),

    communityMembers: (cid, limit = 50, offset = 0) => wrap(() => {
      const u = meWithProfile();
      if (!activeComms(u.id).has(cid)) fail('forbidden');
      const n = Math.max(1, Math.min(100, limit || 50));
      return s.members.filter((m) => m.community_id === cid && m.status === 'active' && canSee(u.id, m.user_id))
        .map((m) => publicProfile(u.id, m.user_id))
        .sort((a, b) => a.display_name.localeCompare(b.display_name))
        .slice(Math.max(0, offset || 0), Math.max(0, offset || 0) + n);
    }),

    // ---------- relationships: only ever the caller's own edges ----------
    relationshipList: () => wrap(() => {
      const u = meWithProfile();
      return s.edges.filter((e) => e.rater === u.id && s.users[e.ratee]?.has_profile).map((e) => toRelationship(u.id, e))
        .sort((a, b) => a.person.display_name.localeCompare(b.person.display_name));
    }),

    relationshipSet: (person, comfort, closeness, routeConsent = null) => mutate(() => {
      const u = meWithProfile();
      if (person === u.id) fail('invalid_input', 'self');
      if (!s.users[person] || !canSee(u.id, person)) fail('not_found');
      checkComfort(comfort); checkCloseness(closeness);
      let e = edgeOf(u.id, person);
      // v0.3 (P1): null keeps the current consent; a new edge starts private.
      const vis = checkVis(routeConsent ?? e?.route_consent ?? 'private');
      const t = now().toISOString();
      if (!e || e.route_consent !== vis) s.consentLog!.push({ user_id: u.id, subject: person, scope: 'relationship', value: vis, at: t });
      if (e) Object.assign(e, { comfort, closeness, route_consent: vis, updated_at: t });
      else { e = { rater: u.id, ratee: person, comfort, closeness: closeness as Edge['closeness'], route_consent: vis, hidden: false, source: 'manual', updated_at: t }; s.edges.push(e); }
      return toRelationship(u.id, e);
    }),

    relationshipSetConsent: (person, routeConsent) => mutate(() => {
      const u = meWithProfile();
      const e = requireOwnEdge(u.id, person);
      e.route_consent = checkVis(routeConsent);
      e.updated_at = now().toISOString();
      s.consentLog!.push({ user_id: u.id, subject: person, scope: 'relationship', value: e.route_consent, at: e.updated_at });
      // Revocation is immediate: new searches stop using it now, and a not-yet-reached hop closes (contract §7).
      sweepRevoked();
      return toRelationship(u.id, e);
    }),

    relationshipHide: (person, hidden) => mutate(() => {
      const u = meWithProfile();
      const e = requireOwnEdge(u.id, person);
      e.hidden = !!hidden;
      e.updated_at = now().toISOString();
      return toRelationship(u.id, e);
    }),

    relationshipRemove: (person) => mutate(() => {
      const u = meWithProfile();
      const i = s.edges.findIndex((e) => e.rater === u.id && e.ratee === person);
      if (i < 0) fail('not_found');
      s.edges.splice(i, 1);
    }),

    // ---------- routes ----------
    routesFind: (target, overrides, limit = 5) => wrap(() => {
      const u = meWithProfile();
      if (!s.users[target] || !canSee(u.id, target)) fail('not_found');
      if (target === u.id) fail('invalid_input', 'self');
      if (!Number.isInteger(limit) || limit < 1 || limit > 10) fail('invalid_input', 'p_limit');
      const found = findRoutes(routingInput(u.id, target, parseOverrides(u.id, overrides)), R, limit);
      return found.map((r, i) => toRoute(u.id, r, i === 0));
    }),

    // ---------- intros ----------
    introRequest: (target, routeId, message, funding, orgId, idempotencyKey) => mutate(() => {
      const u = meWithProfile();
      const key = idempotencyKey?.trim();
      if (!key || key.length > 200) fail('invalid_input', 'idempotency_key');
      const replay = s.intros.find((i) => i.requester === u.id && i.idempotency_key === key);
      if (replay) return toIntro(replay, u.id);
      if (!s.users[target] || !canSee(u.id, target)) fail('not_found');
      const msg = message.trim();
      if (msg.length < 1 || msg.length > 2000) fail('invalid_input', 'message');
      if (funding !== 'personal' && funding !== 'organization') fail('invalid_input', 'funding');
      if (s.intros.some((i) => i.requester === u.id && i.target === target && isOpen(i.status))) fail('duplicate_request');
      const t0 = now().getTime();
      const cooldownMs = E.retry_cooldown_hours * 3_600_000;
      if (s.intros.some((i) => i.requester === u.id && i.target === target && (i.status === 'declined' || i.status === 'expired') && i.resolved_at && t0 - Date.parse(i.resolved_at) < cooldownMs)) fail('rate_limited', 'retry_cooldown');
      if (s.intros.filter((i) => i.requester === u.id && t0 - Date.parse(i.created_at) < 86_400_000).length >= E.rate_limits.intro_requests_per_day) fail('rate_limited', 'per_day');
      // Re-run the search with SAVED data only (no what-if overrides). A route that exists only under a
      // what-if, or whose consent changed, is refused: the UI saves comfort first and re-fetches (contract §6).
      const route = findCandidates(routingInput(u.id, target, null), R).find((r) => r.id === routeId);
      if (!route) return fail('consent_required', 'route no longer available');
      const price = introPrice(route.intermediaries.length, E);
      let account = userAccountId(u.id);
      let fundingOrg: string | null = null;
      if (funding === 'organization') {
        if (!orgId || !orgsOf(u.id).includes(orgId)) fail('forbidden', 'org');
        const pol = policyOf(orgId!);
        if (!pol.enabled) fail('forbidden', 'policy_disabled');
        if (!eligibleFor(pol, u.id)) fail('forbidden', 'not_eligible');
        if (pol.max_price_per_request !== null && price > pol.max_price_per_request) fail('budget_exceeded', 'max_price');
        if (orgSpendBy(orgId!, u.id) + price > pol.per_member_cap) fail('budget_exceeded');
        account = orgAccountId(orgId!);
        fundingOrg = orgId!;
      }
      const id = nextId('intro');
      const tName = s.users[target].display_name;
      // A direct route is free: the zero hold records nothing in the ledger but keeps refund/settle exactly-once.
      holdForIntro(L, id, account, price, E.version, `Held for an intro request to ${tName}`, now().toISOString()); // throws insufficient_karma / budget_exceeded
      const created = now();
      const i: LocalIntro = {
        id, requester: u.id, target, route: route.intermediaries, current_hop: 0, status: 'pending', message: msg, price,
        funding_account: account, funding_org: fundingOrg, idempotency_key: key, confirm_key: null, economy_version: E.version,
        expires_at: new Date(created.getTime() + E.expiry_hours.per_hop * 3_600_000).toISOString(), created_at: created.toISOString(), resolved_at: null, accepted_at: null,
      };
      s.intros.push(i);
      s.events.push({ intro_id: id, actor: u.id, kind: 'requested', detail: {}, at: i.created_at });
      notifyHolder(i, true);
      return toIntro(i, u.id);
    }),

    introInbox: () => wrap(() => {
      const u = meWithProfile();
      return s.intros
        .filter((i) => (isOpen(i.status) && currentActor(i) === u.id && i.route.includes(u.id))
          || (i.target === u.id && atTarget(i) && i.status !== 'declined' && i.status !== 'cancelled' && i.status !== 'closed'))
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map((i) => toIntro(i, u.id));
    }),

    introSent: () => wrap(() => {
      const u = meWithProfile();
      return s.intros.filter((i) => i.requester === u.id).sort((a, b) => b.created_at.localeCompare(a.created_at)).map((i) => toIntro(i, u.id));
    }),

    introForward: (id, note) => mutate(() => {
      const u = meWithProfile();
      const i = intro(id);
      if (!roleOf(i, u.id)) fail('not_found');
      if (note && note.length > 1000) fail('invalid_input', 'note');
      apply(i, 'forward', u.id, note ? { note } : {});
      return toIntro(i, u.id);
    }),

    introDecline: (id) => mutate(() => {
      const u = meWithProfile();
      const i = intro(id);
      if (!roleOf(i, u.id)) fail('not_found');
      apply(i, 'decline', u.id);
      return toIntro(i, u.id);
    }),

    introAccept: (id) => mutate(() => {
      const u = meWithProfile();
      const i = intro(id);
      if (!roleOf(i, u.id)) fail('not_found');
      apply(i, 'accept', u.id);
      return toIntro(i, u.id);
    }),

    introConfirm: (id, key) => mutate(() => {
      const u = meWithProfile();
      const i = intro(id);
      if (!roleOf(i, u.id)) fail('not_found');
      if (!key?.trim()) fail('invalid_input', 'idempotency_key');
      if (i.status === 'completed' && i.target === u.id) return toIntro(i, u.id); // idempotent: a repeat pays nothing
      apply(i, 'confirm', u.id);
      i.confirm_key = key;
      return toIntro(i, u.id);
    }),

    introCancel: (id) => mutate(() => {
      const u = meWithProfile();
      const i = intro(id);
      if (!roleOf(i, u.id)) fail('not_found');
      apply(i, 'cancel', u.id);
      return toIntro(i, u.id);
    }),

    introDispute: (id, reason) => mutate(() => {
      const u = meWithProfile();
      const i = intro(id);
      if (!roleOf(i, u.id)) fail('not_found');
      const r = reason.trim();
      if (r.length < 1 || r.length > 1000) fail('invalid_input', 'reason');
      if (s.disputes.some((d) => d.intro_id === i.id)) fail('duplicate_request'); // one dispute per intro
      apply(i, 'dispute', u.id, { reason: r });
      const dispute_id = nextId('dispute');
      s.disputes.push({ id: dispute_id, intro_id: i.id, by: u.id, reason: r, at: now().toISOString() });
      return { dispute_id };
    }),

    // ---------- karma ----------
    karmaSummary: () => wrap((): KarmaSummary => {
      const u = meWithProfile();
      const acct = userAccountId(u.id);
      // One row per transaction on the caller's account, newest first, at most 20 (contract §6).
      const sums = new Map<string, number>();
      for (const e of L.entries) if (e.account_id === acct) sums.set(e.txn_id, (sums.get(e.txn_id) ?? 0) + e.amount);
      const recent = L.txns.filter((t) => sums.has(t.id))
        .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
        .slice(0, 20)
        .map((t) => ({ id: t.id, kind: t.kind, amount: sums.get(t.id)!, created_at: t.created_at, label: KARMA_LABEL[t.kind] ?? 'Karma' }));
      return { balance: balance(L, acct), held: heldFrom(L, acct), lifetime_earned: lifetimeEarned(L, acct), debt: Math.max(0, s.debts![u.id] ?? 0), recent };
    }),

    // ---------- v0.3 (contract §7) ----------
    profileCompleteOnboarding: () => mutate(() => {
      const u = meWithProfile();
      if (!s.members.some((m) => m.user_id === u.id && (m.status === 'active' || m.status === 'pending'))) fail('invalid_state', 'no_community');
      u.onboarding_complete = true;
      return myProfile(u);
    }),

    introHistory: (limit = 50, before = null) => wrap(() => {
      const u = meWithProfile();
      const n = Math.max(1, Math.min(100, limit || 50));
      const cut = before ? Date.parse(before) : Infinity;
      if (before && Number.isNaN(cut)) fail('invalid_input', 'p_before');
      return s.intros.filter((i) => roleOf(i, u.id) && reached(i, u.id) && Date.parse(i.created_at) < cut)
        .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, n).map((i) => toIntro(i, u.id));
    }),

    notificationsList: (limit = 50, before = null) => wrap((): Notification[] => {
      const u = meWithProfile();
      const n = Math.max(1, Math.min(100, limit || 50));
      return s.notifications!.filter((x) => x.user_id === u.id && (!before || x.created_at < before))
        .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id)).slice(0, n)
        .map(({ user_id: _owner, ...rest }: LocalNotification) => rest);
    }),

    notificationsUnreadCount: () => wrap(() => {
      const u = meWithProfile();
      return { unread: s.notifications!.filter((x) => x.user_id === u.id && !x.read_at).length };
    }),

    notificationsMarkRead: (ids = null) => mutate(() => {
      const u = meWithProfile();
      const t = now().toISOString();
      const want = ids ? new Set(ids) : null;
      for (const x of s.notifications!) if (x.user_id === u.id && !x.read_at && (!want || want.has(x.id))) x.read_at = t;
      return { unread: s.notifications!.filter((x) => x.user_id === u.id && !x.read_at).length };
    }),

    communityJoinRequests: (cid) => wrap((): JoinRequest[] => {
      const u = meWithProfile();
      requireModerator(u.id, cid);
      return s.members.filter((m) => m.community_id === cid && m.status === 'pending')
        .sort((a, b) => (a.requested_at ?? '').localeCompare(b.requested_at ?? ''))
        // Moderators see who asked, whatever that person's discoverability: they asked to be let in.
        .map((m) => ({ user: publicProfile(u.id, m.user_id), requested_at: m.requested_at ?? now().toISOString() }));
    }),

    communityJoinDecide: (cid, user, approve) => mutate(() => {
      const u = meWithProfile();
      const c = requireModerator(u.id, cid);
      const m = s.members.find((x) => x.community_id === cid && x.user_id === user && x.status === 'pending');
      if (!m) { fail('not_found'); return; }
      if (approve) {
        m.status = 'active';
        notify(user, 'join_approved', { community: cid }, `You’re in ${c.name}`, 'Members here can now find you and route intros through the people you share.');
      } else {
        // Silent: the request simply disappears, and the person is not told (contract §7).
        s.members.splice(s.members.indexOf(m), 1);
      }
      const who = nameOf(user);
      for (const x of s.notifications!) if (x.kind === 'join_request' && x.community_id === cid && !x.read_at && x.title.startsWith(who)) x.read_at = now().toISOString();
    }),

    orgListMine: () => wrap((): OrgSummary[] => {
      const u = meWithProfile();
      return s.orgMembers.filter((m) => m.user_id === u.id).map((m) => toOrg(m.org_id, m.role ?? 'member'));
    }),

    orgAdminOverview: (orgId) => wrap((): OrgAdminOverview => {
      const u = meWithProfile();
      const role = requireOrgAdmin(u.id, orgId);
      const pol = policyOf(orgId);
      const start = periodStart(pol.period);
      const memberIds = new Set(s.orgMembers.filter((m) => m.org_id === orgId).map((m) => m.user_id).filter((id) => !s.users[id]?.deleted));
      const inPeriod = s.intros.filter((i) => memberIds.has(i.requester) && Date.parse(i.created_at) >= start);
      const count = (...st: IntroStatus[]) => inPeriod.filter((i) => st.includes(i.status)).length;
      const spent = s.intros.filter((i) => i.funding_org === orgId && Date.parse(i.created_at) >= start && (isOpen(i.status) || i.status === 'completed' || i.status === 'disputed')).reduce((a, i) => a + i.price, 0);
      return {
        org: toOrg(orgId, role), member_count: memberIds.size,
        communities: s.communities.filter((c) => c.org_id === orgId).map((c) => ({
          id: c.id, name: c.name,
          member_count: s.members.filter((m) => m.community_id === c.id && m.status === 'active').length,
          pending_requests: s.members.filter((m) => m.community_id === c.id && m.status === 'pending').length,
        })),
        budget: { balance: balance(L, orgAccountId(orgId)), spent_this_period: spent, period: pol.period },
        policy: { ...pol, eligible_community_ids: [...pol.eligible_community_ids] },
        intros_this_period: { requested: inPeriod.length, completed: count('completed'), closed: count('declined', 'closed'), expired: count('expired') },
      };
    }),

    orgMembers: (orgId, limit = 50, offset = 0) => wrap((): OrgMember[] => {
      const u = meWithProfile();
      requireOrgAdmin(u.id, orgId);
      const n = Math.max(1, Math.min(100, limit || 50));
      const o = Math.max(0, offset || 0);
      return s.orgMembers.filter((m) => m.org_id === orgId && !s.users[m.user_id]?.deleted && s.users[m.user_id]?.has_profile)
        .map((m) => ({ ...publicProfile(u.id, m.user_id), role: m.role ?? 'member' }))
        .sort((a, b) => a.display_name.localeCompare(b.display_name)).slice(o, o + n);
    }),

    orgPolicySet: (orgId, policy) => mutate((): OrgPolicy => {
      const u = meWithProfile();
      requireOrgAdmin(u.id, orgId);
      const p = policy as Partial<OrgPolicy> | null;
      if (!p || typeof p !== 'object') return fail('invalid_input', 'policy');
      const int = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
      if (typeof p.enabled !== 'boolean') fail('invalid_input', 'enabled');
      if (!int(p.per_member_cap, 0, 100_000)) fail('invalid_input', 'per_member_cap');
      if (!['month', 'quarter', 'year'].includes(p.period as string)) fail('invalid_input', 'period');
      if (p.max_price_per_request !== null && !int(p.max_price_per_request, 1, 100_000)) fail('invalid_input', 'max_price_per_request');
      const ids = p.eligible_community_ids;
      if (!Array.isArray(ids) || ids.some((c) => community(c)?.org_id !== orgId)) fail('invalid_input', 'eligible_community_ids');
      const next: OrgPolicy = { enabled: p.enabled!, per_member_cap: p.per_member_cap!, period: p.period!, max_price_per_request: p.max_price_per_request ?? null, eligible_community_ids: [...new Set(ids!)] };
      s.orgPolicies![orgId] = next;
      s.events.push({ intro_id: '', actor: u.id, kind: 'org_policy_set', detail: { org: orgId }, at: now().toISOString() }); // audit
      return next;
    }),

    accountExport: () => mutate((): Record<string, unknown> => {
      const u = meWithProfile();
      const last = s.exports![u.id];
      if (last && now().getTime() - Date.parse(last) < 60_000) fail('rate_limited', 'export');
      s.exports![u.id] = now().toISOString();
      const acct = userAccountId(u.id);
      const mineTxns = new Set(L.entries.filter((e) => e.account_id === acct).map((e) => e.txn_id));
      return {
        exported_at: now().toISOString(),
        note: 'Everything Pipeline holds about you. Only your own ratings are included; nobody else’s ever are.',
        profile: { ...myProfile(u), email: u.email, created_at: u.created_at },
        memberships: s.members.filter((m) => m.user_id === u.id).map((m) => ({ community: community(m.community_id)?.name, role: m.role, status: m.status, routable: m.routable })),
        organizations: s.orgMembers.filter((m) => m.user_id === u.id).map((m) => ({ org: s.orgs.find((o) => o.id === m.org_id)?.name, role: m.role ?? 'member' })),
        relationships: s.edges.filter((e) => e.rater === u.id).map((e) => ({ person: s.users[e.ratee]?.display_name, comfort: e.comfort, closeness: e.closeness, route_consent: e.route_consent, hidden: e.hidden, updated_at: e.updated_at })),
        intros: s.intros.filter((i) => roleOf(i, u.id) && reached(i, u.id)).map((i) => toIntro(i, u.id)),
        karma: {
          summary: { balance: balance(L, acct), held: heldFrom(L, acct), lifetime_earned: lifetimeEarned(L, acct), debt: s.debts![u.id] ?? 0 },
          transactions: L.txns.filter((t) => mineTxns.has(t.id)).map((t) => ({
            id: t.id, kind: t.kind, label: t.label, created_at: t.created_at,
            entries: L.entries.filter((e) => e.txn_id === t.id && e.account_id === acct).map((e) => ({ amount: e.amount, counts_as_earned: e.counts_as_earned })),
          })),
        },
        notifications: s.notifications!.filter((x) => x.user_id === u.id).map(({ user_id: _owner, ...rest }) => rest),
        consent_history: s.consentLog!.filter((c) => c.user_id === u.id).map((c) => ({
          scope: c.scope, value: c.value, at: c.at, subject: c.scope === 'relationship' ? s.users[c.subject]?.display_name : community(c.subject)?.name,
        })),
      };
    }),

    accountDelete: (confirmHandle) => mutate((): { deleted: true } => {
      const u = meWithProfile();
      if ((confirmHandle ?? '').trim().toLowerCase() !== u.handle) fail('invalid_input', 'confirm_handle');
      const t = now().toISOString();
      // 1. Close every open intro the caller is part of, with refunds.
      for (const i of s.intros) {
        if (!isOpen(i.status) || !roleOf(i, u.id)) continue;
        refundIntro(L, i.id, E.version, refundLabel, t);
        const status: IntroStatus = i.requester === u.id ? 'cancelled' : 'closed';
        Object.assign(i, { status, resolved_at: t });
        s.events.push({ intro_id: i.id, actor: null, kind: 'closed_account_deleted', detail: {}, at: t });
        if (i.requester !== u.id) notify(i.requester, 'intro_closed', { intro: i.id }, i.target === u.id ? 'An intro request couldn’t go ahead' : `Your request to ${nameOf(i.target)} couldn’t go ahead`, `${refundLine(i)} Nobody is told why, and that’s okay.`);
      }
      // 2. Edges from and to the caller, memberships, notifications, org roles, consent history.
      s.edges = s.edges.filter((e) => e.rater !== u.id && e.ratee !== u.id);
      s.members = s.members.filter((m) => m.user_id !== u.id);
      s.orgMembers = s.orgMembers.filter((m) => m.user_id !== u.id);
      s.notifications = s.notifications!.filter((x) => x.user_id !== u.id);
      s.consentLog = s.consentLog!.filter((c) => c.user_id !== u.id);
      // 3. Forfeit the balance to the system account (audited), then tombstone the profile.
      const acct = userAccountId(u.id);
      const left = balance(L, acct);
      if (left > 0) postTxn(L, { kind: 'adjustment', idempotency_key: `delete:${u.id}`, economy_version: E.version, label: 'Account deleted', now: t, entries: [{ account_id: acct, amount: -left }, { account_id: SYSTEM, amount: left }] });
      Object.assign(u, { email: `deleted:${u.id}`, handle: null, display_name: '', headline: null, discoverable: 'private', has_profile: false, deleted: true });
      s.events.push({ intro_id: '', actor: null, kind: 'account_deleted', detail: {}, at: t }); // audit row with no personal data
      return { deleted: true };
    }),
  };

  function requireModerator(userId: string, cid: string) {
    const c = community(cid);
    if (!c) return fail('not_found');
    const m = s.members.find((x) => x.community_id === cid && x.user_id === userId && x.status === 'active');
    if (!(m && (m.role === 'moderator' || m.role === 'owner')) && !isOrgAdmin(userId, c.org_id)) fail('forbidden');
    return c;
  }
  function requireOrgAdmin(userId: string, orgId: string): OrgRole {
    if (!s.orgs.some((o) => o.id === orgId)) fail('not_found');
    const role = orgRole(userId, orgId);
    if (role !== 'admin' && role !== 'owner') fail('forbidden');
    return role!;
  }
  function toOrg(orgId: string, role: OrgRole): OrgSummary {
    const o = s.orgs.find((x) => x.id === orgId)!;
    return { id: o.id, name: o.name, slug: o.slug, kind: o.kind, my_role: role };
  }
  return api;
}

/** Same labels as api.karma_summary, so both backends read alike. */
const KARMA_LABEL: Record<string, string> = {
  grant: 'Welcome karma', hold: 'Held for an intro request', refund: 'Returned: intro not completed',
  settle: 'Thanks for making an introduction', bonus: 'Community bonus', adjustment: 'Adjustment after review',
};

/** Results are copies: callers can never mutate backend state through a returned object. */
function structuredCloneSafe<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}
