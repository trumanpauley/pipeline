import { hopStrength, type Route } from '../data/graph';
import { PEOPLE_BY_ID } from '../data/people';
import { introPrice } from '../data/economy';
import { Avatar, Icon } from './bits';
import { KarmaMark } from './KarmaMark';

/** The other routes to the same person: who would introduce you, how strong the path is, and how many introductions it takes. */
export function AltRoutes({ routes, active, onPick, onProfile }: { routes: Route[]; active: number; onPick: (i: number) => void; onProfile: (id: string) => void }) {
  return (
    <ul className="alts" aria-label="Other routes">
      {routes.map((r, i) => {
        if (i === active) return null;
        const mids = r.path.slice(1, -1);
        const s = r.path.slice(1).map((id, k) => hopStrength(r.path[k], id));
        const mean = s.reduce((a, b) => a + b, 0) / s.length;
        return (
          <li key={r.path.join('>')} className="alt">
            <button className="alt-main" onClick={() => onPick(i)} aria-label={`Use route through ${mids.map((m) => PEOPLE_BY_ID[m].name).join(' and ')}`}>
              <span className="alt-who">
                {mids.map((id) => (
                  <span key={id} className="alt-p">
                    <Avatar person={PEOPLE_BY_ID[id]} size={26} />{PEOPLE_BY_ID[id].name}<KarmaMark person={id} />
                  </span>
                ))}
                {i === 0 && <span className="alt-best">Recommended</span>}
              </span>
              <span className="alt-meta">
                <span className="rel-strength" style={{ marginLeft: 0 }} role="img" aria-label={`Connection strength ${mean.toFixed(1)} of 5`}>
                  {[1, 2, 3, 4, 5].map((n) => <i key={n} className={n <= Math.round(mean) ? 'on' : ''} />)}
                </span>
                <span>{mids.length} {mids.length === 1 ? 'introduction' : 'introductions'}</span>
                <span className="alt-price"><Icon name="zap" size={12} /> {introPrice(r.path)}</span>
              </span>
            </button>
            <span className="alt-profiles">
              {mids.map((id) => <button key={id} className="alt-profile" onClick={() => onProfile(id)}>{mids.length > 1 ? `${PEOPLE_BY_ID[id].name.split(' ')[0]}’s profile` : 'View profile'}</button>)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
