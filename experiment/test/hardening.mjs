// Security hardening (migration 026) and the optional erasure scrub (027).
// Runs every migration in an in-memory PGlite database with the Supabase shim, so it needs no
// Postgres and never touches Supabase. Synthetic data only. Usage: npm run test:hardening
//
// Optional: with PX_DATABASE_URL set (a throwaway local Postgres, e.g. the e2e cluster), it also runs a
// real concurrency check of the rate-limit lock in a scratch database it creates and drops.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const require = createRequire(path.join(root, 'package.json'));
const { PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href);
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

let passed = 0;
const ok = (c, m) => { if (!c) throw new Error('FAIL: ' + m); passed++; console.log('  ok  ' + m); };
const step = (s) => console.log('\n' + s);
const err = async (p) => { try { await p; return null; } catch (e) { return e.message; } };

const migs = fs.readdirSync(path.join(root, 'supabase/migrations')).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
const before026 = migs.filter((f) => Number(f.slice(0, 3)) < 26);
const M026 = 'supabase/migrations/026_security_hardening.sql';
const M027 = 'supabase/migrations/027_erasure_scrub.sql';
ok(migs.includes('026_security_hardening.sql') && migs.includes('027_erasure_scrub.sql') && !migs.some((f) => f.startsWith('022_')),
  'migrations 026 and 027 exist, and 022 stays free for feature/group-competition');

const db = new PGlite();
await db.exec(read('test/local-supabase-shim.sql'));
for (const f of before026) await db.exec(read(`supabase/migrations/${f}`));
await db.exec(read('../supabase/migrations/003_landing_waitlist.sql')); // the website's waitlist lives in the same project
await db.exec(read('supabase/migrations/017_waitlist_overview.sql')); // re-run (safe): adds its columns now that the table exists
// Simulate an older project where untrusted roles could create objects in schema public.
await db.exec(`grant create on schema public to public, anon, authenticated`);

// ── Schema snapshot (to prove re-runs are no-ops and the rollback restores the old functions) ──
const sortAcl = (a) => (a ? a.replace(/[{}]/g, '').split(',').sort().join(',') : null);
async function snapshot() {
  const q = async (sql) => (await db.query(sql)).rows;
  return {
    functions: (await q(`select p.oid::regprocedure::text sig, md5(pg_get_functiondef(p.oid)) h, p.prosecdef, p.proconfig::text cfg, p.proacl::text acl
      from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1`)).map((f) => ({ ...f, acl: sortAcl(f.acl) })),
    indexes: await q(`select indexname, indexdef from pg_indexes where schemaname = 'public' order by 1`),
    triggers: await q(`select tgname, tgrelid::regclass::text t from pg_trigger where not tgisinternal order by 1`),
    policies: await q(`select tablename, policyname, cmd, roles::text, qual, with_check from pg_policies order by 1, 2`),
    tables: await q(`select c.relname, c.relrowsecurity, c.relacl::text from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v') order by 1`),
    settings: await q(`select key, value from public.experiment_settings order by 1`),
  };
}
const diff = (a, b) => Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
const pre026 = await snapshot();

await db.exec(read(M026));
const post026 = await snapshot();

// ── Helpers (patterns from abc-v2.mjs) ──
const ADMIN = { sub: '00000000-0000-0000-0000-00000000000a', email: 'admin@example.com', role: 'authenticated' };
await db.query(`insert into public.admins (email) values ($1)`, [ADMIN.email]);
await db.query(`insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())`, [ADMIN.sub, ADMIN.email]);
let ipN = 1;
const nextIp = () => `10.9.${Math.floor(ipN / 200)}.${ipN++ % 200}`;
/** Run SQL as a user the way PostgREST would. headers: null = a fresh unique IP; {} = no IP at all. */
async function as(claims, sql, args = [], headers = null) {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    await tx.query(`select set_config('request.headers', $1, true)`, [JSON.stringify(headers ?? { 'x-forwarded-for': nextIp(), 'user-agent': 't' })]);
    await tx.query(`set local role ${claims.role ?? 'authenticated'}`);
    return (await tx.query(sql, args)).rows;
  });
}
const one = async (claims, sql, args, headers) => Object.values((await as(claims, sql, args, headers))[0])[0];
const ANON = { role: 'anon' };
let uN = 0;
async function newUser(email = null, confirmed = false) {
  const id = `00000000-0000-0000-0000-${String(++uN).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id, email, email_confirmed_at) values ($1, $2, $3)`, [id, email, confirmed ? new Date() : null]);
  return { sub: id, role: 'authenticated', ...(email ? { email } : { is_anonymous: true }) };
}
async function join(token, name, category = 'Harvard alumnus/alumna') {
  const u = await newUser();
  await as(u, `select public.open_invitation($1, null)`, [token]);
  const r = await one(u, `select public.accept_invitation($1, $2, true, false, null, $3, true)`, [token, name, category]);
  if (!['joined', 'already_participant'].includes(r.state)) throw new Error('join failed: ' + JSON.stringify(r));
  return u;
}
async function invite(u, label) {
  const [{ v }] = (await db.query(`select (public.px_setting('method_options') -> (select method from public.participants where user_id = $1 and deleted_at is null order by created_at desc limit 1)) ->> 0 as v`, [u.sub])).rows;
  return one(u, `select public.create_invitation($1, $2, 500)`, [v, label]);
}
const seeds = async (exp, name, kind) =>
  (await one(ADMIN, `select public.admin_create_experiment_seeds_v2($1, 1, $2, 'test', $3)`, [exp, name, kind])).map((s) => s.token);
