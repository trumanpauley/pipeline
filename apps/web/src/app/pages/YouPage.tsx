import { useId, useState } from 'react';
import type { ApiError, Relationship } from '../../api/types';
import { useApi, useBackend, useMutation, useQuery } from '../../lib/backend';
import { firstName, fmt, relDays } from '../../lib/hooks';
import { Link, navigate } from '../../lib/router';
import { bandLabel } from '../../core/comfort';
import { Avatar, ErrorLine, Icon, KarmaMark, Sheet, Spinner } from '../../components/ui';
import { ComfortDial } from '../../components/ComfortDial';
import { useAppData } from '../AppContext';
import { ApiErrorLine } from '../ErrorNotice';
import { errorCopy } from '../errors';
import { CONSENT_LABEL, DISCOVER_LABEL } from '../consent';

/** /app/you: profile, karma (balance private, lifetime public), your relationships, privacy, admin and your data. */
export function YouPage() {
  const api = useApi();
  const { backend } = useBackend();
  const { me, relationships } = useAppData();
  const karma = useQuery(() => api.karmaSummary(), []);
  const orgs = useQuery(() => api.orgListMine(), []);
  const [editing, setEditing] = useState<Relationship | null>(null);
  const [deleting, setDeleting] = useState(false);
  const admin = (orgs.data ?? []).filter((o) => o.my_role !== 'member');
  const k = karma.data;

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
          <div className="section section-gap">
            <section className="section" aria-labelledby="rel-h">
              <div className="section-head">
                <h2 className="t-h2" id="rel-h">People you know</h2>
                <span className="small faint"><Icon name="lock" size={12} /> Only you can see these</span>
              </div>
              <p className="small muted measure">How comfortable you’d feel asking each person is private and one-way. Nobody is ever told how you rated them.</p>
              {relationships.length === 0 && (
                <div className="empty"><p>You haven’t added anyone yet.</p><p className="small faint">Find someone in search or in a community, then choose “I know them”.</p></div>
              )}
              <ul>{relationships.map((r) => <RelationshipRow key={r.person.id} r={r} onEdit={() => setEditing(r)} />)}</ul>
            </section>
          </div>

          <div className="section you-aside">
            <section className="aside-block" aria-labelledby="karma-h">
              <h2 className="t-h2" id="karma-h">Karma</h2>
              <div className="karma-hero">
                <div>
                  <span className="small faint">Balance <Icon name="lock" size={11} /></span>
                  <span className="karma-num"><Icon name="zap" size={22} />{fmt(k?.balance ?? me.karma_balance)}</span>
                  <span className="small faint">Private to you</span>
                </div>
                <div>
                  <span className="small faint">Lifetime earned</span>
                  <span className="karma-num">{fmt(k?.lifetime_earned ?? me.lifetime_karma)}</span>
                  <span className="small faint">Public on your profile</span>
                </div>
              </div>
              {!!k?.held && <p className="hold-note"><Icon name="clock" size={15} />{k.held} karma held for open requests. Refunded in full if they don’t happen.</p>}
              {!!k && k.debt > 0 && (
                <p className="hold-note debt-note"><Icon name="lock" size={15} />After a review, {k.debt} karma is still to be settled. It comes out of future karma you earn before that karma is spendable. Only you can see this.</p>
              )}
              {karma.loading && !k && <Spinner />}
              {karma.error && <ErrorLine text={errorCopy(karma.error)} />}
              <ul aria-label="Recent karma activity">
                {(k?.recent ?? []).slice(0, 6).map((e) => (
                  <li key={e.id} className="ledger-row">
                    <span><span>{e.label}</span><span className="small faint" style={{ display: 'block' }}>{relDays(e.created_at)}</span></span>
                    <span className={`amt ${e.amount > 0 ? 'pos' : 'neg'}`}>{e.amount > 0 ? '+' : '−'}{fmt(Math.abs(e.amount))}</span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="aside-block" aria-labelledby="priv-h">
              <h2 className="t-h2" id="priv-h">Privacy</h2>
              <Link to="/app/privacy" className="row nav-row">
                <Icon name="shield" size={18} />
                <span className="row-main"><span className="row-title"><span>Privacy and consent</span></span><span className="row-sub">Findable by {DISCOVER_LABEL[me.discoverable].toLowerCase()} · who can route through you</span></span>
                <Icon name="chevron" size={16} />
              </Link>
              {admin.map((o) => (
                <Link key={o.id} to={`/app/org/${o.slug}`} className="row nav-row">
                  <Icon name="building" size={18} />
                  <span className="row-main"><span className="row-title"><span>Manage {o.name}</span></span><span className="row-sub">Members, communities, budget and policy</span></span>
                  <Icon name="chevron" size={16} />
                </Link>
              ))}
            </section>

            <ProfileForm />
            <YourData onDelete={() => setDeleting(true)} />

            {backend.reset && (
              <section className="aside-block">
                <h2 className="t-h2">Local development</h2>
                <p className="small muted">You’re on the in-memory local backend. Everything here is synthetic and lives only in this browser tab.</p>
                <div><button type="button" className="btn btn-secondary btn-dense" onClick={backend.reset}>Reset synthetic data</button></div>
              </section>
            )}
          </div>
        </div>
      </div>
      {editing && <ComfortSheet rel={editing} onClose={() => setEditing(null)} />}
      {deleting && <DeleteSheet onClose={() => setDeleting(false)} />}
    </div>
  );
}

function ProfileForm() {
  const api = useApi();
  const { me, toast } = useAppData();
  const [name, setName] = useState(me.display_name);
  const [headline, setHeadline] = useState(me.headline ?? '');
  const [save, saving, saveErr] = useMutation(api.profileUpsert);
  const ids = { name: useId(), headline: useId() };
  const dirty = name !== me.display_name || headline !== (me.headline ?? '');
  return (
    <section className="aside-block" aria-labelledby="profile-h">
      <h2 className="t-h2" id="profile-h">Profile</h2>
      <form className="section" onSubmit={async (e) => { e.preventDefault(); if (await save(me.handle, name.trim(), headline.trim() || null, me.discoverable)) toast('Profile saved.'); }}>
        <div className="field"><label htmlFor={ids.name}>Name</label><input id={ids.name} className="input" value={name} maxLength={80} autoComplete="name" onChange={(e) => setName(e.target.value)} /></div>
        <div className="field">
          <label htmlFor={ids.headline}>Headline</label>
          <input id={ids.headline} className="input" value={headline} maxLength={140} onChange={(e) => setHeadline(e.target.value)} placeholder="What you do, in a line" aria-describedby={`${ids.headline}-h`} />
          <span className="field-hint" id={`${ids.headline}-h`}>Search reads your headline, so people can find you by role and company.</span>
        </div>
        <ApiErrorLine error={saveErr} ctx="profile" />
        <div><button className="btn btn-secondary" disabled={!dirty || saving || !name.trim()}>Save profile</button></div>
      </form>
    </section>
  );
}

function YourData({ onDelete }: { onDelete: () => void }) {
  const api = useApi();
  const { toast } = useAppData();
  const [exp, busy, err] = useMutation(api.accountExport);
  return (
    <section className="aside-block" aria-labelledby="data-h">
      <h2 className="t-h2" id="data-h">Your data</h2>
      <p className="small muted">Download everything Pipeline holds about you, including your own private ratings. Nobody else’s ratings are ever included.</p>
      <div className="actions">
        <button type="button" className="btn btn-secondary btn-dense" disabled={busy} onClick={async () => {
          const r = await exp();
          if (!r) return;
          const url = URL.createObjectURL(new Blob([JSON.stringify(r.value, null, 2)], { type: 'application/json' }));
          const a = document.createElement('a');
          a.href = url; a.download = `pipeline-export-${new Date().toISOString().slice(0, 10)}.json`;
          document.body.appendChild(a); a.click(); a.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          toast('Your data is downloading.');
        }}><Icon name="download" size={16} /> Download my data</button>
        <button type="button" className="btn btn-danger btn-dense" onClick={onDelete}><Icon name="trash" size={16} /> Delete account</button>
      </div>
      <ApiErrorLine error={err} ctx="export" />
    </section>
  );
}

/** Irreversible: typed-handle confirmation, a plain list of what happens, then sign out. */
function DeleteSheet({ onClose }: { onClose: () => void }) {
  const api = useApi();
  const { backend } = useBackend();
  const { me } = useAppData();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<ApiError | null>(null);
  const id = useId();
  const match = typed.trim().toLowerCase() === me.handle;
  return (
    <Sheet onClose={onClose}>
      <div className="page-head">
        <h2 className="t-title">Delete your account?</h2>
        <p className="muted">This can’t be undone.</p>
      </div>
      <ul className="del-list">
        <li>Open intro requests you’re part of close, and any karma they held is refunded.</li>
        <li>Your relationships, ratings, memberships and notifications are deleted, including anyone’s relationship to you.</li>
        <li>Your karma balance is given up. Past intros stay in other people’s history as “Deleted account”.</li>
      </ul>
      <p className="small muted">You can <span className="t-strong">download your data</span> first from Your data.</p>
      <div className="field">
        <label htmlFor={id}>Type your handle, <span className="t-strong">{me.handle}</span>, to confirm</label>
        <input id={id} className="input" autoComplete="off" autoCapitalize="none" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
      </div>
      <ErrorLine text={errorCopy(err, 'delete')} />
      <div className="actions">
        <button type="button" className="btn btn-danger-solid" disabled={!match || busy} onClick={async () => {
          setBusy(true); setErr(null);
          try {
            await api.accountDelete(typed.trim());
            navigate('/', { replace: true });
            await backend.auth.signOut();
          } catch (e) { setErr(e as ApiError); setBusy(false); }
        }}>Delete my account</button>
        <button type="button" className="btn btn-ghost" onClick={onClose}>Keep my account</button>
      </div>
    </Sheet>
  );
}

function RelationshipRow({ r, onEdit }: { r: Relationship; onEdit: () => void }) {
  return (
    <li className={`rel-row ${r.hidden_from_routing ? 'is-hidden-rel' : ''}`}>
      <Avatar person={r.person} size={36} />
      <div className="row-main">
        <span className="row-title"><span>{r.person.display_name}</span></span>
        <span className="band"><Icon name="lock" size={12} />{bandLabel(r.band)} · {r.hidden_from_routing ? 'hidden from routes' : `routes: ${CONSENT_LABEL[r.route_consent].toLowerCase()}`}</span>
      </div>
      <button type="button" className="btn btn-ghost btn-dense" onClick={onEdit} aria-label={`Edit comfort with ${r.person.display_name}`}>Edit</button>
    </li>
  );
}

function ComfortSheet({ rel, onClose }: { rel: Relationship; onClose: () => void }) {
  const api = useApi();
  const { toast } = useAppData();
  const [v, setV] = useState<number | null>(rel.comfort);
  const [save, busy, err] = useMutation(api.relationshipSet);
  const [remove, rBusy, rErr] = useMutation(api.relationshipRemove);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const first = firstName(rel.person.display_name);
  return (
    <Sheet onClose={onClose}>
      <div className="page-head">
        <h2 className="t-title">How comfortable would you feel asking {first} for help?</h2>
        <p className="small muted"><Icon name="lock" size={12} /> Private and one-way. {first} is never told.</p>
      </div>
      <ComfortDial name={first} value={rel.comfort} onChange={setV} />
      <p className="small faint">Saving keeps who may route through you and {first} as it is (“{CONSENT_LABEL[rel.route_consent]}”). <Link to="/app/privacy" className="link" onClick={onClose}>Change consent</Link></p>
      <ApiErrorLine error={err ?? rErr} />
      {confirmRemove ? (
        <div className="confirm-inline" role="group" aria-label="Confirm removal">
          <p className="small">Remove {first}? Routes through {first} stop straight away.</p>
          <div className="actions">
            <button type="button" className="btn btn-danger" disabled={rBusy} onClick={async () => { if (await remove(rel.person.id)) { toast(`Removed ${first}.`); onClose(); } }}>Remove {first}</button>
            <button type="button" className="btn btn-ghost" onClick={() => setConfirmRemove(false)}>Keep</button>
          </div>
        </div>
      ) : (
        <div className="actions">
          {/* P1: comfort edits send no consent (null keeps the current value). */}
          <button type="button" className="btn btn-primary" disabled={busy || v === null || v === rel.comfort}
            onClick={async () => { if (v !== null && (await save(rel.person.id, v, rel.closeness, null))) { toast('Saved privately.'); onClose(); } }}>Save</button>
          <button type="button" className="btn btn-ghost" onClick={() => setConfirmRemove(true)}>Remove</button>
        </div>
      )}
    </Sheet>
  );
}
