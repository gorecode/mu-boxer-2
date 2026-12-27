// Visual acceptance capture for #356: the free-practice screen at tall phone
// portrait before and after the bounded one-screen layout. Real touch route,
// no fake clock. Usage: node tests/capture-issue-356.mjs <baseUrl> <outDir> <stage>
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4567/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-356-'));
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

// Route 1 — the issue route at 390x844: the Boxer drives, «Бэкфист» is the bottom row.
const phone = await freshPage(390, 844);
await phone.page.keyboard.press('Escape');
await phone.page.click('#practice-pause-picker button[data-practice-mode=free]');
await waitAttr(phone.page, 'practiceMode', 'free');
await waitAttr(phone.page, 'phase', 'fighting');
await phone.page.waitForTimeout(400);
await layout(phone.page, 'free entry 390x844');
await phone.page.screenshot({ path: `${out}/${stage}/free-top-boxer-390x844-ru.png` });
await tapBottom(phone.page, 'backfist', 'boxer backfist 390x844', 'free-bottom-backfist-390x844-ru.png');

// Composition change: the driven Worker answers its own bottom macro.
await phone.page.keyboard.press('Escape');
await phone.page.click('#practice-free-setup button[data-player=worker]');
await waitAttr(phone.page, 'freePlayer', 'worker');
await waitAttr(phone.page, 'phase', 'fighting');
await phone.page.waitForTimeout(400);
await tapBottom(phone.page, 'dirtFlick', 'worker dirt flick 390x844', 'free-bottom-dirtflick-390x844-ru.png');
// A fixed lesson keeps the same screen contract at the reported size.
await phone.page.keyboard.press('Escape');
await phone.page.click('#practice-pause-picker button[data-practice-lesson=heelSwap]');
await waitAttr(phone.page, 'practiceMode', 'lesson');
await waitAttr(phone.page, 'lessonScenario', 'heelSwap');
await waitAttr(phone.page, 'phase', 'fighting');
await phone.page.waitForTimeout(400);
await tapBottom(phone.page, 'leadKick', 'heel-swap lesson lead kick 390x844', 'lesson-leadkick-390x844-ru.png');
await phone.context.close();

// Route 2 — the other phone sizes keep the route working, still with the Worker seat.
for (const [width, height] of [[320, 568], [844, 390], [768, 1024]]) {
  const { context, page } = await freshPage(width, height);
  await page.keyboard.press('Escape');
  await page.click('#practice-pause-picker button[data-practice-mode=free]');
  await waitAttr(page, 'practiceMode', 'free');
  await waitAttr(page, 'phase', 'fighting');
  await page.keyboard.press('Escape');
  await page.click('#practice-free-setup button[data-player=worker]');
  await waitAttr(page, 'freePlayer', 'worker');
  await waitAttr(page, 'phase', 'fighting');
  await page.waitForTimeout(400);
  await tapBottom(page, 'dirtFlick', `worker dirt flick ${width}x${height}`, `free-bottom-dirtflick-${width}x${height}-ru.png`);
  await context.close();
}

await browser.close();
if (problems.length) { console.error('ARENA/SCROLL PROBLEMS:', problems.join(' | ')); process.exitCode = 1; }
else console.log('arena fully visible and the document unmoved in every captured state');
