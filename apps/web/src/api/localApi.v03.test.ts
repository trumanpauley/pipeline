import { describe, expect, it } from 'vitest';
import { createLocalApi } from './localApi';
import { seedState, uid } from './local/state';
import { ApiError } from './types';
import { reconcile } from '../core/ledger';

/** Contract v0.3 (§7) behaviour of the local backend: P1, P5, P6, notifications, moderation, org admin, export, delete. */

const NOW = new Date('2026-12-07T15:00:00Z');

function setup(as = 'jordan-lee') {
  let user: string | null = uid(as);
  const api = createLocalApi({ state: seedState(NOW), currentUser: () => user, now: () => NOW });
  return { api, as: (key: string | null) => { user = key ? (key.startsWith('u-') ? key : uid(key)) : null; } };
}
const code = async (p: Promise<unknown>) => {
  try { await p; return 'ok'; } catch (e) { return e instanceof ApiError ? e.code : String(e); }
};
const keysDeep = (v: unknown, out = new Set<string>()): Set<string> => {
  if (Array.isArray(v)) v.forEach((x) => keysDeep(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.add(k); keysDeep(x, out); }
  return out;
};
const MIRA = uid('mira-castellanos');
async function sendToMira(t: ReturnType<typeof setup>, key = 'k1') {
  const route = (await t.api.routesFind(MIRA))[0];
  const intro = await t.api.introRequest(MIRA, route.id, 'Hi, would you be open to introducing me? Thank you!', 'personal', null, key);
  return { route, intro };
}

describe('onboarding (v0.3)', () => {
  it('profile_complete_onboarding needs a profile and a community, and is idempotent', async () => {
    const t = setup();
    const id = t.api.authUserFor('fresh@halden.example');
    t.as(id);
    expect(await code(t.api.profileCompleteOnboarding())).toBe('forbidden'); // no profile yet
    await t.api.profileUpsert('fresh-person', 'Fresh Person', null, 'community');
    expect(await code(t.api.profileCompleteOnboarding())).toBe('invalid_state');
    await t.api.communityJoin('c-founders'); // pending is enough
    expect((await t.api.profileCompleteOnboarding()).onboarding_complete).toBe(true);
    expect((await t.api.profileCompleteOnboarding()).onboarding_complete).toBe(true);
  });
});

describe('P1: comfort edits keep consent', () => {
  it('null consent keeps the existing value; a new edge starts private', async () => {
    const t = setup();
    const priya = uid('priya-raman');
    expect((await t.api.relationshipSet(priya, 20, null)).route_consent).toBe('community');
    expect((await t.api.relationshipSet(priya, 70, 3, null)).route_consent).toBe('community');
    expect((await t.api.relationshipSet(uid('wei-zhang'), 60, null)).route_consent).toBe('private');
    expect((await t.api.relationshipSet(uid('wei-zhang'), 60, null, 'network')).route_consent).toBe('network');
  });
});

describe('P6: declines stay private', () => {
  it('only the decliner sees "declined"; the requester sees "closed" and is told nothing about who', async () => {
    const t = setup();
    const { route, intro } = await sendToMira(t);
    const decliner = route.people[0].id;
    t.as(decliner);
    expect((await t.api.introDecline(intro.id)).status).toBe('declined');
    expect((await t.api.introHistory()).find((i) => i.id === intro.id)?.status).toBe('declined');
    t.as('jordan-lee');
    const mine = (await t.api.introHistory()).find((i) => i.id === intro.id)!;
    expect(mine.status).toBe('closed');
    const note = (await t.api.notificationsList()).find((n) => n.intro_id === intro.id)!;
    expect(note.kind).toBe('intro_closed');
    expect(`${note.title} ${note.body}`).not.toContain(route.people[0].display_name.split(' ')[0]);
  });
});

describe('P5: intro history', () => {
  it('an intermediary keeps forwarded intros in history; people not yet reached never see them', async () => {
    const t = setup();
    const { route, intro } = await sendToMira(t);
    if (route.people.length < 2) return;
    t.as(route.people[1].id);
    expect((await t.api.introHistory()).some((i) => i.id === intro.id)).toBe(false);
    t.as(route.people[0].id);
    await t.api.introForward(intro.id);
    expect((await t.api.introInbox()).some((i) => i.id === intro.id)).toBe(false);
    const h = (await t.api.introHistory()).find((i) => i.id === intro.id)!;
    expect(h.role).toBe('intermediary');
    expect(keysDeep(h).has('comfort')).toBe(false);
    t.as(route.people[1].id);
    expect((await t.api.introHistory()).some((i) => i.id === intro.id)).toBe(true);
  });

  it('pages with limit and before', async () => {
    const t = setup();
    const all = await t.api.introHistory(100);
    expect(all.length).toBeGreaterThan(3);
    const page = await t.api.introHistory(2, all[1].created_at);
    expect(page.length).toBe(2);
    expect(page.every((i) => i.created_at < all[1].created_at)).toBe(true);
  });
});

describe('notifications', () => {
  it('requests notify the first holder; mark-read works per id and for all; each user sees only their own', async () => {
    const t = setup();
    const { route, intro } = await sendToMira(t);
    t.as(route.people[0].id);
    const before = (await t.api.notificationsUnreadCount()).unread;
    const list = await t.api.notificationsList();
    const n = list.find((x) => x.intro_id === intro.id)!;
    expect(n.kind).toBe('intro_received');
    expect(keysDeep(list).has('user_id')).toBe(false);
    expect((await t.api.notificationsMarkRead([n.id])).unread).toBe(before - 1);
    expect((await t.api.notificationsMarkRead(null)).unread).toBe(0);
    t.as('jordan-lee');
    expect((await t.api.notificationsList()).some((x) => x.id === n.id)).toBe(false);
    expect((await t.api.notificationsUnreadCount()).unread).toBeGreaterThan(0);
  });

  it('accept and confirm notify the requester and reward the intermediaries', async () => {
    const t = setup('ben-carter');
    // Ben → Jordan → Yuki is seeded and waiting on Jordan.
    t.as('jordan-lee');
    await t.api.introForward('intro-ben-priya');
    t.as('yuki-sato');
    await t.api.introAccept('intro-ben-priya');
    await t.api.introConfirm('intro-ben-priya', 'c1');
    t.as('ben-carter');
    const kinds = (await t.api.notificationsList()).map((n) => n.kind);
    expect(kinds).toContain('intro_accepted');
    expect(kinds).toContain('intro_completed');
    t.as('jordan-lee');
    expect((await t.api.notificationsList()).some((n) => n.kind === 'intro_reward' && n.intro_id === 'intro-ben-priya')).toBe(true);
  });
});

describe('consent revocation (contract §7)', () => {
  it('takes effect immediately: a not-yet-reached hop over a revoked edge closes the intro with a refund', async () => {
    const t = setup();
    const start = (await t.api.karmaSummary()).balance;
    const { route, intro } = await sendToMira(t);
    expect(route.people.length).toBeGreaterThan(0);
    const last = route.people[route.people.length - 1];
    t.as(last.id);
    await t.api.relationshipSetConsent(MIRA, 'private');
    t.as('jordan-lee');
    expect((await t.api.introSent()).find((i) => i.id === intro.id)!.status).toBe('closed');
    expect((await t.api.karmaSummary()).balance).toBe(start);
    expect((await t.api.routesFind(MIRA)).some((r) => r.id === route.id)).toBe(false);
    expect(reconcile(t.api.state.ledger)).toEqual([]);
  });
});

describe('moderation', () => {
  it('owners see pending requests; others are forbidden; approve notifies, decline is silent', async () => {
    const t = setup();
    const reqs = await t.api.communityJoinRequests('c-insights');
    expect(reqs.map((r) => r.user.id).sort()).toEqual([uid('chloe-martin'), uid('omar-haddad')].sort());
    await t.api.communityJoinDecide('c-insights', uid('omar-haddad'), true);
    await t.api.communityJoinDecide('c-insights', uid('chloe-martin'), false);
    expect(await t.api.communityJoinRequests('c-insights')).toEqual([]);
    expect(await code(t.api.communityJoinDecide('c-insights', uid('chloe-martin'), true))).toBe('not_found');
    t.as('omar-haddad');
    expect((await t.api.notificationsList()).some((n) => n.kind === 'join_approved')).toBe(true);
    expect((await t.api.communityListMine()).find((c) => c.id === 'c-insights')?.my_status).toBe('active');
    t.as('chloe-martin');
    expect((await t.api.notificationsList()).length).toBe(0);
    expect((await t.api.communityListMine()).some((c) => c.id === 'c-insights')).toBe(false);
    expect(await code(t.api.communityJoinRequests('c-insights'))).toBe('forbidden');
  });

  it('a new request notifies the moderators', async () => {
    const t = setup('paul-novak');
    await t.api.communityJoin('c-insights');
    t.as('jordan-lee');
    expect((await t.api.notificationsList()).some((n) => n.kind === 'join_request' && n.title.startsWith('Paul Novak'))).toBe(true);
  });
});

describe('organization admin (P8)', () => {
  it('admins get aggregates only; members are forbidden', async () => {
    const t = setup();
    const o = await t.api.orgAdminOverview('org-northgate');
    expect(o.org.my_role).toBe('admin');
    expect(o.member_count).toBeGreaterThan(10);
    expect(o.communities.find((c) => c.id === 'c-insights')?.pending_requests).toBe(2);
    const keys = keysDeep(o);
    for (const k of ['comfort', 'closeness', 'karma_balance', 'message', 'requester', 'target', 'route_consent']) expect(keys.has(k), k).toBe(false);
    expect((await t.api.orgMembers('org-northgate', 5, 0)).length).toBe(5);
    expect(await code(t.api.orgAdminOverview('org-halden'))).toBe('forbidden');
    t.as('priya-raman');
    expect(await code(t.api.orgMembers('org-northgate'))).toBe('forbidden');
  });

  it('policy edits are validated and change funding', async () => {
    const t = setup();
    const base = (await t.api.orgAdminOverview('org-northgate')).policy!;
    expect(await code(t.api.orgPolicySet('org-northgate', { ...base, period: 'week' as never }))).toBe('invalid_input');
    expect(await code(t.api.orgPolicySet('org-northgate', { ...base, eligible_community_ids: ['c-halden'] }))).toBe('invalid_input');
    await t.api.orgPolicySet('org-northgate', { ...base, max_price_per_request: 25 });
    const route = (await t.api.routesFind(MIRA)).find((r) => r.price > 25)!;
    expect(route.funding_options.find((f) => f.org_id === 'org-northgate')?.covers).toBe(0);
    expect(await code(t.api.introRequest(MIRA, route.id, 'Hi there, thank you!', 'organization', 'org-northgate', 'k-org'))).toBe('budget_exceeded');
    await t.api.orgPolicySet('org-northgate', { ...base, enabled: false });
    expect((await t.api.routesFind(MIRA))[0].funding_options.some((f) => f.org_id === 'org-northgate')).toBe(false);
    expect(await code(t.api.introRequest(MIRA, route.id, 'Hi there, thank you!', 'organization', 'org-northgate', 'k-org2'))).toBe('forbidden');
    expect((await t.api.orgAdminOverview('org-northgate')).policy?.enabled).toBe(false);
  });
});

describe('account export and delete', () => {
  it('export has the caller’s own ratings and never anyone else’s, and is rate limited', async () => {
    const t = setup();
    const x = await t.api.accountExport();
    const rels = x.relationships as { person: string; comfort: number | null }[];
    expect(rels.find((r) => r.person === 'Priya Raman')?.comfort).toBe(82);
    // Priya rated Jordan 80. That must never appear in Jordan's export.
    expect(JSON.stringify(x)).not.toContain('"comfort":80');
    for (let n = 0; n < 4; n++) await t.api.accountExport(); // 5 per day, like SQL
    expect(await code(t.api.accountExport())).toBe('rate_limited');
  });

  it('delete needs the exact handle, refunds open intros, removes edges both ways and ends the session', async () => {
    const t = setup();
    await sendToMira(t);
    expect(await code(t.api.accountDelete('jordan'))).toBe('invalid_input');
    expect(await t.api.accountDelete('jordan-lee')).toEqual({ deleted: true });
    const J = uid('jordan-lee');
    expect(t.api.state.edges.some((e) => e.rater === J || e.ratee === J)).toBe(false);
    expect(t.api.state.intros.some((i) => (i.requester === J || i.target === J || i.route.includes(J)) && ['pending', 'forwarded', 'accepted'].includes(i.status))).toBe(false);
    expect(reconcile(t.api.state.ledger)).toEqual([]);
    expect(await code(t.api.profileMe())).toBe('not_authenticated');
    t.as('ben-carter');
    expect((await t.api.peopleSearch('Jordan')).length).toBe(0);
    const h = (await t.api.introHistory()).find((i) => i.id === 'intro-ben-priya')!;
    expect(h.status).toBe('closed');
    expect(JSON.stringify(h)).not.toContain('Jordan Lee'); // the requester's own message may still say "Hi Jordan"
    expect((await t.api.notificationsList()).some((n) => n.intro_id === 'intro-ben-priya' && n.kind === 'intro_closed')).toBe(true);
  });

  it('debt is private and shown only to its owner', async () => {
    const t = setup();
    expect((await t.api.karmaSummary()).debt).toBe(0);
    t.api.state.debts![uid('jordan-lee')] = 20;
    expect((await t.api.karmaSummary()).debt).toBe(20);
    expect(keysDeep(await t.api.profileGet('jordan-lee').catch(() => ({}))).has('debt')).toBe(false);
  });
});
