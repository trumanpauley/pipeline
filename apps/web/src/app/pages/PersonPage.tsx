import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { ApiError, PublicProfile, Relationship, Route } from '../../api/types';
import { useApi, useMutation, useQuery } from '../../lib/backend';
import { firstName, useDebounced, useMedia } from '../../lib/hooks';
import { Link, navigate } from '../../lib/router';
import { bandLabel, bandOf } from '../../core/comfort';
import { Avatar, Icon, KarmaMark, Spinner } from '../../components/ui';
import { NetworkMap } from '../../components/NetworkMap';
import { RouteStrip } from '../../components/RouteStrip';
import { ComfortDial } from '../../components/ComfortDial';
import { useAppData } from '../AppContext';
import { IntroComposer } from '../IntroComposer';
import { KnowSheet } from '../KnowSheet';
import { ApiErrorLine } from '../ErrorNotice';
import { errorCopy, useSessionGuard } from '../errors';
import { LIKELY, firstAsk, isDirect, ownComfortPhrase, priceText, routeSentence, routeWhy, routesAnnouncement } from '../routeText';

/**
 * /app/p/:handle — the person, the routes to them, and the intro composer.
 * Tablet and desktop: the map stays visible beside the panel. Phone: a compact route strip on top and
 * the panel as an in-page sheet below it (no modal: nothing here needs to interrupt).
 */