const setting = async (patch) => db.query(`update public.experiment_settings set value = value || $1::jsonb where key = 'rate_limits'`, [JSON.stringify(patch)]);

// ─────────────────────────────── 1. is_admin ───────────────────────────────
step('1. Admin access needs a confirmed email');
const ADMIN_RPCS = ['admin_overview()', 'admin_account_stats()', 'admin_experiments()', 'admin_group_requests()',
  'admin_waitlist_overview()', `admin_export('participants')`, 'admin_abc_v2_stats(null, null)'];
{
  await db.query(`insert into public.admins (email) values ('pending-admin@example.com'), ('mixed@example.com')`);
  const unconfirmed = await newUser('pending-admin@example.com', false);
  ok((await one(unconfirmed, `select public.is_admin()`)) === false, 'is_admin() is false for an unconfirmed account on an admin email');
  const refused = [];
  for (const rpc of ADMIN_RPCS) if (/forbidden/.test(await err(as(unconfirmed, `select public.${rpc}`)) ?? '')) refused.push(rpc);
  ok(refused.length === ADMIN_RPCS.length, `the unconfirmed account is refused by all ${ADMIN_RPCS.length} admin RPCs tried (${ADMIN_RPCS.join(', ')})`);
  ok(/forbidden/.test(await err(as(unconfirmed, `select public.admin_set_group_request_status(gen_random_uuid(), 'contacted', null)`)) ?? ''), 'and by an admin write RPC');

  ok((await one(ADMIN, `select public.is_admin()`)) === true, 'a confirmed admin passes is_admin()');
  const allowed = [];
  for (const rpc of ADMIN_RPCS) { const e = await err(as(ADMIN, `select public.${rpc}`)); if (e === null) allowed.push(rpc); else console.log("    " + rpc + ": " + e); }
  ok(allowed.length === ADMIN_RPCS.length, `the confirmed admin can run all ${ADMIN_RPCS.length} admin RPCs`);

  const mixed = await newUser('Mixed@Example.COM', true);
  ok((await one(mixed, `select public.is_admin()`)) === true, 'the email match stays case-insensitive (Mixed@Example.COM vs mixed@example.com)');
  await db.query(`update auth.users set email_confirmed_at = now() where id = $1`, [unconfirmed.sub]);
  ok((await one(unconfirmed, `select public.is_admin()`)) === true, 'the same account passes once its email is confirmed');
  const stranger = await newUser('someone@example.com', true);
  ok((await one(stranger, `select public.is_admin()`)) === false, 'a confirmed non-admin email still fails');
  ok(/forbidden/.test(await err(as(stranger, `select public.admin_overview()`)) ?? ''), 'and is refused by admin_overview()');
  const acl = (await db.query(`select has_function_privilege('authenticated', 'public.is_admin()', 'execute') a, has_function_privilege('anon', 'public.is_admin()', 'execute') b`)).rows[0];
  ok(acl.a && !acl.b, 'is_admin() grants unchanged: authenticated yes, anon no');
}

