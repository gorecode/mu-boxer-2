// Visual acceptance capture for #349: real touch route, no fake clock.
// Usage: node tests/capture-issue-349.mjs <baseUrl> <outDir>
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4567/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-349-'));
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
  for (let i = 0; i < 600 && await read(page, key) !== want; i++) await page.waitForTimeout(50);
  if (await read(page, key) !== want) throw new Error(`arena data-${key} never became "${want}"`);
}
async function waitVisible(page, input) {
  for (let i = 0; i < 300 && !await page.locator(`[data-input=${input}]`).isVisible(); i++) await page.waitForTimeout(50);
}
async function expectNoOverflow(page, label) {
  const ok = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  if (!ok) overflow.push(label);
}
const panelState = page => page.evaluate(() => ({
  leadKick: document.querySelector('[data-input=leadKick]')?.textContent,
  rearKick: document.querySelector('[data-input=rearKick]')?.textContent,
  thrustShown: getComputedStyle(document.querySelector('[data-input=thrust]')).display !== 'none',
  longShown: getComputedStyle(document.querySelector('[data-input=long]')).display !== 'none',
  heelSlideShown: getComputedStyle(document.querySelector('[data-input=heelSlide]')).display !== 'none',
  needed: Object.fromEntries(['thrust', 'long', 'heelSlide', 'spin', 'lowHigh', 'dirtFlick']
    .map(input => [input, document.querySelector(`[data-input=${input}]`)?.getAttribute('data-lesson-needed')])),
}));
const recButton = (page, action) => page.locator(`#practice-free-setup button[data-rec=${action}]`);
/** Leaves a live free session on the default pair (Boxer drives, Worker dummy). */
async function goFree(page) {
  await page.keyboard.press('Escape');
  await page.click('#practice-pause-picker button[data-practice-mode=free]');
  await waitAttr(page, 'practiceMode', 'free');
  await waitAttr(page, 'phase', 'fighting');
  await page.waitForTimeout(400);
}

// Route 1 — the issue route at 390x844: Boxer drives, the Worker dummy records.
const phone = await freshPage(390, 844);
await goFree(phone.page);
await expectNoOverflow(phone.page, 'free entry 390x844 ru');
console.log('entry panel:', JSON.stringify(await panelState(phone.page)));
await phone.page.screenshot({ path: `${out}/after/rec-seat-entry-boxer-panel-390x844-ru.png` });

await phone.page.keyboard.press('Escape');
await recButton(phone.page, 'record').click();
await waitAttr(phone.page, 'freeRecorder', 'recording');
await waitVisible(phone.page, 'thrust');
await expectNoOverflow(phone.page, 'recording 390x844 ru');
console.log('recording panel:', JSON.stringify(await panelState(phone.page)));
await phone.page.screenshot({ path: `${out}/after/rec-seat-recording-worker-panel-390x844-ru.png` });

await phone.page.locator('[data-input=spin]').tap();
await waitAttr(phone.page, 'workerAction', 'spin');
console.log('recording tap -> worker action:', await read(phone.page, 'workerAction'));
await phone.page.screenshot({ path: `${out}/after/rec-seat-recording-spin-390x844-ru.png` });

await phone.page.keyboard.press('Escape');
await waitAttr(phone.page, 'phase', 'paused');
console.log('pause guide name:', await phone.page.locator('#practice-free-guide-name').textContent());
await phone.page.screenshot({ path: `${out}/after/rec-seat-pause-recording-390x844-ru.png` });
await recButton(phone.page, 'finish').click();
await waitAttr(phone.page, 'phase', 'fighting');
await waitAttr(phone.page, 'freeRecorder', 'idle');
console.log('slot:', await read(phone.page, 'freeRecorderSlot'), 'steps:', await read(phone.page, 'freeRecorderSteps'));
await waitVisible(phone.page, 'long');
console.log('after-finish panel:', JSON.stringify(await panelState(phone.page)));
await phone.page.screenshot({ path: `${out}/after/rec-seat-after-finish-boxer-panel-390x844-ru.png` });

await phone.page.locator('#practice-free-reset').click();
await phone.page.waitForTimeout(2500);
await phone.page.keyboard.press('Escape');
await recButton(phone.page, 'play').click();
await waitAttr(phone.page, 'freeRecorder', 'playing');
await waitAttr(phone.page, 'workerAction', 'spin');
console.log('replay action:', await read(phone.page, 'workerAction'), 'hp:', await phone.page.locator('#player-hp').textContent());
await phone.page.screenshot({ path: `${out}/after/rec-seat-replay-spin-390x844-ru.png` });
await phone.context.close();

// Route 2 — the mirrored pair (driven Worker, Boxer dummy): recording hands the panel to the dummy.
const mirrored = await freshPage(390, 844);
await goFree(mirrored.page);
await mirrored.page.keyboard.press('Escape');
await mirrored.page.click('#practice-free-setup button[data-player=worker]');
await waitAttr(mirrored.page, 'freePlayer', 'worker');
await waitAttr(mirrored.page, 'phase', 'fighting');
await mirrored.page.waitForTimeout(400);
await mirrored.page.keyboard.press('Escape');
await mirrored.page.click('#practice-free-setup button[data-dummy=boxer]');
await waitAttr(mirrored.page, 'freeDummy', 'boxer');
await waitAttr(mirrored.page, 'phase', 'fighting');
await mirrored.page.waitForTimeout(400);
await expectNoOverflow(mirrored.page, 'mirrored entry 390x844 ru');
console.log('mirrored entry panel:', JSON.stringify(await panelState(mirrored.page)));
await mirrored.page.screenshot({ path: `${out}/after/rec-seat-mirrored-entry-worker-panel-390x844-ru.png` });

await mirrored.page.keyboard.press('Escape');
await recButton(mirrored.page, 'record').click();
await waitAttr(mirrored.page, 'freeRecorder', 'recording');
await waitVisible(mirrored.page, 'heelSlide');
await expectNoOverflow(mirrored.page, 'mirrored recording 390x844 ru');
console.log('mirrored recording panel:', JSON.stringify(await panelState(mirrored.page)));
await mirrored.page.screenshot({ path: `${out}/after/rec-seat-mirrored-recording-boxer-panel-390x844-ru.png` });

await mirrored.page.locator('[data-input=long]').tap();
await waitAttr(mirrored.page, 'workerAction', 'long');
console.log('mirrored tap -> dummy action:', await read(mirrored.page, 'workerAction'));
await mirrored.page.screenshot({ path: `${out}/after/rec-seat-mirrored-recording-long-390x844-ru.png` });
await mirrored.context.close();

// Route 3 — the recording panel flip at the other layout borders.
for (const [width, height] of [[320, 568], [844, 390]]) {
  const { context: context3, page: page3 } = await freshPage(width, height);
  await goFree(page3);
  await page3.keyboard.press('Escape');
  await recButton(page3, 'record').click();
  await waitAttr(page3, 'freeRecorder', 'recording');
  await waitVisible(page3, 'thrust');
  await expectNoOverflow(page3, `recording ${width}x${height} ru`);
  console.log(`recording panel ${width}x${height}:`, JSON.stringify(await panelState(page3)));
  await page3.screenshot({ path: `${out}/after/rec-seat-recording-worker-panel-${width}x${height}-ru.png` });
  await page3.keyboard.press('Escape');
  await recButton(page3, 'cancel').click();
  await context3.close();
}

await browser.close();
if (overflow.length) { console.error('HORIZONTAL OVERFLOW:', overflow.join(', ')); process.exitCode = 1; }
else console.log('no horizontal overflow in captured states');
