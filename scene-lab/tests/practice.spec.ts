import { expect, test, type Page } from '@playwright/test';
import { installPad, press, selectPad } from './gamepad-helpers.ts';

test.use({ video: process.env.CI ? 'off' : { mode: 'on', size: { width: 720, height: 844 } } });
test.setTimeout(60_000);

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string) => (await arena(page).getAttribute(`data-${key}`)) ?? '';

async function open(page: Page, lesson = 'combo'): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-11-29T09:00:00Z') });
  await page.goto('./practice.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ УПРАЖНЕНИЕ →');
  await page.clock.pauseAt(new Date('2026-11-29T10:00:00Z'));
  if (lesson !== 'combo') await page.locator('#practice-lesson').selectOption(lesson);
  await page.locator('#start').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-lesson', lesson);
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'running');
}
async function load(page: Page, lesson = 'combo'): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-11-29T09:00:00Z') });
  await page.goto('./practice.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ УПРАЖНЕНИЕ →');
  await page.clock.pauseAt(new Date('2026-11-29T10:00:00Z'));
  if (lesson !== 'combo') await page.locator('#practice-lesson').selectOption(lesson);
}
interface Box { top: number; bottom: number; left: number; right: number; width: number; height: number; scrollY: number; pageHeight: number; pageWidth: number; innerWidth: number; innerHeight: number }
async function box(page: Page, selector: string): Promise<Box> {
  return page.evaluate((sel) => {
    const element = document.querySelector(sel);
    if (!element) throw new Error(`Missing ${sel}`);
    const r = element.getBoundingClientRect();
    return {
      top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height,
      scrollY: window.scrollY, pageHeight: document.documentElement.scrollHeight,
      pageWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, innerHeight: window.innerHeight,
    };
  }, selector);
}
/** Fully on screen, including the right edge, and no horizontal page overflow. */
async function expectOnScreen(page: Page, selector: string): Promise<void> {
  const r = await box(page, selector);
  expect(r.top, `${selector} top`).toBeGreaterThanOrEqual(-0.5);
  expect(r.bottom, `${selector} bottom`).toBeLessThanOrEqual(r.innerHeight + 0.5);
  expect(r.left, `${selector} left`).toBeGreaterThanOrEqual(-0.5);
  expect(r.right, `${selector} right`).toBeLessThanOrEqual(r.innerWidth + 0.5);
  expect(r.pageWidth, `${selector} horizontal overflow`).toBeLessThanOrEqual(r.innerWidth);
}
/** The centre is inside the viewport and hit-testing reaches the element itself. */
async function expectReachable(page: Page, selector: string): Promise<void> {
  const reachable = await page.evaluate((sel) => {
    const element = document.querySelector(sel);
    if (!element) return false;
    const r = element.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return false;
    const hit = document.elementFromPoint(x, y);
    return !!hit && (hit === element || element.contains(hit));
  }, selector);
  expect(reachable, `${selector} must be reachable`).toBe(true);
}
async function retry(page: Page): Promise<void> {
  await page.locator('#practice-retry').click();
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'running');
  await arena(page).focus();
}
/** Opens the lesson example, retrying while the arena art is still loading. */
async function openExample(page: Page): Promise<void> {
  const fab = page.locator('#practice-demo-toggle');
  const dialog = page.locator('#practice-demo');
  await expect(async () => {
    const state = await dialog.getAttribute('data-demo-state');
    if (await dialog.isHidden() || state === 'error') await fab.click();
    await expect(dialog).toBeVisible();
    await expect(dialog).not.toHaveAttribute('data-demo-state', 'error');
  }).toPass({ timeout: 20_000 });
}
async function directions(page: Page, keys: string[]): Promise<void> {
  for (const key of keys) { await page.keyboard.press(key); await page.clock.runFor(45); }
}