// ─────────────────────────────── 2. Client IP and rate limits ───────────────────────────────
step('2. Caller IP: platform headers first, last x-forwarded-for hop only');
{
  const ip = async (h) => (await db.transaction(async (tx) => {
    await tx.query(`select set_config('request.headers', $1, true)`, [typeof h === 'string' ? h : JSON.stringify(h)]);
    return (await tx.query(`select public.px_client_ip() ip`)).rows[0].ip;
  }));
  ok(await ip({ 'cf-connecting-ip': '203.0.113.7', 'x-real-ip': '198.51.100.1', 'x-forwarded-for': '1.1.1.1, 2.2.2.2' }) === '203.0.113.7', 'cf-connecting-ip wins over everything');
  ok(await ip({ 'x-real-ip': '198.51.100.1', 'x-vercel-forwarded-for': '192.0.2.5', 'x-forwarded-for': '1.1.1.1' }) === '198.51.100.1', 'then x-real-ip');
  ok(await ip({ 'x-vercel-forwarded-for': '192.0.2.5', 'x-forwarded-for': '1.1.1.1' }) === '192.0.2.5', 'then x-vercel-forwarded-for');
  ok(await ip({ 'x-forwarded-for': '6.6.6.6, 10.0.0.1, 2.2.2.2' }) === '2.2.2.2', 'x-forwarded-for: the LAST hop, never the client-written first one');
  ok(await ip({ 'x-forwarded-for': '2.2.2.2' }) === '2.2.2.2', 'a single x-forwarded-for value is used as is');
  ok(await ip({ 'cf-connecting-ip': '2001:DB8::1' }) === '2001:db8::1', 'IPv6 accepted (lowercased)');
  ok(await ip({ 'cf-connecting-ip': 'not-an-ip' }) === null && await ip({ 'x-forwarded-for': '1.1.1.1, <script>' }) === null, 'anything not shaped like an IP is ignored');
  ok(await ip({ 'user-agent': 't' }) === null && await ip('') === null, 'no IP header (or no headers) → NULL');
  ok(await ip('{not json') === null, 'malformed header JSON → NULL, not an error');
}

step('2b. Unknown IP gets one shared bucket (fails closed); normal limits unchanged');
{
  const limits = (await db.query(`select value from public.experiment_settings where key = 'rate_limits'`)).rows[0].value;
  const preLimits = pre026.settings.find((s) => s.key === 'rate_limits').value;
  ok(Object.entries(preLimits).every(([k, v]) => limits[k] === v), 'every existing limit keeps its value');
  ok(limits.group_requests_per_ip_hour === 3 && limits.landing_waitlist_per_ip_hour === 10, 'new limits: 3 group requests and 10 landing signups per IP per hour');

  const [tok] = await seeds((await db.query(`select id from public.experiments where is_default`)).rows[0].id, 'Truman', 'personal');
  await setting({ opens_per_ip_hour: 2 });
  const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1';
  const open = (headers) => one(ANON, `select public.open_invitation($1, null)`, [tok], { 'user-agent': UA, ...headers });
  const noIp = [];
  for (let i = 0; i < 3; i++) noIp.push((await open({})).state);
  ok(noIp[0] !== 'rate_limited' && noIp[1] !== 'rate_limited' && noIp[2] === 'rate_limited', `no IP: limited after 2 opens in the shared bucket (${noIp})`);
  ok((await open({ 'user-agent': UA + ' other' })).state === 'rate_limited', 'a different caller without an IP shares that bucket');
  ok((await open({ 'cf-connecting-ip': '203.0.113.50' })).state !== 'rate_limited', 'a caller with an IP has its own bucket');
  ok((await open({ 'cf-connecting-ip': '203.0.113.50' })).state !== 'rate_limited' && (await open({ 'cf-connecting-ip': '203.0.113.50' })).state === 'rate_limited', 'and its own normal limit (2 here)');
  await setting({ unknown_ip_bucket: 'off' });
  ok((await open({})).state !== 'rate_limited', 'escape hatch: rate_limits.unknown_ip_bucket = "off" restores the old fail-open behaviour');
  await db.query(`update public.experiment_settings set value = value - 'unknown_ip_bucket' || '{"opens_per_ip_hour": 300}' where key = 'rate_limits'`);
  const raw = (await db.query(`select count(*)::int n from public.rate_events where key_hash ~ '^[0-9.]+$' or key_hash ~ ':'`)).rows[0].n;
  ok(raw === 0, 'rate_events stores only salted hashes (no raw IP or bucket name)');
  const src = (await db.query(`select pg_get_functiondef('public.px_rate_limit(text,text,text,interval)'::regprocedure) d`)).rows[0].d;
  ok(/pg_advisory_xact_lock/.test(src) && src.indexOf('pg_advisory_xact_lock') < src.indexOf('count(*)'), 'count-then-insert is serialised by an advisory lock taken before the count');

  // Name rejections: unknown IPs are counted in the shared bucket too.
  await setting({ name_rejects_per_ip_hour: 2 });
  const gate = async (h) => err(db.transaction(async (tx) => {
    await tx.query(`select set_config('request.headers', $1, true)`, [JSON.stringify(h)]);
    await tx.query(`select public.px_name_gate('Fück')`);
  }));
  ok((await gate({})) === null && (await gate({})) === null && /rate_limited/.test(await gate({}) ?? ''), 'rejected names without an IP are rate-limited in the shared bucket');
  await setting({ name_rejects_per_ip_hour: 30 });
}

