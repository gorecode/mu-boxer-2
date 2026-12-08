// Visual acceptance capture for #449: the pause move reference names the
// side-change dash. Scene B (versus, boxer P1 + worker P2): the pause guide
// of both seats in RU and EN, the dash row next to the block row. Scene A
// (practice.html free session): the controlled fighter's list in RU and EN.
// Usage: node tests/capture-issue-449.mjs <baseUrl> <outDir>
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4297/mu-boxer';
const out = process.argv[3] ?? '/tmp/opencode/issue-449/shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

async function versusGuide(locale, seat) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale, soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
  }));
  await page.goto(`${base}/game.html`);
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 20_000 });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  await page.locator(`#versus-guide-${seat}`).click();
  await page.waitForTimeout(400);
  // The defense rows sit below the fold: scroll the list itself, then shoot the full viewport.
  await page.evaluate(() => { const el = document.querySelector('#versus-guide-list'); if (el) el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${out}/versus-guide-${seat}-${locale}-1366x768.png` });
  const rows = await page.locator('#versus-guide-list li').allTextContents();
  await context.close();
  return rows;
}

async function freeGuide(locale) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale, soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
  }));
  await page.goto(`${base}/practice.html`);
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-loaded') === 'true', null, { timeout: 30_000 });
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-practice-mode') === 'free', null, { timeout: 20_000 });
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-guide').click();
  await page.waitForTimeout(400);
  await page.evaluate(() => { const el = document.querySelector('#practice-free-guide-list'); if (el) el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${out}/free-guide-${locale}-1366x768.png` });
  const rows = await page.locator('#practice-free-guide-list .practice-free-guide-item').allTextContents();
  await context.close();
  return rows;
}

for (const locale of ['ru', 'en']) {
  for (const seat of ['p1', 'p2']) {
    const rows = await versusGuide(locale, seat);
    console.log(`== versus ${seat} ${locale}`);
    for (const row of rows) console.log('  ', JSON.stringify(row));
  }
  const rows = await freeGuide(locale);
  console.log(`== free ${locale}`);
  for (const row of rows) console.log('  ', JSON.stringify(row));
}
await browser.close();
