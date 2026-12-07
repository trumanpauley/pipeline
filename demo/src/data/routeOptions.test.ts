import { describe, expect, it } from 'vitest';
import { routesTo, type Route } from './graph';
import { JOHN_ID, PEOPLE } from './people';
import { introPrice } from './economy';
import { activeRouteKey, askFor, MAX_ROUTE_OPTIONS, middleOf, pickRouteOptions, routeKey, routeThrough } from './routeOptions';
import { introDraft } from '../components/IntroSheet';
import { TOUR_TARGET } from '../lib/tour';

// University mode (the default when no window/localStorage is present).
const r = (path: string[], score: number): Route => ({ path, score });

describe('pickRouteOptions', () => {
  it('returns nothing for no routes, and the recommendation alone when it is the only route', () => {
    expect(pickRouteOptions([])).toEqual([]);
    const only = [r(['john', 'a', 't'], 1)];
    expect(pickRouteOptions(only)).toEqual(only);
  });

  it('always leads with the recommendation and offers at most three routes', () => {
    for (const p of PEOPLE) {
      const routes = routesTo(p.id);
      const options = pickRouteOptions(routes);
      expect(options.length).toBe(Math.min(routes.length, MAX_ROUTE_OPTIONS));
      if (routes.length) expect(options[0]).toBe(routes[0]);
      expect(new Set(options.map(routeKey)).size).toBe(options.length);
    }
  });

  it('prefers alternates through different people over a better-scored route through the same person', () => {
    const routes = [
      r(['john', 'a', 'b', 't'], 0.9),
      r(['john', 'a', 'c', 't'], 0.8), // shares Avery with the recommendation
      r(['john', 'd', 'e', 't'], 0.7),
      r(['john', 'f', 'g', 't'], 0.6),
    ];
    expect(pickRouteOptions(routes).map(routeKey)).toEqual(['john>a>b>t', 'john>d>e>t', 'john>f>g>t']);
  });

  it('fills the remaining slots by score when there are not enough distinct people, keeping score order', () => {
    const routes = [
      r(['john', 'a', 'b', 't'], 0.9),
      r(['john', 'a', 'c', 't'], 0.8),
      r(['john', 'd', 'e', 't'], 0.7),
    ];
    expect(pickRouteOptions(routes).map(routeKey)).toEqual(['john>a>b>t', 'john>a>c>t', 'john>d>e>t']);
  });

  it('offers real alternates for the tour search, each through a different person', () => {
    const options = pickRouteOptions(routesTo(TOUR_TARGET));
    expect(options.length).toBeGreaterThanOrEqual(2);
    const mids = options.flatMap((o) => middleOf(o.path));
    expect(new Set(mids).size).toBe(mids.length);
  });
});

describe('activeRouteKey', () => {
  const options = [r(['john', 'a', 't'], 0.9), r(['john', 'b', 't'], 0.8), r(['john', 'c', 't'], 0.7)];
  const [top, alt] = options.map(routeKey);

  it('defaults to the recommendation', () => {
    expect(activeRouteKey(options, null)).toBe(top);
    expect(activeRouteKey([], null)).toBeNull();
  });

  it('keeps the picked alternate while the ranking stands', () => {
    expect(activeRouteKey(options, { key: alt, top })).toBe(alt);
  });

  it('falls back to the new recommendation when a comfort update changes the ranking', () => {
    const reranked = [options[2], options[0], options[1]];
    expect(activeRouteKey(reranked, { key: alt, top })).toBe(routeKey(options[2]));
  });

  it('falls back when the picked route is no longer offered', () => {
    expect(activeRouteKey(options, { key: 'john>z>t', top })).toBe(top);
  });
});

describe('route reasons and asks', () => {
  it('explains a route only through shared communities, never a number', () => {
    for (const o of pickRouteOptions(routesTo(TOUR_TARGET))) {
      const through = routeThrough(o.path);
      expect(through.length).toBeGreaterThan(0);
      for (const t of through) expect(t).not.toMatch(/\d\s*(%|of 5)|strength|comfort/i);
    }
  });

  it('selecting an alternate changes who the introduction asks, what it costs, and the draft', () => {
    const [best, alt] = pickRouteOptions(routesTo(TOUR_TARGET));
    const a = askFor(best), b = askFor(alt);
    expect(a.kind).toBe('intro');
    expect(a.via).toEqual(middleOf(best.path));
    expect(b.via).toEqual(middleOf(alt.path));
    expect(b.via).not.toEqual(a.via);
    expect(b.price).toBe(introPrice(alt.path));
    const name = (id: string) => PEOPLE.find((p) => p.id === id)!.name.split(' ')[0];
    expect(introDraft(TOUR_TARGET, b.via)).toContain(`Hi ${name(b.via[0])}`);
    expect(introDraft(TOUR_TARGET, b.via)).not.toContain(`Hi ${name(a.via[0])}`);
  });

  it('a direct route becomes a message to the person, not an introduction', () => {
    const direct = PEOPLE.find((p) => p.id !== JOHN_ID && routesTo(p.id).some((x) => x.path.length === 2))!;
    const route = routesTo(direct.id).find((x) => x.path.length === 2)!;
    const ask = askFor(route);
    expect(ask.kind).toBe('message');
    expect(ask.via).toEqual([direct.id]);
  });
});
