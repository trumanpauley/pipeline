import { useEffect, useState } from 'react';

/** Motion is reduced: show the finished picture briefly instead of animating it. */
const reducedMotion = () =>
  typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

/** Longest the moment stays. Tap anywhere to continue sooner. */
const TOTAL_MS = 7000;
const REDUCED_MS = 4000;
/** The number counts up between these points on the timeline. */
const COUNT_FROM = 2200;
const COUNT_MS = 800;

/**
 * Right after someone finishes their questions: the three connected nodes of the Pipeline logo
 * appear and the arc between them draws, the logo glows once, and then
 * "You just strengthened your Pipeline." with the karma counting up appears.
 *
 * The group line says "Added to {group}" only when the database has already credited the karma
 * (`credited`). Otherwise it says "Ready to add to {group}", because the +10 is credited once both
 * invitations have been shared. It writes nothing and awards nothing. Pure CSS/SVG, no libraries.
 */
export function NetworkFormed({ community, reward, credited, onDone }: {
  community: string | null; reward: number; credited: boolean; onDone: () => void;
}) {
  const reduce = reducedMotion();
  const [shown, setShown] = useState(reduce ? reward : 0);

  useEffect(() => {
    const t = window.setTimeout(onDone, reduce ? REDUCED_MS : TOTAL_MS);
    return () => window.clearTimeout(t);
  }, [onDone, reduce]);

  useEffect(() => {
    if (reduce) return;
    let raf = 0;
    const start = performance.now() + COUNT_FROM;
    const tick = (now: number) => {
      const p = Math.min(1, Math.max(0, (now - start) / COUNT_MS));
      setShown(Math.round(reward * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [reduce, reward]);

  const group = community ?? 'your Pipeline';
  return (
    <main className="formed" role="status" aria-live="polite" onClick={onDone} data-testid="network-formed">
      <div className="formed-glow" aria-hidden="true" />
      <svg className="formed-logo" viewBox="35.5 46.9 111.3 44.6" aria-hidden="true">
        <defs>
          <linearGradient id="formed-arc" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#5E74D4" /><stop offset="1" stopColor="#BCCBFF" />
          </linearGradient>
          <filter id="formed-blur" x="-100%" y="-100%" width="300%" height="300%">
            <feGaussianBlur stdDeviation="2.4" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>
        <g className="formed-pulse">
          <path className="formed-arc" pathLength={1} d="M51.5 77.6 Q91.2 44.3 130.8 77.6" fill="none" stroke="url(#formed-arc)" strokeWidth="2.6" strokeLinecap="round" />
          <circle className="formed-node n1" cx="51.5" cy="77.6" r="4.9" fill="#6C82DA" />
          <circle className="formed-node n2" cx="91.2" cy="60.9" r="5.5" fill="#B3C2FF" />
          <circle className="formed-node n3" cx="130.8" cy="77.6" r="6.5" fill="#FFFFFF" filter="url(#formed-blur)" />
        </g>
      </svg>
      <h1 className="formed-title">You just strengthened your Pipeline.</h1>
      <p className="formed-karma" aria-label={`Plus ${reward} karma`}><b aria-hidden="true">+{shown}</b> Karma</p>
      <p className="formed-sub">{credited ? 'Added to' : 'Ready to add to'} {group}</p>
      <p className="formed-hint" aria-hidden="true">Tap to continue</p>
    </main>
  );
}
