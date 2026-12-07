import { PGlite, type Transaction } from '@electric-sql/pglite';
import { citext } from '@electric-sql/pglite/contrib/citext';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { DETERMINISTIC_IDS, loadSqlSources, PREVIEW_EXTRAS, type SqlSources } from './sql';

/**
 * The real Pipeline V1 database inside PGlite (Postgres compiled to WebAssembly), in the browser or in
 * Node. It runs the Supabase test stub, every migration and the synthetic seed unmodified.
 *
 * Extensions: citext, pg_trgm and pgcrypto come from PGlite's contrib bundle, so migration 0001's
 * `create extension … with schema extensions` works as on Supabase. pg_cron does not exist in PGlite:
 * migration 0006 detects that and skips scheduling, and the preview runs `app.intro_expire_due()`
 * from the dev panel instead ("advance time").
 */

export const IDB_NAME = 'pipeline-v1-preview';

export interface RpcError { message: string; code: string; details: string | null; hint: string | null }
export type RpcResult = { data: unknown; error: null } | { data: null; error: RpcError };

interface ApiFn { name: string; argNames: string[]; argTypes: string[]; required: number; returns: string }

const IDENT = /^[a-z_][a-z0-9_]*$/;

/** Serialises a JS value for a parameter cast to `type`, as PostgREST would accept it from JSON. */
function param(value: unknown, type: string): string | null {
  if (value === null || value === undefined) return null;
  if (type === 'jsonb' || type === 'json') return JSON.stringify(value);
  if (type.endsWith('[]')) {
    if (!Array.isArray(value)) return String(value);
    const item = (v: unknown) => (v === null || v === undefined ? 'NULL' : `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`);
    return `{${value.map(item).join(',')}}`;
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export class PreviewDb {
  private fns: Map<string, ApiFn[]> | null = null;

  constructor(readonly pg: PGlite, readonly persistence: 'indexeddb' | 'memory') {}

  /** Superuser query: dev tooling, seeding test graphs and introspection only. Never used by RPCs. */
  async sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
    return (await this.pg.query<T>(text, params)).rows;
  }

  async exec(text: string): Promise<void> {
    await this.pg.exec(text);
  }

  async transaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.pg.transaction(fn);
  }

  /** Forget the cached function signatures (after a reset or a schema change). */
  invalidate() {
    this.fns = null;
  }

  private async apiFunctions(): Promise<Map<string, ApiFn[]>> {
    if (this.fns) return this.fns;
    const rows = await this.sql<{ proname: string; argnames: string[] | null; types: string[]; nargs: number; ndefaults: number; ret: string }>(`
      select p.proname, p.proargnames as argnames, p.pronargs as nargs, p.pronargdefaults as ndefaults,
             array(select format_type(t, null) from unnest(p.proargtypes::oid[]) t) as types,
             format_type(p.prorettype, null) as ret
      from pg_proc p where p.pronamespace = 'api'::regnamespace`);
    const m = new Map<string, ApiFn[]>();
    for (const r of rows) {
      const fn: ApiFn = { name: r.proname, argNames: (r.argnames ?? []).slice(0, r.nargs), argTypes: r.types, required: r.nargs - r.ndefaults, returns: r.ret };
      m.set(r.proname, [...(m.get(r.proname) ?? []), fn]);
    }
    this.fns = m;
    return m;
  }

  /** Names of every function in schema `api` (for the contract test). */
  async apiFunctionNames(): Promise<string[]> {
    return [...(await this.apiFunctions()).keys()].sort();
  }

  async apiFunctionArgs(name: string): Promise<string[][]> {
    return ((await this.apiFunctions()).get(name) ?? []).map((f) => f.argNames);
  }

  /**
   * Calls `api.<name>(p_x => …)` exactly as PostgREST would for a signed-in user: in a transaction, as
   * role `authenticated` (or `anon` without a user), with `auth.uid()` read from the JWT-claim GUCs the
   * Supabase stub uses. Named arguments; omitted ones take their SQL defaults. Errors come back in the
   * PostgREST shape ({ code, message, details }) so `toApiError` maps them as it does in production.
   */
  async rpc(uid: string | null, name: string, args: Record<string, unknown> = {}): Promise<RpcResult> {
    const keys = Object.keys(args).filter((k) => args[k] !== undefined);
    const candidates = (await this.apiFunctions()).get(name) ?? [];
    const fn = candidates.find((f) => keys.every((k) => f.argNames.includes(k)) && f.argNames.slice(0, f.required).every((a) => keys.includes(a)));
    if (!IDENT.test(name) || !fn || !keys.every((k) => IDENT.test(k))) {
      return { data: null, error: { code: 'PGRST202', message: `Could not find the function api.${name}(${keys.join(', ')}) in the schema cache`, details: null, hint: null } };
    }
    const types = keys.map((k) => fn.argTypes[fn.argNames.indexOf(k)]);
    const call = `select api.${name}(${keys.map((k, i) => `${k} => $${i + 1}::${types[i]}`).join(', ')}) as result`;
    const values = keys.map((k, i) => param(args[k], types[i]));
    const claims = uid ? JSON.stringify({ sub: uid, role: 'authenticated', aud: 'authenticated', is_anonymous: false }) : '';
    try {
      const result = await this.pg.transaction(async (tx) => {
        await tx.query(`set local role ${uid ? 'authenticated' : 'anon'}`);
        await tx.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`, [claims, uid ?? '']);
        return (await tx.query<{ result: unknown }>(call, values)).rows[0]?.result;
      });
      return { data: fn.returns === 'void' ? null : result ?? null, error: null };
    } catch (e) {
      const err = e as { code?: string; message?: string; detail?: string | null; hint?: string | null };
      return { data: null, error: { code: err.code ?? 'XX000', message: err.message ?? String(e), details: err.detail ?? null, hint: err.hint ?? null } };
    }
  }

  async close() {
    await this.pg.close();
  }
}

async function create(opts: { dataDir?: string; loadDataDir?: Blob }): Promise<PGlite> {
  return PGlite.create({ dataDir: opts.dataDir, loadDataDir: opts.loadDataDir, extensions: { citext, pg_trgm, pgcrypto } });
}

/** Runs the stub, the preview extras, every migration in order and (optionally) the synthetic seed. */
export async function installSchema(pg: PGlite, src: SqlSources, opts: { seed: boolean }) {
  await pg.exec(src.stub);
  await pg.exec(PREVIEW_EXTRAS);
  for (const m of src.migrations) {
    try {
      await pg.exec(m.sql);
    } catch (e) {
      throw new Error(`Pipeline preview: migration ${m.name} failed: ${(e as Error).message}`);
    }
  }
  if (opts.seed) await runSeed(pg, src.seed);
  await pg.query(`insert into preview.meta (key, value) values ('schema_hash', $1) on conflict (key) do update set value = excluded.value`, [src.hash]);
}

async function runSeed(pg: PGlite, seed: string) {
  let last: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      if (attempt === 0) await pg.exec(DETERMINISTIC_IDS);
      await pg.exec(seed);
      return;
    } catch (e) {
      last = e;
      await pg.exec('rollback').catch(() => undefined);
    } finally {
      await pg.exec('reset search_path').catch(() => undefined);
    }
  }
  throw new Error(`Pipeline preview: the synthetic seed failed: ${(last as Error)?.message ?? last}`);
}

async function storedHash(pg: PGlite): Promise<string | null> {
  const ok = (await pg.query<{ ok: boolean }>(`select to_regclass('preview.meta') is not null as ok`)).rows[0]?.ok;
  if (!ok) return null;
  return (await pg.query<{ value: string }>(`select value from preview.meta where key = 'schema_hash'`)).rows[0]?.value ?? null;
}

export function deleteIndexedDb(name = IDB_NAME): Promise<void> {
  return new Promise<void>((resolve) => {
    try {
      const r = indexedDB.deleteDatabase(`/pglite/${name}`);
      r.onsuccess = r.onerror = r.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Opens the preview database. With `persist`, it lives in IndexedDB (`idb://pipeline-v1-preview`) and is
 * rebuilt whenever the SQL changes (schema hash). Without it, or where IndexedDB is unavailable (private
 * mode), it is in memory and rebuilt on every load.
 */
export async function openPreviewDatabase(opts: { persist: boolean; seed?: boolean }): Promise<PreviewDb> {
  const src = await loadSqlSources();
  const seed = opts.seed ?? true;
  if (opts.persist && typeof indexedDB !== 'undefined') {
    try {
      let pg = await create({ dataDir: `idb://${IDB_NAME}` });
      if ((await storedHash(pg)) !== src.hash) {
        await pg.close();
        await deleteIndexedDb();
        pg = await create({ dataDir: `idb://${IDB_NAME}` });
        await installSchema(pg, src, { seed });
      }
      return new PreviewDb(pg, 'indexeddb');
    } catch (e) {
      console.warn('Pipeline preview: IndexedDB unavailable, using memory.', e);
    }
  }
  const pg = await create({});
  await installSchema(pg, src, { seed });
  return new PreviewDb(pg, 'memory');
}

/**
 * For tests: builds the database once, then hands out cheap independent copies (PGlite data-dir dump and
 * load), so every test file starts from the same migrated (and optionally seeded) state.
 */
const templates = new Map<string, Promise<Blob>>();
export async function cloneTemplate(opts: { seed: boolean }): Promise<PreviewDb> {
  const key = opts.seed ? 'seeded' : 'empty';
  let tpl = templates.get(key);
  if (!tpl) {
    tpl = (async () => {
      const pg = await create({});
      await installSchema(pg, await loadSqlSources(), { seed: opts.seed });
      const blob = await pg.dumpDataDir('none');
      await pg.close();
      return blob;
    })();
    templates.set(key, tpl);
  }
  return new PreviewDb(await create({ loadDataDir: await tpl }), 'memory');
}
