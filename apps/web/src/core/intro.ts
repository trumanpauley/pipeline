import type { IntroStatus } from '../api/types';

/**
 * The introduction state machine (contract D6, COMMERCIAL_ARCHITECTURE §5), as pure functions.
 *
 *   pending ─forward→ forwarded ─forward→ … (current_hop reaches the target)
 *      │                 │                      └─accept (target)→ accepted ─confirm (target)→ completed  [settle]
 *      │                 │                                            └─decline (target, changed mind)→ declined [refund]
 *      ├─cancel (requester, before any forward)→ cancelled                                                [refund]
 *      ├─decline (current holder)→ declined                                                               [refund]
 *      └─expire (system, at expires_at)→ expired                                                         [refund]
 *   completed ─dispute (requester, within the window)→ disputed
 *   expired, after an accept ─dispute (an intermediary, within the window)→ disputed
 *
 * `current_hop` indexes the route's intermediaries; when it equals their count the request is with the
 * target. A direct request (no intermediaries) starts with the target. Each forward resets the deadline
 * to now + per_hop hours; accepting sets it to now + confirm hours (contract §6, v0.2).
 */

export interface IntroCore {
  requester: string;
  target: string;
  route: string[]; // intermediaries, in order
  current_hop: number;
  status: IntroStatus;
  expires_at: string;
  resolved_at: string | null;
  /** Set when the target accepts; an intermediary may dispute an expiry only after an accept. */
  accepted_at: string | null;
}

export interface IntroTiming {
  perHopHours: number;
  confirmHours: number;
  disputeWindowDays: number;
}

export type IntroAction = 'forward' | 'decline' | 'accept' | 'confirm' | 'cancel' | 'expire' | 'dispute';
export type LedgerEffect = 'none' | 'refund' | 'settle';

export class IntroError extends Error {
  constructor(readonly code: 'forbidden' | 'invalid_state') { super(code); }
}

export const OPEN: readonly IntroStatus[] = ['pending', 'forwarded', 'accepted'];
export const isOpen = (s: IntroStatus) => OPEN.includes(s);

/** Who must act next: an intermediary's id, the target's id, or null when closed. */
export function currentActor(i: IntroCore): string | null {
  if (!isOpen(i.status)) return null;
  return i.current_hop < i.route.length ? i.route[i.current_hop] : i.target;
}

export function atTarget(i: IntroCore): boolean {
  return i.current_hop >= i.route.length;
}

export interface TransitionResult<T extends IntroCore> { next: T; effect: LedgerEffect }

/**
 * Applies one action by one actor. Throws `forbidden` when the actor may not do this, and
 * `invalid_state` when the request is not in a state that allows it.
 */
export function transition<T extends IntroCore>(
  i: T, action: IntroAction, actor: string, now: Date, timing: IntroTiming,
): TransitionResult<T> {
  const nowIso = now.toISOString();
  const deadline = (hours: number) => new Date(now.getTime() + hours * 3_600_000).toISOString();
  const close = (status: IntroStatus, effect: LedgerEffect): TransitionResult<T> => ({ next: { ...i, status, resolved_at: nowIso }, effect });
  const open = isOpen(i.status);
  const expired = open && now.getTime() >= Date.parse(i.expires_at);

  switch (action) {
    case 'expire':
      if (!open) throw new IntroError('invalid_state');
      if (!expired) throw new IntroError('invalid_state');
      return close('expired', 'refund');

    case 'forward': {
      if (expired) throw new IntroError('invalid_state');
      if (!open || i.status === 'accepted' || atTarget(i)) throw new IntroError('invalid_state');
      if (currentActor(i) !== actor) throw new IntroError('forbidden');
      return { next: { ...i, current_hop: i.current_hop + 1, status: 'forwarded', expires_at: deadline(timing.perHopHours) }, effect: 'none' };
    }

    case 'decline': {
      if (!open) throw new IntroError('invalid_state');
      if (expired) throw new IntroError('invalid_state');
      if (currentActor(i) !== actor) throw new IntroError('forbidden'); // while accepted, the holder is the target
      return close('declined', 'refund');
    }

    case 'accept': {
      if (actor !== i.target) throw new IntroError('forbidden');
      if (!open || i.status === 'accepted' || !atTarget(i) || expired) throw new IntroError('invalid_state');
      return { next: { ...i, status: 'accepted', accepted_at: nowIso, expires_at: deadline(timing.confirmHours) }, effect: 'none' };
    }

    case 'confirm': {
      if (actor !== i.target) throw new IntroError('forbidden'); // target only: nobody else can mint karma
      if (i.status !== 'accepted' || expired) throw new IntroError('invalid_state');
      return close('completed', 'settle');
    }

    case 'cancel': {
      if (actor !== i.requester) throw new IntroError('forbidden');
      if (i.status !== 'pending' || i.current_hop !== 0) throw new IntroError('invalid_state');
      return close('cancelled', 'refund');
    }

    case 'dispute': {
      const byRequester = actor === i.requester;
      if (!byRequester && !i.route.includes(actor)) throw new IntroError('forbidden');
      if (!i.resolved_at) throw new IntroError('invalid_state');
      // The requester disputes a completed intro; an intermediary disputes an expiry after the target had accepted.
      if (byRequester ? i.status !== 'completed' : !(i.status === 'expired' && i.accepted_at)) {
        if (i.status === 'completed' || i.status === 'expired') throw new IntroError('forbidden');
        throw new IntroError('invalid_state');
      }
      const windowEnd = Date.parse(i.resolved_at) + timing.disputeWindowDays * 86_400_000;
      if (now.getTime() > windowEnd) throw new IntroError('invalid_state');
      return { next: { ...i, status: 'disputed' }, effect: 'none' };
    }
  }
}
