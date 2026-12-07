import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING as CFG, introPrice, DEFAULT_ECONOMY } from '../../core/config';
import { fundingOptions } from '../../core/funding';
import { indexGraph, routingInputFromSnapshot, type GraphSnapshot } from '../../core/routeGraph';
import { findRoutes, likelihoodBand } from '../../core/routing';
import { createLocalApi } from '../localApi';
import type { PipelineApi } from '../PipelineApi';
import { ApiError, type Route } from '../types';
import { cloneTemplate, type PreviewDb } from './db';
import { createPgliteApi } from './pgliteApi';
import { HAND_GRAPH, loadIntoSql, randomGraph, snapshotFromSql, toLocalState, type GraphSpec, type LoadedGraph } from './parityGraphs';

/**
 * Parity: `routes_find` through the real SQL (PGlite) against the TypeScript side, on deterministic graphs.
 *
 * 1. SQL ↔ core reference (strict). core/routeGraph.ts (eligibility + features) → core/routing.ts (search,
 *    scoring, diversity) → core/funding.ts, on a snapshot read back from the same database. Must be equal:
 *    node sequences, order, recommended flag, likelihood band, price and funding options.
 * 2. SQL ↔ localApi (the in-memory backend, which builds its routing input with routingInputFromSnapshot
 *    and its funding options with core/funding). Strict.
 * 3. Ledger outcomes (balance, held, lifetime) after settle and after refund match between SQL and localApi.
 */

interface Summary { people: string[]; recommended: boolean; band: string; price: number; funding: string }
type Outcome = Summary[] | { error: string };

const summarize = (routes: Route[], key: (id: string) => string): Summary[] => routes.map((r) => ({
  people: r.people.map((p) => key(p.id)), recommended: r.recommended, band: r.likelihood_band, price: r.price,
  funding: r.funding_options.map((f) => `${f.account}${f.org_id ? `:${key(f.org_id)}` : ''}:${f.label}:${f.covers}`).join(' | '),
}));

async function viaApi(api: PipelineApi, target: string, key: (id: string) => string): Promise<Outcome> {
  try { return summarize(await api.routesFind(target), key); } catch (e) { return { error: e instanceof ApiError ? e.code : String(e) }; }
}

/** The TypeScript reference: core only, fed from a snapshot of the SQL tables. */
async function viaCore(db: PreviewDb, snap: GraphSnapshot, requester: string, target: string, key: (id: string) => string): Promise<Outcome> {
  const idx = indexGraph(snap);
  if (!idx.canSee(requester, target)) return { error: 'not_found' };
  const routes = findRoutes(routingInputFromSnapshot(snap, requester, target, null, CFG, idx), CFG, 5);
  const [{ balance }] = await db.sql<{ balance: number }>(`select balance::int from app.karma_accounts where owner_kind = 'user' and owner_id = $1`, [requester]);
  const orgs = await db.sql<{ org_id: string; name: string; enabled: boolean; eligible: boolean; per_member_cap: number; max_price_per_request: number | null; org_balance: number; spent_this_period: number }>(`
    select o.id::text as org_id, o.name, coalesce(p.enabled, false) as enabled,
           (p.eligible_community_ids is null or exists (select 1 from app.community_members cm where cm.user_id = m.user_id and cm.status = 'active' and cm.community_id = any (p.eligible_community_ids))) as eligible,
           coalesce(p.per_member_cap, 0) as per_member_cap, p.max_price_per_request, coalesce(a.balance, 0)::int as org_balance,
           coalesce((select sum(r.price) from app.intro_requests r where r.funding_org = o.id and r.requester_id = m.user_id
                      and r.status not in ('declined', 'expired', 'cancelled') and r.created_at >= date_trunc('month', now())), 0)::int as spent_this_period
    from app.org_members m join app.organizations o on o.id = m.org_id
    left join app.org_karma_policies p on p.org_id = o.id
    left join app.karma_accounts a on a.owner_kind = 'organization' and a.owner_id = o.id
    where m.user_id = $1`, [requester]);
  return routes.map((r, i) => {
    const price = introPrice(r.intermediaries.length, DEFAULT_ECONOMY);
    return {
      people: r.intermediaries.map(key), recommended: i === 0, band: likelihoodBand(r.score, CFG), price,
      funding: fundingOptions(price, balance, orgs).map((f) => `${f.account}${f.org_id ? `:${key(f.org_id)}` : ''}:${f.label}:${f.covers}`).join(' | '),
    };
  });
}

