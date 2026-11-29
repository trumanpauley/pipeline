// The Pipeline Challenge (migration 023): a read-only, aggregate-only public feed.
// Runs every migration in an in-memory PGlite database, so it never touches Supabase.
// Usage: npm run test:pipeline-challenge
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const require = createRequire(path.join(root, 'package.json'));
const { PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href);

const db = new PGlite();
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
await db.exec(read('test/local-supabase-shim.sql'));
const migs = fs.readdirSync(path.join(root, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
for (const f of migs) if (!f.startsWith('023_')) await db.exec(read(`supabase/migrations/${f}`));

let passed = 0;
const ok = (c, m) => { if (!c) throw new Error('FAIL: ' + m); passed++; console.log('  ok  ' + m); };
const step = (s) => console.log('\n' + s);
const as = (role, sql, args = []) => db.transaction(async (tx) => {
  await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role })]);
  await tx.query(`set local role ${role}`);
  return (await tx.query(sql, args)).rows;
});
const err = async (p) => { try { await p; return null; } catch (e) { return e.message; } };

// ── Snapshot of everything that exists, to prove 023 changes none of it ───────────────────────
const snapshot = async () => {
  const q = async (sql) => JSON.stringify((await db.query(sql)).rows);
  return {
    columns: await q(`select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' order by 1, 2`),
    policies: await q(`select tablename, policyname, cmd, roles, qual, with_check from pg_policies order by 1, 2`),
    tables: await q(`select c.relname, c.relrowsecurity, c.relacl::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r','v') order by 1`),
    functions: await q(`select p.proname, pg_get_function_identity_arguments(p.oid) args, md5(pg_get_functiondef(p.oid)) h, p.proacl::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' order by 1, 2`),
    triggers: await q(`select tgname, tgrelid::regclass::text from pg_trigger where not tgisinternal order by 1`),
  };
};
const before = await snapshot();

// Apply 023 with an allowlist (a real deployment edits the array in the file the same way).
const sql023 = read('supabase/migrations/023_pipeline_challenge.sql');
const withAllow = (ids) => sql023.replace(/v_allowed uuid\[\] := array\[\]::uuid\[\];/, `v_allowed uuid[] := array[${ids.map((i) => `'${i}'`).join(',')}]::uuid[];`);
ok(/v_allowed uuid\[\] := array\[\]::uuid\[\];/.test(sql023), 'shipped allowlist is empty: nothing is public until ids are added');
await db.exec(sql023);

step('Empty allowlist publishes nothing');
const board = async (role = 'anon') => (await as(role, `select public.pipeline_challenge_leaderboard() as r`))[0].r;
{
  const b = await board();
  ok(Array.isArray(b.communities) && b.communities.length === 0, 'empty allowlist → no communities');
}

// ── Test data (local only) ─────────────────────────────────────────────────────────────────────
const uid = () => crypto.randomUUID();
const exp = async (name, { test = false, community = null } = {}) =>
  (await db.query(`insert into public.experiments (name, community_name, invites_per_participant, categories, status, is_test)
                   values ($1, $2, 2, '[]', 'active', $3) returning id`, [name, community, test])).rows[0].id;
let tok = 0;
const person = async (e, { done = false, deleted = false, suspended = false, flagged = false, parent = null, inv = null, name = 'Secret Name' } = {}) => {
  const id = uid();
  await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${id}@private.example`]);
  return (await db.query(
    `insert into public.participants (user_id, email, display_name, parent_id, invitation_id, depth, method, experiment_id,
       completed_at, deleted_at, suspended_at, flagged_same_network)
     values ($1, $2, $3, $4, $5, 1, 'A', $6, $7, $8, $9, $10) returning id`,
    [id, `${id}@private.example`, name, parent, inv, e, done ? new Date() : null, deleted ? new Date() : null,
      suspended ? new Date() : null, flagged])).rows[0].id;
};
const invite = async (e, sender, { opened = false, kind = 'standard', status = 'created', acceptedBy = null, opens = 1 } = {}) =>
  (await db.query(
    `insert into public.invitations (token, experiment_id, sender_id, kind, status, opened_at, open_count, accepted_by, accepted_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
    [`tok-${++tok}-${crypto.randomUUID()}`, e, sender, kind, acceptedBy ? 'accepted' : opened ? 'opened' : status,
      opened || acceptedBy ? new Date() : null, opens, acceptedBy, acceptedBy ? new Date() : null])).rows[0].id;
const abc1 = (p, e, done = true) => db.query(
  `insert into public.abc_responses (participant_id, experiment_id, depth, classification, fictional_name, scenario, question_order, completed_at)
   values ($1, $2, 1, 'x', 'Jane', 's', 'cold_first', $3)`, [p, e, done ? new Date() : null]);
