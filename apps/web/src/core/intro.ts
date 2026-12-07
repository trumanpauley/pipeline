import type { IntroStatus } from '../api/types';

/**
 * The introduction state machine (contract D6, COMMERCIAL_ARCHITECTURE §5), as pure functions.
 *
 *   pending ─forward→ forwarded ─forward→ … (current_hop reaches the target)
 *      │                 │                      └─accept (target)→ accepted ─confirm (target)→ completed  [settle]
 *      ├─cancel (requester, before any forward)→ cancelled                                                [refund]
 *      ├─decline (current intermediary or target)→ declined                                               [refund]
 *      └─expire (system, at expires_at)→ expired                                                         [refund]
 *   completed | declined | expired ─dispute (requester or intermediary, within the window)→ disputed
 *
 * `current_hop` indexes the route's intermediaries; when it equals their count the request is with the target.
 */

export interface IntroCore {
  requester: string;
  target: string;
  route: string[]; // intermediaries, in order
  current_hop: number;
  status: IntroStatus;
  expires_at: string;
  resolved_at: string | null;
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
  i: T, action: IntroAction, actor: string, now: Date, disputeWindowDays: number,
): TransitionResult<T> {
  const nowIso = now.toISOString();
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
      return { next: { ...i, current_hop: i.current_hop + 1, status: 'forwarded' }, effect: 'none' };
    }

    case 'decline': {
      if (!open) throw new IntroError('invalid_state');
      if (expired) throw new IntroError('invalid_state');
      if (currentActor(i) !== actor) throw new IntroError('forbidden');
      if (i.status === 'accepted') throw new IntroError('invalid_state'); // after accepting, the target confirms or lets it expire
      return close('declined', 'refund');
    }

    case 'accept': {
      if (actor !== i.target) throw new IntroError('forbidden');
      if (!open || i.status === 'accepted' || !atTarget(i) || expired) throw new IntroError('invalid_state');
      return { next: { ...i, status: 'accepted' }, effect: 'none' };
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
      if (actor !== i.requester && !i.route.includes(actor)) throw new IntroError('forbidden');
      if (!['completed', 'declined', 'expired'].includes(i.status) || !i.resolved_at) throw new IntroError('invalid_state');
      const windowEnd = Date.parse(i.resolved_at) + disputeWindowDays * 86_400_000;
      if (now.getTime() > windowEnd) throw new IntroError('invalid_state');
      return { next: { ...i, status: 'disputed' }, effect: 'none' };
    }
  }
}
