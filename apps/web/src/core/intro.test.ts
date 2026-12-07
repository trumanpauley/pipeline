import { describe, expect, it } from 'vitest';
import { currentActor, transition, type IntroCore } from './intro';

const T0 = new Date('2026-12-07T12:00:00Z');
const later = (days: number) => new Date(T0.getTime() + days * 86_400_000);
const base: IntroCore = { requester: 'r', target: 't', route: ['a', 'b'], current_hop: 0, status: 'pending', expires_at: later(3).toISOString(), resolved_at: null, accepted_at: null };
const TIMING = { perHopHours: 72, confirmHours: 168, disputeWindowDays: 7 };
const go = (i: IntroCore, action: Parameters<typeof transition>[1], actor: string, at = T0) => transition(i, action, actor, at, TIMING);
const hoursFrom = (d: Date, h: number) => new Date(d.getTime() + h * 3_600_000).toISOString();

describe('intro state machine', () => {
  it('walks pending → forwarded → at target → accepted → completed with a single settle', () => {
    let i = base;
    expect(currentActor(i)).toBe('a');
    i = go(i, 'forward', 'a').next;
    expect(i.status).toBe('forwarded');
    expect(currentActor(i)).toBe('b');
    i = go(i, 'forward', 'b').next;
    expect(currentActor(i)).toBe('t');
    i = go(i, 'accept', 't').next;
    expect(i.status).toBe('accepted');
    const done = go(i, 'confirm', 't');
    expect(done.next.status).toBe('completed');
    expect(done.effect).toBe('settle');
    expect(done.next.resolved_at).toBe(T0.toISOString());
  });

  it('only the current intermediary may forward', () => {
    expect(() => go(base, 'forward', 'b')).toThrow('forbidden');
    expect(() => go(base, 'forward', 'r')).toThrow('forbidden');
    expect(() => go(base, 'forward', 't')).toThrow('forbidden');
  });

  it('only the target may accept and confirm; the requester and intermediaries never can', () => {
    const atT: IntroCore = { ...base, current_hop: 2, status: 'forwarded' };
    for (const who of ['r', 'a', 'b']) expect(() => go(atT, 'accept', who)).toThrow('forbidden');
    const acc = go(atT, 'accept', 't').next;
    for (const who of ['r', 'a', 'b']) expect(() => go(acc, 'confirm', who)).toThrow('forbidden');
  });

  it('the target cannot accept before the request reaches them, nor confirm before accepting', () => {
    expect(() => go(base, 'accept', 't')).toThrow('invalid_state');
    expect(() => go({ ...base, current_hop: 2, status: 'forwarded' }, 'confirm', 't')).toThrow('invalid_state');
  });

  it('decline by the current intermediary or target refunds', () => {
    expect(go(base, 'decline', 'a').effect).toBe('refund');
    expect(go({ ...base, current_hop: 2, status: 'forwarded' }, 'decline', 't').next.status).toBe('declined');
    expect(() => go(base, 'decline', 'b')).toThrow('forbidden');
    expect(() => go(base, 'decline', 'r')).toThrow('forbidden');
  });

  it('cancel is requester-only and only before any forward', () => {
    expect(go(base, 'cancel', 'r').effect).toBe('refund');
    expect(() => go(base, 'cancel', 'a')).toThrow('forbidden');
    const fwd = go(base, 'forward', 'a').next;
    expect(() => go(fwd, 'cancel', 'r')).toThrow('invalid_state');
  });

  it('expires only at expires_at, refunds, and blocks further actions', () => {
    expect(() => go(base, 'expire', 'system')).toThrow('invalid_state');
    const exp = go(base, 'expire', 'system', later(4));
    expect(exp.next.status).toBe('expired');
    expect(exp.effect).toBe('refund');
    expect(() => go(base, 'forward', 'a', later(4))).toThrow('invalid_state');
    expect(() => go(exp.next, 'forward', 'a', later(4))).toThrow('invalid_state');
  });

  it('each forward resets the deadline to per_hop hours; accepting sets the confirm window (v0.2)', () => {
    const t1 = later(2);
    const fwd = go(base, 'forward', 'a', t1).next;
    expect(fwd.expires_at).toBe(hoursFrom(t1, 72));
    const atT = go(fwd, 'forward', 'b', t1).next;
    const acc = go(atT, 'accept', 't', t1).next;
    expect(acc.accepted_at).toBe(t1.toISOString());
    expect(acc.expires_at).toBe(hoursFrom(t1, 168));
  });

  it('the target may decline after accepting, before confirming, with a refund (v0.2)', () => {
    const acc = go({ ...base, current_hop: 2, status: 'forwarded' }, 'accept', 't').next;
    const d = go(acc, 'decline', 't');
    expect(d.next.status).toBe('declined');
    expect(d.effect).toBe('refund');
    for (const who of ['r', 'a', 'b']) expect(() => go(acc, 'decline', who)).toThrow('forbidden');
  });

  it('a direct request (no intermediaries) starts with the target (v0.2)', () => {
    const direct: IntroCore = { ...base, route: [] };
    expect(currentActor(direct)).toBe('t');
    expect(() => go(direct, 'forward', 't')).toThrow('invalid_state');
    const done = go(go(direct, 'accept', 't').next, 'confirm', 't');
    expect(done.next.status).toBe('completed');
  });

  it('closed requests reject every transition except dispute', () => {
    for (const status of ['completed', 'declined', 'cancelled', 'expired'] as const) {
      const closed: IntroCore = { ...base, status, resolved_at: T0.toISOString() };
      for (const a of ['forward', 'decline', 'accept', 'confirm', 'cancel'] as const) {
        expect(() => go(closed, a, a === 'cancel' ? 'r' : a === 'forward' || a === 'decline' ? 'a' : 't')).toThrow();
      }
    }
  });

  it('disputes (v0.2): requester on completed; intermediary on an expiry after an accept; within the window', () => {
    const done: IntroCore = { ...base, status: 'completed', resolved_at: T0.toISOString(), accepted_at: T0.toISOString() };
    expect(go(done, 'dispute', 'r', later(3)).next.status).toBe('disputed');
    expect(() => go(done, 'dispute', 'a', later(1))).toThrow('forbidden');
    expect(() => go(done, 'dispute', 't', later(1))).toThrow('forbidden');
    expect(() => go(done, 'dispute', 'r', later(8))).toThrow('invalid_state');
    const expiredAfterAccept: IntroCore = { ...base, status: 'expired', resolved_at: T0.toISOString(), accepted_at: later(-2).toISOString() };
    expect(go(expiredAfterAccept, 'dispute', 'b', later(1)).next.status).toBe('disputed');
    expect(() => go(expiredAfterAccept, 'dispute', 'r', later(1))).toThrow('forbidden');
    expect(() => go({ ...base, status: 'expired', resolved_at: T0.toISOString() }, 'dispute', 'b', later(1))).toThrow('forbidden');
    expect(() => go({ ...base, status: 'declined', resolved_at: T0.toISOString() }, 'dispute', 'r')).toThrow('invalid_state');
    expect(() => go({ ...base, status: 'cancelled', resolved_at: T0.toISOString() }, 'dispute', 'r')).toThrow('invalid_state');
  });
});