export function PersonPage({ handle }: { handle: string }) {
  const api = useApi();
  const { me, relationships } = useAppData();
  const wide = useMedia('(min-width: 700px)');
  const person = useQuery(() => api.profileGet(handle), [handle]);
  const target = person.data;
  useSessionGuard(person.error);

  // Comfort what-if: overrides for the caller's own first-hop edges. Debounced; nothing is saved.
  const [whatIf, setWhatIf] = useState<{ person: string; value: number } | null>(null);
  const overrides = useDebounced(whatIf ? { [whatIf.person]: whatIf.value } : null, 220);
  const overrideKey = overrides ? JSON.stringify(overrides) : '';
  const routes = useQuery(target && target.id !== me.id ? () => api.routesFind(target.id, overrides, 5) : null, [target?.id, overrideKey]);
  const list = useMemo(() => routes.data ?? [], [routes.data]);
  const searching = !!target && routes.loading && !routes.data;

  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [knowing, setKnowing] = useState(false);
  const active = list.find((r) => r.id === selected) ?? list[0] ?? null;
  useEffect(() => { if (selected && list.length && !list.some((r) => r.id === selected)) setSelected(null); }, [list, selected]);

  // Announce routes found and recalculated (DESIGN §9), once per distinct result.
  const [announce, setAnnounce] = useState('');
  const lastIds = useRef<string | null>(null);
  useEffect(() => {
    if (!target || !routes.data) return;
    const ids = routes.data.map((r) => r.id).join(',');
    if (ids === lastIds.current) return;
    const again = lastIds.current !== null;
    lastIds.current = ids;
    setAnnounce(routesAnnouncement(routes.data, target, again));
  }, [routes.data, target]);

  const background = useMemo(() => relationships.filter((r) => !r.hidden_from_routing).map((r) => r.person), [relationships]);
  const direct = target ? relationships.find((r) => r.person.id === target.id) : undefined;
  // An unsaved what-if: the composer saves it before sending, because the server only honours saved comfort.
  const whatIfRel = whatIf ? relationships.find((r) => r.person.id === whatIf.person) : undefined;
  const pending = whatIf && whatIfRel && whatIf.value !== whatIfRel.comfort ? { rel: whatIfRel, value: whatIf.value } : null;

  if (person.error) {
    return <div className="center-fill"><div className="empty"><h1 className="t-h2">We couldn’t find that person</h1><p>They may not be visible to you.</p><Link to="/app" className="link">Back to search</Link></div></div>;
  }

  const panel = target ? (
    composing && active
      ? <IntroComposer route={active} target={target} me={me} onBack={() => { setComposing(false); routes.reload(); }} pendingComfort={pending} />
      : <PersonDetail target={target} routes={list} loading={searching} error={routes.error} onRetry={routes.reload}
          active={active} onSelect={setSelected} onHover={setHover} direct={direct} onAsk={() => setComposing(true)} onKnow={() => setKnowing(true)}
          whatIf={whatIf} setWhatIf={setWhatIf} relationships={relationships} previewing={!!pending} isMe={target.id === me.id} />
  ) : <div className="center-fill"><Spinner /></div>;

  const live = <p className="sr-only" role="status" aria-live="polite">{announce}</p>;
  const know = knowing && target && <KnowSheet person={target} existing={direct} onClose={() => setKnowing(false)} />;
  const summary = active ? `${active.recommended ? 'Recommended' : isDirect(active) ? 'Direct' : `${active.intermediaries} intros away`} · ${LIKELY[active.likelihood_band].label}` : undefined;

  if (!wide) {
    return (
      <div className="person-m">
        <section className="strip-area" aria-label={active && target ? `Selected route: ${routeSentence(active, target)}` : 'Route'}>
          <div className="map-grid" aria-hidden="true" />
          {target && target.id !== me.id && <RouteStrip you={me} target={target} route={active} searching={searching} summary={summary} />}
        </section>
        <div className="sheet-inline">
          <span className="sheet-grab" aria-hidden="true" />
          <Link to="/app" className="icon-btn sheet-close" label="Close, back to search"><Icon name="x" /></Link>
          {panel}
        </div>
        {live}{know}
      </div>
    );
  }

  return (
    <div className="workspace">
      <section className="map-area" aria-label="Routes on the map">
        {target && (
          <NetworkMap you={me} target={target} routes={list} selectedRouteId={active?.id ?? null} hoverRouteId={hover} background={background} searching={searching}
            onSelectRoute={setSelected} onSelectPerson={(id) => { const p = background.find((x) => x.id === id); if (p) navigate(`/app/p/${p.handle}`); }}
            label={active ? `Map. Selected route: ${routeSentence(active, target)}` : `Map of your network and ${target.display_name}`} />
        )}
        <div className="map-caption">
          {searching && <span className="map-status"><Spinner label="Finding routes" /> Finding warm routes…</span>}
          {target && list.length > 0 && <div className="map-legend"><span><i />Selected route</span><span><i className="alt" />Alternates</span></div>}
        </div>
      </section>
      <aside className="panel" aria-label={target ? `${target.display_name} and routes` : 'Person'}><div className="panel-body">{panel}</div></aside>
      {live}{know}
    </div>
  );
}

