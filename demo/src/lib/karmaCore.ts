import { ECONOMY, heldByInstitution, reservedOf, type IntroRequest, type IntroStatus, type RequestKind } from '../data/economy';
import { balanceOf, fundingOf, institutionPaidOut, lifetimeOf, pipelineTotals, SEEDS, type Membership, type Transfer } from '../data/ledger';
import { JOHN_ID, PEOPLE_BY_ID } from '../data/people';

/**
 * The pure karma state machine behind the demo store (lib/store.tsx). No React here, so it can be unit tested.
 * Live activity is a list of completed-help transfers plus the requests that hold karma while pending; every
 * number shown (balance, lifetime, Pipeline totals, institutional reserve) is derived from it with the seeded history.
 */
export interface Live { txns: Transfer[]; requests: IntroRequest[]; membership: Membership; seq: number }
export const FRESH: Live = { txns: [], requests: [], membership: ECONOMY.defaultMembership, seq: 0 };

/** Everything karma-related, derived from the ledger in one place. */
export function derive(c: Live) {
  const all = [...c.txns, ...SEEDS[c.membership]];
  const balance = balanceOf(all, JOHN_ID);
  const held = reservedOf(c.requests);
  return {
    all, balance, held, available: Math.max(0, balance - held),
    lifetime: lifetimeOf(all, JOHN_ID), totals: pipelineTotals(all),
    reserveLeft: (id: string) => (ECONOMY.institutions[id]?.allocation ?? 0) - institutionPaidOut(all, id) - heldByInstitution(c.requests, id),
  };
}

/** Record one confirmed contribution. Returns null if this transfer id was already recorded (karma is earned once). */
export function addTransfer(cur: Live, tx: Transfer): Live | null {
  if (cur.txns.some((t) => t.id === tx.id)) return null;
  return { ...cur, txns: [tx, ...cur.txns] };
}

export interface RequestArgs { kind: RequestKind; target: string; via: string[]; message: string; price: number; pipeline: string }

/**
 * Reserve the price of a new request from the right source: John's own balance when independent, or his sponsor's
 * reserve when covered. Returns null for a duplicate live request (pending or completed) or when funds are short.
 */
export function reserveRequest(cur: Live, { kind, target, via, message, price, pipeline }: RequestArgs): { next: Live; req: IntroRequest } | null {
  if (cur.requests.some((r) => r.kind === kind && r.target === target && (r.status === 'pending' || r.status === 'completed'))) return null;
  const funding = fundingOf(JOHN_ID, cur.membership);
  const d = derive(cur);
  if (funding.kind === 'personal' ? d.available < price : funding.kind === 'institution' ? d.reserveLeft(funding.id) < price : true) return null;
  const covered = funding.kind === 'institution';
  const req: IntroRequest = { id: `ir-${cur.seq + 1}-${target}`, kind, target, via, pipeline, price, funding, covered, message, status: 'pending' };
  return { next: { ...cur, seq: cur.seq + 1, requests: [req, ...cur.requests] }, req };
}

export type Outcome = 'completed' | 'declined' | 'expired';

/**
 * Finish a pending request exactly once. Completed: each intermediary is paid `round(price / via.length)` from the
 * request's funding source (prices are per intermediary, so this divides evenly in practice). Declined or expired:
 * the hold is released in full. Returns null if the request is unknown or already resolved.
 */
export function resolveRequest(cur: Live, id: string, outcome: Outcome): { next: Live; req: IntroRequest; effective: IntroStatus; each: number } | null {
  const req = cur.requests.find((r) => r.id === id);
  if (!req || req.status !== 'pending') return null; // already resolved: never pay or refund twice
  // Policy: an unanswered new conversation is refunded unless the demo config says it is paid out.
  const effective: IntroStatus = req.kind === 'message' && outcome === 'expired' && !ECONOMY.messaging.refundIfUnanswered ? 'completed' : outcome;
  const requests = cur.requests.map((r) => (r.id === id ? { ...r, status: effective } : r));
  const each = Math.round(req.price / req.via.length);
  const txns = effective === 'completed'
    ? [...req.via.map((v): Transfer => ({
      id: `tx-${req.id}-${v}`, ref: req.id, type: req.kind === 'intro' ? 'intro' : 'conversation', helper: v, receivers: [JOHN_ID],
      pipeline: req.pipeline, value: each, funding: req.funding, fresh: true,
      note: req.kind === 'intro' ? `Introduction to ${PEOPLE_BY_ID[req.target].name}` : 'Replied to a new conversation',
    })).filter((t) => !cur.txns.some((x) => x.id === t.id)), ...cur.txns]
    : cur.txns;
  return { next: { ...cur, requests, txns }, req, effective, each };
}
