// Group Competition (migration 022): leaderboard, scoring, A/B assignment, analytics and export.
// Runs every migration in an in-memory PGlite database, so it needs no Postgres and never touches
// Supabase. Usage: npm run test:group-competition
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const require = createRequire(path.join(root, 'package.json'));
const { PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href);

const db = new PGlite();
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
await db.exec(read('test/local-supabase-shim.sql'));
const migs = fs.readdirSync(path.join(root, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort();
for (const f of migs) {
  if (f.startsWith('022_')) break;
  await db.exec(read(`supabase/migrations/${f}`));
}

let passed = 0;
const ok = (c, m) => { if (!c) throw new Error('FAIL: ' + m); passed++; console.log('  ok  ' + m); };
const step = (s) => console.log('\n' + s);

const ADMIN = { sub: '00000000-0000-0000-0000-00000000000a', email: 'admin@example.com', role: 'authenticated' };
const ANON = { role: 'anon' };
await db.query(`insert into public.admins (email) values ($1)`, [ADMIN.email]);
await db.query(`insert into auth.users (id, email, email_confirmed_at) values ($1, $2, now())`, [ADMIN.sub, ADMIN.email]);
let ipN = 1;
async function as(claims, sql, args = []) {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    await tx.query(`select set_config('request.headers', $1, true)`, [JSON.stringify({ 'x-forwarded-for': `10.2.${Math.floor(ipN / 200)}.${ipN++ % 200}`, 'user-agent': 't' })]);
    await tx.query(`set local role ${claims.role ?? 'authenticated'}`);
    return (await tx.query(sql, args)).rows;
  });
}
const one = async (claims, sql, args) => Object.values((await as(claims, sql, args))[0])[0];
const err = async (p) => { try { await p; return null; } catch (e) { return e.message; } };
let uN = 0;
async function newUser() {
  const id = `00000000-0000-0000-0000-${String(++uN).padStart(12, '0')}`;
  await db.query(`insert into auth.users (id) values ($1)`, [id]);
  return { sub: id, role: 'authenticated', is_anonymous: true };
}
let dN = 0;
const device = () => `device-${++dN}`;

// ── Helpers ────────────────────────────────────────────────────────────────────────────────────
const newExperiment = async (name, { test = false, abc = null } = {}) => (await db.query(
  `insert into public.experiments (name, invites_per_participant, categories, status, is_test, abc_enabled, abc_version, abc_min_depth)
   values ($1, 2, '["Current Harvard student", "Harvard alumnus/alumna"]', 'active', $2, $3, $4, 1) returning id`,
  [name, test, abc !== null, abc ?? 'v1'])).rows[0].id;
const seeds = async (exp, n = 1, kind = 'personal') =>
  (await one(ADMIN, `select public.admin_create_experiment_seeds_v2($1, $2, 'Truman P.', 'test', $3)`, [exp, n, kind])).map((s) => s.token);
const save = (exp, settings) => as(ADMIN, `select public.admin_save_group_competition($1, $2::jsonb)`, [exp, JSON.stringify(settings)]);
/** Open a link as a visitor. `dev` is the device id; null = an older client that sends none. */
const open = (claims, token, dev) => one(claims, `select public.open_invitation($1, $2)`, [token, dev ?? null]);
/** Open (as a visitor, then as the new signed-in user) and join. */
async function join(token, name, { dev = device(), category = 'Harvard alumnus/alumna' } = {}) {
  const u = await newUser();
  await open(ANON, token, dev);
  await open(u, token, dev);
  const r = await one(u, `select public.accept_invitation($1, $2, true, false, $3, $4, true)`, [token, name, dev, category]);
  if (!['joined', 'already_participant'].includes(r.state)) throw new Error('join failed: ' + JSON.stringify(r));
  return u;
}
async function invite(u, label) {
  const [{ v }] = (await db.query(`select (public.px_setting('method_options') -> (select method from public.participants where user_id = $1 and deleted_at is null order by created_at desc limit 1)) ->> 0 as v`, [u.sub])).rows;
  const r = await one(u, `select public.create_invitation($1, $2, 500)`, [v, label]);
  if (!r?.token) throw new Error('invite failed: ' + JSON.stringify(r));
  return r;
}
const pid = async (u) => (await db.query(`select id from public.participants where user_id = $1 order by created_at desc limit 1`, [u.sub])).rows[0].id;
const asg = async (token) => (await db.query(`select a.* from public.group_competition_assignments a join public.invitations i on i.id = a.invitation_id where i.token = $1`, [token])).rows[0];
const force = (token, condition) => db.query(
  `update public.group_competition_assignments set condition = $2, method = 'random' where invitation_id = (select id from public.invitations where token = $1)`, [token, condition]);
