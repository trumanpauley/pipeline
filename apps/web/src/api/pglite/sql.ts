import { sha256Hex } from '../../core/sha256';

/**
 * The real Pipeline V1 SQL, loaded as text so PGlite can run it. Globs, not a hand-kept list: a new
 * migration in apps/web/supabase/migrations/ is picked up automatically (sorted by file name, which is
 * the Supabase CLI order). Each file is its own lazy chunk, so none of this ships in a supabase build.
 */

type Loader = () => Promise<string>;

const MIGRATIONS = import.meta.glob<string>('../../../supabase/migrations/*.sql', { query: '?raw', import: 'default' });
const STUB = import.meta.glob<string>('../../../supabase/tests/supabase_stub.sql', { query: '?raw', import: 'default' });
const SEED = import.meta.glob<string>('../../../supabase/seed/synthetic.sql', { query: '?raw', import: 'default' });

/**
 * Added after the test stub (apps/web/supabase/tests/supabase_stub.sql, reused as-is so it cannot drift).
 * A private `preview` schema holds the preview's own bookkeeping: the schema hash and the simulated clock.
 * Nothing in app/api reads it, and the client roles have no access to it.
 */
export const PREVIEW_EXTRAS = `
create schema if not exists preview;
revoke all on schema preview from public, anon, authenticated, service_role;
create table if not exists preview.meta (key text primary key, value text not null);
revoke all on table preview.meta from public, anon, authenticated, service_role;
`;

/**
 * The seed draws person ids from gen_random_uuid(), and its graph and intro choices depend on id order,
 * so it is not reproducible, and about 1 run in 4 aborts with insufficient_karma (a requester picked for
 * a third priced intro). Until the seed is fixed, the preview shadows gen_random_uuid() for the seed
 * script only (session search_path; functions pin search_path = '' and are unaffected) with md5-derived
 * ids, so every preview database is identical. If that ever fails, it retries with random ids.
 */
export const DETERMINISTIC_IDS = `
create sequence if not exists preview.seed_uuid;
select setval('preview.seed_uuid', 1, false);
create or replace function preview.gen_random_uuid() returns uuid language sql volatile set search_path = ''
  as $$ select md5('pipeline-v1-preview:' || nextval('preview.seed_uuid'))::uuid $$;
revoke all on function preview.gen_random_uuid() from public, anon, authenticated, service_role;
set search_path = preview, pg_catalog, public;
`;

export interface SqlSources {
  stub: string;
  migrations: { name: string; sql: string }[];
  seed: string;
  /** Changes whenever any SQL file changes: a persisted preview database built from older SQL is rebuilt. */
  hash: string;
}

const one = async (g: Record<string, Loader>, what: string): Promise<string> => {
  const loaders = Object.values(g);
  if (loaders.length !== 1) throw new Error(`Pipeline preview: expected exactly one ${what}, found ${loaders.length}.`);
  return loaders[0]();
};

let cached: Promise<SqlSources> | null = null;

export function loadSqlSources(): Promise<SqlSources> {
  cached ??= (async () => {
    const names = Object.keys(MIGRATIONS).sort();
    if (names.length === 0) throw new Error('Pipeline preview: no migrations found in apps/web/supabase/migrations/.');
    const [stub, seed, ...sqls] = await Promise.all([one(STUB, 'Supabase stub'), one(SEED, 'synthetic seed'), ...names.map((n) => MIGRATIONS[n]())]);
    const migrations = names.map((n, i) => ({ name: n.split('/').pop()!, sql: sqls[i] }));
    const hash = sha256Hex([stub, PREVIEW_EXTRAS, DETERMINISTIC_IDS, ...migrations.map((m) => `${m.name}\n${m.sql}`), seed].join('\n-- ¶ --\n')).slice(0, 16);
    return { stub, migrations, seed, hash };
  })();
  return cached;
}
