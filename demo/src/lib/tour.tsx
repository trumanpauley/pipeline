import { ENTERPRISE } from './mode';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { routesTo, sharedPipelines } from '../data/graph';
import type { Membership } from '../data/ledger';
import { JOHN_ID } from '../data/people';
import { usePath } from './router';

/**
 * The guided pitch. It does not replace the app: each stage sends the visitor to a real screen,
 * points at the control to use, and moves on when they have actually done it.
 */
export type StageId = 'pipelines' | 'comfort' | 'connections' | 'spend' | 'refund' | 'help' | 'karma' | 'sponsored';
export const STAGES: { id: StageId; icon: 'grid' | 'dial' | 'network' | 'handshake' | 'zap' | 'refund' | 'school'; title: string; blurb: string; task: string; done: string; cta: string }[] = [
  { id: 'pipelines', icon: 'grid', title: 'Your Pipelines',
    blurb: 'Your teams, clubs, house, classes, and jobs, each one a community you already belong to.',
    task: 'Open any Pipeline.', done: 'Every Pipeline has updates, people, and opportunities.', cta: 'Show me' },
  { id: 'comfort', icon: 'dial', title: 'Build your network',
    blurb: 'Tell Pipeline, privately, how comfortable you would feel reaching out to someone. It is how Pipeline learns who you can actually reach.',
    task: 'Rate how comfortable you would feel reaching out to {name}.', done: 'Private to you. Now see how Pipeline uses it.', cta: 'Show me' },
  { id: 'connections', icon: 'network', title: 'Discover for free',
    blurb: 'Search anyone and a route lights up through the people and Pipelines you already share. Searching is always free.',
    task: 'Watch the connection appear.', done: 'Found for free. Karma only comes in when you ask for an introduction.', cta: 'Show me' },
  { id: 'spend', icon: 'zap', title: 'Spend karma to connect',
    blurb: 'For this step you are an independent member. Asking someone to introduce you costs karma, held in reserve while you wait.',
    task: 'Tap Request introduction and send it.', done: 'Reserved, not spent. The introducer has been notified.', cta: 'Show me' },
  { id: 'refund', icon: 'refund', title: 'Refunded if it falls through',
    blurb: 'If the introduction is declined or expires, every karma comes back, and the introducer earns nothing.',
    task: 'Under Demo, tap Declined.', done: 'Refunded in full. Karma is only spent when help actually happens.', cta: 'Show me' },
  { id: 'help', icon: 'handshake', title: 'Earn karma by helping',
    blurb: 'Members ask for advice, introductions, and referrals. Help someone and, once they confirm, you earn karma paid from their funding.',
    task: 'Tap Help on a request and send your reply.', done: 'Once they confirm, it counts.', cta: 'Show me' },
  { id: 'karma', icon: 'zap', title: 'Your lifetime record',
    blurb: 'Karma balance is what you can spend, and it is private. Lifetime karma earned is your public record of contributions, and spending never lowers it.',
    task: 'Open your karma to compare the two.', done: 'Spend freely. Your record stays.', cta: 'Show me' },
  { id: 'sponsored', icon: 'school', title: 'Sponsored by your university',
    blurb: 'Universities can buy karma to sponsor their members. Harvard’s reserve pays your helpers, so your own balance is untouched.',
    task: 'Request the same introduction, now covered by Harvard.', done: 'Harvard’s reserve pays the introducer. Your balance and lifetime karma stay yours.', cta: 'Show me' },
];

/** The demo's example search, and the person Pipeline would first ask you to introduce you. */
export const TOUR_QUERY = 'SpaceX';
export const TOUR_TARGET = 'zoe';
export const tourVia = (): string => routesTo(TOUR_TARGET)[0].path[1];

export interface TourActions {
  go: (path: string) => void;
  openSearch: (query: string) => void;
  closeOverlays: () => void;
  openKarma: () => void;
  openBuilder: (pipeline: string, startWith?: string, batch?: number) => void;
  setMembership: (m: Membership) => void;
  /** Is an introduction to the tour's target already pending or done? */
  hasRequest: () => boolean;
  /** Make sure there is a pending introduction to refund (used if the visitor skipped ahead). */
  ensurePending: () => void;
  /** The next open request that earns karma, if any. */
  nextRequest: () => { id: string; pipeline: string; postId: string } | null;
}

type Phase = 'intro' | 'task' | 'done' | 'finale';

interface Tour {
  active: boolean;
  stage: number;
  phase: Phase;
  welcome: boolean;
  setActions: (a: TourActions) => void;
  start: (from?: number) => void;
  skip: () => void;
  dismissWelcome: () => void;
  begin: () => void;      // intro → task (runs the stage's navigation)
  next: () => void;
  back: () => void;
  emit: (event: string) => void;
}

