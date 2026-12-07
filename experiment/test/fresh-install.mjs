// Fresh install: supabase/setup.sql on an empty database. Checks that it is current, installs in
// one go, and leaves the database locked down (RLS everywhere, pinned search_path on every
// SECURITY DEFINER function, and only an explicit allowlist of functions callable by anon).
// Runs in in-memory PGlite, so it needs no Postgres and never touches Supabase.
// Usage: npm run test:fresh-install
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const require = createRequire(path.join(root, 'package.json'));
const { PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href);
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

let passed = 0;
const ok = (c, m) => { if (!c) throw new Error('FAIL: ' + m); passed++; console.log('  ok  ' + m); };
const step = (s) => console.log('\n' + s);
const rows = async (db, sql) => (await db.query(sql)).rows;

// Functions the anon role may execute: the public, pre-sign-in entry points. Anything else
// callable by anon is a new attack surface and must be added here deliberately.
const ANON_ALLOWLIST = [
  'answer_invitation',
  'check_name',
  'experiment_share_meta',
  'log_classification_event',
  'open_invitation',
  'pipeline_challenge_leaderboard',
  'rate_relationship',
  'report_wrong_recipient',
  'submit_group_request',
];

// Forward migrations, numbered, in order (no rollback files).
const migrations = fs.readdirSync(path.join(root, 'supabase/migrations'))
  .filter((f) => /^\d{3}_.*\.sql$/.test(f) && !f.includes('rollback')).sort();

step('setup.sql is current');
{
  let fresh = true;
  try { execFileSync('sh', [path.join(root, 'scripts/build-setup-sql.sh'), '--check'], { stdio: 'pipe' }); }
  catch { fresh = false; }
  ok(fresh, 'setup.sql matches a fresh build (sh scripts/build-setup-sql.sh --check)');
  const setup = read('supabase/setup.sql');
  const listed = [...setup.matchAll(/^-- {3}(\d{3}_\S+\.sql)$/gm)].map((m) => m[1]);
  ok(JSON.stringify(listed) === JSON.stringify(migrations), `header lists exactly the ${migrations.length} migrations (${listed[0]} … ${listed.at(-1)})`);
  ok(!/_rollback\.sql\s*\n-- =+/.test(setup) && !/^-- \S*rollback\S*\.sql$/m.test(setup), 'no rollback file is included');
  ok(/NEVER RUN THIS AGAINST PRODUCTION/.test(setup), 'header warns never to run it against production');
  const control = setup.split('\n').filter((l) => /^\s*(begin|commit)\s*;\s*$/i.test(l));
  ok(control.length === 2 && /begin/i.test(control[0]) && /commit/i.test(control[1]), 'one outer transaction: a single begin; … commit;');
}

step('Install setup.sql on an empty database');
const db = new PGlite();
await db.exec(read('test/local-supabase-shim.sql'));
await db.exec(read('supabase/setup.sql'));
ok((await rows(db, `select to_regclass('public.participants') is not null as ok`))[0].ok, 'setup.sql installs');

const fn = async (name) => (await rows(db, `select count(*)::int n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = '${name}'`))[0].n > 0;
for (const [mig, names] of [
  ['023', ['pipeline_challenge_leaderboard']],
  ['024', ['px_resolve_token', 'admin_create_experiment_seeds_v2', 'admin_update_seed', 'admin_set_seed_sender', 'px_abc_v2_context']],
  ['025', ['submit_group_request', 'admin_group_requests', 'admin_set_group_request_status']],
]) {
  const missing = [];
  for (const n of names) if (!(await fn(n))) missing.push(n);
  ok(missing.length === 0, `${mig} RPCs exist: ${names.join(', ')}${missing.length ? ` (missing: ${missing})` : ''}`);
}
ok((await rows(db, `select to_regclass('public.group_requests') is not null as ok`))[0].ok, '025 table group_requests exists');
{
  // 026: hardening. 027: erasure scrub (optional in production, included in fresh installs).
  ok(await fn('px_rate_key') && await fn('px_landing_waitlist_guard') && await fn('px_scrub_intermediary_names') && await fn('px_delete_my_data_v27'),
    '026/027 helpers exist: px_rate_key, px_landing_waitlist_guard, px_scrub_intermediary_names, px_delete_my_data_v27');
  const adm = (await rows(db, `select pg_get_functiondef('public.is_admin()'::regprocedure) d`))[0].d;
  ok(/email_confirmed_at is not null/.test(adm), 'is_admin() requires a confirmed email (026)');
  const p = (await rows(db, `select has_schema_privilege('anon', 'public', 'CREATE') a, has_schema_privilege('authenticated', 'public', 'CREATE') b`))[0];
  ok(p.a === false && p.b === false, 'anon and authenticated cannot CREATE in schema public (026)');
  const missingIdx = (await rows(db, `select c.conrelid::regclass::text || '.' || a.attname col from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.connamespace = 'public'::regnamespace
      and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = a.attnum)`)).map((r) => r.col);
  ok(missingIdx.length === 0, `every foreign key in public has a leading index (026)${missingIdx.length ? ` (missing: ${missingIdx})` : ''}`);
}
{
  // 024 widened the invitation kinds; setup.sql must end with that version of the constraint.
  const def = (await rows(db, `select pg_get_constraintdef(oid) d from pg_constraint where conname = 'invitations_kind_check'`))[0]?.d ?? '';
  ok(def.includes('seed_direct_broadcast'), 'invitations_kind_check includes 024\'s seed_direct_broadcast');
}

