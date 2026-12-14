// Evidence capture for #723: the Free Practice and Versus guide commands.
// Usage: node tests/capture-issue-723.mjs <baseUrl> <outDir>
// Captures full-viewport states: the keyboard guide with default caps (the
// block row and the picker note), the same guide with a remapped Light key,
// the side-swapped guide, and the Versus guide for both seats.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4297/mu-boxer';
const out = process.argv[3] ?? '/tmp/opencode/issue-723/shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

const practice = async (name, { remap = false } = {}) => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();
  if (remap) {
    await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
      version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false },
      controls: { keyboard: { p1: { light: ['KeyI'] } } },
    }));
  } else {
    await page.addInitScript(locale => localStorage.setItem('mu-boxer.locale', locale), 'ru');
  }
  await page.goto(`${base}/practice.html?renderScale=0.25`);
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-loaded') === 'true', null, { timeout: 90_000 });
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-practice-mode') === 'free', null, { timeout: 60_000 });
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-setup [data-player=officer]').click();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-free-player') === 'officer', null, { timeout: 60_000 });
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-guide').click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/${name}-keys-1366x768-ru-open.png` });
  // The list's bottom: the block row and the picker note below it.
  await page.evaluate(() => { const el = document.querySelector('#pause-card'); if (el) el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${out}/${name}-keys-1366x768-ru-bottom.png` });
  const rows = await page.locator('#practice-free-guide-list .practice-free-guide-item').allTextContents();
  await context.close();
  return rows;
};

const versus = async (name) => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.goto(`${base}/game.html?renderScale=0.25`);
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'countdown', null, { timeout: 60_000 });
  await page.waitForTimeout(4000);
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 60_000 });
  await page.keyboard.press('KeyA');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  await page.locator('#versus-guide-p2').click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/${name}-versus-p2-1366x768-ru.png` });
  const rows = await page.locator('#versus-guide-list li').allTextContents();
  await context.close();
  return rows;
};

const before = await practice('before');
const beforeRemap = await practice('before-remap', { remap: true });
const beforeVersus = await versus('before');
await browser.close();
console.log(JSON.stringify({ before, beforeRemap, beforeVersus }, null, 1));
