// Evidence capture for #693: the Free Practice guide rows at phone widths.
// Real touch taps walk Practice -> Pause -> Free Practice -> Officer -> Pause ->
// guide at the reported 320x568 and the 390x844 / 844x390 matrix in RU and EN.
// Each shot is the full viewport after the crouch-punch row was scrolled into
// view; the ledger records the card and command boxes, the horizontal scroll
// state, and that resume and the pause exit still work.
// Usage: node tests/capture-issue-693.mjs <baseUrl> <outDir>
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4600/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-693-'));
mkdirSync(out, { recursive: true });

const cases = [
  { id: 'ru-320x568', locale: 'ru', width: 320, height: 568 },
  { id: 'en-390x844', locale: 'en', width: 390, height: 844 },
  { id: 'ru-390x844', locale: 'ru', width: 390, height: 844 },
  { id: 'en-844x390', locale: 'en', width: 844, height: 390 },
  { id: 'ru-844x390', locale: 'ru', width: 844, height: 390 },
];
const rowName = { ru: 'ПРЯМОЙ РУКОЙ ИЗ ПРИСЕДА', en: 'CROUCH PUNCH' };
const settings = JSON.stringify({
  version: 1, locale: 'ru', soundEnabled: false, difficulty: 'warmup',
  dev: { showHitboxes: false, combatCameraEnabled: false },
});

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ledger = {};

/** Measures the pause card, the guide window and the row's two texts. */
const measure = page => page.evaluate(() => {
  const card = document.querySelector('#pause-card');
  const list = document.querySelector('#practice-free-guide-list');
  const name = [...list.querySelectorAll('.practice-free-guide-item')].find(item => item.textContent.includes('ПРИСЕДА') || item.textContent.includes('CROUCH PUNCH'));
  const box = element => {
    const rect = element.getBoundingClientRect();
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height };
  };
  const style = getComputedStyle(card);
  const cardRect = box(card);
  const borderLeft = parseFloat(style.borderLeftWidth);
  const borderRight = parseFloat(style.borderRightWidth);
  const paddingLeft = parseFloat(style.paddingLeft);
  const paddingRight = parseFloat(style.paddingRight);
  return {
    viewport: { width: innerWidth, height: innerHeight },
    card: {
      ...cardRect,
      contentLeft: cardRect.left + borderLeft + paddingLeft,
      contentRight: cardRect.right - borderRight - paddingRight,
      clientWidth: card.clientWidth,
      scrollWidth: card.scrollWidth,
      scrollLeft: card.scrollLeft,
    },
    list: { clientWidth: list.clientWidth, scrollWidth: list.scrollWidth, scrollLeft: list.scrollLeft },
    page: { scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight },
    row: box(name),
    name: { text: name.firstElementChild.textContent, ...box(name.firstElementChild) },
    command: { text: name.lastElementChild.textContent, ...box(name.lastElementChild) },
  };
});

for (const current of cases) {
  const context = await browser.newContext({
    viewport: { width: current.width, height: current.height },
    hasTouch: true, isMobile: true, locale: current.locale,
  });
  const page = await context.newPage();
  page.on('pageerror', error => console.log('PAGEERROR', current.id, error.message));
  await page.addInitScript(({ locale, payload }) => {
    localStorage.setItem('mu-boxer.settings', payload.replace('"locale":"ru"', `"locale":"${locale}"`));
  }, { locale: current.locale, payload: settings });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-13T09:00:00Z') });
  await page.goto(`${base}/practice.html?renderScale=0.5&lang=${current.locale}`);
  const arena = page.locator('#arena');
  const attr = async key => (await arena.getAttribute(`data-${key}`)) ?? '';
  for (let i = 0; i < 600 && (await attr('loaded')) !== 'true'; i++) await page.clock.runFor(50);
  if ((await attr('loaded')) !== 'true') throw new Error(`${current.id}: the practice never loaded`);
  for (let i = 0; i < 400 && (await attr('phase')) !== 'fighting'; i++) await page.clock.runFor(20);
  await page.clock.pauseAt(new Date('2026-12-13T10:00:00Z'));
  const runTo = async (read, want, limit = 300) => {
    for (let i = 0; i < limit && (await read()) !== want; i++) await page.clock.runFor(20);
    if ((await read()) !== want) throw new Error(`${current.id}: never reached ${want}`);
  };
  const tapPause = async () => {
    await page.locator('#pause').tap();
    await runTo(() => attr('phase'), 'paused');
  };

  // The whole route is touch: toolbar pause, the pause pickers and the guide.
  await tapPause();
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').tap();
  await runTo(() => attr('practice-mode'), 'free');
  await tapPause();
  await page.locator('#practice-free-setup [data-player=officer]').tap();
  await runTo(() => attr('free-player'), 'officer');
  await tapPause();
  await page.locator('#practice-free-guide').tap();
  const list = page.locator('#practice-free-guide-list');
  await list.waitFor({ state: 'visible' });

  const row = list.locator('.practice-free-guide-item').filter({ hasText: rowName[current.locale] });
  if (!(await row.count())) throw new Error(`${current.id}: the crouch-punch row is missing`);
  await row.scrollIntoViewIfNeeded();
  await page.clock.runFor(30);
  const before = await measure(page);
  await page.screenshot({ path: `${out}/${current.id}-guide.png` });
  await page.locator('#pause-card').screenshot({ path: `${out}/${current.id}-guide-card.png` });

  // Resume after reading the guide, then leave through the pause exit.
  await page.locator('#resume').tap();
  await runTo(() => attr('phase'), 'fighting');
  const resumed = await attr('phase');
  await tapPause();
  const exit = page.locator('#pause-card [data-practice-exit]');
  await exit.scrollIntoViewIfNeeded();
  await exit.tap();
  await page.waitForURL(/index\.html/, { timeout: 15_000 });
  const exitedTo = page.url();

  ledger[current.id] = { ...before, resumed, exitedTo };
  console.log(current.id, JSON.stringify({ command: before.command.text, commandRight: before.command.right, cardContentRight: before.card.contentRight, cardScrollWidth: before.card.scrollWidth, cardClientWidth: before.card.clientWidth, listScrollWidth: before.list.scrollWidth, listClientWidth: before.list.clientWidth, pageScrollWidth: before.page.scrollWidth, exit: exitedTo }));
  await context.close();
}

writeFileSync(`${out}/evidence.json`, JSON.stringify(ledger, null, 1) + '\n');
await browser.close();
console.log('guide layout evidence written to', out);
