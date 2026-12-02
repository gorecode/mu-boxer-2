import { expect, test, type Page } from '@playwright/test';
import { button, installPad, press, selectPad, type PadWindow } from './gamepad-helpers.ts';

test.use({ video: process.env.CI ? 'off' : { mode: 'on', size: { width: 720, height: 844 } } });
test.setTimeout(60_000);

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string) => (await arena(page).getAttribute(`data-${key}`)) ?? '';

/** Advances the readiness countdown in small steps so an attempt starts with almost no fight time spent. */
async function settle(page: Page): Promise<void> {
  for (let i = 0; i < 120; i++) {
    if (await attr(page, 'phase') === 'fighting') return;
    await page.clock.runFor(20);
  }
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}
async function open(page: Page, lesson = 'combo'): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-11-29T09:00:00Z') });
  await page.goto('./practice.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ УПРАЖНЕНИЕ →');
  await page.clock.pauseAt(new Date('2026-11-29T10:00:00Z'));
  if (lesson !== 'combo') await page.locator('#practice-lesson').selectOption(lesson);
  await page.locator('#start').click();
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'ready');
  await settle(page);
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
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'ready');
  await settle(page);
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'running');
  await arena(page).focus();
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
  await expect(page.locator('#practice-hint'))
    .toContainText(info.project.name === 'desktop' ? 'J → J → K' : 'УДАР → УДАР → СИЛЬНЫЙ');
  await expect(page.locator('#practice-timer')).toHaveText('ОСТАЛОСЬ 10.0 С');
  await page.keyboard.press('j'); await page.clock.runFor(80);
  await page.keyboard.press('j'); await page.clock.runFor(80);
  await page.keyboard.press('k'); await page.clock.runFor(700);
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'success');
  await expect(arena(page)).toHaveAttribute('data-lesson-step', '3');
  await expect(page.locator('#practice-state')).toHaveText('ВЫПОЛНЕНО · 3/3');
  await expect(page.locator('#practice-reason')).toContainText('Задание выполнено');
  await expect(page.locator('#practice-timer')).toHaveText('');
  await page.locator('#practice-card').screenshot({ path: info.outputPath('practice-combo-success.png') });

  await retry(page);
  await expect(page.locator('#practice-timer')).toHaveText('ОСТАЛОСЬ 10.0 С');
  await expect(arena(page)).toHaveAttribute('data-lesson-step', '0');
  await page.keyboard.press('k'); await page.clock.runFor(300);
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'failure');
  await expect(arena(page)).toHaveAttribute('data-lesson-reason', 'command');
  await expect(page.locator('#practice-state')).toHaveText('НЕ ЗАСЧИТАНО · 0/3');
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
  await expect(page.locator('#practice-lesson option[value=mixed]')).toHaveText('Combo J → J → N → M');
  await expect(page.locator('#practice-lesson option[value=ram]')).toHaveText('Ram straight');
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
  await page.close();
  if (info.project.name === 'desktop') await page.video()?.saveAs(info.outputPath('practice-combo-retry.webm'));
});

test('mixed series lesson counts four real contacts and reports the removed health', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await open(page, 'mixed');
  await expect(page.locator('#practice-title')).toHaveText('Серия J → J → N → M');
  if (info.project.name === 'mobile') {
    for (const control of ['light', 'light', 'leadKick', 'rearKick']) {
      await page.locator(`[data-input=${control}]`).tap(); await page.clock.runFor(80);
    }
  } else {
    for (const key of ['j', 'j', 'n', 'm']) { await page.keyboard.press(key); await page.clock.runFor(80); }
  }
  await page.clock.runFor(900);
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'success');
  await expect(arena(page)).toHaveAttribute('data-lesson-step', '4');
  await expect(page.locator('#practice-state')).toHaveText('ВЫПОЛНЕНО · 4/4');
  await expect(page.locator('#practice-reason')).toContainText('снято HP: 30');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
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
  await expect(page.locator('#practice-state')).toHaveText('ВЫПОЛНЕНО · 2/2');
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
  // The last exercise offers a choice instead of silently wrapping to the first one.
  await expect(page.locator('#practice-next')).toHaveText('К ВЫБОРУ УПРАЖНЕНИЯ');
  await expect(page.locator('#practice-next')).toBeFocused();
  await page.locator('#practice-card').screenshot({ path: info.outputPath('practice-heel-swap.png') });
  await page.locator('#practice-next').click();
  await expect(arena(page)).toHaveAttribute('data-lesson', 'heelSwap');
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'briefing');
  await expect(page.locator('#practice-next')).toBeHidden();

  await page.locator('#start').click();
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'ready');
  await settle(page);
  await directions(page, ['a', 'd', 'n']);
  await page.clock.runFor(1300);
  await page.keyboard.press('j');
  await page.clock.runFor(300);
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'failure');
  await expect(page.locator('#practice-reason')).toContainText('НЕ ТА КОМАНДА');
  expect(errors).toEqual([]);
});

