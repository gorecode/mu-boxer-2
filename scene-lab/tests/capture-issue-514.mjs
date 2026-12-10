// Evidence capture for #514: the registry-driven viewer. Officer idle and walk
// previews through the selector and a direct URL, hitbox overlays on a seated
// fighter, the per-character reference sections with the empty move group, and
// both shipped characters' deep links. Viewports 1366×768, 390×844 and 320×568,
// RU plus one EN pass, real Chrome input.
// Usage: node tests/capture-issue-514.mjs <baseUrl> <outDir>
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4197/mu-boxer/';
const out = process.argv[3] ?? '/tmp/opencode/issue-514/shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

async function open(page, url, { width = 1366, height = 768 } = {}) {
  await page.setViewportSize({ width, height });
  await page.goto(`${base}animations.html${url}`, { waitUntil: 'load' });
  await page.locator('#viewer-canvas[data-loaded="true"]').waitFor({ timeout: 60_000 });
}

async function shot(page, name) {
  await page.screenshot({ path: `${out}/${name}.png` });
}

for (const [width, height] of [[1366, 768], [390, 844], [320, 568]]) {
  const tag = `${width}x${height}`;
  const context = await browser.newContext({ locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();

  // Officer idle: direct URL, full frame.
  await open(page, '?char=officer&id=idle', { width, height });
  await page.locator('#viewer-range').fill('0');
  await shot(page, `officer-idle-start-${tag}`);
  const total = Number(await page.locator('#viewer-canvas').getAttribute('data-total'));
  await page.locator('#viewer-range').fill(String(total - 1));
  await shot(page, `officer-idle-second-cel-${tag}`);

  // Officer walk forward: mid-stride, zoomed so the clip cels are readable.
  await open(page, '?char=officer&id=walkFwd', { width, height });
  await page.waitForTimeout(450);
  await shot(page, `officer-walk-fwd-${tag}`);
  await open(page, '?char=officer&id=walkBack', { width, height });
  await page.waitForTimeout(450);
  await shot(page, `officer-walk-back-${tag}`);

  // Officer through the selector: open the menu, pick the third entry.
  await open(page, '?char=boxer&id=jab&out=hit', { width, height });
  await page.locator('#viewer-char').selectOption('officer');
  await shot(page, `officer-via-selector-${tag}`);

  // Reference sections: canvas cards, threat cards, empty move group.
  await open(page, '?char=worker&id=idle', { width, height });
  await page.locator('#viewer-reference summary').click();
  await page.locator('#viewer-references [data-character="boxer"] .move-card').first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await shot(page, `reference-boxer-cards-${tag}`);
  await page.locator('#viewer-references [data-character="worker"] .move-card').first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await shot(page, `reference-worker-threats-${tag}`);
  await page.locator('#viewer-references section[data-character="officer"]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await shot(page, `reference-officer-empty-${tag}`);

  // Hitbox overlay on the seated fighter (officer geometry resolver).
  await open(page, '?char=officer&id=idle&zoom=2', { width, height });
  const details = page.locator('#viewer-settings');
  if (!await details.evaluate(el => el.open)) await details.locator('summary').click();
  await page.getByRole('checkbox', { name: 'ХИТБОКСЫ' }).check();
  await shot(page, `officer-hitboxes-zoom2-${tag}`);

  await context.close();
}

// One EN pass of the selector and the officer preview.
{
  const context = await browser.newContext({ locale: 'en', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await open(page, '?char=officer&id=idle');
  await shot(page, 'officer-idle-en-1366x768');
  await context.close();
}

await browser.close();
console.log(`saved captures to ${out}`);