function PersonDetail({ target, routes, loading, error, onRetry, active, onSelect, onHover, direct, onAsk, onKnow, whatIf, setWhatIf, relationships, previewing, isMe }: {
  target: PublicProfile; routes: Route[]; loading: boolean; error: ApiError | null; onRetry: () => void; active: Route | null;
  onSelect: (id: string) => void; onHover: (id: string | null) => void; direct?: Relationship; onAsk: () => void; onKnow: () => void;
  whatIf: { person: string; value: number } | null; setWhatIf: (v: { person: string; value: number } | null) => void;
  relationships: Relationship[]; previewing: boolean; isMe: boolean;
}) {
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? routes : routes.slice(0, 3);
  const first = firstName(target.display_name);
  const hop = active ? firstAsk(active, target) : undefined;
  // Keep the what-if person stable even if dragging their comfort below the floor removes their route.
  const whatIfPerson = whatIf ? relationships.find((r) => r.person.id === whatIf.person) : hop ? relationships.find((r) => r.person.id === hop.id) : undefined;
  useSessionGuard(error);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key) || !active) return;
    e.preventDefault();
    const i = visible.findIndex((r) => r.id === active.id);
    const n = visible[(i + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : visible.length - 1)) % visible.length];
    onSelect(n.id);
    (e.currentTarget.querySelector(`[data-route="${n.id}"]`) as HTMLElement | null)?.focus();
  };

  return (
    <>
      <Link to="/app" className="back only-md"><Icon name="back" size={16} /> Search</Link>
      <header className="person-head">
        <Avatar person={target} size={52} tone="target" />
        <div className="grow">
          <h1 id="person-name">{target.display_name}</h1>
          {target.headline && <p className="muted">{target.headline}</p>}
          <p className="person-meta">
            <KarmaMark value={target.lifetime_karma} /><span className="faint">lifetime karma earned</span>
          </p>
          {target.shared_communities.length > 0 && <p className="small faint">Both in {target.shared_communities.map((c) => c.name).join(', ')}</p>}
        </div>
      </header>
      {!isMe && (direct
        ? <p className="know-line"><Icon name="lock" size={13} /><span>You know {first} · {bandLabel(bandOf(direct.comfort))}</span><button type="button" className="link small" onClick={onKnow}>Edit</button></p>
        : <button type="button" className="btn btn-secondary btn-dense know-btn" onClick={onKnow}><Icon name="userplus" size={16} /> I know {first}</button>)}

      {isMe ? <p className="muted">This is you. Search for someone else to see routes.</p> : (
        <section className="panel-section" aria-labelledby="routes-h">
          <div className="section-head">
            <h2 className="t-h2" id="routes-h">Routes to {first}</h2>
            {previewing && <span className="preview-tag">Preview</span>}
          </div>
          {direct && !loading && routes.length > 0 && !routes.some(isDirect) && <p className="small muted">You know {first}, but that connection is hidden from routing, so these go through other people.</p>}
          {loading && <RouteSkeleton />}
          {error && error.code !== 'not_authenticated' && (
            <div className="empty" role="alert"><p>{errorCopy(error, 'route')}</p><div><button type="button" className="btn btn-secondary btn-dense" onClick={onRetry}>Try again</button></div></div>
          )}
          {!loading && !error && routes.length === 0 && (
            <div className="empty">
              <p>No warm route to {first} yet.</p>
              <p className="small faint">Routes appear when people you know agree to be part of them. Adding the people you know, and joining the communities you share, opens new ones.</p>
              <div className="actions"><Link to="/app/c" className="btn btn-secondary btn-dense">Browse communities</Link></div>
            </div>
          )}
          <div className="routes" role="radiogroup" aria-label={`Routes to ${target.display_name}`} onKeyDown={onKey}>
            {visible.map((r) => (
              <RouteOption key={r.id} route={r} target={target} checked={active?.id === r.id} onSelect={() => onSelect(r.id)} onHover={onHover} />
            ))}
          </div>
          {routes.length > 3 && (
            <button type="button" className="btn btn-ghost btn-dense" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Show fewer routes' : `Show ${routes.length - 3} more ${routes.length - 3 === 1 ? 'route' : 'routes'}`}</button>
          )}
          {active && (
            <div className="ask-bar">
              <button type="button" className="btn btn-primary btn-block" onClick={onAsk}>
                {isDirect(active) ? `Ask ${first} directly` : `Ask ${firstName(firstAsk(active, target).display_name)} for an intro`} <span className="btn-sub">· {priceText(active)}</span>
              </button>
            </div>
          )}
        </section>
      )}

      {!isMe && whatIfPerson && (
        <WhatIf rel={whatIfPerson} value={whatIf?.person === whatIfPerson.person.id ? whatIf.value : null}
          onPreview={(v) => setWhatIf({ person: whatIfPerson.person.id, value: v })} onReset={() => setWhatIf(null)} />
      )}
    </>
  );
}

function RouteSkeleton() {
  return (
    <div className="routes" aria-hidden="true">
      {[0, 1].map((n) => <div key={n} className="route route-skel"><span /><span /><span /></div>)}
    </div>
  );
}

