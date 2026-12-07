import { useEffect, useState, type CSSProperties } from 'react';
import type { PublicProfile, Route } from '../api/types';
import { firstName, prefersReducedMotion } from '../lib/hooks';
import { hopPlaces } from '../app/routeText';
import { Avatar } from './ui';

/**
 * The compact route for narrow screens (DESIGN §7, "Route strip"): You → … → target in one row, so three
 * intermediaries never crowd a phone. Hop lines fill outward from You one at a time the first time a route
 * is shown (HOP_MS per hop; alternates you switch to fill faster), and appear fully drawn under reduced
 * motion or on any later render. While routes load, a dashed probe pulses between You and the target.
 */

const HOP_MS = 400;
const SWITCH_HOP_MS = 180;
const shown = new Set<string>();

export function RouteStrip({ you, target, route, searching, summary }: {
  you: Pick<PublicProfile, 'display_name' | 'photo_url'>;
  target: PublicProfile;
  route: Route | null;
  searching: boolean;
  /** One short line under the strip, e.g. "Recommended · Likely to work". */
  summary?: string;
}) {
  const key = route ? `${target.id}:${route.id}` : null;
  const firstForTarget = ![...shown].some((k) => k.startsWith(`${target.id}:`));
  // Decide once per route whether to animate; remember it so re-renders and remounts don't replay.
  const [anim] = useState(() => new Map<string, number>());
  if (key && !anim.has(key)) anim.set(key, shown.has(key) || prefersReducedMotion() ? 0 : firstForTarget ? HOP_MS : SWITCH_HOP_MS);
  const hop = key ? anim.get(key)! : 0;
  useEffect(() => { if (key) shown.add(key); }, [key]);

  const people = route?.people ?? [];
  const places = route ? hopPlaces(route.hops) : [];
  const nodes: { p: Pick<PublicProfile, 'display_name' | 'photo_url'>; label: string; tone: 'you' | 'default' | 'target' }[] = [
    { p: you, label: 'You', tone: 'you' },
    ...people.map((p) => ({ p, label: firstName(p.display_name), tone: 'default' as const })),
    { p: target, label: firstName(target.display_name), tone: 'target' },
  ];
  const size = nodes.length >= 5 ? 36 : 40;
  const via = [...new Set(places.filter(Boolean))].join(' → ');

  return (
    <div className={`rstrip ${hop ? 'is-drawing' : ''} ${searching && !route ? 'is-searching' : ''}`} style={{ ['--hop' as string]: `${hop}ms` }} aria-hidden="true">
      <ol className="rstrip-row" key={key ?? 'probe'}>
        {(route ? nodes : [nodes[0], nodes[nodes.length - 1]]).map((n, i) => (
          <li key={i} className="rstrip-node" style={{ ['--i' as string]: i } as CSSProperties}>
            {i > 0 && <span className={`rstrip-line ${route ? '' : 'is-probe'}`} />}
            <span className="rstrip-dot"><Avatar person={n.p} size={size} tone={n.tone} /></span>
            <span className="rstrip-name">{n.label}</span>
          </li>
        ))}
      </ol>
      <p className="rstrip-sub">{route ? [summary, via].filter(Boolean).join(' · ') : searching ? 'Finding warm routes…' : 'No warm route yet'}</p>
    </div>
  );
}
