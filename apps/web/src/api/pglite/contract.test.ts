import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { RPC_NAMES, type PipelineApi } from '../PipelineApi';
import { createSupabaseApi } from '../supabaseApi';
import { cloneTemplate, type PreviewDb } from './db';

/**
 * Contract test: every RPC_NAMES entry exists as an `api` function in the SQL loaded into PGlite, and the
 * argument names supabaseApi.ts sends are parameters of that function.
 *
 * PENDING lists the v0.3 functions (contract §7) the database work has not landed yet. They are reported,
 * not failed. TODO: empty this list as the v0.3 migrations land (a listed name that exists is logged).
 */
const PENDING = new Set<string>([
  'profile_complete_onboarding', 'intro_history', 'notifications_list', 'notifications_unread_count', 'notifications_mark_read',
  'community_join_requests', 'community_join_decide', 'org_list_mine', 'org_admin_overview', 'org_members', 'org_policy_set',
  'account_export', 'account_delete',
]);

/** Records the RPC name and argument keys supabaseApi sends for each method (with sample arguments). */
async function recordCalls(): Promise<Map<string, { rpc: string; args: string[] }>> {
  let last: { rpc: string; args: string[] } | null = null;
  const fake = { schema: () => ({ rpc: async (rpc: string, args: Record<string, unknown>) => { last = { rpc, args: Object.keys(args) }; return { data: null, error: null }; } }) };
  const api = createSupabaseApi(fake as unknown as SupabaseClient) as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
  const sample = ['00000000-0000-0000-0000-000000000001', 'x', 'y', 'z', 'w', 'v'];
  const out = new Map<string, { rpc: string; args: string[] }>();
  for (const method of Object.keys(RPC_NAMES) as (keyof typeof RPC_NAMES)[]) {
    last = null;
    await api[method](...sample);
    out.set(method, last!);
  }
  return out;
}

let db: PreviewDb;
beforeAll(async () => { db = await cloneTemplate({ seed: false }); });
afterAll(async () => { await db?.close(); });

describe('contract: RPC_NAMES ↔ SQL api schema', () => {
  it('every RPC name exists in schema api (v0.3 names pending are reported, not failed)', async () => {
    const have = new Set(await db.apiFunctionNames());
    const missing = Object.values(RPC_NAMES).filter((n) => !have.has(n));
    const unexpected = missing.filter((n) => !PENDING.has(n));
    const landed = [...PENDING].filter((n) => have.has(n));
    if (missing.length) console.info(`[contract] pending v0.3 SQL functions (${missing.length}): ${missing.join(', ')}`);
    expect(unexpected, 'RPC names missing from the SQL that are not on the pending list').toEqual([]);
    if (landed.length) console.info(`[contract] landed in SQL, remove from PENDING: ${landed.join(', ')}`);
  });

  it('supabaseApi calls each RPC by its RPC_NAMES name, with argument names the SQL function accepts', async () => {
    const calls = await recordCalls();
    const problems: string[] = [];
    for (const [method, call] of calls) {
      expect(call.rpc, method).toBe(RPC_NAMES[method as keyof typeof RPC_NAMES]);
      const sigs = await db.apiFunctionArgs(call.rpc);
      if (sigs.length === 0) continue; // pending (checked above)
      if (!sigs.some((names) => call.args.every((a) => names.includes(a)))) problems.push(`${method}: sends ${call.args.join(', ')}; SQL has ${sigs.map((s) => `(${s.join(', ')})`).join(' | ')}`);
    }
    expect(problems).toEqual([]);
  });

  it('the api schema has no client function the contract does not name', async () => {
    const named = new Set<string>(Object.values(RPC_NAMES));
    expect((await db.apiFunctionNames()).filter((n) => !named.has(n))).toEqual([]);
  });

  it('a call to a function that does not exist surfaces as ApiError("unknown"), not a crash', async () => {
    const { createPgliteApi } = await import('./pgliteApi');
    const api: PipelineApi = createPgliteApi(db, () => null);
    const pending = (Object.keys(RPC_NAMES) as (keyof typeof RPC_NAMES)[]).find((m) => PENDING.has(RPC_NAMES[m]));
    if (!pending) return;
    await expect((api[pending] as () => Promise<unknown>)()).rejects.toMatchObject({ name: 'ApiError', code: 'unknown' });
  });

  it('pg_cron is absent in PGlite and the migrations skipped scheduling', async () => {
    expect(await db.sql(`select 1 from pg_namespace where nspname = 'cron'`)).toEqual([]);
  });

  it('extensions citext, pg_trgm and pgcrypto are installed in schema extensions', async () => {
    const rows = await db.sql<{ extname: string; nspname: string }>(`select e.extname, n.nspname from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname in ('citext', 'pg_trgm', 'pgcrypto') order by 1`);
    expect(rows).toEqual([{ extname: 'citext', nspname: 'extensions' }, { extname: 'pg_trgm', nspname: 'extensions' }, { extname: 'pgcrypto', nspname: 'extensions' }]);
  });
});
