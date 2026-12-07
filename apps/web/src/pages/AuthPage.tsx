import type { SyntheticUser } from '../auth/AuthAdapter';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { useBackend } from '../lib/backend';
import { Link, navigate } from '../lib/router';
import { ErrorLine, Icon, LocalBackendNotice, Logo } from '../components/ui';
import { RouteIllustration } from '../components/Illustration';
import { safeNext } from '../app/errors';

function GoogleG() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.1C12.5 13.7 17.8 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.1 24.6c0-1.6-.1-3.1-.4-4.6H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17z" />
      <path fill="#FBBC05" d="M10.6 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.2 0-11.5-4.2-13.4-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z" />
    </svg>
  );
}

/** /login and /signup: Google, or a one-time code by email (contract D7). */
export function AuthPage({ mode }: { mode: 'login' | 'signup' }) {
  const { backend, session } = useBackend();
  const auth = backend.auth;
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [stage, setStage] = useState<'email' | 'code'>('email');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const emailId = useId();
  const codeId = useId();
  // After an expired session, sign-in returns to the page you were on (only in-app paths are accepted).
  const [next] = useState(() => safeNext(new URLSearchParams(window.location.search).get('next')) ?? '/app');
  const returning = next !== '/app';

  useEffect(() => { if (session) navigate(next, { replace: true }); }, [session]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null);
    try { await fn(); } catch (e) { setErr(e instanceof Error ? e.message : 'Something went wrong. Try again.'); } finally { setBusy(false); }
  };
  const sendCode = (e: FormEvent) => { e.preventDefault(); run(async () => { await auth.sendEmailOtp(email); setStage('code'); }); };
  const verify = (e: FormEvent) => { e.preventDefault(); run(async () => { await auth.verifyEmailOtp(email, code); navigate(next, { replace: true }); }); };

  const signup = mode === 'signup';
  return (
    <div className="auth">
      <aside className="auth-side" aria-hidden="true">
        <RouteIllustration />
        <span className="auth-logo-side"><Logo /></span>
        <p className="auth-quote">“The best introductions come from people who know you. Pipeline shows you who they are.”</p>
      </aside>
      <main className="auth-main">
        <div className="auth-head">
          <Link to="/" label="Pipeline home" className="auth-logo"><span className="mobile-only"><Logo /></span></Link>
          {backend.kind === 'local' && <LocalBackendNotice variant="pill" />}
        </div>
        <div className="auth-card">
          <div className="page-head">
            <h1 className="t-title">{signup ? 'Create your Pipeline account' : 'Welcome back'}</h1>
            <p className="muted">{signup ? 'Use your university or work email to join your communities automatically.' : 'Sign in to find warm routes to anyone.'}</p>
            {returning && !signup && <p className="hold-note" role="status"><Icon name="clock" size={15} />Your session ended. Sign in again and you’ll be back where you were.</p>}
          </div>
          <button type="button" className="btn btn-google btn-block" disabled={busy} onClick={() => run(async () => { await auth.signInWithGoogle(); if (auth.kind === 'local') navigate(next, { replace: true }); })}>
            <GoogleG /> Continue with Google
          </button>
          {backend.preview
            ? <ActAsPicker next={next} />
            : auth.kind === 'local' && <p className="small faint">On the local backend, Google signs you in as the synthetic persona Jordan Lee.</p>}
          <div className="divider">or with email</div>
          {stage === 'email' ? (
            <form onSubmit={sendCode} noValidate>
              <div className="field">
                <label htmlFor={emailId}>Email</label>
                <input id={emailId} className="input" type="email" autoComplete="email" inputMode="email" required value={email}
                  onChange={(e) => setEmail(e.target.value)} placeholder="you@university.edu" />
              </div>
              <button className="btn btn-primary btn-block" disabled={busy || !email.trim()}><Icon name="mail" /> Email me a code</button>
            </form>
          ) : (
            <form onSubmit={verify} noValidate>
              <div className="field">
                <label htmlFor={codeId}>Code sent to {email}</label>
                <input id={codeId} className="input otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required autoFocus value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
                {auth.devHint && <p className="dev-hint">{auth.devHint}</p>}
              </div>
              <button className="btn btn-primary btn-block" disabled={busy || code.length < 6}>Continue</button>
              <button type="button" className="btn btn-ghost" onClick={() => { setStage('email'); setCode(''); }}>Use a different email</button>
            </form>
          )}
          <ErrorLine text={err} />
          <p className="small muted">
            {signup ? <>Already have an account? <Link to="/login" className="link">Log in</Link></> : <>New to Pipeline? <Link to="/signup" className="link">Create an account</Link></>}
          </p>
        </div>
      </main>
    </div>
  );
}

/**
 * sql-preview only: sign in as any synthetic person, so one browser can play requester, go-between and
 * target in turn. People with requests waiting on them are listed first. Real sign-in never shows this.
 */
function ActAsPicker({ next }: { next: string }) {
  const { backend } = useBackend();
  const preview = backend.preview!;
  const [users, setUsers] = useState<SyntheticUser[] | null>(null);
  const [q, setQ] = useState('');
  const id = useId();
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => { preview.listUsers(q.trim() || undefined, 8).then((u) => { if (live) setUsers(u.filter((x) => x.has_profile)); }); }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [q, preview]);
  return (
    <section className="actas" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="actas-title">Synthetic preview: act as someone</h2>
      <p className="small faint">Switch people any time from “Preview tools” in the top strip. To try sign-up, use any email and the code 000000.</p>
      <label htmlFor={`${id}-q`} className="sr-only">Find a synthetic person</label>
      <input id={`${id}-q`} className="input" placeholder="Find a person" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="actas-list">
        {users === null && <li className="small faint">Loading people…</li>}
        {users?.length === 0 && <li className="small faint">Nobody matches.</li>}
        {users?.map((u) => (
          <li key={u.id}>
            <button type="button" className="actas-row" onClick={async () => { await preview.switchUser(u.id); navigate(next, { replace: true }); }}>
              <span className="actas-name">{u.display_name}</span>
              <span className="small faint">{u.waiting > 0 ? `${u.waiting} waiting on them` : `@${u.handle}`}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
