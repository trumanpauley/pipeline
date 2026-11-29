// Karma maths and ranking for The Pipeline Challenge. Run: node landing/test/challenge-core.test.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const config = require('../challenge-config.js');
const { karmaOf, buildBoard } = require('../challenge.js');
let n = 0;
const ok = (c, m) => { if (!c) throw new Error('FAIL: ' + m); n++; console.log('  ok  ' + m); };
const w = config.weights;

ok(w.completed_response.points === 10 && w.invitation_opened.points === 2 && w.referral_completed.points === 15 && w.abc_completed.points === 5, 'weights are +10 / +2 / +15 / +5');
ok(w.waitlist_signup.points === 5 && w.waitlist_signup.enabled === false, 'waitlist is defined at +5 but switched off');
const c = { completed_responses: 3, invitations_opened: 4, referrals_completed: 2, abc_completed: 1, waitlist_signups: 50 };
ok(karmaOf(c, w) === 3 * 10 + 4 * 2 + 2 * 15 + 1 * 5, 'karma = counts × weights, waitlist ignored while disabled');
const on = JSON.parse(JSON.stringify(w)); on.waitlist_signup.enabled = true;
ok(karmaOf(c, on) === karmaOf(c, w) + 250, 'switching waitlist on adds +5 each with no other change');
ok(karmaOf({ completed_responses: -5, invitations_opened: 'x', referrals_completed: null }, w) === 0, 'bad or negative counts add nothing');

const feed = { communities: [
  { name: 'A', hidden: false, contributors: 10, completed_responses: 10, invitations_opened: 0, referrals_completed: 0, abc_completed: 0, waitlist_signups: 0 },
  { name: 'B', hidden: false, contributors: 2, completed_responses: 4, invitations_opened: 0, referrals_completed: 0, abc_completed: 0, waitlist_signups: 0 },
  { name: 'C', hidden: false, contributors: 4, completed_responses: 4, invitations_opened: 0, referrals_completed: 0, abc_completed: 0, waitlist_signups: 0 },
  { name: 'Small', hidden: true } ] };
let t = buildBoard(feed, config, 'total');
ok(t.rows.map((r) => r.name).join() === 'A,C,B' && t.rows[0].karma === 100, 'ranked by total karma; A leads');
ok(t.rows[1].rank === 2 && t.rows[2].rank === 2, 'equal scores share a rank (B and C tie for 2nd)');
ok(t.rows[1].name === 'C', 'ties are ordered by contributors (then name), not at random');
ok(t.warming.join() === 'Small' && !t.rows.some((r) => r.name === 'Small'), 'hidden communities are listed apart, unranked');
let p = buildBoard(feed, config, 'per');
ok(p.rows.map((r) => r.name).join() === 'B,A,C', 'per-contributor ranking favours engagement over size (small B leads)');
ok(p.rows[0].share === 1 && p.rows[1].share < 1, 'bars are relative to the leader');
ok(buildBoard({ communities: [] }, config, 'total').rows.length === 0 && buildBoard(null, config, 'total').rows.length === 0, 'empty or missing data gives an empty board');
ok(buildBoard({ communities: [{ name: 'Z', hidden: false, contributors: 0 }] }, config, 'per').rows[0].per === 0, 'zero contributors never divides by zero');
console.log(`\n${n} checks passed`);
