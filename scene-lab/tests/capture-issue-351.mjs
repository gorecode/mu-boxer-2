// Visual acceptance capture for #351: one Escape press acts once, a held
// key's autorepeat closes nothing, and a keyboard close returns the focus.
// Full-viewport states of the replay DEV page and the scene viewer with real
// keyboard events; russian locale. Usage:
// node tests/capture-issue-351.mjs <baseUrl> <outDir>
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4297/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-351-'));
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

async function withPage(width, height, fn) {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'ru-RU' });
  const page = await context.newPage();
  await fn(page);
  await context.close();
}

/** One OS autorepeat keydown for the key that is still physically held. */
const repeatEscape = (page) => page.evaluate(() =>
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', repeat: true, bubbles: true })));

const state = (page) => page.evaluate(() => ({
  panelHidden: document.getElementById('return-panel')?.hidden ?? null,
  focus: document.activeElement?.id || document.activeElement?.tagName.toLowerCase(),
}));

// The issue observation page: a header link focused, Escape held, then closed.
for (const [width, height] of [[1366, 768], [320, 568]]) {
  await withPage(width, height, async (page) => {
    await page.goto(`${base}/replay.html`);
    await page.waitForSelector('#return-panel', { state: 'attached' });
    await page.locator('#home-link').focus();

    await page.keyboard.down('Escape');
    await repeatEscape(page);
    await page.waitForTimeout(250);
    console.log(`hold ${width}:`, await state(page));
    await page.screenshot({ path: `${out}/replay-hold-open-${width}x${height}.png` });

    await page.keyboard.up('Escape');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    console.log(`closed ${width}:`, await state(page));
    await page.screenshot({ path: `${out}/replay-closed-focus-link-${width}x${height}.png` });
  });
}

// The scene viewer: the closed inner layer and the panel after a fresh press.
await withPage(390, 844, async (page) => {
  await page.addInitScript(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new TypeError('fullscreen is blocked by the capture'));
  });
  await page.goto(`${base}/scenes.html`);
  await page.waitForSelector('#return-panel', { state: 'attached' });
  await page.locator('#fullscreen').click();
  await page.locator('#player').evaluate((node) => node.className.includes('is-expanded'));

  await page.keyboard.down('Escape');
  await repeatEscape(page);
  await page.waitForTimeout(250);
  console.log('layer held:', await state(page));
  await page.screenshot({ path: `${out}/scenes-layer-held-closed-390x844.png` });
  await page.keyboard.up('Escape');

  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  console.log('panel open:', await state(page));
  await page.screenshot({ path: `${out}/scenes-panel-open-390x844.png` });
});

await browser.close();