const board = (claims, token) => one(claims, `select public.get_group_leaderboard($1)`, [token ?? null]);
const complete = async (u) => db.query(`update public.participants set completed_at = now() where id = $1`, [await pid(u)]);
const bd = async (claims, token) => (await board(claims, token)).board;
const labels = (b) => b.groups.map((g) => g.label);
const grp = (b, l) => b.groups.find((g) => g.label === l);

// ── Experiments (groups) ───────────────────────────────────────────────────────────────────────
const [{ id: defaultExp }] = (await db.query(`select id from public.experiments where is_default limit 1`)).rows;
const football = await newExperiment('Football internal name');
const baseball = await newExperiment('Baseball internal name');
const psk = await newExperiment('PSK internal name');
const testA = await newExperiment('Test group A', { test: true });
const testB = await newExperiment('Test group B', { test: true });

// A participant who joined, with the feature not installed yet: the "before" picture.
const legacySeed = (await seeds(football))[0];
await open(ANON, legacySeed, device());
const legacy = await join((await seeds(football))[0], 'Lena L.');
const legacyStateBefore = await one(legacy, `select public.get_my_state()`);
const legacyOpenBefore = await open(ANON, (await seeds(football))[0], device());

step('Migration 022 is additive and can run twice');
const tablesBefore = (await db.query(`select count(*)::int n from public.participants`)).rows[0].n;
await db.exec(read('supabase/migrations/022_group_competition.sql'));
await db.exec(read('supabase/migrations/022_group_competition.sql'));
ok((await db.query(`select count(*)::int n from public.participants`)).rows[0].n === tablesBefore, 'no participant is added, changed or removed');
ok((await db.query(`select count(*)::int n from public.group_competition_settings`)).rows[0].n === 0, 'no group has the leaderboard until an admin sets it up');
ok((await db.query(`select count(*)::int n from public.group_competition_assignments`)).rows[0].n === 0, 'nothing is assigned until a group turns it on');

step('Nothing changes for experiments that don’t use it');
const legacyOpenAfter = await open(ANON, (await seeds(football))[0], device());
ok(JSON.stringify(Object.keys(legacyOpenAfter).sort()) === JSON.stringify(Object.keys(legacyOpenBefore).sort()), 'opening a link returns exactly the same keys as before');
ok(!('competition' in legacyOpenAfter), 'no competition key on an invitation');
const legacyStateAfter = await one(legacy, `select public.get_my_state()`);
ok(JSON.stringify(Object.keys(legacyStateAfter).sort()) === JSON.stringify(Object.keys(legacyStateBefore).sort()), 'get_my_state returns exactly the same keys as before');
ok(!('competition' in legacyStateAfter), 'no competition key in a participant’s state');
ok((await board(legacy)).visible === false && (await board(ANON, legacySeed)).visible === false, 'the leaderboard endpoint shows nothing for them');

step('Admin: who can set it up, and what is refused');
ok((await err(save(football, { enabled: false }))) === null, 'admin can save settings');
ok(/forbidden/.test(await err(as(await newUser(), `select public.admin_save_group_competition($1, '{}')`, [football]))), 'a participant cannot save settings');
ok(/permission denied|forbidden/.test(await err(as(ANON, `select public.admin_group_competition_overview()`))), 'anon cannot call admin functions');
ok(/permission denied|forbidden/.test(await err(as(ANON, `select public.admin_group_competition_stats()`))), 'anon cannot read analytics');
ok(/permission denied|forbidden/.test(await err(as(await newUser(), `select public.admin_group_competition_export()`))), 'a participant cannot export');
ok(/needs_competitors/.test(await err(save(football, { enabled: true }))), 'turning it on needs at least one competing group');
ok(/invalid_metric/.test(await err(save(football, { ranking_metric: 'points' }))), 'only the five metrics are allowed');
ok(/competitor_test_mismatch/.test(await err(save(football, { competitor_ids: [testA] }))), 'a real group can’t compete with a test group');
ok(/competitor_test_mismatch/.test(await err(save(testA, { competitor_ids: [football] }))), 'a test group can’t compete with a real group');
ok(/check|violat/.test(await err(save(football, { headline: 'x'.repeat(81) }))), 'wording is length-limited');
ok(/unknown_experiment/.test(await err(save('00000000-0000-0000-0000-0000000000ff', {}))), 'unknown group is refused');
await save(football, { group_label: 'Harvard Football', group_size: 100, competitor_ids: [baseball, psk, football] });
let s = (await db.query(`select * from public.group_competition_settings where experiment_id = $1`, [football])).rows[0];
ok(s.size_basis === 'estimated' && !s.competitor_ids.includes(football) && s.competitor_ids.length === 2, 'a size defaults to "estimated"; a group never competes with itself');
await save(football, { size_basis: 'verified' });
await save(football, { headline: 'Custom headline' });
s = (await db.query(`select * from public.group_competition_settings where experiment_id = $1`, [football])).rows[0];
ok(s.size_basis === 'verified' && s.group_size === 100 && s.headline === 'Custom headline' && s.competitor_ids.length === 2, 'saving one field leaves the others as they were');
await save(football, { group_size: null });
s = (await db.query(`select * from public.group_competition_settings where experiment_id = $1`, [football])).rows[0];
ok(s.group_size === null && s.size_basis === null, 'clearing the size clears its basis');
await save(football, { group_size: 100, size_basis: 'verified', headline: '' });
await save(baseball, { group_label: 'Harvard Baseball', group_size: 10, size_basis: 'estimated', competitor_ids: [football, psk] });
await save(psk, { group_label: 'PSK', competitor_ids: [football, baseball] });
const ov = await one(ADMIN, `select public.admin_group_competition_overview()`);
ok(ov.experiments.length === 6 && ov.experiments.find((e) => e.id === football).settings.group_label === 'Harvard Football', 'overview lists every group with its settings');
ok(ov.experiments.find((e) => e.id === defaultExp).settings === null, 'groups without settings are listed as not set up');

