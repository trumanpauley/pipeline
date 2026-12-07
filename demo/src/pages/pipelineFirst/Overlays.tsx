import { ENTERPRISE, MODE, type DemoMode } from '../../lib/mode';
import { SCRIPTED_QUERY } from '../../data/enterprise';
import { RouteOptions } from '../../components/RouteOptions';
import { Relationships } from '../../components/Relationships';
import { useEffect, useMemo, useState } from 'react';
import { Avatar, Glyph, Icon, Sheet } from '../../components/bits';
import { KarmaMark } from '../../components/KarmaMark';
import { ComfortSheet } from '../../components/ComfortSheet';
import { ProfileSheet } from './ProfileSheet';
import { CtaLabel, IntroStatusCard, MembershipSwitch, Reassure, useCanAfford } from '../../components/IntroEconomy';
import { IntroSheet } from '../../components/IntroSheet';
import { InfoTip } from '../../components/Hint';
import { NetworkGraph } from '../../components/NetworkGraph';
import { JOHN_ID, PEOPLE, PEOPLE_BY_ID, subtitle } from '../../data/people';
import { OPPORTUNITIES, PIPELINES, PIPELINES_BY_ID, memberCount, membersOf } from '../../data/pipelines';
import { explainRoute } from '../../data/explain';
import { mutualCount, routesTo, sharedPipelines } from '../../data/graph';
import { activeRouteKey, askFor, middleOf, pickRouteOptions, pipeLabel, routeKey, type RoutePick } from '../../data/routeOptions';
import { useStore } from '../../lib/store';
import { useTour } from '../../lib/tour';
import { navigate } from '../../lib/router';

const first = (n: string) => n.replace(/^(Dr\.|Prof\.)\s+/, '').split(' ')[0];

/** What differs between the two demos in the route panel. */
const ROUTE_PANEL: Record<DemoMode, {
  /** Show how each pair on the active route knows each other (the enterprise relationship cards). */
  hopDetails: boolean;
  /** The note shown when a private comfort update changes the recommended route. */
  recalculated: (who: string) => string;
}> = {
  university: {
    hopDetails: false,
    recalculated: (who) => `Route updated: ${who} is now your best way in.`,
  },
  enterprise: {
    hopDetails: true,
    recalculated: (who) => `Route recalculated: ${who} is now your strongest match.`,
  },
};
const PANEL = ROUTE_PANEL[MODE];

