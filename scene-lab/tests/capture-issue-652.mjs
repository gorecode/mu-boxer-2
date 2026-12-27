// Evidence capture for #652: the Officer's chained light double on the real
// Canvas of the versus host. Real keyboard keys on this checkout's own preview
// server with the fake clock frozen; RU locale, 1366x768, full raster. The clip
// records the uninterrupted JJ from both facings; phase shots name the left
// contact, the planted right contact and the settle. A JSON ledger keeps the
// observed action sequence and health for the single, the double, the early
// double tap, the third press, the late press and the held guard.
// Usage: node tests/capture-issue-652.mjs <baseUrl> <outDir> [framesDir]
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4297/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-652-'));
const framesRoot = process.argv[4] ?? '/tmp/opencode/issue-652-frames';
mkdirSync(out, { recursive: true });
mkdirSync(framesRoot, { recursive: true });
const settings = JSON.stringify({
  version: 1, locale: 'ru', soundEnabled: false, difficulty: 'warmup',
  dev: { showHitboxes: false, combatCameraEnabled: false },
});
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const context = await browser.newContext({ locale: 'ru', viewport: { width: 1366, height: 768 } });
const page = await context.newPage();
page.on('pageerror', error => console.log('PAGEERROR', error.message));
const arena = page.locator('#arena');
const attr = async key => (await arena.getAttribute(`data-${key}`)) ?? '';
const num = async key => Number(await attr(key));
const hp = async seat => Number((await page.locator(`#${seat}-hp`).textContent())?.split('/')[0]?.trim());
const gap = async () => (await num('worker-x')) - (await num('player-x'));
const ledger = { single: null, double: null, earlyTap: null, thirdPress: null, latePress: null, guarded: null, mirrored: null };

// The shared hand alternation (#651): the script tracks which hand the next
// isolated press takes, so every staged JJ starts from the left-ready stance.
const hand = { player: 'jab', worker: 'jab' };

async function shot(name) {
  const png = await arena.evaluate(canvas => canvas.toDataURL('image/png'));
  writeFileSync(`${out}/${name}.png`, Buffer.from(png.split(',')[1], 'base64'));
  console.log('captured', name, 'player', await attr('player-action'), 'worker hp', await hp('worker'), 'player hp', await hp('player'));
}

async function frameClip(dir, index) {
  const png = await arena.evaluate(canvas => canvas.toDataURL('image/png'));
  writeFileSync(`${framesRoot}/${dir}/frame-${String(index).padStart(3, '0')}.png`, Buffer.from(png.split(',')[1], 'base64'));
}

async function tapKey(code) {
  await page.keyboard.down(code);
  await page.clock.runFor(40);
  await page.keyboard.up(code);
  await page.clock.runFor(40);
}

async function waitFor(seat, key, value, limit = 160) {
  for (let i = 0; i < limit; i++) {
    if ((await attr(`${seat}-${key}`)) === value) return;
    await page.clock.runFor(10);
  }
  throw new Error(`${seat} never reached ${key}=${value}; action ${await attr(`${seat}-action`)}`);
}

async function finishAction(seat) {
  for (let i = 0; i < 100 && (await attr(`${seat}-action`)) !== ''; i++) await page.clock.runFor(20);
  if ((await attr(`${seat}-action`)) !== '') throw new Error(`${seat} action never finished`);
}

async function waitReady(seat) {
  for (let i = 0; i < 100; i++) {
    if ((await attr(`${seat}-action`)) === '' && (await attr(`${seat}-reaction`)) === '') return;
    await page.clock.runFor(20);
  }
  throw new Error(`${seat} never went ready`);
}

/** Drains any buffered follow-up single and re-anchors the seat's next hand to the left. */
async function ensureLeftReady(seat, code) {
  await waitReady(seat);
  await page.clock.runFor(200);
  if (hand[seat] === 'jab') return;
  await tapKey(code);
  await finishAction(seat);
  await page.clock.runFor(200);
  hand[seat] = 'jab';
}

async function closeToDoubleRange(target = 278) {
  for (let i = 0; i < 120 && Math.abs(await gap()) > target; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(60);
    await page.keyboard.up('KeyD');
  }
  await page.clock.runFor(120);
  if (Math.abs(await gap()) > target + 1) throw new Error(`P1 never walked inside the double band: gap ${await gap()}`);
}

/** One press by the seat's Light key; flips the tracked alternation hand. */
async function pressLight(seat, code) {
  await tapKey(code);
  const played = hand[seat] === 'jab' ? 'lightLeft' : 'lightRight';
  hand[seat] = hand[seat] === 'jab' ? 'cross' : 'jab';
  return played;
}

/** The uninterrupted JJ clip from one seat's real Light key. */
async function captureDouble(dir, seat, code, targetSeat) {
  mkdirSync(`${framesRoot}/${dir}`, { recursive: true });
  await closeToDoubleRange();
  await ensureLeftReady(seat, code);
  const before = await hp(targetSeat);
  let index = 0;
  const frames = async count => {
    for (let i = 0; i < count; i++) {
      await page.clock.runFor(14);
      await frameClip(dir, index++);
    }
  };
  await frameClip(dir, index++);
  await page.keyboard.down(code);
  await frames(2);
  await page.keyboard.up(code);
  await frames(7);
  await page.keyboard.down(code);
  await frames(2);
  await page.keyboard.up(code);
  await frames(44);
  hand[seat] = 'jab';
  await page.clock.runFor(120);
  await shot(`${dir}-after`);
  const after = await hp(targetSeat);
  return { frames: index, before, after };
}