step('Turned off: still nothing for participants');
const offSeed = (await seeds(football))[0];
ok(!('competition' in (await open(ANON, offSeed, device()))), 'enabled = false adds nothing to the invitation');
ok((await db.query(`select count(*)::int n from public.group_competition_assignments`)).rows[0].n === 0, 'and records no assignment');

step('Scoring: only real participation counts');
await save(football, { enabled: true, ab_enabled: false });
await save(baseball, { enabled: true, ab_enabled: false });
await save(psk, { enabled: true, ab_enabled: false });
// Football: 5 people. Baseball: 2. PSK: 1 (size unknown).
const fbPeople = [];
const fbSeeds = await seeds(football, 5);
for (let i = 0; i < 5; i++) fbPeople.push(await join(fbSeeds[i], `Fan ${String.fromCharCode(65 + i)}.`));
const bbSeeds = await seeds(baseball, 2);
const bbPeople = [await join(bbSeeds[0], 'Bo B.'), await join(bbSeeds[1], 'Cy C.')];
const pskPeople = [await join((await seeds(psk))[0], 'Pat P.')];
let b = await bd(fbPeople[0]);
// PSK has no size yet, so participation_rate can't be used: it falls back to completion_rate.
ok(b.metric === 'completion_rate' && b.fallback === 'size_missing' && b.metric_requested === 'participation_rate', 'a missing group size falls back to a rate that doesn’t depend on size');
await save(psk, { group_size: 50, size_basis: 'estimated' });
b = await bd(fbPeople[0]);
ok(b.metric === 'participation_rate' && b.fallback === null && b.unit === 'percent', 'once every size is entered, participation rate is used');
ok(grp(b, 'Harvard Football').participants === 6 && grp(b, 'Harvard Baseball').participants === 2 && grp(b, 'PSK').participants === 1, 'counts are the real number of participants (the earlier legacy participant included)');
ok(grp(b, 'Harvard Baseball').rank === 1 && grp(b, 'Harvard Football').rank === 2 && grp(b, 'PSK').rank === 3, 'the smaller group ranks first on rate: a bigger group never wins just by being bigger');
await save(football, { ranking_metric: 'participants' });
b = await bd(fbPeople[0]);
ok(b.groups[0].label === 'Harvard Football' && b.unit === 'count', 'ranking by raw participants is possible, and only when chosen');
await save(football, { ranking_metric: 'participation_rate', rate_needs_verified: true });
b = await bd(fbPeople[0]);
ok(b.metric === 'completion_rate' && b.fallback === 'size_missing', '“verified sizes only” falls back while a size is only an estimate');
await save(football, { rate_needs_verified: false });
b = await bd(fbPeople[0]);
ok(b.groups.every((g) => !('id' in g) && !('experiment_id' in g)), 'groups carry no ids');
const keys = new Set(b.groups.flatMap((g) => Object.keys(g)));
ok([...keys].every((k) => ['label', 'rank', 'value', 'participants', 'completed', 'referrals', 'size', 'size_basis', 'rate', 'is_mine'].includes(k)), 'each group row holds totals only');
ok(!/Fan|Bo B|Cy C|Pat P|Lena/.test(JSON.stringify(b)), 'no participant name appears anywhere in the leaderboard');
ok(!JSON.stringify(b).includes('internal name'), 'the experiment’s internal name is never shown when a label is set');