const fmt = (o: Outcome) => ('error' in o ? `error ${o.error}` : o.map((s) => `[${s.people.join('>') || 'direct'}${s.recommended ? '*' : ''} ${s.band} ${s.price}]`).join(' '));

/** Field-level differences between two outcomes, for the report. */
function diffKinds(a: Outcome, b: Outcome): string[] {
  if ('error' in a || 'error' in b) return JSON.stringify(a) === JSON.stringify(b) ? [] : ['error/visibility'];
  const out = new Set<string>();
  const sa = a.map((x) => x.people.join('>')), sb = b.map((x) => x.people.join('>'));
  if (JSON.stringify([...sa].sort()) !== JSON.stringify([...sb].sort())) out.add('route set');
  else if (JSON.stringify(sa) !== JSON.stringify(sb)) out.add('order');
  for (const x of a) {
    const y = b.find((z) => z.people.join('>') === x.people.join('>'));
    if (!y) continue;
    if (x.band !== y.band) out.add('band');
    if (x.price !== y.price) out.add('price');
    if (x.funding !== y.funding) out.add('funding');
  }
  return [...out];
}

const GRAPHS: GraphSpec[] = [HAND_GRAPH, randomGraph(11, 14, 0.22), randomGraph(29, 22, 0.14)];
const localReport: string[] = [];

describe.each(GRAPHS.map((g) => [g.name, g] as const))('routes_find parity on graph "%s"', (_name, spec) => {
  let db: PreviewDb;
  let g: LoadedGraph;
  let snap: GraphSnapshot;
  let current: string | null = null;
  let sqlApi: PipelineApi;
  let localApi: PipelineApi;
  const pairs: [string, string][] = [];

  beforeAll(async () => {
    db = await cloneTemplate({ seed: false });
    g = await loadIntoSql(db, spec);
    snap = await snapshotFromSql(db);
    sqlApi = createPgliteApi(db, () => current);
    localApi = createLocalApi({ state: toLocalState(spec).state, currentUser: () => current });
    for (const a of spec.people) for (const b of spec.people) if (a !== b) pairs.push([g.id(a.key), g.id(b.key)]);
  });
  afterAll(async () => { await db?.close(); });

  it('SQL == core reference for every ordered pair (nodes, order, recommended, band, price, funding)', async () => {
    const diffs: string[] = [];
    let routed = 0;
    for (const [r, t] of pairs) {
      current = r;
      const sql = await viaApi(sqlApi, t, g.key);
      const core = await viaCore(db, snap, r, t, g.key);
      if (!('error' in sql) && sql.length) routed++;
      if (JSON.stringify(sql) !== JSON.stringify(core)) diffs.push(`${g.key(r)}→${g.key(t)}\n  sql:  ${fmt(sql)}\n  core: ${fmt(core)}`);
    }
    expect(diffs).toEqual([]);
    expect(routed).toBeGreaterThan(0);
  });

  it('SQL == localApi for every ordered pair', async () => {
    const kinds = new Map<string, number>();
    const diffs: string[] = [];
    for (const [r, t] of pairs) {
      current = r;
      const sql = await viaApi(sqlApi, t, g.key);
      const local = await viaApi(localApi, t, g.key);
      const d = diffKinds(sql, local);
      if (d.length) diffs.push(`${g.key(r)}→${g.key(t)} (${d.join(', ')})\n  sql:   ${fmt(sql)}\n  local: ${fmt(local)}`);
      for (const k of d) kinds.set(k, (kinds.get(k) ?? 0) + 1);
    }
    localReport.push(`${spec.name}: ${pairs.length - diffs.length}/${pairs.length} pairs identical${kinds.size ? `; differing: ${[...kinds].map(([k, n]) => `${k} ×${n}`).join(', ')}` : ''}`);
    expect(diffs.slice(0, 5)).toEqual([]);
  });
});

