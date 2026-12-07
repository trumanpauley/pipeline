import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING as CFG } from './config';
import {
  findCandidates, findRoutes, hopProbability, hopZ, likelihoodBand, routingConfigValid, routeId, routeProbability, selectDiverse, sharedShare,
  strengthFeature, trustFeature, helpfulnessFeature, routeProbabilityFromZ,
  type EligibleEdge, type RoutingInput, type ScoredRoute,
} from './routing';

const e = (from: string, to: string, comfort: number | null = 70, strength = 0.6, trust = 0.5, extra: Partial<EligibleEdge> = {}): EligibleEdge =>
  ({ from, to, comfort, strength, trust, ...extra });
const input = (edges: EligibleEdge[], extra: Partial<RoutingInput> = {}): RoutingInput => ({ source: 'me', target: 't', edges, nodes: {}, ...extra });

describe('hopProbability', () => {
  it('rises with comfort, strength and trust', () => {
    const lo = hopProbability(e('a', 'b', 30, 0.2, 0.1), null, CFG);
    expect(hopProbability(e('a', 'b', 90, 0.2, 0.1), null, CFG)).toBeGreaterThan(lo);
    expect(hopProbability(e('a', 'b', 30, 0.9, 0.1), null, CFG)).toBeGreaterThan(lo);
    expect(hopProbability(e('a', 'b', 30, 0.2, 0.9), null, CFG)).toBeGreaterThan(lo);
  });

  it('bounds the karma term to ±0.05 under any valid config (w_karma × karma_cap ≤ 0.2)', () => {
    const edge = e('a', 'b', 40, 0.3, 0.2);
    for (const cfg of [CFG, { ...CFG, w_karma: 0.2, karma_cap: 1 }, { ...CFG, w_karma: 0.02, karma_cap: 10 }]) {
      expect(routingConfigValid(cfg)).toBe(true);
      const none = hopProbability(edge, { helpfulness: 0.5, lifetime_karma: 0 }, cfg);
      const huge = hopProbability(edge, { helpfulness: 0.5, lifetime_karma: 1e9 }, cfg);
      expect(huge - none).toBeGreaterThan(0);
      expect(huge - none).toBeLessThanOrEqual(0.05 + 1e-12);
    }
  });

  it('rejects configs that would let karma override comfort, strength or trust (app.routing_weights_valid)', () => {
    expect(routingConfigValid({ ...CFG, w_karma: 50, karma_cap: 100 })).toBe(false);
    expect(routingConfigValid({ ...CFG, band_high: 0.2, band_medium: 0.3 })).toBe(false);
    expect(routingConfigValid({ ...CFG, max_intermediaries: 4 })).toBe(false);
  });

  it('gives the target hop the prior helpfulness and no karma term', () => {
    const edge = e('a', 't', 60, 0.5, 0.5);
    const prior = CFG.helpfulness_prior_a / (CFG.helpfulness_prior_a + CFG.helpfulness_prior_b);
    expect(hopZ(edge, null, CFG)).toBeCloseTo(hopZ(edge, { helpfulness: prior, lifetime_karma: 0 }, CFG), 12);
  });

  it('treats unknown comfort as strength-only with a penalty (below a comfortable rating)', () => {
    expect(hopProbability(e('a', 'b', null), null, CFG)).toBeLessThan(hopProbability(e('a', 'b', 60), null, CFG));
  });
});

describe('routeProbability and bands', () => {
  it('multiplies hops and penalises extra intermediaries', () => {
    expect(routeProbability([0.8, 0.8], CFG)).toBeCloseTo(0.64);
    expect(routeProbability([0.8, 0.8, 0.8], CFG)).toBeCloseTo(0.512 * (1 - CFG.hop_penalty));
  });
  it('buckets into high/medium/low', () => {
    expect(likelihoodBand(0.9, CFG)).toBe('high');
    expect(likelihoodBand(CFG.band_medium, CFG)).toBe('medium');
    expect(likelihoodBand(0.01, CFG)).toBe('low');
  });
});

describe('routeId', () => {
  it('is stable and order-sensitive', () => {
    expect(routeId(['me', 'a', 't'])).toBe(routeId(['me', 'a', 't']));
    expect(routeId(['me', 'a', 'b', 't'])).not.toBe(routeId(['me', 'b', 'a', 't']));
  });
});