step('Scoring: links earn nothing; real referrals and completions do');
const refBefore = grp(await bd(fbPeople[0]), 'Harvard Football');
const gen = [];
for (let i = 0; i < 2; i++) gen.push(await invite(fbPeople[0], `Fran ${'AB'[i]}.`));
await db.query(`update public.invitations set share_count = 5, shared_at = now() where sender_id = $1`, [await pid(fbPeople[0])]);
const refAfterLinks = grp(await bd(fbPeople[0]), 'Harvard Football');
ok(refAfterLinks.participants === refBefore.participants && refAfterLinks.referrals === refBefore.referrals && refAfterLinks.completed === refBefore.completed,
  'creating, sharing and copying links changes no score');
const invitee = await join(gen[0].token, 'Gus G.');
let after = grp(await bd(fbPeople[0]), 'Harvard Football');
ok(after.participants === refBefore.participants + 1 && after.referrals === 1, 'a referral counts when the invitee actually joins');
ok(after.completed === 0, 'joining is not completing');
await complete(invitee);
after = grp(await bd(fbPeople[0]), 'Harvard Football');
ok(after.completed === 1, 'completing the experiment counts');
// Same-network join: not credited as a referral.
const sneaky = await join(gen[1].token, 'Sly S.');
await db.query(`update public.participants set flagged_same_network = true where id = $1`, [await pid(sneaky)]);
after = grp(await bd(fbPeople[0]), 'Harvard Football');
ok(after.referrals === 1, 'a join flagged as same-network is not credited as a referral');
// ABC answers play no part.
const abcBefore = JSON.stringify((await bd(fbPeople[1])).groups);
await db.query(`insert into public.abc_responses (participant_id, experiment_id, depth, classification, fictional_name, scenario, question_order, cold, warm, completed_at)
  values ($1, $2, 1, 'alumni', 'Jane', 's', 'cold_first', 1, 5, now())`, [await pid(fbPeople[1]), football]);
ok(JSON.stringify((await bd(fbPeople[1])).groups) === abcBefore, 'how people answer the ABC questions never changes a score');
// Deleted and suspended people don't count.
const goner = await join((await seeds(football))[0], 'Dee D.');
const withGoner = grp(await bd(fbPeople[0]), 'Harvard Football').participants;
await one(goner, `select public.delete_my_data()`);
ok(grp(await bd(fbPeople[0]), 'Harvard Football').participants === withGoner - 1, 'someone who deletes their data is no longer counted');
await db.query(`update public.participants set suspended_at = now() where id = $1`, [await pid(fbPeople[4])]);
ok(grp(await bd(fbPeople[0]), 'Harvard Football').participants === withGoner - 2, 'a suspended participant is no longer counted');
await db.query(`update public.participants set suspended_at = null where id = $1`, [await pid(fbPeople[4])]);

step('The leaderboard shows what the person contributed');
b = await bd(fbPeople[0]);
ok(b.me.joined === true && b.me.referrals === 1 && b.me.adds_pct === 1, 'a participant sees their own referrals and what one person adds (1 of 100 = 1 point)');
ok(b.groups.filter((g) => g.is_mine).length === 1 && b.groups.find((g) => g.is_mine).label === 'Harvard Football', 'their own group is marked');
ok((await bd(bbPeople[0])).groups.find((g) => g.is_mine).label === 'Harvard Baseball', 'each group sees its own as theirs');

step('Real and test groups never mix');
await save(testA, { group_label: 'Test A', group_size: 10, competitor_ids: [testB], enabled: true });
await save(testB, { group_label: 'Test B', group_size: 10, competitor_ids: [testA] });
const tp = await join((await seeds(testA))[0], 'Tess T.');
const tb = await bd(tp);
ok(labels(tb).sort().join() === 'Test A,Test B', 'a test group’s board holds only test groups');
ok(!labels(await bd(fbPeople[0])).some((l) => /Test/.test(l)), 'a real board holds no test group');

