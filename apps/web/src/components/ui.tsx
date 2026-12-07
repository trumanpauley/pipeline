import { useBackend } from '../lib/backend';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import {
  ArrowLeft, ArrowRight, Bell, Building2, Check, ChevronRight, CircleHelp, Clock, Download, Eye, EyeOff, Inbox, Lock, LogOut, Mail, Search, Send,
  ShieldCheck, Trash2, Undo2, User, UserPlus, Users, X, Zap,
  type LucideIcon,
} from 'lucide-react';
import type { PublicProfile } from '../api/types';
import { fmt, initials } from '../lib/hooks';

const ICONS = {
  x: X, search: Search, check: Check, send: Send, users: Users, user: User, inbox: Inbox, lock: Lock, eye: Eye, eyeoff: EyeOff,
  arrow: ArrowRight, back: ArrowLeft, chevron: ChevronRight, clock: Clock, refund: Undo2, help: CircleHelp, mail: Mail, logout: LogOut, zap: Zap,
  bell: Bell, building: Building2, download: Download, shield: ShieldCheck, trash: Trash2, userplus: UserPlus,
} satisfies Record<string, LucideIcon>;
export type IconName = keyof typeof ICONS;

/** Lucide icons at one consistent stroke. The bolt is karma's symbol: always solid electric blue. */
export function Icon({ name, size = 18, stroke = 1.75 }: { name: IconName; size?: number; stroke?: number }) {
  const C = ICONS[name];
  if (name === 'zap') return <C className="bolt" size={size} strokeWidth={1.3} fill="currentColor" aria-hidden="true" />;
  return <C size={size} strokeWidth={stroke} aria-hidden="true" />;
}

/** Initials on a neutral tint (DESIGN §5: no random saturated colours). */
export function Avatar({ person, size = 36, tone = 'default' }: { person: Pick<PublicProfile, 'display_name' | 'photo_url'>; size?: number; tone?: 'default' | 'you' | 'target' }) {
  return (
    <span className={`avatar avatar-${tone}`} style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }} aria-hidden="true">
      {person.photo_url ? <img src={person.photo_url} alt="" /> : initials(person.display_name)}
    </span>
  );
}

/** Lifetime karma earned: public, a small credential never louder than the name. */
export function KarmaMark({ value, label = true }: { value: number; label?: boolean }) {
  return (
    <span className="km" title="Lifetime karma earned" aria-label={label ? `${fmt(value)} lifetime karma earned` : undefined}>
      <Icon name="zap" size={12} />
      <span aria-hidden={label ? 'true' : undefined}>{fmt(value)}</span>
    </span>
  );
}

export function Logo({ mark = false }: { mark?: boolean }) {
  return mark
    ? <img src="/logo-mark.svg" alt="Pipeline" className="logo logo-mark" width={44} height={18} />
    : <img src="/logo.svg" alt="Pipeline" className="logo" width={132} height={30} />;
}

/**
 * The persistent notice that a synthetic backend is active (sql-preview or local). Never shown for a real
 * backend. On sql-preview the strip also opens the preview tools (act as, advance time, reset).
 */
export function LocalBackendNotice({ variant }: { variant: 'pill' | 'strip' }) {
  const { backend } = useBackend();
  const preview = backend.mode === 'sql-preview';
  const label = preview ? 'Synthetic preview · not a live service' : 'Local development backend · synthetic data';
  return (
    <p className={`local-notice local-${variant}`} role="note">
      <i aria-hidden="true" />{label}
      {preview && variant === 'strip' && (
        <button type="button" className="local-notice-tools" onClick={() => window.dispatchEvent(new Event('pipeline:devpanel-toggle'))}>
          Preview tools
        </button>
      )}
    </p>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const openSheets: object[] = [];

/**
 * A modal bottom sheet (centred dialog from 700px unless `side`). Focus moves in on open, Tab is trapped,
 * Esc closes, focus returns to the trigger, and it is labelled by its first heading. Adapted from demo/.
 */
export function Sheet({ children, onClose, label, variant = 'default' }: {
  children: ReactNode; onClose: () => void; label?: string; variant?: 'default' | 'map';
}) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const titleId = useId();

  useEffect(() => {
    const me = {};
    openSheets.push(me);
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const el = box.current!;
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (openSheets[openSheets.length - 1] !== me) return;
      if (e.key === 'Escape') { e.preventDefault(); close.current(); return; }
      if (e.key !== 'Tab') return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.getClientRects().length > 0);
      if (!items.length) { e.preventDefault(); el.focus(); return; }
      const first = items[0], last = items[items.length - 1], active = document.activeElement;
      if (!el.contains(active)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
      else if (e.shiftKey && (active === first || active === el)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', key);
    document.body.classList.add('has-sheet');
    return () => {
      window.removeEventListener('keydown', key);
      openSheets.splice(openSheets.indexOf(me), 1);
      if (!openSheets.length) document.body.classList.remove('has-sheet');
      if (trigger && trigger.isConnected && trigger.getClientRects().length > 0) trigger.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const el = box.current;
    if (!el || label) return;
    const h = el.querySelector<HTMLElement>('h1, h2, h3');
    if (!h) { el.removeAttribute('aria-labelledby'); return; }
    if (!h.id) h.id = titleId;
    if (el.getAttribute('aria-labelledby') !== h.id) el.setAttribute('aria-labelledby', h.id);
  });

  return (
    <div className={`sheet-backdrop sheet-${variant}`} onClick={onClose}>
      <div ref={box} className={`sheet sheet-${variant}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <span className="sheet-grab" aria-hidden="true" />
        <button type="button" className="icon-btn sheet-close" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        {children}
      </div>
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label, size = 'md' }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string; size?: 'sm' | 'md';
}) {
  return (
    <div className={`seg seg-${size}`} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className={value === o.value ? 'is-on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  const id = useId();
  return (
    <label className="toggle" htmlFor={id}>
      <span className="toggle-text"><span>{label}</span>{hint && <span className="small muted">{hint}</span>}</span>
      <input id={id} type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle-ui" aria-hidden="true" />
    </label>
  );
}

export function ErrorLine({ text }: { text: string | null }) {
  return <p className="error-line" role="alert" aria-live="assertive">{text ?? ''}</p>;
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return <span className="spinner" role="status" aria-label={label} />;
}
