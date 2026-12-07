import { describe, expect, it } from 'vitest';
import { currentActor, transition, type IntroCore } from './intro';

const T0 = new Date('2026-12-07T12:00:00Z');
const later = (days: number) => new Date(T0.getTime() + days * 86_400_000);
const base: IntroCore = { requester: 'r', target: 't', route: ['a', 'b'], current_hop: 0, status: 'pending', expires_at: later(14).toISOString(), resolved_at: null };
const go = (i: IntroCore, action: Parameters<typeof transition>[1], actor: string, at = T0) => transition(i, action, actor, at, 7);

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
    const exp = go(base, 'expire', 'system', later(15));
    expect(exp.next.status).toBe('expired');
    expect(exp.effect).toBe('refund');
    expect(() => go(base, 'forward', 'a', later(15))).toThrow('invalid_state');
    expect(() => go(exp.next, 'forward', 'a', later(15))).toThrow('invalid_state');
  });

  it('closed requests reject every transition except dispute', () => {
    for (const status of ['completed', 'declined', 'cancelled', 'expired'] as const) {
      const closed: IntroCore = { ...base, status, resolved_at: T0.toISOString() };
      for (const a of ['forward', 'decline', 'accept', 'confirm', 'cancel'] as const) {
        expect(() => go(closed, a, a === 'cancel' ? 'r' : a === 'forward' || a === 'decline' ? 'a' : 't')).toThrow();
      }
    }
  });

  it('disputes: requester or intermediary, within the window, not the target', () => {
    const done: IntroCore = { ...base, status: 'completed', resolved_at: T0.toISOString() };
    expect(go(done, 'dispute', 'r', later(3)).next.status).toBe('disputed');
    expect(go({ ...base, status: 'expired', resolved_at: T0.toISOString() }, 'dispute', 'b', later(1)).next.status).toBe('disputed');
    expect(() => go(done, 'dispute', 't', later(1))).toThrow('forbidden');
    expect(() => go(done, 'dispute', 'r', later(8))).toThrow('invalid_state');
    expect(() => go({ ...base, status: 'cancelled', resolved_at: T0.toISOString() }, 'dispute', 'r')).toThrow('invalid_state');
  });
});
