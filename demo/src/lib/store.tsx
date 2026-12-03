import { ENTERPRISE } from './mode';
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ComfortEntry, Ratings } from '../data/comfort';
import { ECONOMY, heldByInstitution, reservedOf, type IntroMoment, type IntroRequest, type LedgerEntry, type RequestKind } from '../data/economy';
import {
  balanceOf, fundingOf, institutionPaidOut, lifetimeOf, pipelineTotals, SEEDS, type Funding, type Membership, type Transfer,
  SPONSOR_ID,
} from '../data/ledger';
import { KARMA_VALUES, rankOf, type HelpRequest } from '../data/karma';
import { JOHN_ID, PEOPLE_BY_ID } from '../data/people';
import { NOTICES, POSTS } from '../data/pipelines';
import type { Notice, Post } from '../data/types';

/**
 * In-memory demo state. Nothing is sent anywhere: sent introductions, joined Pipelines, new posts and karma
 * live only in this tab, and "Reset demo" puts everything back.
 *
 * Karma is never stored as a number. Live activity is a list of completed-help transfers (plus the requests
 * that hold karma while pending); the balance, lifetime karma, Pipeline totals and institutional reserve are
 * all derived from it together with the seeded history in data/ledger.ts.
 */
export interface EarnResult {
  request: HelpRequest;
  points: number;
  personalBefore: number;
  personalAfter: number;
  lifetimeBefore: number;
  lifetimeAfter: number;
  pipelineBefore: number;
  pipelineAfter: number;
  rankBefore: number;
  rankAfter: number;
  /** Who paid for the help: the asker's own karma or their institution's sponsorship. */
  funding: Funding;
}

export interface ContributionLog { id: string; label: string; pipeline: string; points: number; fresh: boolean }
export interface ReceivedLog { id: string; helper: string; note: string; pipeline: string; fresh: boolean }

export interface InstitutionView { id: string; name: string; allocation: number; paidOut: number; held: number; available: number }

interface Store {
  joined: string[];
  join: (id: string) => void;
  leave: (id: string) => void;
  posts: Post[];
  addAsk: (pipeline: string, text: string) => void;
  helped: Set<string>;
  toggleHelp: (postId: string) => void;
  /** Free follow-up messages inside a conversation that is already open. */
  intros: Record<string, { via: string | null; message: string }>;
  sendIntro: (target: string, via: string | null, message: string) => void;
  notices: Notice[];
  unread: number;
  markRead: () => void;

  /** John's private comfort answers (directional, session only). */
  comfort: Ratings;
  rate: (id: string, entry: ComfortEntry) => void;

  /** Karma, all derived from the ledger. */
  /** Every transfer (live + seeded history). Public metrics for any person are selectors over this. */
  transfers: Transfer[];
  /** Private to John: what he can spend. Not a measure of generosity. */
  balanceKarma: number;
  /** John's balance minus what pending requests are holding. */
  availableKarma: number;
  reservedKarma: number;
  /** Public: what John has earned by helping, independent of spending. */
  lifetimeKarma: number;
  pipelineKarma: Record<string, number>;
  /** Help requests John has completed, keyed by request id. */
  earned: Record<string, number>;
  /** John's contributions (help provided) and help received. */
  log: ContributionLog[];
  received: ReceivedLog[];
  institution: InstitutionView;
  earn: (request: HelpRequest) => EarnResult | null;

  /** Introductions and conversations. */
  membership: Membership;
  setMembership: (m: Membership) => void;
  requests: IntroRequest[];
  ledger: LedgerEntry[];
  requestKarma: (a: { kind: RequestKind; target: string; via: string[]; message: string; price: number; pipeline: string }) => IntroRequest | null;
  resolveIntro: (id: string, outcome: 'completed' | 'declined' | 'expired') => IntroMoment | null;
  moment: IntroMoment | null;
  clearMoment: () => void;

  /** Guidance */
  hintsOn: boolean;
  setHintsOn: (on: boolean) => void;
  seenTips: Set<string>;
  markTip: (id: string) => void;

  resetNonce: number;
  reset: () => void;
}

const Ctx = createContext<Store | null>(null);

