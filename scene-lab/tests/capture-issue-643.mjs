// Evidence capture for #643: the Officer's warm-core muzzle flash on the real
// Canvas of every fight host, in both facings and both aims, plus the smaller
// reduced-motion flash. Real buttons/keys on this checkout's own preview server
// with the fake clock frozen; RU locale, 1366x768, full raster.
// Usage: node tests/capture-issue-643.mjs <baseUrl> <outDir>
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4297/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-643-'));
mkdirSync(out, { recursive: true });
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

async function shot(name) {
  const png = await page.evaluate(() => document.querySelector('#arena').toDataURL('image/png'));
  writeFileSync(`${out}/${name}.png`, Buffer.from(png.split(',')[1], 'base64'));
  console.log('captured', name, 'ammo', await attr('player-ammo'), await attr('worker-ammo'));
}

async function openPractice(p1, p2, training = false) {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await page.clock.install({ time: new Date('2026-12-11T09:00:00Z') });
  await page.goto(`${base}/fight.html?renderScale=1`);
  await page.locator('#lineup-p1').selectOption(p1);
  await page.locator('#lineup-p2').selectOption(p2);
  if (training) await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.waitForFunction(() => document.querySelector('#start')?.textContent?.includes('НАЧАТЬ'));
  await page.clock.pauseAt(new Date('2026-12-11T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await page.locator('.arena-shell').focus();
}

async function fire(input) {
  const before = Number(await attr('player-ammo'));
  await page.locator(`button[data-input="${input}"]`).click();
  for (let i = 0; i < 8; i++) {
    await page.clock.fastForward(100);
    if (Number(await attr('player-ammo')) < before) return;
  }
  throw new Error(`no ${input} release`);
}

async function recover() { await page.clock.runFor(1300); }

// Practice: the human Officer on the near seat facing right. Straight hit, a
// miss after backing out of his own band, then the descending aim.
await openPractice('officer', 'boxer');
await page.locator('.extra-moves summary').click();
await fire('shot');
await shot('practice-straight-hit-release-canvas');
await recover();
await page.keyboard.down('KeyA');
for (let i = 0; i < 40 && (await num('worker-x')) - (await num('player-x')) < 868; i++) await page.clock.runFor(80);
await page.keyboard.up('KeyA');
await fire('shot');
await shot('practice-straight-miss-release-canvas');
await recover();
await fire('shotDown');
await shot('practice-down-release-canvas');
await page.close();

// Practice: the campaign CPU Officer on the far seat facing left. A held guard
// takes the straight shot, a crouch draws the descending one.
const left = await context.newPage();
left.on('pageerror', error => console.log('PAGEERROR', error.message));
const leftArena = left.locator('#arena');
const lattr = async key => (await leftArena.getAttribute(`data-${key}`)) ?? '';
const leftShot = async name => {
  const png = await left.evaluate(() => document.querySelector('#arena').toDataURL('image/png'));
  writeFileSync(`${out}/${name}.png`, Buffer.from(png.split(',')[1], 'base64'));
  console.log('captured', name, 'ammo', await lattr('worker-ammo'));
};
await left.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
await left.clock.install({ time: new Date('2026-12-11T09:00:00Z') });
await left.goto(`${base}/fight.html?renderScale=1`);
await left.locator('#lineup-p2').selectOption('officer');
await left.waitForFunction(() => document.querySelector('#start')?.textContent?.includes('НАЧАТЬ'));
await left.clock.pauseAt(new Date('2026-12-11T10:00:00Z'));
await left.locator('#start').click();
await left.clock.runFor(1800);
await left.locator('.arena-shell').focus();
await left.keyboard.down('KeyL');
const opening = Number(await lattr('worker-ammo'));
for (let i = 0; i < 800 && Number(await lattr('worker-ammo')) === opening; i++) await left.clock.runFor(20);
await leftShot('practice-left-straight-guard-release-canvas');
await left.keyboard.up('KeyL');
await left.keyboard.down('KeyS');
let down = false;
for (let i = 0; i < 1400 && !down; i++) {
  await left.clock.runFor(20);
  down = (await lattr('worker-action')) === 'shotDown' && Number(await lattr('worker-ammo')) < opening - 1;
}
await leftShot('practice-left-down-release-canvas');
await left.close();

// Versus: the P1 Officer chord drives the shared presentation of the P2 host.
const versus = await context.newPage();
versus.on('pageerror', error => console.log('PAGEERROR', error.message));
const varena = versus.locator('#arena');
const vattr = async key => (await varena.getAttribute(`data-${key}`)) ?? '';
await versus.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
await versus.clock.install({ time: new Date('2026-12-06T09:00:00Z') });
await versus.goto(`${base}/game.html?lang=ru&renderScale=1`);
await versus.clock.pauseAt(new Date('2026-12-06T10:00:00Z'));
await versus.locator('#versus').click();
await versus.locator('#versus-mode-two').click();
await versus.locator('#versus-seat-p1').click();
await versus.locator('#versus-card-officer').click();
await versus.locator('#versus-seat-p2').click();
await versus.locator('#versus-card-boxer').click();
await versus.locator('#versus-ready-p1').click();
await versus.locator('#versus-ready-p2').click();
for (let i = 0; i < 100 && (await vattr('phase')) !== 'countdown'; i++) await versus.clock.runFor(100);
await versus.clock.runFor(3600);
await versus.locator('#arena').focus();
const vopening = Number(await vattr('player-ammo'));
await versus.keyboard.down('KeyA'); await versus.clock.runFor(60); await versus.keyboard.up('KeyA');
await versus.keyboard.down('KeyD'); await versus.keyboard.down('KeyJ'); await versus.clock.runFor(80);
await versus.keyboard.up('KeyD'); await versus.keyboard.up('KeyJ');
for (let i = 0; i < 80 && Number(await vattr('player-ammo')) === vopening; i++) await versus.clock.runFor(10);
const vpng = await versus.evaluate(() => document.querySelector('#arena').toDataURL('image/png'));
{
  writeFileSync(`${out}/versus-straight-release-canvas.png`, Buffer.from(vpng.split(',')[1], 'base64'));
}
console.log('captured versus-straight-release-canvas');
await versus.close();

// Animation viewer: the approved Officer scenes at 1:1, straight, descending and
// reduced motion.
const openViewer = async (scene, reducedMotion) => {
  const viewerPage = await context.newPage();
  await viewerPage.emulateMedia({ reducedMotion: reducedMotion ? 'reduce' : 'no-preference' });
  await viewerPage.clock.install({ time: new Date('2026-12-11T09:00:00Z') });
  await viewerPage.goto(`${base}/animations.html?char=officer&id=${scene}&out=hit&zoom=1&side=1&t=0.18`);
  const canvas = viewerPage.locator('#viewer-canvas');
  await viewerPage.waitForFunction(() => document.querySelector('#viewer-canvas')?.dataset.loaded === 'true', null, { timeout: 60_000 });
  await viewerPage.clock.pauseAt(new Date('2026-12-11T10:00:00Z'));
  await viewerPage.locator('#viewer-play').click();
  for (let i = 0; i < 8; i++) {
    await viewerPage.clock.fastForward(16);
    if (Number(await canvas.getAttribute('data-step')) >= 25) break;
  }
  const png = await canvas.evaluate(el => el.toDataURL('image/png'));
  const name = `${scene === 'shot' ? 'straight' : 'down'}${reducedMotion ? '-reduced-motion' : ''}`;
  writeFileSync(`${out}/viewer-${name}-release-canvas.png`, Buffer.from(png.split(',')[1], 'base64'));
  console.log('captured viewer', name);
  await viewerPage.close();
};
await openViewer('shot', false);
await openViewer('shotDown', false);
await openViewer('shot', true);

await browser.close();
console.log('done', out);
