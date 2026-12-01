/**
 * The demo karma economy. Searching your network is free; activating it (asking someone to make an
 * introduction) costs karma, held in reserve until the introduction happens or falls through.
 *
 * Every number is ILLUSTRATIVE and simulated: nothing here is a final price, and no real payment,
 * account, or database is involved. Change the values below to try other prices.
 */
export const ECONOMY = {
  /** Karma price of one introduction, per person who makes it. */
  introPerIntermediary: 25,
  /** Who covers the cost for institution-sponsored members. */
  sponsor: 'Harvard',
};

export type Membership = 'institution' | 'independent';

export type IntroStatus = 'pending' | 'completed' | 'declined' | 'expired';

export interface IntroRequest {
  id: string;
  target: string;
  /** The people who make the introduction, in order (one for a standard introduction). */
  via: string[];
  /** The karma price of this introduction, whoever pays it. */
  price: number;
  /** Covered by the member's institution: nothing is reserved or spent. */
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

/** What a completed or failed introduction changed, for the celebration screen. */
export interface IntroMoment {
  kind: 'completed' | 'refunded' | 'failed-covered';
  request: IntroRequest;
  reason: 'declined' | 'expired' | null;
  availableBefore: number;
  availableAfter: number;
  /** Karma paid to the people who made the introduction. */
  rewards: { person: string; points: number }[];
}

export const introPrice = (path: string[]): number => ECONOMY.introPerIntermediary * Math.max(1, path.length - 2);

/** Karma held back by introductions that are still pending (never counts for covered requests). */
export const reservedOf = (requests: IntroRequest[]): number =>
  requests.filter((r) => r.status === 'pending' && !r.covered).reduce((s, r) => s + r.price, 0);