test('the practice page selects exercises before the start and a running attempt returns to a new briefing', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-11-29T09:00:00Z') });
  await page.goto('./practice.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ УПРАЖНЕНИЕ →');
  await page.clock.pauseAt(new Date('2026-11-29T10:00:00Z'));
  const select = page.locator('#practice-lesson');
  await expect(select.locator('option')).toHaveCount(6);
  await expect(page.locator('#practice-state')).toHaveText('НАЖМИТЕ НАЧАТЬ');
  await expect(page.locator('#practice-title')).toHaveText('Серия J → J → K');
  await select.selectOption('lowHigh');
  await expect(page.locator('#practice-title')).toHaveText('Низкий → верхний');
  await expect(arena(page)).toHaveAttribute('data-phase', 'menu');
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'briefing');
  await expect(page.locator('#practice-timer')).toHaveText('');
  // The briefing offers only the explicit start; result actions belong to the result.
  await expect(page.locator('#practice-next')).toBeHidden();
  await expect(page.locator('#practice-retry')).toBeHidden();
  await page.locator('#start').click();
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'ready');
  await settle(page);
  await expect(arena(page)).toHaveAttribute('data-lesson', 'lowHigh');
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'running');
  // During an attempt only the exit stays in the card; a direct visit exits to the menu.
  await expect(page.locator('#practice-next')).toBeHidden();
  await expect(page.locator('#practice-retry')).toBeHidden();
  await expect(page.locator('.prototype[href="./index.html?focus=practice"]')).toHaveCount(1);
  await expect(page.locator('#practice-card a[href="./index.html?focus=practice"]')).toHaveCount(1);
  // Choosing another exercise during an attempt cancels it into that exercise's briefing.
  await select.selectOption('punish');
  await expect(arena(page)).toHaveAttribute('data-phase', 'menu');
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'briefing');
  await expect(arena(page)).toHaveAttribute('data-lesson', 'punish');
  await expect(page.locator('#practice-title')).toHaveText('Наказание промаха');
  await expect(page.locator('#practice-timer')).toHaveText('');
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
  await expect(page.locator('#arena')).toHaveAttribute('aria-label', 'Практическое упражнение. Задание и управление в карточке рядом с ареной.');
  const entryTitle = await box(page, '#practice-title');
  const entryPage = await box(page, '.practice-page');
  expect(entryPage.scrollY).toBe(0);
  expect(entryPage.pageHeight).toBeLessThanOrEqual(768);
  await page.locator('#fight-lang-en').click();
  await expect(page.locator('#start')).toHaveText('START EXERCISE →');
  await page.locator('#fight-lang-ru').click();
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ УПРАЖНЕНИЕ →');

  await page.locator('#start').click();
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'ready');
  await settle(page);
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
  await expect(page.locator('#practice-state')).toHaveText('ВЫПОЛНЕНО · 3/3');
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
  await page.screenshot({ path: info.outputPath('practice-phone-briefing-390x844-ru.png') });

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
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'ready');
  await page.screenshot({ path: info.outputPath('practice-phone-ready-390x844-ru.png') });
  await settle(page);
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
  await page.screenshot({ path: info.outputPath('practice-phone-running-390x844-ru.png') });

  // Real taps complete combo while the arena stays visible.
  await page.locator('[data-input=light]').tap(); await page.clock.runFor(80);
  await page.locator('[data-input=light]').tap(); await page.clock.runFor(80);
  await page.locator('[data-input=heavy]').tap(); await page.clock.runFor(800);
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'success');
  await expectOnScreen(page, '#practice-reason');
  await expectOnScreen(page, '#practice-retry');
  await expectReachable(page, '#practice-retry');
  await expectOnScreen(page, '#practice-next');
  const phoneResult = await box(page, '.practice-page');
  expect(phoneResult.scrollY).toBe(0);
  expect(phoneResult.pageHeight).toBeLessThanOrEqual(844);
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
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'ready');
  await settle(page);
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

