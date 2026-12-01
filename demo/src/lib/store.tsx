import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ComfortEntry, Ratings } from '../data/comfort';
import { BASE_PIPELINE_KARMA, JOHN_KARMA, KARMA_VALUES, rankOf, STARTING_LOG, type HelpRequest } from '../data/karma';
import { NOTICES, POSTS } from '../data/pipelines';
import type { Notice, Post } from '../data/types';

/**
 * In-memory demo state. Nothing is sent anywhere: sent introductions, joined Pipelines,
 * new posts and karma live only in this tab, and "Reset demo" puts everything back.
 */
export interface EarnResult {
  request: HelpRequest;
  points: number;
  personalBefore: number;
  personalAfter: number;
  pipelineBefore: number;
  pipelineAfter: number;
  rankBefore: number;
  rankAfter: number;
}

export interface ContributionLog { id: string; label: string; pipeline: string; points: number; fresh: boolean }

interface Store {
  joined: string[];
  join: (id: string) => void;
  leave: (id: string) => void;
  posts: Post[];
  addAsk: (pipeline: string, text: string) => void;
  helped: Set<string>;
  toggleHelp: (postId: string) => void;
  intros: Record<string, { via: string | null; message: string }>;
  sendIntro: (target: string, via: string | null, message: string) => void;
  notices: Notice[];
  unread: number;
  markRead: () => void;

  /** John's private comfort answers (directional, session only). */
  comfort: Ratings;
  rate: (id: string, entry: ComfortEntry) => void;

  /** Karma */
  personalKarma: number;
  pipelineKarma: Record<string, number>;
  earned: Record<string, number>;
  log: ContributionLog[];
  earn: (request: HelpRequest) => EarnResult | null;

  /** Guidance */
  hintsOn: boolean;
  setHintsOn: (on: boolean) => void;
  seenTips: Set<string>;
  markTip: (id: string) => void;

  resetNonce: number;
  reset: () => void;
}

const Ctx = createContext<Store | null>(null);

const MINE = ['baseball', 'dunster', 'college', 'chess', 'es139', 'intern'];
const startLog = (): ContributionLog[] => STARTING_LOG.map((l, i) => ({ id: `start-${i}`, ...l, fresh: false }));

