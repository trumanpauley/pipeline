import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { memorySessionStore } from '../../auth/syntheticAuth';
import { ApiError, type IntroRequest, type MyProfile } from '../types';
import { cloneTemplate } from './db';
import { createSqlPreview, type SqlPreview } from './index';

/**
 * End-to-end journeys through the REAL SQL (migrations in PGlite) via the PipelineApi interface, with a
 * separate synthetic identity per person, as the owner will test in the browser.
 */

let p: SqlPreview;
const ids: Record<string, string> = {};
let communityId = '';

async function as(name: string) {
  await p.auth.synthetic.actAs(ids[name]);
  return p.api;
}

async function signUp(name: string, displayName: string): Promise<MyProfile> {
  const s = await p.auth.synthetic.createUser(`${name}@journey.example.com`);
  ids[name] = s.userId;
  await expect(p.api.profileMe()).rejects.toMatchObject({ code: 'not_found' }); // → onboarding
  const me = await p.api.profileUpsert(name, displayName, `${displayName}'s headline`, 'network');
  await p.api.communityJoin(communityId);
  return me;
}

const statusFor = async (name: string, intro: string) => (await (await as(name)).introSent()).find((i) => i.id === intro)?.status;

beforeAll(async () => {
  const db = await cloneTemplate({ seed: false });
  p = createSqlPreview(db, { store: memorySessionStore() });
  // Communities are staff data (no client RPC creates one): insert one open, public community.
  [{ id: communityId }] = await db.sql<{ id: string }>(`insert into app.communities (name, slug, visibility, join_policy) values ('Journey Circle', 'journey', 'public', 'open') returning id::text as id`);
  for (const [n, d] of [['rhea', 'Rhea Requester'], ['ivo', 'Ivo Intermediary'], ['bea', 'Bea Backup'], ['tess', 'Tess Target'], ['tom', 'Tom Target'], ['tia', 'Tia Target']] as const) await signUp(n, d);
});
afterAll(async () => { await p?.db.close(); });

describe('sign-up and onboarding (real profile_upsert)', () => {
  it('grants the signup karma once and returns the private profile only to its owner', async () => {
    const api = await as('rhea');
    const me = await api.profileMe();
    expect(me).toMatchObject({ handle: 'rhea', discoverable: 'network', karma_balance: 100, lifetime_karma: 0 });
    await api.profileUpsert('rhea', 'Rhea Requester', null, 'network'); // idempotent grant
    expect((await api.karmaSummary()).balance).toBe(100);
    const other = await api.profileGet('ivo');
    expect(other).not.toHaveProperty('karma_balance');
    expect(other.shared_communities.map((c) => c.name)).toEqual(['Journey Circle']);
  });

  it('a duplicate handle is duplicate_request / handle_taken', async () => {
    await p.auth.synthetic.createUser('dupe@journey.example.com');
    await expect(p.api.profileUpsert('rhea', 'Someone Else', null, 'network')).rejects.toMatchObject({ code: 'duplicate_request', detail: 'handle_taken' });
  });
});

