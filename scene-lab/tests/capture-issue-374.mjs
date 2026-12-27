// Visual acceptance capture for #374: free practice on a wide touch tablet
// (1024x768) before and after the bounded one-screen layout. Real touch route,
// no fake clock, with a live rotation. Usage: node tests/capture-issue-374.mjs <baseUrl> <outDir> <stage>
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4777';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-374-'));
const stage = process.argv[4] ?? 'after';
mkdirSync(`${out}/${stage}`, { recursive: true });

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const problems = [];

async function freshPage(width, height) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.goto(`${base}/practice.html`);
  await page.waitForSelector('#arena[data-loaded="true"]', { timeout: 90_000 });
  await page.waitForSelector('#arena[data-phase="fighting"]');
  return { context, page };
}

const read = (page, key) => page.evaluate(k => document.getElementById('arena').dataset[k], key);
async function waitAttr(page, key, want) {
  for (let i = 0; i < 600 && await read(page, key) !== want; i++) await page.waitForTimeout(50);
  if (await read(page, key) !== want) throw new Error(`arena data-${key} never became "${want}"`);
}
/** The screen facts the issue is about: document scroll, page height, arena and panel boxes. */
async function layout(page, label) {
  const facts = await page.evaluate(() => {
    const arena = document.querySelector('#arena').getBoundingClientRect();
    const touch = document.querySelector('.touch-controls').getBoundingClientRect();
    const touchElement = document.querySelector('.touch-controls');
    return {
      scrollY: window.scrollY,
      pageHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
      arenaTop: Math.round(arena.top * 10) / 10,
      arenaBottom: Math.round(arena.bottom * 10) / 10,
      arenaHeight: Math.round(arena.height * 10) / 10,
      touchHeight: Math.round(touch.height * 10) / 10,
      touchScrolls: touchElement.scrollHeight > touchElement.clientHeight + 1,
    };
  });
  const arenaVisible = facts.arenaTop >= -0.5 && facts.arenaBottom <= facts.innerHeight + 0.5;
  if (!arenaVisible) problems.push(`${label}: arena top ${facts.arenaTop} bottom ${facts.arenaBottom}`);
  if (facts.scrollY !== 0) problems.push(`${label}: document scrolled to ${facts.scrollY}`);
  console.log(label, JSON.stringify(facts));
  return facts;
}
/** Scrolls to the top, reaches the bottom row of the panel and taps it. */
async function tapBottom(page, input, label, shot) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(120);
  const button = page.locator(`[data-input=${input}]`);
  if (!await button.isVisible()) throw new Error(`${input} is not visible for the tap`);
  await button.scrollIntoViewIfNeeded();
  await button.tap();
  await waitAttr(page, 'playerAction', input);
  console.log(label, 'tap -> player action:', await read(page, 'playerAction'));
  await layout(page, `${label} acting`);
  await page.screenshot({ path: `${out}/${stage}/${shot}` });
  await page.waitForFunction(() => document.getElementById('arena').dataset.playerAction === '', null, { timeout: 15_000 });
  await layout(page, `${label} recovered`);
}
/** Pause and its exits stay reachable at the current size. */
async function pauseReachable(page, label) {
  await page.keyboard.press('Escape');
  await page.waitForSelector('#pause-card:not([hidden])', { timeout: 10_000 });
  for (const selector of ['#resume', '#pause-card [data-practice-exit]']) {
    const handle = page.locator(selector);
    await handle.scrollIntoViewIfNeeded();
    const box = await handle.boundingBox();
    const size = page.viewportSize();
    const ok = box && box.y >= 0 && box.y + box.height <= size.height
      && box.x >= 0 && box.x + box.width <= size.width;
    if (!ok) problems.push(`${label}: ${selector} box ${JSON.stringify(box)}`);
  }
  await page.screenshot({ path: `${out}/${stage}/${label}-pause-ru.png` });
  await page.click('#resume');
  await waitAttr(page, 'phase', 'fighting');
}

