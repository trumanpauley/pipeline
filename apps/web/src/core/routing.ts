import type { RoutingConfig } from './config';
import { sha256Hex } from './sha256';

/**
 * Route scoring and search: a faithful TypeScript port of `app.hop_z` and `app.routes_find_core`
 * (apps/web/supabase/migrations/20261207000005_routing.sql). **The SQL is the source of truth**; the
 * parity tests in src/api/pglite/parity.test.ts run both on the same graphs and compare route node
 * sequences, order, bands and prices. Change both together.
 *
 *   hop_z   = w_c·comfort + w_s·strength + w_t·trust + w_h·helpfulness + w_k·min(cap, ln(1+lifetime)) + b
 *   hop_p   = σ(hop_z)
 *   route_p = Π hop_p · (1 − hop_penalty)^(k−1)        (computed as exp(Σ −ln(1+e^−z)), as the SQL does)
 *
 * The karma term only applies to intermediaries, and `routingConfigValid` (= `app.routing_weights_valid`)
 * requires w_karma·karma_cap ≤ 0.2, which bounds its influence on hop_p to ±0.05 (σ' ≤ 0.25).
 *
 * The caller (the server) decides which edges are *eligible* under consent and visibility (D4) and passes
 * only those, plus all of the requester's own edges. This module applies the scoring exclusions (hidden
 * edges, comfort below the floor, the requester or target as an intermediary, revisits), the bounded
 * meet-in-the-middle search with its degree caps, and the diversity rule. Raw scores stay server-side.
 */

/** A directed edge u→v: u would be asking (or forwarding to) v. */
export interface EligibleEdge {
  from: string;
  to: string;
  /** u's private comfort asking v, 0–100. Null = unknown: `unknown_comfort` is used instead. */
  comfort: number | null;
  /** 1–5 or null. Only used to order edges for the degree cap (as the SQL does). */
  closeness?: number | null;
  /** 0–1, see `strengthFeature`. */
  strength: number;
  /** 0–1, see `trustFeature`. */
  trust: number;
  hidden?: boolean;
}

/** Non-private facts about a person who could act as an intermediary. */
export interface NodeFacts {
  /** 0–1, see `helpfulnessFeature`. */
  helpfulness: number;
  lifetime_karma: number;
}

export interface RoutingInput {
  source: string;
  target: string;
  edges: EligibleEdge[];
  nodes: Record<string, NodeFacts | undefined>;
  /** What-if comfort for the source's own outgoing edges only. Other keys are ignored. */
  comfortOverrides?: Record<string, number> | null;
}

export interface ScoredRoute {
  id: string;
  /** Full node list: source, intermediaries…, target. */
  nodes: string[];
  intermediaries: string[];
  hopP: number[];
  score: number;
}

// ---------------------------------------------------------------------------
// Features (mirrors the sub-expressions of app.hop_z)
// ---------------------------------------------------------------------------

/** 0.5·closeness + 0.25·(reverse edge exists, not hidden) + 0.25·min(1, shared active communities / 2). Null closeness counts as 0.25. */
export function strengthFeature(f: { closeness: number | null; reverse: boolean; sharedCommunities: number }): number {
  return 0.5 * (f.closeness === null ? 0.25 : (f.closeness - 1) / 4) + 0.25 * (f.reverse ? 1 : 0) + 0.25 * Math.min(1, f.sharedCommunities / 2);
}

/** 0.5·(share an org) + 0.5·min(1, completed intros between the pair / 2). */
export function trustFeature(f: { sharedOrg: boolean; pairCompleted: number }): number {
  return 0.5 * (f.sharedOrg ? 1 : 0) + 0.5 * Math.min(1, f.pairCompleted / 2);
}

/** Bayesian-smoothed completion rate: (completed + a) / (asked + a + b), from `app.intermediary_stats`. */
export function helpfulnessFeature(f: { asked: number; completed: number }, cfg: RoutingConfig): number {
  return (f.completed + cfg.helpfulness_prior_a) / (f.asked + cfg.helpfulness_prior_a + cfg.helpfulness_prior_b);
}

const NEUTRAL_KARMA = 0;

/**
 * The hop logit, in the same term order as app.hop_z. For the final hop to the target (`v` = null) the
 * helpfulness term uses the prior mean and there is no karma term, so a target's karma never changes
 * which route is recommended.
 */
