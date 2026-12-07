import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import type { MyProfile, PublicProfile, Visibility } from '../../api/types';
import { useApi, useBackend, useMutation, useQuery } from '../../lib/backend';
import { firstName } from '../../lib/hooks';
import { navigate } from '../../lib/router';
import { BANDS, comfortQuestion } from '../../core/comfort';
import { Avatar, ErrorLine, Icon, LocalBackendNotice, Logo, Segmented, Spinner } from '../../components/ui';
import { ApiErrorLine } from '../ErrorNotice';
import { errorCopy } from '../errors';
import { hueFor } from '../hues';
import { joinLabel } from './CommunityPage';
import { CONSENT_ALWAYS, CONSENT_LABEL, consentExplain } from '../consent';

const STEPS = ['Profile', 'Communities', 'Your people'];
const slugify = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);

/** /app/onboarding: profile → join communities → classify a few relationships (private comfort + per-relationship consent). */
export function OnboardingPage({ me }: { me: MyProfile | null }) {
  const { backend, session } = useBackend();
  const [step, setStep] = useState(me ? 1 : 0);
  useEffect(() => { if (session === null) navigate('/login', { replace: true }); }, [session]);
  return (
    <div className="shell no-strip" style={{ gridTemplateRows: 'auto var(--header-h) minmax(0,1fr)', gridTemplateColumns: 'minmax(0,1fr)' }}>
      {backend.kind === 'local' ? <LocalBackendNotice variant="strip" /> : <span />}
      <header className="app-header" style={{ gridColumn: '1 / -1', display: 'flex', padding: '0 16px' }}>
        <Logo />
        <span className="right small faint">Step {step + 1} of 3</span>
      </header>
      <main className="onb" style={{ gridRow: 3, gridColumn: '1 / -1' }}>
        <div className="onb-inner">
          <ol className="steps" aria-label="Setup progress">
            {STEPS.map((s, i) => <li key={s} className={i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}>{s}</li>)}
          </ol>
          {step === 0 && <ProfileStep email={session?.email ?? ''} onDone={() => setStep(1)} />}
          {step === 1 && <CommunitiesStep onBack={me ? undefined : () => setStep(0)} onDone={() => setStep(2)} />}
          {step === 2 && <PeopleStep onBack={() => setStep(1)} />}
        </div>
      </main>
    </div>
  );
}

function ProfileStep({ email, onDone }: { email: string; onDone: () => void }) {
  const api = useApi();
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [handleEdited, setHandleEdited] = useState(false);
  const [headline, setHeadline] = useState('');
  // Contract §6: discoverable defaults to 'private'. The person chooses; nothing is shared until they do.
  const [disc, setDisc] = useState<Visibility>('private');
  const [save, busy, err] = useMutation(api.profileUpsert);
  const ids = { name: useId(), handle: useId(), headline: useId() };
  const h = handleEdited ? handle : slugify(name);
  const submit = async (e: FormEvent) => { e.preventDefault(); if (await save(h, name.trim(), headline.trim() || null, disc)) onDone(); };
  return (
    <form onSubmit={submit}>
      <div className="page-head">
        <h1 className="t-title">Let’s set up your profile</h1>
        <p className="muted">This is what people see when you ask them for an intro. {email && <>Signed in as {email}.</>}</p>
      </div>
      <div className="field"><label htmlFor={ids.name}>Your name</label><input id={ids.name} className="input" autoComplete="name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div className="field">
        <label htmlFor={ids.handle}>Handle</label>
        <div className="input-prefix"><span aria-hidden="true">@</span><input id={ids.handle} className="input" required pattern="[a-z0-9\-]{3,30}" value={h} onChange={(e) => { setHandleEdited(true); setHandle(e.target.value.toLowerCase()); }} aria-describedby={`${ids.handle}-hint`} /></div>
        <span className="field-hint" id={`${ids.handle}-hint`}>3–30 lowercase letters, numbers or dashes.</span>
      </div>
      <div className="field"><label htmlFor={ids.headline}>Headline <span className="faint">(optional)</span></label><input id={ids.headline} className="input" maxLength={140} placeholder="e.g. Economics student, Halden ’26" value={headline} onChange={(e) => setHeadline(e.target.value)} /></div>
      <fieldset className="vis-opts">
        <legend>Who can find you</legend>
        <Segmented label="Who can find you" value={disc} onChange={setDisc} options={[{ value: 'community', label: 'My communities' }, { value: 'network', label: 'Anyone on Pipeline' }, { value: 'private', label: 'Nobody yet' }]} />
        <span className="field-hint">Nobody can find you until you choose. Your relationships stay private either way, and you can change this any time.</span>
      </fieldset>
      <ApiErrorLine error={err} ctx="profile" />
      <div className="onb-actions"><span /><button className="btn btn-primary" disabled={busy || !name.trim() || h.length < 3}>Continue <Icon name="arrow" size={16} /></button></div>
    </form>
  );
}

