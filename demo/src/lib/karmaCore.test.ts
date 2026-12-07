import { describe, expect, it } from 'vitest';
import { ECONOMY, introPrice } from '../data/economy';
import { lifetimeOf, SEEDS, SPONSOR_ID, type Transfer } from '../data/ledger';
import { JOHN_ID } from '../data/people';
import { addTransfer, derive, FRESH, reserveRequest, resolveRequest, type Live, type RequestArgs } from './karmaCore';

// University mode. John starts with 85 lifetime karma; as an independent member his own balance is 35.
const independent: Live = { ...FRESH, membership: 'independent' };
const intro = (target: string, via: string[]): RequestArgs => ({
  kind: 'intro', target, via, message: 'Hi', price: introPrice([JOHN_ID, ...via, target]), pipeline: 'baseball',
});
const reserve = (cur: Live, a: RequestArgs) => {
  const r = reserveRequest(cur, a);
  if (!r) throw new Error('reservation refused');
  return r;
};
const resolve = (cur: Live, id: string, o: 'completed' | 'declined' | 'expired') => {
  const r = resolveRequest(cur, id, o);
  if (!r) throw new Error('resolution refused');
  return r;
};

describe('seeded ledger', () => {
  it('John starts with the documented totals', () => {
    expect(derive(FRESH).lifetime).toBe(85);
    expect(derive(independent).balance).toBe(35);
    expect(derive(FRESH).balance).toBe(85); // covered: the help he received was paid by Harvard
  });
});

describe('reserve → complete / refund', () => {
  it('a pending request holds its price from John’s own balance (independent)', () => {
    const before = derive(independent);
    const { next, req } = reserve(independent, intro('camille', ['ryan']));
    const after = derive(next);
    expect(req.status).toBe('pending');
    expect(req.covered).toBe(false);
    expect(after.held).toBe(req.price);
    expect(after.balance).toBe(before.balance); // held, not spent
    expect(after.available).toBe(before.available - req.price);
    expect(after.lifetime).toBe(before.lifetime);
  });

  it('a covered request holds the price from the sponsor’s reserve, not John’s karma', () => {
    const before = derive(FRESH);
    const { next, req } = reserve(FRESH, intro('camille', ['ryan']));
    const after = derive(next);
    expect(req.covered).toBe(true);
    expect(after.available).toBe(before.available);
    expect(after.reserveLeft(SPONSOR_ID)).toBe(before.reserveLeft(SPONSOR_ID) - req.price);
  });

  it('completing pays the intermediaries exactly the price, and spends the hold once', () => {
    const r1 = reserve(independent, intro('camille', ['ryan']));
    const pending = derive(r1.next);
    const done = resolve(r1.next, r1.req.id, 'completed');
    const after = derive(done.next);
    const paid = done.next.txns.filter((t) => t.ref === r1.req.id);
    expect(paid.map((t) => t.helper)).toEqual(['ryan']);
    expect(paid.reduce((s, t) => s + t.value, 0)).toBe(r1.req.price);
    expect(after.held).toBe(0);
    expect(after.available).toBe(pending.available); // the hold becomes the spend; nothing moves twice
    expect(after.balance).toBe(pending.balance - r1.req.price);
    expect(lifetimeOf(after.all, 'ryan')).toBe(lifetimeOf(pending.all, 'ryan') + r1.req.price);
  });

  it('a two-intermediary request splits the price evenly (per-intermediary pricing divides exactly)', () => {
    const { next, req } = reserve(FRESH, intro('maya', ['ryan', 'amara']));
    expect(req.price).toBe(2 * ECONOMY.prices.introPerIntermediary);
    const done = resolve(next, req.id, 'completed');
    const paid = done.next.txns.filter((t) => t.ref === req.id);
    expect(paid.map((t) => t.value)).toEqual([req.price / 2, req.price / 2]);
    expect(paid.reduce((s, t) => s + t.value, 0)).toBe(req.price);
    // Covered: the sponsor pays out on completion and the hold is released, so its reserve does not move again.
    expect(derive(done.next).reserveLeft(SPONSOR_ID)).toBe(derive(next).reserveLeft(SPONSOR_ID));
  });

  it('documents the rounding when a price does not divide evenly', () => {
    const odd = reserve(FRESH, { ...intro('maya', ['ryan', 'amara']), price: 25 });
    const done = resolve(odd.next, odd.req.id, 'completed');
    const sum = done.next.txns.filter((t) => t.ref === odd.req.id).reduce((s, t) => s + t.value, 0);
    expect(Math.abs(sum - 25)).toBeLessThanOrEqual(odd.req.via.length / 2);
  });

  for (const outcome of ['declined', 'expired'] as const) {
    it(`${outcome} refunds the hold in full and pays nobody`, () => {
      const start = derive(independent);
      const r = reserve(independent, intro('camille', ['ryan']));
      const end = resolve(r.next, r.req.id, outcome);
      const after = derive(end.next);
      expect(end.effective).toBe(outcome);
      expect(end.next.txns).toEqual(r.next.txns);
      expect(after.available).toBe(start.available);
      expect(after.balance).toBe(start.balance);
      // Covered requests release the sponsor's reserve in full too.
      const c = reserve(FRESH, intro('camille', ['ryan']));
      const ce = resolve(c.next, c.req.id, outcome);
      expect(derive(ce.next).reserveLeft(SPONSOR_ID)).toBe(derive(FRESH).reserveLeft(SPONSOR_ID));
    });
  }

  it('an unanswered new conversation is refunded (config: refundIfUnanswered)', () => {
    expect(ECONOMY.messaging.refundIfUnanswered).toBe(true);
    const r = reserve(independent, { kind: 'message', target: 'camille', via: ['camille'], message: 'Hi', price: 10, pipeline: 'college' });
    const end = resolve(r.next, r.req.id, 'expired');
    expect(end.effective).toBe('expired');
    expect(derive(end.next).available).toBe(derive(independent).available);
  });
});