describe('routes_find parity on the synthetic seed (SQL == core reference)', () => {
  let db: PreviewDb;
  beforeAll(async () => { db = await cloneTemplate({ seed: true }); });
  afterAll(async () => { await db?.close(); });

  it('matches on a deterministic sample of 240 requester/target pairs, with seed intros, pair history and karma', async () => {
    const snap = await snapshotFromSql(db);
    expect(snap.pairCompleted?.length).toBeGreaterThan(0);
    expect(await db.sql(`select check_name from app.reconcile() where not ok`)).toEqual([]);
    const people = (await db.sql<{ id: string; handle: string }>(`select user_id::text as id, handle from app.profiles order by handle`));
    const handle = new Map(people.map((x) => [x.id, x.handle]));
    const key = (id: string) => handle.get(id) ?? id;
    let current: string | null = null;
    const api = createPgliteApi(db, () => current);
    const diffs: string[] = [];
    let routed = 0;
    for (let i = 0; i < 240; i++) {
      const r = people[(i * 7) % people.length].id, t = people[(i * 13 + 5) % people.length].id;
      if (r === t) continue;
      current = r;
      const sql = await viaApi(api, t, key);
      if (!('error' in sql) && sql.length) routed++;
      const core = await viaCore(db, snap, r, t, key);
      if (JSON.stringify(sql) !== JSON.stringify(core)) diffs.push(`${key(r)}→${key(t)}\n  sql:  ${fmt(sql)}\n  core: ${fmt(core)}`);
    }
    expect(diffs).toEqual([]);
    expect(routed).toBeGreaterThan(20);
  });
});

describe('ledger parity: settle and refund outcomes match (SQL vs localApi)', () => {
  // A small graph where both sides offer the same single route req → mid → tgt.
  const spec: GraphSpec = {
    name: 'ledger',
    people: [{ key: 'req', name: 'Req', discoverable: 'network' }, { key: 'mid', name: 'Mid', discoverable: 'network' }, { key: 'mid2', name: 'Mid Two', discoverable: 'network' },
      { key: 'tgt', name: 'Tgt', discoverable: 'network' }, { key: 'tg2', name: 'Tg Two', discoverable: 'network' }],
    orgs: [],
    communities: [{ key: 'c', name: 'C', members: ['req', 'mid', 'mid2', 'tgt', 'tg2'] }],
    edges: [['req', 'mid', 80, 4, 'private'], ['mid', 'mid2', 70, 3, 'network'], ['mid2', 'tgt', 70, 3, 'network'], ['mid', 'tg2', 70, 3, 'network']],
  };
  let db: PreviewDb;
  let g: LoadedGraph;
  let current: string | null = null;
  let apis: Record<'sql' | 'local', PipelineApi>;

  beforeAll(async () => {
    db = await cloneTemplate({ seed: false });
    g = await loadIntoSql(db, spec);
    apis = { sql: createPgliteApi(db, () => current), local: createLocalApi({ state: toLocalState(spec).state, currentUser: () => current }) };
  });
  afterAll(async () => { await db?.close(); });

  const karma = async (side: 'sql' | 'local', who: string) => {
    current = g.id(who);
    const k = await apis[side].karmaSummary();
    return { balance: k.balance, held: k.held, lifetime: k.lifetime_earned };
  };
  const everyone = async (side: 'sql' | 'local') => Object.fromEntries(await Promise.all(spec.people.map(async (p) => [p.key, await karma(side, p.key)] as const)));

  it('request → forward ×2 → accept → confirm (×2) settles identically; decline refunds identically', async () => {
    for (const side of ['sql', 'local'] as const) {
      const api = apis[side];
      current = g.id('req');
      const [route] = await api.routesFind(g.id('tgt'));
      expect(route.people.map((p) => g.key(p.id))).toEqual(['mid', 'mid2']);
      const i = await api.introRequest(g.id('tgt'), route.id, 'Hello, could you pass this on?', 'personal', null, `ledger-${side}`);
      current = g.id('mid'); await api.introForward(i.id);
      current = g.id('mid2'); await api.introForward(i.id);
      current = g.id('tgt'); await api.introAccept(i.id); await api.introConfirm(i.id, 'c1'); await api.introConfirm(i.id, 'c2');

      current = g.id('req');
      const [r2] = await api.routesFind(g.id('tg2'));
      const j = await api.introRequest(g.id('tg2'), r2.id, 'Hello again, could you introduce me?', 'personal', null, `ledger2-${side}`);
      current = g.id('mid'); await api.introDecline(j.id);
    }
    const sql = await everyone('sql');
    expect(sql).toEqual(await everyone('local'));
    expect(sql).toMatchObject({ req: { balance: 50, held: 0, lifetime: 0 }, mid: { balance: 125, lifetime: 25 }, mid2: { balance: 125, lifetime: 25 } });
  });
});

/**
 * v0.3 behaviours the local API already has (contract §7 and v0.3 RPCs) and the SQL is gaining in
 * parallel. While the SQL lacks one, the local behaviour is asserted and the SQL outcome is reported as
 * pending; once the SQL has it (detected by the RPC existing or the behaviour appearing), both must agree.
 */
