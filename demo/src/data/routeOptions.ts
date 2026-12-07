import { ENTERPRISE } from '../lib/mode';
import { ECONOMY, introPrice, type RequestKind } from './economy';
import { ENT_SHORT } from './enterprise';
import { sharedPipelines, type Route } from './graph';
import { PIPELINES_BY_ID } from './pipelines';

/**
 * The route options shown side by side, Maps style: the recommended route plus a few alternates.
 * Pure logic, no React: which routes to offer, which one is active, what each one is "through",
 * and what asking along it would send and cost.
 */

/** Short community names for route edges and route reasons. */
export const SHORT_PIPELINE: Record<string, string> = {
  baseball: 'Harvard Baseball', dunster: 'Dunster House', college: 'Harvard College', chess: 'Chess Club',
  es139: 'ES 139', intern: 'Summer Internship', goldman: 'Goldman Sachs', google: 'Google', spacex: 'SpaceX',
  redbird: 'RedBird', jpm: 'JPMorgan', hfin: 'Harvard Finance', hventure: 'Harvard Venture',
};
export const pipeLabel = (id: string) => (ENTERPRISE ? ENT_SHORT[id] : undefined) ?? SHORT_PIPELINE[id] ?? PIPELINES_BY_ID[id]?.name ?? id;

/** The Pipeline that makes each hop possible, preferring a specific one over "Harvard College". */
export function routePipelineIds(path: string[]): (string | undefined)[] {
  const used = new Set<string>();
  return path.slice(1).map((id, i) => {
    const list = sharedPipelines(path[i], id);
    const pick = [...list].sort((x, y) => Number(x === 'college') - Number(y === 'college')).find((x) => !used.has(x)) ?? list[0];
    if (pick) used.add(pick);
    return pick;
  });
}

export const routeKey = (r: Route | string[]) => (Array.isArray(r) ? r : r.path).join('>');
export const middleOf = (path: string[]) => path.slice(1, -1);

/** How many options the panel offers at once: the recommendation and up to two alternates (DESIGN.md §5). */
export const MAX_ROUTE_OPTIONS = 3;

/**
 * Picks the routes to show, best first. The recommendation always leads. Alternates prefer routes that
 * go through *different people* than the ones already shown, so the choice is a real choice; if there are
 * not enough of those, the next best routes fill the remaining slots. Order within each pass follows the score.
 */
export function pickRouteOptions(routes: Route[], max = MAX_ROUTE_OPTIONS): Route[] {
  if (!routes.length || max <= 0) return [];
  const out: Route[] = [routes[0]];
  const seen = new Set(middleOf(routes[0].path));
  for (const r of routes.slice(1)) {
    if (out.length >= max) break;
    const mids = middleOf(r.path);
    if (mids.some((m) => seen.has(m))) continue;
    out.push(r);
    mids.forEach((m) => seen.add(m));
  }
  for (const r of routes.slice(1)) {
    if (out.length >= max) break;
    if (!out.includes(r)) out.push(r);
  }
  // Keep the score order (the fill pass can append a better-scored route after a diverse one).
  return [routes[0], ...out.slice(1).sort((a, b) => routes.indexOf(a) - routes.indexOf(b))];
}

/** A route the visitor picked, remembered with the recommendation it was picked against. */
export interface RoutePick { key: string; top: string }

/**
 * Which option is active. The visitor's pick holds while the ranking stands. When the recommendation
 * changes (a private comfort update recalculated the routes), or the picked route is no longer offered,
 * the panel falls back to the new recommendation, like Maps rerouting.
 */
export function activeRouteKey(options: Route[], pick: RoutePick | null): string | null {
  if (!options.length) return null;
  const top = routeKey(options[0]);
  if (pick && pick.top === top && options.some((o) => routeKey(o) === pick.key)) return pick.key;
  return top;
}

/** One-line, qualitative reason for a route: the communities it runs through. Never a score. */
export function routeThrough(path: string[]): string[] {
  const out: string[] = [];
  for (const id of routePipelineIds(path)) {
    const label = id ? pipeLabel(id) : undefined;
    if (label && !out.includes(label)) out.push(label);
  }
  return out;
}

/** What asking along a route sends: who is asked, in what order, and what it costs. */
export interface RouteAsk { kind: RequestKind; via: string[]; price: number }
export function askFor(route: Route): RouteAsk {
  const via = middleOf(route.path);
  const target = route.path[route.path.length - 1];
  return via.length
    ? { kind: 'intro', via, price: introPrice(route.path) }
    : { kind: 'message', via: [target], price: ECONOMY.prices.newConversation };
}
