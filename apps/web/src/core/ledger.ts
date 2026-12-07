/**
 * A double-entry karma ledger with the invariants of contract §5. Pure data plus functions so the
 * local backend and the tests share one implementation, and the SQL version can be checked against it.
 *
 *  1. Every transaction's entries sum to 0.
 *  2. User accounts never go negative; org accounts never below 0 (caps are checked by the caller's policy).
 *  3. One transaction per idempotency key: replaying a key returns the original and has no new effect.
 *  4. An intro holds once, then settles or refunds exactly once.
 *  5. Entries are append-only (nothing here updates or deletes one).
 *  6. Lifetime earned = Σ positive counts_as_earned entries to a user's account; it never decreases.
 *  7. Reconciliation: Σ all entries = 0 and escrow balance = Σ open holds.
 */

export type AccountKind = 'user' | 'organization' | 'escrow' | 'system';
/** Matches app.karma_txns.kind (contract §6). */
export type TxnKind = 'grant' | 'org_fund' | 'hold' | 'refund' | 'settle' | 'bonus' | 'adjustment';

export interface Account { id: string; owner_kind: AccountKind; owner_id: string | null }
export interface Txn {
  id: string; kind: TxnKind; idempotency_key: string; intro_id: string | null;
  economy_version: number; created_at: string; label: string;
}
export interface Entry { id: number; txn_id: string; account_id: string; amount: number; counts_as_earned: boolean }
export interface Hold { intro_id: string; account_id: string; amount: number; state: 'held' | 'settled' | 'refunded' }

export interface LedgerState {
  accounts: Record<string, Account>;
  txns: Txn[];
  entries: Entry[];
  byKey: Record<string, string>; // idempotency_key → txn id
  holds: Record<string, Hold>; // intro id → hold
  seq: number;
}

export class LedgerError extends Error {
  constructor(readonly code: 'insufficient_karma' | 'invalid_input' | 'invalid_state' | 'budget_exceeded', detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
  }
}

export const ESCROW = 'acct_escrow';
export const SYSTEM = 'acct_system';

export function emptyLedger(): LedgerState {
  return {
    accounts: {
      [ESCROW]: { id: ESCROW, owner_kind: 'escrow', owner_id: null },
      [SYSTEM]: { id: SYSTEM, owner_kind: 'system', owner_id: null },
    },
    txns: [], entries: [], byKey: {}, holds: {}, seq: 0,
  };
}

export const userAccountId = (userId: string) => `acct_user_${userId}`;
export const orgAccountId = (orgId: string) => `acct_org_${orgId}`;

export function ensureAccount(s: LedgerState, kind: 'user' | 'organization', ownerId: string): string {
  const id = kind === 'user' ? userAccountId(ownerId) : orgAccountId(ownerId);
  if (!s.accounts[id]) s.accounts[id] = { id, owner_kind: kind, owner_id: ownerId };
  return id;
}

export function balance(s: LedgerState, accountId: string): number {
  let b = 0;
  for (const e of s.entries) if (e.account_id === accountId) b += e.amount;
  return b;
}

/** Invariant 6. */
export function lifetimeEarned(s: LedgerState, accountId: string): number {
  let b = 0;
  for (const e of s.entries) if (e.account_id === accountId && e.counts_as_earned && e.amount > 0) b += e.amount;
  return b;
}

/** Karma currently held for open intros funded by this account. */
export function heldFrom(s: LedgerState, accountId: string): number {
  let b = 0;
  for (const h of Object.values(s.holds)) if (h.account_id === accountId && h.state === 'held') b += h.amount;
  return b;
}

export interface PostInput {
  kind: TxnKind;
  idempotency_key: string;
  intro_id?: string | null;
  economy_version: number;
  label: string;
  entries: { account_id: string; amount: number; counts_as_earned?: boolean }[];
  now?: string;
}

/**
 * Posts one balanced transaction atomically. Validates everything before appending anything,
 * so a failed post leaves the state untouched.
 */
export function postTxn(s: LedgerState, input: PostInput): { txn: Txn; replayed: boolean } {
  const key = input.idempotency_key.trim();
  if (!key) throw new LedgerError('invalid_input', 'idempotency_key required');
  const existing = s.byKey[key];
  if (existing) return { txn: s.txns.find((t) => t.id === existing)!, replayed: true };
  if (!input.entries.length) throw new LedgerError('invalid_input', 'no entries');
  let sum = 0;
  const delta = new Map<string, number>();
  for (const e of input.entries) {
    if (!Number.isInteger(e.amount) || e.amount === 0) throw new LedgerError('invalid_input', 'amounts are non-zero integers');
    const acct = s.accounts[e.account_id];
    if (!acct) throw new LedgerError('invalid_input', `unknown account ${e.account_id}`);
    if (e.counts_as_earned && (acct.owner_kind !== 'user' || e.amount < 0)) throw new LedgerError('invalid_input', 'only user credits count as earned');
    sum += e.amount;
    delta.set(e.account_id, (delta.get(e.account_id) ?? 0) + e.amount);
  }
  if (sum !== 0) throw new LedgerError('invalid_input', 'entries must sum to 0');
  for (const [id, d] of delta) {
    const kind = s.accounts[id].owner_kind;
    if ((kind === 'user' || kind === 'organization' || kind === 'escrow') && d < 0 && balance(s, id) + d < 0) {
      throw new LedgerError(kind === 'organization' ? 'budget_exceeded' : 'insufficient_karma', id);
    }
  }
  const txn: Txn = {
    id: `txn_${++s.seq}`, kind: input.kind, idempotency_key: key, intro_id: input.intro_id ?? null,
    economy_version: input.economy_version, created_at: input.now ?? new Date().toISOString(), label: input.label,
  };
  s.txns.push(txn);
  s.byKey[key] = txn.id;
  for (const e of input.entries) {
    s.entries.push({ id: ++s.seq, txn_id: txn.id, account_id: e.account_id, amount: e.amount, counts_as_earned: !!e.counts_as_earned });
  }
  return { txn, replayed: false };
}