const MINE = ENTERPRISE ? ['ngtech', 'leadership', 'gtm', 'hbs', 'salesforce', 'fintech', 'partners', 'revleaders'] : ['baseball', 'dunster', 'college', 'chess', 'es139', 'intern'];

interface Live { txns: Transfer[]; requests: IntroRequest[]; membership: Membership; seq: number }
const FRESH: Live = { txns: [], requests: [], membership: ECONOMY.defaultMembership, seq: 0 };

/** Everything karma-related, derived from the ledger in one place. */
function derive(c: Live) {
  const all = [...c.txns, ...SEEDS[c.membership]];
  const balance = balanceOf(all, JOHN_ID);
  const held = reservedOf(c.requests);
  return {
    all, balance, held, available: Math.max(0, balance - held),
    lifetime: lifetimeOf(all, JOHN_ID), totals: pipelineTotals(all),
    reserveLeft: (id: string) => (ECONOMY.institutions[id]?.allocation ?? 0) - institutionPaidOut(all, id) - heldByInstitution(c.requests, id),
  };
}

const first = (id: string) => PEOPLE_BY_ID[id].name.replace(/^(Dr\.|Prof\.)\s+/, '').split(' ')[0];

export function StoreProvider({ children }: { children: ReactNode }) {
  const [joined, setJoined] = useState<string[]>(MINE);
  const [posts, setPosts] = useState<Post[]>(POSTS);
  const [helped, setHelped] = useState<Set<string>>(new Set());
  const [intros, setIntros] = useState<Store['intros']>({});
  const [extra, setExtra] = useState<Notice[]>([]);
  const [read, setRead] = useState(false);
  const [hintsOn, setHintsOn] = useState(true);
  const [seenTips, setSeenTips] = useState<Set<string>>(new Set());
  const [comfort, setComfort] = useState<Ratings>({});
  const [resetNonce, setResetNonce] = useState(0);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [moment, setMoment] = useState<IntroMoment | null>(null);
  const [state, setState] = useState<Live>(FRESH);

  // The latest values, readable synchronously so one request can never be charged, paid, or refunded twice.
  const live = useRef<Live>(FRESH);
  const commit = (next: Live) => { live.current = next; setState(next); };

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

  const note = (n: Notice) => { setExtra((e) => [n, ...e]); setRead(false); };

  const sendIntro = useCallback((target: string, via: string | null, message: string) => {
    setIntros((i) => ({ ...i, [target]: { via, message } }));
    note({ id: `intro-${target}`, kind: 'intro', person: target, ago: 'now',
      text: via ? 'Your introduction request was sent (simulated).' : 'Your message was sent in your open conversation. No karma needed (simulated).' });
  }, []);

  /** John helps someone and the asker confirms. The karma comes from the ASKER's funding source, once. */
  const earn = useCallback((request: HelpRequest): EarnResult | null => {
    const cur = live.current;
    const id = `tx-${request.id}`;
    if (cur.txns.some((t) => t.id === id)) return null; // one confirmed contribution earns karma once
    const before = derive(cur);
    const asker = first(request.asker);
    const tx: Transfer = {
      id, ref: request.id, type: request.kind, helper: JOHN_ID, receivers: [request.asker], pipeline: request.pipeline,
      value: KARMA_VALUES[request.kind].points, funding: fundingOf(request.asker), fresh: true,
      note: request.kind === 'answer' ? `Answered ${asker}’s question` : request.kind === 'intro'
        ? `Introduced ${asker} to ${first(request.connect!)}` : `Referred ${asker} to ${request.org}`,
    };
    const next = { ...cur, txns: [tx, ...cur.txns] };
    const after = derive(next);
    commit(next);
    const pBefore = before.totals[request.pipeline] ?? 0;
    const pAfter = after.totals[request.pipeline] ?? 0;
    // Activity: the asker says thanks in the Pipeline, and a notification arrives.
    setPosts((p) => [{ id: `thanks-${request.id}`, pipeline: request.pipeline, author: request.asker, kind: 'win', text: request.thankPost, ago: 'now' }, ...p]);
    note({ id: `karma-${request.id}`, kind: 'update', pipeline: request.pipeline, person: request.asker, ago: 'now',
      text: `${request.thanks} You earned +${tx.value} karma.` });
    return {
      request, points: tx.value, personalBefore: before.available, personalAfter: after.available,
      lifetimeBefore: before.lifetime, lifetimeAfter: after.lifetime, pipelineBefore: pBefore, pipelineAfter: pAfter,
      rankBefore: rankOf(before.totals, request.pipeline), rankAfter: rankOf(after.totals, request.pipeline), funding: tx.funding,
    };
  }, []);

  const setMembership = useCallback((m: Membership) => commit({ ...live.current, membership: m }), []);

  /**
   * Ask for an introduction or open a new conversation. The price is RESERVED from the right source: John's own
   * balance when independent, or his university's reserve when covered. Nothing is paid to anyone yet.
   */
  const requestKarma = useCallback<Store['requestKarma']>(({ kind, target, via, message, price, pipeline }) => {
    const cur = live.current;
    if (cur.requests.some((r) => r.kind === kind && r.target === target && (r.status === 'pending' || r.status === 'completed'))) return null;
    const funding = fundingOf(JOHN_ID, cur.membership);
    const d = derive(cur);
    if (funding.kind === 'personal' ? d.available < price : funding.kind === 'institution' ? d.reserveLeft(funding.id) < price : true) return null;
    const covered = funding.kind === 'institution';
    const req: IntroRequest = { id: `ir-${cur.seq + 1}-${target}`, kind, target, via, pipeline, price, funding, covered, message, status: 'pending' };
    commit({ ...cur, seq: cur.seq + 1, requests: [req, ...cur.requests] });
    const who = PEOPLE_BY_ID[target].name;
    const what = kind === 'intro' ? `introduction to ${who}` : `conversation with ${who}`;
    setLedger((l) => [{
      id: `${req.id}-reserve`, kind: covered ? 'covered' : 'reserved', fresh: true, amount: covered ? 0 : -price,
      label: covered ? `Your ${what}: covered by ${ECONOMY.sponsor}` : `Reserved for your ${what}`,
    }, ...l]);
    note({
      id: `${req.id}-sent`, kind: 'intro', person: via[0], ago: 'now',
      text: `${kind === 'intro' ? `Your introduction request to ${who} was sent through ${PEOPLE_BY_ID[via[0]].name}` : `Your message to ${who} was sent`}. ${PEOPLE_BY_ID[via[0]].name.split(' ')[0]} was notified. ${
        covered ? `Covered by ${ECONOMY.sponsor} (simulated).` : `${price} karma is reserved until it is completed (simulated).`}`,
    });
    return req;
  }, []);

  /** Finish a pending request exactly once: pay the helpers from its funding source, or release the reserve in full. */
  const resolveIntro = useCallback<Store['resolveIntro']>((id, outcome) => {
    const cur = live.current;
    const req = cur.requests.find((r) => r.id === id);
    if (!req || req.status !== 'pending') return null; // already resolved: never pay or refund twice
    // Policy: an unanswered new conversation is refunded unless the demo config says it is paid out.
    const effective = req.kind === 'message' && outcome === 'expired' && !ECONOMY.messaging.refundIfUnanswered ? 'completed' : outcome;
    const before = derive(cur);
    const requests = cur.requests.map((r) => (r.id === id ? { ...r, status: effective } : r));
    const each = Math.round(req.price / req.via.length);
    const txns = effective === 'completed'
      ? [...req.via.map((v): Transfer => ({
        id: `tx-${req.id}-${v}`, ref: req.id, type: req.kind === 'intro' ? 'intro' : 'conversation', helper: v, receivers: [JOHN_ID],
        pipeline: req.pipeline, value: each, funding: req.funding, fresh: true,
        note: req.kind === 'intro' ? `Introduction to ${PEOPLE_BY_ID[req.target].name}` : 'Replied to a new conversation',
      })).filter((t) => !cur.txns.some((x) => x.id === t.id)), ...cur.txns]
      : cur.txns;
    const next = { ...cur, requests, txns };
    commit(next);
    const after = derive(next);
    const who = PEOPLE_BY_ID[req.target].name;
    const helpers = req.via.map((v) => PEOPLE_BY_ID[v].name).join(' and ');
    let m: IntroMoment;
    if (effective === 'completed') {
      m = { kind: 'completed', request: { ...req, status: 'completed' }, reason: null, availableBefore: before.available, availableAfter: after.available,
        rewards: req.via.map((p) => ({ person: p, points: each })) };
      const done = req.kind === 'intro' ? `${helpers} introduced you to ${who}` : `${who} replied`;
      setLedger((l) => [{ id: `${req.id}-done`, kind: req.covered ? 'covered' : 'spent', fresh: true, amount: 0,
        label: req.covered ? `${done}: covered by ${ECONOMY.sponsor}` : `${done}: ${req.price} karma spent` }, ...l]);
      note({ id: `${req.id}-done`, kind: 'update', person: req.via[0], ago: 'now',
        text: `${done}. ${req.covered ? `Covered by ${ECONOMY.sponsor}.` : `${req.price} karma spent.`} ${req.via.length > 1 ? 'They each earned' : `${first(req.via[0])} earned`} +${each} karma.` });
    } else {
      const why = outcome === 'declined' ? 'declined' : 'expired';
      m = { kind: req.covered ? 'failed-covered' : 'refunded', request: { ...req, status: why }, reason: why, availableBefore: before.available, availableAfter: after.available, rewards: [] };
      if (!req.covered) setLedger((l) => [{ id: `${req.id}-refund`, kind: 'refunded', fresh: true, amount: req.price,
        label: `Refund: ${req.kind === 'intro' ? 'introduction' : 'conversation'} with ${who} ${why}` }, ...l]);
      note({ id: `${req.id}-${outcome}`, kind: 'update', person: req.via[0], ago: 'now',
        text: `Your ${req.kind === 'intro' ? 'introduction to' : 'message to'} ${who} ${outcome === 'declined' ? 'was declined' : 'expired'}. ${
          req.covered ? `${req.price} karma went back to ${ECONOMY.sponsor}'s reserve. Nothing was charged to you.` : `Your ${req.price} reserved karma was refunded in full.`}` });
    }
    setMoment(m);
    return m;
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
    commit(FRESH);
    setJoined(MINE); setPosts(POSTS); setHelped(new Set()); setIntros({}); setExtra([]); setRead(false);
    setLedger([]); setMoment(null);
    setSeenTips(new Set()); setHintsOn(true); setComfort({});
    setResetNonce((n) => n + 1);
  }, []);

  const notices = useMemo(() => [...extra, ...NOTICES], [extra]);
  const unread = read ? 0 : notices.length;

  const d = useMemo(() => derive(state), [state]);
  const earned = useMemo(() => Object.fromEntries(state.txns.filter((t) => t.helper === JOHN_ID && t.ref?.startsWith('r-')).map((t) => [t.ref!, t.value])), [state]);
  const log = useMemo<ContributionLog[]>(() => d.all.filter((t) => t.helper === JOHN_ID)
    .map((t) => ({ id: t.id, label: t.note, pipeline: t.pipeline, points: t.value, fresh: t.fresh })), [d]);
  const receivedLog = useMemo<ReceivedLog[]>(() => d.all.filter((t) => t.receivers.includes(JOHN_ID) && t.helper)
    .map((t) => ({ id: t.id, helper: t.helper!, note: t.note, pipeline: t.pipeline, fresh: t.fresh })), [d]);
  const harvard = ECONOMY.institutions[SPONSOR_ID];
  const institution: InstitutionView = {
    id: SPONSOR_ID, name: harvard.name, allocation: harvard.allocation,
    paidOut: institutionPaidOut(d.all, SPONSOR_ID), held: heldByInstitution(state.requests, SPONSOR_ID), available: d.reserveLeft(SPONSOR_ID),
  };

  const value: Store = {
    joined, join, leave, posts, addAsk, helped, toggleHelp, intros, sendIntro, notices, unread,
    markRead: () => setRead(true),
    comfort, rate,
    transfers: d.all, balanceKarma: d.balance, availableKarma: d.available, reservedKarma: d.held, lifetimeKarma: d.lifetime,
    pipelineKarma: d.totals, earned, log, received: receivedLog, institution, earn,
    membership: state.membership, setMembership, requests: state.requests, ledger, requestKarma, resolveIntro, moment, clearMoment: () => setMoment(null),
    hintsOn, setHintsOn, seenTips, markTip, resetNonce, reset,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('StoreProvider missing');
  return s;
}
