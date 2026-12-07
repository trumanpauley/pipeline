import { DEFAULT_ECONOMY } from '../../core/config';
import { emptyLedger, ensureAccount, postTxn, SYSTEM } from '../../core/ledger';
import type { GraphSnapshot } from '../../core/routeGraph';
import type { LocalState } from '../local/state';
import type { Visibility } from '../types';
import type { PreviewDb } from './db';

/**
 * Deterministic test graphs for the SQL ↔ TypeScript parity tests, loaded identically into the PGlite
 * database (through the real profile_upsert, then staff-side inserts) and into a local-API state.
 * Test support only; never imported by the app.
 */

export interface GraphSpec {
  name: string;
  people: { key: string; name: string; discoverable: Visibility }[];
  orgs: { key: string; name: string; kind: 'university' | 'enterprise'; members: string[]; budget: number; per_member_cap: number }[];
  communities: { key: string; name: string; org?: string; members: (string | [string, { routable: boolean }])[] }[];
  /** [rater, ratee, comfort, closeness, consent, hidden?] */
  edges: [string, string, number | null, number | null, Visibility, boolean?][];
}

/** Deterministic UUIDs, ordered like the keys' positions (uuid order matters for SQL tie-breaks). */
export const uuidFor = (n: number, kind = 1) => `00000000-0000-4000-8${kind.toString(16).padStart(3, '0')}-${n.toString(16).padStart(12, '0')}`;

export interface LoadedGraph { spec: GraphSpec; id: (key: string) => string; key: (id: string) => string }

export function graphIds(spec: GraphSpec): LoadedGraph {
  const ids = new Map<string, string>();
  spec.people.forEach((p, i) => ids.set(p.key, uuidFor(i + 1, 1)));
  spec.orgs.forEach((o, i) => ids.set(`org:${o.key}`, uuidFor(i + 1, 2)));
  spec.communities.forEach((c, i) => ids.set(`c:${c.key}`, uuidFor(i + 1, 3)));
  const back = new Map([...ids].map(([k, v]) => [v, k]));
  return { spec, id: (k) => ids.get(k) ?? (() => { throw new Error(`no id for ${k}`); })(), key: (id) => back.get(id) ?? id };
}

const member = (m: string | [string, { routable: boolean }]) => (typeof m === 'string' ? { key: m, routable: true } : { key: m[0], routable: m[1].routable });

export async function loadIntoSql(db: PreviewDb, spec: GraphSpec): Promise<LoadedGraph> {
  const g = graphIds(spec);
  for (const p of spec.people) {
    await db.sql(`insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())`, [g.id(p.key), `${p.key}@parity.example.com`]);
    const r = await db.rpc(g.id(p.key), 'profile_upsert', { p_handle: p.key, p_display_name: p.name, p_headline: null, p_discoverable: p.discoverable });
    if (r.error) throw new Error(`profile_upsert ${p.key}: ${r.error.message}`);
  }
  for (const o of spec.orgs) {
    await db.sql(`insert into app.organizations (id, kind, name, slug) values ($1, $2, $3, $4)`, [g.id(`org:${o.key}`), o.kind, o.name, o.key]);
    for (const m of o.members) await db.sql(`insert into app.org_members (org_id, user_id, verified_via) values ($1, $2, 'admin')`, [g.id(`org:${o.key}`), g.id(m)]);
    await db.sql(`insert into app.org_karma_policies (org_id, per_member_cap, period) values ($1, $2, 'month')`, [g.id(`org:${o.key}`), o.per_member_cap]);
    await db.sql(`select app.org_fund($1, $2, $3, 'parity budget')`, [g.id(`org:${o.key}`), o.budget, `parity:fund:${o.key}`]);
  }
  for (const c of spec.communities) {
    await db.sql(`insert into app.communities (id, org_id, name, slug, visibility, join_policy) values ($1, $2, $3, $4, 'public', 'open')`,
      [g.id(`c:${c.key}`), c.org ? g.id(`org:${c.org}`) : null, c.name, c.key]);
    for (const m of c.members.map(member)) {
      await db.sql(`insert into app.community_members (community_id, user_id, routable) values ($1, $2, $3)`, [g.id(`c:${c.key}`), g.id(m.key), m.routable]);
    }
  }
  for (const [a, b, comfort, closeness, consent, hidden] of spec.edges) {
    await db.sql(`insert into app.relationship_edges (rater_id, ratee_id, comfort, closeness, route_consent, hidden_from_routing) values ($1, $2, $3, $4, $5, $6)`,
      [g.id(a), g.id(b), comfort, closeness, consent, !!hidden]);
  }
  return g;
}