step('Assignment: control vs competition, fixed once and never re-rolled');
await save(football, { ab_enabled: true });
const abSeeds = await seeds(football, 40);
const conds = [];
for (const t of abSeeds) {
  const d = device();
  const first = await open(ANON, t, d);
  conds.push(first.competition ? 'competition' : 'control');
}
ok(conds.includes('competition') && conds.includes('control'), 'A/B on: both conditions occur across 40 new visitors');
let stuck = true;
for (let i = 0; i < abSeeds.length; i++) {
  const row = await asg(abSeeds[i]);
  if (row.condition !== conds[i] || row.method !== 'random') stuck = false;
}
ok(stuck, 'each visitor’s condition is recorded, and A/B marks it random');
// Re-open the first twenty links again (a refresh, a re-opened link): same condition every time.
let same = true;
for (let i = 0; i < 20; i++) {
  const again = await open(ANON, abSeeds[i], device());
  if ((again.competition ? 'competition' : 'control') !== conds[i]) same = false;
}
ok(same, 'refreshing or re-opening a link (even from another device) never changes the condition');
ok((await db.query(`select count(*)::int n from public.group_competition_assignments where invitation_id is not null group by invitation_id having count(*) > 1`)).rowCount === 0, 'one assignment per invitation');
const ctl = abSeeds[conds.indexOf('control')];
const cmp = abSeeds[conds.indexOf('competition')];
const ctlOpen = await open(ANON, ctl, device());
ok(!('competition' in ctlOpen), 'control gets the original response, with no leaderboard key at all');
const cmpOpen = await open(ANON, cmp, device());
ok(cmpOpen.competition.placement === 'invite' && Array.isArray(cmpOpen.competition.board.groups), 'competition gets the compact leaderboard on the invitation');
ok((await board(ANON, ctl)).visible === false && (await board(ANON, cmp)).visible === true, 'only the competition condition can fetch the leaderboard');
ok((await board(ANON, 'not-a-real-token-123456')).visible === false, 'an unknown link shows nothing');

step('Assignment: carried across links on the same device, never double-counted');
{
  const dev = device();
  const [t1, t2, t3] = await seeds(football, 3);
  const f1 = await open(ANON, t1, dev);
  const f2 = await open(ANON, t2, dev);
  const f3 = await open(ANON, t3, dev);
  const c = (x) => (x.competition ? 'competition' : 'control');
  ok(c(f1) === c(f2) && c(f2) === c(f3), 'three links opened on one device share one condition');
  const rows = (await db.query(`select * from public.group_competition_assignments where invitation_id in (select id from public.invitations where token = any($1))`, [[t1, t2, t3]])).rows;
  ok(rows.length === 3 && rows.filter((r) => r.carried).length === 2, 'the second and third are marked as carried');
}

step('Assignment: joining links the condition to the person');
{
  const t = cmp;
  const u = await join(t, 'Ivy I.');
  const row = await asg(t);
  ok(row.participant_id === (await pid(u)) && row.joined_at, 'the participant is linked to the condition they were shown');
  await complete(u);
  const st = await one(u, `select public.get_my_state()`);
  ok(st.competition.placement === 'completion' && st.competition.board.me.joined === true, 'competition: the completion-page leaderboard is in their state');
  ok((await board(u)).visible === true, 'and from the leaderboard endpoint');
  const cu = await join(ctl, 'Jon J.');
  ok(!('competition' in (await one(cu, `select public.get_my_state()`))), 'control: no leaderboard in their state');
  ok((await board(cu)).visible === false, 'and nothing from the leaderboard endpoint');
  const reopen = await open(cu, ctl, device());
  ok(!('competition' in reopen), 'a participant re-opening their own control link still sees nothing');
  ok((await db.query(`select condition from public.group_competition_assignments where participant_id = $1`, [await pid(cu)])).rows[0].condition === 'control', 'their condition is unchanged');
}
ok(!('competition' in (await one(legacy, `select public.get_my_state()`))), 'someone who joined before the test started is not part of it');
const legacyAgain = await open(legacy, (await seeds(football))[0], device());
ok(!('competition' in legacyAgain), 'and is not enrolled by opening another link');

step('Placements are configurable');
await save(football, { show_on_invite: false });
{
  const toks = await seeds(football, 20);
  const outs = [];
  for (const t of toks) outs.push(await open(ANON, t, device()));
  ok(outs.every((o) => !('competition' in o)), 'invitation placement off: no leaderboard on any invitation');
  const conds = (await db.query(`select condition from public.group_competition_assignments where invitation_id in (select id from public.invitations where token = any($1))`, [toks])).rows;
  ok(conds.length === 20 && conds.some((r) => r.condition === 'competition'), 'yet every visit is still assigned and recorded, including competition, so the experiment stays valid');
}
await save(football, { show_on_invite: true, show_on_completion: false });
{
  // Find a visitor who is in the competition condition, join them, and check the completion page.
  let tok; const dv = device();
  for (let k = 0; k < 40 && !tok; k++) {
    const [t] = await seeds(football);
    if ((await open(ANON, t, dv)).competition) tok = t;
    else await db.query(`delete from public.group_competition_assignments where invitation_id = (select id from public.invitations where token = $1)`, [t]);
  }
  ok(tok, 'found a visitor in the competition condition');
  const kay = await join(tok, 'Kay K.', { dev: dv });
  ok((await db.query(`select condition from public.group_competition_assignments where participant_id = $1`, [await pid(kay)])).rows[0].condition === 'competition', 'they are in the competition condition');
  ok(!('competition' in (await one(kay, `select public.get_my_state()`))), 'completion placement off: nothing on their completion page');
  ok((await board(kay)).visible === false, 'and nothing from the leaderboard endpoint');
  await save(football, { show_on_completion: true });
  ok((await one(kay, `select public.get_my_state()`)).competition.placement === 'completion', 'turned back on: it appears');
}

