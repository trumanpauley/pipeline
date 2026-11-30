import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from '../lib/router';
import { SimBadge } from './bits';

export const PROTOTYPES = [
  { n: '01', slug: 'pipeline-first', name: 'Pipeline-First', line: 'Your communities are the starting point.' },
  { n: '02', slug: 'search-first', name: 'Search-First', line: 'Find anyone through the network you already have.' },
  { n: '03', slug: 'grid-first', name: 'Grid-First', line: 'Visually explore the connections around you.' },
  { n: '04', slug: 'assistant-first', name: 'Assistant-First', line: 'Discover opportunities through intelligent conversation.' },
] as const;

/** Wraps a prototype: a quiet corner switcher plus the simulated-data badge. */
export function ProtoShell({ current, children }: { current: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('keydown', esc); };
  }, [open]);

  return (
    <div className="proto">
      {children}
      <div className="switcher" ref={box}>
        {open && (
          <div className="switcher-menu" role="menu">
            {PROTOTYPES.map((p) => (
              <Link key={p.slug} to={`/${p.slug}`} className={`switcher-item ${p.slug === current ? 'is-current' : ''}`}>
                <span className="mono">{p.n}</span>{p.name}
              </Link>
            ))}
            <Link to="/" className="switcher-item all">All prototypes</Link>
          </div>
        )}
        <button className="switcher-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label="Switch prototype">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" />
          </svg>
        </button>
      </div>
      <div className="sim-corner"><SimBadge /></div>
    </div>
  );
}