test('combo: real keys score a confirmed series, the wrong move explains itself, retry resets, pause and blur keep the deadline', async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await open(page);
  await expect(page.locator('#practice-title')).toHaveText('Серия J → J → K');
  // Device-aware hint: the touch layout prints the real button names, the desktop prints letters.
  const keyboardHints = info.project.name === 'desktop';
  await expect(page.locator('#practice-hint')).toContainText(keyboardHints ? 'J → J → K' : 'УДАР → УДАР → СИЛЬНЫЙ');
  await expect(page.locator('#practice-timer')).toHaveText('ОСТАЛОСЬ 10.0 С');
  await page.keyboard.press('j'); await page.clock.runFor(80);
  await page.keyboard.press('j'); await page.clock.runFor(80);
  await page.keyboard.press('k'); await page.clock.runFor(700);
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'success');
  await expect(arena(page)).toHaveAttribute('data-lesson-step', '3');
  await expect(page.locator('#practice-state')).toHaveText('ВЫПОЛНЕНО');
  await expect(page.locator('#practice-reason')).toContainText('Задание выполнено');
  await expect(page.locator('#practice-timer')).toHaveText('');
  await page.locator('#practice-card').screenshot({ path: info.outputPath('practice-combo-success.png') });

  await retry(page);
  await expect(page.locator('#practice-timer')).toHaveText('ОСТАЛОСЬ 10.0 С');
  await expect(arena(page)).toHaveAttribute('data-lesson-step', '0');
  await page.keyboard.press('k'); await page.clock.runFor(300);
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'failure');
  await expect(arena(page)).toHaveAttribute('data-lesson-reason', 'command');
  await expect(page.locator('#practice-state')).toHaveText('НЕ ЗАСЧИТАНО');
  await expect(page.locator('#practice-reason')).toContainText('НЕ ТА КОМАНДА — Прозвучал не тот приём');
  await page.locator('#practice-card').screenshot({ path: info.outputPath('practice-combo-failure.png') });

  await retry(page);
  await page.clock.runFor(500);
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  const timer = await page.locator('#practice-timer').textContent();
  await page.clock.runFor(2000);
  await expect(page.locator('#practice-timer')).toHaveText(timer!);
  await page.locator('#resume').click();
  await page.clock.runFor(500);
  await expect(page.locator('#practice-timer')).not.toHaveText(timer!);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  await page.locator('#fight-lang-en').click();
  await expect(page.locator('#practice-title')).toHaveText('Combo J → J → K');
  await expect(page.locator('#practice-hint')).toContainText('A NEW PRESS FOR EVERY STRIKE');
  await expect(page.locator('#practice-retry')).toHaveText('RETRY');
  await expect(page.locator('#practice-state')).toHaveText('PERFORM THE EXERCISE');
  await expect(page.locator('#practice-lesson option').nth(1)).toHaveText('Ram straight');
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
  await page.close();
  if (info.project.name === 'desktop') await page.video()?.saveAs(info.outputPath('practice-combo-retry.webm'));
});

test('ram: both pad buttons and touch taps run the same relative command and land both contacts', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  if (info.project.name === 'desktop') {
    await installPad(page);
    await open(page, 'ram');
    await selectPad(page);
    await press(page, 15); await press(page, 15); await press(page, 0);
  } else {
    await open(page, 'ram');
    await page.locator('[data-input=right]').tap(); await page.clock.runFor(45);
    await page.locator('[data-input=right]').tap(); await page.clock.runFor(45);
    await page.locator('[data-input=light]').tap();
  }
  await page.clock.runFor(700);
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'success');
  await expect(arena(page)).toHaveAttribute('data-lesson-step', '2');
  await expect(page.locator('#practice-state')).toHaveText('ВЫПОЛНЕНО');
  expect(errors).toEqual([]);
});