const abc2 = (p, e, done = true) => db.query(
  `insert into public.abc_v2_responses (participant_id, experiment_id, depth, classification, intermediary_type, fictional_name,
     scenario_revision, scenario_text, question_order, warm_eligible, completed_at)
   values ($1, $2, 1, 'x', 'none', 'Jane', 1, '{}', '{a}', true, $3)`, [p, e, done ? new Date() : null]);
// Make a joiner who came through a member's invitation, exactly as the app records it.
const referred = async (e, sender, opts = {}) => {
  const invId = await invite(e, sender, { status: 'accepted' });
  const pid = await person(e, { ...opts, parent: sender, inv: invId });
  await db.query(`update public.invitations set status = 'accepted', accepted_by = $2, accepted_at = now(), opened_at = now() where id = $1`, [invId, pid]);
  return pid;
};

const ALPHA = await exp('Alpha base', { community: 'Alpha Club' });
const BETA = await exp('Beta', { community: 'Beta Society' });
const SMALL = await exp('Small', { community: 'Tiny Team' });
const HIDDEN = await exp('Unlisted', { community: 'Not Approved' });
const TESTX = await exp('Test group', { community: 'Test Only', test: true });

// Alpha: 5 members.
const a1 = await person(ALPHA, { done: true });           // +completed
const a2 = await person(ALPHA, { done: true });
const a3 = await person(ALPHA, { done: false });
const a4 = await person(ALPHA, { done: true, deleted: true });   // never counts
const a5 = await person(ALPHA, { done: true, suspended: true }); // never counts
await abc1(a1, ALPHA);                      // ABC v1 done
await abc2(a1, ALPHA);                      // ... and v2 done: still one ABC for a1
await abc2(a2, ALPHA);                      // ABC v2 only
await abc1(a3, ALPHA, false);               // unfinished ABC: not counted
await abc1(a4, ALPHA);                      // deleted: not counted
// Invitations a1 sent: one opened ten times (counts once), one never opened.
await invite(ALPHA, a1, { opened: true, opens: 10 });
await invite(ALPHA, a1, { opened: false });
// a2: an opened additional link counts; an admin seed link (no sender) never does.
await invite(ALPHA, a2, { opened: true, kind: 'additional' });
await invite(ALPHA, null, { opened: true, kind: 'seed_personal' });
// Referrals: a1's invitee finished (counts), a2's invitee hasn't (doesn't), a3's invitee finished but is flagged (doesn't).
await referred(ALPHA, a1, { done: true });
await referred(ALPHA, a2, { done: false });
await referred(ALPHA, a3, { done: true, flagged: true });
// An invitation marked accepted that doesn't match the joiner's own row must not count.
{
  const stray = await person(ALPHA, { done: true });                    // joined some other way
  await invite(ALPHA, a1, { acceptedBy: stray });                         // accepted_by points at them...
  // ...but stray.parent_id / invitation_id don't point back, so it isn't a verified referral.
}
// Beta: 3 members, all finished.
const b = [await person(BETA, { done: true }), await person(BETA, { done: true }), await person(BETA, { done: true })];
await invite(BETA, b[0], { opened: true });
// Small + hidden + test communities.
await person(SMALL, { done: true });
await person(HIDDEN, { done: true }); await person(HIDDEN, { done: true }); await person(HIDDEN, { done: true });
await person(TESTX, { done: true }); await person(TESTX, { done: true }); await person(TESTX, { done: true });

await db.exec(withAllow([ALPHA, BETA, SMALL, TESTX]));   // TESTX is listed on purpose

step('Only approved, real communities appear');
const feed = await board();
const by = Object.fromEntries(feed.communities.map((c) => [c.name, c]));
ok(!('Not Approved' in by), 'a community that is not on the allowlist never appears');
ok(!('Test Only' in by), 'a test group never appears, even if someone lists it');
ok(['Alpha Club', 'Beta Society', 'Tiny Team'].every((n) => n in by) && feed.communities.length === 3, 'exactly the approved real communities appear');

step('Counts are verified and not inflated');
const A = by['Alpha Club'];
// completed: a1, a2, and the "stray" joiner = 3 active completers + referral joiner (done) + flagged joiner (done) => count in people
ok(A.completed_responses === 5, `completed responses = active members with completed_at (got ${A.completed_responses}): a1, a2, stray, a1's referral, a3's flagged joiner`);
ok(A.abc_completed === 2, `ABC counted once per person, finished only, deleted excluded (got ${A.abc_completed})`);
// a1: the 10x-opened link (1) + the stray accepted one (1) + the referral link (1) = 3; a2: additional (1) + referral link (1) = 2; a3: referral link (1). Seed link: 0.
ok(A.invitations_opened === 6, `opened invitations count once each (10 opens = 1); seed links excluded (got ${A.invitations_opened})`);
ok(A.referrals_completed === 1, `only a verified, finished, unflagged referral counts (got ${A.referrals_completed})`);
ok(A.waitlist_signups === 0, 'waitlist is reserved at 0');
// contributors: a1 (completed/abc/open/referral), a2 (completed/abc/open), stray, the referral joiner, the flagged joiner, a2/a3 via
// accepted-open invitations they sent (a2's and a3's referral invites were opened), so a3 also counts via an opened invite.
ok(A.contributors === 6, `contributors = distinct active members with a verified action: a1, a2, a3, stray, and the two finished joiners (got ${A.contributors})`);
ok(feed.communities.find((c) => c.name === 'Beta Society').contributors === 3, 'Beta: three members who finished');

