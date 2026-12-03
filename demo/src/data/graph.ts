import { INTRO_HISTORY, simulatedComfort, type Ratings } from './comfort';
import { SEEDS, lifetimeOf } from './ledger';
import { JOHN_ID, PEOPLE_BY_ID } from './people';
import { ENTERPRISE } from '../lib/mode';
import { ENT_ROUTES, ENT_TIES, ENT_RELATIONSHIPS, ENTERPRISE_INTRO_PRICE, SCRIPTED_TARGET } from './enterprise';

/**
 * Person-to-person ties (strength 1–5). John's own ties come from each person's
 * `bond` value; these are the ties between everyone else. Used to compute
 * introduction paths, so every prototype gives the same answer.
 */
const UNI_TIES: [string, string, number][] = [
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
const TIES = ENTERPRISE ? ENT_TIES : UNI_TIES;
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
 * How comfortable `a` would feel reaching out to `b`, 0–100. For John this is his own private answer
 * when he has given one; otherwise (and for everyone else) a simulated, directional stand-in.
 */
function comfortOf(a: string, b: string, ratings: Ratings): number {
  if (a === JOHN_ID) {
    const r = ratings[b];
    if (r?.kind === 'rated') return r.value;
    if (r?.kind === 'unknown') return 5;
  }
  return simulatedComfort(a, b, tie(a, b));
}

/** Quality of one hop, 0–1: private comfort first, then the confirmed tie and shared affiliations. */
function hopQuality(a: string, b: string, ratings: Ratings): number {
  const shared = Math.min(1, sharedPipelines(a, b).length / 2);
  return 0.58 * (comfortOf(a, b, ratings) / 100) + 0.14 * (tie(a, b) / 5) + 0.12 * shared;
}

/**
 * Scores a path from John. Considers private comfort (directional, per hop), confirmed relationships,
 * shared affiliations, the number of intermediaries, and each intermediary's record of successful
 * introductions. Sharing a Pipeline alone never creates a link: only confirmed ties form paths.
 */
function scorePath(path: string[], ratings: Ratings): number {
  const q = path.slice(1).map((id, i) => hopQuality(path[i], id, ratings));
  const weakest = Math.min(...q);
  const mean = q.reduce((a, b) => a + b, 0) / q.length;
  const middle = path.slice(1, -1);
  const history = middle.length ? middle.reduce((s, id) => s + Math.min(1, (INTRO_HISTORY[id] ?? 0) / 8), 0) / middle.length : 0;
  return 0.5 * weakest + 0.5 * mean + 0.14 * history - 0.1 * (path.length - 2);
}

/**
 * Routes from John to `target`, best first. Candidates are the direct tie (if any) and one-introduction
 * paths; if neither exists, the best three-person chain, so every fictional person is reachable.
 * Passing John's private ratings can change which route comes first when an alternative exists.
 */
export function routesTo(target: string, ratings: Ratings = {}): Route[] {
  if (target === JOHN_ID) return [];
  if (ENTERPRISE && target === SCRIPTED_TARGET) return enterpriseRoutes(ratings);
  const paths: string[][] = [];
  if (tie(JOHN_ID, target) > 0) paths.push([JOHN_ID, target]);
  for (const mid of adj[JOHN_ID]?.keys() ?? []) {
    if (mid !== target && tie(mid, target) > 0) paths.push([JOHN_ID, mid, target]);
  }
  if (!paths.length) {
    for (const a of adj[JOHN_ID]?.keys() ?? []) {
      for (const b of adj[a]?.keys() ?? []) {
        if (b !== JOHN_ID && b !== target && tie(b, target) > 0) paths.push([JOHN_ID, a, b, target]);
      }
    }
  }
  return paths.map((path) => ({ path, score: scorePath(path, ratings) })).sort((x, y) => y.score - x.score);
}


/** Strength (1–5) of one hop of an enterprise route. */
export function hopStrength(a: string, b: string): number {
  return (ENT_RELATIONSHIPS[`${a}|${b}`] ?? ENT_RELATIONSHIPS[`${b}|${a}`])?.strength ?? tie(a, b);
}

/** What Morgan is assumed to feel about an intermediary he has not rated yet (0–100). Deliberately neutral. */
const UNRATED_COMFORT = 44;

/**
 * Enterprise ranking: a light, deterministic score with three separate inputs.
 *   • Personal comfort: Morgan's own private rating of the first intermediary (his answer, never shared).
 *   • Relationship strength: the intermediary's tie to the target and the strength across the whole path.
 *   • Contribution history: the intermediaries' lifetime Karma earned, from the opening ledger only.
 * Comfort and lifetime Karma never touch each other: rating someone changes this score, not their Karma.
 * Each extra intermediary costs a little. Same inputs, same order, every time.
 */
export function scoreEnterpriseRoute(path: string[], ratings: Ratings = {}): number {
  const s = path.slice(1).map((id, i) => hopStrength(path[i], id));
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  const mids = path.slice(1, -1);
  const toTarget = s[s.length - 1];
  const r = mids.length ? ratings[mids[0]] : undefined;
  const comfort = r?.kind === 'rated' ? r.value : r?.kind === 'unknown' ? 5 : UNRATED_COMFORT;
  const karma = mids.length ? mids.reduce((t, id) => t + lifetimeOf(SEEDS.institution, id), 0) / mids.length : 0;
  return 0.4 * (comfort / 100) + 0.25 * ((toTarget + mean) / 2 / 5) + 0.1 * Math.min(1, karma / 400) - 0.08 * Math.max(0, mids.length - 1);
}

/** The three scripted, trusted paths to the Meridian CFO, best first. Deterministic. */
export function enterpriseRoutes(ratings: Ratings = {}): Route[] {
  return ENT_ROUTES.map((path) => ({ path, score: scoreEnterpriseRoute(path, ratings) })).sort((a, b) => b.score - a.score);
}

/** Karma price of a route in the enterprise demo (per intermediary). */
export const enterprisePrice = (path: string[]) => ENTERPRISE_INTRO_PRICE * Math.max(1, path.length - 2);