test('low-high: a low block followed by a standing block counts; one held stance never blocks both', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await open(page, 'lowHigh');
  await page.clock.runFor(1300);
  await page.keyboard.down('s'); await page.keyboard.down('l');
  await page.clock.runFor(450);
  await expect(arena(page)).toHaveAttribute('data-lesson-step', '1');
  await expect(page.locator('#practice-state')).toHaveText('ВЫПОЛНИТЕ УПРАЖНЕНИЕ · 1/2');
  await page.keyboard.up('s');
  await page.clock.runFor(1200);
  await page.keyboard.up('l');
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'success');
  await expect(arena(page)).toHaveAttribute('data-lesson-step', '2');
  await page.locator('#practice-card').screenshot({ path: info.outputPath('practice-low-high.png') });

  await retry(page);
  await page.clock.runFor(1300);
  await page.keyboard.down('s'); await page.keyboard.down('l');
  await page.clock.runFor(1100);
  await page.keyboard.up('s'); await page.keyboard.up('l');
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'failure');
  await expect(arena(page)).toHaveAttribute('data-lesson-reason', 'block');
  await expect(page.locator('#practice-reason')).toContainText('Блок не того уровня');
  expect(errors).toEqual([]);
});

test('punish: holding the distance creates a real whiff and only the recovery hit counts', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await open(page, 'punish');
  await page.clock.runFor(1800);
  await expect(page.locator('#player-hp')).toHaveText('100 / 100');
  await page.keyboard.down('d'); await page.clock.runFor(120); await page.keyboard.up('d');
  await page.keyboard.press('j');
  await page.clock.runFor(500);
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'success');
  await expect(arena(page)).toHaveAttribute('data-lesson-step', '1');
  await expect(page.locator('#worker-hp')).toHaveText('112 / 120');

  await retry(page);
  await directions(page, ['d', 'd', 'j']);
  await page.clock.runFor(400);
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'failure');
  await expect(arena(page)).toHaveAttribute('data-lesson-reason', 'time');
  await expect(page.locator('#practice-reason')).toContainText('Слишком рано');
  expect(errors).toEqual([]);
});

test('heel slide and ram: the throw turns the Boxer around, the new side needs new forward taps and the hint mirrors', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await open(page, 'heelSwap');
  // Device-aware hints: the desktop prints keyboard letters, the phone prints touch buttons.
  const keyboardHints = info.project.name === 'desktop';
  await expect(page.locator('#practice-hint')).toContainText(keyboardHints ? '← › → + N' : '← › → + ПЕРЕДНЯЯ НОГА');
  await directions(page, ['a', 'd', 'n']);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'heelSlide');
  await page.clock.runFor(1300);
  await expect(arena(page)).toHaveAttribute('data-player-facing', '-1');
  expect(Number(await attr(page, 'worker-x'))).toBeLessThan(Number(await attr(page, 'player-x')));
  await expect(page.locator('#practice-hint')).toContainText(keyboardHints ? '← ×2 + J' : '← ×2 + УДАР');
  await expect(arena(page)).toHaveAttribute('data-lesson-step', '1');
  await directions(page, ['a', 'a', 'j']);
  await page.clock.runFor(700);
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'success');
  await expect(arena(page)).toHaveAttribute('data-lesson-step', '2');
  await page.locator('#practice-card').screenshot({ path: info.outputPath('practice-heel-swap.png') });

  await retry(page);
  await directions(page, ['a', 'd', 'n']);
  await page.clock.runFor(1300);
  await page.keyboard.press('j');
  await page.clock.runFor(300);
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'failure');
  await expect(page.locator('#practice-reason')).toContainText('НЕ ТА КОМАНДА');
  expect(errors).toEqual([]);
});

