// Visual acceptance capture for #665: the Free Practice list quotes the
// fighter's own touch panel names. Touch viewport 390x844 with the Officer
// driven: the live Light button next to the open list, in RU and EN; the
// keyboard viewport 1366x768 shows the unchanged binding caps.
// Usage: node tests/capture-issue-665.mjs <baseUrl> <outDir>
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4297/mu-boxer';
const out = process.argv[3] ?? '/tmp/opencode/issue-665/shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

async function touchGuide(locale) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale, deviceScaleFactor: 1, hasTouch: true });
  const page = await context.newPage();
  await page.addInitScript(locale => localStorage.setItem('mu-boxer.locale', locale), locale);
  await page.goto(`${base}/practice.html`);
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-loaded') === 'true', null, { timeout: 90_000 });
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').tap();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-practice-mode') === 'free', null, { timeout: 60_000 });
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-setup [data-player=officer]').tap();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-free-player') === 'officer', null, { timeout: 60_000 });
  const light = (await page.locator('.touch-controls [data-input="light"]').textContent())?.trim();
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-guide').tap();
  await page.waitForTimeout(400);
  await page.evaluate(() => { const el = document.querySelector('#pause-card'); if (el) el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${out}/free-guide-officer-touch-${locale}-390x844.png` });
  const rows = await page.locator('#practice-free-guide-list .practice-free-guide-item').allTextContents();
  await context.close();
  return { light, rows };
}

async function keysGuide(locale) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.addInitScript(locale => localStorage.setItem('mu-boxer.locale', locale), locale);
  await page.goto(`${base}/practice.html`);
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-loaded') === 'true', null, { timeout: 90_000 });
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-practice-mode') === 'free', null, { timeout: 60_000 });
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-setup [data-player=officer]').click();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-free-player') === 'officer', null, { timeout: 60_000 });
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-guide').click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/free-guide-officer-keys-${locale}-1366x768.png` });
  const rows = await page.locator('#practice-free-guide-list .practice-free-guide-item').allTextContents();
  await context.close();
  return rows;
}

for (const locale of ['ru', 'en']) {
  const touch = await touchGuide(locale);
  console.log(`== touch ${locale} (live Light button: ${touch.light})`);
  for (const row of touch.rows) console.log('  ', JSON.stringify(row));
  const keys = await keysGuide(locale);
  console.log(`== keys ${locale}`);
  for (const row of keys) console.log('  ', JSON.stringify(row));
}
await browser.close();
