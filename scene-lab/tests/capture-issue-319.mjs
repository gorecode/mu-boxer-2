// Visual acceptance capture for #319: real-clock states of the standalone
// fight and its practice, showing the explicit way home. Real keyboard and
// pointer, no fake clocks; russian locale. The pause cards scroll on short
// screens, so the exit is scrolled into view the way a player reaches it.
// Usage: node tests/capture-issue-319.mjs <baseUrl> <outDir>
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4197/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-319-'));
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

async function withPage(width, height, fn) {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'ru-RU' });
  const page = await context.newPage();
  await page.goto(`${base}/fight.html`);
  await page.waitForSelector('#start:not([disabled])', { timeout: 60_000 });
  await fn(page);
  await context.close();
}

/** Starts the fight and opens the pause card. */
async function openPause(page) {
  await page.locator('#start').click();
  await page.waitForSelector('#arena[data-phase="fighting"]', { timeout: 30_000 });
  await page.keyboard.press('Escape');
  await page.waitForSelector('#arena[data-phase="paused"]');
  await page.waitForTimeout(300);
}

const fightSizes = [
  ['1366x768', 1366, 768],
  ['1280x610', 1280, 610],
  ['844x390', 844, 390],
  ['320x568', 320, 568],
];

for (const [label, width, height] of fightSizes) {
  await withPage(width, height, async (page) => {
    // 1. The intro screen before the fight.
    await page.screenshot({ path: `${out}/fight-intro-${label}-ru.png` });
    // 2. The paused fight with the pause card.
    await openPause(page);
    const exit = page.locator('#pause-quit');
    if (await exit.count()) await exit.scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${out}/fight-pause-${label}-ru.png` });
    console.log(`fight ${label}: intro and pause captured`);
  });
}

// 3. The pause card inside the native arena fullscreen (the masthead is gone).
{
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, locale: 'ru-RU' });
  const page = await context.newPage();
  await page.goto(`${base}/fight.html`);
  await page.waitForSelector('#start:not([disabled])', { timeout: 60_000 });
  await openPause(page);
  await page.locator('#fullscreen').click();
  await page.waitForFunction(() => !!document.fullscreenElement, undefined, { timeout: 15_000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/fight-pause-fullscreen-844x390-ru.png` });
  await page.evaluate(() => document.exitFullscreen()).catch(() => {});
  console.log('fullscreen pause captured');
  await context.close();
}

// 4. The fight-entry practice: the card and the pause card with both exits.
for (const [label, width, height] of [['844x390', 844, 390], ['320x568', 320, 568], ['1366x768', 1366, 768]]) {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'ru-RU' });
  const page = await context.newPage();
  await page.goto(`${base}/practice.html?from=fight`);
  await page.waitForSelector('#arena[data-phase="fighting"]', { timeout: 60_000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/practice-fight-card-${label}-ru.png` });
  await page.keyboard.press('Escape');
  await page.waitForSelector('#arena[data-phase="paused"]');
  const pauseExit = page.locator('#pause-card [data-practice-exit]');
  if (await pauseExit.count()) await pauseExit.scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${out}/practice-fight-pause-${label}-ru.png` });
  console.log(`practice fight ${label}: card and pause captured`);
  await context.close();
}

await browser.close();
console.log('done');