/** Moves `amount` from the funding account into escrow for an intro. Invariant 4: once per intro. */
export function holdForIntro(s: LedgerState, introId: string, fromAccount: string, amount: number, economyVersion: number, label: string, now?: string) {
  const prior = s.holds[introId];
  if (prior) {
    if (prior.account_id !== fromAccount || prior.amount !== amount) throw new LedgerError('invalid_state', 'hold exists');
    return { replayed: true };
  }
  if (amount > 0) {
    postTxn(s, { kind: 'hold', idempotency_key: `hold:${introId}`, intro_id: introId, economy_version: economyVersion, label, now,
      entries: [{ account_id: fromAccount, amount: -amount }, { account_id: ESCROW, amount }] });
  }
  s.holds[introId] = { intro_id: introId, account_id: fromAccount, amount, state: 'held' };
  return { replayed: false };
}

/** Pays escrow out to the intermediaries (counts as earned). Exactly once; never after a refund. */
export function settleIntro(s: LedgerState, introId: string, payouts: { account_id: string; amount: number }[], economyVersion: number, label: string, now?: string) {
  const h = s.holds[introId];
  if (!h) throw new LedgerError('invalid_state', 'no hold');
  if (h.state === 'settled') return { replayed: true };
  if (h.state !== 'held') throw new LedgerError('invalid_state', `hold is ${h.state}`);
  const paid = payouts.reduce((a, p) => a + p.amount, 0);
  if (paid > h.amount) throw new LedgerError('invalid_input', 'payout exceeds hold');
  const entries: PostInput['entries'] = payouts.filter((p) => p.amount > 0).map((p) => ({ account_id: p.account_id, amount: p.amount, counts_as_earned: s.accounts[p.account_id]?.owner_kind === 'user' }));
  if (h.amount - paid > 0) entries.push({ account_id: SYSTEM, amount: h.amount - paid });
  if (h.amount > 0) entries.push({ account_id: ESCROW, amount: -h.amount });
  if (entries.length) postTxn(s, { kind: 'settle', idempotency_key: `settle:${introId}`, intro_id: introId, economy_version: economyVersion, label, now, entries });
  h.state = 'settled';
  return { replayed: false };
}

/** Returns the full hold to whoever funded it. Exactly once; never after a settle. */
export function refundIntro(s: LedgerState, introId: string, economyVersion: number, label: string, now?: string) {
  const h = s.holds[introId];
  if (!h) throw new LedgerError('invalid_state', 'no hold');
  if (h.state === 'refunded') return { replayed: true };
  if (h.state !== 'held') throw new LedgerError('invalid_state', `hold is ${h.state}`);
  if (h.amount > 0) {
    postTxn(s, { kind: 'refund', idempotency_key: `refund:${introId}`, intro_id: introId, economy_version: economyVersion, label, now,
      entries: [{ account_id: ESCROW, amount: -h.amount }, { account_id: h.account_id, amount: h.amount }] });
  }
  h.state = 'refunded';
  return { replayed: false };
}

/** Invariant 7. Returns a list of problems; empty means reconciled. */
export function reconcile(s: LedgerState): string[] {
  const problems: string[] = [];
  const total = s.entries.reduce((a, e) => a + e.amount, 0);
  if (total !== 0) problems.push(`sum of all entries is ${total}`);
  const byTxn = new Map<string, number>();
  for (const e of s.entries) byTxn.set(e.txn_id, (byTxn.get(e.txn_id) ?? 0) + e.amount);
  for (const [t, v] of byTxn) if (v !== 0) problems.push(`txn ${t} sums to ${v}`);
  const open = Object.values(s.holds).filter((h) => h.state === 'held').reduce((a, h) => a + h.amount, 0);
  const escrow = balance(s, ESCROW);
  if (escrow !== open) problems.push(`escrow ${escrow} ≠ open holds ${open}`);
  for (const a of Object.values(s.accounts)) {
    if ((a.owner_kind === 'user' || a.owner_kind === 'organization') && balance(s, a.id) < 0) problems.push(`${a.id} is negative`);
  }
  return problems;
}
