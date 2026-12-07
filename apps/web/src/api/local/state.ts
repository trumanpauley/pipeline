import type { IntroStatus, NotificationKind, OrgPolicy, Visibility } from '../types';
import { DEFAULT_ECONOMY, introPrice, splitReward, type EconomyConfig } from '../../core/config';
import { emptyLedger, ensureAccount, holdForIntro, orgAccountId, postTxn, refundIntro, settleIntro, SYSTEM, userAccountId, type LedgerState } from '../../core/ledger';
import { COMMUNITIES, KEY_EDGES, LATE_MEMBERS, ORGS, PEOPLE, type SeedCommunity, type SeedOrg } from './seed';

/** The whole local backend as plain JSON, so it can be snapshotted to sessionStorage between reloads. */

export interface LocalUser {
  id: string; email: string; handle: string | null; display_name: string; headline: string | null;
  discoverable: Visibility; has_profile: boolean; created_at: string;
  /** v0.3: stored, set by profile_complete_onboarding. Absent on old snapshots (treated as derived). */
  onboarding_complete?: boolean;
  /** v0.3: set by account_delete. The row stays as a tombstone so ledger rows remain valid. */
  deleted?: boolean;
}
export interface Membership { community_id: string; user_id: string; role: 'member' | 'moderator' | 'owner'; status: 'pending' | 'active' | 'left' | 'removed'; routable: boolean; requested_at?: string }
export interface Edge {
  rater: string; ratee: string; comfort: number | null; closeness: 1 | 2 | 3 | 4 | 5 | null;
  route_consent: Visibility; hidden: boolean; source: 'manual' | 'import' | 'intro_completed' | 'community'; updated_at: string;
}
export interface LocalIntro {
  id: string; requester: string; target: string; route: string[]; current_hop: number; status: IntroStatus;
  message: string; price: number; funding_account: string; funding_org: string | null; idempotency_key: string;
  confirm_key: string | null; economy_version: number; expires_at: string; created_at: string; resolved_at: string | null;
  accepted_at: string | null;
}
export interface LocalNotification {
  id: string; user_id: string; kind: NotificationKind; created_at: string; read_at: string | null;
  intro_id: string | null; community_id: string | null; org_id: string | null; title: string; body: string;
}
export interface ConsentEvent { user_id: string; subject: string; scope: 'relationship' | 'community'; value: string; at: string }
export type OrgRole = 'member' | 'admin' | 'owner';

export interface IntroEvent { intro_id: string; actor: string | null; kind: string; detail: Record<string, string>; at: string }

export interface LocalState {
  version: 2;
  users: Record<string, LocalUser>;
  orgs: SeedOrg[];
  orgMembers: { org_id: string; user_id: string; role?: OrgRole }[];
  communities: SeedCommunity[];
  members: Membership[];
  edges: Edge[];
  intros: LocalIntro[];
  events: IntroEvent[];
  disputes: { id: string; intro_id: string; by: string; reason: string; at: string }[];
  ledger: LedgerState;
  seq: number;
  // v0.3 additions. Optional so older sessionStorage snapshots still load; createLocalApi fills them in.
  notifications?: LocalNotification[];
  orgPolicies?: Record<string, OrgPolicy>;
  /** P4: karma owed after a correction, per user. Recovered from future earnings (not modelled locally). */
  debts?: Record<string, number>;
  consentLog?: ConsentEvent[];
  /** Last account_export per user, for the rate limit. */
  exports?: Record<string, string>;
}

export const uid = (key: string) => `u-${key}`;