export function SearchOverlay({
  onClose, onPerson, initialQuery = '',
}: { onClose: () => void; onPerson: (id: string, via?: string | null) => void; initialQuery?: string }) {
  const [q, setQ] = useState('');
  const [target, setTarget] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const { joined, comfort, requests } = useStore();
  const tour = useTour();
  const [why, setWhy] = useState(false);
  const [rating, setRating] = useState<string | null>(null);
  const [introFor, setIntroFor] = useState<{ via: string[]; mode: 'intro' | 'message' } | null>(null);
  const [foundKey, setFoundKey] = useState<string | null>(null);
  const [pick, setPick] = useState<RoutePick | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [fading, setFading] = useState(false);
  // Profiles open on top of the search, so the route is still here when you come back.
  const [viewing, setViewing] = useState<string | null>(null);
  // The comfort ratings the routes are ranked with. While a profile or rating sheet covers the map, new ratings wait,
  // then the routes are recalculated in view (fade out, then the discovery animation replays).
  const [applied, setApplied] = useState(comfort);
  const [recalc, setRecalc] = useState<string | null>(null);
  const term = q.trim().toLowerCase();

  // The tour can open Search with a query already typed out.
  useEffect(() => {
    if (!initialQuery) return;
    let i = 0;
    const id = window.setInterval(() => { i++; setQ(initialQuery.slice(0, i)); if (i >= initialQuery.length) window.clearInterval(id); }, 90);
    return () => window.clearInterval(id);
  }, [initialQuery]);

  const people = useMemo(() => {
    if (!term) return [];
    // Every meaningful word must appear somewhere on the profile (so a full sentence like a job title at a company works).
    const ABBR: Record<string, string> = { cfo: 'chief financial officer', cro: 'chief revenue officer', cto: 'chief technology officer', ciso: 'chief information security officer', ceo: 'chief executive officer' };
    const words = term.split(/\s+/).filter((w) => !['at', 'of', 'the', 'and', 'in', 'for', 'a', 'an', 'to'].includes(w)).map((w) => (ENTERPRISE ? ABBR[w] ?? w : w));
    const hit = (p: (typeof PEOPLE)[number]) => {
      const text = [p.name, p.title, p.org, p.education, ...p.interests, ...p.experience.map((e) => e.org + ' ' + e.title)].join(' ').toLowerCase();
      return text.includes(term) || ((words.length > 1 || words[0] !== term) && words.every((w) => text.includes(w)));
    };
    const needsIntro = (p: (typeof PEOPLE)[number]) => (p.bond === 0 && routesTo(p.id).length > 0 ? 0 : 1);
    return PEOPLE.filter((p) => p.id !== JOHN_ID && hit(p))
      .sort((a, b) =>
        Number(b.name.toLowerCase().startsWith(term)) - Number(a.name.toLowerCase().startsWith(term))
        || needsIntro(a) - needsIntro(b) || b.bond - a.bond || mutualCount(b.id) - mutualCount(a.id))
      .slice(0, 12);
  }, [term]);
  const pipes = term ? PIPELINES.filter((p) => p.name.toLowerCase().includes(term)) : [];
  const opps = useMemo(() => !term ? [] : OPPORTUNITIES.filter((o) =>
    [o.title, o.org, o.type, o.text].join(' ').toLowerCase().includes(term)).slice(0, 4), [term]);
  const suggestions = ENTERPRISE
    ? [SCRIPTED_QUERY, 'Meridian Financial', 'Financial services executives', 'Enterprise financial software buyers']
    : ['Goldman Sachs', 'Google', 'SpaceX', 'RedBird', 'Venture capital'];

  // Each new search lights up the best route to its top result.
  const defaultId = people[0]?.id ?? opps[0]?.by ?? null;
  useEffect(() => { setTarget(defaultId); setSelected(defaultId); }, [defaultId]);
  useEffect(() => { setWhy(false); setPick(null); setPreview(null); setRecalc(null); }, [target]);

  const routes = useMemo(() => (target ? routesTo(target, applied) : []), [target, applied]);
  // The recommendation plus up to two alternates through different people, all visible at once.
  const options = useMemo(() => pickRouteOptions(routes), [routes]);
  const covered = !!viewing || !!rating;
  useEffect(() => {
    if (covered || applied === comfort) return;
    const before = target ? routesTo(target, applied)[0] : undefined;
    const after = target ? routesTo(target, comfort)[0] : undefined;
    const changed = !!before && !!after && before.path.join('>') !== after.path.join('>');
    setFading(changed);
    const t = window.setTimeout(() => {
      setApplied(comfort); setFading(false);
      const who = after ? middleOf(after.path).map((m) => first(PEOPLE_BY_ID[m].name)).join(' and ') || 'Messaging directly' : '';
      setRecalc(changed && after ? PANEL.recalculated(who) : null);
    }, changed ? 320 : 0);
    return () => { window.clearTimeout(t); setFading(false); };
  }, [covered, comfort, applied, target]);

  // The active route: the visitor's pick while the ranking stands, otherwise the recommendation.
  const activeKey = activeRouteKey(options, pick);
  const route = options.find((o) => routeKey(o) === activeKey);
  const pickRoute = (key: string) => {
    if (!options.length) return;
    setPick({ key, top: routeKey(options[0]) });
    setRecalc(null);
  };
  const reasons = useMemo(() => explainRoute(route ? [route] : [], applied), [route, applied]);
  const sel = selected ? PEOPLE_BY_ID[selected] : null;
  const onPath = !!(route && selected && route.path.includes(selected));

  const pickPerson = (id: string) => { if (id === selected && id === target) return onPerson(id); setTarget(id); setSelected(id); };
  // "Connection found!" lands once the routes have finished drawing; choosing between them does not replay it.
  const revealKey = target && options.length ? `${target}:${options.map(routeKey).join('|')}` : null;
  const found = !!revealKey && foundKey === revealKey;
  const ask = route ? askFor(route) : null;
  const chain = route ? middleOf(route.path) : [];
  const price = ask?.price ?? 0;
  const afford = useCanAfford(price);
  const latest = target ? requests.find((r) => r.target === target && r.kind === (chain.length ? 'intro' : 'message')) : undefined;
  const reopen = !latest || latest.status === 'declined' || latest.status === 'expired';
  const canRequest = chain.length > 0 && reopen;
  const canMessage = !!route && chain.length === 0 && reopen;
  const tName = target ? first(PEOPLE_BY_ID[target].name) : '';
  const onTarget = !!route && selected === target;

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Search">
      <div className="overlay-bar">
        <Icon name="search" />
        <input autoFocus className="overlay-input" placeholder="Search people, companies, industries" value={q}
          onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        <InfoTip id="search" />
        <button className="link" onClick={onClose}>Close</button>
      </div>
      <div className={`search-body ${target ? 'has-target' : ''}`}>
        <div className="search-results">
          {found && <MembershipSwitch />}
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
                <button key={p.id} className="result" onClick={() => { onClose(); navigate(joined.includes(p.id) ? `/pipelines/${p.id}` : '/'); }}>
                  <span className="result-glyph" style={{ background: `linear-gradient(135deg, hsl(${p.hue[0]} 55% 40%), hsl(${p.hue[1]} 55% 24%))` }}><Glyph kind={p.kind} size={22} /></span>
                  <span><strong>{p.name}</strong><span className="fine">{memberCount(p).toLocaleString('en-US')} {ENTERPRISE ? 'members' : 'people'}{joined.includes(p.id) ? '' : ' · not joined'}</span></span>
                </button>
              ))}
            </section>
          )}
          {people.length > 0 && (
            <section className="stack-s">
              <p className="eyebrow">People</p>
              {people.map((p) => (
                <button key={p.id} className={`result ${p.id === target ? 'is-sel' : ''}`} onClick={() => pickPerson(p.id)} aria-pressed={p.id === target}>
                  <Avatar person={p} size={40} />
                  <span><span className="namerow"><strong>{p.name}</strong><KarmaMark person={p.id} /></span><span className="fine">{subtitle(p)}</span></span>
                  <span className="fine result-meta">{p.bond > 0 ? 'Direct connection' : `${mutualCount(p.id)} mutual`}</span>
                </button>
              ))}
            </section>
          )}
          {opps.length > 0 && (
            <section className="stack-s">
              <p className="eyebrow">Opportunities</p>
              {opps.map((o) => (
                <button key={o.id} className="result" onClick={() => pickPerson(o.by)}>
                  <span className="result-glyph opp-ico"><Icon name="briefcase" size={20} /></span>
                  <span><strong>{o.title}</strong><span className="fine">{o.org} · via {first(PEOPLE_BY_ID[o.by].name)}</span></span>
                </button>
              ))}
            </section>
          )}
          {term && !people.length && !pipes.length && !opps.length && <p className="muted">No matches in this fictional network.</p>}
        </div>

        <div className={`search-map ${fading ? 'is-fading' : ''}`}>
          <NetworkGraph target={target} routes={options} active={activeKey} preview={preview} selected={selected} onSelect={(id) => { setSelected(id); }}
            onRevealed={() => { setFoundKey(revealKey); tour.emit('routeRevealed'); }} />
        </div>

        <div className="route-panel">
          {!target || !sel ? (
            <p className="route-idle"><Icon name="network" size={16} /> Your network. Search a person, company, or industry and a route lights up.</p>
          ) : (
            <>
              <div className="route-who">
                <Avatar person={sel} size={38} />
                <span><span className="namerow"><strong>{sel.name}</strong><KarmaMark person={sel.id} /></span><span className="fine">{subtitle(sel)}</span></span>
              </div>
              {onTarget && (found
                ? (
                  <div className="found" key={revealKey} role="status">
                    <span className="found-ico"><Icon name="spark" size={16} /></span>
                    <strong>Connection found!</strong>
                    <span className="fine">{options.length > 1 ? `${options.length} routes to ${tName}` : route!.path.length === 2 ? 'You are directly connected' : `${chain.length} ${chain.length === 1 ? 'introduction' : 'introductions'} away`}</span>
                  </div>
                )
                : <p className="finding"><Icon name="search" size={14} /> Searching your network <em>Free</em></p>)}
              {recalc && found && onTarget && <p className="recalc" role="status"><Icon name="spark" size={14} /> {recalc}</p>}
              {onTarget && found && (
                <section className="route-choose" aria-labelledby="ropts-title">
                  <h3 className="ropts-title" id="ropts-title">{options.length > 1 ? 'Choose a route' : 'Your route'}</h3>
                  <RouteOptions routes={options} active={activeKey} onPick={pickRoute} onPreview={setPreview} label={`Routes to ${tName}`} />
                  <p className="sr-only" aria-live="polite">{route && `Selected: ${chain.length ? `through ${chain.map((m) => PEOPLE_BY_ID[m].name).join(' and ')}` : 'direct message'}.`}</p>
                </section>
              )}
              {onTarget && found && (
                <div className="cta-block fade-up">
                  {latest && <IntroStatusCard id={latest.id} compact />}
                  {canRequest && (
                    <>
                      <button className="btn btn-primary cta" data-tour="intro-cta" disabled={!afford} onClick={() => setIntroFor({ via: chain, mode: 'intro' })}>
                        <CtaLabel label="Request introduction" price={price} />
                      </button>
                      <Reassure price={price} />
                    </>
                  )}
                  {canMessage && (
                    <>
                      <button className="btn btn-primary cta" disabled={!afford} onClick={() => setIntroFor({ via: [target!], mode: 'message' })}>
                        <CtaLabel label="Send message" price={price} />
                      </button>
                      <Reassure price={price} kind="message" />
                    </>
                  )}
                </div>
              )}
              {PANEL.hopDetails && onTarget && found && route!.path.length > 2 && (
                <Relationships key={activeKey} path={route!.path} onPerson={(id) => setViewing(id)} />
              )}
              {onTarget && found && (
                <>
                  <button className="why-btn" onClick={() => setWhy((w) => !w)} aria-expanded={why}>
                    <Icon name="help" size={14} /> Why this route?
                  </button>
                  {why && (
                    <ul className="why-list fade-up">
                      {reasons.map((r) => <li key={r}>{r}</li>)}
                    </ul>
                  )}
                </>
              )}
              {selected !== target && onPath && <p className="route-path"><Icon name="route" size={15} /> Can introduce you to {tName}</p>}
              {selected !== target && !onPath && selected !== JOHN_ID && <p className="route-path"><Icon name="users" size={15} /> {sharedPipelines(JOHN_ID, selected!).map(pipeLabel).slice(0, 2).join(', ') || 'In your wider network'}</p>}
              <div className="row route-actions">
                {selected !== target && onPath && (
                  <button className="btn btn-primary compact" onClick={() => onPerson(target, selected)}>Ask {first(sel.name)} to introduce you</button>
                )}
                {selected !== target && !onPath && selected !== JOHN_ID && (
                  <button className="btn btn-primary compact" onClick={() => { setTarget(selected); }}>Show route</button>
                )}
                {selected !== JOHN_ID && <button className="btn btn-secondary compact" onClick={() => onPerson(sel.id)}>View profile</button>}
              </div>
              {selected !== JOHN_ID && (
                <button className="priv-link" onClick={() => setRating(selected)}>
                  <Icon name="lock" size={13} /> Your private comfort with {first(sel.name)}
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {introFor && target && <IntroSheet target={target} via={introFor.via} mode={introFor.mode} onClose={() => setIntroFor(null)} />}
      {viewing && <ProfileSheet key={viewing} id={viewing} onClose={() => setViewing(null)} />}
      {rating && <ComfortSheet id={rating} onClose={() => { setRating(null); setSelected(target); }} />}
    </div>
  );
}

export function NoticesSheet({ onClose, onPerson }: { onClose: () => void; onPerson: (id: string) => void }) {
  const { notices } = useStore();
  return (
    <Sheet onClose={onClose}>
      <h2 className="title">Notifications <InfoTip id="notices" /></h2>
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
      <h2 className="title">Discover Pipelines <InfoTip id="discover" /></h2>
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
                <span className="fine">{memberCount(p).toLocaleString('en-US')} {ENTERPRISE ? 'members' : 'people'} · {known} direct connection{known === 1 ? '' : 's'}{mutual ? ` · ${mutual} one intro away` : ''}</span></span>
              <button className={`chip ${isIn ? '' : 'solid'}`} onClick={() => join(p.id)} disabled={isIn}>{isIn ? 'Joined' : 'Join'}</button>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