function CommunitiesStep({ onBack, onDone }: { onBack?: () => void; onDone: () => void }) {
  const api = useApi();
  const list = useQuery(() => api.communityDiscover(null), []);
  const [join, busy, err] = useMutation(api.communityJoin);
  const joined = (list.data ?? []).filter((c) => c.my_status).length;
  return (
    <div className="stack">
      <div className="page-head">
        <h1 className="t-title">Join your communities</h1>
        <p className="muted">Routes travel through the groups you share. Join the ones you’re really part of; your university or work email unlocks your organisation’s.</p>
      </div>
      {list.loading && !list.data && <Spinner />}
      <ul className="rows">
        {(list.data ?? []).map((c) => (
          <li key={c.id}>
            <div className="row" style={{ cursor: 'default' }}>
              <span className="hue" style={{ ['--hue' as string]: hueFor(c.slug), width: 10, height: 10 }} aria-hidden="true" />
              <span className="row-main"><span className="row-title"><span>{c.name}</span></span><span className="row-sub">{c.member_count} members{c.join_policy === 'domain' ? ' · verified email' : c.join_policy === 'request' ? ' · by request' : ''}</span></span>
              {c.my_status
                ? <span className={`status ${c.my_status === 'active' ? 'status-good' : 'status-warm'}`}>{c.my_status === 'active' ? 'Joined' : 'Requested'}</span>
                : <button type="button" className="btn btn-secondary btn-dense" disabled={busy} aria-label={`${joinLabel(c)}: ${c.name}`} onClick={() => join(c.id)}>{joinLabel(c)}</button>}
            </div>
          </li>
        ))}
      </ul>
      {(list.data ?? []).some((c) => c.my_status === 'pending') && <p className="hold-note"><Icon name="clock" size={15} />Requests are reviewed by each community’s moderators. You can carry on now; you’ll be told when you’re in.</p>}
      <ApiErrorLine error={err} ctx="join" />
      <div className="onb-actions">
        {onBack ? <button type="button" className="btn btn-ghost" onClick={onBack}>Back</button> : <span />}
        <button type="button" className="btn btn-primary" disabled={!joined} onClick={onDone}>Continue <Icon name="arrow" size={16} /></button>
      </div>
    </div>
  );
}

interface Pick { comfort: number | null; consent: Visibility }