const Ctx = createContext<Tour | null>(null);

export function TourProvider({ children, resetNonce }: { children: ReactNode; resetNonce: number }) {
  const path = usePath();
  const [active, setActive] = useState(false);
  const [stage, setStage] = useState(0);
  const [phase, setPhase] = useState<Phase>('intro');
  const [welcome, setWelcome] = useState(false);
  const actions = useRef<TourActions | null>(null);
  const setActions = useCallback((a: TourActions) => { actions.current = a; }, []);

  // Offer the tour shortly after the demo opens, and again after every reset.
  useEffect(() => {
    setActive(false); setStage(0); setPhase('intro');
    if (ENTERPRISE) return;
    const t = window.setTimeout(() => setWelcome(true), 1400);
    return () => window.clearTimeout(t);
  }, [resetNonce]);

  const finishTask = useCallback((s: number) => {
    setPhase((p) => (p === 'task' && s === stageRef.current ? 'done' : p));
  }, []);
  const stageRef = useRef(0);
  stageRef.current = stage;

  const start = useCallback((from = 0) => {
    setWelcome(false); actions.current?.closeOverlays(); actions.current?.go('/');
    setStage(from); setPhase('intro'); setActive(true);
  }, []);
  const skip = useCallback(() => { setActive(false); setWelcome(false); actions.current?.setMembership('institution'); }, []);
  const dismissWelcome = useCallback(() => setWelcome(false), []);

  const begin = useCallback(() => {
    const a = actions.current;
    const id = STAGES[stageRef.current].id;
    setPhase('task');
    if (!a) return;
    if (id === 'pipelines') { a.closeOverlays(); a.go('/'); }
    else if (id === 'comfort') {
      a.closeOverlays();
      const via = tourVia();
      const pipeline = sharedPipelines(JOHN_ID, via)[0] ?? 'college';
      a.go(`/pipelines/${pipeline}`);
      a.openBuilder(pipeline, via, 3);
    } else if (id === 'connections') { a.closeOverlays(); a.openSearch(TOUR_QUERY); }
    else if (id === 'spend') {
      a.closeOverlays(); a.setMembership('independent');
      if (a.hasRequest()) setPhase('done'); else a.openSearch(TOUR_QUERY);
    } else if (id === 'refund') {
      a.closeOverlays(); a.setMembership('independent'); a.ensurePending(); a.openSearch(TOUR_QUERY);
    } else if (id === 'sponsored') {
      a.closeOverlays(); a.setMembership('institution'); a.openSearch(TOUR_QUERY);
    } else if (id === 'help') {
      a.closeOverlays();
      const r = a.nextRequest();
      if (r) a.go(`/pipelines/${r.pipeline}`); else setPhase('done');
    } else if (id === 'karma') { a.closeOverlays(); a.openKarma(); }
  }, []);

  const next = useCallback(() => {
    if (stageRef.current >= STAGES.length - 1) { setPhase('finale'); actions.current?.closeOverlays(); return; }
    setStage((s) => s + 1); setPhase('intro');
  }, []);
  const back = useCallback(() => {
    if (phase === 'finale') { setPhase('done'); return; }
    setStage((s) => Math.max(0, s - 1)); setPhase('intro');
  }, [phase]);

  const emit = useCallback((event: string) => {
    if (!active) return;
    const id = STAGES[stageRef.current].id;
    if ((id === 'comfort' && event === 'rated')
      || (id === 'connections' && event === 'routeRevealed')
      || (id === 'spend' && event === 'requested')
      || (id === 'sponsored' && event === 'requested')
      || (id === 'refund' && event === 'refunded')
      || (id === 'help' && event === 'helpSent')
      || (id === 'karma' && event === 'karmaOpened')) finishTask(stageRef.current);
  }, [active, finishTask]);

  // Opening a Pipeline completes stage one.
  useEffect(() => {
    if (active && phase === 'task' && STAGES[stage].id === 'pipelines' && path.startsWith('/pipelines/')) finishTask(stage);
  }, [active, phase, stage, path, finishTask]);

  const value = useMemo<Tour>(() => ({ active, stage, phase, welcome, setActions, start, skip, dismissWelcome, begin, next, back, emit }),
    [active, stage, phase, welcome, setActions, start, skip, dismissWelcome, begin, next, back, emit]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTour(): Tour {
  const t = useContext(Ctx);
  if (!t) throw new Error('TourProvider missing');
  return t;
}