describe('findCandidates exclusions', () => {
  it('returns a direct route (0 intermediaries) alongside routes through people (v0.2)', () => {
    const r = findCandidates(input([e('me', 'a'), e('a', 't'), e('me', 't')]), CFG);
    expect(r.map((x) => x.nodes).sort()).toEqual([['me', 'a', 't'], ['me', 't']]);
    const direct = r.find((x) => x.intermediaries.length === 0)!;
    expect(direct.hopP.length).toBe(1);
  });

  it('route ids are the first 32 hex characters of sha256 of the comma-joined nodes (contract §6)', () => {
    // sha256("abc") = ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
    expect(routeId(['abc'])).toBe('ba7816bf8f01cfea414140de5dae2223');
    expect(routeId(['me', 'a', 't'])).toMatch(/^[0-9a-f]{32}$/);
  });

  it('excludes hidden edges', () => {
    expect(findCandidates(input([e('me', 'a'), e('a', 't', 70, 0.6, 0.5, { hidden: true })]), CFG)).toEqual([]);
  });

  it('excludes edges below the comfort floor, whatever the karma', () => {
    const r = findCandidates(input([e('me', 'a', CFG.comfort_floor - 1), e('a', 't')], { nodes: { a: { helpfulness: 1, lifetime_karma: 1e6 } } }), CFG);
    expect(r).toEqual([]);
  });

  it('never routes through the requester or the target, and never revisits a node', () => {
    const edges = [e('me', 'a'), e('a', 'me'), e('a', 'b'), e('b', 'a'), e('b', 't'), e('t', 'c'), e('c', 't'), e('a', 't')];
    const r = findCandidates(input(edges), CFG);
    for (const route of r) {
      expect(new Set(route.nodes).size).toBe(route.nodes.length);
      expect(route.intermediaries).not.toContain('me');
      expect(route.intermediaries).not.toContain('t');
    }
    expect(r.map((x) => x.nodes.join('>')).sort()).toEqual(['me>a>b>t', 'me>a>t']);
  });

  it('allows at most max_intermediaries', () => {
    const chain = [e('me', 'a'), e('a', 'b'), e('b', 'c'), e('c', 'd'), e('d', 't'), e('c', 't')];
    const r = findCandidates(input(chain), CFG);
    expect(r.map((x) => x.intermediaries.length)).toEqual([3]);
  });

  it('handles a disconnected graph', () => {
    expect(findCandidates(input([e('me', 'a'), e('b', 't')]), CFG)).toEqual([]);
  });

  it('returns nothing when source is target', () => {
    expect(findCandidates({ ...input([e('me', 'a')]), target: 'me' }, CFG)).toEqual([]);
  });
});

describe('comfort overrides (what-if)', () => {
  const edges = [e('me', 'a', 40), e('me', 'b', 60), e('a', 't', 80), e('b', 't', 80), e('a', 'x', 80), e('x', 't', 80)];

  it('re-ranks routes from the requester’s own outgoing edges', () => {
    const before = findRoutes(input(edges), CFG);
    expect(before[0].intermediaries[0]).toBe('b');
    const after = findRoutes(input(edges, { comfortOverrides: { a: 100 } }), CFG);
    expect(after[0].intermediaries[0]).toBe('a');
  });

  it('can exclude a first hop by dragging comfort below the floor', () => {
    const r = findRoutes(input(edges, { comfortOverrides: { b: 0 } }), CFG);
    expect(r.every((x) => x.intermediaries[0] !== 'b')).toBe(true);
  });

  it('ignores overrides for edges that are not the requester’s own', () => {
    const base = findCandidates(input(edges), CFG);
    const tried = findCandidates(input(edges, { comfortOverrides: { t: 0, x: 0 } }), CFG);
    // keys "t" and "x" only match me→t / me→x, which do not exist: nothing changes
    expect(tried.map((r) => [r.id, r.score])).toEqual(base.map((r) => [r.id, r.score]));
  });
});

