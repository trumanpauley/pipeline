import { useEffect, useRef, useState } from 'react';

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Counts from `from` to `to` (ease-out). Jumps straight to `to` for reduced motion. */
export function useCountUp(from: number, to: number, ms = 900, delay = 0): number {
  const [v, setV] = useState(prefersReducedMotion() ? to : from);
  useEffect(() => {
    if (prefersReducedMotion()) { setV(to); return; }
    let raf = 0;
    const t0 = performance.now() + delay;
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - t0) / ms));
      setV(Math.round(from + (to - from) * (1 - Math.pow(1 - t, 3))));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [from, to, ms, delay]);
  return v;
}

/**
 * Shows `value`, and when it later goes UP, counts from what was on screen to the new value.
 * With `startFrom`, it also counts up from there when first shown. `rising` is true while it is counting, so the caller can add a brief highlight.
 */
export function useAnimatedNumber(value: number, ms = 900, startFrom?: number): { shown: number; rising: boolean } {
  const [shown, setShown] = useState(startFrom ?? value);
  const [rising, setRising] = useState(false);
  const last = useRef(startFrom ?? value);
  useEffect(() => {
    const from = last.current;
    last.current = value;
    if (value === from) return;
    if (value < from || prefersReducedMotion()) { setShown(value); return; }
    let raf = 0;
    const t0 = performance.now();
    setRising(true);
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / ms);
      setShown(Math.round(from + (value - from) * (1 - Math.pow(1 - t, 3))));
      if (t < 1) raf = requestAnimationFrame(tick); else setRising(false);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); setRising(false); setShown(value); };
  }, [value, ms]);
  return { shown, rising };
}
