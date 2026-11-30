// The karma acknowledgment at the end of the experiment: the maths, and that it matches the website.
// Usage: npm run test:karma-ack
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const ts = require('typescript');
const src = fs.readFileSync(path.join(root, 'src/lib/karma.ts'), 'utf8');
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const mod = { exports: {} };
new Function('module', 'exports', 'require', js)(mod, mod.exports, require);
const { myKarma, karmaProgress, communityLabel, KARMA_WEIGHTS, MAX_OPENED_COUNTED } = mod.exports;

let n = 0;
const ok = (c, m) => { if (!c) throw new Error('FAIL: ' + m); n++; console.log('  ok  ' + m); };

// ── Same numbers as the public website ──
const landing = require(path.join(root, '../landing/challenge-config.js')).weights;
ok(KARMA_WEIGHTS.completed_response === landing.completed_response.points, 'completed response matches the website');
ok(KARMA_WEIGHTS.invitation_opened === landing.invitation_opened.points, 'invitation opened matches the website');
ok(KARMA_WEIGHTS.referral_completed === landing.referral_completed.points, 'referral matches the website');
ok(KARMA_WEIGHTS.abc_completed === landing.abc_completed.points, 'ABC matches the website');
ok(MAX_OPENED_COUNTED === 10, 'opened-invitation cap matches the database function (10)');

const done = (extra = {}) => ({ participant: { reveal_level: 2 }, experiment: { name: 'Harvard Baseball', community_name: null, is_default: false }, invitations: [], ...extra });

console.log('\nNothing before the experiment is finished');
ok(myKarma(null) === null && myKarma(undefined) === null, 'no state → nothing');
ok(myKarma({ participant: null }) === null, 'not a participant → nothing');
ok(myKarma({ participant: { reveal_level: 0 } }) === null && myKarma({ participant: { reveal_level: 1 } }) === null, 'before the second unlock → nothing');
ok(myKarma({ participant: {} }) === null && myKarma({ participant: { reveal_level: '2' } }) === null, 'malformed state → nothing, no crash');

console.log('\nOnly actions that happened');
ok(myKarma(done()).total === 10, 'finished, no ABC, no opened links → +10');
ok(myKarma(done({ abc: { eligible: true, completed: false } })).total === 10, 'ABC offered but not finished → no +5');
ok(myKarma(done({ abc: { eligible: true, completed: true } })).total === 15, 'ABC finished → +5');
ok(myKarma(done({ invitations: [{ id: 'a', opened_at: null, status: 'created' }, { id: 'b', opened_at: null, status: 'created' }] })).total === 10, 'links made or shared but not opened earn nothing');
ok(myKarma(done({ invitations: [{ id: 'a', opened_at: 'x' }, { id: 'b', opened_at: null }] })).total === 12, 'one opened link → +2');
ok(myKarma(done({ invitations: [{ id: 'a', opened_at: 'x', open_count: 9 }] })).total === 12, 'opened many times still counts once');
ok(myKarma(done({ invitations: [{ id: 'a', opened_at: 'x' }, { id: 'a', opened_at: 'x' }] })).total === 12, 'the same link listed twice counts once');
ok(myKarma(done({ additional: { recent: [{ id: 'c', status: 'opened' }, { id: 'd', status: 'accepted' }, { id: 'e', status: 'created' }, { id: 'f', status: 'revoked' }] } })).total === 14, 'extra links count when opened or accepted, not when only created or revoked');
const many = Array.from({ length: 15 }, (_, i) => ({ id: 'i' + i, opened_at: 'x' }));
ok(myKarma(done({ invitations: many })).total === 10 + 10 * 2, 'opened links are capped at 10');
ok(myKarma(done({ abc: { completed: true }, invitations: [{ id: 'a', opened_at: 'x' }, { id: 'b', opened_at: 'x' }] })).total === 10 + 5 + 4, 'actions add up: 10 + 5 + 2×2');

