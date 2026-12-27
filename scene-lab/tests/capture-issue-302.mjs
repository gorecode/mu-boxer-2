// Visual acceptance capture for #302: real keyboard route, no fake clock.
// Usage: node tests/capture-issue-302.mjs <baseUrl> <outDir>
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4537/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-302-'));
mkdirSync(`${out}/after`, { recursive: true });

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const overflow = [];

async function freshPage(width, height) {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
  await page.goto(`${base}/practice.html`);
  await page.waitForSelector('#arena[data-loaded="true"]', { timeout: 90_000 });
  await page.waitForSelector('#arena[data-phase="fighting"]');
  return page;
}

const read = (page, key) => page.evaluate(k => document.getElementById('arena').dataset[k], key);
async function waitAttr(page, key, want) {
  for (let i = 0; i < 300 && await read(page, key) !== want; i++) await page.waitForTimeout(50);
  if (await read(page, key) !== want) throw new Error(`arena data-${key} never became "${want}"`);
}
async function expectNoOverflow(page, label) {
  const ok = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  if (!ok) overflow.push(label);
}
const names = page => page.evaluate(() => ({
  left: document.querySelector('.fighter-hud.player-hud strong')?.textContent,
  right: document.querySelector('.fighter-hud.worker-hud strong')?.textContent,
  playerHealth: document.getElementById('player-health')?.getAttribute('aria-label'),
  playerGuard: document.getElementById('player-guard')?.getAttribute('aria-label'),
  workerHealth: document.getElementById('worker-health')?.getAttribute('aria-label'),
  workerGuard: document.getElementById('worker-guard')?.getAttribute('aria-label'),
}));

// Route 1 — the reported scenario, fixed: Worker against Worker at 320x568, RU.
const phone = await freshPage(320, 568);
await phone.keyboard.press('Escape');
await phone.click('#practice-pause-picker button[data-practice-mode=free]');
await waitAttr(phone, 'practiceMode', 'free');
await waitAttr(phone, 'phase', 'fighting');
await phone.keyboard.press('Escape');
await phone.click('#practice-free-setup button[data-player=worker]');
await waitAttr(phone, 'freePlayer', 'worker');
await phone.keyboard.press('Escape');
await phone.click('#practice-free-setup button[data-dummy=worker]');
await waitAttr(phone, 'freeDummy', 'worker');
await waitAttr(phone, 'phase', 'fighting');
await phone.waitForTimeout(900);
console.log('worker|worker RU:', JSON.stringify(await names(phone)));
await expectNoOverflow(phone, 'free fight 320x568 ru');
await phone.screenshot({ path: `${out}/after/hud-worker-worker-320x568-ru.png` });

// The same seats in EN.
await phone.locator('#fight-lang-en').click();
await phone.waitForTimeout(300);
console.log('worker|worker EN:', JSON.stringify(await names(phone)));
await expectNoOverflow(phone, 'free fight 320x568 en');
await phone.screenshot({ path: `${out}/after/hud-worker-worker-320x568-en.png` });
await phone.locator('#fight-lang-ru').click();
await phone.waitForTimeout(300);

// Pause keeps the composition buttons pressed next to the running session.
await phone.keyboard.press('Escape');
await phone.waitForTimeout(200);
await phone.screenshot({ path: `${out}/after/hud-pause-setup-320x568-ru.png` });
await phone.locator('#resume').click();
await phone.waitForTimeout(200);

// Route 2 — side swap keeps the seats; the fighter moves across the frame.
await phone.click('#practice-free-swap');
await waitAttr(phone, 'freeSide', 'right');
await phone.waitForTimeout(600);
console.log('swapped:', JSON.stringify(await names(phone)));
await phone.screenshot({ path: `${out}/after/hud-worker-worker-swap-320x568-ru.png` });
await phone.close();

// Route 3 — mixed pair on the desktop, dummy changed to Boxer.
const desktop = await freshPage(1366, 768);
await desktop.keyboard.press('Escape');
await desktop.click('#practice-pause-picker button[data-practice-mode=free]');
await waitAttr(desktop, 'practiceMode', 'free');
await waitAttr(desktop, 'phase', 'fighting');
await desktop.keyboard.press('Escape');
await desktop.click('#practice-free-setup button[data-player=worker]');
await waitAttr(desktop, 'freePlayer', 'worker');
await desktop.keyboard.press('Escape');
await desktop.click('#practice-free-setup button[data-dummy=boxer]');
await waitAttr(desktop, 'freeDummy', 'boxer');
await waitAttr(desktop, 'phase', 'fighting');
await desktop.waitForTimeout(900);
console.log('worker|boxer RU:', JSON.stringify(await names(desktop)));
await expectNoOverflow(desktop, 'free fight 1366x768 ru');
await desktop.screenshot({ path: `${out}/after/hud-worker-boxer-1366x768-ru.png` });

// Route 4 — returning to the lesson restores the story pair on the phone frame.
await desktop.setViewportSize({ width: 320, height: 568 });
await desktop.keyboard.press('Escape');
await desktop.click('#practice-pause-picker button[data-practice-lesson=combo]');
await waitAttr(desktop, 'practiceMode', 'lesson');
await waitAttr(desktop, 'phase', 'fighting');
await desktop.waitForTimeout(900);
console.log('lesson returned:', JSON.stringify(await names(desktop)));
await expectNoOverflow(desktop, 'lesson 320x568 ru');
await desktop.screenshot({ path: `${out}/after/hud-lesson-returned-320x568-ru.png` });
await desktop.close();

await browser.close();
if (overflow.length) { console.error('HORIZONTAL OVERFLOW:', overflow.join(', ')); process.exitCode = 1; }
else console.log('no horizontal overflow in captured states');
