// Local preview of The Pipeline Challenge. NOT part of the site; nothing here is deployed.
//
// Serves landing/ and stands in for Supabase with an in-memory Postgres (PGlite) that has every real
// migration applied, including 023. Its data is FICTIONAL and exists only inside this process.
//
//   node landing/tools/challenge-preview-server.mjs [--mode=data|empty|error|slow] [--port=4190]
//
//   data   fictional communities, so the leaderboard has something to show
//   empty  the real function with an empty allowlist (what production shows until communities are approved)
//   error  the endpoint fails (500), to see the unavailable state
//   slow   answers after 3 seconds, to see the loading state
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const landing = path.resolve(here, '..');
const exp = path.resolve(landing, '../experiment');
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const mode = args.mode ?? 'data';
const port = Number(args.port ?? 4190);

const require = createRequire(path.join(exp, 'package.json'));
const { PGlite } = await import(pathToFileURL(require.resolve('@electric-sql/pglite')).href);
const db = new PGlite();
const read = (f) => fs.readFileSync(path.join(exp, f), 'utf8');
await db.exec(read('test/local-supabase-shim.sql'));
for (const f of fs.readdirSync(path.join(exp, 'supabase/migrations')).filter((x) => x.endsWith('.sql')).sort()) {
  if (!f.startsWith('023_')) await db.exec(read(`supabase/migrations/${f}`));
}

const uid = () => crypto.randomUUID();
const ids = {};
async function community(name) {
  ids[name] = (await db.query(`insert into public.experiments (name, community_name, invites_per_participant, categories, status, is_test)
    values ($1, $1, 2, '[]', 'active', false) returning id`, [name])).rows[0].id;
}
async function member(e, { done = true, parent = null, inv = null } = {}) {
  const u = uid();
  await db.query(`insert into auth.users (id, email) values ($1, $2)`, [u, `${u}@fictional.invalid`]);
  return (await db.query(`insert into public.participants (user_id, email, display_name, parent_id, invitation_id, depth, method, experiment_id, completed_at)
    values ($1, $2, 'Fictional P.', $3, $4, 1, 'A', $5, $6) returning id`, [u, `${u}@fictional.invalid`, parent, inv, e, done ? new Date() : null])).rows[0].id;
}
async function invite(e, sender, opened) {
  return (await db.query(`insert into public.invitations (token, experiment_id, sender_id, kind, status, opened_at)
    values ($1, $2, $3, 'standard', $4, $5) returning id`, [crypto.randomUUID(), e, sender, opened ? 'opened' : 'created', opened ? new Date() : null])).rows[0].id;
}
async function referral(e, sender) {
  const inv = await invite(e, sender, true);
  const p = await member(e, { parent: sender, inv });
  await db.query(`update public.invitations set status = 'accepted', accepted_by = $2, accepted_at = now() where id = $1`, [inv, p]);
}
async function abc(p, e) {
  await db.query(`insert into public.abc_responses (participant_id, experiment_id, depth, classification, fictional_name, scenario, question_order, completed_at)
    values ($1, $2, 1, 'x', 'Jane', 's', 'cold_first', now())`, [p, e]);
}

if (mode !== 'empty') {
  // FICTIONAL data: four communities of different sizes and activity, one too small to show numbers.
  for (const n of ['Alpha Society', 'Beta Club', 'Gamma Network', 'Delta Team']) await community(n);
  const plan = { 'Alpha Society': [14, 9, 6], 'Beta Club': [9, 3, 2], 'Gamma Network': [5, 2, 1], 'Delta Team': [1, 0, 0] };
  for (const [n, [members, opens, refs]] of Object.entries(plan)) {
    const ms = [];
    for (let i = 0; i < members; i++) ms.push(await member(ids[n], { done: i % 5 !== 4 }));
    for (let i = 0; i < Math.min(opens, ms.length); i++) await invite(ids[n], ms[i], true);
    for (let i = 0; i < refs; i++) await referral(ids[n], ms[i]);
    for (let i = 0; i < Math.floor(members / 2); i++) await abc(ms[i], ids[n]);
  }
  const sql = read('supabase/migrations/023_pipeline_challenge.sql').replace(/v_allowed uuid\[\] := array\[\]::uuid\[\];/,
    `v_allowed uuid[] := array[${Object.values(ids).map((i) => `'${i}'`).join(',')}]::uuid[];`);
  await db.exec(sql);
} else {
  await db.exec(read('supabase/migrations/023_pipeline_challenge.sql'));   // shipped, empty allowlist
}
console.log(`LOCAL PREVIEW (${mode}) on http://127.0.0.1:${port}/ with fictional data in memory only`);

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }

  if (url.pathname === '/rest/v1/rpc/pipeline_challenge_leaderboard' && req.method === 'POST') {
    if (mode === 'error') { res.writeHead(500, { ...cors, 'content-type': 'application/json' }); return res.end('{"message":"boom"}'); }
    if (mode === 'slow') await new Promise((r) => setTimeout(r, 3000));
    const rows = await db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claims', '{"role":"anon"}', true)`);
      await tx.query(`set local role anon`);
      return (await tx.query(`select public.pipeline_challenge_leaderboard() as r`)).rows;
    });
    res.writeHead(200, { ...cors, 'content-type': 'application/json' });
    return res.end(JSON.stringify(rows[0].r));
  }
  if (url.pathname === '/rest/v1/landing_waitlist') { res.writeHead(201, cors); return res.end(); }   // stand-in; the real flow is untouched

  if (url.pathname === '/config.js') {   // point the page at this server instead of Supabase
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(`window.PIPELINE_LANDING_CONFIG = { supabaseUrl: 'http://127.0.0.1:${port}', supabaseKey: 'preview-key' };`);
  }
  const rel = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
  const file = path.join(landing, rel);
  if (!file.startsWith(landing) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
server.listen(port, '127.0.0.1');
