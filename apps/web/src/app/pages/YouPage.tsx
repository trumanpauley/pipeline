import { useId, useState } from 'react';
import type { Relationship, Visibility } from '../../api/types';
import { errorText, useApi, useBackend, useMutation, useQuery } from '../../lib/backend';
import { firstName, fmt, relDays } from '../../lib/hooks';
import { navigate } from '../../lib/router';
import { bandLabel } from '../../core/comfort';
import { Avatar, ErrorLine, Icon, KarmaMark, Sheet, Spinner } from '../../components/ui';
import { ComfortDial } from '../../components/ComfortDial';
import { useAppData } from '../AppContext';

export const CONSENT_LABEL: Record<Visibility, string> = { private: 'Only my searches', community: 'My communities', network: 'Anyone on Pipeline' };
const DISCOVER_LABEL: Record<Visibility, string> = { private: 'Hidden', community: 'People in my communities', network: 'Anyone on Pipeline' };

/** /app/you: profile, privacy, karma (balance private, lifetime public) and your private relationships. */
export function YouPage() {
  const api = useApi();
  const { backend } = useBackend();
  const { me, relationships, toast } = useAppData();
  const karma = useQuery(() => api.karmaSummary(), []);
  const [name, setName] = useState(me.display_name);
  const [headline, setHeadline] = useState(me.headline ?? '');
  const [discoverable, setDiscoverable] = useState<Visibility>(me.discoverable);
  const [save, saving, saveErr] = useMutation(api.profileUpsert);
  const [editing, setEditing] = useState<Relationship | null>(null);
  const ids = { name: useId(), headline: useId(), disc: useId() };
  const dirty = name !== me.display_name || headline !== (me.headline ?? '') || discoverable !== me.discoverable;

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head-row">
          <div className="comm-title">
            <Avatar person={me} size={56} tone="you" />
            <div className="page-head">
              <h1 className="t-title">{me.display_name}</h1>
              <p className="muted">@{me.handle} · <KarmaMark value={me.lifetime_karma} /> <span className="small faint">lifetime karma, shown on your profile</span></p>
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-dense" onClick={() => backend.auth.signOut().then(() => navigate('/'))}><Icon name="logout" size={16} /> Sign out</button>
        </div>

        <div className="two-col">
          <div className="section" style={{ gap: 32 }}>
            <section className="section" aria-labelledby="rel-h">
              <div className="section-head">
                <h2 className="t-h2" id="rel-h">Your relationships</h2>
                <span className="small faint"><Icon name="lock" size={12} /> Only you can see these</span>
              </div>
              <p className="small muted measure">How comfortable you’d feel asking each person is private and one-way. Nobody is ever told how you rated them. Choose who may route intros through each relationship.</p>
              {relationships.length === 0 && <p className="empty">You haven’t classified anyone yet. Open someone’s profile from search to start.</p>}
              <ul>{relationships.map((r) => <RelationshipRow key={r.person.id} r={r} onEdit={() => setEditing(r)} />)}</ul>
            </section>
          </div>

          <div className="section you-aside">
            <section className="aside-block" aria-labelledby="karma-h">
              <h2 className="t-h2" id="karma-h">Karma</h2>
              <div className="karma-hero">
                <div>
                  <span className="small faint">Balance <Icon name="lock" size={11} /></span>
                  <span className="karma-num"><Icon name="zap" size={22} />{fmt(karma.data?.balance ?? me.karma_balance)}</span>
                  <span className="small faint">Private to you</span>
                </div>
                <div>
                  <span className="small faint">Lifetime earned</span>
                  <span className="karma-num">{fmt(karma.data?.lifetime_earned ?? me.lifetime_karma)}</span>
                  <span className="small faint">Public on your profile</span>
                </div>
              </div>
              {!!karma.data?.held && <p className="hold-note"><Icon name="clock" size={15} />{karma.data.held} karma held for open requests. Refunded if they don’t happen.</p>}
              {karma.loading && !karma.data && <Spinner />}
              <ul aria-label="Recent karma activity">
                {(karma.data?.recent ?? []).slice(0, 8).map((e) => (
                  <li key={e.id} className="ledger-row">
                    <span><span>{e.label}</span><span className="small faint" style={{ display: 'block' }}>{relDays(e.created_at)}</span></span>
                    <span className={`amt ${e.amount > 0 ? 'pos' : 'neg'}`}>{e.amount > 0 ? '+' : '−'}{fmt(Math.abs(e.amount))}</span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="aside-block" aria-labelledby="profile-h">
              <h2 className="t-h2" id="profile-h">Profile and privacy</h2>
              <form className="section" onSubmit={async (e) => { e.preventDefault(); if (await save(me.handle, name.trim(), headline.trim() || null, discoverable)) toast('Profile saved.'); }}>
                <div className="field"><label htmlFor={ids.name}>Name</label><input id={ids.name} className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></div>
                <div className="field"><label htmlFor={ids.headline}>Headline</label><input id={ids.headline} className="input" value={headline} maxLength={140} onChange={(e) => setHeadline(e.target.value)} placeholder="What you do, in a line" /></div>
                <div className="field">
                  <label htmlFor={ids.disc}>Who can find you</label>
                  <select id={ids.disc} className="input" value={discoverable} onChange={(e) => setDiscoverable(e.target.value as Visibility)}>
                    {(['community', 'network', 'private'] as Visibility[]).map((v) => <option key={v} value={v}>{DISCOVER_LABEL[v]}</option>)}
                  </select>
                  <span className="field-hint">Hidden means nobody can search for you or route to you.</span>
                </div>
                <ErrorLine text={errorText(saveErr)} />
                <button className="btn btn-secondary" disabled={!dirty || saving || !name.trim()}>Save profile</button>
              </form>
            </section>

            {backend.reset && (
              <section className="aside-block">
                <h2 className="t-h2">Local development</h2>
                <p className="small muted">You’re on the in-memory local backend. Everything here is synthetic and lives only in this browser tab.</p>
                <button type="button" className="btn btn-secondary btn-dense" onClick={backend.reset}>Reset synthetic data</button>
              </section>
            )}
          </div>
        </div>
      </div>
      {editing && <ComfortSheet rel={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function RelationshipRow({ r, onEdit }: { r: Relationship; onEdit: () => void }) {
  const api = useApi();
  const { toast } = useAppData();
  const [setConsent, cBusy, cErr] = useMutation(api.relationshipSetConsent);
  const [hide, hBusy, hErr] = useMutation(api.relationshipHide);
  const selId = useId();
  const first = firstName(r.person.display_name);
  return (
    <li className={`rel-row ${r.hidden_from_routing ? 'is-hidden-rel' : ''}`}>
      <Avatar person={r.person} size={36} />
      <div className="row-main">
        <span className="row-title"><span>{r.person.display_name}</span></span>
        <span className="band"><Icon name="lock" size={12} />{bandLabel(r.band)}{r.hidden_from_routing ? ' · hidden from routes' : ''}</span>
      </div>
      <div className="rel-controls">
        <label className="sr-only" htmlFor={selId}>Who can route through your relationship with {first}</label>
        <select id={selId} className="input" style={{ minHeight: 40, width: 'auto', fontSize: 14 }} value={r.route_consent} disabled={cBusy}
          onChange={async (e) => { if (await setConsent(r.person.id, e.target.value as Visibility)) toast(`Updated routing for ${first}.`); }}>
          {(['private', 'community', 'network'] as Visibility[]).map((v) => <option key={v} value={v}>{CONSENT_LABEL[v]}</option>)}
        </select>
        <button type="button" className="btn btn-ghost btn-dense" onClick={onEdit}>Edit comfort</button>
        <button type="button" className="btn btn-ghost btn-dense" disabled={hBusy} aria-pressed={r.hidden_from_routing}
          onClick={async () => { if (await hide(r.person.id, !r.hidden_from_routing)) toast(r.hidden_from_routing ? `${first} is back in your routes.` : `${first} won’t appear in any route.`); }}>
          <Icon name={r.hidden_from_routing ? 'eye' : 'eyeoff'} size={16} />{r.hidden_from_routing ? 'Show' : 'Hide'}
        </button>
      </div>
      {(cErr || hErr) && <ErrorLine text={errorText(cErr ?? hErr)} />}
    </li>
  );
}

function ComfortSheet({ rel, onClose }: { rel: Relationship; onClose: () => void }) {
  const api = useApi();
  const { toast } = useAppData();
  const [v, setV] = useState<number | null>(rel.comfort);
  const [save, busy, err] = useMutation(api.relationshipSet);
  const [remove, rBusy] = useMutation(api.relationshipRemove);
  const first = firstName(rel.person.display_name);
  return (
    <Sheet onClose={onClose}>
      <div className="page-head">
        <h2 className="t-title">How comfortable would you feel asking {first} for help?</h2>
        <p className="small muted"><Icon name="lock" size={12} /> Private and one-way. {first} is never told.</p>
      </div>
      <ComfortDial name={first} value={rel.comfort} onChange={setV} />
      <ErrorLine text={errorText(err)} />
      <div className="actions">
        <button type="button" className="btn btn-primary" disabled={busy || v === null || v === rel.comfort}
          onClick={async () => { if (v !== null && (await save(rel.person.id, v, rel.closeness, rel.route_consent))) { toast('Saved privately.'); onClose(); } }}>Save</button>
        <button type="button" className="btn btn-ghost" disabled={rBusy}
          onClick={async () => { if (window.confirm(`Remove ${first} from your relationships? Routes through ${first} will stop.`) && (await remove(rel.person.id))) { toast(`Removed ${first}.`); onClose(); } }}>Remove</button>
      </div>
    </Sheet>
  );
}
