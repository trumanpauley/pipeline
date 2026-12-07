import type { PublicProfile, Route } from '../api/types';
import { communityFromReason } from '../components/NetworkMap';
import { firstName } from '../lib/hooks';

export const LIKELY: Record<Route['likelihood_band'], { label: string; bars: number }> = {
  high: { label: 'Likely to work', bars: 3 },
  medium: { label: 'Could work', bars: 2 },
  low: { label: 'Long shot', bars: 1 },
};

export function routeCommunities(r: Route): string[] {
  return [...new Set(r.hops.map((h) => communityFromReason(h.reasons[0])).filter((x): x is string => !!x))];
}

/** The text equivalent of a route on the map (DESIGN §7). */
export function routeSentence(r: Route, target: PublicProfile): string {
  const names = ['You', ...r.people.map((p) => p.display_name), target.display_name].join(' → ');
  const via = routeCommunities(r);
  return `${names}${via.length ? `, through ${via.join(' and ')}` : ''}. ${LIKELY[r.likelihood_band].label}. ${r.price} karma.`;
}

/** One line of "why", from non-private facts only. */
export function routeWhy(r: Route): string {
  const first = r.people[0];
  const reason = r.hops[0]?.reasons[0];
  const lead = reason ? `${reason.replace(/^You’re both in/, `You and ${firstName(first.display_name)} are both in`)}` : `You know ${firstName(first.display_name)}`;
  const rest = r.hops.slice(1).map((h) => communityFromReason(h.reasons[0])).filter(Boolean);
  return rest.length ? `${lead} · then ${[...new Set(rest)].join(', ')}` : lead;
}

/**
 * The editable first draft, addressed to the first intermediary. Short, plain, kind and gender-neutral
 * (no pronouns about anyone). With more than one intermediary, the next person is named.
 */
export function introDraft(r: Route, target: PublicProfile): string {
  const hi = `Hi ${firstName(r.people[0].display_name)}`;
  const who = target.headline ? `${target.display_name} (${target.headline})` : target.display_name;
  if (r.people.length === 1) {
    return `${hi}, I’d love to meet ${who}. Would you be open to introducing us? No pressure either way, and thank you!`;
  }
  return `${hi}, I’m hoping to meet ${who}. I think ${firstName(r.people[1].display_name)} could help connect us. Would you be open to passing this along? No pressure either way, and thank you!`;
}
