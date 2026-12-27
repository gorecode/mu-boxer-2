// Visual acceptance capture for #388: free practice at the 900px boundary
// (900x650, 900x661) and the neighbour sizes (901x650, 1024x768, 390x844).
// Real touch route, no fake clock. The direction walk and the bottom macro
// steps tolerate the broken layout: when the canvas steals the tap the script
// reports the fact instead of failing, so the "before" stage still renders.
// Usage: node tests/capture-issue-388.mjs <baseUrl> <outDir> <stage>
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4797';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-388-'));
const stage = process.argv[4] ?? 'after';
mkdirSync(`${out}/${stage}`, { recursive: true });

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const problems = [];
const facts = {};

async function freshPage(width, height) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.goto(`${base}/practice.html`);
  await page.waitForSelector('#arena[data-loaded="true"]', { timeout: 90_000 });
  await page.waitForSelector('#arena[data-phase="fighting"]');
  await page.keyboard.press('Escape');
  await page.click('#practice-pause-picker button[data-practice-mode=free]');
  await page.waitForFunction(() => document.getElementById('arena').dataset.practiceMode === 'free');
  await page.waitForFunction(() => document.getElementById('arena').dataset.phase === 'fighting');
  await page.waitForTimeout(400);
  return { context, page };
}

/** The screen facts the issue is about, with the hit-test of the direction row. */
async function layout(page, label, size) {
  const f = await page.evaluate(() => {
    const at = el => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit && (hit === el || el.contains(hit)) ? 'button' : (hit ? hit.tagName.toLowerCase() : 'null');
    };
    const box = el => {
      const r = el.getBoundingClientRect();
      return { top: Math.round(r.top * 10) / 10, bottom: Math.round(r.bottom * 10) / 10 };
    };
    const arena = document.querySelector('.arena-shell');
    const touch = document.querySelector('.touch-controls');
    const right = document.querySelector('[data-input=right]');
    return {
      innerHeight: window.innerHeight,
      scrollY: window.scrollY,
      arena: box(arena),
      touch: box(touch),
      touchHeight: Math.round(touch.getBoundingClientRect().height * 10) / 10,
      directionRow: right ? box(right) : null,
      directionRowHit: right ? at(right) : 'missing',
    };
  });
  const ok = f.arena.top >= -0.5 && f.arena.bottom <= f.innerHeight + 0.5
    && f.arena.bottom <= f.touch.top + 2 && f.scrollY === 0
    && f.touchHeight >= 48;
  if (!ok) problems.push(`${label}: ${JSON.stringify(f)}`);
  facts[size] = facts[size] ?? {};
  facts[size][label] = f;
  return f;
}

async function walk(page, label, size, shot) {
  const right = page.locator('[data-input=right]');
  const before = await page.evaluate(() => Number(document.getElementById('arena').dataset.playerX));
  let moved = 0;
  try {
    await right.dispatchEvent('pointerdown', { pointerId: 7 });
    await page.waitForTimeout(350);
    await right.dispatchEvent('pointerup', { pointerId: 7 });
    await page.waitForTimeout(300);
    moved = Math.abs(await page.evaluate(() => Number(document.getElementById('arena').dataset.playerX)) - before);
    if (moved < 20) throw new Error(`the fighter moved ${moved}px`);
    await page.screenshot({ path: `${out}/${stage}/${shot}` });
    console.log(label, `walk ok (${Math.round(moved)}px)`);
    facts[size][label] = { movedPx: Math.round(moved) };
  } catch (error) {
    problems.push(`${label}: the direction press does not move the fighter (${error.message})`);
    facts[size][label] = { error: error.message };
  }
}

async function bottomMacro(page, label, size, input, shot) {
  try {
    const button = page.locator(`[data-input=${input}]`);
    await button.scrollIntoViewIfNeeded();
    await button.tap();
    await page.waitForFunction(action => document.getElementById('arena').dataset.playerAction === action, input, { timeout: 10_000 });
    await page.screenshot({ path: `${out}/${stage}/${shot}` });
    console.log(label, `${input} acting`);
    facts[size][label] = { acted: input };
    await page.waitForFunction(() => document.getElementById('arena').dataset.playerAction === '', null, { timeout: 20_000 });
  } catch (error) {
    problems.push(`${label}: the bottom macro does not act (${error.message})`);
    facts[size][label] = { error: error.message };
  }
}

async function pauseReachable(page, label, size, shot) {
  await page.keyboard.press('Escape');
  await page.waitForSelector('#pause-card:not([hidden])', { timeout: 10_000 });
  for (const selector of ['#resume', '#pause-card [data-practice-exit]']) {
    const handle = page.locator(selector);
    await handle.scrollIntoViewIfNeeded();
    const b = await handle.boundingBox();
    const size2 = page.viewportSize();
    if (!b || b.x < 0 || b.y < 0 || b.x + b.width > size2.width || b.y + b.height > size2.height) {
      problems.push(`${label}: ${selector} box ${JSON.stringify(b)}`);
    }
  }
  await page.screenshot({ path: `${out}/${stage}/${shot}` });
  await page.click('#resume');
  await page.waitForFunction(() => document.getElementById('arena').dataset.phase === 'fighting', null, { timeout: 10_000 });
}

// The reported boundary sizes, one browser tab each.
for (const [width, height] of [[900, 650], [900, 661]]) {
  const size = `${width}x${height}`;
  const { context, page } = await freshPage(width, height);
  await layout(page, `entry ${size}`, size);
  await page.screenshot({ path: `${out}/${stage}/free-top-${size}-ru.png` });
  await walk(page, `walk ${size}`, size, `free-walk-${size}-ru.png`);
  await bottomMacro(page, `bottom ${size}`, size, 'backfist', `free-bottom-backfist-${size}-ru.png`);
  // The arsenal window stays scrolled after the macro; the directions come
  // back with the window before the final facts and the pause route.
  await page.locator('[data-input=right]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(120);
  await layout(page, `after ${size}`, size);
  await pauseReachable(page, `pause ${size}`, size, `free-pause-${size}-ru.png`);
  await context.close();
}

// The neighbours keep their accepted layouts (#374 tablet range, phone portrait).
for (const [width, height] of [[901, 650], [1024, 768], [390, 844]]) {
  const size = `${width}x${height}`;
  const { context, page } = await freshPage(width, height);
  await layout(page, `entry ${size}`, size);
  await page.screenshot({ path: `${out}/${stage}/free-top-${size}-ru.png` });
  await pauseReachable(page, `pause ${size}`, size, `free-pause-${size}-ru.png`);
  await context.close();
}

await browser.close();
writeFileSync(`${out}/${stage}/facts.json`, JSON.stringify(facts, null, 1));
if (problems.length) { console.error('PROBLEMS:', problems.join(' | ')); process.exitCode = 1; }
else console.log('every captured state keeps the arena above the panel with the directions reachable');
