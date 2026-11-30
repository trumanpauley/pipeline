import type { MyState } from './api';

/**
 * A participant's own karma, for the acknowledgment at the end of the experiment.
 *
 * This only READS what the participant's own home state already contains. It writes nothing, stores
 * nothing, and awards nothing: points exist only for actions that have happened.
 *
 * The weights and rules are the ones The Pipeline Challenge uses (landing/challenge-config.js); the
 * test `npm run test:karma-ack` fails if the numbers here ever differ from that file.
 *
 * NOT INCLUDED: the +15 for a referral that led to a completed response. The home state says who joined
 * through your links but not whether they finished (or whether the join was flagged), so it can't be
 * worked out here without a backend change. Pass `referralsCompleted` when that becomes available.
 */
export const KARMA_WEIGHTS = {
  completed_response: 10,
  invitation_opened: 2,
  referral_completed: 15,
  abc_completed: 5,
} as const;

/** The most invitations a member can earn "opened" points for (same cap as the leaderboard). */
export const MAX_OPENED_COUNTED = 10;

export interface MyKarma {
  total: number;
  completed: boolean;
  abc: boolean;
  invitationsOpened: number;
  referralsCompleted: number | null;
  /** true while referral karma isn't included in `total`. */
  partial: boolean;
}

const OPENED = new Set(['opened', 'accepted']);

/** Returns null unless the participant has finished the experiment (nothing is shown before that). */
export function myKarma(state: MyState | null | undefined, referralsCompleted: number | null = null): MyKarma | null {
  try {
    const p = state?.participant;
    if (!p || typeof p.reveal_level !== 'number' || p.reveal_level < 2) return null;   // same rule the database uses for "completed"

    const seen = new Set<string>();
    let opened = 0;
    for (const i of state?.invitations ?? []) {
      if (i?.id && !seen.has(i.id) && i.opened_at) { seen.add(i.id); opened++; }
    }
    for (const i of state?.additional?.recent ?? []) {
      if (i?.id && !seen.has(i.id) && OPENED.has(i.status)) { seen.add(i.id); opened++; }
    }
    opened = Math.min(opened, MAX_OPENED_COUNTED);

    const abc = state?.abc?.completed === true;
    const refs = referralsCompleted !== null && referralsCompleted > 0 ? Math.floor(referralsCompleted) : 0;
    const total =
      KARMA_WEIGHTS.completed_response +
      (abc ? KARMA_WEIGHTS.abc_completed : 0) +
      opened * KARMA_WEIGHTS.invitation_opened +
      refs * KARMA_WEIGHTS.referral_completed;
    return { total, completed: true, abc, invitationsOpened: opened, referralsCompleted, partial: referralsCompleted === null };
  } catch {
    return null;   // never let this get in the way of the completion screen
  }
}

/**
 * Before the experiment is finished: what finishing is worth. Nothing has been earned yet, so this is
 * never shown as earned karma; it only says what is waiting once the second link is sent.
 * Returns null once the participant has finished (myKarma takes over) or if the state is unusable.
 */
export interface KarmaProgress { linksNeeded: number; reward: number }
export function karmaProgress(state: MyState | null | undefined): KarmaProgress | null {
  try {
    const level = state?.participant?.reveal_level;
    if (typeof level !== 'number' || level >= 2) return null;
    return { linksNeeded: Math.max(1, 2 - Math.max(0, Math.floor(level))), reward: KARMA_WEIGHTS.completed_response };
  } catch {
    return null;
  }
}

/**
 * After finishing: the ways this person can still earn karma, taken from the same weights and the
 * same rules the leaderboard uses. A row is null when it doesn't apply (the extra questions aren't
 * offered or are already answered; the opened-invitation cap has been reached). Nothing here is
 * earned or promised: it only describes what would count.
 */
export interface KarmaMore {
  /** Extra questions (same +points as the leaderboard's "optional questions" row), or null. */
  moreQuestions: number | null;
  /** Each invitation someone opens, or null once the cap is reached. */
  perOpenedInvite: number | null;
  /** A friend you invite who completes it. Counted by the leaderboard, not on this screen. */
  perReferral: number;
}
export function karmaMore(state: MyState | null | undefined, karma: MyKarma | null): KarmaMore | null {
  try {
    if (!karma) return null;
    const questionsOpen = state?.abc?.eligible === true && state.abc.completed !== true;
    return {
      moreQuestions: questionsOpen ? KARMA_WEIGHTS.abc_completed : null,
      perOpenedInvite: karma.invitationsOpened < MAX_OPENED_COUNTED ? KARMA_WEIGHTS.invitation_opened : null,
      perReferral: KARMA_WEIGHTS.referral_completed,
    };
  } catch {
    return null;
  }
}

/** The community's public name, the way the leaderboard shows it. null = don't name one. */
export function communityLabel(state: MyState | null | undefined): string | null {
  const e = state?.experiment;
  if (!e) return null;
  const c = e.community_name?.trim();
  if (c) return c;
  return e.is_default ? null : e.name?.trim() || null;
}

/**
 * What this person's two invitations have earned so far and could still earn (+2 each, only once
 * someone actually opens the link). "Opened" is the same fact the leaderboard counts: the database sets
 * `opened_at` when a person (not a link preview, not the sender's own device) opens the link, so
 * copying a link or tapping Share never counts. Each invitation counts once however often it is opened,
 * and a refresh can't change anything: this only reads the state the home screen already has.
 */
export interface InviteKarma {
  slots: number;
  opened: number;
  earned: number;
  /** Still possible from the invitation slots that haven't been opened. */
  potential: number;
  perInvite: number;
}
export function inviteKarma(state: MyState | null | undefined): InviteKarma {
  const per = KARMA_WEIGHTS.invitation_opened;
  try {
    const invs = state?.invitations ?? [];
    const slots = Math.max(state?.max_invites ?? 2, invs.length);
    const seen = new Set<string>();
    for (const i of invs) if (i?.id && i.opened_at) seen.add(i.id);
    const opened = Math.min(seen.size, MAX_OPENED_COUNTED, slots);
    return { slots, opened, earned: opened * per, potential: Math.max(0, slots - opened) * per, perInvite: per };
  } catch {
    return { slots: 2, opened: 0, earned: 0, potential: 2 * per, perInvite: per };
  }
}