describe('exactly once', () => {
  it('the same request cannot be resolved twice, in any order', () => {
    const r = reserve(independent, intro('camille', ['ryan']));
    const done = resolve(r.next, r.req.id, 'completed');
    expect(resolveRequest(done.next, r.req.id, 'completed')).toBeNull();
    expect(resolveRequest(done.next, r.req.id, 'declined')).toBeNull();
    const refunded = resolve(r.next, r.req.id, 'declined');
    expect(resolveRequest(refunded.next, r.req.id, 'completed')).toBeNull();
    expect(resolveRequest(r.next, 'no-such-id', 'completed')).toBeNull();
  });

  it('a duplicate live request to the same person is blocked; after a refund it can be asked again', () => {
    const r = reserve(FRESH, intro('camille', ['ryan']));
    expect(reserveRequest(r.next, intro('camille', ['natalie']))).toBeNull(); // pending
    const done = resolve(r.next, r.req.id, 'completed');
    expect(reserveRequest(done.next, intro('camille', ['ryan']))).toBeNull(); // completed
    const declined = resolve(r.next, r.req.id, 'declined');
    expect(reserveRequest(declined.next, intro('camille', ['ryan']))).not.toBeNull();
    // A message to the same person is a different kind of request.
    expect(reserveRequest(r.next, { kind: 'message', target: 'camille', via: ['camille'], message: 'Hi', price: 10, pipeline: 'college' })).not.toBeNull();
  });

  it('refuses a request John cannot afford from his own balance', () => {
    const r = reserve(independent, intro('camille', ['ryan'])); // 35 → 10 available
    expect(derive(r.next).available).toBe(10);
    expect(reserveRequest(r.next, intro('maya', ['amara']))).toBeNull();
  });

  it('a contribution earns karma once', () => {
    const tx: Transfer = { id: 'tx-r-1', ref: 'r-1', type: 'answer', helper: JOHN_ID, receivers: ['owen'], pipeline: 'baseball', value: 10, funding: { kind: 'institution', id: 'harvard' }, note: 'x', fresh: true };
    const once = addTransfer(FRESH, tx)!;
    expect(derive(once).lifetime).toBe(95);
    expect(addTransfer(once, tx)).toBeNull();
  });
});

describe('lifetime karma never decreases', () => {
  it('across a mixed sequence of earning, reserving, completing and refunding', () => {
    const people = [JOHN_ID, 'ryan', 'amara', 'natalie', 'marcus'];
    const snap = (c: Live) => people.map((p) => lifetimeOf([...c.txns, ...SEEDS[c.membership]], p));
    let cur: Live = independent;
    let prev = snap(cur);
    const step = (next: Live) => {
      const now = snap(next);
      now.forEach((v, i) => expect(v, people[i]).toBeGreaterThanOrEqual(prev[i]));
      prev = now; cur = next;
    };
    const a = reserve(cur, intro('camille', ['ryan'])); step(a.next);
    step(resolve(cur, a.req.id, 'declined').next);
    step(addTransfer(cur, { id: 'tx-r-9', type: 'answer', helper: JOHN_ID, receivers: ['owen'], pipeline: 'baseball', value: 40, funding: { kind: 'personal', person: 'owen' }, note: 'x', fresh: true })!);
    const b = reserve(cur, intro('camille', ['ryan'])); step(b.next);
    step(resolve(cur, b.req.id, 'completed').next);
    const c = reserve(cur, intro('maya', ['ryan', 'amara'])); step(c.next);
    step(resolve(cur, c.req.id, 'completed').next);
    // Spending John's own karma lowered his balance but never his lifetime karma earned.
    expect(derive(cur).balance).toBeLessThan(derive(cur).lifetime);
  });
});