test('practice lifecycle: the briefing waits, start and retry are explicit, and results own the card', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  test.setTimeout(90_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await load(page);
  // The entry briefing shows the goal without a ticking attempt or a Worker attack.
  await expect(arena(page)).toHaveAttribute('data-phase', 'menu');
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'briefing');
  await expect(page.locator('#practice-state')).toHaveText('НАЖМИТЕ НАЧАТЬ');
  const clock = await page.locator('#timer').textContent();
  await page.clock.runFor(2500);
  await expect(page.locator('#timer')).toHaveText(clock!);
  expect(await attr(page, 'time')).toBe('0');
  expect(await attr(page, 'worker-action')).toBe('');
  await expect(page.locator('#practice-retry')).toBeHidden();
  await expect(page.locator('#practice-next')).toBeHidden();
  await page.screenshot({ path: info.outputPath('practice-lifecycle-briefing-1366x768-ru.png') });

  // Start is an explicit action followed by a short, predictable readiness.
  await page.locator('#start').click();
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'ready');
  await expect(page.locator('#practice-state')).toHaveText('ПРИГОТОВЬТЕСЬ');
  await expect(page.locator('#timer')).toHaveText('10');
  await page.screenshot({ path: info.outputPath('practice-lifecycle-ready-1366x768-ru.png') });
  await settle(page);
  await expect(page.locator('#practice-timer')).toHaveText('ОСТАЛОСЬ 10.0 С');

  // A wrong command ends the attempt as a result, not as a running fight.
  await page.keyboard.press('k'); await page.clock.runFor(300);
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'result');
  await expect(arena(page)).toHaveAttribute('data-phase', 'menu');
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'failure');
  await expect(page.locator('#practice-state')).toHaveText('НЕ ЗАСЧИТАНО · 0/3');
  await expect(page.locator('#practice-reason')).toContainText('НЕ ТА КОМАНДА');
  await expect(page.locator('#state-label')).toHaveText('РЕЗУЛЬТАТ');
  await expect(page.locator('#pause')).toBeDisabled();
  await expect(page.locator('#practice-retry')).toBeVisible();
  await expect(page.locator('#practice-retry')).toBeFocused();
  await expect(page.locator('#practice-next')).toBeHidden();
  await page.screenshot({ path: info.outputPath('practice-lifecycle-failure-1366x768-ru.png') });

  // Enter on the focused retry starts a clean attempt; the confirm key is not a strike.
  await page.keyboard.press('Enter');
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'ready');
  await settle(page);
  expect(await attr(page, 'player-action')).toBe('');
  expect(await attr(page, 'lesson-step')).toBe('0');
  await expect(page.locator('#practice-timer')).toHaveText('ОСТАЛОСЬ 10.0 С');

  // Pause and blur keep the deadline; neither resumes the attempt by itself.
  await page.clock.runFor(500);
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  const paused = await page.locator('#practice-timer').textContent();
  await page.clock.runFor(2000);
  await expect(page.locator('#practice-timer')).toHaveText(paused!);
  await page.locator('#resume').click();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.clock.runFor(10_500);
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'result');
  await expect(arena(page)).toHaveAttribute('data-lesson-reason', 'time');
  await expect(page.locator('#practice-reason')).toContainText('Время вышло');

  // R repeats the finished attempt; Escape cancels its readiness back to the briefing.
  await page.keyboard.press('r');
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'ready');
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'briefing');
  await expect(arena(page)).toHaveAttribute('data-phase', 'menu');
  await expect(page.locator('#practice-lesson')).toBeFocused();

  // Start and fail again, then choosing a lesson from the result prepares its briefing, not a run.
  await page.locator('#start').click();
  await settle(page);
  await page.keyboard.press('k'); await page.clock.runFor(300);
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'result');
  await page.locator('#practice-lesson').selectOption('lowHigh');
  await expect(arena(page)).toHaveAttribute('data-phase', 'menu');
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'briefing');
  await expect(arena(page)).toHaveAttribute('data-lesson', 'lowHigh');
  await expect(page.locator('#practice-title')).toHaveText('Низкий → верхний');
  await expect(page.locator('#practice-timer')).toHaveText('');

  // Repeated mount/dispose: a reload starts in a clean briefing.
  await page.reload();
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ УПРАЖНЕНИЕ →');
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'briefing');
  await expect(arena(page)).toHaveAttribute('data-phase', 'menu');
  expect(errors).toEqual([]);
});

