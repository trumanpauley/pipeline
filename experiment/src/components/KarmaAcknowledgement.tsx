import { useEffect, useMemo, useState } from 'react';
import type { MyState } from '../lib/api';
import { CHALLENGE_LINK } from '../config/experiment';
import { communityLabel, karmaMore, karmaProgress, KARMA_WEIGHTS, myKarma } from '../lib/karma';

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

/** How the group is named in a sentence: the group's own Pipeline, or "your Pipeline" if it has no name. */
const whoLabel = (community: string | null) => (community ? `the ${community} Pipeline` : 'your Pipeline');

/**
 * "How does <the group's> Pipeline rank?" Opens in a new tab so nobody loses their place in the experiment.
 * On the home screen it is a quiet text link (the invitation buttons stay the main actions); on the
 * completion screen, where nothing else is competing, it is a regular secondary button.
 */
function RankLink({ variant, who }: { variant: 'home' | 'completion'; who: string }) {
  return (
    <div className="karma-rank" data-testid="karma-rank">
      <p className="karma-rank-title">{`How does ${who} rank?`}</p>
      <p className="karma-sub">See how your community compares to other Pipelines.</p>
      <a
        className={variant === 'completion' ? 'btn btn-secondary karma-link' : 'karma-rank-link'}
        href={CHALLENGE_LINK}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="karma-link"
      >
        {variant === 'completion' ? 'View the Pipeline Challenge' : 'View the Pipeline Challenge →'}
      </a>
    </div>
  );
}

/**
 * Once the experiment is finished: the karma this person's own actions have earned their community
 * (a short count-up, a check and a soft green glow), what they can still earn, and a link to The
 * Pipeline Challenge on the public site.
 *
 * Display only. It reads the participant's own home state, writes nothing and awards nothing, so
 * opening or refreshing the screen can never change anyone's karma. The animation is purely visual
 * and plays once each time the card appears. If anything is missing it renders nothing and the rest
 * of the screen is unaffected.
 */
export function KarmaAcknowledgement({
  state,
  delay = 0.45,
  variant = 'home',
}: {
  state: MyState | null;
  delay?: number;
  variant?: 'home' | 'completion';
}) {
  const karma = useMemo(() => myKarma(state), [state]);
  const more = useMemo(() => karmaMore(state, karma), [state, karma]);
  const community = useMemo(() => communityLabel(state), [state]);
  const shown = useCountUp(karma?.total ?? 0, Math.round(delay * 1000) + 250);
  if (!karma) return null;

  // "the <group> Pipeline" when the group has a name, "your Pipeline" only when it doesn't.
  const who = whoLabel(community);
  const hasMore = Boolean(more && (more.moreQuestions !== null || more.perOpenedInvite !== null || more.perReferral > 0));

  return (
    <section className="karma-ack karma-earned fade-up" style={{ animationDelay: `${delay}s` }} data-testid="karma-ack" aria-label="Your contribution">
      <span className="karma-check" style={{ animationDelay: `${delay + 0.2}s` }} aria-hidden="true">
        <svg viewBox="0 0 24 24" width="18" height="18">
          <path d="M5 12.5 10 17 19 7" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <p className="karma-score" data-testid="karma-score">
        <span className="karma-num" aria-hidden="true">+{shown}</span>
        <span className="karma-unit karma-unit-earned" aria-hidden="true">Karma Earned</span>
        <span className="sr-only">{`Plus ${karma.total} karma earned`}</span>
      </p>
      <p className="karma-line" data-testid="karma-community">
        {community ? <>You’ve added karma to the <strong>{community}</strong> Pipeline.</> : <>You’ve added karma to your Pipeline.</>}
      </p>

      {more && hasMore && (
        <div className="karma-more" data-testid="karma-more">
          <p className="karma-more-title">More karma to earn</p>
          <p className="karma-sub">{`Keep strengthening ${who}.`}</p>
          <ul className="karma-more-list">
            {more.moreQuestions !== null && (
              <li data-testid="karma-more-questions"><b>+{more.moreQuestions}</b><span>Answer a few more questions</span></li>
            )}
            {more.perOpenedInvite !== null && (
              <li data-testid="karma-more-opened"><b>+{more.perOpenedInvite}</b><span>Each time someone opens your invitation</span></li>
            )}
            <li data-testid="karma-more-referral"><b>+{more.perReferral}</b><span>When a friend you invite completes it</span></li>
          </ul>
        </div>
      )}

      <RankLink variant={variant} who={who} />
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
  const who = whoLabel(community);
  return (
    <section className="karma-ack karma-progress fade-up" data-testid="karma-progress" aria-label="Karma to earn">
      <h2 className="karma-title">{`Grow ${who}.`}</h2>
      <p className="karma-score">
        <span className="karma-num karma-num-pending" aria-hidden="true">+{prog.reward}</span>
        <span className="karma-unit" aria-hidden="true">Karma to earn</span>
        <span className="sr-only">{`${prog.reward} karma to earn`}</span>
      </p>
      <p className="karma-line">
        Send {links} to earn it for {community ? <>the <strong>{community}</strong> Pipeline</> : 'your Pipeline'}.
      </p>
      <p className="karma-sub">{`Every invitation someone opens earns it +${KARMA_WEIGHTS.invitation_opened} more.`}</p>
      <RankLink variant="home" who={who} />
    </section>
  );
}