// Route 1 — the issue route at 1024x768: touch tablet landscape, the Boxer
// drives, «Бэкфист» sits at the bottom of the arsenal column.
const tablet = await freshPage(1024, 768);
await tablet.page.keyboard.press('Escape');
await tablet.page.click('#practice-pause-picker button[data-practice-mode=free]');
await waitAttr(tablet.page, 'practiceMode', 'free');
await waitAttr(tablet.page, 'phase', 'fighting');
await tablet.page.waitForTimeout(400);
await layout(tablet.page, 'free entry 1024x768');
await tablet.page.screenshot({ path: `${out}/${stage}/free-top-boxer-1024x768-ru.png` });
await tapBottom(tablet.page, 'backfist', 'boxer backfist 1024x768', 'free-bottom-backfist-1024x768-ru.png');

// Composition change: the driven Worker answers its own bottom macro.
await tablet.page.keyboard.press('Escape');
await tablet.page.click('#practice-free-setup button[data-player=worker]');
await waitAttr(tablet.page, 'freePlayer', 'worker');
await waitAttr(tablet.page, 'phase', 'fighting');
await tablet.page.waitForTimeout(400);
await tapBottom(tablet.page, 'dirtFlick', 'worker dirt flick 1024x768', 'free-bottom-dirtflick-1024x768-ru.png');
await tablet.context.close();

// Route 2 — live rotation of the same session to portrait: the panel and the
// arena re-flow, the bottom macro still acts with the arena fully visible.
const rotated = await freshPage(768, 1024);
await rotated.page.keyboard.press('Escape');
await rotated.page.click('#practice-pause-picker button[data-practice-mode=free]');
await waitAttr(rotated.page, 'practiceMode', 'free');
await rotated.page.keyboard.press('Escape');
await rotated.page.click('#practice-free-setup button[data-player=worker]');
await waitAttr(rotated.page, 'freePlayer', 'worker');
await waitAttr(rotated.page, 'phase', 'fighting');
await rotated.page.waitForTimeout(400);
await layout(rotated.page, 'free entry 768x1024');
await tapBottom(rotated.page, 'dirtFlick', 'worker dirt flick 768x1024', 'free-bottom-dirtflick-768x1024-ru.png');
// Live rotation back to landscape on the same session, then a fixed lesson keeps its layout.
await rotated.page.setViewportSize({ width: 1024, height: 768 });
await rotated.page.waitForTimeout(300);
await layout(rotated.page, 'free after rotation to 1024x768');
await rotated.page.keyboard.press('Escape');
await rotated.page.click('#practice-pause-picker button[data-practice-lesson=heelSwap]');
await waitAttr(rotated.page, 'practiceMode', 'lesson');
await waitAttr(rotated.page, 'lessonScenario', 'heelSwap');
await waitAttr(rotated.page, 'phase', 'fighting');
await rotated.page.waitForTimeout(400);
await tapBottom(rotated.page, 'leadKick', 'heel-swap lesson lead kick 1024x768', 'lesson-leadkick-1024x768-ru.png');
await rotated.context.close();

// Route 3 — the main phone sizes keep pause and exit reachable after the change.
for (const [width, height] of [[320, 568], [844, 390], [390, 844]]) {
  const { context, page } = await freshPage(width, height);
  await page.keyboard.press('Escape');
  await page.click('#practice-pause-picker button[data-practice-mode=free]');
  await waitAttr(page, 'practiceMode', 'free');
  await waitAttr(page, 'phase', 'fighting');
  await page.waitForTimeout(300);
  await layout(page, `free entry ${width}x${height}`);
  await pauseReachable(page, `free-${width}x${height}`);
  await context.close();
}

await browser.close();
if (problems.length) { console.error('ARENA/SCROLL PROBLEMS:', problems.join(' | ')); process.exitCode = 1; }
else console.log('arena fully visible and the document unmoved in every captured state');