console.log('\nReferral karma is not guessed');
ok(myKarma(done()).partial === true && myKarma(done()).referralsCompleted === null, 'flagged as not including referrals');
ok(myKarma(done(), 2).total === 10 + 30 && myKarma(done(), 2).partial === false, 'when a verified referral count is supplied: +15 each');
ok(myKarma(done(), -3).total === 10 && myKarma(done(), 0).total === 10, 'negative or zero referrals add nothing');
ok(myKarma(done({ participant: { reveal_level: 2 }, branch: [{ k: 1, p: null, g: 1, label: 'A' }, { k: 2, p: 1, g: 2, label: 'B' }] })).total === 10, 'people in your branch are NOT counted as referral karma');

console.log('\nBefore finishing: karma is waiting, never earned');
ok(karmaProgress({ participant: { reveal_level: 0 } }).linksNeeded === 2 && karmaProgress({ participant: { reveal_level: 1 } }).linksNeeded === 1, 'two links needed, then one');
ok(karmaProgress({ participant: { reveal_level: 0 } }).reward === 10, 'reward is the completed-response weight');
ok(karmaProgress({ participant: { reveal_level: 2 } }) === null && karmaProgress(null) === null && karmaProgress({ participant: {} }) === null, 'nothing once finished, or on bad state');
ok(myKarma({ participant: { reveal_level: 1 } }) === null, 'waiting karma is never reported as earned');

console.log('\nMore karma to earn: real rules only');
const { karmaMore } = mod.exports;
const k0 = (st) => karmaMore(st, myKarma(st));
ok(karmaMore(null, null) === null && karmaMore({ participant: { reveal_level: 1 } }, myKarma({ participant: { reveal_level: 1 } })) === null, 'nothing "more to earn" before finishing');
ok(k0(done({ abc: { eligible: true, completed: false } })).moreQuestions === KARMA_WEIGHTS.abc_completed, 'extra questions offered → their real weight (+5), not a made-up amount');
ok(k0(done({ abc: { eligible: true, completed: true } })).moreQuestions === null, 'extra questions already answered → row hidden');
ok(k0(done({ abc: { eligible: false, completed: false } })).moreQuestions === null && k0(done()).moreQuestions === null, 'extra questions not offered for this variant → row hidden');
ok(k0(done()).perOpenedInvite === KARMA_WEIGHTS.invitation_opened, 'opened invitations → +2 each');
ok(k0(done({ invitations: many })).perOpenedInvite === null, 'opened-invitation cap reached → row hidden');
ok(k0(done()).perReferral === KARMA_WEIGHTS.referral_completed, 'referral row uses the real weight');

console.log('\nCommunity name');
ok(communityLabel({ experiment: { community_name: ' Harvard Baseball ', name: 'x' } }) === 'Harvard Baseball', 'uses the community name');
ok(communityLabel({ experiment: { community_name: null, name: 'Harvard Baseball', is_default: false } }) === 'Harvard Baseball', 'falls back to the experiment name, as the leaderboard does');
ok(communityLabel({ experiment: { community_name: null, name: 'The Pipeline Experiment', is_default: true } }) === null, 'the default experiment names no community');
ok(communityLabel({}) === null && communityLabel(null) === null, 'no experiment → no name');
ok(!/Harvard|PSK|Owl|Fly/.test(fs.readFileSync(path.join(root, 'src/components/KarmaAcknowledgement.tsx'), 'utf8')), 'no community name is hard-coded in the component');
ok(!/\+15/.test(fs.readFileSync(path.join(root, 'src/components/KarmaAcknowledgement.tsx'), 'utf8')), 'no karma amount is hard-coded in the component');

