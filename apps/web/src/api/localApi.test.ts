import { describe, expect, it } from 'vitest';
import { createLocalApi } from './localApi';
import { seedState, uid } from './local/state';
import { RPC_NAMES } from './PipelineApi';
import { ApiError } from './types';
import { reconcile, balance, userAccountId, orgAccountId } from '../core/ledger';
import { DEFAULT_ECONOMY, introPrice } from '../core/config';

const NOW = new Date('2026-12-07T15:00:00Z');

function setup(as = 'jordan-lee') {
  let user: string | null = uid(as);
  let clock = NOW;
  const api = createLocalApi({ state: seedState(NOW), currentUser: () => user, now: () => clock });
  return {
    api,
    as: (key: string | null) => { user = key ? (key.startsWith('u-') ? key : uid(key)) : null; },
    advance: (days: number) => { clock = new Date(clock.getTime() + days * 86_400_000); },
  };
}

const code = async (p: Promise<unknown>) => {
  try { await p; return 'ok'; } catch (e) { return e instanceof ApiError ? e.code : String(e); }
};
/** Every key anywhere in a JSON value. */
const keysDeep = (v: unknown, out = new Set<string>()): Set<string> => {
  if (Array.isArray(v)) v.forEach((x) => keysDeep(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.add(k); keysDeep(x, out); }
  return out;
};

async function sendToMira(t: ReturnType<typeof setup>, key = 'k1') {
  const routes = await t.api.routesFind(uid('mira-castellanos'));
  const r = routes[0];
  return { routes, intro: await t.api.introRequest(uid('mira-castellanos'), r.id, 'Hi, would you be open to introducing me? Thank you!', 'personal', null, key), route: r };
}

describe('contract shape', () => {
  it('implements every RPC in the contract', () => {
    const { api } = setup();
    for (const m of Object.keys(RPC_NAMES)) expect(typeof (api as unknown as Record<string, unknown>)[m]).toBe('function');
  });

  it('rejects calls without a session', async () => {
    const t = setup();
    t.as(null);
    expect(await code(t.api.profileMe())).toBe('not_authenticated');
    expect(await code(t.api.routesFind(uid('mira-castellanos')))).toBe('not_authenticated');
    expect(await code(t.api.karmaSummary())).toBe('not_authenticated');
  });
});

describe('privacy (D5)', () => {
  it('never returns another user’s comfort, closeness or edges from any read RPC', async () => {
    const t = setup();
    const target = uid('mira-castellanos');
    const outputs: unknown[] = [
      await t.api.profileGet('priya-raman'), await t.api.peopleSearch('an'), await t.api.routesFind(target),
      await t.api.introInbox(), await t.api.introSent(), await t.api.communityMembers('c-northgate', 100, 0),
    ];
    const keys = keysDeep(outputs);
    for (const k of ['comfort', 'closeness', 'band', 'route_consent', 'hidden_from_routing', 'score', 'hopP', 'karma_balance', 'balance']) {
      expect(keys.has(k), k).toBe(false);
    }
  });

  it('relationship_list returns only the caller’s own edges', async () => {
    const t = setup();
    const mine = await t.api.relationshipList();
    const ownIds = new Set(t.api.state.edges.filter((e) => e.rater === uid('jordan-lee')).map((e) => e.ratee));
    expect(mine.length).toBe(ownIds.size);
    expect(mine.every((r) => ownIds.has(r.person.id))).toBe(true);
    // Priya rated Jordan 80: that number must never surface for Jordan.
    expect(JSON.stringify(mine)).not.toContain('"comfort":80');
  });

  it('what-if overrides apply only to the caller’s own edges and save nothing', async () => {
    const t = setup();
    const before = JSON.stringify(t.api.state.edges);
    // Raising the caller's own comfort brings routes through Aiko in; below the comfort floor drops them.
    const viaAiko = (rs: { people: { id: string }[] }[]) => rs.filter((r) => r.people[0]?.id === uid('aiko-tanaka')).length;
    const a = await t.api.routesFind(uid('mira-castellanos'), { [uid('aiko-tanaka')]: 100 });
    expect(viaAiko(a)).toBeGreaterThan(0);
    expect(viaAiko(await t.api.routesFind(uid('mira-castellanos'), { [uid('aiko-tanaka')]: 0 }))).toBe(0);
    expect(JSON.stringify(t.api.state.edges)).toBe(before);
    // Lucas is not Jordan's edge: overriding someone else's edge is refused (contract §6, v0.2)
    expect(await code(t.api.routesFind(uid('mira-castellanos'), { [uid('lucas-moreau')]: 0 }))).toBe('forbidden');
    expect(await code(t.api.routesFind(uid('mira-castellanos'), { [uid('aiko-tanaka')]: 50.5 }))).toBe('invalid_input');
  });

  it('balance is private: profile_get exposes lifetime karma only', async () => {
    const t = setup();
    const p = await t.api.profileGet('priya-raman');
    expect(p.lifetime_karma).toBeGreaterThan(0);
    expect(Object.keys(p)).not.toContain('karma_balance');
    const mine = await t.api.profileMe();
    expect(typeof mine.karma_balance).toBe('number');
  });

  it('profiles follow discoverable settings', async () => {
    const t = setup('ben-carter'); // Halden only: shares no community with Paul (private) or Lena (Northgate/Fintech)
    expect(await code(t.api.profileGet('paul-novak'))).toBe('not_found');
    expect(await code(t.api.profileGet('lena-fischer'))).toBe('not_found');
    expect(await code(t.api.profileGet('mira-castellanos'))).toBe('ok'); // network-discoverable
    expect((await t.api.peopleSearch('paul')).length).toBe(0);
  });
});

describe('consent (D4)', () => {
  it('an edge with private consent never appears in someone else’s route, but works in the rater’s own search', async () => {
    const t = setup();
    // Jordan → Elena is private. Jordan can still route through Elena in Jordan's own searches.
    const own = await t.api.routesFind(uid('theo-nakamura'), null, 10);
    expect(own.some((r) => r.people[0].id === uid('elena-rossi'))).toBe(true);
    // For Samuel, the Jordan → Elena edge must be unusable.
    t.as('samuel-adeyemi');
    for (const r of await t.api.routesFind(uid('theo-nakamura'), null, 10)) {
      const nodes = [uid('samuel-adeyemi'), ...r.people.map((p) => p.id)];
      for (let i = 0; i < nodes.length - 1; i++) expect(`${nodes[i]}>${nodes[i + 1]}`).not.toBe(`${uid('jordan-lee')}>${uid('elena-rossi')}`);
    }
  });

  it('withdrawing consent removes the edge from other people’s routes immediately', async () => {
    const t = setup('zara-ahmed');
    const zaraBefore = (await t.api.routesFind(uid('mira-castellanos'), null, 10)).some((r) => r.people.some((p) => p.id === uid('sofia-marquez')));
    expect(zaraBefore).toBe(true);
    t.as('sofia-marquez');
    await t.api.relationshipSetConsent(uid('lucas-moreau'), 'private');
    t.as('zara-ahmed');
    const routes = await t.api.routesFind(uid('mira-castellanos'), null, 10);
    for (const r of routes) {
      const ids = r.people.map((p) => p.id);
      const i = ids.indexOf(uid('sofia-marquez'));
      if (i >= 0) expect(ids[i + 1] ?? uid('mira-castellanos')).not.toBe(uid('lucas-moreau'));
    }
  });

  it('hidden edges are excluded from routing', async () => {
    const t = setup();
    const via = async () => (await t.api.routesFind(uid('mira-castellanos'), null, 10)).map((r) => r.people[0].id);
    expect(await via()).toContain(uid('priya-raman'));
    await t.api.relationshipHide(uid('priya-raman'), true);
    expect(await via()).not.toContain(uid('priya-raman'));
  });

  it('a route that loses consent cannot be requested (server re-validation)', async () => {
    const t = setup();
    const routes = await t.api.routesFind(uid('mira-castellanos'), null, 10);
    const viaLena = routes.find((r) => r.people.slice(1).some((p) => p.id === uid('lena-fischer')))!;
    expect(viaLena).toBeDefined();
    const ids = viaLena.people.map((p) => p.id);
    t.as(ids[ids.indexOf(uid('lena-fischer')) - 1]);
    await t.api.relationshipSetConsent(uid('lena-fischer'), 'private');
    t.as('jordan-lee');
    expect(await code(t.api.introRequest(uid('mira-castellanos'), viaLena.id, 'Hello', 'personal', null, 'k'))).toBe('consent_required');
  });

  it('returns routes with a recommended first, alternates with distinct first hops, and no raw scores', async () => {
    const t = setup();
    const routes = await t.api.routesFind(uid('mira-castellanos'));
    expect(routes.length).toBeGreaterThanOrEqual(3);
    expect(routes[0].recommended).toBe(true);
    expect(routes.slice(1).every((r) => !r.recommended)).toBe(true);
    for (const r of routes) {
      expect(r.hops.length).toBe(r.intermediaries + 1);
      expect(['high', 'medium', 'low']).toContain(r.likelihood_band);
      expect(r.people.map((p) => p.id)).not.toContain(uid('jordan-lee'));
      expect(r.price).toBe(introPrice(r.intermediaries, DEFAULT_ECONOMY));
    }
  });
});

describe('intro lifecycle', () => {
  it('holds on request, idempotently', async () => {
    const t = setup();
    const before = (await t.api.karmaSummary()).balance;
    const { intro, route } = await sendToMira(t);
    const again = await t.api.introRequest(uid('mira-castellanos'), route.id, 'x', 'personal', null, 'k1');
    expect(again.id).toBe(intro.id);
    const k = await t.api.karmaSummary();
    expect(k.balance).toBe(before - route.price);
    expect(k.held).toBeGreaterThanOrEqual(route.price);
    expect(reconcile(t.api.state.ledger)).toEqual([]);
  });

  it('rejects a duplicate open request to the same target', async () => {
    const t = setup();
    const { route } = await sendToMira(t);
    expect(await code(t.api.introRequest(uid('mira-castellanos'), route.id, 'again', 'personal', null, 'k2'))).toBe('duplicate_request');
  });

  it('forward → accept → confirm settles to intermediaries exactly once; only the target may confirm', async () => {
    const t = setup();
    const { intro, route } = await sendToMira(t);
    const people = route.people.map((p) => p.id);
    const lifeBefore = people.map((p) => (t.api.state.ledger.entries.filter((e) => e.account_id === userAccountId(p) && e.counts_as_earned).reduce((a, e) => a + e.amount, 0)));
    for (const p of people) { t.as(p); await t.api.introForward(intro.id, null); }
    t.as('jordan-lee');
    expect(await code(t.api.introConfirm(intro.id, 'c1'))).toBe('forbidden');
    t.as(people[0]);
    expect(await code(t.api.introAccept(intro.id))).toBe('forbidden');
    t.as('mira-castellanos');
    const inbox = await t.api.introInbox();
    expect(inbox.find((i) => i.id === intro.id)?.role).toBe('target');
    await t.api.introAccept(intro.id);
    const done = await t.api.introConfirm(intro.id, 'c1');
    expect(done.status).toBe('completed');
    const replay = await t.api.introConfirm(intro.id, 'c1');
    expect(replay.status).toBe('completed');
    const lifeAfter = people.map((p) => (t.api.state.ledger.entries.filter((e) => e.account_id === userAccountId(p) && e.counts_as_earned).reduce((a, e) => a + e.amount, 0)));
    expect(lifeAfter.reduce((a, b) => a + b, 0) - lifeBefore.reduce((a, b) => a + b, 0)).toBe(route.price);
    expect(reconcile(t.api.state.ledger)).toEqual([]);
  });

  it('declines silently: the requester sees "closed" (v0.3, P6) with no hint of who, and is refunded in full', async () => {
    const t = setup();
    const start = (await t.api.karmaSummary()).balance;
    const { intro, route } = await sendToMira(t);
    t.as(route.people[0].id);
    await t.api.introDecline(intro.id);
    t.as('jordan-lee');
    const sent = (await t.api.introSent()).find((i) => i.id === intro.id)!;
    expect(sent.status).toBe('closed');
    expect(sent.next_person).toBeNull();
    expect(sent.position).toBeNull();
    expect((await t.api.karmaSummary()).balance).toBe(start);
    expect(reconcile(t.api.state.ledger)).toEqual([]);
  });

  it('only the current intermediary may forward or decline; others are forbidden', async () => {
    const t = setup();
    const { intro, route } = await sendToMira(t);
    if (route.people.length > 1) { t.as(route.people[1].id); expect(await code(t.api.introForward(intro.id))).toBe('forbidden'); }
    t.as('mira-castellanos');
    expect(await code(t.api.introDecline(intro.id))).toBe('forbidden');
    t.as('ben-carter');
    expect(await code(t.api.introForward(intro.id))).toBe('not_found');
  });

  it('intermediary view shows only their hop, position and the next person (D10)', async () => {
    const t = setup();
    const inbox = await t.api.introInbox();
    const two = inbox.find((i) => i.id === 'intro-ethan-elena')!;
    expect(two.role).toBe('intermediary');
    expect(two.position).toEqual({ hop: 1, of: 2 });
    expect(two.next_person?.id).toBe(uid('samuel-adeyemi'));
    // Only the viewer's own comfort, as words; never a number and never someone else's rating.
    expect(two.reasons.join(' ')).not.toMatch(/\d/);
  });

  it('the requester sees who holds the request while open, and nobody once it is declined (v0.2)', async () => {
    const t = setup();
    const theo = (await t.api.introSent()).find((i) => i.id === 'intro-jordan-theo')!;
    expect(theo.next_person?.id).toBe(uid('maya-johnson'));
    expect(theo.position).toEqual({ hop: 2, of: 3 });
    const victor = (await t.api.introSent()).find((i) => i.id === 'intro-jordan-victor')!;
    expect(victor.status).toBe('closed'); // v0.3 (P6)
    expect(victor.next_person).toBeNull();
    expect(victor.position).toBeNull();
  });

  it('a direct route is free, holds nothing and goes straight to the target (v0.2)', async () => {
    const t = setup();
    const target = uid('priya-raman');
    const routes = await t.api.routesFind(target);
    const direct = routes.find((r) => r.intermediaries === 0)!;
    expect(direct.price).toBe(0);
    const start = (await t.api.karmaSummary()).balance;
    const intro = await t.api.introRequest(target, direct.id, 'Hi Priya, could we talk?', 'personal', null, 'direct-1');
    expect(intro.next_person?.id).toBe(target);
    expect((await t.api.karmaSummary()).balance).toBe(start);
    const asPriya = createLocalApi({ state: t.api.state, currentUser: () => target, now: () => new Date('2026-12-07T16:00:00Z') });
    expect((await asPriya.introInbox()).some((i) => i.id === intro.id)).toBe(true);
  });

  it('a route that only exists under a what-if is refused with consent_required until comfort is saved', async () => {
    const t = setup();
    const target = uid('mira-castellanos');
    const priya = uid('priya-raman');
    const rel = (await t.api.relationshipList()).find((r) => r.person.id === priya)!;
    await t.api.relationshipSet(priya, 5, rel.closeness, rel.route_consent); // below the comfort floor: Priya routes vanish
    expect((await t.api.routesFind(target)).some((r) => r.people[0]?.id === priya)).toBe(false);
    const whatIf = (await t.api.routesFind(target, { [priya]: 90 })).find((r) => r.people[0]?.id === priya)!;
    expect(await code(t.api.introRequest(target, whatIf.id, 'Hi', 'personal', null, 'w1'))).toBe('consent_required');
    await t.api.relationshipSet(priya, 90, rel.closeness, rel.route_consent);
    expect((await t.api.introRequest(target, whatIf.id, 'Hi', 'personal', null, 'w2')).status).toBe('pending');
  });

  it('intro errors: non-participant not_found, participant who cannot act forbidden, wrong state invalid_state', async () => {
    const t = setup();
    expect(await code(t.api.introForward('intro-past-5', null))).toBe('not_found'); // Jordan is not on this one
    expect(await code(t.api.introForward('intro-jordan-theo', null))).toBe('forbidden'); // requester cannot forward
    expect(await code(t.api.introForward('intro-jordan-victor', null))).toBe('invalid_state');
  });

  it('the requester can cancel before any forward, and gets a refund; not after', async () => {
    const t = setup();
    const start = (await t.api.karmaSummary()).balance;
    const { intro } = await sendToMira(t);
    expect((await t.api.introCancel(intro.id)).status).toBe('cancelled');
    expect((await t.api.karmaSummary()).balance).toBe(start);
    const sent = (await t.api.introSent()).find((i) => i.id === 'intro-jordan-theo')!;
    expect(await code(t.api.introCancel(sent.id))).toBe('invalid_state');
  });

  it('expires open requests at expires_at and refunds them', async () => {
    const t = setup();
    const start = (await t.api.karmaSummary()).balance;
    const { intro } = await sendToMira(t);
    t.advance(DEFAULT_ECONOMY.expiry_hours.per_hop / 24 + 1);
    const sent = (await t.api.introSent()).find((i) => i.id === intro.id)!;
    expect(sent.status).toBe('expired');
    expect((await t.api.karmaSummary()).balance).toBe(start);
    expect(reconcile(t.api.state.ledger)).toEqual([]);
  });

  it('refuses requests the requester cannot afford', async () => {
    const t = setup('ben-carter');
    const acct = userAccountId(uid('ben-carter'));
    const bal = balance(t.api.state.ledger, acct);
    // Drain Ben's balance with a synthetic adjustment so the next hold must fail.
    t.api.state.ledger.entries.push({ id: 99999, txn_id: 'drain', account_id: acct, amount: -bal, counts_as_earned: false });
    t.api.state.ledger.entries.push({ id: 99998, txn_id: 'drain', account_id: 'acct_system', amount: bal, counts_as_earned: false });
    const routes = await t.api.routesFind(uid('mira-castellanos'));
    expect(routes.length).toBeGreaterThan(0);
    expect(await code(t.api.introRequest(uid('mira-castellanos'), routes[0].id, 'Hi', 'personal', null, 'b1'))).toBe('insufficient_karma');
  });

  it('org funding draws from the org account, respects the per-member cap, and refunds to the org', async () => {
    const t = setup();
    const org = 'org-northgate';
    const orgBefore = balance(t.api.state.ledger, orgAccountId(org));
    const routes = await t.api.routesFind(uid('mira-castellanos'));
    const opt = routes[0].funding_options.find((f) => f.account === 'organization' && f.org_id === org);
    expect(opt?.org_id).toBe(org);
    const intro = await t.api.introRequest(uid('mira-castellanos'), routes[0].id, 'Hi', 'organization', org, 'o1');
    expect(balance(t.api.state.ledger, orgAccountId(org))).toBe(orgBefore - routes[0].price);
    await t.api.introCancel(intro.id);
    expect(balance(t.api.state.ledger, orgAccountId(org))).toBe(orgBefore);
    expect(await code(t.api.introRequest(uid('mira-castellanos'), routes[0].id, 'Hi', 'organization', 'org-nope', 'o2'))).toBe('forbidden');
  });

  it('disputes are open to the requester within the window', async () => {
    const t = setup();
    const { intro, route } = await sendToMira(t);
    for (const p of route.people) { t.as(p.id); await t.api.introForward(intro.id); }
    t.as('mira-castellanos');
    await t.api.introAccept(intro.id);
    await t.api.introConfirm(intro.id, 'c');
    expect(await code(t.api.introDispute(intro.id, 'Did not happen'))).toBe('forbidden');
    t.as('jordan-lee');
    const d = await t.api.introDispute(intro.id, 'We never met');
    expect(d.dispute_id).toMatch(/^dispute-/);
  });
});

describe('profiles and communities', () => {
  it('new users get one signup grant, idempotently, and join communities by policy', async () => {
    const t = setup();
    const id = t.api.authUserFor('new.person@halden.example');
    t.as(id);
    expect(await code(t.api.profileMe())).toBe('not_found');
    const p = await t.api.profileUpsert('new-person', 'New Person', null, 'community');
    expect(p.karma_balance).toBe(DEFAULT_ECONOMY.signup_grant);
    expect(p.onboarding_complete).toBe(false);
    const p2 = await t.api.profileUpsert('new-person', 'New Person', 'Student', 'community');
    expect(p2.karma_balance).toBe(DEFAULT_ECONOMY.signup_grant);
    expect((await t.api.communityJoin('c-halden')).my_status).toBe('active'); // domain match
    expect((await t.api.communityJoin('c-founders')).my_status).toBe('pending'); // request
    expect(await code(t.api.communityJoin('c-northgate'))).toBe('not_found'); // other org's community is invisible
    // v0.3: joining no longer completes onboarding by itself; profile_complete_onboarding does.
    expect((await t.api.profileMe()).onboarding_complete).toBe(false);
    expect((await t.api.profileCompleteOnboarding()).onboarding_complete).toBe(true);
    const taken = await t.api.profileUpsert('jordan-lee', 'X', null, 'community').catch((e: unknown) => e);
    expect(taken).toBeInstanceOf(ApiError);
    expect((taken as ApiError).code).toBe('duplicate_request');
    expect((taken as ApiError).detail).toBe('handle_taken');
    expect(await code(t.api.profileUpsert('NO SPACES', 'X', null, 'community'))).toBe('invalid_input');
  });

  it('community members are visible only to members', async () => {
    const t = setup('kofi-mensah');
    expect(await code(t.api.communityMembers('c-northgate', 50, 0))).toBe('forbidden');
    expect((await t.api.communityMembers('c-climate', 50, 0)).length).toBeGreaterThan(5);
  });
});