test('the practice page selects exercises before the start, cycles them and offers a real exit', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-11-29T09:00:00Z') });
  await page.goto('./practice.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ УПРАЖНЕНИЕ →');
  await page.clock.pauseAt(new Date('2026-11-29T10:00:00Z'));
  const select = page.locator('#practice-lesson');
  await expect(select.locator('option')).toHaveCount(5);
  await expect(page.locator('#practice-state')).toHaveText('НАЖМИТЕ НАЧАТЬ');
  await expect(page.locator('#practice-title')).toHaveText('Серия J → J → K');
  await select.selectOption('lowHigh');
  await expect(page.locator('#practice-title')).toHaveText('Низкий → верхний');
  await expect(arena(page)).toHaveAttribute('data-phase', 'menu');
  await expect(page.locator('#practice-timer')).toHaveText('');
  // A different lesson can be staged before the start; the next control restarts in the menu.
  await page.locator('#practice-next').click();
  await expect(arena(page)).toHaveAttribute('data-lesson', 'punish');
  await expect(arena(page)).toHaveAttribute('data-phase', 'menu');
  await expect(page.locator('#practice-title')).toHaveText('Наказание промаха');
  await page.locator('#start').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-lesson', 'punish');
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'running');
  // During an attempt only the exit stays in the card; retry returns with the result.
  await expect(page.locator('#practice-next')).toBeHidden();
  await expect(page.locator('#practice-retry')).toBeHidden();
  await expect(page.locator('.prototype[href="./fight.html"]')).toHaveCount(1);
  await expect(page.locator('#practice-card a[href="./fight.html"]')).toHaveCount(1);
});

test('desktop practice keeps the arena, the task and the explicit start on the first screen and completes a keyboard combo', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  test.setTimeout(90_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await load(page);
  // Entry: the arena, the chosen exercise, its goal and the start share one viewport.
  await expectOnScreen(page, '.arena-shell');
  await expectOnScreen(page, '#practice-card');
  await expectOnScreen(page, '#practice-lesson');
  await expectOnScreen(page, '#practice-goal');
  await expectOnScreen(page, '#start');
  await expectReachable(page, '#start');
  await expect(page.locator('.touch-controls')).toBeHidden();
  await expect(page.locator('#arena')).toHaveAttribute('aria-label', 'Тренировочное упражнение. Задание и управление в карточке рядом с ареной.');
  const entryTitle = await box(page, '#practice-title');
  const entryPage = await box(page, '.practice-page');
  expect(entryPage.scrollY).toBe(0);
  expect(entryPage.pageHeight).toBeLessThanOrEqual(768);
  await page.locator('#fight-lang-en').click();
  await expect(page.locator('#start')).toHaveText('START EXERCISE →');
  await page.locator('#fight-lang-ru').click();
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ УПРАЖНЕНИЕ →');

  await page.locator('#start').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.runFor(200);
  const runningPage = await box(page, '.practice-page');
  expect(runningPage.scrollY).toBe(0);
  expect(runningPage.pageHeight).toBeLessThanOrEqual(768);
  const arenaBox = await box(page, '.arena-shell');
  const cardBox = await box(page, '#practice-card');
  expect(arenaBox.right).toBeLessThanOrEqual(cardBox.left + 1);
  await expectOnScreen(page, '.arena-shell');
  await expectOnScreen(page, '#practice-card');
  const runningTitle = await box(page, '#practice-title');
  expect(Math.abs(runningTitle.top - entryTitle.top)).toBeLessThanOrEqual(1);
  await expect(page.locator('#practice-next')).toBeHidden();
  await expect(page.locator('#practice-retry')).toBeHidden();

  await page.keyboard.press('j'); await page.clock.runFor(80);
  await page.keyboard.press('j'); await page.clock.runFor(80);
  await page.keyboard.press('k'); await page.clock.runFor(700);
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'success');
  await expect(page.locator('#practice-state')).toHaveText('ВЫПОЛНЕНО');
  await expectOnScreen(page, '#practice-reason');
  await expectOnScreen(page, '#practice-retry');
  await expectReachable(page, '#practice-retry');
  await expectOnScreen(page, '#practice-next');
  expect((await box(page, '.practice-page')).scrollY).toBe(0);

  await page.locator('#fight-lang-en').click();
  await expect(page.locator('#practice-title')).toHaveText('Combo J → J → K');
  await expect(page.locator('#practice-next')).toHaveText('NEXT EXERCISE →');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expectOnScreen(page, '#practice-retry');
  await page.screenshot({ path: info.outputPath('practice-desktop-success-en.png') });
  expect(errors).toEqual([]);
});

