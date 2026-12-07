import { useEffect, useId, useState } from 'react';
import type { IntroRequest } from '../../api/types';
import { useApi, useMutation, useQuery } from '../../lib/backend';
import { firstName, newKey, relDays, useMedia } from '../../lib/hooks';
import { Link, navigate } from '../../lib/router';
import { Avatar, Icon, KarmaMark, Segmented, Sheet, Spinner } from '../../components/ui';
import { useAppData } from '../AppContext';
import { StatusTimeline } from '../StatusTimeline';
import { ApiErrorLine, LoadProblem } from '../ErrorNotice';
import { errorCopy } from '../errors';
import { placesOf } from '../routeText';

/** Hop-reason chips: non-place reasons as given, then each shared place once (org and community of the same name merge). */
const whyChips = (reasons: readonly string[]) =>
  [...reasons.filter((r) => !/^both (in|at) /i.test(r)), ...placesOf(reasons).map((pl) => `Both in ${pl}`)];

type Tab = 'received' | 'sent' | 'history';

/**
 * /app/intros (and /app/intros/:id): requests waiting on you, the ones you sent, and the history of
 * every intro you took part in, in any role (P5). Declines read as "couldn't go ahead" (P6).
 */
export function IntrosPage({ openId: deepId }: { openId?: string }) {
  const api = useApi();
  const { inbox } = useAppData();
  const sent = useQuery(() => api.introSent(), []);
  const history = useQuery(() => api.introHistory(100, null), []);
  const [tab, setTab] = useState<Tab>('received');
  const [openId, setOpenId] = useState<string | null>(deepId ?? null);
  const wide = useMedia('(min-width: 1024px)');

  // A deep link (from a notification) opens the right tab once the lists are in.
  useEffect(() => {
    if (!deepId) return;
    setOpenId(deepId);
    if (inbox.some((i) => i.id === deepId)) setTab('received');
    else if (sent.data?.some((i) => i.id === deepId)) setTab('sent');
    else if (history.data?.some((i) => i.id === deepId)) setTab('history');
  }, [deepId, inbox, sent.data, history.data]);

  const q = tab === 'sent' ? sent : tab === 'history' ? history : null;
  const list = tab === 'received' ? inbox : q?.data ?? [];
  const selected = list.find((i) => i.id === openId) ?? (wide ? list[0] : undefined);
  const close = () => { setOpenId(null); if (deepId) navigate('/app/intros', { replace: true, keepScroll: true }); };

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head-row">
          <div className="page-head">
            <h1 className="t-title">Intros</h1>
            <p className="muted">Requests waiting on you, the ones you’ve sent, and everything you’ve helped with.</p>
          </div>
          <Segmented label="Show" value={tab} onChange={(v) => { setTab(v); setOpenId(null); }}
            options={[{ value: 'received', label: `Waiting on you${inbox.length ? ` · ${inbox.length}` : ''}` }, { value: 'sent', label: 'Sent' }, { value: 'history', label: 'History' }]} />
        </div>
        <div className="intros-layout">
          <section aria-label={tab === 'received' ? 'Waiting on you' : tab === 'sent' ? 'Sent requests' : 'History'}>
            {q?.loading && !q.data && <Spinner />}
            {q?.error && <LoadProblem error={q.error} onRetry={q.reload} what={tab === 'sent' ? 'Your sent requests' : 'Your history'} />}
            {list.length === 0 && !q?.loading && !q?.error && <EmptyTab tab={tab} />}
            <ul className="rows">
              {list.map((i) => (
                <li key={i.id}>
                  <button type="button" className={`row ${selected?.id === i.id && wide ? 'is-active' : ''}`} onClick={() => setOpenId(i.id)} aria-current={selected?.id === i.id && wide ? 'true' : undefined}>
                    <Avatar person={i.role === 'requester' ? i.target : i.requester} size={36} tone={i.role === 'requester' ? 'target' : 'default'} />
                    <span className="row-main">
                      <span className="row-title"><span>{rowTitle(i)}</span></span>
                      <span className="row-sub">{rowSub(i, tab)}</span>
                    </span>
                    <span className="row-aside"><StatusWord i={i} waiting={tab !== 'history' || inbox.some((x) => x.id === i.id)} /></span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          {wide && selected && (
            <aside className="intros-detail detail-card" aria-label="Request details"><IntroDetail key={selected.id} intro={selected} canAct={inbox.some((x) => x.id === selected.id)} /></aside>
          )}
        </div>
      </div>
      {!wide && openId && selected && <Sheet onClose={close}><IntroDetail intro={selected} canAct={inbox.some((x) => x.id === selected.id)} /></Sheet>}
    </div>
  );
}

function EmptyTab({ tab }: { tab: Tab }) {
  if (tab === 'received') return <div className="empty"><p>Nothing is waiting on you.</p><p className="small faint">When someone asks you for an intro, or wants to meet you, it shows up here.</p></div>;
  if (tab === 'sent') return <div className="empty"><p>You haven’t asked for an intro yet.</p><div><Link to="/app" className="btn btn-secondary btn-dense"><Icon name="search" size={16} /> Search for someone</Link></div></div>;
  return <div className="empty"><p>No history yet.</p><p className="small faint">Every intro you send, pass on or receive stays here, including how it ended.</p></div>;
}

const rowTitle = (i: IntroRequest) => i.role === 'requester' ? `To ${i.target.display_name}` : i.role === 'target' ? `${i.requester.display_name} would like to meet you` : `${i.requester.display_name} → ${i.target.display_name}`;
function rowSub(i: IntroRequest, tab: Tab) {
  if (tab === 'history') return `${i.role === 'requester' ? 'You asked' : i.role === 'target' ? 'For you' : (i.status === 'completed' ? 'You helped' : i.status === 'pending' || i.status === 'forwarded' ? 'Asked of you' : 'You were on the route')} · ${relDays(i.created_at)}`;
  if (i.role === 'intermediary' && i.position) return `You’re ${i.position.hop} of ${i.position.of} · expires ${relDays(i.expires_at)}`;
  return i.role === 'target' ? i.message : `Sent ${relDays(i.created_at)}`;
}

/** Status in words (never colour alone). `waiting` is false for history rows the viewer already acted on. */
function StatusWord({ i, waiting }: { i: IntroRequest; waiting: boolean }) {
  const passedOn = i.role === 'intermediary' && !waiting;
  const map: Record<IntroRequest['status'], [string, string]> = {
    pending: [i.role === 'requester' ? 'Sent' : passedOn ? 'Passed on' : 'Waiting on you', i.role === 'requester' || passedOn ? 'accent' : 'warm'],
    forwarded: [i.role === 'requester' ? 'On its way' : passedOn ? 'Passed on' : 'Waiting on you', i.role === 'requester' || passedOn ? 'accent' : 'warm'],
    accepted: [i.role === 'target' ? 'Confirm when introduced' : 'Accepted', i.role === 'target' ? 'warm' : 'accent'],
    completed: ['Introduced', 'good'],
    declined: ['You declined', 'quiet'],
    closed: ['Couldn’t go ahead', 'quiet'],
    expired: ['Expired', 'quiet'],
    cancelled: ['Cancelled', 'quiet'],
    disputed: ['Under review', 'quiet'],
  };
  const [label, tone] = map[i.status];
  return <span className={`status status-${tone}`}>{label}</span>;
}

/** What each party may see and do (contract D10). Nothing here ever shows ratings or the rest of the route. */
function IntroDetail({ intro: i, canAct }: { intro: IntroRequest; canAct: boolean }) {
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
  const err = fErr ?? dErr ?? aErr ?? cErr ?? xErr;
  const req = firstName(i.requester.display_name);
  const open = i.status === 'pending' || i.status === 'forwarded' || i.status === 'accepted';

  if (i.role === 'intermediary') {
    const next = i.next_person;
    const nextIsTarget = next?.id === i.target.id;
    return (
      <div className="intro-detail">
        <div className="page-head">
          <h2 className="t-title">{req} would like to meet {firstName(i.target.display_name)}</h2>
          <p className="small muted">{i.position ? `You’re ${i.position.hop} of ${i.position.of} in this introduction` : 'You’re part of this introduction'}{canAct ? ` · expires ${relDays(i.expires_at)}` : ''}</p>
        </div>
        <PeoplePair a={i.requester} b={i.target} />
        <div className="section"><h3 className="micro">Message from {req}</h3><p className="message">{i.message}</p></div>
        {i.reasons.length > 0 && <div className="section">
          {/* Contract §6: for a go-between, reasons describe their own hop to the next person (their own comfort included). */}
          <h3 className="micro">{next ? `You and ${firstName(next.display_name)}` : 'Why you'}</h3>
          <div className="reasons">{whyChips(i.reasons).map((r) => <span key={r} className="chip">{r}</span>)}</div>
        </div>}
        {canAct && open && next && (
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
            <p className="hold-note"><Icon name="eyeoff" size={15} />If you decline, {req} sees only that it “couldn’t go ahead” and gets the karma back. Nobody is told who declined.</p>
          </>
        )}
        {!canAct && <Outcome i={i} />}
        {i.status === 'expired' && <DisputeForm intro={i} prompt="The target agreed but never confirmed? Tell us" />}
        <ApiErrorLine error={err} />
      </div>
    );
  }

  if (i.role === 'target') {
    return (
      <div className="intro-detail">
        <div className="page-head">
          <h2 className="t-title">{req} would like to meet you</h2>
          <p className="small muted">{i.status === 'completed' ? 'Introduced' : open ? `Expires ${relDays(i.expires_at)}` : relDays(i.created_at)}</p>
        </div>
        <PersonLine p={i.requester} />
        <div className="section"><h3 className="micro">Message</h3><p className="message">{i.message}</p></div>
        {i.reasons.length > 0 && <div className="section"><h3 className="micro">How you’re connected</h3><div className="reasons">{whyChips(i.reasons).map((r) => <span key={r} className="chip">{r}</span>)}</div></div>}
        {(i.status === 'pending' || i.status === 'forwarded') && (
          <>
            <div className="actions">
              <button type="button" className="btn btn-primary" disabled={busy} onClick={async () => { if (await accept(i.id)) toast(`You’re open to meeting ${req}.`); }}>Happy to be introduced</button>
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={async () => { if (await decline(i.id)) toast('Declined quietly.'); }}>Not this time</button>
            </div>
            <p className="hold-note"><Icon name="eyeoff" size={15} />Declining is quiet: {req} sees only that it “couldn’t go ahead”.</p>
          </>
        )}
        {i.status === 'accepted' && (
          <>
            <p className="muted">Once you’ve actually been introduced, confirm it. That’s what pays the people who helped.</p>
            <button type="button" className="btn btn-primary btn-block" disabled={busy} onClick={async () => { if (await confirm(i.id, confirmKey)) toast('Confirmed. Thank you for closing the loop.'); }}>
              <Icon name="check" size={16} /> We’ve been introduced
            </button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={async () => { if (await decline(i.id)) toast('Declined quietly.'); }}>I’ve changed my mind</button>
            <p className="hold-note"><Icon name="eyeoff" size={15} />Changing your mind is quiet too.</p>
          </>
        )}
        {!open && <Outcome i={i} />}
        <ApiErrorLine error={err} />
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
          <dt>Karma</dt><dd><span className="price"><Icon name="zap" size={13} />{i.price}</span> {i.status === 'completed' ? 'paid to the people who helped' : i.status === 'disputed' ? 'under review' : open ? 'held' : 'refunded in full'}</dd>
        </dl>
      )}
      {i.status === 'pending' && (i.position?.hop ?? 1) === 1 && (
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={async () => { if (await cancel(i.id)) toast(i.price > 0 ? `Cancelled. ${i.price} karma refunded.` : 'Cancelled.'); }}>Cancel request</button>
      )}
      {i.status === 'completed' && <DisputeForm intro={i} prompt="Report a problem with this intro" />}
      <ApiErrorLine error={err} />
    </div>
  );
}

/** How a finished (or passed-on) intro ended, from this viewer's side. Never says who declined. */
function Outcome({ i }: { i: IntroRequest }) {
  const text: Partial<Record<IntroRequest['status'], string>> = {
    pending: 'You passed this on. It’s with the next person now.',
    forwarded: 'You passed this on. It’s with the next person now.',
    accepted: `${firstName(i.target.display_name)} agreed to the intro. Karma is paid once it’s confirmed.`,
    completed: i.role === 'intermediary' ? 'Introduced. Your share of the karma has been paid. Thank you.' : `Introduced ${i.resolved_at ? relDays(i.resolved_at) : ''}.`,
    declined: 'You declined this one. Nobody was told it was you.',
    closed: 'This intro couldn’t go ahead. Any karma held was returned.',
    expired: 'This intro expired before it was completed. Any karma held was returned.',
    cancelled: 'This request was cancelled.',
    disputed: 'Pipeline staff are reviewing this intro.',
  };
  return <p className={`status ${i.status === 'completed' ? 'status-good' : 'status-quiet'}`}>{text[i.status]}</p>;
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
    : err?.code === 'forbidden' ? 'This one can’t be reported from your side.' : errorCopy(err);
  if (!open) return <button type="button" className="link small link-target" onClick={() => setOpen(true)}>{prompt}</button>;
  return (
    <form className="stack-form" onSubmit={async (e) => { e.preventDefault(); if (await dispute(i.id, reason.trim())) { setOpen(false); toast('Thanks. Pipeline staff will review it.'); } }}>
      <div className="field"><label htmlFor={reasonId}>What went wrong?</label><textarea id={reasonId} className="input" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      <div className="actions"><button className="btn btn-secondary" disabled={busy || !reason.trim()}>Send to Pipeline</button><button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>Cancel</button></div>
      {text && <p className="error-line" role="alert">{text}</p>}
    </form>
  );
}

function PersonLine({ p }: { p: IntroRequest['requester'] }) {
  if (!p.handle) {
    return <div className="row" aria-disabled="true"><Avatar person={p} size={40} /><span className="row-main"><span className="row-title"><span>{p.display_name}</span></span></span></div>;
  }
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
