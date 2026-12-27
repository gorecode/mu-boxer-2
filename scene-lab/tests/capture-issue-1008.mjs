// Evidence capture for #1008: the first Story fight teaches the live controls
// before the first required response. A fresh profile walks the real route —
// menu → new game → hold-to-skip the intro and the Worker scene — and reads
// the keycap strip at the countdown, uses the printed keys to walk, jab and
// block the first spin, dismisses the strip and re-opens it from the chip.
// Real Chrome input on this checkout's own preview server, RU locale.
// Usage (from scene-lab/): node tests/capture-issue-1008.mjs <baseUrl> <outDir> [en]
// The default outDir resolves from the repository root, e.g.
//   node tests/capture-issue-1008.mjs http://127.0.0.1:4297/mu-boxer/ ../docs/design/issue-1008/shots
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4297/mu-boxer/';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-1008-'));
const locale = process.argv[4] === 'en' ? 'en' : 'ru';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const context = await browser.newContext({ locale, deviceScaleFactor: 1, viewport: { width: 1366, height: 768 } });
if (locale !== 'ru') {
  await context.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({ version: 1, locale: 'en', soundEnabled: false })));
}
const page = await context.newPage();
const arena = page.locator('#arena');
const attr = async key => (await arena.getAttribute(`data-${key}`)) ?? '';
const shot = async name => {
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log('shot', name);
};

await page.goto(`${base}game.html`, { waitUntil: 'load' });
await page.locator('body[data-screen="menu"]').waitFor({ timeout: 60_000 });
await page.locator('#new-game').click();
if (await page.locator('#confirm-new-game').count()) await page.locator('#confirm-new-game').click();
await page.locator('body[data-screen="intro"]').waitFor({ timeout: 60_000 });
// The offered hold-to-skip gesture, exactly as the issue's skipped path runs it.
await page.locator('#game-scene').waitFor({ state: 'attached' });
await page.locator('#stage').focus();
for (const sceneName of ['prologue', 'worker']) {
  await page.locator(`#game-scene[data-scene="${sceneName}"][data-load="ready"]`).waitFor({ timeout: 120_000 });
  await page.keyboard.down('Space');
  await page.waitForTimeout(900);
  await page.keyboard.up('Space');
  await page.waitForTimeout(300);
}
await page.locator('#arena[data-loaded="true"]').waitFor({ timeout: 120_000 });
const phase = await attr('phase');
const hintNode = page.locator('#controls-hint');
console.log('fight phase', phase, 'hint present', await hintNode.count() > 0);
await shot(`${locale}-1366x768-0-fight-start`);
await page.locator('#arena[data-phase="fighting"]').waitFor({ timeout: 60_000 });

// The printed walk and hit keys act; then the first spin is met with the printed block key.
const x0 = Number(await attr('player-x'));
await arena.focus();
await page.keyboard.down('KeyD');
await page.waitForTimeout(320);
await page.keyboard.up('KeyD');
console.log('walked', await attr('player-x'), 'from', x0);
await page.keyboard.press('KeyJ');
await page.waitForTimeout(160);
console.log('action', await attr('player-action'));
for (let i = 0; i < 200 && await attr('worker-action') !== 'spin'; i++) await page.waitForTimeout(100);
await page.keyboard.down('KeyL');
await page.waitForTimeout(700);
await shot(`${locale}-1366x768-1-block-spin`);
console.log('guard', await page.locator('#guard-state').getAttribute('data-state'), 'hp', await page.locator('#player-hp').textContent());
await page.keyboard.up('KeyL');

// Dismissal keeps the fight running; the chip re-opens the strip.
if (await page.locator('#controls-hint-close').count()) {
  await page.locator('#controls-hint-close').click();
  await page.waitForTimeout(300);
  await shot(`${locale}-1366x768-2-dismissed-chip`);
  if (await page.locator('#controls-hint-open').count()) {
    await page.locator('#controls-hint-open').click();
    await page.waitForTimeout(200);
    console.log('reopened, hint hidden:', await page.locator('#controls-hint').getAttribute('hidden'));
  }
}
await page.setViewportSize({ width: 1280, height: 700 });
await page.waitForTimeout(400);
await shot(`${locale}-1280x700-3-short-laptop`);
await browser.close();
