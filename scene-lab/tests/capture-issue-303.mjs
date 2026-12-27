// Visual acceptance capture for #303: real touch route, no fake clock.
// Usage: node tests/capture-issue-303.mjs <baseUrl> <outDir>
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4567/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-303-'));
mkdirSync(`${out}/after`, { recursive: true });

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const overflow = [];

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
  for (let i = 0; i < 300 && await read(page, key) !== want; i++) await page.waitForTimeout(50);
  if (await read(page, key) !== want) throw new Error(`arena data-${key} never became "${want}"`);
}
async function expectNoOverflow(page, label) {
  const ok = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  if (!ok) overflow.push(label);
}
/** One tap drives one technique; the shot lands while the move is still on screen. */
async function tapMove(page, input, kind, shot) {
  await page.locator(`[data-input=${input}]`).tap();
  await waitAttr(page, 'playerAction', kind);
  const panel = await page.evaluate(() => [...document.querySelectorAll('.technique-controls button[data-lesson-needed="true"]')]
    .map(button => `${button.dataset.input}="${button.textContent}"`));
  console.log(`${shot}: tap ${input} -> ${kind}`, JSON.stringify(panel));
  if (shot) await page.screenshot({ path: `${out}/after/${shot}.png` });
  await page.waitForTimeout(2000);
  await waitAttr(page, 'playerAction', '');
}
const panelState = page => page.evaluate(() => ({
  leadKick: document.querySelector('[data-input=leadKick]')?.textContent,
  rearKick: document.querySelector('[data-input=rearKick]')?.textContent,
  heelSlideShown: !document.querySelector('[data-input=heelSlide]')?.closest('hidden') &&
    getComputedStyle(document.querySelector('[data-input=heelSlide]')).display !== 'none',
  thrustShown: getComputedStyle(document.querySelector('[data-input=thrust]')).display !== 'none',
  upVisibility: getComputedStyle(document.querySelector('[data-input=up]')).visibility,
  dodgeVisibility: getComputedStyle(document.querySelector('[data-input=dodge]')).visibility,
}));

async function goFreeWorker(page) {
  await page.keyboard.press('Escape');
  await page.click('#practice-pause-picker button[data-practice-mode=free]');
  await waitAttr(page, 'practiceMode', 'free');
  await waitAttr(page, 'phase', 'fighting');
  await page.keyboard.press('Escape');
  await page.click('#practice-free-setup button[data-player=worker]');
  await waitAttr(page, 'freePlayer', 'worker');
  await waitAttr(page, 'phase', 'fighting');
  await page.waitForTimeout(600);
  console.log('worker panel:', JSON.stringify(await panelState(page)));
}

// Route 1 — the reported route, fixed: driven Worker at 320x568, every shown macro fires.
const phone = await freshPage(320, 568);
await expectNoOverflow(phone.page, 'lesson 320x568 ru');
await phone.page.screenshot({ path: `${out}/after/panel-boxer-lesson-320x568-ru.png` });
await goFreeWorker(phone.page);
await expectNoOverflow(phone.page, 'free worker 320x568 ru');
await tapMove(phone.page, 'thrust', 'thrust', 'panel-worker-thrust-320x568-ru.png');
await tapMove(phone.page, 'dirtFlick', 'dirtFlick', 'panel-worker-dirtflick-320x568-ru.png');
await tapMove(phone.page, 'leadKick', 'sweep', 'panel-worker-sweep-320x568-ru.png');

// Route 2 — the same driven Worker in low landscape, both Worker recipes on tap.
await phone.page.setViewportSize({ width: 844, height: 390 });
await phone.page.waitForTimeout(300);
await expectNoOverflow(phone.page, 'free worker 844x390 ru');
await tapMove(phone.page, 'lowHigh', 'lowHigh', 'panel-worker-lowhigh-844x390-ru.png');
await tapMove(phone.page, 'rearKick', 'overhead', 'panel-worker-overhead-844x390-ru.png');
await phone.context.close();

// Route 3 — back to the driven Boxer at 844x390: the Boxer panel returns and fires.
const wide = await freshPage(844, 390);
await goFreeWorker(wide.page);
await wide.page.keyboard.press('Escape');
await wide.page.click('#practice-free-setup button[data-player=boxer]');
await waitAttr(wide.page, 'freePlayer', 'boxer');
await waitAttr(wide.page, 'phase', 'fighting');
await wide.page.waitForTimeout(600);
console.log('boxer panel:', JSON.stringify(await panelState(wide.page)));
await expectNoOverflow(wide.page, 'free boxer 844x390 ru');
await tapMove(wide.page, 'heelSlide', 'heelSlide', 'panel-boxer-heelslide-844x390-ru.png');

// Route 4 — the dummy becomes the Worker, then the return to the lesson restores the Boxer panel.
await wide.page.keyboard.press('Escape');
await wide.page.click('#practice-free-setup button[data-dummy=worker]');
await waitAttr(wide.page, 'freeDummy', 'worker');
await waitAttr(wide.page, 'phase', 'fighting');
await wide.page.waitForTimeout(400);
await wide.page.keyboard.press('Escape');
await wide.page.click('#practice-pause-picker button[data-practice-lesson=combo]');
await waitAttr(wide.page, 'practiceMode', 'lesson');
await waitAttr(wide.page, 'phase', 'fighting');
await wide.page.waitForTimeout(400);
console.log('lesson panel:', JSON.stringify(await panelState(wide.page)));
await expectNoOverflow(wide.page, 'lesson 844x390 ru');
await wide.page.screenshot({ path: `${out}/after/panel-boxer-lesson-844x390-ru.png` });
await wide.context.close();

await browser.close();
if (overflow.length) { console.error('HORIZONTAL OVERFLOW:', overflow.join(', ')); process.exitCode = 1; }
else console.log('no horizontal overflow in captured states');
