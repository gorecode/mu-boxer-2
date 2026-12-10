// Evidence capture for #515: registered lineups in the Camera, Lighting and
// Get-up labs, plus the expanded DEV menu. Each lab shows the Officer pick on
// a real seat selector: the incompatible authored scenario falls back to the
// neutral preview with the named missing condition, and a compatible pick
// keeps the authored scenario. Viewports 1600×900, 1366×768, 390×844 and
// 320×568, RU plus one EN pass of the menu, real Chrome input.
// Usage: node tests/capture-issue-515.mjs <baseUrl> <outDir>
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4197/mu-boxer/';
const out = process.argv[3] ?? '/tmp/opencode/issue-515/shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

async function shot(page, name) {
  await page.screenshot({ path: `${out}/${name}.png` });
}

/** Opens the settings panel that holds the seat selectors; clicking an open summary would close it. */
async function openPanel(page) {
  const panel = page.locator('details.lab-panel');
  if (!(await panel.evaluate((element) => element.open))) {
    await page.locator('.lab-panel > summary').click();
  }
}

async function openLab(page, pageName, canvasId, query = '', { width = 1366, height = 768 } = {}) {
  await page.setViewportSize({ width, height });
  await page.goto(`${base}${pageName}${query}`, { waitUntil: 'load' });
  await page.locator(`#${canvasId}[data-ready="true"]`).first().waitFor({ timeout: 60_000 });
  await page.waitForTimeout(600);
}

// The DEV menu: seven cards in the wide workshop, one EN pass, narrow reflows.
for (const [width, height] of [[1600, 900], [1366, 768], [390, 844], [320, 568]]) {
  const tag = `${width}x${height}`;
  const context = await browser.newContext({ locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.setViewportSize({ width, height });
  await page.goto(`${base}`, { waitUntil: 'load' });
  await page.waitForTimeout(500);
  await page.locator('#dev-tools').click();
  await page.waitForTimeout(600);
  await shot(page, `dev-menu-7cards-${tag}-ru`);
  await context.close();
}
{
  const context = await browser.newContext({ locale: 'en', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`${base}`, { waitUntil: 'load' });
  await page.waitForTimeout(500);
  await page.locator('#settings').click();
  await page.locator('#settings-lang-en').click();
  await page.locator('#settings-back').click();
  await page.locator('#dev-tools').click();
  await page.waitForTimeout(600);
  await shot(page, `dev-menu-7cards-1600x900-en`);
  await context.close();
}

// The camera lab: officer incompatible → neutral preview with the note;
// officer on the approach (compatible) walks his own clip.
{
  const context = await browser.newContext({ locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await openLab(page, 'camera-lab.html', 'baseline');
  await shot(page, 'camera-default-lineup-1366x768-ru');
  await page.locator('#scenario').selectOption('strikes');
  await openPanel(page);
  await page.locator('#lineup-p1').selectOption('officer');
  await page.waitForTimeout(500);
  await shot(page, 'camera-officer-incompatible-neutral-note-1366x768-ru');
  await page.locator('#lineup-p2').selectOption('officer');
  await page.waitForTimeout(400);
  await shot(page, 'camera-officer-pair-neutral-1366x768-ru');
  await page.locator('#lineup-p1').selectOption('boxer');
  await page.locator('#lineup-p2').selectOption('worker');
  await page.locator('#scenario').selectOption('approach');
  await page.locator('#lineup-p1').selectOption('officer');
  await page.waitForTimeout(700);
  await shot(page, 'camera-officer-approach-walk-1366x768-ru');
  await openLab(page, 'camera-lab.html', 'baseline', '', { width: 390, height: 844 });
  await page.locator('#scenario').selectOption('strikes');
  await openPanel(page);
  await page.locator('#lineup-p1').selectOption('officer');
  await page.waitForTimeout(500);
  await shot(page, 'camera-officer-neutral-note-390x844-ru');
  await context.close();
}

// The lighting lab: the neutral stance shows the seated officer under WebGL;
// the fallback note explains the blocked jabs.
{
  const context = await browser.newContext({ locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await openLab(page, 'lighting-lab.html', 'baseline');
  await page.locator('#scenario').selectOption('jabs');
  await openPanel(page);
  await page.locator('#lineup-p1').selectOption('officer');
  await page.waitForTimeout(600);
  await shot(page, 'lighting-officer-neutral-note-1366x768-ru');
  await page.locator('#lineup-p2').selectOption('officer');
  await page.waitForTimeout(600);
  await shot(page, 'lighting-officer-pair-idle-1366x768-ru');
  await openLab(page, 'lighting-lab.html', 'baseline', '', { width: 320, height: 568 });
  await openPanel(page);
  await page.locator('#lineup-p1').selectOption('officer');
  await page.waitForTimeout(600);
  await shot(page, 'lighting-officer-idle-320x568-ru');
  await context.close();
}

// The get-up lab: the officer hero falls back to the neutral preview;
// the shipped wake scenario stays the default.
{
  const context = await browser.newContext({ locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await openLab(page, 'getup-lab.html', 'baseline');
  await shot(page, 'getup-default-wake-1366x768-ru');
  await openPanel(page);
  await page.locator('#lineup-p1').selectOption('officer');
  await page.waitForTimeout(600);
  await shot(page, 'getup-officer-neutral-note-1366x768-ru');
  await page.locator('#lineup-p2').selectOption('officer');
  await page.waitForTimeout(600);
  await shot(page, 'getup-officer-pair-preview-1366x768-ru');
  await openLab(page, 'getup-lab.html', 'baseline', '', { width: 390, height: 844 });
  await openPanel(page);
  await page.locator('#lineup-p1').selectOption('officer');
  await page.waitForTimeout(600);
  await shot(page, 'getup-officer-preview-390x844-ru');
  await context.close();
}

// The direct URLs stay: the replay page and the get-up deep link.
{
  const context = await browser.newContext({ locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${base}replay.html`, { waitUntil: 'load' });
  await page.waitForTimeout(900);
  await shot(page, 'replay-direct-url-1366x768-ru');
  await page.goto(`${base}getup-lab.html?scenario=wall`, { waitUntil: 'load' });
  await page.locator('#baseline[data-ready="true"]').waitFor({ timeout: 60_000 });
  await page.waitForTimeout(600);
  await shot(page, 'getup-wall-deep-link-1366x768-ru');
  await context.close();
}

await browser.close();
console.log(`saved to ${out}`);
