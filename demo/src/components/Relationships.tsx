import { ENT_RELATIONSHIPS } from '../data/enterprise';
import { BOND_LABEL, PEOPLE_BY_ID, JOHN_ID } from '../data/people';
import { tie } from '../data/graph';
import { sharedPipelines } from '../data/graph';
import { Avatar } from './bits';
import { firstName, pipeLabel } from './NetworkGraph';

const key = (a: string, b: string) => ENT_RELATIONSHIPS[`${a}|${b}`] ?? ENT_RELATIONSHIPS[`${b}|${a}`];
const STRENGTH = ['', 'Light tie', 'Acquainted', 'Good working tie', 'Strong tie', 'Very strong tie'];

/** How each pair on a found route knows each other, and how strong the tie is. Enterprise demo only. */
export function Relationships({ path, onPerson }: { path: string[]; onPerson: (id: string) => void }) {
  return (
    <ol className="rels" aria-label="How you are connected">
      {path.slice(0, -1).map((a, i) => {
        const b = path[i + 1];
        const info = key(a, b);
        const strength = info?.strength ?? tie(a, b);
        const A = PEOPLE_BY_ID[a], B = PEOPLE_BY_ID[b];
        const shared = sharedPipelines(a, b).map(pipeLabel).slice(0, 2).join(' · ');
        return (
          <li key={a + b} className="rel" style={{ animationDelay: `${i * 140}ms` }}>
            <div className="rel-who">
              <button className="rel-name" onClick={() => a !== JOHN_ID && onPerson(a)} disabled={a === JOHN_ID}>
                <Avatar person={A} size={24} />{a === JOHN_ID ? 'You' : firstName(A.name)}
              </button>
              <span className="rel-arrow" aria-hidden>→</span>
              <button className="rel-name" onClick={() => i < path.length - 2 && onPerson(b)} disabled={i === path.length - 2}>
                <Avatar person={B} size={24} />{firstName(B.name)}
              </button>
              <span className="rel-strength" role="img" aria-label={`Connection strength ${strength} of 5`}>
                {[1, 2, 3, 4, 5].map((n) => <i key={n} className={n <= strength ? 'on' : ''} />)}
              </span>
            </div>
            <p className="fine">{info?.how ?? `Connected through ${shared || 'your network'}.`}</p>
            <p className="rel-meta fine">{STRENGTH[strength] ?? BOND_LABEL[strength]}{shared ? ` · ${shared}` : ''}</p>
          </li>
        );
      })}
    </ol>
  );
}
