import { useState } from 'react';
import type { ApiError, Relationship, Visibility } from '../../api/types';
import { useApi, useBackend, useMutation } from '../../lib/backend';
import { firstName } from '../../lib/hooks';
import { Link } from '../../lib/router';
import { bandLabel } from '../../core/comfort';
import { Avatar, Icon, Segmented, Toggle } from '../../components/ui';
import { useAppData } from '../AppContext';
import { ApiErrorLine } from '../ErrorNotice';
import { CONSENT_ALWAYS, CONSENT_LABEL, CONSENT_LEVELS, DISCOVER_LABEL } from '../consent';
import { hueFor } from '../hues';

/**
 * /app/privacy: consent management. Who can find you, which communities may route through you, and,
 * per relationship, who may be routed through it. Revoking takes effect immediately (contract §7).
 */
export function PrivacyPage() {
  const { me, communities, relationships } = useAppData();
  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head">
          <Link to="/app/you" className="back"><Icon name="back" size={16} /> You</Link>
          <h1 className="t-title">Privacy and consent</h1>
          <p className="muted measure">You decide who can find you and who can be routed through the people you know. Changes apply straight away: new searches stop using anything you turn off, and a request that hasn’t reached that step yet closes with a full refund.</p>
        </div>

        <div className="two-col">
          <div className="section section-gap">
            <RelationshipConsent relationships={relationships} />
          </div>
          <div className="section you-aside aside-after">
            <section className="aside-block" aria-labelledby="levels-h">
              <h2 className="t-h2" id="levels-h">What each level means</h2>
              <dl className="levels">
                {CONSENT_LEVELS.map((l) => (<div key={l.value}><dt>{l.label}</dt><dd>{l.explain}</dd></div>))}
              </dl>
              <p className="small faint"><Icon name="lock" size={12} /> {CONSENT_ALWAYS}</p>
            </section>
            <Discoverable key={me.discoverable} />
            <section className="aside-block" aria-labelledby="comm-consent-h">
              <h2 className="t-h2" id="comm-consent-h">Communities</h2>
              <p className="small muted">Turn a community off to stop being suggested as a go-between for its members. You can still search and ask there.</p>
              {communities.length === 0 && <p className="small faint">You haven’t joined a community yet. <Link to="/app/c" className="link">Browse communities</Link></p>}
              <ul className="rows">{communities.map((c) => <li key={c.id}><CommunityConsent id={c.id} name={c.name} slug={c.slug} status={c.my_status} routable={c.my_routable ?? true} /></li>)}</ul>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}

function Discoverable() {
  const api = useApi();
  const { me, toast } = useAppData();
  const [v, setV] = useState<Visibility>(me.discoverable);
  const [save, busy, err] = useMutation(api.profileUpsert);
  return (
    <section className="aside-block" aria-labelledby="disc-h">
      <h2 className="t-h2" id="disc-h">Who can find you</h2>
      <Segmented label="Who can find you" value={v} size="sm" onChange={async (next) => {
        setV(next);
        if (await save(me.handle, me.display_name, me.headline, next)) toast(next === 'private' ? 'Hidden. Nobody can search for you or route to you now.' : `Now findable by ${DISCOVER_LABEL[next].toLowerCase()}.`);
        else setV(me.discoverable);
      }} options={(['community', 'network', 'private'] as Visibility[]).map((x) => ({ value: x, label: x === 'private' ? 'Nobody' : x === 'community' ? 'My communities' : 'Anyone' }))} />
      <span className="field-hint">{v === 'private' ? 'Hidden: nobody can search for you or route to you.' : v === 'community' ? 'People who share a community with you can find you and ask for an intro.' : 'Anyone signed in to Pipeline can find you.'}{busy ? ' Saving…' : ''}</span>
      <ApiErrorLine error={err} ctx="consent" />
    </section>
  );
}

function CommunityConsent({ id, name, slug, status, routable }: { id: string; name: string; slug: string; status: string | null; routable: boolean }) {
  const api = useApi();
  const { toast } = useAppData();
  const [on, setOn] = useState(routable);
  const [set, , err] = useMutation(api.communitySetRoutable);
  if (status !== 'active') {
    return <div className="row row-static"><span className="hue" style={{ ['--hue' as string]: hueFor(slug) }} aria-hidden="true" /><span className="row-main"><span className="row-title"><span>{name}</span></span><span className="row-sub">Requested · settings open once you’re in</span></span></div>;
  }
  return (
    <div className="consent-comm">
      <Toggle checked={on} label={name} hint={on ? 'Members can be routed through you' : 'You won’t be suggested as a go-between here'}
        onChange={async (v) => { setOn(v); if (await set(id, v)) toast(v ? `You can be part of routes in ${name}.` : `Turned off for ${name}. It applies to new searches straight away.`); else setOn(!v); }} />
      <ApiErrorLine error={err} ctx="consent" />
    </div>
  );
}

