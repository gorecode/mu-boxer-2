// Visual acceptance capture for #320: full-viewport states of the six DEV
// pages and the scene viewer, showing the explicit way home and the Escape
// return actions. Real keyboard and pointer, no fake clocks; russian locale.
// Usage: node tests/capture-issue-320.mjs <baseUrl> <outDir>
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4197/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-320-'));
// The revision without the panel records only the masthead states.
const withPanel = !process.argv[4]?.includes('no-panel');
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

async function withPage(width, height, fn) {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'ru-RU' });
  const page = await context.newPage();
  await fn(page);
  await context.close();
}

/** Opens the page and waits until the page bootstrap mounted the panel root. */
async function open(page, url) {
  await page.goto(`${base}/${url}`);
  if (withPanel) await page.waitForSelector('#return-panel', { state: 'attached' });
  await page.waitForTimeout(250);
}

const pages = [
  ['scenes', 'scenes.html'],
  ['animations', 'animations.html'],
  ['replay', 'replay.html'],
  ['camera-lab', 'camera-lab.html'],
  ['lighting-lab', 'lighting-lab.html'],
  ['getup-lab', 'getup-lab.html'],
];

// 1. The masthead with the way home, compact phones.
for (const [name, url] of pages) {
  await withPage(320, 568, async (page) => {
    await open(page, url);
    await page.screenshot({ path: `${out}/${name}-masthead-320x568-ru.png` });
    console.log(`${name} 320x568 masthead captured`);
  });
}

// 2. The masthead on desktop for the viewer and one lab.
for (const [name, url] of [['scenes', 'scenes.html'], ['camera-lab', 'camera-lab.html']]) {
  await withPage(1366, 768, async (page) => {
    await open(page, url);
    await page.screenshot({ path: `${out}/${name}-masthead-1366x768-ru.png` });
    console.log(`${name} 1366x768 masthead captured`);
  });
}

// 3. The Escape panel over every page, compact phone.
if (withPanel) for (const [name, url] of pages) {
  await withPage(320, 568, async (page) => {
    await open(page, url);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#return-panel:not([hidden])');
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${out}/${name}-escape-panel-320x568-ru.png` });
    console.log(`${name} 320x568 escape panel captured`);
  });
}

// 4. The panel on desktop and low landscape for the viewer and one lab.
if (withPanel) for (const [label, url, width, height] of [
  ['scenes-escape-panel-1366x768', 'scenes.html', 1366, 768],
  ['camera-lab-escape-panel-1366x768', 'camera-lab.html', 1366, 768],
  ['camera-lab-escape-panel-844x390', 'camera-lab.html', 844, 390],
]) {
  await withPage(width, height, async (page) => {
    await open(page, url);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#return-panel:not([hidden])');
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${out}/${label}-ru.png` });
    console.log(`${label} captured`);
  });
}

// 5. The reference disclosure open: the first Escape closes this layer first.
if (withPanel) await withPage(320, 568, async (page) => {
  await open(page, 'animations.html');
  await page.locator('#viewer-reference > summary').click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${out}/animations-reference-open-320x568-ru.png` });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${out}/animations-reference-closed-320x568-ru.png` });
  console.log('animations reference layer captured');
});

await browser.close();
console.log('done');
