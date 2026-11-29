import { useEffect, useMemo, useState } from 'react';
import type { MyState } from '../lib/api';
import { CHALLENGE_LINK } from '../config/experiment';
import { communityLabel, karmaProgress, myKarma } from '../lib/karma';

/** Counts up to `to` once when it appears; shows the final number straight away if motion is reduced. */
function useCountUp(to: number, delayMs: number, durationMs = 900) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { setN(to); return; }
    let raf = 0;
    const start = window.setTimeout(() => {
      const t0 = performance.now();
      const tick = (t: number) => {
        const p = Math.min(1, (t - t0) / durationMs);
        setN(Math.round(to * (1 - Math.pow(1 - p, 3))));
        if (p < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }, delayMs);
    return () => { window.clearTimeout(start); cancelAnimationFrame(raf); };
  }, [to, delayMs, durationMs]);
  return n;
}

/**
 * A short thank-you at the very end of the experiment: the karma this person's own actions earned
 * their community, and a link to The Pipeline Challenge on the public site.
 *
 * Display only. It reads the participant's own home state, writes nothing and awards nothing, so
 * opening or refreshing the completion screen can never change anyone's karma. If anything is missing
 * it renders nothing and the rest of the completion screen is unaffected.
 */
export function KarmaAcknowledgement({ state, delay = 0.45 }: { state: MyState | null; delay?: number }) {
  const karma = useMemo(() => myKarma(state), [state]);
  const community = useMemo(() => communityLabel(state), [state]);
  const shown = useCountUp(karma?.total ?? 0, Math.round(delay * 1000) + 250);
  if (!karma) return null;

  return (
    <section className="karma-ack fade-up" style={{ animationDelay: `${delay}s` }} data-testid="karma-ack" aria-label="Your contribution">
      <h2 className="karma-title">You’ve strengthened your Pipeline.</h2>
      <p className="karma-score" data-testid="karma-score">
        <span className="karma-num" aria-hidden="true">+{shown}</span>
        <span className="karma-unit" aria-hidden="true">Karma</span>
        <span className="sr-only">{`Plus ${karma.total} karma`}</span>
      </p>
      <p className="karma-line" data-testid="karma-community">
        {community ? <>You’ve contributed to the <strong>{community}</strong> Pipeline.</> : <>You’ve contributed to your Pipeline.</>}
      </p>
      <p className="karma-sub">See how your Pipeline stacks up against other communities.</p>
      <a className="btn btn-secondary karma-link" href={CHALLENGE_LINK} rel="noopener" data-testid="karma-link">
        View the Pipeline Challenge
      </a>
    </section>
  );
}

/**
 * Home screen, before the experiment is finished: what is waiting for this person's community once
 * they send their links. It is NOT earned karma: nothing is awarded until the actions happen, and the
 * number shown is the completed-response weight from the same config the leaderboard uses.
 */
export function KarmaProgressCard({ state }: { state: MyState | null }) {
  const prog = useMemo(() => karmaProgress(state), [state]);
  const community = useMemo(() => communityLabel(state), [state]);
  if (!prog) return null;
  const links = prog.linksNeeded === 1 ? 'one more link' : 'two links';
  return (
    <section className="karma-ack karma-progress fade-up" data-testid="karma-progress" aria-label="Karma waiting">
      <h2 className="karma-title">Grow your Pipeline.</h2>
      <p className="karma-score">
        <span className="karma-num karma-num-pending" aria-hidden="true">+{prog.reward}</span>
        <span className="karma-unit" aria-hidden="true">Karma waiting</span>
        <span className="sr-only">{`${prog.reward} karma is waiting`}</span>
      </p>
      <p className="karma-line">
        Send {links} to complete the experiment and earn it for {community ? <>the <strong>{community}</strong> Pipeline</> : 'your Pipeline'}.
      </p>
      <p className="karma-sub">Every link someone opens earns your Pipeline more.</p>
    </section>
  );
}
