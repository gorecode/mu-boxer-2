// Evidence capture for #654: the approved baton single on the real Canvas of
// the versus host, from both facings, with a held guard and a whiff, plus a
// short clip of the uninterrupted right-facing strike. Real keyboard keys on
// this checkout's own preview server with the fake clock frozen; RU locale,
// 1366x768, full raster.
// Usage: node tests/capture-issue-654.mjs <baseUrl> <outDir> [framesDir]
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4492/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-654-'));
const frames = process.argv[4] ?? '/tmp/opencode/issue-654-frames';
mkdirSync(out, { recursive: true });
mkdirSync(frames, { recursive: true });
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

async function shot(name) {
  const png = await arena.evaluate(canvas => canvas.toDataURL('image/png'));
  writeFileSync(`${out}/${name}.png`, Buffer.from(png.split(',')[1], 'base64'));
  console.log('captured', name, 'player', await attr('player-action'), await attr('player-cel'), 'worker hp', await hp('worker'));
}

async function frameClip(index) {
  const png = await arena.evaluate(canvas => canvas.toDataURL('image/png'));
  writeFileSync(`${frames}/frame-${String(index).padStart(3, '0')}.png`, Buffer.from(png.split(',')[1], 'base64'));
}

async function tapKey(code) {
  await page.keyboard.down(code);
  await page.clock.runFor(40);
  await page.keyboard.up(code);
  await page.clock.runFor(40);
}

async function waitFor(seat, key, value) {
  for (let i = 0; i < 120; i++) {
    if ((await attr(`${seat}-${key}`)) === value) return;
    await page.clock.runFor(10);
  }
  throw new Error(`${seat} never reached ${key}=${value}`);
}

async function finishAction(seat) {
  for (let i = 0; i < 60 && (await attr(`${seat}-action`)) !== ''; i++) await page.clock.runFor(20);
  if ((await attr(`${seat}-action`)) !== '') throw new Error(`${seat} action never finished`);
}

async function closeToBatonRange(target = 380) {
  for (let i = 0; i < 80 && (await gap()) > target; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(80);
    await page.keyboard.up('KeyD');
  }
  await page.clock.runFor(120);
  if ((await gap()) > target + 1) throw new Error(`P1 never walked inside the baton band: gap ${await gap()}`);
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

// Whiff: the opening pair is outside the baton tip.
await tapKey('KeyK');
await waitFor('player', 'action', 'baton');
await page.clock.runFor(260);
await shot('versus-p1-whiff-contact');
await finishAction('player');
await page.clock.runFor(200);
await shot('versus-p1-before');

// The right-facing clip: idle, hidden draw, reveal, first contact, stow, stance.
await closeToBatonRange();
let index = 0;
await frameClip(index++);
await page.keyboard.down('KeyK');
await page.clock.runFor(16);
await page.keyboard.up('KeyK');
for (let i = 0; i < 34; i++) {
  await page.clock.runFor(20);
  await frameClip(index++);
}
await page.clock.runFor(200);
await shot('versus-p1-after-idle');

// Dedicated right-facing phase frames.
await page.clock.runFor(250);
await page.keyboard.down('KeyK');
await page.clock.runFor(40);
await page.keyboard.up('KeyK');
await waitFor('player', 'action', 'baton');
await page.clock.runFor(70);
await shot('versus-p1-draw');
await waitFor('worker', 'reaction', 'heavy');
await shot('versus-p1-contact');
await page.clock.runFor(220);
await shot('versus-p1-stow');
await finishAction('player');
await page.clock.runFor(300);

// The held guard: the same high contact stops on the far seat.
await closeToBatonRange();
await page.keyboard.down('Numpad5');
await page.clock.runFor(120);
await tapKey('KeyK');
await waitFor('player', 'action', 'baton');
await page.clock.runFor(260);
await shot('versus-p1-guard-contact');
await finishAction('player');
await page.keyboard.up('Numpad5');
await page.clock.runFor(200);

// Mirrored left-facing seat: the same plain Heavy on P2.
await closeToBatonRange();
await tapKey('Numpad9');
await waitFor('worker', 'action', 'baton');
await waitFor('player', 'reaction', 'heavy');
await shot('versus-p2-contact');
await finishAction('worker');
await page.clock.runFor(200);

await context.close();
await browser.close();
console.log('baton evidence written to', out, 'clip frames', frames);