test('phone practice keeps the opponent and the current controls together at 390x844 and 844x390', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile');
  test.setTimeout(90_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await load(page);
  const entry = await box(page, '.practice-page');
  expect(entry.pageHeight).toBeLessThanOrEqual(844);
  expect(entry.pageWidth).toBeLessThanOrEqual(390);
  await expectOnScreen(page, '.arena-shell');
  await expectOnScreen(page, '#practice-card');
  await expectOnScreen(page, '#practice-lesson');
  await expectOnScreen(page, '#practice-goal');
  await expectOnScreen(page, '#start');
  await expectReachable(page, '#start');
  const entryCard = await box(page, '#practice-card');
  const entryTouch = await box(page, '.touch-controls');
  expect(entryCard.bottom).toBeLessThanOrEqual(entryTouch.top + 0.5);
  expect(entryTouch.bottom).toBeLessThanOrEqual(844);
  const fonts = await page.evaluate(() => ({
    goal: Number.parseFloat(getComputedStyle(document.querySelector('#practice-goal')!).fontSize),
    hint: Number.parseFloat(getComputedStyle(document.querySelector('#practice-hint')!).fontSize),
  }));
  expect(fonts.goal).toBeGreaterThanOrEqual(16);
  expect(fonts.hint).toBeGreaterThanOrEqual(16);
  const targets = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.touch-controls button')]
    .filter(button => getComputedStyle(button).display !== 'none')
    .map(button => { const r = button.getBoundingClientRect(); return { input: button.dataset.input, w: r.width, h: r.height }; }));
  expect(targets.length).toBeGreaterThanOrEqual(8);
  for (const target of targets) {
    expect(target.w, `${target.input} width`).toBeGreaterThanOrEqual(44);
    expect(target.h, `${target.input} height`).toBeGreaterThanOrEqual(44);
  }
  await expect(page.locator('[data-input=light]')).toHaveAttribute('data-lesson-needed', 'true');
  await expect(page.locator('[data-input=heavy]')).toHaveAttribute('data-lesson-needed', 'true');
  await expect(page.locator('[data-input=dodge]')).toHaveAttribute('data-lesson-needed', 'false');
  await expect(page.locator('.technique-controls')).toBeHidden();

  // Orientation change before starting keeps the entry screen playable.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(50);
  expect((await box(page, '.practice-page')).pageHeight).toBeLessThanOrEqual(390);
  await expectOnScreen(page, '.arena-shell');
  await expectOnScreen(page, '.touch-controls');
  await expectOnScreen(page, '#start');
  await expectReachable(page, '#start');
  await expect(page.locator('#practice-goal-toggle')).toBeVisible();
  await page.locator('#practice-goal-toggle').click();
  await expect(page.locator('#practice-goal')).toBeVisible();
  await expect(page.locator('#start')).toBeVisible();
  await page.locator('#practice-goal-toggle').click();
  await expect(page.locator('#practice-goal')).toBeHidden();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(50);
  await page.locator('#start').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.runFor(200);
  const running = await box(page, '.practice-page');
  expect(running.scrollY).toBe(0);
  expect(running.pageHeight).toBeLessThanOrEqual(844);
  const runningArena = await box(page, '.arena-shell');
  const runningCard = await box(page, '#practice-card');
  const runningTouch = await box(page, '.touch-controls');
  expect(runningArena.bottom).toBeLessThanOrEqual(runningCard.top + 0.5);
  expect(runningCard.bottom).toBeLessThanOrEqual(runningTouch.top + 0.5);
  expect(runningTouch.bottom).toBeLessThanOrEqual(844);
  await expectOnScreen(page, '[data-input=light]');
  await expectOnScreen(page, '[data-input=heavy]');
  await expectReachable(page, '[data-input=light]');
  await expectReachable(page, '[data-input=heavy]');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  expect(Number(await attr(page, 'worker-x'))).toBeGreaterThan(Number(await attr(page, 'player-x')));

  // Real taps complete combo while the arena stays visible.
  await page.locator('[data-input=light]').tap(); await page.clock.runFor(80);
  await page.locator('[data-input=light]').tap(); await page.clock.runFor(80);
  await page.locator('[data-input=heavy]').tap(); await page.clock.runFor(800);
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'success');
  await expectOnScreen(page, '#practice-reason');
  await expectOnScreen(page, '#practice-retry');
  await expectReachable(page, '#practice-retry');
  await expectOnScreen(page, '#practice-next');
  expect((await box(page, '.practice-page')).scrollY).toBe(0);
  await page.screenshot({ path: info.outputPath('practice-phone-success-390x844.png') });

  // The result and its primary action survive the rotation.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(50);
  const landscape = await box(page, '.practice-page');
  expect(landscape.scrollY).toBe(0);
  expect(landscape.pageHeight).toBeLessThanOrEqual(390);
  await expectOnScreen(page, '.arena-shell');
  await expectOnScreen(page, '.touch-controls');
  await expectOnScreen(page, '#practice-reason');
  await expectOnScreen(page, '#practice-retry');
  await expectReachable(page, '#practice-retry');
  await expect(page.locator('#practice-goal-toggle')).toBeHidden();
  await page.screenshot({ path: info.outputPath('practice-phone-success-844x390.png') });

  await page.locator('#practice-retry').click();
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'running');
  await page.clock.runFor(200);
  const landscapeRunning = await box(page, '.practice-page');
  expect(landscapeRunning.pageHeight).toBeLessThanOrEqual(390);
  expect(landscapeRunning.scrollY).toBe(0);
  await expectOnScreen(page, '.arena-shell');
  await expectOnScreen(page, '.touch-controls');
  await expect(page.locator('#practice-hint')).toBeVisible();
  await expect(page.locator('#practice-goal-toggle')).toBeVisible();
  await expectReachable(page, '[data-input=light]');
  expect(errors).toEqual([]);
});

