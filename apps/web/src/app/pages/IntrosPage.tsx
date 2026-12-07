import { useId, useState } from 'react';
import type { IntroRequest } from '../../api/types';
import { errorText, useApi, useMutation, useQuery } from '../../lib/backend';
import { firstName, newKey, relDays, useMedia } from '../../lib/hooks';
import { Link } from '../../lib/router';
import { Avatar, ErrorLine, Icon, KarmaMark, Segmented, Sheet, Spinner } from '../../components/ui';
import { useAppData } from '../AppContext';
import { StatusTimeline } from '../StatusTimeline';

/** /app/intros: requests waiting on you (as an intermediary or the target) and the ones you sent. */
export function IntrosPage() {
  const api = useApi();
  const { inbox } = useAppData();
  const sent = useQuery(() => api.introSent(), []);
  const [tab, setTab] = useState<'received' | 'sent'>('received');
  const [openId, setOpenId] = useState<string | null>(null);
  const wide = useMedia('(min-width: 1024px)');
  const list = tab === 'received' ? inbox : sent.data ?? [];
  const selected = list.find((i) => i.id === openId) ?? (wide ? list[0] : undefined);

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head-row">
          <div className="page-head">
            <h1 className="t-title">Intros</h1>
            <p className="muted">Requests waiting on you, and the ones you’ve sent.</p>
          </div>
          <Segmented label="Show" value={tab} onChange={(v) => { setTab(v); setOpenId(null); }}
            options={[{ value: 'received', label: `Received${inbox.length ? ` · ${inbox.length}` : ''}` }, { value: 'sent', label: 'Sent' }]} />
        </div>
        <div className="intros-layout">
          <section aria-label={tab === 'received' ? 'Received requests' : 'Sent requests'}>
            {tab === 'sent' && sent.loading && !sent.data && <Spinner />}
            {list.length === 0 && !(tab === 'sent' && sent.loading) && (
              <div className="empty">
                <p>{tab === 'received' ? 'Nothing waiting on you.' : 'You haven’t asked for an intro yet.'}</p>
                {tab === 'sent' && <Link to="/app" className="link">Search for someone</Link>}
              </div>
            )}
            <ul className="rows">
              {list.map((i) => (
                <li key={i.id}>
                  <button type="button" className={`row ${selected?.id === i.id && wide ? 'is-active' : ''}`} onClick={() => setOpenId(i.id)} aria-current={selected?.id === i.id && wide ? 'true' : undefined}>
                    <Avatar person={i.role === 'requester' ? i.target : i.requester} size={36} tone={i.role === 'requester' ? 'target' : 'default'} />
                    <span className="row-main">
                      <span className="row-title"><span>{rowTitle(i)}</span></span>
                      <span className="row-sub">{rowSub(i)}</span>
                    </span>
                    <span className="row-aside"><StatusWord i={i} /></span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          {wide && selected && (
            <aside className="intros-detail detail-card" aria-label="Request details"><IntroDetail key={selected.id} intro={selected} /></aside>
          )}
        </div>
      </div>
      {!wide && openId && selected && <Sheet onClose={() => setOpenId(null)}><IntroDetail intro={selected} /></Sheet>}
    </div>
  );
}

const rowTitle = (i: IntroRequest) => i.role === 'requester' ? `To ${i.target.display_name}` : i.role === 'target' ? `${i.requester.display_name} would like to meet you` : `${i.requester.display_name} → ${i.target.display_name}`;
const rowSub = (i: IntroRequest) => i.role === 'intermediary' && i.position
  ? `You’re ${i.position.hop} of ${i.position.of} · expires ${relDays(i.expires_at)}`
  : i.role === 'target' ? i.message : `Sent ${relDays(i.created_at)}`;

function StatusWord({ i }: { i: IntroRequest }) {
  const map: Record<string, [string, string]> = {
    pending: [i.role === 'requester' ? 'Sent' : 'Waiting on you', 'warm'],
    forwarded: [i.role === 'requester' ? 'On its way' : 'Waiting on you', i.role === 'requester' ? 'accent' : 'warm'],
    accepted: [i.role === 'target' ? 'Confirm when introduced' : 'Accepted', i.role === 'target' ? 'warm' : 'accent'],
    completed: ['Introduced', 'good'],
    declined: ['Not available right now', 'quiet'],
    expired: ['Expired', 'quiet'],
    cancelled: ['Cancelled', 'quiet'],
    disputed: ['Under review', 'quiet'],
  };
  const [label, tone] = map[i.status];
  return <span className={`status status-${tone}`}>{label}</span>;
}

/** What each party may see and do (contract D10). Nothing here ever shows ratings or the rest of the route. */
function IntroDetail({ intro: i }: { intro: IntroRequest }) {
  const api = useApi();
  const { toast } = useAppData();
  const [note, setNote] = useState('');
  const noteId = useId();
  const [forward, fBusy, fErr] = useMutation(api.introForward);
  const [decline, dBusy, dErr] = useMutation(api.introDecline);
  const [accept, aBusy, aErr] = useMutation(api.introAccept);
  const [confirm, cBusy, cErr] = useMutation(api.introConfirm);
  const [cancel, xBusy, xErr] = useMutation(api.introCancel);
  const [confirmKey] = useState(() => newKey('confirm'));
  const busy = fBusy || dBusy || aBusy || cBusy || xBusy;
  const err = errorText(fErr ?? dErr ?? aErr ?? cErr ?? xErr);
  const req = firstName(i.requester.display_name);
  const open = i.status === 'pending' || i.status === 'forwarded' || i.status === 'accepted';

  if (i.role === 'intermediary') {
    const next = i.next_person;
    const nextIsTarget = next?.id === i.target.id;
    return (
      <div className="intro-detail">
        <div className="page-head">
          <h2 className="t-title">{req} would like to meet {firstName(i.target.display_name)}</h2>
          <p className="small muted">{i.position ? `You’re ${i.position.hop} of ${i.position.of} in this introduction` : 'You’re part of this introduction'} · expires {relDays(i.expires_at)}</p>
        </div>
        <PeoplePair a={i.requester} b={i.target} />
        <div className="section"><h3 className="micro">Message from {req}</h3><p className="message">{i.message}</p></div>
        <div className="section">
          <h3 className="micro">Why you</h3>
          <div className="reasons">{i.reasons.map((r) => <span key={r} className="chip">{r}</span>)}</div>
        </div>
        {open && next && (
          <>
            <div className="field">
              <label htmlFor={noteId}>Private note (optional)</label>
              <textarea id={noteId} className="input" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} aria-describedby={`${noteId}-hint`} />
              <span className="field-hint" id={`${noteId}-hint`}>Kept in Pipeline’s records only. {firstName(next.display_name)} and {req} don’t see it.</span>
            </div>
            <div className="actions">
              <button type="button" className="btn btn-primary" disabled={busy} onClick={async () => { if (await forward(i.id, note.trim() || null)) toast(nextIsTarget ? `Introduced ${req} to ${firstName(next.display_name)}. You’ll earn karma once it’s confirmed.` : `Passed to ${firstName(next.display_name)}.`); }}>
                {nextIsTarget ? `Introduce ${req} to ${firstName(next.display_name)}` : `Pass it on to ${firstName(next.display_name)}`}
              </button>
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={async () => { if (await decline(i.id)) toast('Declined. Nobody is told it was you.'); }}>Not this time</button>
            </div>
            <p className="hold-note"><Icon name="eyeoff" size={15} />If you decline, {req} only sees “not available right now” and gets the karma back. Nobody is told who declined.</p>
          </>
        )}
        {i.status === 'expired' && <DisputeForm intro={i} prompt="The target agreed but never confirmed? Tell us" />}
        <ErrorLine text={err} />
      </div>
    );
  }

  if (i.role === 'target') {
    return (
      <div className="intro-detail">
        <div className="page-head">
          <h2 className="t-title">{req} would like to meet you</h2>
          <p className="small muted">{i.status === 'completed' ? 'Introduced' : `Expires ${relDays(i.expires_at)}`}</p>
        </div>
        <PersonLine p={i.requester} />
        <div className="section"><h3 className="micro">Message</h3><p className="message">{i.message}</p></div>
        {i.reasons.length > 0 && <div className="section"><h3 className="micro">How you’re connected</h3><div className="reasons">{i.reasons.map((r) => <span key={r} className="chip">{r}</span>)}</div></div>}
        {(i.status === 'pending' || i.status === 'forwarded') && (
          <>
            <div className="actions">
              <button type="button" className="btn btn-primary" disabled={busy} onClick={async () => { if (await accept(i.id)) toast(`You’re open to meeting ${req}.`); }}>Happy to be introduced</button>
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={async () => { if (await decline(i.id)) toast('Declined quietly.'); }}>Not this time</button>
            </div>
            <p className="hold-note"><Icon name="eyeoff" size={15} />Declining is quiet: {req} sees “not available right now”.</p>
          </>
        )}
        {i.status === 'accepted' && (
          <>
            <p className="muted">Once you’ve actually been introduced, confirm it. That’s what pays the people who helped.</p>
            <button type="button" className="btn btn-primary btn-block" disabled={busy} onClick={async () => { if (await confirm(i.id, confirmKey)) toast('Confirmed. Thank you for closing the loop.'); }}>
              <Icon name="check" size={16} /> We’ve been introduced
            </button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={async () => { if (await decline(i.id)) toast('Declined quietly.'); }}>I’ve changed my mind</button>
            <p className="hold-note"><Icon name="eyeoff" size={15} />Changing your mind is quiet too: {req} sees “not available right now”.</p>
          </>
        )}
        {i.status === 'completed' && <p className="status status-good">Introduced {i.resolved_at ? relDays(i.resolved_at) : ''}</p>}
        <ErrorLine text={err} />
      </div>
    );
  }

  return (
    <div className="intro-detail">
      <div className="page-head">
        <h2 className="t-title">Intro to {i.target.display_name}</h2>
        {i.target.headline && <p className="small muted">{i.target.headline}</p>}
      </div>
      <StatusTimeline intro={i} />
      <div className="section"><h3 className="micro">Your message</h3><p className="message">{i.message}</p></div>
      {i.price > 0 && (
        <dl className="kv">
          <dt>Karma</dt><dd><span className="price"><Icon name="zap" size={13} />{i.price}</span> {i.status === 'completed' ? 'paid' : i.status === 'disputed' ? 'under review' : open ? 'held' : 'refunded'}</dd>
        </dl>
      )}
      {i.status === 'pending' && (i.position?.hop ?? 1) === 1 && (
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={async () => { if (await cancel(i.id)) toast(i.price > 0 ? `Cancelled. ${i.price} karma refunded.` : 'Cancelled.'); }}>Cancel request</button>
      )}
      {i.status === 'completed' && <DisputeForm intro={i} prompt="Report a problem with this intro" />}
      <ErrorLine text={err} />
    </div>
  );
}

/**
 * Disputes (contract v0.2): the requester may report a completed intro; an intermediary may report an
 * expiry after the target had accepted. One per intro, within the dispute window; staff review it.
 */
function DisputeForm({ intro: i, prompt }: { intro: IntroRequest; prompt: string }) {
  const api = useApi();
  const { toast } = useAppData();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const reasonId = useId();
  const [dispute, busy, err] = useMutation(api.introDispute);
  const text = err?.code === 'duplicate_request' ? 'This intro has already been reported.'
    : err?.code === 'invalid_state' ? 'It’s too late to report this one.'
    : err?.code === 'forbidden' ? 'This one can’t be reported from your side.' : errorText(err);
  if (!open) return <button type="button" className="link small" onClick={() => setOpen(true)}>{prompt}</button>;
  return (
    <form className="stack" style={{ display: 'flex', flexDirection: 'column', gap: 12 }} onSubmit={async (e) => { e.preventDefault(); if (await dispute(i.id, reason.trim())) { setOpen(false); toast('Thanks. Pipeline staff will review it.'); } }}>
      <div className="field"><label htmlFor={reasonId}>What went wrong?</label><textarea id={reasonId} className="input" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      <div className="actions"><button className="btn btn-secondary" disabled={busy || !reason.trim()}>Send to Pipeline</button><button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>Cancel</button></div>
      <ErrorLine text={text} />
    </form>
  );
}

function PersonLine({ p }: { p: IntroRequest['requester'] }) {
  return (
    <Link to={`/app/p/${p.handle}`} className="row">
      <Avatar person={p} size={40} />
      <span className="row-main">
        <span className="row-title"><span>{p.display_name}</span><KarmaMark value={p.lifetime_karma} /></span>
        <span className="row-sub">{p.headline}</span>
      </span>
      <Icon name="chevron" size={16} />
    </Link>
  );
}

function PeoplePair({ a, b }: { a: IntroRequest['requester']; b: IntroRequest['target'] }) {
  return (
    <div className="rows">
      <PersonLine p={a} />
      <PersonLine p={b} />
    </div>
  );
}