export function hopZ(edge: Pick<EligibleEdge, 'comfort' | 'strength' | 'trust'>, v: NodeFacts | null, cfg: RoutingConfig): number {
  const comfort = edge.comfort === null ? cfg.unknown_comfort : edge.comfort / 100;
  const help = v === null
    ? cfg.helpfulness_prior_a / (cfg.helpfulness_prior_a + cfg.helpfulness_prior_b)
    : v.helpfulness;
  const karma = v === null ? 0.0 : cfg.w_karma * Math.min(cfg.karma_cap, Math.log(1 + Math.max(NEUTRAL_KARMA, v.lifetime_karma)));
  return cfg.w_comfort * comfort + cfg.w_strength * edge.strength + cfg.w_trust * edge.trust + cfg.w_helpfulness * help + karma + cfg.bias;
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/** Probability that hop u→v goes ahead. `v` = null for the hop that ends at the target. */
export function hopProbability(edge: Pick<EligibleEdge, 'comfort' | 'strength' | 'trust'>, v: NodeFacts | null, cfg: RoutingConfig): number {
  return sigmoid(hopZ(edge, v, cfg));
}

/** route_p from hop logits, computed exactly as the SQL does: exp(Σ −ln(1 + e^−z)) · (1 − pen)^max(k−1, 0). */
export function routeProbabilityFromZ(zs: number[], cfg: RoutingConfig): number {
  let s = 0;
  for (const z of zs) s += -Math.log(1 + Math.exp(-z));
  return Math.exp(s) * Math.pow(1 - cfg.hop_penalty, Math.max(zs.length - 2, 0));
}

/** route_p from hop probabilities (Π hop_p · (1 − hop_penalty)^(k−1)). */
export function routeProbability(hopP: number[], cfg: RoutingConfig): number {
  const k = hopP.length - 1; // intermediaries
  return hopP.reduce((a, b) => a * b, 1) * Math.pow(1 - cfg.hop_penalty, Math.max(0, k - 1));
}

export function likelihoodBand(p: number, cfg: RoutingConfig): 'high' | 'medium' | 'low' {
  return p >= cfg.band_high ? 'high' : p >= cfg.band_medium ? 'medium' : 'low';
}

/** Stable route id (contract §6): the first 32 hex characters of sha256 of the comma-joined node list. */
export function routeId(nodes: string[]): string {
  return sha256Hex(nodes.join(',')).slice(0, 32);
}

// ---------------------------------------------------------------------------
// Search (mirrors app.routes_find_core)
// ---------------------------------------------------------------------------

const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** `order by comfort desc nulls last, closeness desc nulls last, <key> asc` (the SQL's degree-cap proxy). */
const descNullsLast = (a: number | null | undefined, b: number | null | undefined) => {
  const x = a ?? null, y = b ?? null;
  if (x === y) return 0;
  if (x === null) return 1;
  if (y === null) return -1;
  return y - x;
};
const byProxy = (key: (e: EligibleEdge) => string) => (a: EligibleEdge, b: EligibleEdge) =>
  descNullsLast(a.comfort, b.comfort) || descNullsLast(a.closeness, b.closeness) || cmpStr(key(a), key(b));

interface Cand { cn: string[]; zs: number[] }

/**
 * Every candidate route with 0..max_intermediaries intermediaries, best first (route_p desc, then fewer
 * intermediaries, then route id). Structure as in the SQL: F1 = own edges, B1 = eligible edges into T,
 * F2 = F1 + one hop, B2 = eligible edges into B1 restricted to F2's frontier; each expansion is
 * degree-capped by (comfort, closeness) before scoring. A direct route (0) is free (v0.2).
 */
export function findCandidates(input: RoutingInput, cfg: RoutingConfig): ScoredRoute[] {
  const S = input.source, T = input.target;
  if (!S || !T || S === T) return [];
  const floor = cfg.comfort_floor, cap = cfg.degree_cap, maxk = cfg.max_intermediaries;
  const passes = (c: number | null) => c === null || c >= floor;
  const overrides = input.comfortOverrides ?? {};
  const facts = (u: string): NodeFacts => input.nodes[u] ?? { helpfulness: helpfulnessFeature({ asked: 0, completed: 0 }, cfg), lifetime_karma: 0 };
  const z = (e: EligibleEdge, toTarget: boolean) => hopZ(e, toTarget ? null : facts(e.to), cfg);

  // own: the requester's edges, what-if applied, then the floor.
  const own: EligibleEdge[] = [];
  // Others' (pre-filtered as eligible) edges, indexed both ways. The requester's own edges never appear
  // past the first hop; edges into the requester or out of the target are never usable.
  const out = new Map<string, EligibleEdge[]>();
  const into = new Map<string, EligibleEdge[]>();
  for (const raw of input.edges) {
    if (raw.from === raw.to || raw.hidden) continue;
    if (raw.from === S) {
      let e = raw;
      if (Object.prototype.hasOwnProperty.call(overrides, raw.to)) {
        const v = overrides[raw.to];
        if (typeof v === 'number' && Number.isFinite(v)) e = { ...raw, comfort: Math.round(v) };
      }
      if (passes(e.comfort)) own.push(e);
      continue;
    }
    if (!passes(raw.comfort) || raw.to === S || raw.from === T) continue;
    (out.get(raw.from) ?? out.set(raw.from, []).get(raw.from)!).push(raw);
    (into.get(raw.to) ?? into.set(raw.to, []).get(raw.to)!).push(raw);
  }

  const cands: Cand[] = [];
  const direct = own.find((e) => e.to === T);
  if (direct) cands.push({ cn: [], zs: [z(direct, true)] });

  if (maxk >= 1) {
    const f1 = own.filter((e) => e.to !== T).sort(byProxy((e) => e.to)).slice(0, cap)
      .map((e) => ({ m1: e.to, z1: z(e, false) }));
    const b1 = (into.get(T) ?? []).slice().sort(byProxy((e) => e.from)).slice(0, cap)
      .map((e) => ({ ml: e.from, zl: z(e, true) }));
    const b1By = new Map(b1.map((b) => [b.ml, b]));
    for (const f of f1) { const b = b1By.get(f.m1); if (b) cands.push({ cn: [f.m1], zs: [f.z1, b.zl] }); }

    if (maxk >= 2) {
      const f2: { m1: string; z1: number; m2: string; z2: number }[] = [];
      for (const f of f1) {
        const next = (out.get(f.m1) ?? []).filter((e) => e.to !== T).sort(byProxy((e) => e.to)).slice(0, cap);
        for (const e of next) f2.push({ m1: f.m1, z1: f.z1, m2: e.to, z2: z(e, false) });
      }
      for (const f of f2) { const b = b1By.get(f.m2); if (b) cands.push({ cn: [f.m1, f.m2], zs: [f.z1, f.z2, b.zl] }); }

      if (maxk >= 3) {
        const frontier = new Set(f2.map((f) => f.m2));
        const b2 = new Map<string, { m3: string; zl: number; z3: number }[]>(); // keyed by m2
        for (const b of b1) {
          const prev = (into.get(b.ml) ?? []).filter((e) => e.from !== T && frontier.has(e.from))
            .sort(byProxy((e) => e.from)).slice(0, cap);
          for (const e of prev) (b2.get(e.from) ?? b2.set(e.from, []).get(e.from)!).push({ m3: b.ml, zl: b.zl, z3: z(e, false) });
        }
        for (const f of f2) {
          for (const b of b2.get(f.m2) ?? []) {
            if (b.m3 === f.m1) continue;
            cands.push({ cn: [f.m1, f.m2, b.m3], zs: [f.z1, f.z2, b.z3, b.zl] });
          }
        }
      }
    }
  }

  return cands.map((c) => {
    const nodes = [S, ...c.cn, T];
    return { id: routeId(nodes), nodes, intermediaries: c.cn, hopP: c.zs.map(sigmoid), score: routeProbabilityFromZ(c.zs, cfg) };
  }).sort(compareRoutes).slice(0, 5000);
}

export function compareRoutes(a: ScoredRoute, b: ScoredRoute): number {
  return b.score - a.score || a.intermediaries.length - b.intermediaries.length || cmpStr(a.id, b.id);
}

/** Share of intermediaries two routes have in common, relative to the longer route. */
export function sharedShare(a: ScoredRoute, b: ScoredRoute): number {
  const setB = new Set(b.intermediaries);
  const common = a.intermediaries.filter((x) => setB.has(x)).length;
  return common / Math.max(a.intermediaries.length, b.intermediaries.length, 1);
}

/**
 * Maps-style alternates, as the SQL does it: one greedy pass in score order; a candidate is kept only if,
 * against every route already kept, it differs in the first intermediary or shares at most
 * `diversity_max_shared` of its intermediaries. A direct route has no first intermediary.
 */
export function selectDiverse(sorted: ScoredRoute[], limit: number, cfg: RoutingConfig): ScoredRoute[] {
  const picked: ScoredRoute[] = [];
  for (const c of sorted) {
    if (picked.length >= limit) break;
    const first = c.intermediaries[0];
    if (picked.every((k) => k.intermediaries[0] !== first || sharedShare(k, c) <= cfg.diversity_max_shared)) picked.push(c);
  }
  return picked;
}

export function findRoutes(input: RoutingInput, cfg: RoutingConfig, limit = 5): ScoredRoute[] {
  const n = Math.max(1, Math.min(10, Math.floor(limit)));
  return selectDiverse(findCandidates(input, cfg), n, cfg);
}

/** Mirrors `app.routing_weights_valid`: rejects unsafe configs, including an unbounded karma weight. */
export function routingConfigValid(c: RoutingConfig): boolean {
  const fin = (x: number) => Number.isFinite(x);
  return [c.w_comfort, c.w_strength, c.w_trust, c.w_helpfulness, c.w_karma, c.karma_cap].every((x) => fin(x) && x >= 0)
    && c.w_karma * c.karma_cap <= 0.2
    && fin(c.bias)
    && c.hop_penalty >= 0 && c.hop_penalty <= 0.9
    && Number.isInteger(c.comfort_floor) && c.comfort_floor >= 0 && c.comfort_floor <= 100
    && c.unknown_comfort >= 0 && c.unknown_comfort <= 1
    && Number.isInteger(c.max_intermediaries) && c.max_intermediaries >= 0 && c.max_intermediaries <= 3
    && Number.isInteger(c.degree_cap) && c.degree_cap >= 5 && c.degree_cap <= 1000
    && c.helpfulness_prior_a > 0 && c.helpfulness_prior_b > 0
    && c.band_medium > 0 && c.band_high > c.band_medium && c.band_high < 1;
}
