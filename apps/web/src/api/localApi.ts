import type { PipelineApi } from './PipelineApi';
import {
  ApiError, type Community, type FundingOption, type IntroRequest, type KarmaSummary, type MyProfile, type PublicProfile,
  type Relationship, type Route, type RouteHop, type UUID, type Visibility,
} from './types';
import { DEFAULT_ECONOMY, DEFAULT_ROUTING, introPrice, splitReward, type EconomyConfig, type RoutingConfig } from '../core/config';
import { bandOf } from '../core/comfort';
import { IntroError, atTarget, currentActor, isOpen, transition, type IntroAction } from '../core/intro';
import {
  LedgerError, balance, ensureAccount, heldFrom, holdForIntro, lifetimeEarned, orgAccountId, postTxn, refundIntro, settleIntro, SYSTEM, userAccountId,
} from '../core/ledger';
import { findCandidates, findRoutes, likelihoodBand, type EligibleEdge, type NodeFacts, type RoutingInput, type ScoredRoute } from '../core/routing';
import { seedState, type Edge, type LocalIntro, type LocalState, type LocalUser } from './local/state';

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

  const changed = () => opts.onChange?.(s);
  const nextId = (prefix: string) => `${prefix}-${(++s.seq).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const fail = (code: ConstructorParameters<typeof ApiError>[0], detail?: string): never => { throw new ApiError(code, detail); };

  // ---------- identity and visibility ----------
  const me = (): LocalUser => {
    const id = opts.currentUser();
    if (!id || !s.users[id]) return fail('not_authenticated');
    return s.users[id];
  };
  const meWithProfile = (): LocalUser => {
    const u = me();
    if (!u.has_profile) fail('not_found', 'profile');
    return u;
  };
  const activeComms = (userId: string) => new Set(s.members.filter((m) => m.user_id === userId && m.status === 'active').map((m) => m.community_id));
  const sharedComms = (a: string, b: string) => { const A = activeComms(a); return [...activeComms(b)].filter((c) => A.has(c)); };
  const orgsOf = (userId: string) => s.orgMembers.filter((m) => m.user_id === userId).map((m) => m.org_id);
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
    // There is no explicit "finish onboarding" RPC in contract v0.1: a profile plus at least one community counts.
    onboarding_complete: u.has_profile && s.members.some((m) => m.user_id === u.id && (m.status === 'active' || m.status === 'pending')),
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

  /** Reasons cite only non-private facts the requester may know: communities they can see, and past completed intros. */
  const reasonsFor = (viewer: string, a: string, b: string): string[] => {
    const out = sharedComms(a, b).filter((c) => canSeeCommunity(viewer, c) && (community(c)!.visibility === 'public' || activeComms(viewer).has(c)))
      .slice(0, 2).map((c) => (a === viewer ? `You’re both in ${community(c)!.name}` : `Both in ${community(c)!.name}`));
    if (completedBetween(a, b) > 0) out.push('Made an introduction together before');
    return out.length ? out : ['Connected on Pipeline'];
  };

  const fundingOptions = (u: string, price: number): FundingOption[] => {
    const out: FundingOption[] = [{ account: 'personal', label: 'Your karma', covers: Math.min(price, Math.max(0, balance(L, userAccountId(u)))) }];
    for (const orgId of orgsOf(u)) {
      const org = s.orgs.find((o) => o.id === orgId)!;
      const room = Math.min(balance(L, orgAccountId(orgId)), org.per_member_cap - orgSpendBy(orgId, u));
      if (room > 0) out.push({ account: 'organization', org_id: orgId, label: `Covered by ${org.name}`, covers: Math.min(price, room) });
    }
    return out;
  };
  /** Org karma committed by one member (open holds plus settled): the policy cap applies to this. */
  const orgSpendBy = (orgId: string, u: string) => s.intros
    .filter((i) => i.requester === u && i.funding_org === orgId && (isOpen(i.status) || i.status === 'completed' || i.status === 'disputed'))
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
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100) fail('invalid_input', 'override');
      if (edgeOf(viewer, k)) out[k] = v; // only the caller's own outgoing edges; anything else is ignored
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
      const prev = i.route[i.route.length - 1] ?? i.requester;
      reasons = reasonsFor(viewer, prev, viewer);
    } else {
      const nodes = [i.requester, ...i.route, i.target];
      reasons = [...new Set(nodes.slice(1).flatMap((v, k) => reasonsFor(viewer, nodes[k], v)))];
    }
    return {
      id: i.id, status: i.status, role, requester: publicProfile(viewer, i.requester), target: publicProfile(viewer, i.target),
      next_person: next, position, message: i.message, reasons, price: i.price, expires_at: i.expires_at, created_at: i.created_at, resolved_at: i.resolved_at,
    };
  };

  const expireDue = (): number => {
    let n = 0;
    const t = now();
    for (const i of s.intros) {
      if (!isOpen(i.status) || t.getTime() < Date.parse(i.expires_at)) continue;
      apply(i, 'expire', 'system');
      n++;
    }
    if (n) changed();
    return n;
  };

  const settleLabel = 'Earned: helped an introduction';
  const refundLabel = 'Refund: introduction not completed';
  const apply = (i: LocalIntro, action: IntroAction, actor: string, detail: Record<string, string> = {}) => {
    let res;
    try {
      res = transition(i, action, actor, now(), E.dispute_window_days);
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
    Object.assign(i, { status: res.next.status, current_hop: res.next.current_hop, resolved_at: res.next.resolved_at });
    s.events.push({ intro_id: i.id, actor: actor === 'system' ? null : actor, kind: action, detail, at: now().toISOString() });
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
      s.users[id] = { id, email: e, handle: null, display_name: '', headline: null, discoverable: 'community', has_profile: false, created_at: now().toISOString() };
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
      if (Object.values(s.users).some((x) => x.id !== u.id && x.handle === h)) fail('invalid_input', 'handle_taken');
      const first = !u.has_profile;
      Object.assign(u, { handle: h, display_name: name, headline: head, discoverable: vis, has_profile: true });
      const acct = ensureAccount(L, 'user', u.id);
      if (first) {
        postTxn(L, { kind: 'grant', idempotency_key: `signup:${u.id}`, economy_version: E.version, label: 'Welcome to Pipeline', now: now().toISOString(),
          entries: [{ account_id: SYSTEM, amount: -E.signup_grant }, { account_id: acct, amount: E.signup_grant }] });
      }
      return myProfile(u);
    }),

    profileMe: () => wrap(() => myProfile(meWithProfile())),

    profileGet: (handle) => wrap(() => {
      const u = meWithProfile();
      const subject = Object.values(s.users).find((x) => x.has_profile && x.handle === handle.trim().toLowerCase());
      if (!subject || !canSee(u.id, subject.id)) fail('not_found');
      return publicProfile(u.id, subject!.id);
    }),

    peopleSearch: (query, limit = 20) => wrap(() => {
      const u = meWithProfile();
      const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
      if (!terms.length) return [];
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
      const u = me();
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
      if (m) Object.assign(m, { status, role: 'member' });
      else { m = { community_id: cid, user_id: u.id, role: 'member', status, routable: true }; s.members.push(m); }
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
    }),

    communityMembers: (cid, limit, offset) => wrap(() => {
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

    relationshipSet: (person, comfort, closeness, routeConsent = 'private') => mutate(() => {
      const u = meWithProfile();
      if (person === u.id) fail('invalid_input', 'self');
      if (!s.users[person] || !canSee(u.id, person)) fail('not_found');
      checkComfort(comfort); checkCloseness(closeness);
      const vis = checkVis(routeConsent);
      let e = edgeOf(u.id, person);
      const t = now().toISOString();
      if (e) Object.assign(e, { comfort, closeness, route_consent: vis, updated_at: t });
      else { e = { rater: u.id, ratee: person, comfort, closeness: closeness as Edge['closeness'], route_consent: vis, hidden: false, source: 'manual', updated_at: t }; s.edges.push(e); }
      return toRelationship(u.id, e);
    }),

    relationshipSetConsent: (person, routeConsent) => mutate(() => {
      const u = meWithProfile();
      const e = requireOwnEdge(u.id, person);
      e.route_consent = checkVis(routeConsent);
      e.updated_at = now().toISOString();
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
      // Re-validate the route server-side: it must still be an eligible candidate right now.
      const route = findCandidates(routingInput(u.id, target, null), R).find((r) => r.id === routeId);
      if (!route) return fail('consent_required', 'route no longer available');
      const price = introPrice(route.intermediaries.length, E);
      let account = userAccountId(u.id);
      let fundingOrg: string | null = null;
      if (funding === 'organization') {
        if (!orgId || !orgsOf(u.id).includes(orgId)) fail('forbidden', 'org');
        const org = s.orgs.find((o) => o.id === orgId)!;
        if (orgSpendBy(orgId!, u.id) + price > org.per_member_cap) fail('budget_exceeded');
        account = orgAccountId(orgId!);
        fundingOrg = orgId!;
      }
      const id = nextId('intro');
      const tName = s.users[target].display_name;
      holdForIntro(L, id, account, price, E.version, `Held: introduction to ${tName}`, now().toISOString()); // throws insufficient_karma / budget_exceeded
      const created = now();
      const i: LocalIntro = {
        id, requester: u.id, target, route: route.intermediaries, current_hop: 0, status: 'pending', message: msg, price,
        funding_account: account, funding_org: fundingOrg, idempotency_key: key, confirm_key: null, economy_version: E.version,
        expires_at: new Date(created.getTime() + E.intro_expiry_days * 86_400_000).toISOString(), created_at: created.toISOString(), resolved_at: null,
      };
      s.intros.push(i);
      s.events.push({ intro_id: id, actor: u.id, kind: 'requested', detail: {}, at: i.created_at });
      return toIntro(i, u.id);
    }),

    introInbox: () => wrap(() => {
      const u = meWithProfile();
      return s.intros
        .filter((i) => (isOpen(i.status) && currentActor(i) === u.id && i.route.includes(u.id))
          || (i.target === u.id && atTarget(i) && i.status !== 'declined' && i.status !== 'cancelled'))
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
      if (i.status === 'completed' && i.confirm_key === key && i.target === u.id) return toIntro(i, u.id);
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
      apply(i, 'dispute', u.id, { reason: r });
      const dispute_id = nextId('dispute');
      s.disputes.push({ id: dispute_id, intro_id: i.id, by: u.id, reason: r, at: now().toISOString() });
      return { dispute_id };
    }),

    // ---------- karma ----------
    karmaSummary: () => wrap((): KarmaSummary => {
      const u = meWithProfile();
      const acct = userAccountId(u.id);
      const mine = L.entries.filter((e) => e.account_id === acct);
      const recent = mine.slice(-12).reverse().map((e) => {
        const t = L.txns.find((x) => x.id === e.txn_id)!;
        return { id: String(e.id), kind: t.kind, amount: e.amount, created_at: t.created_at, label: t.label };
      });
      return { balance: balance(L, acct), held: heldFrom(L, acct), lifetime_earned: lifetimeEarned(L, acct), recent };
    }),
  };
  return api;
}

/** Results are copies: callers can never mutate backend state through a returned object. */
function structuredCloneSafe<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}
