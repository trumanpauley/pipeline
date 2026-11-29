import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { COPY } from '../config/experiment';
import type { ExperimentInfo } from '../lib/api';
import { Button } from './ui';
import { NetworkBackground } from './NetworkBackground';

// Timeline (ms). The whole sequence takes ~5.5s; the button works throughout and
// any tap skips straight to the end.
const T = {
  typeStart: 750, // after the headline has settled
  bodyMsPerChar: 38,
  buttonFade: 300, // pause after the sentence before the button fades in
  followDelay: 300,
  followMsPerChar: 32,
};

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Types `text` once `run` is true. The full sentence is always laid out (the
 * untyped tail is invisible), so nothing reflows while it types. Screen readers
 * get the whole sentence immediately.
 *
 * The caret is a real element that exists only while letters are being added,
 * so it can never be left behind. (It used to be a pseudo-element faded out
 * with a CSS transition; iOS Safari and in-app browsers don't always repaint
 * that, which left a frozen caret on screen.) If the browser pauses the page
 * mid-typing (a background tab, an in-app browser loading off screen), the
 * sentence is completed at once instead of resuming with a caret.
 */
function Typewriter({
  text,
  run,
  instant,
  msPerChar,
  onDone,
  className,
}: {
  text: string;
  run: boolean;
  instant: boolean;
  msPerChar: number;
  onDone: () => void;
  className?: string;
}) {
  const [count, setCount] = useState(instant ? text.length : 0);
  const done = count >= text.length;
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    if (instant) setCount(text.length);
  }, [instant, text.length]);

  useEffect(() => {
    if (!run || instant) return;
    // Steady cadence: one letter per interval, at most one per frame, so the
    // caret never jumps after a dropped frame.
    let raf = 0;
    let n = 1;
    let last = performance.now();
    const finish = () => {
      cancelAnimationFrame(raf);
      n = text.length;
      setCount(text.length);
    };
    setCount(1);
    const tick = (now: number) => {
      if (now - last > 1000) return finish(); // the page was frozen or hidden
      if (now - last >= msPerChar) {
        n += 1;
        last = now - Math.min(now - last - msPerChar, msPerChar / 2);
        setCount(n);
      }
      if (n < text.length) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const onHide = () => document.visibilityState === 'hidden' && finish();
    document.addEventListener('visibilitychange', onHide);
    // Backstop if animation frames stop entirely: timers still fire.
    const backstop = window.setTimeout(finish, text.length * msPerChar + 2000);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(backstop);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [run, instant, msPerChar, text.length]);

  useEffect(() => {
    if (done) doneRef.current();
  }, [done]);

  return (
    <p className={`typewriter ${className ?? ''}`}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {text.slice(0, count)}
        {run && !instant && !done && <span className="tw-caret" />}
        <span className="tw-rest">{text.slice(count)}</span>
      </span>
    </p>
  );
}

/** The invitation landing: inviter's name, a typed line, then the way in. */
export function LandingIntro({ senderName, onEnter, experiment, slot }: { senderName: string | null; onEnter: () => void; experiment?: ExperimentInfo | null; slot?: ReactNode }) {
  const firstName = senderName?.trim().split(/\s+/)[0] || null;
  // Community experiments lead with the community, not with Pipeline.
  const community = experiment?.community_name?.trim() || null;
  const title = experiment?.public_title?.trim() || (community ? `The ${community} Network Experiment` : null);
  const bodyText = community
    ? experiment?.welcome_message?.trim() || COPY.communityBody(community)
    : COPY.landingBody;
  const [instant, setInstant] = useState(prefersReducedMotion);
  const [typing, setTyping] = useState(false);
  const [bodyDone, setBodyDone] = useState(false);
  const [showButton, setShowButton] = useState(false);
  const [typingFollow, setTypingFollow] = useState(false);
  const [followDone, setFollowDone] = useState(false);

  // Any tap, key or focus on the button finishes the sequence at once.
  const skip = useCallback(() => setInstant(true), []);

  useEffect(() => {
    if (instant) return;
    const t = window.setTimeout(() => setTyping(true), T.typeStart);
    return () => window.clearTimeout(t);
  }, [instant]);

  useEffect(() => {
    if (instant) {
      setBodyDone(true);
      setShowButton(true);
      setFollowDone(true);
      return;
    }
    if (!bodyDone) return;
    const a = window.setTimeout(() => setShowButton(true), T.buttonFade);
    const b = window.setTimeout(() => setTypingFollow(true), T.buttonFade + T.followDelay);
    return () => {
      window.clearTimeout(a);
      window.clearTimeout(b);
    };
  }, [bodyDone, instant]);

  // A tap anywhere on the page (the background included) or any key finishes it too.
  useEffect(() => {
    if (instant) return;
    const finish = () => setInstant(true);
    window.addEventListener('keydown', finish);
    window.addEventListener('pointerdown', finish);
    return () => {
      window.removeEventListener('keydown', finish);
      window.removeEventListener('pointerdown', finish);
    };
  }, [instant]);

  return (
    <div className={`landing-intro ${instant ? 'is-instant' : ''}`}>
      {/* A quiet, slowly moving network behind the invitation (replaces the static illustration). */}
      <NetworkBackground />
      <div className="stack text-center">
        {community && title ? (
          <>
            <p className="eyebrow fade-up" style={{ animationDelay: instant ? '0s' : '.2s' }}>
              {firstName ? `${firstName} invited you to` : 'You’re invited to'}
            </p>
            <h1 className="display landing-title fade-up" style={{ animationDelay: instant ? '0s' : '.35s' }}>{title}</h1>
            <p className="landing-tagline fade-up" style={{ animationDelay: instant ? '0s' : '.5s' }}>{COPY.communityTagline}</p>
          </>
        ) : (
          <h1 className="display landing-title fade-up" style={{ animationDelay: instant ? '0s' : '.35s' }}>
            {COPY.landingTitle(firstName)}
          </h1>
        )}
        <Typewriter
          className="muted landing-body"
          text={bodyText}
          run={typing}
          instant={instant}
          msPerChar={T.bodyMsPerChar}
          onDone={() => setBodyDone(true)}
        />
      </div>
      {/* Optional extra (the compact group leaderboard); fades in with the button. Nothing is rendered without it. */}
      {slot && <div className={`landing-slot ${showButton ? 'is-shown' : ''}`}>{slot}</div>}
      <div className="landing-actions">
        {/* Always in the DOM and clickable, so nobody has to wait for the animation. */}
        <div className={`landing-cta ${showButton ? 'is-shown' : ''}`} onFocus={skip}>
          <Button onClick={onEnter}>{COPY.landingCta}</Button>
        </div>
        <Typewriter
          className="landing-follow"
          text={community ? COPY.communityFollow : COPY.landingFollow}
          run={typingFollow}
          instant={instant}
          msPerChar={T.followMsPerChar}
          onDone={() => setFollowDone(true)}
        />
        <p className={`fine landing-meta ${followDone ? 'is-shown' : ''}`}>{community ? COPY.communityDisclosure : COPY.landingMeta}</p>
      </div>
    </div>
  );
}
