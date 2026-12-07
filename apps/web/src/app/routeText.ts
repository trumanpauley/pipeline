import type { PublicProfile, Route } from '../api/types';
import { communityOf } from '../components/NetworkMap';
import { firstName } from '../lib/hooks';

export const LIKELY: Record<Route['likelihood_band'], { label: string; bars: number }> = {
  high: { label: 'Likely to work', bars: 3 },
  medium: { label: 'Could work', bars: 2 },
  low: { label: 'Long shot', bars: 1 },
};

export function routeCommunities(r: Route): string[] {
  return [...new Set(r.hops.map((h) => communityOf(h.reasons)).filter((x): x is string => !!x))];
}

export const isDirect = (r: Route) => r.intermediaries === 0;
/** The person you would actually ask: the first intermediary, or the target on a direct route. */
export const firstAsk = (r: Route, target: PublicProfile): PublicProfile => r.people[0] ?? target;
export const priceText = (r: Route) => (r.price === 0 ? 'Free' : `${r.price} karma`);

/** The text equivalent of a route on the map (DESIGN §7). */
export function routeSentence(r: Route, target: PublicProfile): string {
  const names = ['You', ...r.people.map((p) => p.display_name), target.display_name].join(' → ');
  const via = routeCommunities(r);
  const how = isDirect(r) ? ', directly' : via.length ? `, through ${via.join(' and ')}` : '';
  return `${names}${how}. ${LIKELY[r.likelihood_band].label}. ${priceText(r)}.`;
}

/** One line of "why", from non-private facts only. */
export function routeWhy(r: Route, target: PublicProfile): string {
  const name = firstName(firstAsk(r, target).display_name);
  const comm = communityOf(r.hops[0]?.reasons);
  const lead = isDirect(r)
    ? (comm ? `You know ${name} directly · both in ${comm}` : `You know ${name} directly`)
    : (comm ? `You and ${name} are both in ${comm}` : `You know ${name}`);
  const rest = r.hops.slice(1).map((h) => communityOf(h.reasons)).filter(Boolean);
  return rest.length ? `${lead} · then ${[...new Set(rest)].join(', ')}` : lead;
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
