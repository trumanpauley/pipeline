import { useState } from 'react';
import { ENT_ROUTES } from '../data/enterprise';
import { hopStrength, type Route } from '../data/graph';
import { introPrice } from '../data/economy';
import { JOHN_ID, PEOPLE_BY_ID } from '../data/people';
import { Avatar, Icon } from './bits';
import { firstName } from './NetworkGraph';
import { Relationships } from './Relationships';

const strengthLabel = (s: number) => (s >= 4.5 ? 'Very strong' : s >= 3.5 ? 'Strong' : s >= 2.5 ? 'Moderate' : 'Light');

/** What to say about a route: scripted history for the demo scenario, otherwise built from the intermediaries' profiles. */
function describe(route: Route, index: number, total: number) {
  const key = route.path.join('>');
  const scripted = ENT_ROUTES.find((r) => r.path.join('>') === key);
  const mids = route.path.slice(1, -1);
  if (scripted) return { history: scripted.history, note: scripted.note };
  return {
    history: mids.map((id) => `${PEOPLE_BY_ID[id].title}, ${PEOPLE_BY_ID[id].org}.`),
    note: index === 0 && total > 1 ? 'Strongest connections with the fewest introductions.' : '',
  };
}

/** Google Maps style route list: each trusted path with who is on it, how strong it is, what it costs, and why. */
export function RoutePanel({ routes, active, onPick, onPerson }: {
  routes: Route[]; active: number; onPick: (i: number) => void; onPerson: (id: string) => void;
}) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div className="rp" role="radiogroup" aria-label="Trusted paths">
      {routes.map((r, i) => {
        const mids = r.path.slice(1, -1);
        const strengths = r.path.slice(1).map((id, k) => hopStrength(r.path[k], id));
        const mean = strengths.reduce((a, b) => a + b, 0) / strengths.length;
        const price = introPrice(r.path);
        const d = describe(r, i, routes.length);
        const on = i === active, expanded = open === i;
        return (
          <div key={r.path.join('>')} className={`rp-card ${on ? 'is-on' : ''}`} style={{ animationDelay: `${i * 90}ms` }}>
            <button className="rp-main" role="radio" aria-checked={on} onClick={() => onPick(i)}>
              <span className="rp-top">
                {i === 0 && routes.length > 1 ? <span className="rp-badge is-best"><Icon name="spark" size={12} /> Recommended</span> : <span className="rp-badge">{routes.length > 1 ? 'Alternative' : 'Trusted path'}</span>}
                <span className="rp-meta">
                  <span>{mids.length} {mids.length === 1 ? 'introduction' : 'introductions'}</span>
                  <b className="rp-price"><Icon name="zap" size={13} /> {price}</b>
                </span>
              </span>
              <span className="rp-chain">
                {r.path.map((id, k) => (
                  <span key={id} className="rp-step">
                    {k > 0 && <Icon name="arrow" size={13} />}
                    <Avatar person={PEOPLE_BY_ID[id]} size={26} />
                    <span>{id === JOHN_ID ? 'You' : firstName(PEOPLE_BY_ID[id].name)}</span>
                  </span>
                ))}
              </span>
              <span className="rp-strength">
                <span className="rp-bars" role="img" aria-label={`Relationship strength ${mean.toFixed(1)} of 5`}>{[1, 2, 3, 4, 5].map((n) => <i key={n} className={n <= Math.round(mean) ? 'on' : ''} />)}</span>
                {strengthLabel(mean)} relationships
              </span>
              {d.history.map((h) => <span key={h} className="rp-line">{h}</span>)}
              {d.note && <span className={`rp-note ${i === 0 ? 'is-best' : ''}`}>{d.note}</span>}
            </button>
            <button className="rp-more" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : i)}>
              {expanded ? 'Hide details' : 'Route details'} <Icon name="arrow" size={12} />
            </button>
            {expanded && (
              <div className="rp-detail fade-up">
                <Relationships path={r.path} onPerson={onPerson} />
                <div className="rp-people">
                  {mids.map((id) => <button key={id} className="chip" onClick={() => onPerson(id)}>View {firstName(PEOPLE_BY_ID[id].name)}’s profile</button>)}
                  <button className="chip" onClick={() => onPerson(r.path[r.path.length - 1])}>View {firstName(PEOPLE_BY_ID[r.path[r.path.length - 1]].name)}’s profile</button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