function RouteOption({ route, target, checked, onSelect, onHover }: {
  route: Route; target: PublicProfile; checked: boolean; onSelect: () => void; onHover: (id: string | null) => void;
}) {
  const likely = LIKELY[route.likelihood_band];
  const covered = route.funding_options.find((o) => o.account === 'organization' && o.covers >= route.price && o.covers > 0);
  const mine = ownComfortPhrase(route);
  return (
    <button type="button" role="radio" aria-checked={checked} tabIndex={checked ? 0 : -1} data-route={route.id} className="route"
      aria-label={routeSentence(route, target)} onClick={onSelect} onMouseEnter={() => onHover(route.id)} onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(route.id)} onBlur={() => onHover(null)}>
      <span className="route-top">
        <span className="route-tag">{route.recommended ? 'Recommended' : isDirect(route) ? 'Direct' : `${route.intermediaries} ${route.intermediaries === 1 ? 'intro' : 'intros'} away`}</span>
        <span className="likely"><b aria-hidden="true">{[1, 2, 3].map((n) => <i key={n} className={n <= likely.bars ? 'on' : ''} />)}</b><span className="small">{likely.label}</span></span>
      </span>
      <span className="chain">
        {isDirect(route)
          ? <><Avatar person={target} size={26} tone="target" /><span className="chain-names">{firstName(target.display_name)}, directly</span></>
          : <>
            {route.people.map((p, i) => (
              <span key={p.id} className="chain">{i > 0 && <span className="link-line" />}<Avatar person={p} size={26} /></span>
            ))}
            <span className="chain-names">{route.people.map((p) => firstName(p.display_name)).join(' → ')}</span>
          </>}
      </span>
      <span className="route-why">{routeWhy(route, target)}</span>
      <span className="route-foot">
        <span>{mine ? `${mine} · ` : ''}{route.price === 0 ? 'No karma needed' : covered ? covered.label : 'From your karma'}</span>
        <span className="price">{route.price === 0 ? 'Free' : <><Icon name="zap" size={13} />{route.price}</>}</span>
      </span>
    </button>
  );
}

function WhatIf({ rel, value, onPreview, onReset }: { rel: Relationship; value: number | null; onPreview: (v: number) => void; onReset: () => void }) {
  const api = useApi();
  const { toast } = useAppData();
  const [save, busy, error] = useMutation(api.relationshipSet);
  const first = firstName(rel.person.display_name);
  const current = value ?? rel.comfort;
  const changed = value !== null && value !== rel.comfort;
  return (
    <section className="panel-section" aria-labelledby="whatif-h">
      <div className="section-head">
        <h2 className="t-h2" id="whatif-h">What if?</h2>
        {changed ? <span className="preview-tag">Not saved</span> : <span className="small faint"><Icon name="lock" size={12} /> Private</span>}
      </div>
      <div className="whatif">
        <ComfortDial compact name={first} value={current} onChange={onPreview} />
        <div className="whatif-side">
          <p className="small"><span className="t-strong">How comfortable would you feel asking {first}?</span></p>
          <p className="small muted">Saved: {bandLabel(bandOf(rel.comfort))}. Drag to see how the routes change. Nothing is saved until you press Save.</p>
          <div className="whatif-actions">
            {/* P1: saving comfort never changes who may route through this relationship. */}
            <button type="button" className="btn btn-accent btn-dense" disabled={!changed || busy}
              onClick={async () => { if (value === null) return; const r = await save(rel.person.id, value, rel.closeness, null); if (r) { onReset(); toast(`Saved. Only you can see how you rated ${first}.`); } }}>Save</button>
            <button type="button" className="btn btn-ghost btn-dense" disabled={!changed} onClick={onReset}>Reset</button>
          </div>
        </div>
      </div>
      <ApiErrorLine error={error} />
    </section>
  );
}