function RelationshipConsent({ relationships }: { relationships: Relationship[] }) {
  const api = useApi();
  const { invalidate } = useBackend();
  const { toast } = useAppData();
  const [bulk, setBulk] = useState<Visibility | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<ApiError | null>(null);
  const changing = bulk ? relationships.filter((r) => r.route_consent !== bulk).length : 0;

  const applyBulk = async () => {
    if (!bulk) return;
    setBusy(true); setErr(null);
    try {
      for (const r of relationships) if (r.route_consent !== bulk) await api.relationshipSetConsent(r.person.id, bulk);
      toast(`All your relationships are now “${CONSENT_LABEL[bulk]}”.`);
      setBulk(null);
    } catch (e) {
      setErr(e as ApiError);
    } finally {
      setBusy(false);
      invalidate();
    }
  };

  return (
    <section className="section" aria-labelledby="rel-consent-h">
      <div className="section-head">
        <h2 className="t-h2" id="rel-consent-h">Your relationships</h2>
        <span className="small faint">{relationships.length} people</span>
      </div>
      <p className="small muted measure">For each person you know, choose who may be routed through that relationship. How comfortable you feel asking them stays private either way.</p>
      {relationships.length > 1 && (
        <div className="bulk">
          <span className="small t-strong">Set everyone to</span>
          <Segmented size="sm" label="Set every relationship to" value={bulk ?? ('' as Visibility)} onChange={setBulk}
            options={CONSENT_LEVELS.map((l) => ({ value: l.value, label: l.label }))} />
          {bulk && (
            <span className="bulk-confirm">
              <span className="small muted">{changing ? `Changes ${changing} ${changing === 1 ? 'relationship' : 'relationships'}.` : 'Already set for everyone.'}</span>
              <button type="button" className="btn btn-accent btn-dense" disabled={busy || !changing} onClick={applyBulk}>Apply</button>
              <button type="button" className="btn btn-ghost btn-dense" disabled={busy} onClick={() => setBulk(null)}>Cancel</button>
            </span>
          )}
        </div>
      )}
      <ApiErrorLine error={err} ctx="consent" />
      {relationships.length === 0 && (
        <div className="empty"><p>You haven’t added anyone you know yet.</p><p className="small faint">Find someone in search or a community and choose “I know them”.</p></div>
      )}
      <ul className="consent-list">{relationships.map((r) => <ConsentRow key={r.person.id} r={r} />)}</ul>
    </section>
  );
}

function ConsentRow({ r }: { r: Relationship }) {
  const api = useApi();
  const { toast } = useAppData();
  const [setConsent, cBusy, cErr] = useMutation(api.relationshipSetConsent);
  const [hide, hBusy, hErr] = useMutation(api.relationshipHide);
  const first = firstName(r.person.display_name);
  return (
    <li className={`consent-row ${r.hidden_from_routing ? 'is-hidden-rel' : ''}`}>
      <Avatar person={r.person} size={36} />
      <div className="row-main">
        <span className="row-title"><span>{r.person.display_name}</span></span>
        <span className="band"><Icon name="lock" size={12} />{bandLabel(r.band)}{r.hidden_from_routing ? ' · hidden from all routes' : ''}</span>
      </div>
      <div className="consent-controls">
        <Segmented size="sm" label={`Who may be routed through you and ${first}`} value={r.route_consent}
          onChange={async (v) => { if (v !== r.route_consent && (await setConsent(r.person.id, v))) toast(v === 'private' ? `Only you now. New routes stop going through ${first} right away.` : `Routing through ${first}: ${CONSENT_LABEL[v]}.`); }}
          options={CONSENT_LEVELS.map((l) => ({ value: l.value, label: l.short }))} />
        <button type="button" className="btn btn-ghost btn-dense" disabled={hBusy || cBusy} aria-pressed={r.hidden_from_routing}
          onClick={async () => { if (await hide(r.person.id, !r.hidden_from_routing)) toast(r.hidden_from_routing ? `${first} is back in your routes.` : `${first} won’t appear in any route, including yours.`); }}>
          <Icon name={r.hidden_from_routing ? 'eye' : 'eyeoff'} size={16} />{r.hidden_from_routing ? 'Unhide' : 'Hide'}
        </button>
      </div>
      <ApiErrorLine error={cErr ?? hErr} ctx="consent" />
    </li>
  );
}
