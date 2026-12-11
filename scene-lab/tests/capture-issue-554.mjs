// Evidence capture for #554: spin and dirtFlick whiff scenes staged across the arena.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4560/mu-boxer/';
const out = process.argv[3] ?? '/tmp/opencode/issue-554/shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const STEP = 1 / 120;

async function open(page, url, { width = 1366, height = 768 } = {}) {
  await page.setViewportSize({ width, height });
  await page.goto(`${base}animations.html${url}`, { waitUntil: 'load' });
  await page.locator('#viewer-canvas[data-loaded="true"]').waitFor({ timeout: 60_000 });
}

const frame = page => page.locator('#viewer-canvas');
async function seek(page, seconds) {
  await page.locator('#viewer-range').fill(String(Math.round(seconds / STEP)));
  return {
    second: seconds,
    step: await frame(page).getAttribute('data-step'),
    total: await frame(page).getAttribute('data-total'),
    hp: await frame(page).getAttribute('data-target-hp'),
    guard: await frame(page).getAttribute('data-target-guard'),
    phase: await frame(page).getAttribute('data-phase'),
  };
}
async function shot(page, name) {
  await page.screenshot({ path: `${out}/${name}.jpg`, type: 'jpeg', quality: 82 });
}

const log = [];
for (const [width, height] of [[1366, 768], [390, 844]]) {
  const tag = `${width}x${height}`;
  const context = await browser.newContext({ locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();

  await open(page, '?char=worker&id=spin&out=whiff&zoom=1', { width, height });
  for (const [name, at] of [['contact', 0.9], ['second-window', 1.5], ['end', 2.9]]) {
    const data = await seek(page, at);
    await shot(page, `spin-whiff-${name}-${tag}`);
    log.push({ scene: 'spin:whiff', viewport: tag, shot: name, ...data });
  }

  await open(page, '?char=worker&id=dirtFlick&out=whiff&zoom=1', { width, height });
  for (const [name, at] of [['in-flight', 0.8], ['landed', 1.5], ['end', 2.2]]) {
    const data = await seek(page, at);
    await shot(page, `dirtFlick-whiff-${name}-${tag}`);
    log.push({ scene: 'dirtFlick:whiff', viewport: tag, shot: name, ...data });
  }
  await context.close();
}

// Selector route, the way the issue asks to exercise it: worker → spin → whiff.
{
  const context = await browser.newContext({ locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await open(page, '?zoom=1&t=0.05');
  await page.locator('#viewer-char').selectOption('worker');
  await page.locator('#viewer-scene').selectOption('spin');
  await page.locator('#viewer-outcome').selectOption('whiff');
  const data = await seek(page, 0.9);
  await shot(page, 'spin-whiff-selector-1366x768');
  log.push({ scene: 'spin:whiff via selector', viewport: '1366x768', shot: 'selector', ...data });
  await context.close();
}
console.log(JSON.stringify(log, null, 2));
await browser.close();
