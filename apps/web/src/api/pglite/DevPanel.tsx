import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import type { SyntheticUser } from '../../auth/AuthAdapter';
import { navigate } from '../../lib/router';
import type { PreviewControls } from './controls';

/**
 * A minimal default dev panel for the sql-preview backend: who you are acting as, "Act as" any synthetic
 * user, create a new user (who then goes through the real onboarding), advance simulated time (runs
 * app.intro_expire_due()), check the ledger and reset. Plain inline styles on the DESIGN.md tokens so the
 * UI work can restyle or replace it; the data API is `PreviewControls` (also `usePreviewControls()`).
 */

const S: Record<string, CSSProperties> = {
  panel: { display: 'flex', flexDirection: 'column', gap: 10, padding: 14, width: 320, maxWidth: 'calc(100vw - 24px)', maxHeight: 'min(560px, calc(100vh - 120px))', overflow: 'auto',
    background: 'var(--surface, #0f121a)', color: 'var(--text, #f2f5fb)', border: '1px solid var(--line-strong, rgba(255,255,255,.18))', borderRadius: 'var(--r-md, 12px)',
    boxShadow: 'var(--shadow-float, 0 20px 60px rgba(0,0,0,.55))', font: '13px/1.4 var(--font, system-ui, sans-serif)' },
  row: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' },
  btn: { font: 'inherit', fontSize: 12, padding: '6px 10px', minHeight: 32, borderRadius: 'var(--r-sm, 8px)', border: '1px solid var(--line-strong, rgba(255,255,255,.18))',
    background: 'transparent', color: 'inherit', cursor: 'pointer' },
  input: { font: 'inherit', width: '100%', padding: '6px 8px', minHeight: 32, borderRadius: 'var(--r-sm, 8px)', border: '1px solid var(--line-strong, rgba(255,255,255,.18))',
    background: 'var(--bg, #05070d)', color: 'inherit' },
  user: { display: 'flex', justifyContent: 'space-between', gap: 8, width: '100%', textAlign: 'left' },
  faint: { opacity: 0.7, fontSize: 12 },
  micro: { fontSize: 11, letterSpacing: '.06em', textTransform: 'uppercase', opacity: 0.7, margin: 0 },
};

const label = (u: SyntheticUser) => u.display_name ?? u.email ?? u.id.slice(0, 8);