export function toLocalState(spec: GraphSpec): { state: LocalState; graph: LoadedGraph } {
  const g = graphIds(spec);
  const now = '2026-12-01T12:00:00.000Z';
  const ledger = emptyLedger();
  const s: LocalState = { version: 2, users: {}, orgs: [], orgMembers: [], communities: [], members: [], edges: [], intros: [], events: [], disputes: [], ledger, seq: 1 };
  for (const p of spec.people) {
    const id = g.id(p.key);
    s.users[id] = { id, email: `${p.key}@parity.example.com`, handle: p.key, display_name: p.name, headline: null, discoverable: p.discoverable, has_profile: true, created_at: now };
    const acct = ensureAccount(ledger, 'user', id);
    postTxn(ledger, { kind: 'grant', idempotency_key: `signup:${id}`, economy_version: DEFAULT_ECONOMY.version, label: 'Welcome', now,
      entries: [{ account_id: SYSTEM, amount: -DEFAULT_ECONOMY.signup_grant }, { account_id: acct, amount: DEFAULT_ECONOMY.signup_grant }] });
  }
  for (const o of spec.orgs) {
    const id = g.id(`org:${o.key}`);
    s.orgs.push({ id, kind: o.kind, name: o.name, slug: o.key, domains: [], budget: o.budget, per_member_cap: o.per_member_cap });
    for (const m of o.members) s.orgMembers.push({ org_id: id, user_id: g.id(m) });
    const acct = ensureAccount(ledger, 'organization', id);
    postTxn(ledger, { kind: 'org_fund', idempotency_key: `budget:${id}`, economy_version: DEFAULT_ECONOMY.version, label: 'budget', now,
      entries: [{ account_id: SYSTEM, amount: -o.budget }, { account_id: acct, amount: o.budget }] });
  }
  for (const c of spec.communities) {
    const id = g.id(`c:${c.key}`);
    s.communities.push({ id, org_id: c.org ? g.id(`org:${c.org}`) : null, name: c.name, slug: c.key, hue: 200, blurb: '', visibility: 'public', join_policy: 'open' });
    for (const m of c.members.map(member)) s.members.push({ community_id: id, user_id: g.id(m.key), role: 'member', status: 'active', routable: m.routable });
  }
  for (const [a, b, comfort, closeness, consent, hidden] of spec.edges) {
    s.edges.push({ rater: g.id(a), ratee: g.id(b), comfort, closeness: closeness as 1 | 2 | 3 | 4 | 5 | null, route_consent: consent, hidden: !!hidden, source: 'manual', updated_at: now });
  }
  return { state: s, graph: g };
}

/** Reads the routing tables back out of the SQL database (for the core reference). */
export async function snapshotFromSql(db: PreviewDb): Promise<GraphSnapshot> {
  const [profiles, memberships, orgMembers, edges, pairCompleted, intermediaryStats, lifetimes] = await Promise.all([
    db.sql<{ id: string; discoverable: Visibility }>(`select user_id::text as id, discoverable from app.profiles`),
    db.sql<GraphSnapshot['memberships'][number]>(`select community_id::text, user_id::text, status, routable from app.community_members`),
    db.sql<GraphSnapshot['orgMembers'][number]>(`select org_id::text, user_id::text from app.org_members`),
    db.sql<GraphSnapshot['edges'][number]>(`select rater_id::text as rater, ratee_id::text as ratee, comfort, closeness, route_consent, hidden_from_routing as hidden from app.relationship_edges`),
    db.sql<{ a: string; b: string; completed: number }>(`select a::text, b::text, completed from app.pair_history`),
    db.sql<{ user_id: string; asked: number; completed: number }>(`select user_id::text, asked, completed from app.intermediary_stats`),
    db.sql<{ id: string; lifetime: number }>(`select owner_id::text as id, lifetime_earned::int as lifetime from app.karma_accounts where owner_kind = 'user'`),
  ]);
  return { profiles, memberships, orgMembers, edges, pairCompleted, intermediaryStats, lifetime: Object.fromEntries(lifetimes.map((l) => [l.id, l.lifetime])) };
}

/** Deterministic PRNG (LCG). */
export function rng(seed: number) {
  let x = seed >>> 0;
  return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 0x100000000; };
}

// ---------------------------------------------------------------------------
// Graphs
// ---------------------------------------------------------------------------