describe('diversity', () => {
  const mk = (nodes: string[], score: number): ScoredRoute => ({ id: routeId(nodes), nodes, intermediaries: nodes.slice(1, -1), hopP: [], score });

  it('measures shared intermediaries against the longer route', () => {
    expect(sharedShare(mk(['me', 'a', 'b', 't'], 1), mk(['me', 'a', 'c', 't'], 1))).toBe(0.5);
    expect(sharedShare(mk(['me', 'a', 't'], 1), mk(['me', 'b', 't'], 1))).toBe(0);
  });

  it('keeps alternates with a different first intermediary or ≤50% overlap, drops near-duplicates', () => {
    const sorted = [
      mk(['me', 'a', 'b', 'c', 't'], 0.9),
      mk(['me', 'a', 'b', 'd', 't'], 0.8), // same first, 2/3 shared → dropped
      mk(['me', 'a', 'e', 'f', 't'], 0.7), // same first, 1/3 shared → kept
      mk(['me', 'g', 't'], 0.6), // different first → kept
    ];
    expect(selectDiverse(sorted, 5, CFG).map((r) => r.nodes.join(''))).toEqual(['meabct', 'meaeft', 'megt']);
  });

  it('respects the limit and orders best first', () => {
    const edges = ['a', 'b', 'c', 'd', 'e', 'f'].flatMap((x, i) => [e('me', x, 50 + i * 8), e(x, 't')]);
    const r = findRoutes(input(edges), CFG, 3);
    expect(r).toHaveLength(3);
    expect(r[0].score).toBeGreaterThanOrEqual(r[1].score);
    expect(r[1].score).toBeGreaterThanOrEqual(r[2].score);
    expect(r[0].intermediaries[0]).toBe('f');
  });

  it('is deterministic for ties', () => {
    const edges = [e('me', 'b'), e('b', 't'), e('me', 'a'), e('a', 't')];
    expect(findRoutes(input(edges), CFG).map((r) => r.id)).toEqual(findRoutes(input([...edges].reverse()), CFG).map((r) => r.id));
  });
});

describe('degree cap', () => {
  it('keeps only the top edges per node, by comfort then closeness, on both frontiers (as the SQL)', () => {
    const edges = ['a', 'b', 'c'].flatMap((x, i) => [e('me', x, 40 + i * 20), e(x, 't', 50 + i * 20)]);
    const r = findCandidates(input(edges), { ...CFG, degree_cap: 1 });
    expect(r.map((x) => x.intermediaries)).toEqual([['c']]);
    // B1 is capped too: with equal comfort into t, the lowest id wins there, so no route meets in the middle.
    const flat = ['a', 'b', 'c'].flatMap((x, i) => [e('me', x, 40 + i * 20), e(x, 't')]);
    expect(findCandidates(input(flat), { ...CFG, degree_cap: 1 })).toEqual([]);
  });
});

describe('property: random graphs', () => {
  it('every route is simple, eligible and within bounds', () => {
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const ids = ['me', 't', ...'abcdefghij'];
    for (let round = 0; round < 25; round++) {
      const edges: EligibleEdge[] = [];
      for (const u of ids) for (const v of ids) if (u !== v && rnd() < 0.25) edges.push(e(u, v, rnd() < 0.15 ? null : Math.round(rnd() * 100), rnd(), rnd(), { hidden: rnd() < 0.08 }));
      const valid = new Set(edges.filter((x) => !x.hidden && (x.comfort === null || x.comfort >= CFG.comfort_floor)).map((x) => `${x.from}>${x.to}`));
      for (const r of findRoutes(input(edges), CFG, 5)) {
        expect(new Set(r.nodes).size).toBe(r.nodes.length);
        expect(r.nodes[0]).toBe('me');
        expect(r.nodes[r.nodes.length - 1]).toBe('t');
        expect(r.intermediaries.length).toBeGreaterThanOrEqual(0);
        expect(r.intermediaries.length).toBeLessThanOrEqual(CFG.max_intermediaries);
        for (let i = 0; i < r.nodes.length - 1; i++) expect(valid.has(`${r.nodes[i]}>${r.nodes[i + 1]}`)).toBe(true);
      }
    }
  });
});

describe('features (app.hop_z sub-expressions)', () => {
  it('strength, trust and helpfulness match the SQL formulas', () => {
    expect(strengthFeature({ closeness: 5, reverse: true, sharedCommunities: 3 })).toBe(1);
    expect(strengthFeature({ closeness: null, reverse: false, sharedCommunities: 1 })).toBe(0.25);
    expect(trustFeature({ sharedOrg: true, pairCompleted: 1 })).toBe(0.75);
    expect(helpfulnessFeature({ asked: 2, completed: 2 }, CFG)).toBeCloseTo(4 / 6);
  });
  it('routeProbabilityFromZ equals the product of sigmoids times the hop penalty', () => {
    const zs = [0.4, -0.2, 1.1];
    const ps = zs.map((z) => 1 / (1 + Math.exp(-z)));
    expect(routeProbabilityFromZ(zs, CFG)).toBeCloseTo(routeProbability(ps, CFG), 12);
  });
});
