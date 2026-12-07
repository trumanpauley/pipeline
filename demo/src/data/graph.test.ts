import { describe, expect, it } from 'vitest';
import { introPaths, neighborsOf, routesTo, tie } from './graph';
import { JOHN_ID, PEOPLE } from './people';
import type { Ratings } from './comfort';

// University mode (the default when no window/localStorage is present).
const others = PEOPLE.filter((p) => p.id !== JOHN_ID).map((p) => p.id);
const key = (path: string[]) => path.join('>');

describe('routesTo (university)', () => {
  it('returns nothing for John himself', () => {
    expect(routesTo(JOHN_ID)).toEqual([]);
  });

  it('returns the direct tie plus every one-introduction path, sorted best first', () => {
    const target = others.find((id) => tie(JOHN_ID, id) > 0 && introPaths(id).length > 0);
    expect(target).toBeDefined();
    const routes = routesTo(target!);
    const mids = neighborsOf(JOHN_ID).filter((m) => m !== target && tie(m, target!) > 0);
    const expected = [key([JOHN_ID, target!]), ...mids.map((m) => key([JOHN_ID, m, target!]))].sort();
    expect(routes.map((r) => key(r.path)).sort()).toEqual(expected);
    for (let i = 1; i < routes.length; i++) expect(routes[i - 1].score).toBeGreaterThanOrEqual(routes[i].score);
  });

  it('uses three-person chains only when no direct or one-introduction path exists', () => {
    let fallbacks = 0;
    for (const id of others) {
      const routes = routesTo(id);
      const short = tie(JOHN_ID, id) > 0 || neighborsOf(JOHN_ID).some((m) => m !== id && tie(m, id) > 0);
      if (short) {
        expect(routes.every((r) => r.path.length <= 3), id).toBe(true);
      } else if (routes.length) {
        fallbacks++;
        expect(routes.every((r) => r.path.length === 4), id).toBe(true);
      }
    }
    // Everyone in the university world is within one introduction, so the fallback is exercised in enterprise.test.ts.
    expect(fallbacks).toBe(0);
  });

  it('every hop is a confirmed tie, and a path never revisits a person', () => {
    for (const id of others) {
      for (const r of routesTo(id)) {
        expect(new Set(r.path).size, key(r.path)).toBe(r.path.length);
        expect(r.path[0]).toBe(JOHN_ID);
        expect(r.path[r.path.length - 1]).toBe(id);
        r.path.slice(1).forEach((p, i) => expect(tie(r.path[i], p), key(r.path)).toBeGreaterThan(0));
      }
    }
  });

  it('a private comfort rating can change which route comes first', () => {
    let flipped = 0;
    for (const id of others) {
      const base = routesTo(id);
      const second = base.find((r) => r.path.length === 3 && r.path[1] !== base[0].path[1]);
      if (!second || base[0].path.length !== 3) continue;
      const ratings: Ratings = { [base[0].path[1]]: { kind: 'rated', value: 0 }, [second.path[1]]: { kind: 'rated', value: 100 } };
      const after = routesTo(id, ratings);
      expect(after.length).toBe(base.length); // ratings re-rank, never add or remove routes
      if (key(after[0].path) !== key(base[0].path)) flipped++;
    }
    expect(flipped).toBeGreaterThan(0);
  });

  it('is deterministic', () => {
    for (const id of others.slice(0, 20)) expect(routesTo(id)).toEqual(routesTo(id));
  });
});