export function StoreProvider({ children }: { children: ReactNode }) {
  const [joined, setJoined] = useState<string[]>(MINE);
  const [posts, setPosts] = useState<Post[]>(POSTS);
  const [helped, setHelped] = useState<Set<string>>(new Set());
  const [intros, setIntros] = useState<Store['intros']>({});
  const [extra, setExtra] = useState<Notice[]>([]);
  const [read, setRead] = useState(false);

  const [personal, setPersonal] = useState(JOHN_KARMA);
  const [totals, setTotals] = useState<Record<string, number>>(BASE_PIPELINE_KARMA);
  const [earned, setEarned] = useState<Record<string, number>>({});
  const [log, setLog] = useState<ContributionLog[]>(startLog);
  const [hintsOn, setHintsOn] = useState(true);
  const [seenTips, setSeenTips] = useState<Set<string>>(new Set());
  const [comfort, setComfort] = useState<Ratings>({});
  const [resetNonce, setResetNonce] = useState(0);

  // The latest karma values, readable synchronously so one contribution can never be counted twice.
  const live = useRef({ personal: JOHN_KARMA, totals: BASE_PIPELINE_KARMA, earned: {} as Record<string, number> });

  const join = useCallback((id: string) => setJoined((j) => (j.includes(id) ? j : [...j, id])), []);
  const leave = useCallback((id: string) => setJoined((j) => j.filter((x) => x !== id)), []);

  const addAsk = useCallback((pipeline: string, text: string) => {
    setPosts((p) => [{ id: `me-${Date.now()}`, pipeline, author: 'john', kind: 'ask', text, ago: 'now' }, ...p]);
  }, []);

  const toggleHelp = useCallback((postId: string) => {
    setHelped((h) => {
      const n = new Set(h);
      if (n.has(postId)) n.delete(postId); else n.add(postId);
      return n;
    });
  }, []);

  const sendIntro = useCallback((target: string, via: string | null, message: string) => {
    setIntros((i) => ({ ...i, [target]: { via, message } }));
    setExtra((e) => [
      { id: `intro-${target}`, kind: 'intro', person: target, ago: 'now',
        text: via ? 'Your introduction request was sent (simulated).' : 'Your message was sent (simulated).' },
      ...e,
    ]);
    setRead(false);
  }, []);

  const earn = useCallback((request: HelpRequest): EarnResult | null => {
    const cur = live.current;
    if (cur.earned[request.id]) return null; // one confirmed contribution earns karma once
    const points = KARMA_VALUES[request.kind].points;
    const pipelineBefore = cur.totals[request.pipeline] ?? 0;
    const result: EarnResult = {
      request, points,
      personalBefore: cur.personal, personalAfter: cur.personal + points,
      pipelineBefore, pipelineAfter: pipelineBefore + points,
      rankBefore: rankOf(cur.totals, request.pipeline),
      rankAfter: rankOf({ ...cur.totals, [request.pipeline]: pipelineBefore + points }, request.pipeline),
    };
    live.current = {
      personal: result.personalAfter,
      totals: { ...cur.totals, [request.pipeline]: result.pipelineAfter },
      earned: { ...cur.earned, [request.id]: points },
    };
    setPersonal(result.personalAfter);
    setTotals(live.current.totals);
    setEarned(live.current.earned);
    const labels = { answer: 'Helpful answer', intro: 'Successful introduction', referral: 'Completed referral' } as const;
    setLog((l) => [{ id: request.id, label: labels[request.kind], pipeline: request.pipeline, points, fresh: true }, ...l]);
    // Activity: the asker says thanks in the Pipeline, and a notification arrives.
    setPosts((p) => [
      { id: `thanks-${request.id}`, pipeline: request.pipeline, author: request.asker, kind: 'win', text: request.thankPost, ago: 'now' },
      ...p,
    ]);
    setExtra((e) => [
      { id: `karma-${request.id}`, kind: 'update', pipeline: request.pipeline, person: request.asker, ago: 'now',
        text: `${request.thanks} You earned +${points} karma.` },
      ...e,
    ]);
    setRead(false);
    return result;
  }, []);

  const rate = useCallback((id: string, entry: ComfortEntry) => {
    setComfort((c) => {
      // Skipping never overwrites a real answer: "not now" is not the same as rated, or not known.
      if (entry.kind === 'skipped' && c[id] && c[id].kind !== 'skipped') return c;
      return { ...c, [id]: entry };
    });
  }, []);

  const markTip = useCallback((id: string) => setSeenTips((s) => (s.has(id) ? s : new Set(s).add(id))), []);

  const reset = useCallback(() => {
    live.current = { personal: JOHN_KARMA, totals: BASE_PIPELINE_KARMA, earned: {} };
    setJoined(MINE); setPosts(POSTS); setHelped(new Set()); setIntros({}); setExtra([]); setRead(false);
    setPersonal(JOHN_KARMA); setTotals(BASE_PIPELINE_KARMA); setEarned({}); setLog(startLog());
    setSeenTips(new Set()); setHintsOn(true); setComfort({});
    setResetNonce((n) => n + 1);
  }, []);

  const notices = useMemo(() => [...extra, ...NOTICES], [extra]);
  const unread = read ? 0 : notices.length;

  const value: Store = {
    joined, join, leave, posts, addAsk, helped, toggleHelp, intros, sendIntro, notices, unread,
    markRead: () => setRead(true),
    comfort, rate,
    personalKarma: personal, pipelineKarma: totals, earned, log, earn,
    hintsOn, setHintsOn, seenTips, markTip, resetNonce, reset,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('StoreProvider missing');
  return s;
}
