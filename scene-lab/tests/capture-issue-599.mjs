// Evidence capture for #599: the Officer's approved crouch and both guards in a
// live practice fight. Standing → crouch → low guard → back to crouch → idle →
// high guard, a real CPU attack into the held guard, the refused jump input,
// the swapped facing, and the shared DEV viewer states. Real Chrome input on
// this checkout's own preview server (port 4297), RU locale, 1366×768.
// Usage: node tests/capture-issue-599.mjs <baseUrl> <outDir>
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4297/';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-599-'));
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const context = await browser.newContext({ locale: 'ru', deviceScaleFactor: 1, viewport: { width: 1366, height: 768 } });
const page = await context.newPage();
const arena = page.locator('#arena');
const attr = async key => (await arena.getAttribute(`data-${key}`)) ?? '';
const waitAttr = async (key, want) => {
  for (let i = 0; i < 100 && await attr(key) !== want; i++) await page.waitForTimeout(100);
  return attr(key);
};

const shot = async name => {
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log('shot', name);
};

await page.goto(`${base}practice.html`, { waitUntil: 'load' });
await page.locator('#arena[data-loaded="true"]').waitFor({ timeout: 60_000 });
await page.locator('#arena[data-phase="fighting"]').waitFor({ timeout: 60_000 });

// Free practice with the Officer in the driven seat, the Worker dummy quiet.
await page.keyboard.press('Escape');
await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
await waitAttr('practice-mode', 'free');
await page.waitForTimeout(500);
// The free session start closed the pause: reopen it for the lineup change.
await page.keyboard.press('Escape');
await page.locator('#practice-free-setup [data-player=officer]').click();
await waitAttr('free-player', 'officer');
await page.waitForTimeout(400);
console.log('lineup', await attr('free-player'), 'vs', await attr('free-dummy'), 'mode', await attr('free-dummy-mode'), 'phase', await attr('phase'));

// The transition strip: standing → crouch → low guard → crouch → idle → high guard.
await page.waitForTimeout(600);
await shot('01-standing');
await page.keyboard.down('KeyS');
await page.waitForTimeout(500);
await shot('02-crouch');
await page.keyboard.down('KeyL');
await page.waitForTimeout(500);
await shot('03-low-guard');
await page.keyboard.up('KeyL');
await page.waitForTimeout(500);
await shot('04-back-to-crouch');
await page.keyboard.up('KeyS');
await page.waitForTimeout(500);
await shot('05-idle-again');
await page.keyboard.down('KeyL');
await page.waitForTimeout(500);
await shot('06-high-guard');
// The refused jump: the Officer owns no jump grant, the stance stays.
await page.keyboard.down('KeyW');
await page.waitForTimeout(350);
await shot('07-jump-refused');
await page.keyboard.up('KeyW');
await page.keyboard.up('KeyL');
await page.waitForTimeout(400);

// A real guarded hit: the CPU Worker dummy attacks, the held guard defends it.
await page.keyboard.press('Escape');
await page.locator('#practice-free-setup [data-mode=cpu]').click();
await waitAttr('free-dummy-mode', 'cpu');
await page.waitForTimeout(400);
console.log('guarded-hit mode', await attr('free-dummy-mode'), 'phase', await attr('phase'));
await page.keyboard.down('KeyL');
// Wait until the dummy's strike is defended: the guard meter drops below full.
let guardBefore = null;
for (let i = 0; i < 120; i++) {
  await page.waitForTimeout(100);
  const text = await page.locator('#player-guard-value').textContent();
  const value = Number((text ?? '100%').replace(/[^\d.]/g, ''));
  if (guardBefore === null) guardBefore = value;
  if (value < 99.5) { console.log('guarded hit landed: guard meter', guardBefore, '→', value); break; }
}
await shot('08-guarded-hit');
await page.keyboard.up('KeyL');
await page.waitForTimeout(600);

// The swapped side: the same art follows the fighter facing right.
await page.keyboard.press('Escape');
await page.locator('#resume').click();
await page.waitForTimeout(200);
await page.locator('#practice-free-swap').click();
await page.waitForTimeout(600);
await page.keyboard.down('KeyL');
await page.waitForTimeout(500);
await shot('09-swapped-high-guard');
await page.keyboard.up('KeyL');
await page.waitForTimeout(300);
await page.keyboard.down('KeyS');
await page.waitForTimeout(400);
await shot('10-swapped-crouch');
await page.keyboard.up('KeyS');

await context.close();

// The shared DEV viewer: the officer's approved state scenes through the catalog.
for (const [id, name] of [['idle', '11-viewer-idle'], ['guard', '12-viewer-high-guard'], ['lowGuard', '13-viewer-low-guard'], ['crouch', '14-viewer-crouch']]) {
  const dev = await browser.newContext({ locale: 'ru', deviceScaleFactor: 1, viewport: { width: 1366, height: 768 } });
  const devPage = await dev.newPage();
  await devPage.goto(`${base}animations.html?char=officer&id=${id}`, { waitUntil: 'load' });
  await devPage.locator('#viewer-canvas[data-loaded="true"]').waitFor({ timeout: 60_000 });
  await devPage.waitForTimeout(600);
  await devPage.screenshot({ path: `${out}/${name}.png` });
  console.log('shot', name);
  await dev.close();
}

await browser.close();
console.log('done');
