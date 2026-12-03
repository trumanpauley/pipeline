import { useEffect, type ReactNode } from 'react';
import {
  ArrowRight, ArrowUp, Bell, Briefcase, Check, ChevronLeft, Compass, Eye, EyeOff, Handshake, Info, LayoutGrid,
  Lightbulb, MapPin, MessageCircleQuestion, Network, Play, Plus, RotateCcw, Route, Search, Send, Sparkles, Trophy,
  Users, X, Zap, Lock, CircleHelp, CircleDot, ShieldCheck, Clock, GraduationCap, User, Undo2, Hourglass,
} from 'lucide-react';
import { initials } from '../data/people';
import type { Person, PipelineKind } from '../data/types';

export function Avatar({ person, size = 40 }: { person: Person; size?: number }) {
  const h = person.hue;
  return (
    <span
      className="avatar"
      style={{
        width: size, height: size, fontSize: size * 0.38,
        background: `linear-gradient(135deg, hsl(${h} 55% 46%), hsl(${(h + 40) % 360} 60% 30%))`,
      }}
      aria-hidden="true"
    >
      {initials(person.name)}
    </span>
  );
}

export function AvatarStack({ people, size = 26 }: { people: Person[]; size?: number }) {
  return (
    <span className="avatar-stack">
      {people.map((p) => (
        <span key={p.id} style={{ marginLeft: -size * 0.3 }}><Avatar person={p} size={size} /></span>
      ))}
    </span>
  );
}

export function Dots({ n, max = 5 }: { n: number; max?: number }) {
  return (
    <span className="dots" aria-label={`${n} of ${max}`}>
      {Array.from({ length: max }, (_, i) => <i key={i} className={i < n ? 'on' : ''} />)}
    </span>
  );
}

export function Sheet({ children, onClose, wide }: { children: ReactNode; onClose: () => void; wide?: boolean }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.body.classList.add('has-sheet');
    return () => { window.removeEventListener('keydown', key); document.body.style.overflow = prev; document.body.classList.remove('has-sheet'); };
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className={`sheet ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn sheet-close" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        {children}
      </div>
    </div>
  );
}

const ICONS = {
  x: X, search: Search, bell: Bell, plus: Plus, back: ChevronLeft, grid: LayoutGrid, check: Check, send: Send,
  spark: Sparkles, users: Users, pin: MapPin, info: Info, zap: Zap, handshake: Handshake, network: Network,
  compass: Compass, reset: RotateCcw, arrow: ArrowRight, bulb: Lightbulb, question: MessageCircleQuestion,
  briefcase: Briefcase, up: ArrowUp, lock: Lock, help: CircleHelp, dial: CircleDot, play: Play, eye: Eye, eyeoff: EyeOff, route: Route, trophy: Trophy,
  shield: ShieldCheck, clock: Clock, school: GraduationCap, user: User, refund: Undo2, hourglass: Hourglass,
} as const;
export type IconName = keyof typeof ICONS;
/** Lucide icons, drawn at one consistent weight across the app. */
export function Icon({ name, size = 20, stroke = 1.7 }: { name: IconName; size?: number; stroke?: number }) {
  const C = ICONS[name];
  // The lightning bolt is Karma's currency symbol: always solid electric blue with a soft glow (see `.bolt`).
  if (name === 'zap') return <C className="bolt" size={size} strokeWidth={1.4} fill="currentColor" aria-hidden="true" />;
  return <C size={size} strokeWidth={stroke} aria-hidden="true" />;
}

/** Large line glyph per kind of Pipeline. Decorative. */
export function Glyph({ kind, size = 56 }: { kind: PipelineKind; size?: number }) {
  const paths: Record<PipelineKind, ReactNode> = {
    team: (<><path d="M32 8 56 32 32 56 8 32Z" /><path d="M32 8v48M8 32h48" opacity=".5" /><path d="M20 20c8 4 16 4 24 0M20 44c8-4 16-4 24 0" opacity=".5" /></>),
    house: (<><path d="M8 30 32 10l24 20" /><path d="M14 28v26h36V28" /><path d="M27 54V38h10v16" /><path d="M40 14v-6h6v12" opacity=".6" /></>),
    college: (<><path d="M32 8 8 22l24 14 24-14L32 8Z" /><path d="M16 29v14c0 4 7 9 16 9s16-5 16-9V29" /><path d="M56 22v18" opacity=".6" /></>),
    club: (<><circle cx="32" cy="16" r="7" /><path d="M25 28h14M27 28c0 8-4 12-7 17h24c-3-5-7-9-7-17" /><path d="M16 54h32" /><path d="M20 45h24" opacity=".6" /></>),
    class: (<><path d="M32 8a16 16 0 0 0-8 30v8h16v-8a16 16 0 0 0-8-30Z" /><path d="M26 52h12M28 58h8" /><path d="M32 22v14M26 30h12" opacity=".6" /></>),
    internship: (<><rect x="8" y="20" width="48" height="34" rx="5" /><path d="M24 20v-6a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v6M8 36h48" /><path d="M29 36v6h6v-6" opacity=".6" /></>),
    company: (<><rect x="14" y="8" width="26" height="48" rx="2" /><path d="M40 26h10v30H40" /><path d="M21 18h12M21 28h12M21 38h12M21 48h12" opacity=".6" /></>),
    alumni: (<><circle cx="32" cy="22" r="9" /><path d="M12 54c0-11 9-18 20-18s20 7 20 18" /><path d="M32 8v-2" opacity=".6" /></>),
  };
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[kind]}
    </svg>
  );
}

/** The persistent notice that everything on screen is simulated. */
export function SimBadge() {
  return (
    <span className="sim-badge" title="Every person, message, and number in this demo is fictional.">
      <i /> Demo · fictional data
    </span>
  );
}