// ─────────────────────────────── 3. Per-IP limits on anonymous writes ───────────────────────────────
step('3. submit_group_request: per-IP limit on top of the global cap');
{
  const submit = (ip, i) => one(ANON, `select public.submit_group_request($1, $2, $3)`,
    [`Rowing Club ${ip} ${i}`, 'A rowing club with about forty members.', `cox${i}.${ip.replace(/\D/g, '')}@example.com`], { 'cf-connecting-ip': ip });
  const a = [];
  for (let i = 0; i < 3; i++) a.push((await submit('198.51.100.10', i)).ok);
  ok(a.every(Boolean), 'three requests from one IP are accepted');
  ok(/rate_limited/.test(await err(submit('198.51.100.10', 3)) ?? ''), 'the 4th from the same IP within the hour is refused with rate_limited (the website shows its usual message)');
  ok((await submit('198.51.100.11', 0)).ok === true, 'another IP still gets through');
  ok((await db.query(`select count(*)::int n from public.group_requests`)).rows[0].n === 4, 'only the accepted requests were stored');
  ok(/invalid_request/.test(await err(one(ANON, `select public.submit_group_request('x', 'short', 'bad')`, [], { 'cf-connecting-ip': '198.51.100.12' })) ?? ''), 'validation errors are unchanged');
  // The global cap still applies (simulate 60 recent requests).
  await db.query(`insert into public.group_requests (group_name, description, email)
    select 'Bulk ' || g, 'Bulk description text', 'bulk' || g || '@example.com' from generate_series(1, 60) g`);
  ok(/rate_limited/.test(await err(submit('198.51.100.13', 0)) ?? ''), 'the global 60-per-hour cap is still enforced');
  await db.query(`delete from public.group_requests where group_name like 'Bulk %'`);
  ok((await db.query(`select has_function_privilege('anon', 'public.submit_group_request(text,text,text)', 'execute') a`)).rows[0].a, 'anon can still call submit_group_request');
}

step('3b. landing_waitlist: per-IP limit on the direct insert');
{
  const add = (email, ip) => as(ANON, `insert into public.landing_waitlist (email, source) values ($1, 'landing-test')`, [email], { 'cf-connecting-ip': ip });
  for (let i = 0; i < 10; i++) await add(`wl${i}@example.com`, '192.0.2.40');
  const e = await err(add('wl10@example.com', '192.0.2.40'));
  ok(/rate_limited/.test(e ?? ''), 'the 11th signup from one IP within the hour is refused');
  const code = await db.transaction(async (tx) => {
    await tx.query(`select set_config('request.headers', '{"cf-connecting-ip":"192.0.2.40"}', true)`);
    try { await tx.query(`insert into public.landing_waitlist (email) values ('wl11@example.com')`); } catch (x) { return x.code; }
  });
  ok(code === '54000', 'with SQLSTATE 54000, so the page shows its generic retry message rather than "invalid email"');
  await add('wl10@example.com', '192.0.2.41');
  ok((await db.query(`select count(*)::int n from public.landing_waitlist`)).rows[0].n === 11, 'another IP still gets through');
  ok(/duplicate|unique/.test(await err(add('wl0@example.com', '192.0.2.42')) ?? ''), 'a duplicate email still fails as before (409 in PostgREST)');
  const n = (await db.query(`select count(*)::int n from public.rate_events where kind = 'landing_waitlist'`)).rows[0].n;
  ok(n === 11, `failed inserts are not counted (${n} events for 11 stored signups)`);
}

