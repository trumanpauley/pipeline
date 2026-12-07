import { useEffect, useState } from 'react';

export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const fn = () => setOn(m.matches);
    fn();
    m.addEventListener('change', fn);
    return () => m.removeEventListener('change', fn);
  }, [query]);
  return on;
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

export const prefersReducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export const firstName = (name: string) => name.split(' ')[0] ?? name;
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((s) => s[0]).slice(0, 2).join('').toUpperCase();
export const fmt = (n: number) => n.toLocaleString('en-US');

export function relDays(iso: string, now = Date.now()): string {
  const d = Math.round((Date.parse(iso) - now) / 86_400_000);
  if (d === 0) return 'today';
  if (d > 0) return d === 1 ? 'in 1 day' : `in ${d} days`;
  return d === -1 ? '1 day ago' : `${-d} days ago`;
}

export const newKey = (prefix: string) => `${prefix}:${crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`}`;
