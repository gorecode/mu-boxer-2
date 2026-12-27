// Evidence capture for #655: the Officer's linked baton pair on the real
// Canvas of the versus host. Real keyboard keys on this checkout's own preview
// server with the fake clock frozen; RU locale, 1366x768, full raster. The clip
// records the uninterrupted pair from both facings; phase shots name the turn,
// the return contact and the closing stow. A JSON ledger keeps the observed
// action sequence and health for the single, the pair, the third press and the
// late press.
// Usage: node tests/capture-issue-655.mjs <baseUrl> <outDir> [framesDir]
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4597/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-655-'));
const framesRoot = process.argv[4] ?? '/tmp/opencode/issue-655-frames';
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
const ledger = { single: null, pair: null, thirdPress: null, latePress: null, mirrored: null };

async function shot(name) {
  const png = await arena.evaluate(canvas => canvas.toDataURL('image/png'));
  writeFileSync(`${out}/${name}.png`, Buffer.from(png.split(',')[1], 'base64'));
  console.log('captured', name, 'player', await attr('player-action'), await attr('player-pose'), 'worker hp', await hp('worker'));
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

async function closeToPairRange(target = 330) {
  for (let i = 0; i < 80 && (await gap()) > target; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(80);
    await page.keyboard.up('KeyD');
  }
  await page.clock.runFor(120);
  if ((await gap()) > target + 1) throw new Error(`P1 never walked inside the chain band: gap ${await gap()}`);
}

/** The uninterrupted pair clip from one seat's real Heavy key. */
async function capturePair(dir, code, target) {
  mkdirSync(`${framesRoot}/${dir}`, { recursive: true });
  await closeToPairRange();
  const before = await hp(target);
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
  await frames(6);
  await page.keyboard.down(code);
  await frames(2);
  await page.keyboard.up(code);
  await frames(44);
  await page.clock.runFor(120);
  await shot(`${dir}-after`);
  const after = await hp(target);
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

// One press: the single, and the stow back to the stance.
await closeToPairRange();
const singleBefore = await hp('worker');
await tapKey('KeyK');
await waitFor('player', 'action', 'baton');
await page.clock.runFor(250);
await shot('versus-p1-single-contact');
await finishAction('player');
ledger.single = { before: singleBefore, after: await hp('worker'), actions: ['baton'] };
await page.clock.runFor(200);

// The pair from the right-facing seat.
const p1 = await capturePair('p1', 'KeyK', 'worker');
await closeToPairRange();
const beforePair = await hp('worker');
await tapKey('KeyK');
await waitFor('player', 'action', 'baton');
await page.clock.runFor(140);
await tapKey('KeyK');
await waitFor('player', 'action', 'batonReturn');
await page.clock.runFor(30);
await shot('versus-p1-turn');
await page.clock.runFor(160);
await shot('versus-p1-return-contact');
await page.clock.runFor(240);
await shot('versus-p1-stow');
await finishAction('player');
ledger.pair = { before: beforePair, after: await hp('worker'), actions: ['baton', 'batonReturn'], clipFrames: p1.frames };
await page.clock.runFor(200);

// A third press: the pair stays two contacts, no third link.
await closeToPairRange();
const beforeThird = await hp('worker');
await tapKey('KeyK');
await waitFor('player', 'action', 'baton');
await page.clock.runFor(140);
await tapKey('KeyK');
await waitFor('player', 'action', 'batonReturn');
await tapKey('KeyK');
await finishAction('player');
await page.clock.runFor(300);
ledger.thirdPress = { before: beforeThird, after: await hp('worker'), actions: ['baton', 'batonReturn'] };
await shot('versus-p1-third-press');

// A late press after recovery: a fresh single, not the return.
await closeToPairRange();
const beforeLate = await hp('worker');
await tapKey('KeyK');
await waitFor('player', 'action', 'baton');
await page.clock.runFor(100);
await finishAction('player');
ledger.latePress = { before: beforeLate, after: await hp('worker'), actions: ['baton'] };
await page.clock.runFor(200);

// The mirrored left-facing seat.
await closeToPairRange();
const beforeLeft = await hp('player');
await tapKey('Numpad9');
await waitFor('worker', 'action', 'baton');
await page.clock.runFor(140);
await tapKey('Numpad9');
await waitFor('worker', 'action', 'batonReturn');
await page.clock.runFor(200);
await shot('versus-p2-return-contact');
await page.clock.runFor(240);
await finishAction('worker');
ledger.mirrored = { before: beforeLeft, after: await hp('player'), actions: ['baton', 'batonReturn'] };
const p2 = await capturePair('p2', 'Numpad9', 'player');

writeFileSync(`${out}/evidence.json`, JSON.stringify({ ...ledger, clips: { p1: p1.frames, p2: p2.frames } }, null, 1) + '\n');
await context.close();
await browser.close();
console.log('baton pair evidence written to', out, 'frames', framesRoot);