step('Referral chains record spillover between conditions');
{
  const [pt] = await seeds(football);
  const parent = await join(pt, 'Pam P.');
  const parentCond = (await db.query(`select condition from public.group_competition_assignments where participant_id = $1`, [await pid(parent)])).rows[0].condition;
  const link = await invite(parent, 'Quinn Q.');
  await open(ANON, link.token, device());
  const row = await asg(link.token);
  ok(row.inviter_condition === parentCond && row.inviter_participant_id === (await pid(parent)), 'a referral’s link records the inviter and the inviter’s condition');
  ok((await asg(pt)).inviter_condition === 'seed', 'a seed link records "seed" (no inviter)');
}

step('A/B off: everyone sees it, and it is kept out of the comparison');
await save(psk, { ab_enabled: false });
const allT = (await seeds(psk, 3));
const allOpens = [];
for (const t of allT) allOpens.push(await open(ANON, t, device()));
ok(allOpens.every((o) => o.competition), 'every visitor sees the leaderboard');
ok((await db.query(`select bool_and(method = 'all' and condition = 'competition') ok from public.group_competition_assignments where invitation_id in (select id from public.invitations where token = any($1))`, [allT])).rows[0].ok, 'recorded as method "all", not as a randomized assignment');
const pskRows = (await db.query(`select count(*)::int n from public.group_competition_assignments where experiment_id = $1`, [psk])).rows[0].n;
const stats0 = await one(ADMIN, `select public.admin_group_competition_stats($1)`, [[psk]]);
ok(Object.keys(stats0.conditions).length === 0 && stats0.methods.all === pskRows && pskRows >= 3, 'analytics leaves them out by default but says how many there are');
const stats1 = await one(ADMIN, `select public.admin_group_competition_stats($1, null, null, null, 'real', false)`, [[psk]]);
ok(stats1.conditions.competition.assignments === pskRows, 'and can include them when asked');

step('Broadcast links: the shared link itself is never assigned');
{
  const [bt] = await seeds(football, 1, 'broadcast');
  const noDevice = await open(ANON, bt, null);
  ok(!('competition' in noDevice), 'a visitor with no device id is not enrolled from the shared link');
  const before = (await db.query(`select count(*)::int n from public.group_competition_assignments`)).rows[0].n;
  const dv = device();
  const a1 = await open(ANON, bt, dv);
  const a2 = await open(ANON, bt, dv);
  ok((a1.competition ? 'c' : 'n') === (a2.competition ? 'c' : 'n'), 'the same device keeps its condition on the shared link');
  const mid = (await db.query(`select count(*)::int n from public.group_competition_assignments where invitation_id is null`)).rows[0].n;
  ok(mid >= 1 && (await db.query(`select count(*)::int n from public.group_competition_assignments`)).rows[0].n === before + 1, 'one row per device, keyed by the device until they have their own copy');
  const u = await newUser();
  const own = await open(u, bt, dv);
  ok((own.competition ? 'c' : 'n') === (a1.competition ? 'c' : 'n'), 'after signing in, their own copy of the link carries the same condition');
  ok((await db.query(`select count(*)::int n from public.group_competition_assignments where invitation_id is null and device_hash is not null`)).rows[0].n === mid - 1, 'the device-keyed row is adopted by their own copy');
  const [other] = await seeds(football, 1, 'broadcast');
  ok((await board(u, bt)).visible === Boolean(a1.competition), 'the leaderboard endpoint resolves the broadcast copy for the signed-in visitor');
  ok(other !== bt, 'separate broadcast links stay separate');
}

step('Fail-open: a fault in competition code can’t break the experiment');
{
  await db.exec(`alter function public.px_gc_assign(public.invitations, text) rename to px_gc_assign_saved`);
  await db.exec(`create function public.px_gc_assign(inv public.invitations, p_device text) returns public.group_competition_assignments language plpgsql as $$ begin raise exception 'boom'; end $$`);
  const [t] = await seeds(football);
  const r = await open(ANON, t, device());
  ok(r.state === 'ok' && !('competition' in r), 'opening a link still works and returns the original response');
  const u = await newUser();
  await open(u, t, device());
  const j = await one(u, `select public.accept_invitation($1, 'Lou L.', true, false, null, 'Harvard alumnus/alumna', true)`, [t]);
  ok(['joined', 'already_participant'].includes(j.state), 'joining still works');
  await db.exec(`drop function public.px_gc_assign(public.invitations, text); alter function public.px_gc_assign_saved(public.invitations, text) rename to px_gc_assign`);
}

