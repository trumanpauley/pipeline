import { JOHN_ID, PEOPLE_BY_ID } from './people';

/**
 * Person-to-person ties (strength 1–5). John's own ties come from each person's
 * `bond` value; these are the ties between everyone else. Used to compute
 * introduction paths, so every prototype gives the same answer.
 */
const TIES: [string, string, number][] = [
  // Baseball
  ['ryan', 'marcus', 4], ['ryan', 'greg', 4], ['ryan', 'mike', 3], ['ryan', 'camille', 4], ['ryan', 'natalie', 3],
  ['ryan', 'jamal', 3], ['marcus', 'danny', 4], ['marcus', 'jamal', 4], ['marcus', 'tyler', 4], ['tyler', 'chris', 3],
  ['tyler', 'andre', 2], ['jake', 'greg', 3], ['jake', 'wes', 4], ['jake', 'julia', 3], ['jake', 'lauren', 3],
  ['chris', 'isaac', 4], ['chris', 'andre', 3], ['mike', 'greg', 4], ['mike', 'natalie', 3], ['pat', 'greg', 3],
  ['pat', 'mike', 2], ['coach', 'ryan', 4], ['coach', 'jake', 3], ['coach', 'mike', 3], ['coach', 'greg', 2],
  ['owen', 'danny', 3], ['owen', 'marcus', 3],
  // Dunster
  ['hannah', 'tara', 4], ['hannah', 'emily', 3], ['hannah', 'samir', 2], ['hannah', 'danny', 3], ['hannah', 'grace', 3],
  ['sam', 'hannah', 4], ['olivia', 'zoe', 4], ['olivia', 'victor', 3], ['olivia', 'ivy', 3], ['elena', 'amara', 2],
  ['elena', 'olivia', 3], ['benji', 'priya', 3], ['benji', 'marcus', 3], ['nate', 'alexei', 4], ['nate', 'priya', 3],
  ['priya', 'sofia', 4], ['priya', 'amara', 3],
  // Chess
  ['alexei', 'daniel', 4], ['daniel', 'rosa', 3], ['ivy', 'victor', 3], ['ivy', 'zoe', 3], ['victor', 'zoe', 4],
  ['victor', 'leo', 4], ['alexei', 'kevin', 3], ['kevin', 'ivy', 3], ['rosa', 'jordan', 3], ['rosa', 'amara', 2],
  // ES 139
  ['amara', 'maya', 5], ['amara', 'jordan', 4], ['kevin', 'maya', 3], ['kevin', 'ethan', 4], ['sofia', 'jordan', 2],
  ['sofia', 'lauren', 3], ['ethan', 'emily', 2], ['maya', 'leo', 2], ['maya', 'victor', 3], ['lauren', 'julia', 4],
  ['sam', 'jordan', 2],
  // Broad Harvard College
  ['grace', 'emily', 4], ['grace', 'samir', 3], ['emily', 'samir', 4], ['emily', 'tara', 3], ['wes', 'julia', 4],
  ['wes', 'greg', 3], ['andre', 'isaac', 3], ['natalie', 'camille', 3], ['chloe', 'chris', 2], ['chloe', 'andre', 2],
  ['tomas', 'jamal', 3], ['tomas', 'natalie', 2], ['tomas', 'marcus', 3],
  // Internship
  ['jamal', 'diane', 4], ['diane', 'raj', 4], ['diane', 'natalie', 3], ['aisha', 'jamal', 3], ['aisha', 'diane', 2],
  ['connor', 'jamal', 3], ['mei', 'diane', 2], ['mei', 'rosa', 2], ['raj', 'natalie', 3], ['aisha', 'marcus', 3],
];

const adj: Record<string, Map<string, number>> = {};
const addTie = (a: string, b: string, s: number) => {
  (adj[a] ??= new Map()).set(b, s);
  (adj[b] ??= new Map()).set(a, s);
};
TIES.forEach(([a, b, s]) => addTie(a, b, s));
Object.values(PEOPLE_BY_ID).forEach((p) => {
  if (p.id !== JOHN_ID && p.bond > 0) addTie(JOHN_ID, p.id, p.bond);
});

export interface IntroPath {
  /** The mutual connection who can make the introduction. */
  via: string;
  /** Strength of John → via. */
  firstHop: number;
  /** Strength of via → target. */
  secondHop: number;
  score: number;
}

export function tie(a: string, b: string): number {
  return adj[a]?.get(b) ?? 0;
}

/** Everyone John can ask for an introduction to `target`, best first. */
export function introPaths(target: string): IntroPath[] {
  if (target === JOHN_ID) return [];
  const out: IntroPath[] = [];
  for (const [mid, firstHop] of adj[JOHN_ID] ?? []) {
    if (mid === target) continue;
    const secondHop = tie(mid, target);
    if (secondHop > 0) {
      const help = PEOPLE_BY_ID[mid].help === 'high' ? 1 : PEOPLE_BY_ID[mid].help === 'medium' ? 0.5 : 0;
      out.push({ via: mid, firstHop, secondHop, score: Math.min(firstHop, secondHop) * 2 + firstHop + secondHop * 0.5 + help });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Number of mutual connections between John and `target`. */
export function mutualCount(target: string): number {
  return introPaths(target).length;
}

/** People John is directly tied to, strongest first. */
export function directConnections(): string[] {
  return [...(adj[JOHN_ID]?.keys() ?? [])].sort((a, b) => tie(JOHN_ID, b) - tie(JOHN_ID, a));
}

/** Pipelines two people share, in the order they appear on the first person's profile. */
export function sharedPipelines(a: string, b: string): string[] {
  const pa = PEOPLE_BY_ID[a]?.pipelines ?? [];
  const pb = PEOPLE_BY_ID[b]?.pipelines ?? [];
  return pa.filter((x) => pb.includes(x));
}

/** Everyone `id` is tied to. */
export function neighborsOf(id: string): string[] {
  return [...(adj[id]?.keys() ?? [])];
}

export interface Route {
  /** Person ids from John to the target, inclusive. */
  path: string[];
  score: number;
}

/**
 * Routes from John to `target`, best first: the direct tie (if any), then one-introduction paths.
 * If nothing shorter exists, the best three-person chain, so every fictional person is reachable.
 */
export function routesTo(target: string): Route[] {
  if (target === JOHN_ID) return [];
  const out: Route[] = [];
  if (tie(JOHN_ID, target) > 0) out.push({ path: [JOHN_ID, target], score: 100 + tie(JOHN_ID, target) });
  for (const p of introPaths(target)) out.push({ path: [JOHN_ID, p.via, target], score: p.score });
  if (!out.length) {
    for (const [a, s1] of adj[JOHN_ID] ?? []) {
      for (const [b, s2] of adj[a] ?? []) {
        if (b === JOHN_ID || b === target) continue;
        const s3 = tie(b, target);
        if (s3 > 0) out.push({ path: [JOHN_ID, a, b, target], score: Math.min(s1, s2, s3) + (s1 + s2 + s3) / 10 });
      }
    }
    out.sort((x, y) => y.score - x.score);
  }
  return out;
}
