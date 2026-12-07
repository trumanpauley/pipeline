// End-to-end journey through the synthetic SQL preview (the real V1 migrations in PGlite), in Chromium.
// Three synthetic identities in one browser: requester → two go-betweens → target → settlement.
// Usage: npm run build:preview && npx vite preview --port 5191 &  then  node e2e/preview-journey.mjs
//   W=390 H=844 TAG=mobile node e2e/preview-journey.mjs        SHOTS=dir to save screenshots
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const SHOTS = process.env.SHOTS;
const BASE = process.env.BASE || 'http://localhost:5191';
const W = +process.env.W || 1440, H = +process.env.H || 900, tag = process.env.TAG || 'desktop';
const log=(...a)=>console.log(...a);
(async () => {
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 })).newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type()==='error' && errs.push(m.text()));
  const shot = (n) => SHOTS ? p.screenshot({ path: `${SHOTS}/${tag}-${n}.jpg`, type: 'jpeg', quality: 80 }) : null;
  const chip = async () => (await p.innerText('header')).replace(/\n/g,' ');
  // The karma chip is the last number in the header (the bell's unread count comes first).
  const balance = async () => +((await chip()).match(/(\d+)\D*$/)?.[1] ?? NaN);
  const openFirst = async () => { if (W < 1024 && !(await p.$(".sheet-backdrop"))) { const row = await p.$('main button:has-text("→"), main a:has-text("→"), main button:has-text("would like"), main [role="option"]'); if (row) { await row.click(); await p.waitForTimeout(1200); } } };
  const actAs = async (name) => {
    await p.click('.local-notice-tools'); await p.waitForSelector('#devpanel-q');
    await p.fill('#devpanel-q', name); await p.waitForTimeout(900);
    await p.click(`[aria-label="Synthetic preview controls"] li button >> nth=0`);
    await p.waitForTimeout(1800);
    const c = await p.$('[aria-label="Close preview controls"]'); if (c) await c.click();
  };
  const main = async () => (await p.innerText('main')).replace(/\n+/g,' | ');
  await p.goto(BASE + '/login'); await p.waitForSelector('.actas-row', {timeout: 90000});
  await shot('01-signin');
  await p.fill('.actas input', 'Ada Fairbanks'); await p.waitForTimeout(800);
  await p.click('.actas-row >> nth=0'); await p.waitForURL(/\/app/); await p.waitForTimeout(1500);
  const before = await balance(); log('Ada before:', before);
  await p.fill('input[placeholder^="Search"]:visible', 'Partnerships'); await p.waitForTimeout(1500); await shot('02-search');
  await p.goto(BASE + '/app/p/arlo-ostrova'); await p.waitForTimeout(3500); await shot('03-routes');
  await p.click('button:has-text("for an intro")'); await p.waitForTimeout(1000);
  const personal = await p.$('text=Your karma'); if (personal) await personal.click();
  await shot('04-composer');
  await p.click('button:has-text("Send request")'); await p.waitForTimeout(2500); await shot('05-sent');
  const held = await balance(); log('Ada after hold:', held); assert.equal(before - held, 50, 'two go-betweens: 50 karma held');
  for (const who of ['Jun Rahimi', 'Pax']) {
    await actAs(who); await p.goto(BASE + '/app/intros'); await p.waitForTimeout(2500);
    await openFirst();
    if (who !== 'Pax') await shot('06-gobetween');
    const btn = await p.$('button:has-text("Pass it on"), button:has-text("Introduce")');
    log(who, 'button:', btn && await btn.innerText());
    assert.ok(btn, `${who} can act on the request`);
    await btn.click(); await p.waitForTimeout(2000);
  }
  await actAs('Arlo Ostrova'); await p.goto(BASE + '/app/intros'); await p.waitForTimeout(2500);
  await openFirst();
  await shot('07-target');
  let btn = await p.$('button:has-text("Happy to be introduced")'); assert.ok(btn, 'target can accept'); { await btn.click(); await p.waitForTimeout(2000); }
  await openFirst();
  btn = await p.$("button.btn-primary:has-text(\"been introduced\")");
  assert.ok(btn, 'target can confirm'); { await btn.click(); await p.waitForTimeout(2500); }
  await shot('08-confirmed');
  await actAs('Jun Rahimi'); await p.goto(BASE + '/app/you'); await p.waitForTimeout(2000);
  const jun = await balance(); log('Jun balance after settlement:', jun); assert.equal(jun, 150, 'Jun (seed balance 125) was paid 25');
  await actAs('Ada Fairbanks'); await p.goto(BASE + '/app/intros'); await p.waitForTimeout(1500);
  const sent = await p.$('button:has-text("Sent"), [role="tab"]:has-text("Sent")'); if (sent) await sent.click(); await p.waitForTimeout(1500);
  await shot('09-ada-sent');
  assert.equal(await balance(), held, 'requester balance unchanged by settlement'); assert.match(await main(), /Introduced/);
  await p.goto(BASE + '/app/you'); await p.waitForTimeout(1500); await shot('10-you');
  await p.click('.local-notice-tools'); await p.waitForSelector('#devpanel-q');
  await p.click('button:has-text("Check ledger")'); await p.waitForTimeout(1500);
  const ledger = await p.innerText('[aria-label="Synthetic preview controls"] [role="status"]'); log(ledger); assert.match(ledger, /all \d+ checks pass/);
  await shot('11-devpanel');
  assert.deepEqual(errs, [], 'no console or page errors'); log(`✓ preview journey passed (${tag})`); await b.close();
})();
