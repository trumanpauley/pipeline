import { useMemo, useState } from 'react';
import { Avatar, Glyph, Icon, Sheet } from '../../components/bits';
import { JOHN_ID, PEOPLE, PEOPLE_BY_ID, subtitle } from '../../data/people';
import { PIPELINES, PIPELINES_BY_ID, membersOf } from '../../data/pipelines';
import { mutualCount } from '../../data/graph';
import { useStore } from '../../lib/store';
import { navigate } from '../../lib/router';

export function SearchOverlay({ onClose, onPerson }: { onClose: () => void; onPerson: (id: string) => void }) {
  const [q, setQ] = useState('');
  const { joined } = useStore();
  const term = q.trim().toLowerCase();

  const people = useMemo(() => {
    if (!term) return [];
    return PEOPLE.filter((p) => p.id !== JOHN_ID).filter((p) =>
      [p.name, p.title, p.org, p.education, ...p.interests, ...p.experience.map((e) => e.org + ' ' + e.title)]
        .join(' ').toLowerCase().includes(term))
      .sort((a, b) => b.bond - a.bond || mutualCount(b.id) - mutualCount(a.id))
      .slice(0, 12);
  }, [term]);
  const pipes = term ? PIPELINES.filter((p) => p.name.toLowerCase().includes(term)) : [];
  const suggestions = ['Goldman Sachs', 'Google', 'SpaceX', 'RedBird', 'Venture capital'];

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Search">
      <div className="overlay-bar">
        <Icon name="search" />
        <input autoFocus className="overlay-input" placeholder="Search people, companies, Pipelines" value={q}
          onChange={(e) => setQ(e.target.value)} />
        <button className="link" onClick={onClose}>Close</button>
      </div>
      <div className="overlay-body">
        {!term && (
          <div className="stack-s">
            <p className="eyebrow">Try</p>
            <div className="chips">{suggestions.map((s) => <button key={s} className="chip" onClick={() => setQ(s)}>{s}</button>)}</div>
            <p className="fine" style={{ marginTop: 8 }}>Search spans every Pipeline you are in, plus people one introduction away.</p>
          </div>
        )}
        {pipes.length > 0 && (
          <section className="stack-s">
            <p className="eyebrow">Pipelines</p>
            {pipes.map((p) => (
              <button key={p.id} className="result" onClick={() => { onClose(); navigate(joined.includes(p.id) ? `/pipeline-first/${p.id}` : '/pipeline-first'); }}>
                <span className="result-glyph" style={{ background: `linear-gradient(135deg, hsl(${p.hue[0]} 55% 40%), hsl(${p.hue[1]} 55% 24%))` }}><Glyph kind={p.kind} size={22} /></span>
                <span><strong>{p.name}</strong><span className="fine">{membersOf(p.id).length} people{joined.includes(p.id) ? '' : ' · not joined'}</span></span>
              </button>
            ))}
          </section>
        )}
        {people.length > 0 && (
          <section className="stack-s">
            <p className="eyebrow">People</p>
            {people.map((p) => (
              <button key={p.id} className="result" onClick={() => onPerson(p.id)}>
                <Avatar person={p} size={40} />
                <span><strong>{p.name}</strong><span className="fine">{subtitle(p)}</span></span>
                <span className="fine result-meta">{p.bond > 0 ? 'In your network' : `${mutualCount(p.id)} mutual`}</span>
              </button>
            ))}
          </section>
        )}
        {term && !people.length && !pipes.length && <p className="muted">No matches in this fictional network.</p>}
      </div>
    </div>
  );
}

export function NoticesSheet({ onClose, onPerson }: { onClose: () => void; onPerson: (id: string) => void }) {
  const { notices } = useStore();
  return (
    <Sheet onClose={onClose}>
      <h2 className="title">Notifications</h2>
      <ul className="notices">
        {notices.map((n) => {
          const person = n.person ? PEOPLE_BY_ID[n.person] : null;
          return (
            <li key={n.id}>
              <button className="notice" onClick={() => person && onPerson(person.id)}>
                {person && <Avatar person={person} size={36} />}
                <span><span className="notice-text">{n.text}</span>
                  <span className="fine">{n.ago === 'now' ? 'Just now' : `${n.ago} ago`}{n.pipeline ? ` · ${PIPELINES_BY_ID[n.pipeline].name}` : ''}</span></span>
              </button>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}

export function DiscoverSheet({ onClose }: { onClose: () => void }) {
  const { joined, join } = useStore();
  const options = PIPELINES.filter((p) => !p.mine);
  return (
    <Sheet onClose={onClose}>
      <h2 className="title">Discover Pipelines</h2>
      <p className="muted">Communities connected to the people you already know.</p>
      <ul className="discover">
        {options.map((p) => {
          const members = membersOf(p.id);
          const known = members.filter((m) => m.bond > 0).length;
          const mutual = members.filter((m) => m.bond === 0 && mutualCount(m.id) > 0).length;
          const isIn = joined.includes(p.id);
          return (
            <li key={p.id} className="discover-row">
              <span className="result-glyph" style={{ background: `linear-gradient(135deg, hsl(${p.hue[0]} 55% 40%), hsl(${p.hue[1]} 55% 24%))` }}><Glyph kind={p.kind} size={22} /></span>
              <span className="grow"><strong>{p.name}</strong>
                <span className="fine">{members.length} people · {known} you know{mutual ? ` · ${mutual} one intro away` : ''}</span></span>
              <button className={`chip ${isIn ? '' : 'solid'}`} onClick={() => join(p.id)} disabled={isIn}>{isIn ? 'Joined' : 'Join'}</button>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
