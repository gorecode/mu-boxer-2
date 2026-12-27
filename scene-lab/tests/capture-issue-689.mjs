// Evidence capture for #689: the Officer crouch-kick controls in free practice.
// Real touch routes walk Practice -> Pause -> Free Practice -> Officer and then
// record the arsenal window and the four required controls at 320x568 and
// 390x844 in RU and EN, after a side swap and after rotating the same page.
// In the "after" mode it also runs the Down + Front Leg chord with Chrome's own
// touch pipeline and checks the arsenal did not scroll. Each shot is the full
// viewport; the ledger records the panel, arena, card and every control box.
// Usage: node tests/capture-issue-689.mjs <baseUrl> <outDir> <before|after>
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4600/mu-boxer/practice.html?renderScale=0.25';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-689-'));
const prefix = process.argv[4] === 'before' ? 'before' : 'after';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const sides = [[320, 568], [390, 844]];

async function openPractice(width, height, locale) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, locale: locale === 'ru' ? 'ru-RU' : 'en-US' });
  const page = await context.newPage();
  await page.addInitScript(value => localStorage.setItem('mu-boxer.locale', value), locale);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-13T09:00:00Z') });
  await page.goto(base);
  await page.waitForFunction(() => document.querySelector('#arena')?.dataset.loaded === 'true', null, { timeout: 60_000 });
  await page.waitForFunction(() => document.querySelector('#arena')?.dataset.phase === 'fighting', null, { timeout: 60_000 });
  await page.clock.pauseAt(new Date('2026-12-13T10:00:00Z'));
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').tap();
  await page.waitForFunction(() => document.querySelector('#arena')?.dataset.practiceMode === 'free', null, { timeout: 30_000 });
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-setup [data-player=officer]').tap();
  await page.waitForFunction(() => document.querySelector('#arena')?.dataset.freePlayer === 'officer', null, { timeout: 30_000 });
  const resume = page.locator('#resume');
  if (await resume.isVisible()) await resume.tap();
  await page.waitForFunction(() => document.querySelector('#arena')?.dataset.phase === 'fighting', null, { timeout: 30_000 });
  await page.clock.runFor(120);
  return { context, page };
}

/** Runs the game clock until `check` holds or the budget runs out. */
async function runUntil(page, limit, check) {
  for (let elapsed = 0; elapsed < limit; elapsed += 20) {
    await page.clock.runFor(20);
    if (await check()) return true;
  }
  return false;
}

/** The visible arsenal window and the geometry of every required control. */
const measure = page => page.evaluate(() => {
  const panel = document.querySelector('.practice-page > .touch-controls');
  const view = panel.getBoundingClientRect();
  const round = value => +value.toFixed(1);
  const box = element => {
    const rect = element.getBoundingClientRect();
    return { left: round(rect.left), top: round(rect.top), width: round(rect.width), height: round(rect.height), bottom: round(rect.bottom) };
  };
  const ledger = {
    viewport: { width: innerWidth, height: innerHeight },
    side: document.querySelector('#arena').dataset.freeSide,
    panel: { ...box(panel), scrollTop: panel.scrollTop, scrollHeight: panel.scrollHeight, clientHeight: panel.clientHeight },
    arena: box(document.querySelector('.arena-shell')),
    card: { ...box(document.querySelector('#practice-card')), scrollHeight: document.querySelector('#practice-card').scrollHeight, clientHeight: document.querySelector('#practice-card').clientHeight },
    controls: {},
  };
  for (const action of ['left', 'down', 'right', 'up', 'block', 'light', 'heavy', 'leadKick', 'rearKick', 'shot', 'shotDown', 'dogSummon']) {
    const element = panel.querySelector(`[data-input="${action}"]`);
    const rect = element.getBoundingClientRect();
    ledger.controls[action] = {
      ...box(element),
      insidePanel: rect.top >= view.top - 0.5 && rect.bottom <= view.bottom + 0.5 && rect.left >= view.left - 0.5 && rect.right <= view.right + 0.5,
      hidden: element.hidden || getComputedStyle(element).visibility === 'hidden',
      hit: document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest('[data-input]')?.dataset.input ?? null,
    };
  }
  return ledger;
});

/** Several real fingers through Chrome's touch pipeline, pressed one by one. */
async function chord(page, actions) {
  const cdp = await page.context().newCDPSession(page);
  const held = [];
  let id = 1;
  for (const action of actions) {
    const box = await page.locator(`.practice-page > .touch-controls [data-input="${action}"]`).boundingBox();
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: id++ };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [...held, point] });
    held.push(point);
    await page.clock.runFor(60);
  }
  const technique = held.pop();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [technique] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [...held] });
  await cdp.detach();
}

const ledger = {};
for (const [width, height] of sides) {
  for (const locale of ['en', 'ru']) {
    const name = `${locale}-${width}x${height}`;
    const { context, page } = await openPractice(width, height, locale);
    const record = { locale, size: `${width}x${height}`, initial: await measure(page) };
    await page.screenshot({ path: `${out}/${prefix}-${name}.png` });
    if (prefix === 'after') {
      await chord(page, ['down', 'leadKick']);
      record.crouchKick = await runUntil(page, 1200, async () => (await page.locator('#arena').getAttribute('data-player-action')) === 'officerCrouchKick');
      record.crouchKickScrollTop = await page.locator('.practice-page > .touch-controls').evaluate(element => element.scrollTop);
      for (let tick = 0; tick < 200 && (await page.locator('#arena').getAttribute('data-player-action')) !== ''; tick++) await page.clock.runFor(20);
      await page.clock.runFor(400);
    }
    await page.locator('#practice-free-swap').tap();
    record.swapped = await runUntil(page, 5000, async () => (await page.locator('#arena').getAttribute('data-free-side')) === 'right');
    await page.clock.runFor(120);
    record.afterSwap = await measure(page);
    await page.screenshot({ path: `${out}/${prefix}-${name}-swapped.png` });
    await page.setViewportSize({ width: height, height: width });
    await page.clock.runFor(160);
    record.rotated = await measure(page);
    await page.screenshot({ path: `${out}/${prefix}-${name}-rotated.png` });
    await page.setViewportSize({ width, height });
    await page.clock.runFor(160);
    ledger[name] = record;
    await context.close();
  }
}
writeFileSync(`${out}/evidence-${prefix}.json`, `${JSON.stringify(ledger, null, 2)}\n`);
await browser.close();
