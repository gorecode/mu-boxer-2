// Evidence capture for #726: the shared combat guide rows and the touch groups
// of the two shells. Usage: node tests/capture-issue-726.mjs <baseUrl> <outDir>
// Full-viewport states of the changed surfaces: the Officer touch panel while
// fighting (the sweep group must sit together), the pause guide rows, the same
// after rotating an already-open game, and the 200% zoom fallback of the shared
// row. Run once against the main build and once against this branch's build.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4197/mu-boxer';
const out = process.argv[3] ?? '/tmp/opencode/issue-726/shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

const touchContext = (viewport, locale) => browser.newContext({ viewport, hasTouch: true, locale, deviceScaleFactor: 1 });

/** Free Practice with the Officer driven; returns the page still fighting. */
const openPractice = async (page) => {
  await page.goto(`${base}/practice.html?renderScale=0.25`);
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-loaded') === 'true', null, { timeout: 90_000 });
  await page.locator('#pause').tap();
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').tap();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-practice-mode') === 'free', null, { timeout: 60_000 });
  await page.locator('#pause').tap();
  await page.locator('#practice-free-setup [data-player=officer]').tap();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-free-player') === 'officer', null, { timeout: 60_000 });
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 30_000 });
};

/** Versus with the touch seat driving the Officer; returns the page fighting. */
const openVersus = async (page, locale) => {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale, soundEnabled: false, dev: { showHitboxes: false },
  }));
  await page.goto(`${base}/game.html?renderScale=0.25`);
  await page.locator('#versus').tap();
  await page.locator('#versus-mode-cpu').tap();
  await page.locator('#versus-seat-p1').tap();
  await page.locator('#versus-card-officer').tap();
  await page.locator('#versus-ready-p1').tap();
  await page.locator('#versus-ready-p2').tap();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'countdown', null, { timeout: 90_000 });
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 60_000 });
};

const practice = async (label) => {
  // The touch panel while fighting: the sweep group at its rest state.
  for (const [w, h] of [[320, 568], [390, 844], [844, 390]]) {
    const context = await touchContext({ width: w, height: h }, 'ru');
    const page = await context.newPage();
    await openPractice(page);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${label}-free-fighting-${w}x${h}-ru.png` });
    // Rotate the already-open game.
    await page.setViewportSize({ width: h, height: w });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${label}-free-fighting-rotated-${h}x${w}-ru.png` });
    await context.close();
  }
  // The shared guide rows inside the pause card.
  for (const [w, h, locale] of [[320, 568, 'ru'], [390, 844, 'ru'], [390, 844, 'en'], [844, 390, 'ru']]) {
    const context = await touchContext({ width: w, height: h }, locale);
    const page = await context.newPage();
    await openPractice(page);
    await page.locator('#pause').tap();
    await page.locator('#practice-free-guide').tap();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${label}-free-guide-${w}x${h}-${locale}.png` });
    await context.close();
  }
  // The 200% zoom fallback of the shared row.
  {
    const context = await touchContext({ width: 160, height: 284 }, 'ru');
    const page = await context.newPage();
    await openPractice(page);
    await page.locator('#pause').tap();
    await page.locator('#practice-free-guide').tap();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${label}-free-guide-zoom-160x284-ru.png` });
    await context.close();
  }
};

const versus = async (label) => {
  for (const [w, h] of [[320, 568], [390, 844], [844, 390]]) {
    const context = await touchContext({ width: w, height: h }, 'ru');
    const page = await context.newPage();
    await openVersus(page, 'ru');
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${label}-versus-fighting-${w}x${h}-ru.png` });
    await page.setViewportSize({ width: h, height: w });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${label}-versus-fighting-rotated-${h}x${w}-ru.png` });
    await context.close();
  }
  for (const [w, h, locale] of [[320, 568, 'ru'], [320, 568, 'en'], [844, 390, 'ru']]) {
    const context = await touchContext({ width: w, height: h }, locale);
    const page = await context.newPage();
    await openVersus(page, locale);
    await page.locator('#pause').tap();
    await page.locator('#pause-guide').tap();
    await page.locator('#versus-guide-p1').tap();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${label}-versus-guide-${w}x${h}-${locale}.png` });
    await context.close();
  }
  {
    const context = await touchContext({ width: 195, height: 422 }, 'ru');
    const page = await context.newPage();
    await openVersus(page, 'ru');
    await page.locator('#pause').tap();
    await page.locator('#pause-guide').tap();
    await page.locator('#versus-guide-p1').tap();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${label}-versus-guide-zoom-195x422-ru.png` });
    await context.close();
  }
};

const label = process.argv[4] ?? 'after';
await practice(label);
await versus(label);
await browser.close();
console.log(`captured ${label} states into ${out}`);
