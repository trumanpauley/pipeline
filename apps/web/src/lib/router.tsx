import { useEffect, useState, type AnchorHTMLAttributes, type MouseEvent, type ReactNode } from 'react';

/** A tiny History-API router: real paths, so deep links work on refresh (vercel.json rewrites to index.html). */
export function navigate(path: string, opts: { replace?: boolean; keepScroll?: boolean } = {}) {
  if (path === window.location.pathname + window.location.search) return;
  window.history[opts.replace ? 'replaceState' : 'pushState'](null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
  if (!opts.keepScroll) window.scrollTo(0, 0);
}

export function usePath(): string {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const on = () => setPath(window.location.pathname);
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  return path.replace(/\/+$/, '') || '/';
}

/** Matches "/app/p/:handle" against a path. Returns params or null. */
export function match(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split('/').filter(Boolean);
  const b = path.split('/').filter(Boolean);
  if (a.length !== b.length) return null;
  const out: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) out[a[i].slice(1)] = decodeURIComponent(b[i]);
    else if (a[i] !== b[i]) return null;
  }
  return out;
}

type AnchorRest = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'onClick' | 'children'> & { [k: `data-${string}`]: string | boolean | undefined };

export function Link({ to, className, children, label, current, onClick, ...rest }: {
  to: string; className?: string; children: ReactNode; label?: string; current?: boolean; onClick?: () => void;
} & AnchorRest) {
  return (
    <a {...rest} href={to} className={className} aria-label={label} aria-current={current ? 'page' : undefined}
      onClick={(e: MouseEvent) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        onClick?.();
        navigate(to);
      }}>
      {children}
    </a>
  );
}