describe('v0.3 behaviour parity (SQL pending → reported, present → strict)', () => {
  const spec: GraphSpec = {
    name: 'v03',
    people: [{ key: 'req', name: 'Req', discoverable: 'network' }, { key: 'mid', name: 'Mid', discoverable: 'network' },
      { key: 'mid2', name: 'Mid Two', discoverable: 'network' }, { key: 'tgt', name: 'Tgt', discoverable: 'network' }],
    orgs: [{ key: 'o', name: 'Org', kind: 'enterprise', members: ['req', 'mid'], budget: 500, per_member_cap: 100 }],
    communities: [{ key: 'c', name: 'C', org: 'o', members: ['req', 'mid', 'mid2', 'tgt'] }],
    edges: [['req', 'mid', 80, 4, 'private'], ['mid', 'mid2', 70, 3, 'network'], ['mid2', 'tgt', 70, 3, 'network']],
  };
  let db: PreviewDb;
  let g: LoadedGraph;
  let current: string | null = null;
  let apis: Record<'sql' | 'local', PipelineApi>;
  const code = async (p: Promise<unknown>) => { try { await p; return 'ok'; } catch (e) { return e instanceof ApiError ? e.code : String(e); } };

  beforeAll(async () => {
    db = await cloneTemplate({ seed: false });
    g = await loadIntoSql(db, spec);
    await db.sql(`update app.org_members set role = 'admin' where user_id = $1`, [g.id('req')]);
    const { state } = toLocalState(spec);
    state.orgMembers.find((m) => m.user_id === g.id('req'))!.role = 'admin';
    apis = { sql: createPgliteApi(db, () => current), local: createLocalApi({ state, currentUser: () => current }) };
  });
  afterAll(async () => { await db?.close(); });

  it('consent revoked on a hop the request has not reached closes it with a refund', async () => {
    const out: Record<string, { status: string; balance: number; held: number }> = {};
    for (const side of ['sql', 'local'] as const) {
      const api = apis[side];
      current = g.id('req');
      const [route] = await api.routesFind(g.id('tgt'));
      const i = await api.introRequest(g.id('tgt'), route.id, 'Hello, could you pass this on?', 'personal', null, `revoke-${side}`);
      current = g.id('mid2');
      await api.relationshipSetConsent(g.id('tgt'), 'private');
      // Contract §7: the closure happens at the next transition or sweep. SQL sweeps in
      // app.intro_expire_due() (pg_cron); the local backend sweeps on every call.
      if (side === 'sql') await db.sql('select app.intro_expire_due()');
      current = g.id('req');
      const sent = (await api.introSent()).find((x) => x.id === i.id)!;
      const k = await api.karmaSummary();
      out[side] = { status: sent.status, balance: k.balance, held: k.held };
      current = g.id('mid2');
      await api.relationshipSetConsent(g.id('tgt'), 'network'); // restore for the next side
    }
    expect(out.local).toEqual({ status: 'closed', balance: 100, held: 0 });
    expect(out.sql).toEqual(out.local);
  });

  it('account export is rate limited', async () => {
    current = g.id('mid');
    // SQL: rate_limits.account_exports_per_day, default 5 per day.
    const six = async (api: PipelineApi) => { const r: string[] = []; for (let n = 0; n < 6; n++) r.push(await code(api.accountExport())); return r; };
    const local = await six(apis.local);
    expect(local).toEqual(['ok', 'ok', 'ok', 'ok', 'ok', 'rate_limited']);
    const sql = await six(apis.sql);
    expect(sql).toEqual(local);
  });

  it('org_policy_set rejects bad input with invalid_input', async () => {
    current = g.id('req');
    const org = g.id('org:o');
    const good = { enabled: true, per_member_cap: 50, period: 'month' as const, max_price_per_request: null, eligible_community_ids: [] };
    const bad = [{ ...good, per_member_cap: -1 }, { ...good, period: 'week' as never }, { ...good, max_price_per_request: -5 }];
    const local = await Promise.all(bad.map((b) => code(apis.local.orgPolicySet(org, b))));
    expect(local).toEqual(['invalid_input', 'invalid_input', 'invalid_input']);
    const first = await code(apis.sql.orgPolicySet(org, good));
    expect(first).toBe('ok');
    const sql = [];
    for (const b of bad) sql.push(await code(apis.sql.orgPolicySet(org, b)));
    expect(sql).toEqual(local);
  });
});

const pending: string[] = [];

afterAll(() => {
  if (pending.length) console.info(`[parity] v0.3 behaviours pending in SQL:\n  ${pending.join('\n  ')}`);
  if (localReport.length) console.info(`[parity] SQL vs localApi:\n  ${localReport.join('\n  ')}`);
});
