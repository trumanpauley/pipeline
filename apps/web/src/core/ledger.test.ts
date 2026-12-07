import { describe, expect, it } from 'vitest';
import { DEFAULT_ECONOMY, introPrice, splitReward } from './config';
import {
  ESCROW, SYSTEM, balance, emptyLedger, ensureAccount, heldFrom, holdForIntro, lifetimeEarned, postTxn, reconcile, refundIntro, settleIntro,
  type LedgerState,
} from './ledger';

function setup(): { s: LedgerState; a: string; b: string; c: string; org: string } {
  const s = emptyLedger();
  const a = ensureAccount(s, 'user', 'a');
  const b = ensureAccount(s, 'user', 'b');
  const c = ensureAccount(s, 'user', 'c');
  const org = ensureAccount(s, 'organization', 'o');
  postTxn(s, { kind: 'grant', idempotency_key: 'signup:a', economy_version: 1, label: 'Welcome', entries: [{ account_id: SYSTEM, amount: -100 }, { account_id: a, amount: 100 }] });
  postTxn(s, { kind: 'grant', idempotency_key: 'budget:o', economy_version: 1, label: 'Budget', entries: [{ account_id: SYSTEM, amount: -50 }, { account_id: org, amount: 50 }] });
  return { s, a, b, c, org };
}

describe('postTxn', () => {
  it('rejects unbalanced, zero and fractional entries without changing state', () => {
    const { s, a, b } = setup();
    const before = JSON.stringify(s);
    expect(() => postTxn(s, { kind: 'adjustment', idempotency_key: 'x1', economy_version: 1, label: '', entries: [{ account_id: a, amount: -5 }, { account_id: b, amount: 4 }] })).toThrow(/sum to 0/);
    expect(() => postTxn(s, { kind: 'adjustment', idempotency_key: 'x2', economy_version: 1, label: '', entries: [{ account_id: a, amount: 0 }] })).toThrow(/non-zero/);
    expect(() => postTxn(s, { kind: 'adjustment', idempotency_key: 'x3', economy_version: 1, label: '', entries: [{ account_id: a, amount: -1.5 }, { account_id: b, amount: 1.5 }] })).toThrow();
    expect(JSON.stringify(s)).toBe(before);
  });

  it('never lets a user account go negative', () => {
    const { s, a, b } = setup();
    expect(() => postTxn(s, { kind: 'adjustment', idempotency_key: 'over', economy_version: 1, label: '', entries: [{ account_id: a, amount: -101 }, { account_id: b, amount: 101 }] })).toThrow(/insufficient_karma/);
    expect(balance(s, a)).toBe(100);
  });

  it('never lets an org account go below 0 (budget_exceeded)', () => {
    const { s, org, b } = setup();
    expect(() => postTxn(s, { kind: 'adjustment', idempotency_key: 'org', economy_version: 1, label: '', entries: [{ account_id: org, amount: -51 }, { account_id: b, amount: 51 }] })).toThrow(/budget_exceeded/);
  });

  it('is idempotent by key: a replay returns the original txn and moves nothing', () => {
    const { s, a, b } = setup();
    const p = { kind: 'adjustment' as const, idempotency_key: 'gift', economy_version: 1, label: '', entries: [{ account_id: a, amount: -10 }, { account_id: b, amount: 10 }] };
    const first = postTxn(s, p);
    const again = postTxn(s, p);
    expect(again.replayed).toBe(true);
    expect(again.txn.id).toBe(first.txn.id);
    expect(balance(s, b)).toBe(10);
  });

  it('only counts user credits as earned', () => {
    const { s, a, org } = setup();
    expect(() => postTxn(s, { kind: 'adjustment', idempotency_key: 'e', economy_version: 1, label: '', entries: [{ account_id: a, amount: -1 }, { account_id: org, amount: 1, counts_as_earned: true }] })).toThrow();
  });
});