step('Row level security');
{
  const noRls = await rows(db, `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity order by 1`);
  const total = (await rows(db, `select count(*)::int n from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')`))[0].n;
  ok(total > 0 && noRls.length === 0, `RLS is enabled on all ${total} public tables${noRls.length ? ` (missing: ${noRls.map((r) => r.relname)})` : ''}`);
  // Views run as their owner and skip RLS, so clients must not be able to read them directly.
  const openViews = await rows(db, `select c.relname, r.role from pg_class c join pg_namespace n on n.oid = c.relnamespace
    cross join (values ('anon'), ('authenticated')) r(role)
    where n.nspname = 'public' and c.relkind in ('v', 'm') and has_table_privilege(r.role, c.oid, 'select')`);
  ok(openViews.length === 0, `no public view is readable by anon or authenticated${openViews.length ? ` (${openViews.map((v) => `${v.relname}:${v.role}`)})` : ''}`);
}

step('SECURITY DEFINER functions');
{
  const defs = await rows(db, `select p.proname, pg_get_function_identity_arguments(p.oid) args,
      (select c from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%') sp
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef order by 1, 2`);
  const unpinned = defs.filter((d) => !d.sp);
  ok(defs.length > 0 && unpinned.length === 0, `all ${defs.length} SECURITY DEFINER functions pin search_path${unpinned.length ? ` (missing: ${unpinned.map((d) => d.proname)})` : ''}`);
  // Pinned to '' (CLAUDE.md requires this for new code) or, in older migrations, to public only.
  const counts = {};
  for (const d of defs) counts[d.sp] = (counts[d.sp] ?? 0) + 1;
  const bad = defs.filter((d) => !['search_path=""', 'search_path=public'].includes(d.sp));
  ok(bad.length === 0, `search_path is '' or public only (${Object.entries(counts).map(([k, v]) => `${v}× ${k}`).join(', ')})`);
}

step('anon can execute only the allowlist');
{
  const anon = (await rows(db, `select distinct p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute') order by 1`)).map((r) => r.proname);
  const extra = anon.filter((f) => !ANON_ALLOWLIST.includes(f));
  const missing = ANON_ALLOWLIST.filter((f) => !anon.includes(f));
  ok(extra.length === 0, `no function outside the allowlist is executable by anon${extra.length ? ` (unexpected: ${extra})` : ''}`);
  ok(missing.length === 0, `every allowlisted function is executable by anon${missing.length ? ` (missing: ${missing})` : ''}`);
  // Overloads: every signature of an allowlisted name counts, so check none is a SECURITY INVOKER surprise.
  const invoker = await rows(db, `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute') and not p.prosecdef`);
  ok(invoker.length === 0, 'every anon-executable function is SECURITY DEFINER (does its own checks)');
}

step(`Migrations ${migrations[0].slice(0, 3)}…${migrations.at(-1).slice(0, 3)} in order give the same database as setup.sql`);
{
  const mig = new PGlite();
  await mig.exec(read('test/local-supabase-shim.sql'));
  for (const f of migrations) await mig.exec(read(`supabase/migrations/${f}`));
  const snap = async (d) => ({
    functions: (await rows(d, `select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' sig,
        md5(pg_get_functiondef(p.oid)) h, p.prosecdef, p.proconfig::text cfg, p.proacl::text acl
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' order by 1`)),
    tables: (await rows(d, `select c.relname, c.relkind, c.relrowsecurity, c.relacl::text acl from pg_class c
      join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r','p','v','m') order by 1`)),
    policies: (await rows(d, `select tablename, policyname, cmd, roles::text, qual, with_check from pg_policies order by 1, 2`)),
  });
  const a = await snap(db);
  const b = await snap(mig);
  const sigs = (s) => s.functions.map((f) => f.sig);
  const onlySetup = sigs(a).filter((x) => !sigs(b).includes(x));
  const onlyMigs = sigs(b).filter((x) => !sigs(a).includes(x));
  ok(onlySetup.length === 0 && onlyMigs.length === 0,
    `same ${sigs(a).length} public functions${onlySetup.length + onlyMigs.length ? ` (only setup.sql: ${onlySetup}; only migrations: ${onlyMigs})` : ''}`);
  const differ = a.functions.filter((f, i) => JSON.stringify(f) !== JSON.stringify(b.functions[i])).map((f) => f.sig);
  ok(differ.length === 0, `same definitions, SECURITY DEFINER flags, settings and grants${differ.length ? ` (differ: ${differ})` : ''}`);
  ok(JSON.stringify(a.tables) === JSON.stringify(b.tables), `same ${a.tables.length} tables and views, RLS flags and grants`);
  ok(JSON.stringify(a.policies) === JSON.stringify(b.policies), `same ${a.policies.length} RLS policies`);
  await mig.close();
}

await db.close();
console.log(`\n${passed} checks passed`);
