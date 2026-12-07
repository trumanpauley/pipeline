import type { RoutingConfig } from './config';

/**
 * Route scoring and search (contract §4, COMMERCIAL_ARCHITECTURE §6.2). Pure functions with no I/O,
 * so the same rules can be ported to `app.routes_find_core` and tested on hand-built graphs.
 *
 *   hop_p   = σ(w_c·comfort + w_s·strength + w_t·trust + w_h·helpfulness + w_k·min(cap, ln(1+lifetime)) + b)
 *   route_p = Π hop_p · (1 − hop_penalty)^(k−1)
 *
 * The caller (the server) decides which edges are *eligible* under consent and visibility (D4) and passes
 * only those. This module then applies the scoring exclusions: hidden edges, comfort below the floor,
 * the requester or target as an intermediary, and revisited nodes. Raw scores stay inside the server;
 * the API layer converts them to a likelihood band.
 */

/** A directed edge u→v: u would be asking (or forwarding to) v. Features are already normalised. */
export interface EligibleEdge {
  from: string;
  to: string;
  /** u's private comfort asking v, 0–100. Null = unknown (strength-only with a penalty). */
  comfort: number | null;
  /** 0–1: closeness, mutual edge, shared communities. */
  strength: number;
  /** 0–1: verified shared org or community, completed intros between the pair. */
  trust: number;
  hidden?: boolean;
}