step('Analytics: control vs competition');
{
  const g = await newExperiment('Analytics internal', { abc: 'v1' });
  const rival = await newExperiment('Rival internal', { abc: 'v1' });
  await save(g, { group_label: 'Analytics group', competitor_ids: [rival], enabled: true, ab_enabled: true, group_size: 40 });
  await save(rival, { group_label: 'Rival group', group_size: 40 });
  const t = await seeds(g, 8);
  const devs = t.map(() => device());
  for (let i = 0; i < 8; i++) await open(ANON, t[i], devs[i]);
  for (let i = 0; i < 4; i++) await force(t[i], 'control');
  for (let i = 4; i < 8; i++) await force(t[i], 'competition');
  // Joined: t0..t2 (control), t4..t6 (competition). t3 and t7 only looked.
  const U = {};
  for (const i of [0, 1, 2, 4, 5, 6]) U[i] = await join(t[i], `Per ${'ABCDEFGH'[i]}.`, { dev: devs[i] });
  // Surveys: control c0 finished (240s), c1 started; competition p4 finished (60s), p5 finished (180s), p6 started.
  const survey = async (i, secs) => db.query(
    `insert into public.abc_responses (participant_id, experiment_id, depth, classification, fictional_name, scenario, question_order, cold, warm, started_at, completed_at)
     values ($1, $2, 1, 'alumni', 'Jane', 's', 'cold_first', $3, $4, now() - ($5 || ' seconds')::interval, ${secs === null ? 'null' : 'now()'})`,
    [await pid(U[i]), g, secs === null ? null : 3, secs === null ? null : 4, String(secs ?? 5)]);
  await survey(0, 240); await survey(1, null); await survey(4, 60); await survey(5, 180); await survey(6, null);
  for (const i of [0, 4, 5]) await complete(U[i]);
  await db.query(`insert into public.community_signups (participant_id, email) values ($1, 'a@example.com'), ($2, 'b@example.com')`, [await pid(U[0]), await pid(U[5])]);
  // Chains: control c0 invites someone who ends up in competition; competition p4 invites someone who ends up in control.
  const l1 = await invite(U[0], 'Rae R.');
  const l2 = await invite(U[4], 'Sam S.');
  await open(ANON, l1.token, device()); await force(l1.token, 'competition');
  await open(ANON, l2.token, device()); await force(l2.token, 'control');
  await join(l1.token, 'Rae R.');
  await join(l2.token, 'Sam S.');
  ok((await asg(l1.token)).inviter_condition === 'control' && (await asg(l2.token)).inviter_condition === 'competition', 'the inviter’s condition was recorded when the link was opened');

  const st = await one(ADMIN, `select public.admin_group_competition_stats($1)`, [[g]]);
  const C = st.conditions.control, P = st.conditions.competition;
  ok(C.assignments === 5 && P.assignments === 5, 'sample sizes: five assigned visitors in each condition');
  ok(C.visitors === 5 && P.visitors === 5, 'unique visitors');
  ok(C.joined === 4 && P.joined === 4, 'joined: four in each');
  ok(C.survey_started === 2 && C.survey_completed === 1 && P.survey_started === 3 && P.survey_completed === 2, 'survey started and completed per condition');
  ok(Math.round(C.mean_survey_seconds) === 240 && Math.round(P.mean_survey_seconds) === 120 && Math.round(P.median_survey_seconds) === 120, 'average and median survey time');
  ok(C.experiment_completed === 1 && P.experiment_completed === 2, 'experiment completions');
  ok(C.provided_email === 1 && P.provided_email === 1, 'participants who gave an email');
  ok(C.invitations_generated === 1 && P.invitations_generated === 1 && C.referral_conversions === 1 && P.referral_conversions === 1, 'invitations generated and successful referral conversions');
  ok(C.inviters === 1 && P.inviters === 1, 'people who made at least one invitation');
  ok(st.methods.random >= 10, 'the number of randomized assignments is reported');
  const cell = (ic, c) => st.spillover.find((x) => x.inviter_condition === ic && x.condition === c);
  ok(cell('competition', 'control').joined === 1 && cell('control', 'competition').joined === 1, 'spillover matrix: a competition inviter’s control invitee, and the reverse');
  ok(cell('seed', 'control').assigned === 4 && cell('seed', 'competition').assigned === 4, 'and seed links are their own row');

  const f1 = await one(ADMIN, `select public.admin_group_competition_stats($1, null, null, 'abc')`, [[g]]);
  ok(f1.conditions.control.assignments === 5, 'filter by experiment type: ABC V1');
  const f2 = await one(ADMIN, `select public.admin_group_competition_stats($1, null, null, 'abc_v2')`, [[g]]);
  ok(Object.keys(f2.conditions).length === 0, 'filter by experiment type: ABC V2 has none here');
  const f3 = await one(ADMIN, `select public.admin_group_competition_stats($1, now() + interval '1 day')`, [[g]]);
  ok(Object.keys(f3.conditions).length === 0, 'filter by date range');
  const f4 = await one(ADMIN, `select public.admin_group_competition_stats($1, null, null, null, 'real', true, 100)`, [[g]]);
  ok(Object.keys(f4.conditions).length === 0, 'leave out people assigned too recently to have finished');
  const f5 = await one(ADMIN, `select public.admin_group_competition_stats($1, null, null, null, 'test')`, [[g]]);
  ok(Object.keys(f5.conditions).length === 0, 'real data and test data are never mixed');
  const f6 = await one(ADMIN, `select public.admin_group_competition_stats(array[$1::uuid, $2::uuid])`, [g, football]);
  ok(f6.conditions.control.assignments > C.assignments, 'filter by group (several together)');
  const tst = await one(ADMIN, `select public.admin_group_competition_stats(null, null, null, null, 'test', false)`);
  ok(tst.data === 'test' && tst.conditions.competition.assignments >= 1, 'test groups are analysed on their own');

  step('Export: anonymized, one row per assignment');
  const ex = await one(ADMIN, `select public.admin_group_competition_export($1)`, [[g]]);
  ok(ex.length === 10, 'one row per assigned visitor, including those who never joined');
  const cols = new Set(ex.flatMap((r) => Object.keys(r)));
  ok(!['email', 'display_name', 'name', 'device_hash', 'ip_hash', 'user_id', 'token'].some((c) => cols.has(c)), 'no names, emails, device hashes, IPs, user ids or link tokens');
  ok(!/@|Per [A-H]\.|Rae R|Sam S/.test(JSON.stringify(ex)), 'no personal data anywhere in the rows');
  ok(ex.every((r) => /^[0-9a-f]{12}$/.test(r.visitor_key)), 'a pseudonymous visitor key lets repeat visitors be spotted');
  const spill = ex.filter((r) => r.possible_spillover);
  ok(spill.length >= 1 && spill.every((r) => r.condition === 'control'), 'control participants with a competition ancestor are flagged as possible spillover');
  const joined = ex.filter((r) => r.joined);
  ok(joined.length === 8 && ex.filter((r) => !r.joined).length === 2, 'joined and not-joined rows');
  ok(joined.some((r) => r.survey_seconds !== null && r.experiment_seconds !== null), 'completion times are included');
  const x2 = await one(ADMIN, `select public.admin_group_competition_export($1, null, null, null, 'real', true, 100)`, [[g]]);
  ok(x2.length === 0, 'the export follows the same filters');

  step('Erasure removes a person from the analysis');
  await one(U[6], `select public.delete_my_data()`);
  const st2 = await one(ADMIN, `select public.admin_group_competition_stats($1)`, [[g]]);
  ok(st2.conditions.competition.assignments === 4 && st2.conditions.competition.joined === 3, 'a participant who deletes their data leaves the comparison');
  ok((await db.query(`select count(*)::int n from public.group_competition_assignments where participant_id is not null and device_hash is null and experiment_id = $1`, [g])).rows[0].n === 1, 'and their device hash is cleared');
}

step('Access: tables are closed; only the intended functions are open');
{
  const u = await newUser();
  for (const t of ['group_competition_settings', 'group_competition_assignments']) {
    ok(/permission denied/.test(await err(as(u, `select * from public.${t}`))), `participants can’t read ${t}`);
    ok(/permission denied/.test(await err(as(ANON, `select * from public.${t}`))), `visitors can’t read ${t}`);
    ok(/permission denied/.test(await err(as(u, `insert into public.${t} (experiment_id) values ('${football}')`))), `participants can’t write ${t}`);
  }
  ok(/permission denied/.test(await err(as(u, `select public.px_gc_assign((select i from public.invitations i limit 1), null)`))), 'the assignment function can’t be called directly');
  ok(/permission denied/.test(await err(as(u, `select public.px_gc_board($1, null)`, [football]))), 'nor the board builder');
  ok((await one(ANON, `select public.get_group_leaderboard(null)`)).visible === false, 'a visitor with no link sees nothing');
}

console.log(`\n${passed} checks passed`);
await db.close?.();