test('the practice card marks only the controls the selected exercise needs', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile');
  await load(page);
  const needed = async (input: string) => page.locator(`[data-input=${input}]`).getAttribute('data-lesson-needed');
  expect(await needed('light')).toBe('true');
  expect(await needed('heavy')).toBe('true');
  expect(await needed('dodge')).toBe('false');
  expect(await needed('down')).toBe('false');

  await page.locator('#practice-lesson').selectOption('lowHigh');
  expect(await needed('down')).toBe('true');
  expect(await needed('block')).toBe('true');
  expect(await needed('light')).toBe('false');
  await expect(page.locator('.technique-controls')).toBeHidden();

  await page.locator('#practice-lesson').selectOption('heelSwap');
  expect(await needed('leadKick')).toBe('true');
  await expect(page.locator('[data-input=leadKick]')).toBeVisible();
  await expect(page.locator('[data-input=rearKick]')).toBeHidden();
  await expect(page.locator('.technique-controls')).toBeVisible();

  await page.locator('#practice-lesson').selectOption('combo');
  await expect(page.locator('.technique-controls')).toBeHidden();
  expect(await needed('leadKick')).toBe('false');
});

test('the lesson example plays each exercise through the same checker and never touches the live attempt', async ({ page }, info) => {
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  test.skip(info.project.name !== 'desktop');
  // Real time: the example plays on the live frame clock, like a user watches it.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./practice.html');
  const fab = page.locator('#practice-demo-toggle');
  const dialog = page.locator('#practice-demo');
  await expect(dialog).toBeHidden();
  await expect(fab).toBeVisible();
  // The example renders the loaded arena art; the example control waits for it.
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ УПРАЖНЕНИЕ →', { timeout: 30_000 });

  for (const lesson of ['combo', 'ram', 'lowHigh', 'punish', 'heelSwap']) {
    await page.locator('#practice-lesson').selectOption(lesson);
    // Changing the lesson while the dialog is open closes it with the old scene.
    if (lesson === 'ram') {
      await openExample(page);
      await page.locator('#practice-lesson').selectOption('ram');
      await expect(dialog).toBeHidden();
    }
    await openExample(page);
    // Reduced motion starts the example paused; the explicit play button starts it.
    await page.locator('#practice-demo-play').click();
    await expect(dialog).toHaveAttribute('data-demo-state', 'success', { timeout: 30_000 });
    await expect(page.locator('#practice-demo-verdict')).toContainText('Пример дошёл до зачёта');
    await page.locator('#practice-demo-close').click();
    await expect(dialog).toBeHidden();
  }
  // A closed example never credits the attempt: the entry state is untouched.
  await expect(page.locator('#arena')).toHaveAttribute('data-lesson-state', 'ready');
  await expect(page.locator('#practice-state')).toHaveText('НАЖМИТЕ НАЧАТЬ');

  // Focus returns to the control that opened the dialog.
  await fab.click();
  await expect(dialog).toBeVisible();
  await expect(page.locator('#practice-demo-close')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(fab).toBeFocused();

  // Steps follow real contacts, the failure names both moves, EN mirrors it.
  await page.locator('#practice-lesson').selectOption('combo');
  await page.locator('#start').click();
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'running');
  await expect(fab).toBeHidden();
  await expect(dialog).toBeHidden();
  await page.keyboard.press('j');
  await page.waitForTimeout(700);
  await expect(page.locator('#practice-steps li').first()).toHaveAttribute('data-state', 'done');
  await page.keyboard.press('k');
  await page.waitForTimeout(600);
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'failure');
  await expect(page.locator('#practice-reason')).toContainText('НЕ ТА КОМАНДА');
  await expect(page.locator('#practice-reason')).toContainText('Распознано: Тяжёлый боковой.');
  await expect(page.locator('#practice-reason')).toContainText('Требовалось: Второй лёгкий.');
  await page.locator('#fight-lang-en').click();
  await expect(page.locator('#practice-reason')).toContainText('Recognized: Heavy hook.');
  await expect(page.locator('#practice-reason')).toContainText('Required: Second light.');
  await expect(page.locator('#practice-steps li strong').first()).toHaveText('First light lands');
  await page.locator('#fight-lang-ru').click();
  await page.screenshot({ path: info.outputPath('practice-steps-diagnosis-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the lesson example dialog fits desktop, phone portrait and landscape viewports', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./practice.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ УПРАЖНЕНИЕ →', { timeout: 30_000 });
  const dialog = page.locator('#practice-demo');
  const close = page.locator('#practice-demo-close');
  for (const [width, height, name] of [[1366, 768, 'desktop-ru'], [1920, 1080, 'wide-ru'], [390, 844, 'phone-ru'], [844, 390, 'landscape-ru']] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(60);
    await openExample(page);
    await expectOnScreen(page, '#practice-demo-close');
    await expectReachable(page, '#practice-demo-close');
    await page.screenshot({ path: info.outputPath(`practice-example-${name}-${width}x${height}.png`) });
    await close.click();
    await expect(dialog).toBeHidden();
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.locator('#fight-lang-en').click();
  await openExample(page);
  await expect(page.locator('#practice-demo-title')).toHaveText('THE EXERCISE EXAMPLE');
  await page.screenshot({ path: info.outputPath('practice-example-desktop-en-1366x768.png') });
  expect(errors).toEqual([]);
});
