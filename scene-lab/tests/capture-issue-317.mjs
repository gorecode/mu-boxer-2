// Visual acceptance capture for #317: real-clock states of the compact
// cutscene pause menu. Usage: node tests/capture-issue-317.mjs <baseUrl> <outDir>
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4197/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-317-'));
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
  await fn(page);
  await context.close();
}

async function openIntro(page) {
  await page.locator('#new-game').click();
  await page.waitForSelector('#game-scene[data-load="ready"]', { timeout: 90_000 });
  await page.waitForSelector('#game-scene[data-playing="true"]');
  await page.waitForTimeout(2600);
}

for (const [label, width, height] of sizes) {
  await withPage(width, height, async (page) => {
    await openIntro(page);
    // 1. Playing intro with the corner toggle.
    await page.screenshot({ path: `${out}/intro-playing-${label}.png` });
    // 2. The pause menu open on the same intro.
    await page.keyboard.press('Escape');
    await page.waitForSelector('#game-scene[data-menu="open"]');
    await page.screenshot({ path: `${out}/intro-menu-open-${label}.png` });
    // 3. Resume, skip the intro, open the menu on the prologue.
    await page.keyboard.press('Escape');
    await page.locator('#stage').focus();
    await page.keyboard.down('Space');
    await page.waitForTimeout(900);
    await page.keyboard.up('Space');
    await page.waitForSelector('#game-scene[data-scene="prologue"][data-load="ready"]', { timeout: 90_000 });
    await page.waitForSelector('#game-scene[data-playing="true"]');
    await page.waitForTimeout(2500);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#game-scene[data-menu="open"]');
    await page.screenshot({ path: `${out}/scene-menu-open-${label}.png` });
    console.log(`${label}: intro/scene states captured`);
  });
}

// Error state with the menu open, on one phone size.
{
  const [label, width, height] = ['390x844', 390, 844];
  const context = await browser.newContext({ viewport: { width, height }, locale: 'ru-RU' });
  const page = await context.newPage();
  await page.route('**/art/intro-*.webp', (route) => route.abort());
  await page.goto(`${base}/game.html`);
  await page.waitForSelector('body[data-screen="menu"]');
  await page.locator('#backstory').click();
  await page.waitForSelector('#game-scene[data-load="error"]', { timeout: 90_000 });
  await page.keyboard.press('Escape');
  await page.waitForSelector('#game-scene[data-menu="open"]');
  await page.screenshot({ path: `${out}/intro-error-menu-open-${label}.png` });
  console.log(`${label}: error state captured`);
  await context.close();
}

// Loading state with the menu open, on the desktop size.
{
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'ru-RU' });
  const page = await context.newPage();
  await page.route('**/art/*.webp', () => {});
  await page.goto(`${base}/game.html`);
  await page.waitForSelector('body[data-screen="menu"]');
  await page.locator('#backstory').click();
  await page.waitForSelector('#game-scene[data-load="loading"]');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#game-scene[data-menu="open"]');
  await page.screenshot({ path: `${out}/intro-loading-menu-open-1366x768.png` });
  console.log('1366x768: loading state captured');
  await context.close();
}

await browser.close();
console.log('done');