test('practice route on the Standard pad: choose, start, miss, retry, succeed, next, back', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await installPad(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-11-29T09:00:00Z') });
  await page.goto('./practice.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ УПРАЖНЕНИЕ →');
  await page.clock.pauseAt(new Date('2026-11-29T10:00:00Z'));
  // Choose with the real form control, then every action below is a pad press.
  await page.locator('#practice-lesson').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#practice-title')).toHaveText('Таранный прямой');
  await selectPad(page);
  await press(page, 13);
  await expect(page.locator('#start')).toBeFocused();
  await press(page, 0);
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'ready');
  await settle(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // A miss ends the attempt and gives focus to the visible retry.
  await press(page, 2);
  await page.clock.runFor(400);
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'result');
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'failure');
  await expect(page.locator('#practice-retry')).toBeFocused();

  // Holding South retries once; the held confirm never becomes the first strike.
  await button(page, 0, true);
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'ready');
  await settle(page);
  expect(await attr(page, 'player-action')).toBe('');
  expect(await attr(page, 'lesson-step')).toBe('0');
  await button(page, 0, false);
  await page.clock.runFor(80);

  // Both real contacts complete the ram.
  await press(page, 15); await press(page, 15); await press(page, 0);
  await page.clock.runFor(800);
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'success');
  await expect(page.locator('#practice-next')).toBeFocused();
  await expect(page.locator('#practice-next')).toHaveText('СЛЕДУЮЩЕЕ УПРАЖНЕНИЕ →');
  await page.screenshot({ path: info.outputPath('practice-pad-success-1366x768-ru.png') });

  // Next prepares the next lesson's briefing instead of starting it.
  await press(page, 0);
  await expect(arena(page)).toHaveAttribute('data-lesson', 'lowHigh');
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'briefing');
  await expect(arena(page)).toHaveAttribute('data-phase', 'menu');
  await expect(page.locator('#practice-lesson')).toBeFocused();
  await expect(page.locator('#start')).toBeVisible();

  // Back (East) follows the card's default exit into the menu and restores its item.
  await button(page, 1, true);
  await expect(page).toHaveURL(/index\.html\?focus=practice$/);
  await expect(page.locator('#practice')).toBeFocused();
  expect(errors).toEqual([]);
});

test('a pad disconnect pauses the attempt and never resumes it by itself', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await installPad(page);
  await open(page);
  await selectPad(page);
  await page.evaluate(() => (window as unknown as PadWindow).__pad.connect(false));
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.evaluate(() => (window as unknown as PadWindow).__pad.connect(true));
  await page.clock.runFor(2000);
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(errors).toEqual([]);
});

test('a failed art load keeps the briefing and retries the load explicitly', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.route('**/art/fight/manifest.json', route => route.fulfill({ status: 500, body: '' }));
  await page.clock.install({ time: new Date('2026-11-29T09:00:00Z') });
  await page.goto('./practice.html');
  await expect(page.locator('#start')).toHaveText('ПОВТОРИТЬ ЗАГРУЗКУ');
  await expect(page.locator('#load-status')).toHaveText('Не загрузился список рисунков.');
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'briefing');
  await expect(arena(page)).toHaveAttribute('data-phase', 'menu');
  await page.unroute('**/art/fight/manifest.json');
  await page.locator('#start').click();
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ УПРАЖНЕНИЕ →');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'briefing');
  await expect(arena(page)).toHaveAttribute('data-phase', 'menu');
});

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

  for (const lesson of ['combo', 'mixed', 'ram', 'lowHigh', 'punish', 'heelSwap']) {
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
  // A closed example never credits the attempt: the briefing state is untouched.
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'ready');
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
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'ready');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
  await expect(fab).toBeHidden();
  await expect(dialog).toBeHidden();
  await page.keyboard.press('j');
  // The runner speed varies: wait for the contact, not for a wall-clock guess.
  await expect(page.locator('#practice-steps li').first()).toHaveAttribute('data-state', 'done', { timeout: 15_000 });
  await page.keyboard.press('k');
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'failure', { timeout: 10_000 });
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