describe('the full introduction journey', () => {
  let intro: IntroRequest;
  let alternate = '';

  it('classifies relationships with consent, searches and sees several routes', async () => {
    await (await as('rhea')).relationshipSet(ids.ivo, 85, 4, 'private');
    await (await as('rhea')).relationshipSet(ids.bea, 60, 3, 'private');
    for (const t of ['tess', 'tom', 'tia']) await (await as('ivo')).relationshipSet(ids[t], 75, 4, 'network');
    await (await as('bea')).relationshipSet(ids.tess, 70, 3, 'community');

    const api = await as('rhea');
    const found = await api.peopleSearch('Tess');
    expect(found.map((x) => x.handle)).toEqual(['tess']);
    const routes = await api.routesFind(ids.tess);
    expect(routes.map((r) => r.people.map((x) => x.handle))).toEqual([['ivo'], ['bea']]);
    expect(routes.map((r) => r.recommended)).toEqual([true, false]);
    expect(routes.every((r) => r.price === 25 && r.intermediaries === 1)).toBe(true);
    expect(routes[0].hops[0].reasons).toContain('You feel very comfortable asking');
    expect(routes[0].funding_options).toEqual([{ account: 'personal', label: 'Your karma', covers: 25 }]);
    alternate = routes[1].id;
  });

  it('requests an intro over the alternate route and holds karma', async () => {
    const api = await as('rhea');
    intro = await api.introRequest(ids.tess, alternate, 'Hi Bea, could you introduce me to Tess?', 'personal', null, 'journey-1');
    expect(intro).toMatchObject({ status: 'pending', role: 'requester', price: 25, position: { hop: 1, of: 2 } });
    expect(intro.next_person?.handle).toBe('bea');
    const again = await api.introRequest(ids.tess, alternate, 'Hi Bea, could you introduce me to Tess?', 'personal', null, 'journey-1');
    expect(again.id).toBe(intro.id); // idempotent
    expect(await api.karmaSummary()).toMatchObject({ balance: 75, held: 25 });
    await expect(api.introRequest(ids.tess, alternate, 'again', 'personal', null, 'journey-1b')).rejects.toMatchObject({ code: 'duplicate_request' });
  });

  it('only the current holder can forward; the intermediary forwards', async () => {
    await expect((await as('ivo')).introForward(intro.id)).rejects.toMatchObject({ code: 'not_found' });
    await expect((await as('tess')).introForward(intro.id)).rejects.toMatchObject({ code: 'forbidden' });
    const api = await as('bea');
    const inbox = await api.introInbox();
    expect(inbox.map((i) => i.id)).toEqual([intro.id]);
    expect(inbox[0]).toMatchObject({ role: 'intermediary', position: { hop: 1, of: 1 } });
    expect(inbox[0].next_person?.handle).toBe('tess');
    expect((await api.introForward(intro.id)).status).toBe('forwarded');
  });

  it('the target accepts and confirms; karma settles to the intermediary exactly once', async () => {
    const api = await as('tess');
    expect((await api.introInbox()).map((i) => i.role)).toEqual(['target']);
    await expect(api.introConfirm(intro.id, 'confirm-1')).rejects.toMatchObject({ code: 'invalid_state' });
    expect((await api.introAccept(intro.id)).status).toBe('accepted');
    expect((await api.introConfirm(intro.id, 'confirm-1')).status).toBe('completed');
    expect((await api.introConfirm(intro.id, 'confirm-2')).status).toBe('completed'); // double confirm pays once
    await expect((await as('rhea')).introConfirm(intro.id, 'x')).rejects.toMatchObject({ code: 'forbidden' });

    expect(await (await as('bea')).karmaSummary()).toMatchObject({ balance: 125, held: 0, lifetime_earned: 25 });
    expect(await (await as('rhea')).karmaSummary()).toMatchObject({ balance: 75, held: 0, lifetime_earned: 0 });
    expect((await (await as('rhea')).profileGet('bea')).lifetime_karma).toBe(25); // lifetime is public
  });
});

