import type { RoutingConfig } from './config';
import { helpfulnessFeature, strengthFeature, trustFeature, type EligibleEdge, type NodeFacts, type RoutingInput } from './routing';

/**
 * Builds a `RoutingInput` from a plain snapshot of the routing tables, applying the SQL's D4/D5 rules
 * (`app.can_see_profile`, `app.edge_consented`, the position-≥2 visibility rule of `app.routes_find_core`)
 * and the SQL's feature formulas (`app.hop_z`). Pure: no I/O.
 *
 * This is the reference the parity tests check against the SQL. A backend that keeps its own state
 * (the in-memory local API) should build its routing input with this function so both agree.
 */

export type Visibility = 'private' | 'community' | 'network';

export interface GraphSnapshot {
  profiles: { id: string; discoverable: Visibility }[];
  memberships: { community_id: string; user_id: string; status: 'pending' | 'active' | 'left' | 'removed'; routable: boolean }[];
  orgMembers: { org_id: string; user_id: string }[];
  edges: { rater: string; ratee: string; comfort: number | null; closeness: number | null; route_consent: Visibility; hidden: boolean }[];
  /** Completed intros per unordered pair (app.pair_history). */
  pairCompleted?: { a: string; b: string; completed: number }[];
  /** app.intermediary_stats. */
  intermediaryStats?: { user_id: string; asked: number; completed: number }[];
  /** Lifetime karma earned per user. */
  lifetime?: Record<string, number>;
}

export interface GraphIndex {
  canSee(viewer: string, subject: string): boolean;
  sharesActiveCommunity(a: string, b: string): boolean;
  edgeConsented(requester: string, rater: string, consent: Visibility): boolean;
  sharedCommunityCount(a: string, b: string): number;
  sharedOrg(a: string, b: string): boolean;
}

export function indexGraph(g: GraphSnapshot): GraphIndex {
  const disc = new Map(g.profiles.map((p) => [p.id, p.discoverable]));
  const active = new Map<string, Set<string>>();
  const routableIn = new Map<string, Set<string>>();
  for (const m of g.memberships) {
    if (m.status !== 'active') continue;
    (active.get(m.user_id) ?? active.set(m.user_id, new Set()).get(m.user_id)!).add(m.community_id);
    if (m.routable) (routableIn.get(m.user_id) ?? routableIn.set(m.user_id, new Set()).get(m.user_id)!).add(m.community_id);
  }
  const orgs = new Map<string, Set<string>>();
  for (const m of g.orgMembers) (orgs.get(m.user_id) ?? orgs.set(m.user_id, new Set()).get(m.user_id)!).add(m.org_id);
  const count = (a: Set<string> | undefined, b: Set<string> | undefined) => {
    if (!a || !b) return 0;
    let n = 0;
    for (const x of a) if (b.has(x)) n++;
    return n;
  };
  const sharedCommunityCount = (a: string, b: string) => count(active.get(a), active.get(b));
  const sharesActiveCommunity = (a: string, b: string) => sharedCommunityCount(a, b) > 0;
  return {
    sharesActiveCommunity,
    sharedCommunityCount,
    sharedOrg: (a, b) => count(orgs.get(a), orgs.get(b)) > 0,
    canSee: (viewer, subject) => {
      if (viewer === subject) return true;
      const d = disc.get(subject);
      return d === 'network' || (d === 'community' && sharesActiveCommunity(viewer, subject));
    },
    edgeConsented: (requester, rater, consent) =>
      consent === 'network' || (consent === 'community' && count(routableIn.get(rater), active.get(requester)) > 0),
  };
}

export function routingInputFromSnapshot(
  g: GraphSnapshot, requester: string, target: string, overrides: Record<string, number> | null, cfg: RoutingConfig, idx = indexGraph(g),
): RoutingInput {
  const reverse = new Set(g.edges.filter((e) => !e.hidden).map((e) => `${e.rater}>${e.ratee}`));
  const pair = new Map((g.pairCompleted ?? []).map((p) => [p.a < p.b ? `${p.a}|${p.b}` : `${p.b}|${p.a}`, p.completed]));
  const stats = new Map((g.intermediaryStats ?? []).map((s) => [s.user_id, s]));
  const edges: EligibleEdge[] = [];
  const nodes: Record<string, NodeFacts> = {};
  for (const e of g.edges) {
    if (e.rater !== requester) {
      // D4: the rater consented for this requester, and an intermediary at position ≥ 2 is visible to them.
      if (!idx.edgeConsented(requester, e.rater, e.route_consent)) continue;
      if (e.ratee !== target && !idx.canSee(requester, e.ratee)) continue;
    }
    const key = e.rater < e.ratee ? `${e.rater}|${e.ratee}` : `${e.ratee}|${e.rater}`;
    edges.push({
      from: e.rater, to: e.ratee, comfort: e.comfort, closeness: e.closeness, hidden: e.hidden,
      strength: strengthFeature({ closeness: e.closeness, reverse: reverse.has(`${e.ratee}>${e.rater}`), sharedCommunities: idx.sharedCommunityCount(e.rater, e.ratee) }),
      trust: trustFeature({ sharedOrg: idx.sharedOrg(e.rater, e.ratee), pairCompleted: pair.get(key) ?? 0 }),
    });
    if (!nodes[e.ratee]) {
      const s = stats.get(e.ratee);
      nodes[e.ratee] = { helpfulness: helpfulnessFeature({ asked: s?.asked ?? 0, completed: s?.completed ?? 0 }, cfg), lifetime_karma: g.lifetime?.[e.ratee] ?? 0 };
    }
  }
  return { source: requester, target, edges, nodes, comfortOverrides: overrides };
}