function PeopleStep({ onBack }: { onBack: () => void }) {
  const api = useApi();
  const { invalidate } = useBackend();
  const mine = useQuery(() => api.communityListMine(), []);
  const active = useMemo(() => (mine.data ?? []).filter((c) => c.my_status === 'active'), [mine.data]);
  const members = useQuery(active.length ? async () => {
    const lists = await Promise.all(active.map((c) => api.communityMembers(c.id, 30, 0)));
    const seen = new Map<string, PublicProfile>();
    lists.flat().forEach((p) => seen.set(p.id, p));
    return [...seen.values()].sort((a, b) => b.shared_communities.length - a.shared_communities.length).slice(0, 6);
  } : null, [active.map((c) => c.id).join(',')]);
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [bulk, setBulk] = useState<Visibility>('community');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const people = members.data ?? [];
  const pick = (id: string) => picks[id] ?? { comfort: null, consent: bulk };
  const rated = Object.entries(picks).filter(([, p]) => p.comfort !== null);

  // Saves the people picked (consent is an explicit choice per person here), then marks onboarding complete (v0.3).
  const finish = async (save: boolean) => {
    setBusy(true); setErr(null);
    try {
      if (save) for (const [id, p] of rated) await api.relationshipSet(id, p.comfort, null, p.consent);
      await api.profileCompleteOnboarding();
      invalidate();
      navigate('/app', { replace: true });
    } catch (e) {
      setErr(e instanceof Error && 'code' in e ? errorCopy(e as never, 'profile') : 'Some of those didn’t save. Try again.');
    } finally { setBusy(false); }
  };

  return (
    <div className="stack">
      <div className="page-head">
        <h1 className="t-title">Who do you know here?</h1>
        <p className="muted">Pick a few people and how comfortable you’d feel asking each for help. <span className="t-strong">Only you can see this</span>, and nobody is told how you answered.</p>
      </div>
      <div className="bulk">
        <span className="small"><span className="t-strong">Who may be routed through the people you add</span>: applies to everyone below unless you change one. {consentExplain(bulk)}</span>
        <Segmented size="sm" label="Default route consent" value={bulk} onChange={(v) => { setBulk(v); setPicks((ps) => Object.fromEntries(Object.entries(ps).map(([k, p]) => [k, { ...p, consent: v }]))); }}
          options={(['private', 'community', 'network'] as Visibility[]).map((v) => ({ value: v, label: CONSENT_LABEL[v] }))} />
      </div>
      {members.loading && !members.data && <Spinner />}
      {people.length === 0 && !members.loading && <p className="muted">Once a community approves you, people from it appear here. You can also add people later from search.</p>}
      <p className="small faint"><Icon name="lock" size={12} /> {CONSENT_ALWAYS}</p>
      {people.map((p) => {
        const cur = pick(p.id);
        const first = firstName(p.display_name);
        return (
          <section key={p.id} className="classify" aria-label={p.display_name}>
            <div className="classify-head">
              <Avatar person={p} size={40} />
              <div className="row-main"><span className="t-strong">{p.display_name}</span><span className="row-sub">{p.headline}</span></div>
            </div>
            <div className="field">
              <span className="field-label" id={`q-${p.id}`}>{comfortQuestion(first)}</span>
              <div className="bands" role="radiogroup" aria-labelledby={`q-${p.id}`}>
                {BANDS.map((b) => (
                  <button key={b.band} type="button" role="radio" aria-checked={cur.comfort !== null && cur.comfort >= b.min && cur.comfort <= b.max}
                    onClick={() => setPicks((ps) => ({ ...ps, [p.id]: { ...cur, comfort: b.value } }))}>{b.label}</button>
                ))}
              </div>
            </div>
            {cur.comfort !== null && (
              <div className="field">
                <span className="field-label">Who may route intros through you and {first}</span>
                <Segmented size="sm" label={`Route consent for ${first}`} value={cur.consent} onChange={(v) => setPicks((ps) => ({ ...ps, [p.id]: { ...cur, consent: v } }))}
                  options={(['private', 'community', 'network'] as Visibility[]).map((v) => ({ value: v, label: CONSENT_LABEL[v] }))} />
              </div>
            )}
          </section>
        );
      })}
      <ErrorLine text={err} />
      <div className="onb-actions">
        <button type="button" className="btn btn-ghost" onClick={onBack}>Back</button>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => finish(false)}>Skip for now</button>
          <button type="button" className="btn btn-primary" disabled={busy || rated.length === 0} onClick={() => finish(true)}>Finish{rated.length ? ` · ${rated.length}` : ''}</button>
        </div>
      </div>
    </div>
  );
}