/** Hand-built: direct route, 1/2/3-hop alternates, every exclusion rule, both consent kinds, an org. */
export const HAND_GRAPH: GraphSpec = {
  name: 'hand',
  people: [
    { key: 'req', name: 'Rae Requester', discoverable: 'network' },
    { key: 'amy', name: 'Amy Adler', discoverable: 'network' },
    { key: 'ben', name: 'Ben Brook', discoverable: 'community' },
    { key: 'cat', name: 'Cat Cole', discoverable: 'private' },
    { key: 'dan', name: 'Dan Dale', discoverable: 'network' },
    { key: 'eve', name: 'Eve East', discoverable: 'network' },
    { key: 'fin', name: 'Fin Ford', discoverable: 'private' },
    { key: 'gus', name: 'Gus Gale', discoverable: 'community' },
    { key: 'tgt', name: 'Tia Target', discoverable: 'network' },
    { key: 'hal', name: 'Hal Hart', discoverable: 'network' },
  ],
  orgs: [{ key: 'acme', name: 'Acme', kind: 'enterprise', members: ['req', 'amy', 'dan', 'tgt'], budget: 1000, per_member_cap: 60 }],
  communities: [
    { key: 'one', name: 'Circle One', org: 'acme', members: ['req', 'amy', 'ben', 'dan', ['gus', { routable: false }], 'tgt'] },
    { key: 'two', name: 'Circle Two', members: ['req', 'cat', 'eve', 'fin', 'hal'] },
    { key: 'far', name: 'Far Away', members: ['gus', 'hal', 'tgt'] },
  ],
  edges: [
    ['req', 'amy', 90, 5, 'private'], ['req', 'ben', 70, 3, 'private'], ['req', 'cat', 55, null, 'private'], ['req', 'eve', null, 2, 'private'],
    ['req', 'tgt', 40, 2, 'private'], // direct
    ['amy', 'tgt', 80, 4, 'network'], ['amy', 'dan', 75, 4, 'network'], ['amy', 'ben', 60, 3, 'community'],
    ['ben', 'tgt', 65, 3, 'community'], ['ben', 'dan', 50, 2, 'network'], ['ben', 'fin', 90, 5, 'network'],
    ['cat', 'dan', 70, 4, 'network'], ['cat', 'tgt', 20, 4, 'network'], // below the floor
    ['dan', 'tgt', 85, 5, 'network'], ['dan', 'amy', 60, 3, 'network'],
    ['eve', 'gus', 80, 4, 'network'], ['eve', 'hal', 75, 3, 'community'], ['eve', 'tgt', 70, 3, 'network', true], // hidden
    ['fin', 'tgt', 95, 5, 'network'], // fin is private: unusable at position ≥ 2
    ['gus', 'tgt', 85, 4, 'community'], // gus is not routable where he shares a community with req
    ['hal', 'tgt', 60, 3, 'private'], ['hal', 'dan', 70, 4, 'community'],
    ['tgt', 'amy', 50, 3, 'network'],
  ],
};

/** A deterministic random graph: n people, 3 communities (one in an org), edge probability p. */
export function randomGraph(seed: number, n: number, p: number): GraphSpec {
  const r = rng(seed);
  const vis: Visibility[] = ['network', 'network', 'community', 'private'];
  const consent: Visibility[] = ['network', 'network', 'community', 'private'];
  const people = Array.from({ length: n }, (_, i) => ({ key: `p${String(i).padStart(2, '0')}`, name: `Person ${i}`, discoverable: vis[Math.floor(r() * vis.length)] }));
  const comms = ['red', 'green', 'blue'].map((k) => ({ key: k, name: `Team ${k}`, org: k === 'red' ? 'org' : undefined, members: [] as (string | [string, { routable: boolean }])[] }));
  for (const q of people) for (const c of comms) if (r() < 0.45) c.members.push(r() < 0.1 ? [q.key, { routable: false }] : q.key);
  const edges: GraphSpec['edges'] = [];
  for (const a of people) for (const b of people) {
    if (a === b || r() > p) continue;
    edges.push([a.key, b.key, r() < 0.1 ? null : 15 + Math.floor(r() * 86), r() < 0.1 ? null : 1 + Math.floor(r() * 5), consent[Math.floor(r() * consent.length)], r() < 0.04]);
  }
  return { name: `random-${seed}`, people, orgs: [{ key: 'org', name: 'Org', kind: 'university', members: people.filter(() => r() < 0.5).map((q) => q.key), budget: 500, per_member_cap: 40 }], communities: comms, edges };
}