export function DevPanel({ controls, onClose }: { controls: PreviewControls; onClose?: () => void }) {
  const [me, setMe] = useState<SyntheticUser | null | undefined>(undefined);
  const [users, setUsers] = useState<SyntheticUser[]>([]);
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const [m, list, off] = await Promise.all([controls.currentUser(), controls.listUsers(query, 40), controls.offsetHours()]);
    setMe(m); setUsers(list); setOffset(off);
  }, [controls, query]);
  useEffect(() => { void refresh(); return controls.subscribe(() => { void refresh(); }); }, [controls, refresh]);

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true); setNote(null);
    try { const msg = await fn(); if (msg) setNote(msg); } catch (e) { setNote((e as Error).message); } finally { setBusy(false); }
  };
  const goToApp = () => { if (!window.location.pathname.startsWith('/app')) navigate('/app'); };

  return (
    <section style={S.panel} aria-label="Synthetic preview controls">
      <div style={{ ...S.row, justifyContent: 'space-between' }}>
        <h2 style={S.micro}>Synthetic preview · dev</h2>
        {onClose && <button type="button" style={S.btn} onClick={onClose} aria-label="Close preview controls">Close</button>}
      </div>
      <p style={{ margin: 0 }}>
        Acting as <strong>{me === undefined ? '…' : me ? label(me) : 'nobody'}</strong>
        {me && !me.has_profile && <span style={S.faint}> (no profile yet)</span>}
      </p>
      <p style={{ ...S.faint, margin: 0 }}>
        Data: {controls.persistence === 'indexeddb' ? 'kept in this browser' : 'in memory, lost on reload'} · clock +{offset}h
      </p>

      <label style={S.micro} htmlFor="devpanel-q">Act as</label>
      <input id="devpanel-q" style={S.input} value={query} placeholder="Search synthetic users" onChange={(e) => setQuery(e.target.value)} />
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
        {users.map((u) => (
          <li key={u.id}>
            <button type="button" style={{ ...S.btn, ...S.user, borderColor: me?.id === u.id ? 'var(--accent, #8ea4f5)' : undefined }} disabled={busy}
              aria-current={me?.id === u.id ? 'true' : undefined}
              onClick={() => run(async () => { await controls.switchUser(u.id); goToApp(); })}>
              <span>{label(u)}{!u.has_profile && <span style={S.faint}> · new</span>}</span>
              <span style={S.faint}>{u.waiting ? `${u.waiting} waiting` : ''}</span>
            </button>
          </li>
        ))}
      </ul>
      <div style={S.row}>
        <button type="button" style={S.btn} disabled={busy} onClick={() => run(async () => { await controls.createUser(); navigate('/app'); return 'New user created. Finish onboarding to make a profile.'; })}>Create a new user</button>
      </div>

      <h3 style={S.micro}>Time</h3>
      <div style={S.row}>
        {[24, 72, 168].map((h) => (
          <button key={h} type="button" style={S.btn} disabled={busy}
            onClick={() => run(async () => { const r = await controls.advanceTime(h); return `Advanced ${h}h. ${r.expired} request(s) expired and refunded.`; })}>
            +{h === 168 ? '7d' : `${h}h`}
          </button>
        ))}
        <button type="button" style={S.btn} disabled={busy} onClick={() => run(async () => `${await controls.expireDue()} request(s) expired.`)}>Run expiry</button>
      </div>

      <div style={S.row}>
        <button type="button" style={S.btn} disabled={busy}
          onClick={() => run(async () => { const r = await controls.reconcile(); const bad = r.filter((x) => !x.ok); return bad.length ? `Ledger: ${bad.map((b) => b.check_name).join(', ')} failed` : `Ledger: all ${r.length} checks pass`; })}>
          Check ledger
        </button>
        <button type="button" style={{ ...S.btn, color: 'var(--danger, #ff8a80)' }} disabled={busy}
          onClick={() => { if (window.confirm('Reset the synthetic preview to its seed data?')) void run(() => controls.reset()); }}>Reset data</button>
      </div>
      {note && <p role="status" style={{ ...S.faint, margin: 0 }}>{note}</p>}
    </section>
  );
}

let mounted = false;

/** Mounts the panel behind a small floating "Preview" button (bottom-left), outside the app's React tree. */
export function mountFloatingDevPanel(controls: PreviewControls) {
  if (mounted || typeof document === 'undefined') return;
  mounted = true;
  const host = document.createElement('div');
  host.id = 'pipeline-devpanel';
  host.style.cssText = 'position:fixed;left:12px;bottom:calc(76px + env(safe-area-inset-bottom));z-index:2147483000;display:flex;flex-direction:column;align-items:flex-start;gap:8px';
  document.body.appendChild(host);
  createRoot(host).render(<Floating controls={controls} />);
}

function Floating({ controls }: { controls: PreviewControls }) {
  const [open, setOpen] = useState(false);
  // The synthetic-preview strip at the top of every screen has a "Preview tools" button that sends this
  // event; the floating button is only a fallback on wide screens (it would cover sheets on phones).
  useEffect(() => {
    const t = () => setOpen((o) => !o);
    window.addEventListener('pipeline:devpanel-toggle', t);
    return () => window.removeEventListener('pipeline:devpanel-toggle', t);
  }, []);
  const narrow = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 1023px)').matches;
  return (
    <>
      {open && <DevPanel controls={controls} onClose={() => setOpen(false)} />}
      {!narrow && <button type="button" style={{ ...S.btn, background: 'var(--surface, #0f121a)', color: 'var(--text, #f2f5fb)', font: '12px var(--font, system-ui)' }}
        aria-expanded={open} onClick={() => setOpen((o) => !o)} data-devpanel-toggle>
        {open ? 'Hide preview tools' : 'Preview tools'}
      </button>}
    </>
  );
}