console.log('\nCard wording and links');
const comp = fs.readFileSync(path.join(root, 'src/components/KarmaAcknowledgement.tsx'), 'utf8');
ok(!/ABC/i.test(comp.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), 'the participant-facing card never says "ABC"');
ok(/target="_blank"/.test(comp) && /rel="noopener noreferrer"/.test(comp), 'the Challenge link opens in a new tab, safely');
ok(/Karma Earned/.test(comp) && /karma-progress/.test(comp) && !/Karma waiting/i.test(comp), 'earned wording only on the finished card; the pending card never says earned');
const pending = comp.slice(comp.indexOf('export function KarmaProgressCard'));
ok(!/Earned/.test(pending), 'the pending card never claims karma is earned');
const code = comp.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
ok((code.match(/your Pipeline/g) ?? []).length === 4, '"your Pipeline" appears only as the fallback when a group has no name (helper, two bold-name lines and the summary), never as the default wording');
ok(/How does \$\{who\} rank\?/.test(code) && /Keep strengthening \$\{who\}/.test(code) && /Grow \$\{who\}/.test(code), 'rank title, "keep strengthening" and the pending headline all name the group');
ok(/variant="completion"/.test(fs.readFileSync(path.join(root, 'src/components/Completion.tsx'), 'utf8')), 'the completion screen shows the Challenge link');

console.log('\nInvitation karma (+2 only when a link was really opened)');
const { inviteKarma } = mod.exports;
const inv = (o) => ({ participant: { reveal_level: 0 }, max_invites: 2, invitations: o });
ok(inviteKarma(inv([])).earned === 0 && inviteKarma(inv([])).potential === 4, 'no invitations yet → nothing earned, up to +4 possible');
ok(inviteKarma(inv([{ id: 'a', shared_at: 'x', opened_at: null, status: 'created' }, { id: 'b', shared_at: 'x', opened_at: null, status: 'created' }])).earned === 0, 'shared or copied but not opened → nothing earned');
ok(inviteKarma(inv([{ id: 'a', opened_at: 'x' }, { id: 'b', opened_at: null }])).earned === 2 && inviteKarma(inv([{ id: 'a', opened_at: 'x' }, { id: 'b', opened_at: null }])).potential === 2, 'one opened → +2 earned, +2 still possible');
ok(inviteKarma(inv([{ id: 'a', opened_at: 'x' }, { id: 'b', opened_at: 'y' }])).earned === 4 && inviteKarma(inv([{ id: 'a', opened_at: 'x' }, { id: 'b', opened_at: 'y' }])).potential === 0, 'both opened → +4 earned, none left');
ok(inviteKarma(inv([{ id: 'a', opened_at: 'x', open_count: 9 }])).earned === 2, 'opened many times still counts once');
ok(inviteKarma(inv([{ id: 'a', opened_at: 'x' }, { id: 'a', opened_at: 'x' }])).earned === 2, 'the same invitation listed twice counts once');
ok(inviteKarma(null).earned === 0 && inviteKarma(undefined).potential === 4, 'missing state never invents karma');
const sum = comp.slice(comp.indexOf('export function KarmaSummary'));
const pend = sum.slice(sum.indexOf('is-pending'));
ok(/ready to add/.test(pend) && !/Karma<\/b> earned/.test(pend), 'the compact pending line says "ready to add", never earned');
ok(/Karma<\/b> earned/.test(sum) && /\{karma\.total\}/.test(sum), 'earned wording only when the participant has finished');
const homeSrc = fs.readFileSync(path.join(root, 'src/pages/HomePage.tsx'), 'utf8') + fs.readFileSync(path.join(root, 'src/components/Invitations.tsx'), 'utf8');
ok(!/Unlock|Our name|Our mission|Karma to earn|RevealOverlay/.test(homeSrc), 'the invitation screen has no unlock or secrecy wording');

console.log('\nRead-only');
const files = ['src/lib/karma.ts', 'src/components/KarmaAcknowledgement.tsx'].map((f) => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
ok(!/\brpc\(|\bapi\.|fetch\(|supabase|localStorage|sessionStorage/.test(files), 'the acknowledgment makes no requests and stores nothing');

console.log(`\n${n} checks passed`);
