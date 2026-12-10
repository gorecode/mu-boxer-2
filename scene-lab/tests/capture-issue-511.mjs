// Evidence capture for #511: the stand's roster selector, the Officer in either
// seat, the mirror lineup and the pause reselect route. Same route on the base
// revision and on the fix; viewports 1366×768, 390×844 and 320×568, RU (plus
// one EN intro), real Chrome input.
// Usage: node tests/capture-issue-511.mjs <baseUrl> <outDir>
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4197/mu-boxer/';
const out = process.argv[3] ?? '/tmp/opencode/issue-511/shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

async function open(page, { locale = 'ru', width = 1366, height = 768 } = {}) {
  await page.setViewportSize({ width, height });
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale, difficulty: 'warmup', soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
  }));
  await page.goto(`${base}fight.html`, { waitUntil: 'load' });
  // Locale-independent readiness: the start button enables once the art is in.
  await page.locator('#start:not([disabled])').waitFor({ timeout: 60_000 });
}

async function shot(page, name, tag) {
  await page.screenshot({ path: `${out}/${name}-${tag}.png` });
}

for (const [width, height] of [[1366, 768], [390, 844], [320, 568]]) {
  const tag = `${width}x${height}`;
  const context = await browser.newContext({ locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await open(page, { width, height });
  await shot(page, 'intro-default', tag);
  await context.close();
}

{
  const context = await browser.newContext({ locale: 'en', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await open(page, { locale: 'en' });
  await shot(page, 'intro-default-en', '1366x768');
  await context.close();
}

{
  const context = await browser.newContext({ locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await open(page);
  await page.locator('#lineup-p2').selectOption('officer');
  await page.waitForTimeout(150);
  await shot(page, 'intro-officer', '1366x768');
  await page.locator('#start').click();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 60_000 });
  await page.waitForTimeout(800);
  await shot(page, 'fight-officer-p2', '1366x768');
  // Pause shows the shared card with the reselect route on the fix.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await shot(page, 'pause-officer', '1366x768');
  await context.close();
}

{
  const context = await browser.newContext({ locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await open(page);
  await page.locator('#lineup-p1').selectOption('worker');
  await page.locator('#lineup-p2').selectOption('worker');
  await page.locator('#start').click();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 60_000 });
  await page.waitForTimeout(800);
  await shot(page, 'fight-mirror-worker', '1366x768');
  await context.close();
}

{
  const context = await browser.newContext({ locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await open(page);
  await page.locator('#lineup-p1').selectOption('officer');
  await page.locator('#start').click();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 60_000 });
  await page.waitForTimeout(800);
  await shot(page, 'fight-officer-p1', '1366x768');
  await context.close();
}

await browser.close();
console.log(`captured into ${out}`);
