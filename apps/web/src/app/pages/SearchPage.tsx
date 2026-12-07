import { useMemo, type KeyboardEvent } from 'react';
import type { PublicProfile } from '../../api/types';
import { useApi, useQuery } from '../../lib/backend';
import { useDebounced, firstName } from '../../lib/hooks';
import { Link, navigate } from '../../lib/router';
import { Avatar, KarmaMark, Spinner } from '../../components/ui';
import { NetworkMap } from '../../components/NetworkMap';
import { useAppData } from '../AppContext';
import { SearchField } from '../Shell';
import { LoadProblem } from '../ErrorNotice';

// Search matches names and headlines, so a role plus a company works ("Partner Tidewater").
const SUGGESTIONS = ['Partner Tidewater', 'Design lead', 'Lumen Health', 'Founder', 'Climate investor'];

/** /app: search plus your network map (ego view). */
export function SearchPage() {
  const { me, relationships, query } = useAppData();
  const people = useMemo(() => relationships.filter((r) => !r.hidden_from_routing).map((r) => r.person), [relationships]);
  return (
    <div className="workspace">
      <div className="mobile-search">
        <SearchField autoFocus />
        {!query.trim() && <Suggestions className="mobile-suggest" />}
      </div>
      <section className="map-area" aria-label="Your network">
        <NetworkMap you={me} background={people} label={`Your network: you and ${people.length} people you have classified`}
          onSelectPerson={(id) => { const p = people.find((x) => x.id === id); if (p) navigate(`/app/p/${p.handle}`); }} />
        <div className="map-caption"><span>Your network · {people.length} people you know. Only you can see this map.</span></div>
        {query.trim() && <div className="mobile-results"><div className="panel-body"><Results /></div></div>}
      </section>
      <aside className="panel" aria-label="Search results">
        <div className="panel-body">{query.trim() ? <Results /> : <EmptySearch />}</div>
      </aside>
    </div>
  );
}

function EmptySearch() {
  return (
    <div className="panel-section">
      <h1 className="t-title">Who would you like to meet?</h1>
      <p className="muted measure">Search for a person, company or role. Pipeline shows warm routes through people you know, and you choose who to ask.</p>
      <Suggestions />
      <p className="small faint">Search reads names and headlines, so a role and a company together work well. <span className="only-lg">Press / to search from anywhere.</span></p>
    </div>
  );
}

function Suggestions({ className = '' }: { className?: string }) {
  const { setQuery } = useAppData();
  return (
    <ul className={`suggest ${className}`} aria-label="Try a search">
      {SUGGESTIONS.map((s) => <li key={s}><button type="button" className="chip" onClick={() => setQuery(s)}>{s}</button></li>)}
    </ul>
  );
}

function Results() {
  const api = useApi();
  const { query } = useAppData();
  const q = useDebounced(query.trim(), 160);
  // people_search takes 2–100 characters (contract §6).
  const ok = q.length >= 2 && q.length <= 100;
  const res = useQuery(ok ? () => api.peopleSearch(q, 20) : null, [q]);
  const list = res.data ?? [];
  const onKey = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const links = [...e.currentTarget.querySelectorAll<HTMLAnchorElement>('a')];
    const i = links.indexOf(document.activeElement as HTMLAnchorElement);
    e.preventDefault();
    if (e.key === 'ArrowUp' && i <= 0) { document.querySelector<HTMLInputElement>('.search input:not([hidden])')?.focus(); return; }
    links[Math.max(0, Math.min(links.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };
  return (
    <div className="panel-section">
      <div className="section-head">
        <h2 className="t-h2">People</h2>
        <span className="small faint" aria-live="polite">{!ok ? '' : res.loading && !res.data ? <Spinner label="Searching" /> : `${list.length} ${list.length === 1 ? 'match' : 'matches'}`}</span>
      </div>
      {!ok && <p className="small faint">Type at least two letters.</p>}
      {res.error && <LoadProblem error={res.error} onRetry={res.reload} what="Search results" />}
      {ok && list.length === 0 && !res.loading && !res.error && (
        <div className="empty">
          <p>No one visible to you matches “{q}”.</p>
          <p className="small faint">Try fewer words, or a role and a company (“Partner Tidewater”). People appear only when they share a community with you or are open to everyone on Pipeline.</p>
        </div>
      )}
      <ul className="rows search-results-list" id="search-results" onKeyDown={onKey}>
        {list.map((p) => <li key={p.id}><PersonRow person={p} /></li>)}
      </ul>
    </div>
  );
}

export function PersonRow({ person, aside }: { person: PublicProfile; aside?: string }) {
  const hint = aside ?? (person.shared_communities[0] ? `Both in ${person.shared_communities[0].name}` : 'Open to everyone');
  return (
    <Link to={`/app/p/${person.handle}`} className="row" data-result="true">
      <Avatar person={person} size={36} />
      <span className="row-main">
        <span className="row-title"><span>{person.display_name}</span><KarmaMark value={person.lifetime_karma} /></span>
        <span className="row-sub">{person.headline ?? `${firstName(person.display_name)} on Pipeline`}</span>
      </span>
      <span className="row-aside">{hint}</span>
    </Link>
  );
}