// ─────────────────────────────── 4. Indexes ───────────────────────────────
step('4. Foreign-key indexes');
{
  const want = [['classifications', 'rater_id'], ['invitations', 'accepted_by'], ['classification_events', 'participant_id'],
    ['classification_events', 'invitation_id'], ['feedback', 'participant_id'], ['abc_responses', 'invitation_id'], ['abc_responses', 'inviter_id'],
    ['abc_v2_responses', 'invitation_id'], ['abc_v2_responses', 'intermediary_participant_id'], ['relationship_ratings', 'ratee_id']];
  const missing = [];
  for (const [t, c] of want) {
    const { rows } = await db.query(`select exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
      where i.indrelid = ('public.' || $1)::regclass and a.attname = $2) ok`, [t, c]);
    if (!rows[0].ok) missing.push(`${t}.${c}`);
  }
  ok(missing.length === 0, `all ${want.length} listed columns lead an index${missing.length ? ` (missing: ${missing})` : ''}`);
  const fks = (await db.query(`select c.conrelid::regclass::text || '.' || a.attname col from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.connamespace = 'public'::regnamespace
      and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = a.attnum)`)).rows.map((r) => r.col);
  ok(fks.length === 0, `no foreign key in public is left without a leading index${fks.length ? ` (${fks})` : ''}`);
}

// ─────────────────────────────── 5. CREATE on schema public ───────────────────────────────
step('5. Untrusted roles cannot CREATE in schema public');
{
  const p = (await db.query(`select has_schema_privilege('anon', 'public', 'CREATE') a, has_schema_privilege('authenticated', 'public', 'CREATE') b,
    exists (select 1 from pg_namespace n, aclexplode(n.nspacl) x where n.nspname = 'public' and x.grantee = 0 and x.privilege_type = 'CREATE') p,
    has_schema_privilege('anon', 'public', 'USAGE') u, has_schema_privilege('service_role', 'public', 'USAGE') s`)).rows[0];
  ok(p.a === false && p.b === false && p.p === false, 'anon, authenticated and PUBLIC lack CREATE on public (it was granted before 026 in this test)');
  ok(p.u && p.s, 'USAGE is untouched');
  ok(/permission denied/.test(await err(as({ role: 'authenticated', sub: ADMIN.sub }, `create function public.px_evil() returns int language sql as 'select 1'`)) ?? ''), 'an authenticated caller cannot create a function in public');
}

// ─────────────────────────────── 6. Erasure scrub (027) ───────────────────────────────
step('6. Erasure: the gap before 027, then the scrub');
const hb = (await db.query(`insert into public.experiments (name, invites_per_participant, categories, status, is_test)
  values ('Hardening V2', 2, '["Current Harvard student", "Harvard alumnus/alumna"]', 'active', true) returning id`)).rows[0].id;
