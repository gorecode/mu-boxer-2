// Visual acceptance capture for #463: the versus pause guide quotes the
// active touch panel's button names. Four states — Worker and Boxer touch
// seats in RU and EN at 844×390 — each with the arena panel and the pause
// guide (list top, then scrolled to the end). Usage:
// node tests/capture-issue-463.mjs <baseUrl> <outDir>
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4331/mu-boxer';
const out = process.argv[3] ?? '/tmp/opencode/issue-463/shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

async function capture(card, locale) {
  const context = await browser.newContext({
    viewport: { width: 844, height: 390 },
    hasTouch: true,
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale, soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
  }));
  await page.goto(`${base}/game.html?renderScale=0.25`);
  await page.locator('#versus').tap();
  await page.locator('#versus-mode-cpu').tap();
  await page.locator('#versus-seat-p1').tap();
  await page.locator(`#versus-card-${card}`).tap();
  await page.locator('#versus-ready-p1').tap();
  await page.locator('#versus-ready-p2').tap();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 30_000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/panel-${card}-${locale}-844x390.png` });
  const panelButtons = await page.locator('.versus-fight .touch-controls button:visible').allTextContents();

  await page.locator('#pause').tap();
  await page.locator('#pause-guide').tap();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${out}/guide-top-${card}-${locale}-844x390.png` });
  await page.evaluate(() => { const el = document.querySelector('#versus-guide-list'); if (el) el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${out}/guide-end-${card}-${locale}-844x390.png` });
  const guideRows = await page.locator('#versus-guide-list li').allTextContents();
  const commands = await page.locator('#versus-guide-list li > span:last-child').allTextContents();
  await context.close();
  return { panelButtons, guideRows, commands };
}

for (const locale of ['ru', 'en']) {
  for (const card of ['worker', 'boxer']) {
    const state = await capture(card, locale);
    console.log(`== ${card} ${locale} panel buttons: ${JSON.stringify(state.panelButtons)}`);
    console.log(`== ${card} ${locale} guide commands: ${JSON.stringify(state.commands)}`);
  }
}
await browser.close();