/** Deterministic PRNG so the synthetic graph is identical on every load. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 0x100000000; };
}

export function seedState(now = new Date('2026-12-07T15:00:00Z'), economy: EconomyConfig = DEFAULT_ECONOMY): LocalState {
  const iso = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000).toISOString();
  const ledger = emptyLedger();
  const s: LocalState = {
    version: 2, users: {}, orgs: ORGS, orgMembers: [], communities: COMMUNITIES, members: [], edges: [], intros: [], events: [], disputes: [], ledger, seq: 1000,
  };
  const rand = rng(20261207);

  for (const o of ORGS) {
    const acct = ensureAccount(ledger, 'organization', o.id);
    postTxn(ledger, { kind: 'org_fund', idempotency_key: `budget:${o.id}`, economy_version: economy.version, label: `${o.name} karma budget`, now: iso(90),
      entries: [{ account_id: SYSTEM, amount: -o.budget }, { account_id: acct, amount: o.budget }] });
  }

  PEOPLE.forEach((p, i) => {
    const id = uid(p.key);
    s.users[id] = { id, email: p.email, handle: p.key, display_name: p.name, headline: p.headline, discoverable: p.discoverable, has_profile: true, onboarding_complete: true, created_at: iso(120 - i) };
    const acct = ensureAccount(ledger, 'user', id);
    postTxn(ledger, { kind: 'grant', idempotency_key: `signup:${id}`, economy_version: economy.version, label: 'Welcome to Pipeline', now: iso(120 - i),
      entries: [{ account_id: SYSTEM, amount: -economy.signup_grant }, { account_id: acct, amount: economy.signup_grant }] });
    const orgs = new Set<string>();
    for (const c of p.communities) {
      s.members.push({ community_id: c, user_id: id, role: p.roles?.[c] ?? 'member', status: 'active', routable: true });
      const org = COMMUNITIES.find((x) => x.id === c)?.org_id;
      if (org) orgs.add(org);
    }
    for (const o of orgs) s.orgMembers.push({ org_id: o, user_id: id });
  });
  // One opt-out so `routable` is exercised: Chloe does not act as an intermediary in Northgate.
  const chloe = s.members.find((m) => m.user_id === uid('chloe-martin') && m.community_id === 'c-northgate');
  if (chloe) chloe.routable = false;

  const has = new Set<string>();
  for (const [a, b, comfort, closeness, consent, hidden] of KEY_EDGES) {
    s.edges.push({ rater: uid(a), ratee: uid(b), comfort, closeness, route_consent: consent, hidden: !!hidden, source: 'manual', updated_at: iso(20) });
    has.add(`${uid(a)}>${uid(b)}`);
  }
  // Background ties inside shared communities (never for Jordan: those are all hand-placed above).
  const consents: Visibility[] = ['community', 'community', 'community', 'network', 'network', 'private'];
  const ids = PEOPLE.map((p) => uid(p.key)).filter((x) => x !== uid('jordan-lee'));
  const comms = (id: string) => s.members.filter((m) => m.user_id === id).map((m) => m.community_id);
  for (const a of ids) for (const b of ids) {
    if (a === b || has.has(`${a}>${b}`)) continue;
    const shared = comms(a).filter((c) => comms(b).includes(c)).length;
    if (!shared || rand() > 0.12 + 0.05 * shared) continue;
    s.edges.push({
      rater: a, ratee: b, comfort: rand() < 0.1 ? null : Math.round(25 + rand() * 65), closeness: (1 + Math.floor(rand() * 4)) as 1 | 2 | 3 | 4,
      route_consent: consents[Math.floor(rand() * consents.length)], hidden: false, source: 'manual', updated_at: iso(30),
    });
    has.add(`${a}>${b}`);
  }

  // Added after the background ties so the deterministic graph above is unchanged (v0.3 moderation and org admin).
  for (const m of LATE_MEMBERS) {
    s.members.push({ community_id: m.community, user_id: uid(m.key), role: m.role ?? 'member', status: m.status, routable: true, requested_at: m.status === 'pending' ? iso(m.daysAgo ?? 1) : undefined });
  }
  for (const m of s.orgMembers) {
    if (m.org_id === 'org-northgate' && m.user_id === uid('lena-fischer')) m.role = 'owner';
    if (m.org_id === 'org-northgate' && m.user_id === uid('jordan-lee')) m.role = 'admin';
    if (m.org_id === 'org-halden' && m.user_id === uid('grace-kim')) m.role = 'admin';
  }
  s.orgPolicies = Object.fromEntries(ORGS.map((o) => [o.id, { enabled: true, per_member_cap: o.per_member_cap, period: 'quarter' as const, max_price_per_request: null, eligible_community_ids: [] }]));
  s.debts = {};
  s.consentLog = [];
  s.exports = {};

  // Past completed introductions, run through the real ledger, so lifetime karma is earned, not typed in.
  const past: [string, string, string[], number][] = [
    ['ethan-brooks', 'yuki-sato', ['jordan-lee'], 40], ['ben-carter', 'priya-raman', ['jordan-lee'], 33], ['noor-khalil', 'samuel-adeyemi', ['zara-ahmed', 'jordan-lee'], 28],
    ['ben-carter', 'arjun-mehta', ['ruth-abebe'], 60], ['ethan-brooks', 'mira-castellanos', ['arjun-mehta'], 55], ['leah-cohen', 'daniel-okafor', ['rafael-costa'], 52],
    ['zara-ahmed', 'victor-osei', ['sofia-marquez'], 50], ['kai-andersen', 'nadia-petrova', ['maya-johnson'], 48], ['wei-zhang', 'lucas-moreau', ['lena-fischer'], 46],
    ['samuel-adeyemi', 'elena-rossi', ['priya-raman'], 45], ['jonah-price', 'hannah-weiss', ['marcus-bell'], 44], ['ines-laurent', 'amara-nwosu', ['arjun-mehta'], 42],
    ['tomas-herrera', 'kofi-mensah', ['daniel-okafor'], 41], ['chloe-martin', 'ethan-brooks', ['grace-kim'], 39], ['oliver-grant', 'victor-osei', ['wei-zhang', 'sofia-marquez'], 37],
    ['ruth-abebe', 'lucas-moreau', ['arjun-mehta'], 35], ['yuki-sato', 'theo-nakamura', ['maya-johnson'], 30], ['grace-kim', 'selin-kaya', ['hannah-weiss'], 26],
    ['jordan-lee', 'daniel-okafor', ['aiko-tanaka'], 24], ['leah-cohen', 'fatima-zahra', ['rafael-costa'], 22], ['diego-silva', 'aiko-tanaka', ['priya-raman'], 18],
    ['isabel-duarte', 'mira-castellanos', ['ruth-abebe', 'arjun-mehta'], 15], ['ben-carter', 'grace-kim', ['ethan-brooks'], 12], ['samuel-adeyemi', 'kofi-mensah', ['elena-rossi', 'fatima-zahra'], 10],
  ];
  past.forEach(([r, t, via, daysAgo], i) => {
    const id = `intro-past-${i + 1}`;
    const price = introPrice(via.length, economy);
    const funding = userAccountId(uid(r));
    holdForIntro(ledger, id, funding, price, economy.version, 'Held for an introduction', iso(daysAgo + 3));
    const { perHop } = splitReward(price, via.length, economy);
    settleIntro(ledger, id, via.map((v, h) => ({ account_id: userAccountId(uid(v)), amount: perHop[h] })), economy.version, 'Earned: helped an introduction', iso(daysAgo));
    s.intros.push({
      id, requester: uid(r), target: uid(t), route: via.map(uid), current_hop: via.length, status: 'completed', message: 'Past introduction (synthetic).',
      price, funding_account: funding, funding_org: null, idempotency_key: `seed:${id}`, confirm_key: `seed-confirm:${id}`, economy_version: economy.version,
      expires_at: iso(daysAgo - 6), created_at: iso(daysAgo + 3), resolved_at: iso(daysAgo), accepted_at: iso(daysAgo + 1),
    });
  });

  // Open requests that involve Jordan, so every inbox and sent state exists from the first load.
  const open = (id: string, r: string, t: string, via: string[], hop: number, status: IntroStatus, msg: string, daysAgo: number, orgFunded = false) => {
    const price = introPrice(via.length, economy);
    const funding = orgFunded ? orgAccountId('org-northgate') : userAccountId(uid(r));
    holdForIntro(ledger, id, funding, price, economy.version, `Held: introduction to ${PEOPLE.find((p) => p.key === t)?.name}`, iso(daysAgo));
    s.intros.push({
      id, requester: uid(r), target: uid(t), route: via.map(uid), current_hop: hop, status, message: msg, price, funding_account: funding,
      funding_org: orgFunded ? 'org-northgate' : null, idempotency_key: `seed:${id}`, confirm_key: null, economy_version: economy.version,
      // Each holder has per_hop hours from the last hand-off; seeded requests have about two days left.
      expires_at: new Date(now.getTime() + (economy.expiry_hours.per_hop - 24) * 3_600_000).toISOString(), created_at: iso(daysAgo), resolved_at: null, accepted_at: null,
    });
  };
  open('intro-ben-priya', 'ben-carter', 'yuki-sato', ['jordan-lee'], 0, 'pending',
    'Hi Jordan, I am an economics student at Halden and I am curious how designers at Northgate work with research. Would you be open to introducing me to Yuki? Thank you!', 1);
  open('intro-ethan-elena', 'ethan-brooks', 'elena-rossi', ['jordan-lee', 'samuel-adeyemi'], 0, 'pending',
    'Hi Jordan, I am working on a campus energy project and would love 15 minutes with Elena about how Northgate approaches sustainability reporting. Would you be open to passing this along? No pressure either way.', 2);
  open('intro-hannah-jordan', 'hannah-weiss', 'jordan-lee', ['zara-ahmed'], 1, 'forwarded',
    'Hi Zara, I would love to meet Jordan to hear how the analytics team at Northgate is set up. Would you be open to introducing us? Thank you!', 3);
  open('intro-jordan-theo', 'jordan-lee', 'theo-nakamura', ['aiko-tanaka', 'maya-johnson'], 1, 'forwarded',
    'Hi Aiko, I am hoping to meet Theo Nakamura at Lumen Health to learn how their design team runs research. I believe you could connect me through Maya. Would you be open to it? Thank you!', 4, true);
  s.events.push({ intro_id: 'intro-jordan-theo', actor: uid('aiko-tanaka'), kind: 'forwarded', detail: {}, at: iso(3) });
  s.events.push({ intro_id: 'intro-hannah-jordan', actor: uid('zara-ahmed'), kind: 'forwarded', detail: {}, at: iso(2) });

  // A request that fell through: silent to Jordan, refunded.
  const declinedId = 'intro-jordan-victor';
  open(declinedId, 'jordan-lee', 'victor-osei', ['zara-ahmed', 'sofia-marquez'], 1, 'forwarded', 'Hi Zara, I would love to meet Victor to learn about early-stage investing. Would you be open to an introduction? Thank you!', 9);
  const d = s.intros.find((x) => x.id === declinedId)!;
  d.status = 'declined'; d.resolved_at = iso(6);
  refundIntro(ledger, declinedId, economy.version, 'Refund: introduction not completed', iso(6));
  // Who declined is recorded only in the audit trail; the requester sees 'closed' (P6).
  s.events.push({ intro_id: declinedId, actor: uid('sofia-marquez'), kind: 'decline', detail: {}, at: iso(6) });

  // Jordan's inbox starts with a few notifications, so the unread badge and the inbox have real states.
  const J = uid('jordan-lee');
  const note = (n: number, kind: NotificationKind, daysAgo: number, read: boolean, title: string, body: string, ref: { intro?: string; community?: string; org?: string } = {}) =>
    ({ id: `n-seed-${n}`, user_id: J, kind, created_at: iso(daysAgo), read_at: read ? iso(daysAgo - 0.1) : null, intro_id: ref.intro ?? null, community_id: ref.community ?? null, org_id: ref.org ?? null, title, body });
  s.notifications = [
    note(1, 'intro_reward', 28, true, 'You earned 25 karma', 'Thanks for helping Noor Khalil meet Samuel Adeyemi.', { intro: 'intro-past-3' }),
    note(2, 'intro_closed', 6, true, 'Your request to Victor Osei couldn’t go ahead', 'The 50 karma it held is back in your balance. Nobody is told why, and that’s okay.', { intro: declinedId }),
    note(3, 'intro_forwarded_to_you', 2, true, 'Hannah Weiss would like to meet you', 'Zara Ahmed passed this along. Accept, or decline quietly.', { intro: 'intro-hannah-jordan' }),
    note(4, 'intro_received', 2, false, 'Ethan Brooks would like an intro to Elena Rossi', 'You’re the first of two people on this route.', { intro: 'intro-ethan-elena' }),
    note(5, 'join_request', 1.5, false, 'Omar Haddad asked to join Northgate Insights Circle', 'Approve, or decline quietly. Nobody is told about a decline.', { community: 'c-insights' }),
    note(6, 'intro_received', 1, false, 'Ben Carter would like an intro to Yuki Sato', 'You know Yuki, so you’d introduce them directly.', { intro: 'intro-ben-priya' }),
  ];
  return s;
}

