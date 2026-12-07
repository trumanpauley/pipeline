import { describe, expect, it } from 'vitest';
import type { PublicProfile, Route } from '../api/types';
import { hopPlaces, placesOf, routeClauses, routeSentence, routeWhy, routesAnnouncement } from './routeText';

const person = (id: string, name: string): PublicProfile => ({ id, handle: id, display_name: name, headline: null, photo_url: null, lifetime_karma: 0, shared_communities: [] });
const MIRA = person('m', 'Mira Castellanos');
const route = (people: PublicProfile[], reasons: string[][]): Route => ({
  id: people.map((p) => p.id).join('-') || 'direct', people, intermediaries: people.length, likelihood_band: 'high', recommended: true, price: 25 * people.length, funding_options: [],
  hops: reasons.map((r, i) => ({ from: String(i), to: String(i + 1), reasons: r })),
});
const PRIYA = person('p', 'Priya Raman');
const ARJUN = person('a', 'Arjun Mehta');
const LENA = person('l', 'Lena Fischer');

describe('route reasons (deduplicated, humanised)', () => {
  it('merges consecutive hops through the same community', () => {
    const r = route([PRIYA, ARJUN], [['You feel very comfortable asking', 'Both in Halden University', 'Both in Northgate'], ['Both in Halden University'], ['Both in Fintech Operators']]);
    expect(routeWhy(r, MIRA)).toBe('You, Priya and Arjun are all in Halden University · Arjun and Mira are both in Fintech Operators');
    expect(routeWhy(r, MIRA)).not.toMatch(/then/);
  });

  it('prefers the community the next hop shares, so runs join up', () => {
    // Alphabetically "Halden University" comes first, but Northgate continues into the next hop.
    expect(hopPlaces([{ reasons: ['Both in Halden University', 'Both in Northgate'] }, { reasons: ['Both in Northgate'] }])).toEqual(['Northgate', 'Northgate']);
  });

  it('treats an org and a community with the same name as one place, and never repeats a reason', () => {
    expect(placesOf(['Both in Halden University', 'Both at Halden University', 'Both in Halden University'])).toEqual(['Halden University']);
    expect(placesOf(['Both at Northgate'])).toEqual(['Northgate']);
  });

  it('falls back to plain knowing when no shared place is visible', () => {
    const r = route([PRIYA, LENA], [['Someone you know'], ['Connected on Pipeline'], ['Both in Fintech Operators']]);
    expect(routeClauses(r, MIRA)).toEqual(['You know Priya', 'Priya knows Lena', 'Lena and Mira are both in Fintech Operators']);
  });

  it('describes a direct route once', () => {
    expect(routeWhy(route([], [['You feel comfortable asking', 'Both in Northgate']]), MIRA)).toBe('You know Mira directly · both in Northgate');
  });

  it('never leaks the viewer’s comfort phrase into the public why line, and lists places once in the sentence', () => {
    const r = route([PRIYA, ARJUN], [['You feel very comfortable asking', 'Both in Northgate'], ['Both in Northgate'], ['Both in Northgate']]);
    expect(routeWhy(r, MIRA)).toBe('You, Priya, Arjun and Mira are all in Northgate');
    expect(routeSentence(r, MIRA)).toBe('You → Priya Raman → Arjun Mehta → Mira Castellanos, through Northgate. Likely to work. 50 karma.');
  });

  it('announces found and recalculated routes for screen readers', () => {
    const r = route([PRIYA], [['Both in Northgate'], ['Both in Northgate']]);
    expect(routesAnnouncement([r], MIRA, false)).toBe('Found 1 route to Mira. Recommended: via Priya.');
    expect(routesAnnouncement([r], MIRA, true)).toBe('Routes updated. Recommended: via Priya.');
    expect(routesAnnouncement([], MIRA, false)).toBe('No warm route to Mira yet.');
  });
});