describe('intro hold / settle / refund', () => {
  it('holds into escrow, then settles to intermediaries exactly once and raises lifetime', () => {
    const { s, a, b, c } = setup();
    holdForIntro(s, 'i1', a, 35, 1, 'Held');
    expect(balance(s, a)).toBe(65);
    expect(heldFrom(s, a)).toBe(35);
    expect(balance(s, ESCROW)).toBe(35);
    const { perHop } = splitReward(35, 2, DEFAULT_ECONOMY);
    settleIntro(s, 'i1', [{ account_id: b, amount: perHop[0] }, { account_id: c, amount: perHop[1] }], 1, 'Settled');
    expect(balance(s, b) + balance(s, c)).toBe(35);
    expect(lifetimeEarned(s, b)).toBe(18);
    expect(lifetimeEarned(s, c)).toBe(17);
    expect(settleIntro(s, 'i1', [{ account_id: b, amount: 18 }], 1, '').replayed).toBe(true);
    expect(balance(s, b)).toBe(18);
    expect(() => refundIntro(s, 'i1', 1, '')).toThrow(/invalid_state/);
    expect(reconcile(s)).toEqual([]);
  });

  it('refunds in full exactly once and never settles afterwards', () => {
    const { s, a, b } = setup();
    holdForIntro(s, 'i2', a, 20, 1, 'Held');
    refundIntro(s, 'i2', 1, 'Refund');
    expect(balance(s, a)).toBe(100);
    expect(refundIntro(s, 'i2', 1, 'Refund').replayed).toBe(true);
    expect(balance(s, a)).toBe(100);
    expect(() => settleIntro(s, 'i2', [{ account_id: b, amount: 20 }], 1, '')).toThrow(/invalid_state/);
    expect(lifetimeEarned(s, a)).toBe(0); // a refund is not "earned"
    expect(reconcile(s)).toEqual([]);
  });

  it('holds once per intro; a second hold with different terms is rejected', () => {
    const { s, a } = setup();
    holdForIntro(s, 'i3', a, 20, 1, 'Held');
    expect(holdForIntro(s, 'i3', a, 20, 1, 'Held').replayed).toBe(true);
    expect(() => holdForIntro(s, 'i3', a, 25, 1, 'Held')).toThrow(/invalid_state/);
    expect(balance(s, a)).toBe(80);
  });

  it('refunds an org-funded hold back to the org', () => {
    const { s, org } = setup();
    holdForIntro(s, 'i4', org, 30, 1, 'Held');
    expect(balance(s, org)).toBe(20);
    refundIntro(s, 'i4', 1, 'Refund');
    expect(balance(s, org)).toBe(50);
  });

  it('cannot hold more than the balance (no double spending)', () => {
    const { s, a } = setup();
    holdForIntro(s, 'i5', a, 60, 1, 'Held');
    expect(() => holdForIntro(s, 'i6', a, 60, 1, 'Held')).toThrow(/insufficient_karma/);
    expect(s.holds.i6).toBeUndefined();
    expect(reconcile(s)).toEqual([]);
  });

  it('sends any non-intermediary share to the system account', () => {
    const { s, a, b } = setup();
    holdForIntro(s, 'i7', a, 20, 1, 'Held');
    const { perHop, system } = splitReward(20, 1, { ...DEFAULT_ECONOMY, intermediary_share: 0.75 });
    expect(perHop).toEqual([15]);
    expect(system).toBe(5);
    settleIntro(s, 'i7', [{ account_id: b, amount: perHop[0] }], 1, 'Settled');
    expect(balance(s, b)).toBe(15);
    expect(reconcile(s)).toEqual([]);
  });

  it('lifetime earned never decreases when the earner spends', () => {
    const { s, a, b } = setup();
    holdForIntro(s, 'i8', a, 20, 1, 'Held');
    settleIntro(s, 'i8', [{ account_id: b, amount: 20 }], 1, 'Settled');
    holdForIntro(s, 'i9', b, 20, 1, 'Held');
    expect(balance(s, b)).toBe(0);
    expect(lifetimeEarned(s, b)).toBe(20);
  });
});

describe('pricing config', () => {
  it('prices per_intermediary × k from config, clamped to [min, max]; direct routes are free (v0.2)', () => {
    expect(introPrice(1, DEFAULT_ECONOMY)).toBe(DEFAULT_ECONOMY.intro_price.per_intermediary);
    expect(introPrice(2, { ...DEFAULT_ECONOMY, intro_price: { per_intermediary: 7, min: 0, max: 500 } })).toBe(14);
    expect(introPrice(3, { ...DEFAULT_ECONOMY, intro_price: { per_intermediary: 40, min: 0, max: 100 } })).toBe(100);
    expect(introPrice(1, { ...DEFAULT_ECONOMY, intro_price: { per_intermediary: 5, min: 10, max: 100 } })).toBe(10);
    expect(introPrice(0, DEFAULT_ECONOMY)).toBe(0);
  });

  it('splits rewards equally with the remainder to the first intermediary', () => {
    expect(splitReward(50, 3, DEFAULT_ECONOMY).perHop).toEqual([18, 16, 16]);
    expect(splitReward(0, 0, DEFAULT_ECONOMY).perHop).toEqual([]);
  });
});
