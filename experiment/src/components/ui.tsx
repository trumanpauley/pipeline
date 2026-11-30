import { useEffect, useId, type ReactNode } from 'react';

export function Screen({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <main className={`screen ${className}`}>
      <div className="screen-inner">{children}</div>
    </main>
  );
}

export function Button({
  children,
  onClick,
  variant = 'primary',
  disabled,
  type = 'button',
  busy,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'primary' | 'secondary' | 'ghost';
  disabled?: boolean;
  type?: 'button' | 'submit';
  busy?: boolean;
}) {
  return (
    <button type={type} className={`btn btn-${variant}`} onClick={onClick} disabled={disabled || busy}>
      {busy ? <span className="spinner" aria-label="Loading" /> : children}
    </button>
  );
}

export function Check({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className={`check ${checked ? 'is-checked' : ''}`}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="check-box" aria-hidden="true" />
      <span className="check-label">{children}</span>
    </label>
  );
}

export function Sheet({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <button className="sheet-close" onClick={onClose} aria-label="Close">
          <svg viewBox="0 0 24 24" width="18" height="18"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
        </button>
        {children}
      </div>
    </div>
  );
}

export function ErrorText({ error }: { error: string | null }) {
  return error ? <p className="error" role="alert">{error}</p> : null;
}

export function Loading() {
  return (
    <Screen className="center">
      <span className="pulse" aria-label="Loading" />
    </Screen>
  );
}

/**
 * The Pipeline arc: three nodes appear, the arc draws between them, and the mark glows once.
 * The same moment as the karma animation (NetworkFormed), at logo size, for quiet screens.
 */
export function ArcMark() {
  const id = useId().replace(/:/g, '');
  return (
    <svg className="arc-mark" viewBox="35.5 46.9 111.3 44.6" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#5E74D4" /><stop offset="1" stopColor="#BCCBFF" />
        </linearGradient>
        <filter id={`${id}-f`} x="-100%" y="-100%" width="300%" height="300%">
          <feGaussianBlur stdDeviation="2.4" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>
      <g className="am-pulse">
        <path className="am-arc" pathLength={1} d="M51.5 77.6 Q91.2 44.3 130.8 77.6" fill="none" stroke={`url(#${id}-g)`} strokeWidth="2.6" strokeLinecap="round" />
        <circle className="am-node n1" cx="51.5" cy="77.6" r="4.9" fill="#6C82DA" />
        <circle className="am-node n2" cx="91.2" cy="60.9" r="5.5" fill="#B3C2FF" />
        <circle className="am-node n3" cx="130.8" cy="77.6" r="6.5" fill="#FFFFFF" filter={`url(#${id}-f)`} />
      </g>
    </svg>
  );
}