/** Non-private facts about a person who could act as an intermediary. */
export interface NodeFacts {
  /** 0–1, smoothed completion rate. */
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

const NEUTRAL: NodeFacts = { helpfulness: 0.5, lifetime_karma: 0 };
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/**
 * Probability that hop u→v goes ahead. `v` facts are used only when v is an intermediary; for the final
 * hop to the target they are neutral, so a target's karma never changes which route is recommended.
 * The karma term's effect is clamped to ±karma_max_delta, so it can never override comfort, strength or trust.
 */
export function hopProbability(edge: EligibleEdge, v: NodeFacts | null, cfg: RoutingConfig): number {
  const facts = v ?? NEUTRAL;
  const comfortTerm = edge.comfort === null
    ? cfg.w_comfort * 0.35 - cfg.unknown_comfort_penalty
    : cfg.w_comfort * (edge.comfort / 100);
  const base = comfortTerm + cfg.w_strength * edge.strength + cfg.w_trust * edge.trust
    + cfg.w_helpfulness * (facts.helpfulness - 0.5) + cfg.bias;
  const pNoKarma = sigmoid(base);
  const karma = Math.min(cfg.karma_cap, Math.log1p(Math.max(0, facts.lifetime_karma)));
  const pWithKarma = sigmoid(base + cfg.w_karma * karma);
  const delta = Math.max(-cfg.karma_max_delta, Math.min(cfg.karma_max_delta, pWithKarma - pNoKarma));
  return pNoKarma + delta;
}

export function routeProbability(hopP: number[], cfg: RoutingConfig): number {
  const k = hopP.length - 1; // intermediaries
  return hopP.reduce((a, b) => a * b, 1) * Math.pow(1 - cfg.hop_penalty, Math.max(0, k - 1));
}

export function likelihoodBand(p: number, cfg: RoutingConfig): 'high' | 'medium' | 'low' {
  return p >= cfg.band_high ? 'high' : p >= cfg.band_medium ? 'medium' : 'low';
}

/** Stable route id: FNV-1a over the node list. The same people in the same order give the same id. */
export function routeId(nodes: string[]): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const s = nodes.join('>');
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822519);
  }
  return `r_${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

/** Applies overrides and the scoring exclusions, then caps each node's out-degree by hop probability. */
function adjacency(input: RoutingInput, cfg: RoutingConfig): Map<string, { edge: EligibleEdge; p: number }[]> {
  const adj = new Map<string, { edge: EligibleEdge; p: number }[]>();
  const overrides = input.comfortOverrides ?? {};
  for (const raw of input.edges) {
    if (raw.from === raw.to || raw.hidden) continue;
    let edge = raw;
    if (raw.from === input.source && Object.prototype.hasOwnProperty.call(overrides, raw.to)) {
      const v = overrides[raw.to];
      if (typeof v === 'number' && Number.isFinite(v)) edge = { ...raw, comfort: Math.max(0, Math.min(100, Math.round(v))) };
    }
    if (edge.comfort !== null && edge.comfort < cfg.comfort_floor) continue; // excluded, never rescued by karma
    if (edge.to === input.source) continue; // the requester never appears as an intermediary
    if (edge.from === input.target) continue; // nor does the target
    const facts = edge.to === input.target ? null : (input.nodes[edge.to] ?? NEUTRAL);
    const list = adj.get(edge.from) ?? [];
    list.push({ edge, p: hopProbability(edge, facts, cfg) });
    adj.set(edge.from, list);
  }
  for (const [k, list] of adj) {
    list.sort((a, b) => b.p - a.p || a.edge.to.localeCompare(b.edge.to));
    if (list.length > cfg.degree_cap) adj.set(k, list.slice(0, cfg.degree_cap));
  }
  return adj;
}

/** Every simple path with 1..max_intermediaries intermediaries, best first. */
export function findCandidates(input: RoutingInput, cfg: RoutingConfig): ScoredRoute[] {
  if (input.source === input.target) return [];
  const adj = adjacency(input, cfg);
  const out: ScoredRoute[] = [];
  const maxEdges = cfg.max_intermediaries + 1;
  const path = [input.source];
  const probs: number[] = [];
  const seen = new Set([input.source]);

  const walk = (u: string) => {
    for (const { edge, p } of adj.get(u) ?? []) {
      const v = edge.to;
      if (seen.has(v)) continue; // no revisits
      if (v === input.target) {
        if (path.length < 2) continue; // a direct edge is not an introduction
        const nodes = [...path, v];
        const hopP = [...probs, p];
        out.push({ id: routeId(nodes), nodes, intermediaries: nodes.slice(1, -1), hopP, score: routeProbability(hopP, cfg) });
        continue;
      }
      if (path.length >= maxEdges) continue; // adding v would leave no edge for the target
      seen.add(v); path.push(v); probs.push(p);
      walk(v);
      seen.delete(v); path.pop(); probs.pop();
    }
  };
  walk(input.source);
  return out.sort(compareRoutes);
}

export function compareRoutes(a: ScoredRoute, b: ScoredRoute): number {
  return b.score - a.score || a.intermediaries.length - b.intermediaries.length || a.id.localeCompare(b.id);
}

/** Share of intermediaries two routes have in common, relative to the longer route. */
export function sharedShare(a: ScoredRoute, b: ScoredRoute): number {
  const setB = new Set(b.intermediaries);
  const common = a.intermediaries.filter((x) => setB.has(x)).length;
  return common / Math.max(a.intermediaries.length, b.intermediaries.length, 1);
}

/** Maps-style alternates: each must differ in its first intermediary, or share at most half its nodes. */
export function selectDiverse(sorted: ScoredRoute[], limit: number, cfg: RoutingConfig): ScoredRoute[] {
  const picked: ScoredRoute[] = [];
  const firsts = new Set<string>();
  // Pass 1: the best route through each distinct first intermediary (the person you would actually ask).
  for (const c of sorted) {
    if (picked.length >= limit) break;
    if (firsts.has(c.intermediaries[0])) continue;
    firsts.add(c.intermediaries[0]);
    picked.push(c);
  }
  // Pass 2: fill with routes that share a first intermediary but at most half their nodes.
  for (const c of sorted) {
    if (picked.length >= limit) break;
    if (picked.includes(c)) continue;
    if (picked.every((a) => a.intermediaries[0] !== c.intermediaries[0] || sharedShare(a, c) <= cfg.diversity_max_shared)) picked.push(c);
  }
  return picked.sort(compareRoutes);
}

export function findRoutes(input: RoutingInput, cfg: RoutingConfig, limit = 5): ScoredRoute[] {
  const n = Math.max(1, Math.min(10, Math.floor(limit)));
  return selectDiverse(findCandidates(input, cfg), n, cfg);
}