await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
await page.clock.install({ time: new Date('2026-12-12T09:00:00Z') });
await page.goto(`${base}/game.html?renderScale=1&lang=ru`);
await page.clock.pauseAt(new Date('2026-12-12T10:00:00Z'));
await page.locator('#versus').click();
await page.locator('#versus-mode-two').click();
await page.locator('#versus-seat-p1').click();
await page.locator('#versus-card-officer').click();
await page.locator('#versus-seat-p2').click();
await page.locator('#versus-card-officer').click();
await page.locator('#versus-ready-p1').click();
await page.locator('#versus-ready-p2').click();
for (let i = 0; i < 100 && (await attr('phase')) !== 'countdown'; i++) await page.clock.runFor(100);
await page.clock.runFor(3600);
await arena.focus();

// One press: the single left, and the settle back to the advanced stance.
await closeToDoubleRange();
const singleBefore = await hp('worker');
await pressLight('player', 'KeyJ');
await waitFor('player', 'action', 'lightLeft');
await page.clock.runFor(60);
await shot('versus-p1-left-contact');
await finishAction('player');
ledger.single = { before: singleBefore, after: await hp('worker'), actions: ['lightLeft'] };
await page.clock.runFor(300);

// The JJ double from the right-facing seat, with its phase shots.
await ensureLeftReady('player', 'KeyJ');
await closeToDoubleRange();
const beforeDouble = await hp('worker');
await pressLight('player', 'KeyJ');
await waitFor('player', 'action', 'lightLeft');
await page.clock.runFor(50);
await shot('double-p1-left-contact');
await pressLight('player', 'KeyJ');
await waitFor('player', 'action', 'lightRight');
await page.clock.runFor(50);
await shot('double-p1-right-contact');
await finishAction('player');
ledger.double = { before: beforeDouble, after: await hp('worker'), actions: ['lightLeft', 'lightRight'] };
await page.clock.runFor(300);

// The mirrored left-facing seat plays the same JJ from its own keys.
await ensureLeftReady('worker', 'Numpad7');
await closeToDoubleRange();
const mirroredBefore = await hp('player');
await pressLight('worker', 'Numpad7');
await waitFor('worker', 'action', 'lightLeft');
await page.clock.runFor(50);
await pressLight('worker', 'Numpad7');
await waitFor('worker', 'action', 'lightRight');
await page.clock.runFor(60);
await shot('double-p2-right-contact');
await finishAction('worker');
ledger.mirrored = { before: mirroredBefore, after: await hp('player'), actions: ['lightLeft', 'lightRight'] };

// An early double tap: both presses land before the left starts.
await ensureLeftReady('player', 'KeyJ');
await closeToDoubleRange();
const earlyBefore = await hp('worker');
await pressLight('player', 'KeyJ');
await pressLight('player', 'KeyJ');
await waitFor('player', 'action', 'lightLeft');
await waitFor('player', 'action', 'lightRight');
await finishAction('player');
hand.player = 'jab';
ledger.earlyTap = { before: earlyBefore, after: await hp('worker'), actions: ['lightLeft', 'lightRight'] };

// A third press cannot extend the pair beyond two linked contacts; the extra
// press may still open a fresh standalone single, which the drain absorbs.
await ensureLeftReady('player', 'KeyJ');
await closeToDoubleRange();
const thirdBefore = await hp('worker');
await pressLight('player', 'KeyJ');
await waitFor('player', 'action', 'lightLeft');
await pressLight('player', 'KeyJ');
await waitFor('player', 'action', 'lightRight');
await pressLight('player', 'KeyJ');
await finishAction('player');
hand.player = 'jab';
await waitReady('player');
await page.clock.runFor(400);
ledger.thirdPress = { before: thirdBefore, after: await hp('worker'), linked: ['lightLeft', 'lightRight'], note: 'the third press never extends the pair; a buffered fresh single may follow it' };
await shot('double-p1-third-press');

// A late press after recovery: a fresh standalone single, not the link.
await ensureLeftReady('player', 'KeyJ');
await closeToDoubleRange();
const lateBefore = await hp('worker');
await pressLight('player', 'KeyJ');
await waitFor('player', 'action', 'lightLeft');
await finishAction('player');
const lateMid = await hp('worker');
await page.clock.runFor(120);
await pressLight('player', 'KeyJ');
await waitFor('player', 'action', 'lightRight');
await finishAction('player');
hand.player = 'jab';
ledger.latePress = { before: lateBefore, mid: lateMid, after: await hp('worker'), actions: ['lightLeft', 'lightRight'], link: 'none: the second press came after recovery' };
await page.clock.runFor(300);

// A held guard stops the left and the link never deals damage.
await ensureLeftReady('player', 'KeyJ');
await closeToDoubleRange();
await page.keyboard.down('Numpad5');
await page.clock.runFor(120);
const guardedBefore = await hp('worker');
await pressLight('player', 'KeyJ');
await waitFor('player', 'action', 'lightLeft');
await pressLight('player', 'KeyJ');
await finishAction('player');
hand.player = 'jab';
await page.clock.runFor(300);
ledger.guarded = { before: guardedBefore, after: await hp('worker'), actions: ['lightLeft'], link: 'none: a held guard takes no damage and the queued right dies' };
await shot('double-p1-guarded');
await page.keyboard.up('Numpad5');
await page.clock.runFor(100);

// The uninterrupted JJ clips from both facings.
const p1 = await captureDouble('p1', 'player', 'KeyJ', 'worker');
await waitReady('worker');
const p2 = await captureDouble('p2', 'worker', 'Numpad7', 'player');

writeFileSync(`${out}/evidence.json`, JSON.stringify({ ...ledger, clips: { p1: p1.frames, p2: p2.frames } }, null, 1) + '\n');
await context.close();
await browser.close();
console.log('light double evidence written to', out, 'frames', framesRoot);
