import { useRef, type KeyboardEvent } from 'react';
import type { Route } from '../data/graph';
import { JOHN_ID, PEOPLE_BY_ID } from '../data/people';
import { askFor, middleOf, routeKey, routeThrough } from '../data/routeOptions';
import { Avatar } from './bits';
import { Price } from './IntroEconomy';
import { firstName } from './NetworkGraph';

/**
 * The route options, Maps style: the recommendation and up to two alternates, all visible at once.
 * A radio group: arrows move the choice, the chosen route lights up in the graph, and hovering or
 * focusing an option previews it there. Each option says who is asked, what it runs through, how many
 * introductions it takes and what it costs. No strength or comfort numbers, ever (DESIGN.md §7).
 */
export function RouteOptions({ routes, active, onPick, onPreview, label }: {
  routes: Route[];
  active: string | null;
  onPick: (key: string) => void;
  onPreview: (key: string | null) => void;
  label: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const keys = routes.map(routeKey);
  const at = Math.max(0, keys.indexOf(active ?? ''));
  // Every option's hop strip gets the width of the longest one, so names and reasons line up in a column.
  const widest = Math.max(0, ...routes.map((r) => middleOf(r.path).length));

  const onKey = (e: KeyboardEvent, i: number) => {
    const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    const jump = e.key === 'Home' ? 0 : e.key === 'End' ? keys.length - 1 : null;
    if (!step && jump === null) return;
    e.preventDefault();
    const next = jump ?? (i + step + keys.length) % keys.length;
    onPick(keys[next]);
    refs.current[next]?.focus();
  };

  return (
    <div className="ropts" role="radiogroup" aria-label={label} onMouseLeave={() => onPreview(null)}
      style={{ ['--hop-w' as string]: `${26 + 36 * widest}px` }}>
      {routes.map((r, i) => {
        const key = keys[i];
        const on = i === at;
        const mids = middleOf(r.path);
        const target = r.path[r.path.length - 1];
        const ask = askFor(r);
        const through = routeThrough(r.path);
        const who = mids.length ? mids.map((id) => firstName(PEOPLE_BY_ID[id].name)).join(', ') : 'Direct';
        const count = mids.length ? `${mids.length} ${mids.length === 1 ? 'introduction' : 'introductions'}` : 'Message directly';
        const short = mids.length ? `${mids.length} ${mids.length === 1 ? 'intro' : 'intros'}` : 'Message';
        const spoken = `${i === 0 ? 'Recommended. ' : ''}${mids.length ? `Through ${mids.map((id) => PEOPLE_BY_ID[id].name).join(', then ')}` : `Direct to ${PEOPLE_BY_ID[target].name}`}`
          + `${through.length ? `, via ${through.join(' and ')}` : ''}. ${count}, ${ask.price} karma.`;
        return (
          <button key={key} ref={(el) => { refs.current[i] = el; }} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1}
            className={`ropt ${on ? 'is-on' : ''}`} aria-label={spoken} style={{ animationDelay: `${i * 70}ms` }}
            onClick={() => onPick(key)} onKeyDown={(e) => onKey(e, i)}
            onMouseEnter={() => onPreview(key)} onFocus={() => onPreview(key)} onBlur={() => onPreview(null)}>
            <span className="ropt-hops" aria-hidden="true">
              <i className="ropt-end" title={PEOPLE_BY_ID[JOHN_ID].name} />
              {mids.map((id) => (
                <span key={id} className="ropt-hop"><i className="ropt-line" /><Avatar person={PEOPLE_BY_ID[id]} size={26} /></span>
              ))}
              <i className="ropt-line" />
              <i className="ropt-end is-target" />
            </span>
            <span className="ropt-body">
              <span className="ropt-who">
                <strong>{who}</strong>
                {i === 0 && <span className="ropt-rec">Recommended</span>}
              </span>
              <span className="ropt-why">{[short, ...through].join(' · ')}</span>
            </span>
            <span className="ropt-price"><Price price={ask.price} inline /></span>
          </button>
        );
      })}
    </div>
  );
}