await as(ADMIN, `select public.admin_save_experiment_abc($1, 'v2', 1, null, 'on the Harvard Baseball team')`, [hb]);
const rowOf = async (u) => (await db.query(`select * from public.abc_v2_responses where participant_id = (select id from public.participants where user_id = $1)`, [u.sub])).rows[0];
/** An inviter and the person they invited, who starts and answers V2. */
async function pair(inviterName, inviteeName) {
  const [t] = await seeds(hb, 'Truman P.', 'personal');
  const inviter = await join(t, inviterName);
  const inv = await invite(inviter, inviteeName);
  const invitee = await join(inv.token, inviteeName);
  let g = await one(invitee, `select public.get_abc_v2()`);
  for (const q of g.order) g = await one(invitee, `select public.answer_abc_v2($1, 4)`, [q]);
  return { inviter, invitee, first: inviterName.split(' ')[0] };
}
const answersOf = (r) => JSON.stringify([r.university, r.shared_group, r.warm, r.question_order, r.fictional_name, r.completed_at, r.connection_strength, r.intermediary_type, r.intermediary_participant_id]);
{
  // Deleted BEFORE 027: this is the gap.
  const old = await pair('Quentin Q.', 'Rita R.');
  const before = await rowOf(old.invitee);
  ok(before.intermediary_name === 'Quentin' && JSON.stringify(before.scenario_text).includes('Quentin'), 'setup: the invitee\'s V2 row carries the inviter\'s first name');
  await as(old.inviter, `select public.delete_my_data()`);
  ok((await rowOf(old.invitee)).intermediary_name === 'Quentin', 'without 027, deleting the inviter leaves their name in the invitee\'s row (the gap)');

  await db.exec(read(M027));
  const back = await rowOf(old.invitee);
  ok(back.intermediary_name === null && !JSON.stringify(back.scenario_text).includes('Quentin'), '027 backfill: names of inviters deleted earlier are scrubbed');
  ok(back.scenario_text.warm.contact === `Someone you know personally introduces you to ${back.fictional_name}.`, `the wording reads "${back.scenario_text.warm.contact}"`);
  ok(answersOf(back) === answersOf(before), 'answers, order, fictional name, strength and intermediary id are untouched');

  // Deleted AFTER 027: the wrapper scrubs at deletion time.
  const p = await pair('Dan D.', 'Eve E.');
  const other = await pair('Danielle D.', 'Fay F.'); // "Dan" must not match inside "Danielle"
  const b2 = await rowOf(p.invitee);
  ok(b2.scenario_text.warm.contact.startsWith('Dan personally introduces'), 'setup: "Dan personally introduces you to …"');
  const res = await one(p.inviter, `select public.delete_my_data()`);
  ok(res.ok === true, 'delete_my_data still returns { ok: true }');
  const a2 = await rowOf(p.invitee);
  ok(a2 && a2.intermediary_name === null && !/\bDan\b/.test(JSON.stringify(a2.scenario_text)), 'the invitee\'s row survives, with the deleted inviter\'s name gone');
  ok(answersOf(a2) === answersOf(b2) && a2.scenario_text.university.scenario === b2.scenario_text.university.scenario, 'the invitee\'s answers and other wording are unchanged');
  const tomb = (await db.query(`select deleted_at, display_name, user_id from public.participants where id = $1`, [a2.intermediary_participant_id])).rows[0];
  ok(tomb.deleted_at && tomb.display_name === null && tomb.user_id === null, 'the inviter is erased as before (anonymous node remains)');
  ok((await rowOf(other.invitee)).intermediary_name === 'Danielle', 'other inviters (even "Danielle") are untouched');
  const g = await one(p.invitee, `select public.get_abc_v2()`);
  ok(g.intermediary.name === null && g.questions.warm.contact.startsWith('Someone you know'), 'the invitee\'s own view still works and shows the placeholder');
  // The deleting person's OWN V2 row still goes (021's behaviour).
  const chain = await pair('Gus G.', 'Hana H.');
  const hanaInv = await invite(chain.invitee, 'Ivo I.');
  const ivo = await join(hanaInv.token, 'Ivo I.');
  let gi = await one(ivo, `select public.get_abc_v2()`);
  for (const q of gi.order) gi = await one(ivo, `select public.answer_abc_v2($1, 2)`, [q]);
  await as(chain.invitee, `select public.delete_my_data()`);
  ok(!(await rowOf(chain.invitee)), 'the deleting person\'s own answers are still deleted');
  ok((await rowOf(ivo)).intermediary_name === null, 'and the person they invited no longer sees their name');
  const acl = (await db.query(`select has_function_privilege('authenticated', 'public.delete_my_data()', 'execute') a,
    has_function_privilege('anon', 'public.delete_my_data()', 'execute') b,
    has_function_privilege('authenticated', 'public.px_scrub_intermediary_names(uuid[])', 'execute') c,
    has_function_privilege('authenticated', 'public.px_delete_my_data_v27()', 'execute') d`)).rows[0];
  ok(acl.a && !acl.b && !acl.c && !acl.d, 'grants: delete_my_data for authenticated only; the helpers are internal');
}

// ─────────────────────────────── 7. Re-runs are no-ops ───────────────────────────────
step('7. Re-running 026 (and 027) changes nothing');
{
  const s1 = await snapshot();
  const events = (await db.query(`select count(*)::int n from public.rate_events`)).rows[0].n;
  await db.exec(read(M026));
  const s2 = await snapshot();
  ok(diff(s1, s2).length === 0, `026 again: same functions, grants, indexes, triggers, policies, tables and settings${diff(s1, s2).length ? ` (differ: ${diff(s1, s2)})` : ''}`);
  await db.exec(read(M027));
  const s3 = await snapshot();
  ok(diff(s1, s3).length === 0, `027 again: no change${diff(s1, s3).length ? ` (differ: ${diff(s1, s3)})` : ''}`);
  ok((await db.query(`select count(*)::int n from public.rate_events`)).rows[0].n === events, 'no data written by the re-runs');
  ok(diff(post026, s1).filter((k) => !['functions', 'settings'].includes(k)).length === 0, 'after 026, 027 only adds/changes functions');
}

