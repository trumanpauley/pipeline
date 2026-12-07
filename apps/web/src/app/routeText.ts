import type { PublicProfile, Route, RouteHop } from '../api/types';
import { firstName } from '../lib/hooks';

/**
 * Plain-language route text, built only from the non-private reasons the server returns
 * ("Both in <community>", "Both at <org>", and the viewer's own comfort phrase for their own first hop).
 * Pure functions with unit tests (routeText.test.ts).
 */

export const LIKELY: Record<Route['likelihood_band'], { label: string; bars: number }> = {
  high: { label: 'Likely to work', bars: 3 },
  medium: { label: 'Could work', bars: 2 },
  low: { label: 'Long shot', bars: 1 },
};

/** Shared places named in one hop's reasons, communities first, de-duplicated ("Halden University" the org and the community are one place). */
export function placesOf(reasons: readonly string[] | undefined): string[] {
  const comms: string[] = [];
  const orgs: string[] = [];
  for (const r of reasons ?? []) {
    const c = /^both in (.+)$/i.exec(r.trim())?.[1];
    const o = /^both at (.+)$/i.exec(r.trim())?.[1];
    if (c && !comms.includes(c)) comms.push(c);
    else if (o && !orgs.includes(o)) orgs.push(o);
  }
  return [...comms, ...orgs.filter((o) => !comms.includes(o))];
}

/**
 * One place per hop, chosen for continuity: keep the previous hop's place when it still applies, and
 * otherwise prefer a place the next hop shares. Repeats collapse into one clause in `routeClauses`.
 */
export function hopPlaces(hops: readonly Pick<RouteHop, 'reasons'>[]): (string | null)[] {
  const sets = hops.map((h) => placesOf(h.reasons));
  const out: (string | null)[] = [];
  sets.forEach((set, i) => {
    const prev = out[i - 1];
    if (prev && set.includes(prev)) { out.push(prev); return; }
    const next = sets[i + 1] ?? [];
    out.push(set.find((p) => next.includes(p)) ?? set[0] ?? null);
  });
  return out;
}

/** Distinct places along the route, in order. */
export function routeCommunities(r: Pick<Route, 'hops'>): string[] {
  return [...new Set(hopPlaces(r.hops).filter((x): x is string => !!x))];
}

export const isDirect = (r: Route) => r.intermediaries === 0;
/** The person you would actually ask: the first intermediary, or the target on a direct route. */
export const firstAsk = (r: Route, target: PublicProfile): PublicProfile => r.people[0] ?? target;
export const priceText = (r: Route) => (r.price === 0 ? 'Free' : `${r.price} karma`);

const list = (names: string[]) => (names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/**
 * The "why" of a route as short clauses, with consecutive hops through the same place merged:
 * "You, Priya and Arjun are all in Halden University" instead of "both in Halden University · then Halden University".
 */
export function routeClauses(r: Pick<Route, 'people' | 'hops'>, target: Pick<PublicProfile, 'display_name'>): string[] {
  const names = ['You', ...r.people.map((p) => firstName(p.display_name)), firstName(target.display_name)];
  const places = hopPlaces(r.hops.length ? r.hops : [{ reasons: [] }]);
  if (r.people.length === 0) {
    const place = places[0];
    return [place ? `You know ${names[1]} directly · both in ${place}` : `You know ${names[1]} directly`];
  }
  const out: string[] = [];
  let i = 0;
  while (i < places.length) {
    const place = places[i];
    let j = i;
    while (place && places[j + 1] === place) j++;
    const run = names.slice(i, j + 2);
    if (!place) out.push(i === 0 ? `You know ${run[1]}` : `${run[0]} knows ${run[1]}`);
    else if (run.length === 2) out.push(`${run[0]} and ${run[1]} are both in ${place}`);
    else out.push(`${list(run)} are all in ${place}`);
    i = j + 1;
  }
  return out;
}

/** One line of "why", from non-private facts only. */
export const routeWhy = (r: Route, target: PublicProfile): string => routeClauses(r, target).join(' · ');

/** The viewer's own comfort phrase for their first hop, if the server sent one (private to the viewer). */
export function ownComfortPhrase(r: Route): string | null {
  return r.hops[0]?.reasons.find((x) => /^you feel/i.test(x)) ?? null;
}

/** The text equivalent of a route on the map (DESIGN §7). */
export function routeSentence(r: Route, target: PublicProfile): string {
  const names = ['You', ...r.people.map((p) => p.display_name), target.display_name].join(' → ');
  const via = routeCommunities(r);
  const how = isDirect(r) ? ', directly' : via.length ? `, through ${list(via)}` : '';
  return `${names}${how}. ${LIKELY[r.likelihood_band].label}. ${priceText(r)}.`;
}

/** Short spoken summary for the live region when routes arrive or are recalculated. */
export function routesAnnouncement(routes: Route[], target: PublicProfile, recalculated: boolean): string {
  const first = firstName(target.display_name);
  if (!routes.length) return `No warm route to ${first} yet.`;
  const best = routes[0];
  const via = isDirect(best) ? `you know ${first} directly` : `via ${list(best.people.map((p) => firstName(p.display_name)))}`;
  return `${recalculated ? 'Routes updated' : `Found ${routes.length} ${routes.length === 1 ? 'route' : 'routes'} to ${first}`}. Recommended: ${via}.`;
}

/**
 * The editable first draft, addressed to the first intermediary. Short, plain, kind and gender-neutral
 * (no pronouns about anyone). With more than one intermediary, the next person is named.
 */
export function introDraft(r: Route, target: PublicProfile): string {
  const hi = `Hi ${firstName(firstAsk(r, target).display_name)}`;
  const who = target.headline ? `${target.display_name} (${target.headline})` : target.display_name;
  if (r.people.length === 0) {
    return `${hi}, I’d love to hear how you got into your work. Would you have 15 minutes for a chat sometime? No pressure either way, and thank you!`;
  }
  if (r.people.length === 1) {
    return `${hi}, I’d love to meet ${who}. Would you be open to introducing us? No pressure either way, and thank you!`;
  }
  return `${hi}, I’m hoping to meet ${who}. I think ${firstName(r.people[1].display_name)} could help connect us. Would you be open to passing this along? No pressure either way, and thank you!`;
}