describe('refunds', () => {
  const routeVia = async (target: string, via: string) =>
    (await (await as('rhea')).routesFind(ids[target])).find((r) => r.people[0]?.handle === via)!.id;

  it('decline → full refund, silent to the requester', async () => {
    const api = await as('rhea');
    const before = (await api.karmaSummary()).balance;
    const i = await api.introRequest(ids.tom, await routeVia('tom', 'ivo'), 'Hi Ivo, would you introduce me to Tom?', 'personal', null, 'decline-1');
    expect((await api.karmaSummary()).balance).toBe(before - 25);
    expect((await (await as('ivo')).introDecline(i.id)).status).toBe('declined'); // the decliner sees their own decline
    const seen = await statusFor('rhea', i.id);
    expect(['declined', 'closed']).toContain(seen); // v0.3 (P6) maps it to "closed" for the requester
    const mine = (await (await as('rhea')).introSent()).find((x) => x.id === i.id)!;
    expect(mine.next_person).toBeNull(); // never reveals who declined
    expect(await (await as('rhea')).karmaSummary()).toMatchObject({ balance: before, held: 0 });
    await expect((await as('rhea')).introRequest(ids.tom, await routeVia('tom', 'ivo'), 'retry', 'personal', null, 'decline-2')).rejects.toMatchObject({ code: 'rate_limited' });
  });

  it('cancel before any forward → full refund', async () => {
    const api = await as('rhea');
    const before = (await api.karmaSummary()).balance;
    const i = await api.introRequest(ids.tia, await routeVia('tia', 'ivo'), 'Hi Ivo, would you introduce me to Tia?', 'personal', null, 'cancel-1');
    await expect((await as('ivo')).introCancel(i.id)).rejects.toMatchObject({ code: 'forbidden' });
    expect((await (await as('rhea')).introCancel(i.id)).status).toBe('cancelled');
    expect(await (await as('rhea')).karmaSummary()).toMatchObject({ balance: before, held: 0 });
  });

  it('expiry (advance time → app.intro_expire_due) → full refund, exactly once', async () => {
    const api = await as('rhea');
    const before = (await api.karmaSummary()).balance;
    const i = await api.introRequest(ids.tia, await routeVia('tia', 'ivo'), 'Hi Ivo, once more for Tia?', 'personal', null, 'expire-1');
    expect(await p.preview.advanceTime(24)).toMatchObject({ expired: 0 });
    expect(await p.preview.advanceTime(49)).toMatchObject({ expired: 1, offsetHours: 73 });
    expect(await p.preview.expireDue()).toBe(0);
    expect(await statusFor('rhea', i.id)).toBe('expired');
    expect(await (await as('rhea')).karmaSummary()).toMatchObject({ balance: before, held: 0 });
  });
});

describe('consent (D4)', () => {
  it('revoking consent removes the route for another user immediately, and a stale route id is refused', async () => {
    const before = await (await as('rhea')).routesFind(ids.tess);
    const viaBea = before.find((r) => r.people[0]?.handle === 'bea');
    expect(viaBea).toBeDefined();
    await (await as('bea')).relationshipSetConsent(ids.tess, 'private');
    const after = await (await as('rhea')).routesFind(ids.tess);
    expect(after.some((r) => r.people.some((x) => x.handle === 'bea'))).toBe(false);
    const err = await (await as('rhea')).introRequest(ids.tess, viaBea!.id, 'via Bea', 'personal', null, 'stale-1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe('consent_required');
  });

  it('nobody can read another person’s ratings; what-if overrides only for own edges', async () => {
    const rels = await (await as('ivo')).relationshipList();
    expect(rels.every((r) => ['tess', 'tom', 'tia'].includes(r.person.handle))).toBe(true);
    await expect((await as('rhea')).routesFind(ids.tess, { [ids.tom]: 50 })).rejects.toMatchObject({ code: 'forbidden' });
    const what = await (await as('rhea')).routesFind(ids.tess, { [ids.ivo]: 10 });
    expect(what.some((r) => r.people[0]?.handle === 'ivo')).toBe(false); // pushed below the comfort floor
  });

  it('the ledger reconciles after every journey', async () => {
    expect((await p.preview.reconcile()).filter((r) => !r.ok)).toEqual([]);
  });
});

describe('synthetic users', () => {
  it('lists users with who is waiting, and switching identity changes auth.uid()', async () => {
    const users = await p.preview.listUsers('Target');
    expect(users.map((u) => u.handle).sort()).toEqual(['tess', 'tia', 'tom']);
    await p.preview.switchUser(ids.tom);
    expect((await p.api.profileMe()).handle).toBe('tom');
    expect((await p.preview.currentUser())?.handle).toBe('tom');
  });

  it('signed out, every RPC except public_config is refused', async () => {
    await p.auth.signOut();
    expect(await p.api.publicConfig()).toEqual({ economy_version: 1, routing_version: 1 });
    await expect(p.api.profileMe()).rejects.toBeInstanceOf(ApiError);
  });
});
