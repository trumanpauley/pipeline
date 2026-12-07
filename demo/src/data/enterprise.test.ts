import { describe, expect, it, vi } from 'vitest';

// lib/mode reads the mode once, at import time. Mock it so every data module builds the enterprise world.
vi.mock('../lib/mode', () => ({ MODE: 'enterprise', ENTERPRISE: true, switchMode: () => {} }));

const { routesTo, enterpriseRoutes, enterprisePrice, neighborsOf, tie } = await import('./graph');
const { ENT_ROUTES, SCRIPTED_TARGET, ENTERPRISE_INTRO_PRICE, COMPANY, COMPANY_ALLOCATION } = await import('./enterprise');
const { ECONOMY, introPrice } = await import('./economy');
const { SPONSOR_ID } = await import('./ledger');
const { JOHN_ID, PEOPLE_BY_ID } = await import('./people');
const { derive, FRESH, reserveRequest, resolveRequest } = await import('../lib/karmaCore');
const { introDraft } = await import('../components/IntroSheet');
const { pickRouteOptions, activeRouteKey, askFor, routeKey, routeThrough } = await import('./routeOptions');

const key = (p: string[]) => p.join('>');

describe('enterprise routes', () => {
  it('the scripted target has exactly the three trusted routes, best first', () => {
    const routes = routesTo(SCRIPTED_TARGET);
    expect(routes).toHaveLength(3);
    expect(routes.map((r) => key(r.path)).sort()).toEqual(ENT_ROUTES.map(key).sort());
    for (let i = 1; i < routes.length; i++) expect(routes[i - 1].score).toBeGreaterThanOrEqual(routes[i].score);
    expect(routes[0].path).toEqual(['john', 'priya', 'calloway']); // the scripted recommendation
  });

  it('a private comfort rating can reroute, without adding or removing routes', () => {
    const rerouted = enterpriseRoutes({ priya: { kind: 'rated', value: 0 }, david: { kind: 'rated', value: 100 } });
    expect(rerouted).toHaveLength(3);
    expect(rerouted[0].path).toEqual(['john', 'david', 'calloway']);
  });

  it('falls back to three-person chains only when no shorter path exists', () => {
    // Hannah has no tie to Morgan and no shared contact, so only longer chains reach her.
    expect(tie(JOHN_ID, 'hannah')).toBe(0);
    expect(neighborsOf(JOHN_ID).some((m) => tie(m, 'hannah') > 0)).toBe(false);
    const routes = routesTo('hannah');
    expect(routes.length).toBeGreaterThan(0);
    for (const r of routes) {
      expect(r.path).toHaveLength(4);
      expect(new Set(r.path).size).toBe(4);
      r.path.slice(1).forEach((p, i) => expect(tie(r.path[i], p)).toBeGreaterThan(0));
    }
    for (let i = 1; i < routes.length; i++) expect(routes[i - 1].score).toBeGreaterThanOrEqual(routes[i].score);
    // Someone with a one-introduction path never gets a longer chain.
    expect(routesTo('anita').every((r) => r.path.length <= 3)).toBe(true);
  });

  it('prices are per intermediary', () => {
    expect(ECONOMY.prices.introPerIntermediary).toBe(ENTERPRISE_INTRO_PRICE);
    for (const p of ENT_ROUTES) expect(introPrice(p)).toBe(enterprisePrice(p));
    expect(introPrice(ENT_ROUTES[2])).toBe(2 * ENTERPRISE_INTRO_PRICE);
  });
});

describe('enterprise karma', () => {
  it('requests are covered by the company allocation and refunded in full', () => {
    expect(SPONSOR_ID).toBe(COMPANY.id);
    const start = derive(FRESH).reserveLeft(SPONSOR_ID);
    expect(start).toBeLessThanOrEqual(COMPANY_ALLOCATION);
    const r = reserveRequest(FRESH, { kind: 'intro', target: SCRIPTED_TARGET, via: ['priya'], message: 'Hi', price: 100, pipeline: 'fintech' })!;
    expect(r.req.covered).toBe(true);
    expect(derive(r.next).reserveLeft(SPONSOR_ID)).toBe(start - 100);
    // Completion pays Priya; the allocation does not drop a second time.
    const done = resolveRequest(r.next, r.req.id, 'completed')!;
    expect(derive(done.next).reserveLeft(SPONSOR_ID)).toBe(start - 100);
    const declined = resolveRequest(r.next, r.req.id, 'declined')!;
    expect(derive(declined.next).reserveLeft(SPONSOR_ID)).toBe(start);
  });
});

describe('intro draft (enterprise)', () => {
  const target = PEOPLE_BY_ID[SCRIPTED_TARGET];
  it('one intermediary: asks to be introduced to the target, never “through” the target', () => {
    const d = introDraft(SCRIPTED_TARGET, ['priya']);
    expect(d.startsWith('Hi Priya,')).toBe(true);
    expect(d).toContain(`would you be open to introducing me to ${target.name.split(' ')[0]}?`.replace(/^w/, 'W'));
    expect(d).not.toContain('through');
    expect(d).toContain('their team');
    expect(d).not.toMatch(/\b(his|her)\b/);
  });
  it('two intermediaries: names the next person in the chain', () => {
    const d = introDraft(SCRIPTED_TARGET, ['james', 'sarah']);
    expect(d.startsWith('Hi James,')).toBe(true);
    expect(d).toContain('I believe you could connect me through Sarah.');
    expect(d).not.toMatch(/\b(his|her)\b/);
  });
  it('is addressed from Morgan’s world', () => {
    expect(PEOPLE_BY_ID[JOHN_ID].name).toBe('Morgan Ellis');
  });
});

describe('route options (enterprise)', () => {
  it('offers all three scripted routes for the CFO search, Priya recommended', () => {
    const options = pickRouteOptions(routesTo(SCRIPTED_TARGET));
    expect(options.map(routeKey)).toEqual(['john>priya>calloway', 'john>david>calloway', 'john>james>sarah>calloway']);
    expect(routeThrough(options[0].path)).toEqual(['Northgate', 'Meridian Financial']);
  });

  it('picking the two-introduction route asks James first, names Sarah, and doubles the price', () => {
    const options = pickRouteOptions(routesTo(SCRIPTED_TARGET));
    const top = routeKey(options[0]);
    const active = activeRouteKey(options, { key: routeKey(options[2]), top });
    const ask = askFor(options.find((o) => routeKey(o) === active)!);
    expect(ask).toEqual({ kind: 'intro', via: ['james', 'sarah'], price: 2 * ENTERPRISE_INTRO_PRICE });
    expect(introDraft(SCRIPTED_TARGET, ask.via).startsWith('Hi James,')).toBe(true);
  });

  it('a comfort update that reroutes moves the active route to the new recommendation', () => {
    const before = pickRouteOptions(enterpriseRoutes());
    const pick = { key: routeKey(before[2]), top: routeKey(before[0]) };
    const after = pickRouteOptions(enterpriseRoutes({ priya: { kind: 'rated', value: 0 }, david: { kind: 'rated', value: 100 } }));
    expect(after).toHaveLength(3);
    expect(activeRouteKey(after, pick)).toBe('john>david>calloway');
  });
});
