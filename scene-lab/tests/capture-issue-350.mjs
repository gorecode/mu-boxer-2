// Visual acceptance capture for #350: after an Escape close the scene owns the
// next Space again. Real-clock states of the real game page.
// Usage: node tests/capture-issue-350.mjs <baseUrl> <outDir>
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4197/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-350-'));
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const sizes = [
  ['320x568', 320, 568],
  ['390x844', 390, 844],
  ['844x390', 844, 390],
  ['1366x768', 1366, 768],
  ['1920x1080', 1920, 1080],
];

async function withPage(width, height, fn) {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'ru-RU' });
  const page = await context.newPage();
  await page.goto(`${base}/game.html`);
  await page.waitForSelector('body[data-screen="menu"]');
  await page.locator('#backstory').click();
  await page.waitForSelector('#game-scene[data-load="ready"]', { timeout: 90_000 });
  await page.waitForSelector('#game-scene[data-playing="true"]');
  await page.waitForTimeout(1500);
  await fn(page);
  await context.close();
}

for (const [label, width, height] of sizes) {
  await withPage(width, height, async (page) => {
    // 1. Esc: the compact pause menu on the same frame.
    await page.keyboard.press('Escape');
    await page.waitForSelector('#game-scene[data-menu="open"]');
    if (label === '1920x1080') {
      await page.screenshot({ path: `${out}/backstory-menu-open-${label}.png` });
    }
    // 2. Esc again: the menu closes and the picture takes the focus back, so
    // the next Space belongs to the scene gesture, not to the corner button.
    await page.keyboard.press('Escape');
    await page.waitForSelector('#game-scene[data-menu="closed"]');
    const focusAfterClose = await page.evaluate(() => document.activeElement?.id ?? '');
    const cueAfterClose = await page.getAttribute('#game-scene', 'data-cue');
    await page.screenshot({ path: `${out}/backstory-resumed-${label}.png` });
    // 3. A fresh short Space pages one cue; the menu must stay closed.
    await page.keyboard.down('Space');
    await page.waitForTimeout(120);
    await page.keyboard.up('Space');
    await page.waitForTimeout(150);
    const focusAfterSpace = await page.evaluate(() => document.activeElement?.id ?? '');
    const cueAfterSpace = await page.getAttribute('#game-scene', 'data-cue');
    const menuAfterSpace = await page.getAttribute('#game-scene', 'data-menu');
    await page.screenshot({ path: `${out}/backstory-paged-${label}.png` });
    console.log(
      `${label}: focus after close=${focusAfterClose}, cue=${cueAfterClose}; ` +
      `after Space focus=${focusAfterSpace}, cue=${cueAfterSpace}, menu=${menuAfterSpace}`,
    );
  });
}

// The mouse path: «Продолжить» must return the scene gesture the same way.
{
  const [label, width, height] = ['390x844', 390, 844];
  await withPage(width, height, async (page) => {
    await page.keyboard.press('Escape');
    await page.waitForSelector('#game-scene[data-menu="open"]');
    await page.locator('#cutscene-resume').click();
    await page.waitForSelector('#game-scene[data-menu="closed"]');
    const focusAfterResume = await page.evaluate(() => document.activeElement?.id ?? '');
    await page.keyboard.down('Space');
    await page.waitForTimeout(120);
    await page.keyboard.up('Space');
    await page.waitForTimeout(150);
    const cueAfterSpace = await page.getAttribute('#game-scene', 'data-cue');
    const menuAfterSpace = await page.getAttribute('#game-scene', 'data-menu');
    await page.screenshot({ path: `${out}/backstory-resumed-mouse-${label}.png` });
    console.log(`${label}: after mouse resume focus=${focusAfterResume}, after Space cue=${cueAfterSpace}, menu=${menuAfterSpace}`);
  });
}

await browser.close();
console.log('done');