step('Small groups reveal nothing but a name');
ok(by['Tiny Team'].hidden === true && Object.keys(by['Tiny Team']).sort().join() === 'hidden,name', 'a group under 3 contributors is name-only');

step('No private information is in the response');
const raw = JSON.stringify(feed);
ok(!/@|private\.example|Secret Name|tok-/.test(raw), 'no email, name or link token in the response');
ok(!new RegExp([ALPHA, BETA, SMALL, HIDDEN, TESTX, a1, a2].join('|')).test(raw), 'no experiment or participant id in the response');
ok(!/connection_strength|warm|cold|closeness|classification/.test(raw), 'no relationship or ABC answer fields');
const allowedKeys = new Set(['name', 'hidden', 'contributors', 'completed_responses', 'abc_completed', 'invitations_opened', 'referrals_completed', 'waitlist_signups']);
ok(feed.communities.every((c) => Object.keys(c).every((k) => allowedKeys.has(k))), 'only whitelisted aggregate fields are returned');
ok(Object.keys(feed).sort().join() === 'as_of,communities', 'top level is just communities and a timestamp');

step('Permissions are narrow');
ok(typeof (await board('anon')) === 'object' && typeof (await board('authenticated')) === 'object', 'anon and signed-in users can call it');
const perms = (await db.query(`select p.prosecdef, p.provolatile, p.proconfig, p.proacl::text, p.pronargs from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='pipeline_challenge_leaderboard'`)).rows[0];
ok(perms.pronargs === 0, 'it takes no arguments, so callers cannot choose a community or a table');
ok(perms.prosecdef === true && (perms.proconfig ?? []).some((c) => /search_path=("")?$/.test(c) || c === 'search_path=""'), 'security definer with an empty, fixed search_path');
ok(perms.provolatile === 's', 'declared STABLE (read-only)');
console.log('      acl:', perms.proacl);
ok(!/(^|[{,])=X\//.test(perms.proacl), 'PUBLIC has no execute grant');
ok(/anon=X\//.test(perms.proacl) && /authenticated=X\//.test(perms.proacl), 'executable by anon and authenticated (plus the owner and Supabase\'s own service role), nobody else');
for (const t of ['participants', 'invitations', 'experiments', 'abc_responses', 'abc_v2_responses', 'landing_waitlist']) {
  if ((await db.query(`select to_regclass('public.${t}') r`)).rows[0].r === null) continue;
  const e = await err(as('anon', `select * from public.${t} limit 1`));
  ok(e !== null && /permission denied|row-level/.test(e), `anon cannot read ${t} directly`);
}
ok(/permission denied/.test((await err(as('anon', `insert into public.experiments(name) values ('x')`))) ?? ''), 'anon cannot write to the database');

step('Existing data and functions are untouched');
const counts0 = JSON.stringify((await db.query(`select (select count(*) from public.participants) p, (select count(*) from public.invitations) i, (select count(*) from public.experiments) e`)).rows);
await board(); await board();
ok(JSON.stringify((await db.query(`select (select count(*) from public.participants) p, (select count(*) from public.invitations) i, (select count(*) from public.experiments) e`)).rows) === counts0, 'calling it changes no rows');
const after = await snapshot();
for (const k of Object.keys(before)) {
  if (k === 'functions') {
    const b0 = JSON.parse(before[k]).map((r) => JSON.stringify(r));
    const a0 = JSON.parse(after[k]).map((r) => JSON.stringify(r));
    ok(b0.every((r) => a0.includes(r)), 'every existing function is byte-for-byte unchanged (same definition and grants)');
    ok(a0.length === b0.length + 1, 'exactly one function was added');
  } else {
    ok(before[k] === after[k], `existing ${k} are unchanged`);
  }
}

step('Weights and ranking are not decided by the database');
ok(!/karma/i.test(JSON.stringify(feed)), 'the response carries facts, not karma: weights live in the website config');

step('Idempotent');
await db.exec(withAllow([ALPHA, BETA, SMALL, TESTX]));
ok((await board()).communities.length === 3, 're-running the migration changes nothing');

step('Rollback');
await db.exec(read('supabase/rollback/023_pipeline_challenge_rollback.sql'));
ok((await err(as('anon', `select public.pipeline_challenge_leaderboard()`))) !== null, 'the function is gone after rollback');
const rolled = await snapshot();
ok(rolled.functions === before.functions && rolled.columns === before.columns && rolled.policies === before.policies, 'after rollback the database is exactly as before 023');

console.log(`\n${passed} checks passed`);
process.exit(0);
