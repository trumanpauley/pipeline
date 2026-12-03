import type { Funding, Membership } from './ledger';
import { ENTERPRISE } from '../lib/mode';
import { COMPANY, COMPANY_ALLOCATION, ENTERPRISE_INTRO_PRICE } from './enterprise';

/**
 * The demo karma economy. Searching your network is free; activating it (asking someone to make an
 * introduction, or opening a new conversation) costs karma, held in reserve until it completes or is refunded.
 *
 * Every number is ILLUSTRATIVE and simulated: none of these are final prices or rules, and no real payment,
 * account or database is involved. Change the values below to try other prices and allocations.
 */
export const ECONOMY = {
  prices: {
    /** Karma price of one introduction, per person who makes it. */
    introPerIntermediary: ENTERPRISE ? ENTERPRISE_INTRO_PRICE : 25,
    /** Karma price of starting a qualifying new conversation. Later messages in it are free. */
    newConversation: 10,
  },
  messaging: {
    /** If a new conversation gets no reply, return the karma. If false, it is paid to the recipient on expiry. */
    refundIfUnanswered: true,
  },
  /** Karma each university has purchased to sponsor its members' networking (illustrative). */
  institutions: {
    harvard: { name: 'Harvard', allocation: 6000 },
    [COMPANY.id]: { name: COMPANY.short, allocation: COMPANY_ALLOCATION },
  } as Record<string, { name: string; allocation: number }>,
  /** Where John's membership starts. */
  defaultMembership: 'institution' as Membership,
  sponsor: ENTERPRISE ? COMPANY.short : 'Harvard',
};

export type { Membership };

export type RequestKind = 'intro' | 'message';
export type IntroStatus = 'pending' | 'completed' | 'declined' | 'expired';

/** An introduction request or a new-conversation request: the same reserve → complete/refund lifecycle. */
export interface IntroRequest {
  id: string;
  kind: RequestKind;
  target: string;
  /** The people who earn the karma if it completes: the introducers, or the recipient of a message. */
  via: string[];
  /** The Pipeline this contribution will be attributed to (once). */
  pipeline: string;
  /** The karma price, whoever pays it. */
  price: number;
  /** Where the karma was reserved from: John's balance, or his university's reserve. */
  funding: Funding;
  /** Covered by the member's institution: no personal karma is reserved or spent. */
  covered: boolean;
  message: string;
  status: IntroStatus;
}

export interface LedgerEntry {
  id: string;
  kind: 'reserved' | 'spent' | 'refunded' | 'covered';
  label: string;
  /** Signed: negative leaves your available balance, positive returns to it. */
  amount: number;
  fresh: boolean;
}

/** What a completed or failed request changed, for the celebration screen. */
export interface IntroMoment {
  kind: 'completed' | 'refunded' | 'failed-covered';
  request: IntroRequest;
  reason: 'declined' | 'expired' | null;
  availableBefore: number;
  availableAfter: number;
  /** Karma paid to the people who helped. */
  rewards: { person: string; points: number }[];
}

export const introPrice = (path: string[]): number => ECONOMY.prices.introPerIntermediary * Math.max(1, path.length - 2);

/** Karma held back from John's own balance by pending requests. Institution-funded requests never touch it. */
export const reservedOf = (requests: IntroRequest[]): number =>
  requests.filter((r) => r.status === 'pending' && r.funding.kind === 'personal').reduce((s, r) => s + r.price, 0);

/** Karma held back from an institution's reserve by pending requests. */
export const heldByInstitution = (requests: IntroRequest[], id: string): number =>
  requests.filter((r) => r.status === 'pending' && r.funding.kind === 'institution' && r.funding.id === id).reduce((s, r) => s + r.price, 0);