// ─────────────────────────────── 8. Rollback ───────────────────────────────
step('8. Rollback files restore the previous functions');
{
  await db.exec(read('supabase/rollback/027_erasure_scrub_rollback.sql'));
  await db.exec(read('supabase/rollback/027_erasure_scrub_rollback.sql')); // safe twice
  const after027 = await snapshot();
  ok(JSON.stringify(after027.functions) === JSON.stringify(post026.functions), '027 rollback: functions and grants exactly as after 026');
  await db.exec(read('supabase/rollback/026_security_hardening_rollback.sql'));
  await db.exec(read('supabase/rollback/026_security_hardening_rollback.sql')); // safe twice
  const back = await snapshot();
  const d = diff(pre026, back);
  const fnDiff = pre026.functions.filter((f, i) => JSON.stringify(f) !== JSON.stringify(back.functions[i])).map((f) => f.sig);
  ok(d.length === 0, `026 rollback: same functions, grants, indexes, triggers and settings as before 026${d.length ? ` (differ: ${d}; functions: ${fnDiff})` : ''}`);
  const p = (await db.query(`select has_schema_privilege('authenticated', 'public', 'CREATE') b`)).rows[0];
  ok(p.b === false, 'CREATE on public is deliberately not granted back');
  const unconfirmed = await newUser('rollback-admin@example.com', false);
  await db.query(`insert into public.admins (email) values ('rollback-admin@example.com')`);
  ok((await one(unconfirmed, `select public.is_admin()`)) === true, 'after rollback the old (unconfirmed-email) behaviour is back, as the rollback warns');
}
await db.close();

// ─────────────────────────────── 9. Concurrency (optional, real Postgres) ───────────────────────────────
if (process.env.PX_DATABASE_URL) {
  step('9. Concurrency on real Postgres: parallel requests from one IP cannot overshoot the limit');
  const pg = (await import(pathToFileURL(require.resolve('pg')).href)).default;
  const adminUrl = process.env.PX_DATABASE_URL.replace(/\/[^/]+$/, '/postgres');
  const url = process.env.PX_DATABASE_URL.replace(/\/[^/]+$/, '/px_hardening');
  const a = new pg.Client({ connectionString: adminUrl });
  await a.connect();
  await a.query('drop database if exists px_hardening with (force)');
  await a.query('create database px_hardening');
  let pool;
  try {
    const setup = new pg.Client({ connectionString: url });
    await setup.connect();
    // Roles are cluster-wide: the shim creates them only if missing.
    await setup.query(read('test/local-supabase-shim.sql'));
    await setup.query(read('supabase/setup.sql'));
    await setup.query(`update public.experiment_settings set value = value || '{"opens_per_ip_hour": 5}' where key = 'rate_limits'`);
    await setup.end();
    pool = new pg.Pool({ connectionString: url, max: 25 });
    pool.on('error', () => {}); // idle clients are killed when the scratch database is dropped
    const call = async (hdr) => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        await c.query(`select set_config('request.headers', $1, true)`, [JSON.stringify(hdr)]);
        await c.query(`select pg_sleep(0.05)`); // line everyone up
        await c.query(`select public.px_rate_limit('open', public.px_client_ip(), 'opens_per_ip_hour', interval '1 hour')`);
        await c.query('commit');
        return true;
      } catch (e) {
        await c.query('rollback');
        if (!/rate_limited/.test(e.message)) throw e;
        return false;
      } finally { c.release(); }
    };
    const r1 = await Promise.all(Array.from({ length: 25 }, () => call({ 'cf-connecting-ip': '203.0.113.99' })));
    ok(r1.filter(Boolean).length === 5, `25 parallel calls from one IP with a limit of 5: exactly ${r1.filter(Boolean).length} pass`);
    const r2 = await Promise.all(Array.from({ length: 25 }, () => call({})));
    ok(r2.filter(Boolean).length === 5, `25 parallel calls with no IP share one bucket: exactly ${r2.filter(Boolean).length} pass`);
  } finally {
    await pool?.end().catch(() => {});
    await a.query('drop database if exists px_hardening with (force)');
    await a.end();
  }
} else {
  console.log('\n(9. concurrency check skipped: set PX_DATABASE_URL to a throwaway local Postgres to run it)');
}

console.log(`\n${passed} checks passed`);
