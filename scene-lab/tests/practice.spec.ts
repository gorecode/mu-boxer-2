import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { installPad, press, type PadWindow } from './gamepad-helpers.ts';
import { verificationDirectory } from './verification-frames.ts';
import { DEFAULT_KEYBOARD_P1, DEFAULT_KEYBOARD_P2 } from '../src/game/controls.ts';

test.use({ video: process.env.CI ? 'off' : { mode: 'on', size: { width: 720, height: 844 } } });
test.setTimeout(90_000);

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string) => (await arena(page).getAttribute(`data-${key}`)) ?? '';

/** Loads the page, waits for the art and leaves the fake clock paused on the running exercise. */
async function open(page: Page, lesson = 'combo'): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-11-29T09:00:00Z') });
  await page.goto('./practice.html');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'training');
  await expect(page.locator('#start')).toBeHidden();
  await page.clock.pauseAt(new Date('2026-11-29T10:00:00Z'));
  if (lesson !== 'combo') await choose(page, lesson);
}
/** Chooses an exercise and waits until its scenario really replaced the current one. */
async function choose(page: Page, lesson: string): Promise<void> {
  await page.locator('#practice-lesson').selectOption(lesson);
  for (let i = 0; i < 300 && await attr(page, 'lesson-scenario') !== lesson; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-lesson-scenario', lesson);
  await expect(arena(page)).toHaveAttribute('data-lesson-switch', '');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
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
/** Fully on screen and no horizontal page overflow. */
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
const combo = async (page: Page): Promise<void> => {
  await page.keyboard.press('j'); await page.clock.runFor(80);
  await page.keyboard.press('j'); await page.clock.runFor(80);
  await page.keyboard.press('k'); await page.clock.runFor(700);
};
const directions = async (page: Page, keys: string[]): Promise<void> => {
  for (const key of keys) { await page.keyboard.press(key); await page.clock.runFor(45); }
};
/** Makes the Standard pad visible with a non-confirm action the pause card ignores. */
async function padReady(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(2, true));
  await page.clock.runFor(30);
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(2, false));
  await page.clock.runFor(30);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
}
const ramKeys = async (page: Page): Promise<void> => { await directions(page, ['d', 'd', 'j']); await page.clock.runFor(700); };
const slideKeys = async (page: Page): Promise<void> => { await directions(page, ['a', 'd', 'n']); await page.clock.runFor(1300); };

test('keyboard: the exercise is live at once, a miss explains itself, and successes repeat without start or retry', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page);
  await expect(page.locator('#practice-lesson')).toHaveValue('combo');
  await expect(page.locator('#practice-hint')).toContainText('J → J → K');
  await expect(page.locator('#practice-state')).toHaveText('ТРЕНИРОВКА');
  await expect(page.locator('#practice-timer')).toHaveCount(0);
  await expect(page.locator('#practice-retry')).toHaveCount(0);
  await expect(page.locator('#practice-next')).toHaveCount(0);
  await expect(page.locator('#start')).toBeHidden();

  // A wrong first strike is a hint, not a result screen: the fight keeps running.
  await page.keyboard.press('k'); await page.clock.runFor(300);
  await expect(arena(page)).toHaveAttribute('data-lesson-last', 'failure:wrong-command');
  await expect(page.locator('#practice-state')).toHaveText('НЕ ТА КОМАНДА');
  await expect(page.locator('#practice-reason')).toContainText('На шаге 1 нажмите J.');
  await expect(page.locator('#practice-reason')).toContainText('Распознано: Тяжёлый боковой.');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#pause')).toBeEnabled();
  await page.screenshot({ path: info.outputPath('practice-continuous-miss-1366x768-ru.png') });

  // The exchange re-arms by itself: the same series then succeeds twice.
  await page.clock.runFor(900);
  await combo(page);
  await expect(arena(page)).toHaveAttribute('data-lesson-last', 'success:ok');
  await expect(page.locator('#practice-reason')).toContainText('Получилось');
  await expect(page.locator('#practice-tally')).toHaveText('ВЫПОЛНЕНО 1 · ОШИБОК 1');
  await page.clock.runFor(900);
  await combo(page);
  await expect(page.locator('#practice-tally')).toHaveText('ВЫПОЛНЕНО 2 · ОШИБОК 1');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.screenshot({ path: info.outputPath('practice-continuous-success-1366x768-ru.png') });

  // The hint clears on its own, the command returns and focus was never moved.
  await page.clock.runFor(7000);
  await expect(page.locator('#practice-reason')).toHaveText('');
  await expect(page.locator('#practice-hint')).toBeVisible();

  // Pause keeps the session, blur pauses it and neither restarts the exchange.
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('#practice-pause-picker button')).toHaveCount(7);
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // The pause picker is the one-action lesson switch; it starts a fresh scenario.
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-lesson=punish]').click();
  for (let i = 0; i < 300 && await attr(page, 'lesson-scenario') !== 'punish'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-lesson-scenario', 'punish');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#practice-lesson')).toHaveValue('punish');
  await expect(page.locator('#practice-tally')).toHaveText('');

  // EN mirrors the same continuous contract.
  await page.locator('#fight-lang-en').click();
  await expect(page.locator('#practice-state')).toHaveText('TRAINING');
  await expect(page.locator('#practice-lesson')).toHaveValue('punish');
  await expect(page.locator('#practice-hint')).toContainText('HOLD THE DISTANCE');
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
  await page.close();
  if (info.project.name === 'desktop') await page.video()?.saveAs(info.outputPath('practice-continuous.webm'));
});

test('touch: a wrong strike and a recovered combo stay on the same screen at 390x844', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch project');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await expect(page.locator('#practice-hint')).toContainText('УДАР → УДАР → СИЛЬНЫЙ');
  const before = await box(page, '#practice-card');
  await page.locator('[data-input=heavy]').tap(); await page.clock.runFor(300);
  await expect(arena(page)).toHaveAttribute('data-lesson-last', 'failure:wrong-command');
  await expect(page.locator('#practice-reason')).toBeVisible();
  await expect(page.locator('#practice-hint strong')).toHaveText('УДАР → УДАР → СИЛЬНЫЙ');
  await expect(page.locator('#practice-hint strong')).toBeVisible();
  await expect(page.locator('#practice-reason')).toContainText('На шаге 1 нажмите УДАР.');
  await expect(page.locator('#practice-lesson option:checked')).toHaveText('Серия руками');
  await expectOnScreen(page, '#practice-reason');
  await page.clock.runFor(900);
  for (const input of ['light', 'light', 'heavy']) { await page.locator(`[data-input=${input}]`).tap(); await page.clock.runFor(80); }
  await page.clock.runFor(700);
  await expect(arena(page)).toHaveAttribute('data-lesson-last', 'success:ok');
  await expect(page.locator('#practice-tally')).toHaveText('ВЫПОЛНЕНО 1 · ОШИБОК 1');
  const after = await box(page, '#practice-card');
  expect(Math.abs(after.top - before.top)).toBeLessThanOrEqual(1);
  expect(after.pageHeight).toBeLessThanOrEqual(844);
  await page.screenshot({ path: info.outputPath('practice-touch-error-success-390x844-ru.png') });
  expect(errors).toEqual([]);
});

test('touch: a short landscape accepts a real retry and retains the command through rotation', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch project');
  await page.setViewportSize({ width: 568, height: 320 });
  await open(page);
  const target = (key: string) => `.touch-controls [data-input=${key}]`;
  const exit = '#practice-card [data-practice-exit]';
  const example = '#practice-demo-toggle';
  await expectReachable(page, target('heavy'));
  await page.locator(target('heavy')).tap();
  await page.clock.runFor(300);
  await expect(arena(page)).toHaveAttribute('data-lesson-last', 'failure:wrong-command');

  // Follow the same failed attempt, including both sides of the old 600px breakpoint.
  for (const [width, height] of [[568, 320], [320, 568], [600, 280], [640, 280], [600, 340], [601, 340], [640, 360], [390, 844], [844, 390], [568, 320]]) {
    await page.setViewportSize({ width, height });
    if (width === 600) await page.locator('#fight-lang-en').tap();
    await page.clock.runFor(32);
    for (const selector of ['#practice-lesson', '#pause', example, exit,
      ...['left', 'down', 'right', 'up', 'dodge', 'block', 'light', 'heavy'].map(target)]) {
      await expectOnScreen(page, selector);
      await expectReachable(page, selector);
    }
    const pickerSpace = await page.locator('#practice-lesson').evaluate((select: HTMLSelectElement) => {
      const style = getComputedStyle(select);
      const pen = document.createElement('canvas').getContext('2d')!;
      pen.font = [style.fontWeight, style.fontSize, style.fontFamily].join(' ');
      return select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        - pen.measureText(select.selectedOptions[0].label).width;
    });
    expect(pickerSpace, `room for the selector arrow at ${width}`).toBeGreaterThanOrEqual(18);
    const command = await Promise.all(['light', 'light', 'heavy'].map(key => page.locator(target(key)).innerText()));
    await expect(page.locator('#practice-hint strong')).toHaveText(command.join(' → '));
    for (const selector of ['#practice-hint strong', '#practice-reason', '#practice-tally']) {
      await expect(page.locator(selector)).toBeVisible();
      await expectReachable(page, selector);
    }
    await expect(arena(page)).toHaveAttribute('data-lesson-tally', '0/1');
  }
  await expect(page.locator('#practice-reason')).toContainText('Press STRIKE on step 1.');
  await expect(page.locator('#practice-lesson option:checked')).toHaveText('Punch combo');
  await page.clock.runFor(900);
  for (const key of ['light', 'light', 'heavy']) {
    await page.locator(target(key)).tap();
    await page.clock.runFor(80);
  }
  await page.clock.runFor(700);
  await expect(arena(page)).toHaveAttribute('data-lesson-last', 'success:ok');
  await expect(arena(page)).toHaveAttribute('data-lesson-tally', '1/1');
  await page.locator(example).tap();
  await expect(page.locator('#practice-demo-command')).toHaveText('STRIKE → STRIKE → HEAVY');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#practice-demo-close').tap();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#pause').tap();
  await expect(page.locator('#pause-card')).toBeVisible();
  const covered = await page.locator(example).evaluate(button => {
    const r = button.getBoundingClientRect();
    return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('#overlay');
  });
  expect(covered, 'the example cannot intercept a tap on the pause layer').toBe(true);
  await page.locator('#pause-restart').tap();
  await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-lesson-tally', '0/0');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // At 200% page zoom the dialog must scroll, without text colliding or
  // reopening on the controls below the example.
  await page.setViewportSize({ width: 160, height: 284 });
  for (let visit = 0; visit < 2; visit++) {
    await page.locator(example).tap();
    const dialog = page.locator('#practice-demo');
    await expect(dialog).toBeVisible();
    await expectReachable(page, '#practice-demo-canvas');
    const command = await box(page, '#practice-demo-command');
    const verdict = await box(page, '#practice-demo-verdict');
    expect(command.bottom).toBeLessThanOrEqual(verdict.top);
    await page.locator('#practice-demo-close').tap();
    await expect(dialog).toBeHidden();
  }
  await page.setViewportSize({ width: 568, height: 320 });
  await page.clock.resume();
  await page.locator(exit).tap();
  await expect(page.locator('#practice')).toBeFocused();
});

test('touch: odd start, example and timed break give distinct current steps, then the first retry counts', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch project');
  await page.setViewportSize({ width: 600, height: 280 });
  await open(page);
  const reason = page.locator('#practice-reason');
  const tap = async (action: string, ms = 160) => {
    const sel = `.touch-controls [data-input=${action}]`;
    await expectReachable(page, sel);
    await page.tap(sel);
    await page.clock.runFor(ms);
  };
  const card = async () => {
    for (const selector of ['#practice-demo-toggle', '#practice-card [data-practice-exit]', '#practice-hint strong', '#practice-reason']) {
      await expectOnScreen(page, selector);
      await expectReachable(page, selector);
    }
    expect(await page.locator('#practice-card').evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
  };
  await tap('heavy', 1200);
  await expect(reason).toContainText('На шаге 1 нажмите УДАР.');
  await tap('light');
  await expect(reason).toBeEmpty();
  await tap('heavy', 240);
  await expect(reason).toHaveText('На шаге 2 нажмите УДАР. Распознано: Тяжёлый боковой.');
  await card();
  await page.tap('#pause');
  await expect(page.locator('[data-practice-lesson=combo]')).toHaveText('Серия руками');
  await expect(page.locator('[data-practice-lesson=mixed]')).toHaveText('Руки и ноги');
  await page.tap('#resume');
  await page.clock.runFor(1000);
  await page.tap('#practice-demo-toggle');
  await page.clock.runFor(2400);
  await expect(page.locator('#practice-demo-command')).toHaveText('УДАР → УДАР → СИЛЬНЫЙ');
  await page.tap('#practice-demo-close');
  await expect(arena(page)).toHaveAttribute('data-lesson-tally', '0/2');
  await tap('light'); await tap('light'); await tap('heavy', 1400);
  await expect(arena(page)).toHaveAttribute('data-lesson-tally', '1/2');
  await expect(reason).toContainText('36 (15%)');
  await card();
  await tap('light', 680); await tap('light', 550);
  await expect(arena(page)).toHaveAttribute('data-lesson-last', 'failure:series-broken');
  await expect(reason).toHaveText('Серия прервалась на шаге 2. Повторите чуть быстрее.');
  await card();
  await page.tap('#fight-lang-en');
  await expect(reason).toHaveText('Combo broke at step 2. Try a quicker rhythm.');
  await card();
});

test('only a released retry on an idle prefix keeps the score and accepts the first fresh strike', async ({ page }, info) => {
  const touch = info.project.name === 'mobile';
  await page.setViewportSize(touch ? { width: 600, height: 280 } : { width: 1366, height: 768 });
  await open(page);
  const retry = page.locator('#practice-retry-series');
  const tap = async (action: 'light' | 'heavy', ms = 160) => {
    if (touch) await page.tap(`.touch-controls [data-input=${action}]`);
    else await page.keyboard.press(action === 'light' ? 'j' : 'k');
    await page.clock.runFor(ms);
  };
  await expect(retry).toBeHidden();
  await tap('light'); await tap('light'); await tap('heavy', 1500);
  await expect(arena(page)).toHaveAttribute('data-lesson-tally', '1/0');
  await tap('light', 480);
  await expect(retry).toBeHidden();
  await page.keyboard.down('r');
  await page.clock.runFor(1900);
  await page.keyboard.up('r');
  await expect(retry).toContainText('Счёт сохранится');
  await expect(retry.locator('kbd')).toHaveText(touch ? '' : 'R');
  await expect(arena(page)).toHaveAttribute('data-lesson-step', '1');
  await expectReachable(page, '#practice-retry-series');
  expect((await box(page, '#practice-retry-series')).height).toBeGreaterThanOrEqual(44);
  const bounds = await box(page, '#practice-retry-series');
  await page.mouse.move(bounds.left + 12, bounds.top + 16);
  await page.mouse.down();
  await page.keyboard.down('l');
  await page.keyboard.press('r');
  await page.clock.runFor(200);
  await expect(retry).toBeHidden();
  await page.keyboard.up('l');
  await page.clock.runFor(200);
  await expect(retry).toBeVisible();
  await page.mouse.up();
  await expect(arena(page)).toHaveAttribute('data-lesson-step', '1');
  await page.keyboard.down('r');
  await page.locator('#practice-demo-toggle').click();
  await page.locator('#practice-demo-close').click();
  await page.keyboard.up('r');
  await expect(arena(page)).toHaveAttribute('data-lesson-step', '1');
  if (touch) await retry.tap();
  else {
    await page.keyboard.down('r');
    await page.clock.runFor(128);
    await expect(retry).toBeVisible();
    await page.keyboard.up('r');
  }
  await expect(arena(page)).toBeFocused();
  await expect(arena(page)).toHaveAttribute('data-lesson-tally', '1/0');
  await expect(arena(page)).toHaveAttribute('data-lesson-step', '0');
  await expect(retry).toBeHidden();
  await tap('light'); await tap('light'); await tap('heavy', 1500);
  await expect(arena(page)).toHaveAttribute('data-lesson-tally', '2/0');
  await tap('light', 1700);
  await page.keyboard.press('j');
  await page.keyboard.press('r');
  await page.clock.runFor(1500);
  await expect(arena(page)).toHaveAttribute('data-lesson-tally', '2/1');
  await expect(arena(page)).toHaveAttribute('data-lesson-last', 'failure:series-broken');
});

test('Select carried into an offer or through pause is inert, a fresh pad retry preserves the prior mistake', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'pad route');
  await installPad(page);
  await open(page);
  await padReady(page);
  const retry = page.locator('#practice-retry-series');
  const select = async (held: boolean) => {
    await page.evaluate(value => (window as unknown as PadWindow).__pad.setButton(8, value), held);
    await page.clock.runFor(48);
  };
  const series = async () => {
    for (const index of [0, 0, 2]) { await press(page, index); await page.clock.runFor(60); }
    await page.clock.runFor(1500);
  };
  await series();
  await press(page, 2); await page.clock.runFor(1400);
  await press(page, 0); await select(true); await page.clock.runFor(1800); await select(false);
  await expect(retry.locator('kbd')).toHaveText('View');
  await select(true); await press(page, 9); await press(page, 9); await select(false);
  await expect(arena(page)).toHaveAttribute('data-lesson-step', '1');
  await expect(arena(page)).toHaveAttribute('data-lesson-tally', '1/1');
  await press(page, 8);
  await expect(retry).toBeHidden();
  await expect(arena(page)).toHaveAttribute('data-lesson-step', '0');
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  await series();
  await expect(arena(page)).toHaveAttribute('data-lesson-tally', '2/1');
});

test('touch: a mixed chain reports the right leg, an unfinished prefix is not a verdict, reset starts clean', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch project');
  await page.setViewportSize({ width: 320, height: 568 });
  await open(page, 'mixed');
  const play = async (...inputs: string[]) => {
    for (const input of inputs) {
      const sel = `.touch-controls [data-input=${input}]`;
      await expectReachable(page, sel);
      await page.tap(sel);
      await page.clock.runFor(160);
    }
    await page.clock.runFor(1400);
  };
  const reason = page.locator('#practice-reason');
  await expect(page.locator('#practice-lesson option:checked')).toHaveText('Руки и ноги');
  await expect(page.locator('#practice-hint strong')).toHaveText('УДАР → УДАР → ПЕР. НОГА → ЗАДН. НОГА');
  const linesPerButton = await page.locator('#practice-hint strong').evaluate(el => {
    const text = el.firstChild!;
    return [...text.textContent!.matchAll(/(?:ПЕР|ЗАДН)\.\sНОГА/g)].map(match => {
      const range = document.createRange();
      range.setStart(text, match.index);
      range.setEnd(text, match.index + match[0].length);
      return range.getClientRects().length;
    });
  });
  expect(linesPerButton).toEqual([1, 1]);
  await play('light', 'light', 'heavy');
  await expect(reason).toContainText('На шаге 3 нажмите ПЕР. НОГА.');
  await expectReachable(page, '#practice-demo-toggle');
  await expectReachable(page, '#practice-card [data-practice-exit]');
  await play('light', 'light', 'leadKick', 'rearKick');
  await expect(arena(page)).toHaveAttribute('data-lesson-tally', '1/1');
  await expect(reason).toContainText('50');
  await play('light', 'light');
  await expect(arena(page)).toHaveAttribute('data-lesson-tally', '1/1');
  await expect(arena(page)).toHaveAttribute('data-lesson-step', '2');
  await expect(reason).toBeEmpty();
  const retry = page.locator('#practice-retry-series');
  await expect(retry).toContainText('Серию заново');
  await retry.tap();
  await play('light', 'light', 'leadKick', 'rearKick');
  await expect(arena(page)).toHaveAttribute('data-lesson-tally', '2/1');
  await play('light', 'light');
  await expect(retry).toBeVisible();
  await page.tap('#pause'); await page.tap('#pause-restart');
  await expect(arena(page)).toHaveAttribute('data-lesson-tally', '0/0');
  await expect(reason).toBeEmpty();
  await page.tap('.touch-controls [data-input=light]'); await page.clock.runFor(160);
  await page.tap('.touch-controls [data-input=heavy]'); await page.clock.runFor(200);
  await expect(reason).toContainText('На шаге 2');
  await page.locator('#practice-lesson').selectOption('combo');
  await expect(arena(page)).toHaveAttribute('data-lesson-switch', 'combo');
  await expect(reason).toBeEmpty();
  await page.clock.runFor(1100);
  await expect(arena(page)).toHaveAttribute('data-lesson-scenario', 'combo');
  await expect(reason).toBeEmpty();
  await expect(arena(page)).toHaveAttribute('data-lesson-tally', '0/0');
  await play('light', 'light', 'heavy');
  await expect(arena(page)).toHaveAttribute('data-lesson-tally', '1/0');
});

test('remapped keyboard exercise, pause and correction match the keys after selection and return focus', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard');
  await page.addInitScript(settings => localStorage.setItem('mu-boxer.settings', JSON.stringify(settings)), {
    version: 1, locale: 'en', soundEnabled: false,
    controls: { keyboard: { p1: { ...DEFAULT_KEYBOARD_P1, light: ['KeyI'], heavy: ['KeyO'] }, p2: DEFAULT_KEYBOARD_P2 } },
  });
  await open(page);
  const select = page.locator('#practice-lesson');
  await expect(select.locator('option:checked')).toHaveText('Combo I → I → O');
  await select.press('ArrowDown');
  await expect(arena(page)).toHaveAttribute('data-lesson-scenario', 'mixed');
  await expect(arena(page)).toBeFocused();
  await expect(select.locator('option:checked')).toHaveText('Combo I → I → N → M');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-practice-lesson=combo]')).toHaveText('Combo I → I → O');
  await page.click('[data-practice-lesson=combo]');
  await expect(arena(page)).toBeFocused();
  await expect(page.locator('#practice-hint strong')).toHaveText('I → I → O');
  await page.keyboard.press('j'); await page.clock.runFor(160);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  await page.keyboard.press('o'); await page.clock.runFor(1200);
  await expect(page.locator('#practice-reason')).toContainText('Press I on step 1.');
  for (const k of 'iio') { await page.keyboard.press(k); await page.clock.runFor(160); }
  await page.clock.runFor(800);
  await expect(arena(page)).toHaveAttribute('data-lesson-tally', '1/1');
});

test('the ram and the heel-slide swap repeat their real contacts and re-stage the marks', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await open(page, 'ram');
  await ramKeys(page);
  await expect(arena(page)).toHaveAttribute('data-lesson-last', 'success:ok');
  await expect(page.locator('#practice-tally')).toHaveText('ВЫПОЛНЕНО 1 · ОШИБОК 0');
  await page.clock.runFor(900);
  await ramKeys(page);
  await expect(page.locator('#practice-tally')).toHaveText('ВЫПОЛНЕНО 2 · ОШИБОК 0');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  await choose(page, 'heelSwap');
  const recipe = '← › → + N → ← ×2 + J';
  await expect(page.locator('#practice-hint strong')).toHaveText(recipe);
  await slideKeys(page);
  await expect(arena(page)).toHaveAttribute('data-player-facing', '-1');
  await expect(page.locator('#practice-hint strong')).toHaveText(recipe);
  await page.locator('#practice-demo-toggle').click();
  await expect(page.locator('#practice-demo-command')).toHaveText(recipe);
  await page.locator('#practice-demo-close').click();
  await directions(page, ['a', 'a', 'j']); await page.clock.runFor(700);
  await expect(arena(page)).toHaveAttribute('data-lesson-last', 'success:ok');
  for (let i = 0; i < 300 && (await attr(page, 'lesson-ready') !== 'true' || await attr(page, 'player-facing') !== '1'); i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-player-facing', '1');
  await expect(page.locator('#practice-hint strong')).toHaveText(recipe);
  await slideKeys(page);
  await directions(page, ['a', 'a', 'j']); await page.clock.runFor(700);
  await expect(page.locator('#practice-tally')).toHaveText('ВЫПОЛНЕНО 2 · ОШИБОК 0');
  expect(errors).toEqual([]);
});

test('touch Slide and Turn shows the winning directions before the swap and through a retry', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch route');
  await page.setViewportSize({ width: 320, height: 568 });
  await open(page, 'heelSwap');
  const recipe = '← › → + ПЕР. НОГА → ← ×2 + УДАР';
  const tap = async (...keys: string[]) => {
    for (const key of keys) {
      const selector = `[data-input="${key}"]`;
      await expectReachable(page, selector);
      await page.locator(selector).tap();
      await page.clock.runFor(45);
    }
  };
  await page.locator('#practice-demo-toggle').tap();
  const command = page.locator('#practice-demo-command');
  await expect(command).toHaveText(recipe);
  await page.setViewportSize({ width: 568, height: 320 });
  await page.locator('#practice-demo-play').tap();
  await page.clock.runFor(1100);
  await expect(command).toHaveText(recipe);
  await expectOnScreen(page, '#practice-demo-command');
  await page.locator('#practice-demo-close').tap();
  await page.setViewportSize({ width: 320, height: 568 });
  for (const direction of ['right', 'left']) {
    await expect(page.locator('#practice-hint strong')).toHaveText(recipe);
    await tap('left', 'right', 'leadKick');
    await page.clock.runFor(1300);
    await expect(arena(page)).toHaveAttribute('data-player-facing', '-1');
    await expect(page.locator('#practice-hint strong')).toHaveText(recipe);
    await tap(direction, direction, 'light');
    await page.clock.runFor(700);
    await expect(arena(page)).toHaveAttribute('data-lesson-last', direction === 'left' ? 'success:ok' : 'failure:wrong-command');
    await page.clock.runFor(900);
  }
  await expect(page.locator('#practice-tally')).toHaveText('ВЫПОЛНЕНО 1 · ОШИБОК 1');
});

test('mixed: four real contacts with both legs score the long series and its damage', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await open(page, 'mixed');
  for (const key of ['j', 'j', 'n', 'm']) { await page.keyboard.press(key); await page.clock.runFor(80); }
  await page.clock.runFor(900);
  await expect(arena(page)).toHaveAttribute('data-lesson-last', 'success:ok');
  await expect(page.locator('#practice-reason')).toContainText('снято HP:');
  await expect(page.locator('#practice-tally')).toHaveText('ВЫПОЛНЕНО 1 · ОШИБОК 0');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('low-high: the threat repeats after recovery and both blocks count again', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await open(page, 'lowHigh');
  await page.clock.runFor(1300);
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'lowHigh');
  await page.keyboard.down('s'); await page.keyboard.down('l');
  await page.clock.runFor(450);
  await expect(arena(page)).toHaveAttribute('data-lesson-step', '1');
  await page.keyboard.up('s');
  await page.clock.runFor(1200);
  await page.keyboard.up('l');
  await expect(arena(page)).toHaveAttribute('data-lesson-last', 'success:ok');
  await expect(page.locator('#practice-tally')).toHaveText('ВЫПОЛНЕНО 1 · ОШИБОК 0');

  // No reset: wait for the next naturally scheduled threat and repeat.
  for (let i = 0; i < 300 && await attr(page, 'worker-action') !== 'lowHigh'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'lowHigh');
  await page.keyboard.down('s'); await page.keyboard.down('l');
  await page.clock.runFor(450);
  await page.keyboard.up('s');
  await page.clock.runFor(1200);
  await page.keyboard.up('l');
  await expect(page.locator('#practice-tally')).toHaveText('ВЫПОЛНЕНО 2 · ОШИБОК 0');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(errors).toEqual([]);
});

test('punish: the whiff repeats, the recovery hit scores, and an idle unanswered threat is silent', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await open(page, 'punish');
  await page.clock.runFor(1700);
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  await page.keyboard.down('d'); await page.clock.runFor(480); await page.keyboard.up('d');
  await page.keyboard.press('j'); await page.clock.runFor(500);
  await expect(arena(page)).toHaveAttribute('data-lesson-last', 'success:ok');
  await expect(page.locator('#practice-reason')).toContainText('снято HP:');
  await expect(page.locator('#practice-tally')).toHaveText('ВЫПОЛНЕНО 1 · ОШИБОК 0');

  // Wait for the repeated threat and answer again, still without a page reset.
  for (let i = 0; i < 300 && await attr(page, 'worker-action') !== 'thrust'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'thrust');
  await page.clock.runFor(500);
  await page.keyboard.down('d'); await page.clock.runFor(480); await page.keyboard.up('d');
  await page.keyboard.press('j'); await page.clock.runFor(500);
  await expect(page.locator('#practice-tally')).toHaveText('ВЫПОЛНЕНО 2 · ОШИБОК 0');

  // The re-arm stages the marks; an idle player lets the next threats pass silently.
  await page.clock.runFor(900);
  const tally = await page.locator('#practice-tally').textContent();
  await page.clock.runFor(7000);
  await expect(page.locator('#practice-tally')).toHaveText(tally!);
  await expect(page.locator('#practice-reason')).toHaveText('');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(errors).toEqual([]);
});

test('the practice page fits every required viewport, rotation and 200% text, with the pause layer reachable', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
  test.setTimeout(120_000);
  await open(page);
  const sizes = [[320, 568], [390, 844], [844, 390], [768, 1024], [1366, 768], [1920, 1080], [683, 384]] as const;
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(60);
    const metrics = await box(page, '.practice-page');
    expect(metrics.pageWidth, `${width}x${height} horizontal overflow`).toBeLessThanOrEqual(width);
    // Short overlapping layouts scroll only the goal or the pause card, never the live screen.
    expect(metrics.pageHeight, `${width}x${height} page height`).toBeLessThanOrEqual(height);
    await expectOnScreen(page, '.arena-shell');
    await expectOnScreen(page, '#practice-card');
    await expectOnScreen(page, '#practice-lesson');
    await expect(page.locator('#start')).toBeHidden();
    await expect(page.locator('#practice-retry')).toHaveCount(0);
    await expect(page.locator('#practice-next')).toHaveCount(0);
    const hintFont = await page.evaluate(() => Number.parseFloat(getComputedStyle(document.querySelector('#practice-hint')!).fontSize));
    if (width <= 900) expect(hintFont, `${width} hint font`).toBeGreaterThanOrEqual(16);
    if (width <= 900) {
      for (const input of ['left', 'right', 'light', 'heavy', 'block']) {
        const target = page.locator(`[data-input=${input}]`);
        await expect(target).toBeVisible();
        const b = await target.boundingBox();
        expect(b!.width, `${input} width at ${width}`).toBeGreaterThanOrEqual(44);
        expect(b!.height, `${input} height at ${width}`).toBeGreaterThanOrEqual(44);
        await expectReachable(page, `[data-input=${input}]`);
      }
      await expect(page.locator('#practice-goal-toggle')).toHaveCount(0);
    }
    // The pause layer is a page overlay, not a card clipped by the arena.
    await page.keyboard.press('Escape');
    await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
    await page.locator('#resume').scrollIntoViewIfNeeded();
    await expectReachable(page, '#resume');
    await page.locator('#pause-restart').scrollIntoViewIfNeeded();
    await expectReachable(page, '#pause-restart');
    const pause = await box(page, '#pause-card');
    expect(pause.top).toBeGreaterThanOrEqual(0);
    expect(pause.bottom).toBeLessThanOrEqual(height + 0.5);
    await page.locator('#resume').click();
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await page.screenshot({ path: info.outputPath(`practice-${width}x${height}-ru.png`) });
  }
  // Rotate the already-open screen both ways without losing the arena or the input.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(60);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(60);
  await expectOnScreen(page, '.arena-shell');
  await expectOnScreen(page, '[data-input=light]');
  await expectOnScreen(page, '#practice-card');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(60);
  await expectOnScreen(page, '.arena-shell');
  await expectOnScreen(page, '[data-input=light]');

  await page.locator('#fight-lang-en').click();
  await expect(page.locator('#practice-state')).toHaveText('TRAINING');
  await expect(page.locator('#practice-pause-picker .practice-pause-label')).toHaveText('CHANGE THE EXERCISE');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('the practice card marks only the controls the selected exercise needs', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch layout');
  await open(page);
  const needed = async (input: string) => page.locator(`[data-input=${input}]`).getAttribute('data-lesson-needed');
  expect(await needed('light')).toBe('true');
  expect(await needed('heavy')).toBe('true');
  expect(await needed('dodge')).toBe('false');
  expect(await needed('down')).toBe('false');

  await choose(page, 'lowHigh');
  expect(await needed('down')).toBe('true');
  expect(await needed('block')).toBe('true');
  expect(await needed('light')).toBe('false');
  await expect(page.locator('.technique-controls')).toBeHidden();

  await choose(page, 'heelSwap');
  expect(await needed('leadKick')).toBe('true');
  await expect(page.locator('[data-input=leadKick]')).toBeVisible();
  await expect(page.locator('[data-input=rearKick]')).toBeHidden();
  await expect(page.locator('.technique-controls')).toBeVisible();

  await choose(page, 'combo');
  await expect(page.locator('.technique-controls')).toBeHidden();
  expect(await needed('leadKick')).toBe('false');
});

test('the Standard pad plays, switches the exercise from pause and leaves without a start screen', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop pad route');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await installPad(page);
  await open(page);
  // Touch the controller while paused so selecting it is not also a strike.
  await page.keyboard.press('Escape');
  await padReady(page);
  for (const selector of ['#practice-lesson option:checked', '#practice-pause-picker [data-practice-lesson=combo]', '#practice-hint strong']) {
    await expect(page.locator(selector)).toContainText('A/× → A/× → X/□');
  }
  await expect(page.locator('#practice-pause-picker [data-practice-lesson=mixed]')).toHaveText('A/× · A/× · B/○ · Y/△');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await press(page, 0); await press(page, 0); await press(page, 2);
  await page.clock.runFor(700);
  await expect(arena(page)).toHaveAttribute('data-lesson-last', 'success:ok');
  await expect(page.locator('#practice-tally')).toHaveText('ВЫПОЛНЕНО 1 · ОШИБОК 0');

  // Pause, walk the pad to the picker and choose punish: no start button follows.
  await press(page, 9);
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await press(page, 12); await press(page, 12);
  await expect(page.locator('#practice-pause-picker button[data-practice-lesson=punish]')).toBeFocused();
  await press(page, 0);
  for (let i = 0; i < 300 && await attr(page, 'lesson-scenario') !== 'punish'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-lesson-scenario', 'punish');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#start')).toBeHidden();

  // The example is a practice dialog: the pad plays/closes it and the fight stays paused then resumes.
  await page.locator('#practice-demo-toggle').click();
  await expect(page.locator('#practice-demo')).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await press(page, 12); await press(page, 12);
  await expect(page.locator('#practice-demo-play')).toBeFocused();
  await press(page, 0); // play the reduced-motion example
  await expect(page.locator('#practice-demo-play')).toHaveAttribute('aria-pressed', 'true');
  await press(page, 1); // East closes the dialog through its data-pad-back
  await expect(page.locator('#practice-demo')).toBeHidden();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(await attr(page, 'player-action')).toBe('');

  // East from pause follows the practice exit into the menu and restores its item.
  await press(page, 9);
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  const navigation = page.waitForURL(/index\.html\?focus=practice$/);
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(1, true));
  await page.clock.runFor(100);
  await navigation;
  expect(errors).toEqual([]);
});

test('a pad disconnect pauses the exchange and never resumes it by itself', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop pad lifecycle');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await installPad(page);
  await open(page);
  await page.keyboard.press('Escape');
  await padReady(page);
  await page.locator('#resume').click();
  await page.evaluate(() => (window as unknown as PadWindow).__pad.connect(false));
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('#practice-lesson option:checked')).toHaveText('Серия J → J → K');
  await expect(page.locator('[data-practice-lesson=combo]')).toHaveText('Серия J → J → K');
  await page.evaluate(() => (window as unknown as PadWindow).__pad.connect(true));
  await page.clock.runFor(2000);
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(errors).toEqual([]);
});

test('a failed art load keeps the card and retries the load, then the training starts by itself', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop load error');
  await page.route('**/art/fight/manifest.json', route => route.fulfill({ status: 500, body: '' }));
  await page.clock.install({ time: new Date('2026-11-29T09:00:00Z') });
  await page.goto('./practice.html');
  await expect(page.locator('#start')).toHaveText('ПОВТОРИТЬ ЗАГРУЗКУ');
  await expect(page.locator('#load-status')).toHaveText('Не загрузился список рисунков.');
  await expect(arena(page)).toHaveAttribute('data-phase', 'menu');
  await expect(page.locator('#practice-state')).toHaveText('ГОТОВИМ АРЕНУ');
  await page.unroute('**/art/fight/manifest.json');
  await page.locator('#start').click();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-lesson-stage', 'training');
  await expect(page.locator('#start')).toBeHidden();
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

test('a practice example draws only during playback or an explicit change', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'demo rendering');
  await open(page, 'punish');
  const canvas = page.locator('#practice-demo-canvas');
  const play = page.locator('#practice-demo-play');
  await page.locator('#practice-demo-toggle').click();
  await expect(play).toHaveAttribute('aria-pressed', 'false');
  await expect(canvas).toHaveAttribute('data-step', '0');
  const probe = await canvas.evaluateHandle(element => {
    const context = (element as HTMLCanvasElement).getContext('2d')!;
    const original = context.drawImage;
    let draws = 0;
    context.drawImage = new Proxy(original, {
      apply(target, receiver, args) {
        draws++;
        return Reflect.apply(target, receiver, args);
      },
    });
    return () => draws;
  });
  const draws = () => probe.evaluate(read => read());
  const expectStill = async () => {
    const count = await draws();
    const step = await canvas.getAttribute('data-step');
    await page.clock.runFor(2000);
    expect(await draws()).toBe(count);
    expect(await canvas.getAttribute('data-step')).toBe(step);
  };
  await expectStill();
  await play.click();
  await page.clock.runFor(515);
  expect(await draws()).toBeGreaterThan(1);
  await play.click();
  await expect(play).toHaveAttribute('aria-pressed', 'false');
  const paused = Number(await canvas.getAttribute('data-step'));
  expect(paused).toBeGreaterThan(0);
  await expectStill();
  await play.click();
  await page.clock.runFor(250);
  expect(Number(await canvas.getAttribute('data-step'))).toBeGreaterThan(paused);
  await play.click();
  await page.locator('#practice-demo-replay').click();
  await expect(canvas).toHaveAttribute('data-step', '0');
  await expect(play).toHaveAttribute('aria-pressed', 'true');
  await page.clock.runFor(150);
  expect(Number(await canvas.getAttribute('data-step'))).toBeGreaterThan(0);
  await page.locator('#practice-demo-close').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expectStill();
  await probe.dispose();
});

test('a failed example keeps the command and exit usable and can reopen', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'demo rendering');
  await open(page, 'heelSwap');
  const canvas = page.locator('#practice-demo-canvas');
  await canvas.evaluate(element => {
    const context = (element as HTMLCanvasElement).getContext('2d')!;
    const original = context.drawImage;
    context.drawImage = () => {
      context.drawImage = original;
      throw new Error('test frame copy failure');
    };
  });
  const toggle = page.locator('#practice-demo-toggle');
  await toggle.click();
  await expect(page.locator('#practice-demo-error')).toBeVisible();
  await expect(page.locator('#practice-demo-command')).toHaveText('← › → + N → ← ×2 + J');
  await expect(page.locator('#practice-demo-play')).toBeDisabled();
  await expect(page.locator('#practice-demo-replay')).toBeDisabled();
  await page.locator('#practice-demo-close').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await toggle.click();
  await expect(page.locator('#practice-demo-error')).toBeHidden();
  await expect(canvas).toBeVisible();
  await expect(page.locator('#practice-demo-play')).toBeEnabled();
  await expect(page.locator('#practice-demo-replay')).toBeEnabled();
});

test('the lesson example pauses the live exchange, plays through the same checker and never credits it', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop example');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./practice.html');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  const fab = page.locator('#practice-demo-toggle');
  const dialog = page.locator('#practice-demo');
  await expect(dialog).toBeHidden();

  for (const lesson of ['combo', 'mixed', 'ram', 'lowHigh', 'punish', 'heelSwap']) {
    await page.locator('#practice-lesson').selectOption(lesson);
    await expect(arena(page)).toHaveAttribute('data-lesson-scenario', lesson);
    // Changing the lesson while the dialog is open closes it with the old scene.
    if (lesson === 'ram') {
      await openExample(page);
      await page.locator('#practice-lesson').selectOption('ram');
      await expect(dialog).toBeHidden();
    }
    await openExample(page);
    await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
    // Reduced motion starts the example paused; the explicit play button starts it.
    await expect(page.locator('#practice-demo-verdict')).toContainText('Пример на паузе');
    await page.locator('#practice-demo-play').click();
    await expect(dialog).toHaveAttribute('data-demo-state', 'success', { timeout: 30_000 });
    await expect(page.locator('#practice-demo-verdict')).toContainText('Пример дошёл до зачёта');
    await page.locator('#practice-demo-close').click();
    await expect(dialog).toBeHidden();
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  }
  // A closed example never credits a live exchange.
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'running');
  await expect(page.locator('#practice-tally')).toHaveText('');

  // Focus returns to the control that opened the dialog; Escape closes it too.
  await fab.click();
  await expect(dialog).toBeVisible();
  await expect(page.locator('#practice-demo-close')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(fab).toBeFocused();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // Steps follow real contacts; after switching to EN a fresh miss explains itself in EN.
  await page.locator('#practice-lesson').selectOption('combo');
  await expect(arena(page)).toHaveAttribute('data-lesson-scenario', 'combo');
  await page.keyboard.press('j');
  await expect(page.locator('#practice-steps li').first()).toHaveAttribute('data-state', 'done', { timeout: 15_000 });
  await page.locator('#fight-lang-en').click();
  // The contact credits the step while the jab is still active. Wait for a
  // fresh command to be legal before checking the localized verdict.
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  await page.keyboard.press('k');
  await expect(arena(page)).toHaveAttribute('data-lesson-last', 'failure:wrong-command', { timeout: 10_000 });
  await expect(page.locator('#practice-state')).toHaveText('WRONG COMMAND');
  await expect(page.locator('#practice-reason')).toContainText('Recognized: Heavy hook.');
  await expect(page.locator('#practice-reason')).toContainText('Press J on step 2.');
  await expect(page.locator('#practice-steps li strong').first()).toHaveText('First light lands');
  // The live hint re-localizes when the page language changes.
  await page.locator('#fight-lang-ru').click();
  await expect(page.locator('#practice-reason')).toContainText('Распознано: Тяжёлый боковой.');
  await expect(page.locator('#practice-reason')).toContainText('На шаге 2 нажмите J.');
  await expect(page.locator('#practice-steps li strong').first()).toHaveText('Лёгкий до цели');
  expect(errors).toEqual([]);
});

test('the lesson example dialog fits desktop, phone portrait and landscape viewports', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewport matrix for the example');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./practice.html');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  const dialog = page.locator('#practice-demo');
  const close = page.locator('#practice-demo-close');
  for (const [width, height, name] of [[1366, 768, 'desktop-ru'], [1920, 1080, 'wide-ru'], [390, 844, 'phone-ru'], [844, 390, 'landscape-ru'],
    [300, 140, 'short-zoom'], [422, 195, 'landscape-zoom']] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(60);
    await openExample(page);
    await expect(close).toBeFocused();
    await expectOnScreen(page, '#practice-demo-close');
    await expectReachable(page, '#practice-demo-close');
    const status = await box(page, '#practice-demo-verdict');
    expect(status.bottom).toBeLessThanOrEqual((await box(page, '#practice-demo-close')).top);
    await expectReachable(page, '#practice-demo-canvas');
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

test('free practice: the dummy session lives on the same page, pauses into setup, guide, marks and back', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const freeAttr = async (key: string) => attr(page, `free-${key}`);
  const runTo = async (read: () => Promise<string>, want: string): Promise<void> => {
    for (let i = 0; i < 400 && await read() !== want; i++) await page.clock.runFor(20);
  };
  await open(page);
  const workerHpBefore = await page.locator('#worker-hp').textContent();

  // The free session is one pause-picker action away and starts fighting at once.
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await runTo(() => attr(page, 'practice-mode'), 'free');
  // The mode flag is written inside prepare(); one more frame writes the phase.
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await expect(arena(page)).toHaveAttribute('data-free-player', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'worker');
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'idle');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#practice-state')).toHaveText('СВОБОДНАЯ ПРАКТИКА');
  await expect(page.locator('#practice-hint')).toContainText('БОКСЁР');
  // The HUD names the fighters actually sitting in the seats (#302).
  const leftName = page.locator('.fighter-hud.player-hud strong');
  const rightName = page.locator('.fighter-hud.worker-hud strong');
  await expect(leftName).toHaveText('БОКСЁР');
  await expect(rightName).toHaveText('РАБОЧИЙ');
  await expect(page.locator('#practice-free-actions')).toBeVisible();
  await expect(page.locator('#practice-demo-toggle')).toBeHidden();

  // The picker highlight follows the live selection in the pause.
  await expect(page.locator('#practice-pause-picker button[data-practice-mode=free]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#practice-pause-picker button[data-practice-lesson=combo]')).toHaveAttribute('aria-pressed', 'false');

  // The idle dummy really takes the jab, and the vitals come back between exchanges.
  await page.keyboard.press('j'); await page.clock.runFor(400);
  await expect(page.locator('#worker-hp')).not.toHaveText(workerHpBefore!);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.runFor(2000);
  await expect(page.locator('#worker-hp')).toHaveText(workerHpBefore!);

  // The pause keeps the setup: composition, behavior and the neutral-AI note.
  // One visit applies every change (#1009): a setup selection rebuilds the
  // session back into the same pause, and the row resumes when asked.
  const setup = page.locator('#practice-free-setup');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await setup.locator('[data-mode=cpu]').click();
  await runTo(() => freeAttr('dummy-mode'), 'cpu');
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'cpu');
  await expect(setup).toBeVisible();
  await expect(setup.locator('[data-mode=cpu]')).toBeEnabled();
  await expect(page.locator('#practice-free-ai-note')).toBeHidden();
  await setup.locator('[data-dummy=boxer]').click();
  await runTo(() => freeAttr('dummy'), 'boxer');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'boxer');
  // The Boxer has no brain of its own: the CPU mode stays and the neutral
  // default answers — the note explains it instead of refusing the mode (#513).
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'cpu');
  await expect(rightName).toHaveText('БОКСЁР');
  await expect(leftName).toHaveText('БОКСЁР');
  await expect(page.locator('#worker-health')).toHaveAttribute('aria-label', 'Здоровье Боксёра');
  await expect(page.locator('#worker-guard')).toHaveAttribute('aria-label', 'Защита Боксёра');
  await expect(setup.locator('[data-mode=cpu]')).toBeEnabled();
  await expect(setup.locator('[data-mode=cpu]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#practice-free-ai-note')).toBeVisible();
  await setup.locator('[data-mode=guard]').click();
  await runTo(() => freeAttr('dummy-mode'), 'guard');
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'guard');

  // The guide shows the controlled fighter's real commands with the live device labels,
  // and re-localizes on reopen after the page language changes.
  await page.locator('#practice-free-guide').click();
  const guideList = page.locator('#practice-free-guide-list');
  await expect(guideList).toBeVisible();
  await expect(guideList).toContainText('ДЖЕБ');
  await expect(guideList).toContainText('J');
  await page.locator('#practice-free-guide').click();
  await expect(guideList).toBeHidden();
  await page.locator('#resume').click();
  await page.locator('#fight-lang-en').click();
  // The seat labels re-localize on the changed keys, not the story pair (#302).
  await expect(leftName).toHaveText('BOXER');
  await expect(rightName).toHaveText('BOXER');
  await expect(page.locator('#worker-health')).toHaveAttribute('aria-label', 'Boxer health');
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-guide').click();
  await expect(guideList).toContainText('JAB');
  await page.locator('#practice-free-guide').click();
  await page.locator('#resume').click();
  await page.locator('#fight-lang-ru').click();

  // The raised guard keeps the dummy's hp whole: two jabs, zero damage.
  await page.keyboard.press('j'); await page.clock.runFor(700);
  const guardHp = await page.locator('#worker-hp').textContent();
  await page.keyboard.press('j'); await page.clock.runFor(700);
  await expect(page.locator('#worker-hp')).toHaveText(guardHp!);

  // The marks return on demand, then the sides swap; the exercise list comes back.
  await page.locator('#practice-free-reset').click();
  await runTo(() => attr(page, 'player-x'), '600.0');
  await expect(arena(page)).toHaveAttribute('data-free-side', 'left');
  await page.locator('#practice-free-swap').click();
  await runTo(() => attr(page, 'player-x'), '900.0');
  await expect(arena(page)).toHaveAttribute('data-free-side', 'right');
  await expect(arena(page)).toHaveAttribute('data-player-facing', '-1');
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-lesson=combo]').click();
  await runTo(() => attr(page, 'practice-mode'), 'lesson');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'lesson');
  await expect(arena(page)).toHaveAttribute('data-lesson-scenario', 'combo');
  await expect(page.locator('#practice-lesson')).toHaveValue('combo');
  // Returning to the lesson stages the chosen pair (#513): the dummy this visit
  // selected is the Boxer, so both seats keep their fighters.
  await expect(leftName).toHaveText('БОКСЁР');
  await expect(rightName).toHaveText('БОКСЁР');
  await expect(page.locator('#worker-health')).toHaveAttribute('aria-label', 'Здоровье Боксёра');
  // Returning to the lesson restores its guidance and hides the whole free setup.
  await expect(page.locator('#practice-hint')).toContainText('НОВОЕ НАЖАТИЕ НА КАЖДЫЙ УДАР');
  expect(await page.locator('#practice-hint').textContent()).not.toContain('манекена');
  await page.keyboard.press('Escape');
  await expect(page.locator('#practice-free-setup')).toBeHidden();
  await page.locator('#resume').click();

  // The same return through the select: guidance comes back after a free visit.
  await page.locator('#practice-lesson').selectOption('free');
  await runTo(() => attr(page, 'practice-mode'), 'free');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await expect(page.locator('#practice-hint')).toContainText('манекена');
  await page.locator('#practice-lesson').selectOption('combo');
  await runTo(() => attr(page, 'practice-mode'), 'lesson');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'lesson');
  await expect(page.locator('#practice-hint')).toContainText('НОВОЕ НАЖАТИЕ НА КАЖДЫЙ УДАР');
  expect(await page.locator('#practice-hint').textContent()).not.toContain('манекена');
  await expect(page.locator('#practice-free-actions')).toBeHidden();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(errors).toEqual([]);
});

test('free practice: the HUD follows every seat across compositions, sides and the return to the lesson (#302)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const leftName = page.locator('.fighter-hud.player-hud strong');
  const rightName = page.locator('.fighter-hud.worker-hud strong');
  const runTo = async (read: () => Promise<string>, want: string): Promise<void> => {
    for (let i = 0; i < 400 && await read() !== want; i++) await page.clock.runFor(20);
  };
  const freeAttr = async (key: string) => attr(page, `free-${key}`);
  /** One setup selection: the rebuild returns into the same pause (#1009), then the exercise resumes. */
  const pickSeat = async (group: 'player' | 'dummy', value: string, key: string): Promise<void> => {
    if ((await attr(page, 'phase')) !== 'paused') {
      await page.keyboard.press('Escape');
      await expect(page.locator('#practice-free-setup')).toBeVisible();
    }
    await page.locator(`#practice-free-setup button[data-${group}=${value}]`).click();
    await runTo(() => freeAttr(key), value);
    await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
    await page.locator('#resume').click();
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
    await page.clock.runFor(50);
  };
  await page.setViewportSize({ width: 320, height: 568 });
  await open(page);

  // The reported route: a Worker against a Worker must name both seats Worker.
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await runTo(() => attr(page, 'practice-mode'), 'free');
  await pickSeat('player', 'worker', 'player');
  await pickSeat('dummy', 'worker', 'dummy');
  // A setup selection keeps the pause open until the row's resume (#1009).
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(leftName).toHaveText('РАБОЧИЙ');
  await expect(rightName).toHaveText('РАБОЧИЙ');
  await expect(page.locator('#player-health')).toHaveAttribute('aria-label', 'Здоровье Рабочего');
  await expect(page.locator('#player-guard')).toHaveAttribute('aria-label', 'Защита Рабочего');
  await expect(page.locator('#worker-health')).toHaveAttribute('aria-label', 'Здоровье Рабочего');
  await expect(page.locator('#worker-guard')).toHaveAttribute('aria-label', 'Защита Рабочего');
  await page.screenshot({ path: info.outputPath('practice-hud-worker-worker-320x568-ru.png') });

  // Every composition names the sitting fighters; two identical ones stay allowed.
  await pickSeat('dummy', 'boxer', 'dummy');
  await expect(leftName).toHaveText('РАБОЧИЙ');
  await expect(rightName).toHaveText('БОКСЁР');
  await expect(page.locator('#worker-health')).toHaveAttribute('aria-label', 'Здоровье Боксёра');
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.screenshot({ path: info.outputPath('practice-hud-worker-boxer-1366x768-ru.png') });
  await pickSeat('player', 'boxer', 'player');
  await expect(leftName).toHaveText('БОКСЁР');
  await expect(rightName).toHaveText('БОКСЁР');

  // The side swap moves the marks, not the seats: each block keeps its fighter.
  await page.locator('#practice-free-swap').click();
  await runTo(() => freeAttr('side'), 'right');
  await expect(leftName).toHaveText('БОКСЁР');
  await expect(rightName).toHaveText('БОКСЁР');

  // EN re-localizes the same seats; RU returns them unchanged.
  await page.locator('#fight-lang-en').click();
  await expect(leftName).toHaveText('BOXER');
  await expect(rightName).toHaveText('BOXER');
  await expect(page.locator('#player-health')).toHaveAttribute('aria-label', 'Boxer health');
  await expect(page.locator('#worker-guard')).toHaveAttribute('aria-label', 'Boxer guard');
  await page.locator('#fight-lang-ru').click();
  await expect(leftName).toHaveText('БОКСЁР');
  await expect(rightName).toHaveText('БОКСЁР');

  await pickSeat('dummy', 'worker', 'dummy');
  await expect(leftName).toHaveText('БОКСЁР');
  await expect(rightName).toHaveText('РАБОЧИЙ');

  // Returning to the lesson restores the story pair; a new free visit keeps the chosen seats.
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-lesson=combo]').click();
  await runTo(() => attr(page, 'practice-mode'), 'lesson');
  await page.clock.runFor(50);
  await expect(leftName).toHaveText('БОКСЁР');
  await expect(rightName).toHaveText('РАБОЧИЙ');
  await expect(page.locator('#worker-health')).toHaveAttribute('aria-label', 'Здоровье Рабочего');
  await expect(page.locator('#player-guard')).toHaveAttribute('aria-label', 'Защита Боксёра');
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await runTo(() => attr(page, 'practice-mode'), 'free');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(leftName).toHaveText('БОКСЁР');
  await expect(rightName).toHaveText('РАБОЧИЙ');
  expect(errors).toEqual([]);
});

test('free practice: the setup stays reachable at phone portrait and low landscape', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewport matrix for the free setup');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await open(page);
  for (const [width, height] of [[320, 568], [390, 844], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(60);
    await page.keyboard.press('Escape');
    await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
    for (let i = 0; i < 400 && await attr(page, 'practice-mode') !== 'free'; i++) await page.clock.runFor(20);
    await page.clock.runFor(50);
    await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    // The arena keeps a real first-screen share in free mode on short screens.
    const arenaBox = await box(page, '#arena');
    expect(arenaBox.height, `${width}x${height} arena height in free`).toBeGreaterThanOrEqual(140);
    await page.keyboard.press('Escape');
    const setup = page.locator('#practice-free-setup');
    await expect(setup).toBeVisible();
    for (const selector of ['#practice-free-setup [data-player=boxer]', '#practice-free-setup [data-dummy=worker]',
      '#practice-free-setup [data-mode=guard]', '#practice-free-guide', '#resume']) {
      await page.locator(selector).scrollIntoViewIfNeeded();
      await expectReachable(page, selector);
    }
    const metrics = await box(page, '.practice-page');
    expect(metrics.pageWidth, `${width}x${height} horizontal overflow`).toBeLessThanOrEqual(width);
    await page.screenshot({ path: info.outputPath(`free-pause-${width}x${height}-ru.png`) });
    // Back to the exercise: the same pause route works on every size.
    await page.locator('#practice-pause-picker button[data-practice-lesson=combo]').click();
    for (let i = 0; i < 400 && await attr(page, 'practice-mode') !== 'lesson'; i++) await page.clock.runFor(20);
    await page.clock.runFor(50);
    await expect(arena(page)).toHaveAttribute('data-practice-mode', 'lesson');
  }
  expect(errors).toEqual([]);
});

test('free practice: the bounded touch block keeps the arena on low landscape and phone portrait', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'touch layout matrix for free mode');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await open(page);
  for (const [width, height, minArena, maxTouch] of [[844, 390, 150, 130], [320, 568, 140, 180], [390, 844, 140, 320], [768, 1024, 140, 420]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(60);
    await page.keyboard.press('Escape');
    // Already free from a previous size: the pause resumes instead of a no-op re-select.
    if (await attr(page, 'practice-mode') !== 'free') {
      await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
      for (let i = 0; i < 400 && await attr(page, 'practice-mode') !== 'free'; i++) await page.clock.runFor(20);
      await page.clock.runFor(50);
    } else {
      await page.locator('#resume').click();
    }
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
    const arenaBox = await box(page, '#arena');
    expect(arenaBox.height, `${width}x${height} arena keeps its share`).toBeGreaterThanOrEqual(minArena);
    const touch = await box(page, '.touch-controls');
    expect(touch.height, `${width}x${height} touch block stays bounded`).toBeLessThanOrEqual(maxTouch);
    const scrollable = await page.evaluate(() => {
      const el = document.querySelector('.touch-controls');
      return !!el && el.scrollHeight > el.clientHeight + 1 && getComputedStyle(el).overflowY === 'auto';
    });
    expect(scrollable, `${width}x${height} the arsenal scrolls inside the touch block`).toBe(true);
    // Vertical-only scroll must reach every shown technique: the groups never
    // wrap into a second, horizontally clipped column. Buttons of the other
    // fighter stay hidden (#303), so the scroll contract covers the shown set.
    const reached = await page.evaluate(() => {
      const el = document.querySelector('.touch-controls');
      if (!el) return false;
      el.scrollLeft = 0;
      el.scrollTop = el.scrollHeight;
      const buttons = [...document.querySelectorAll('.technique-controls button[data-lesson-needed="true"]')];
      return buttons.length > 0 && buttons.every(b => {
        const r = b.getBoundingClientRect();
        return r.left >= -1 && r.right <= innerWidth + 1 && r.height >= 44;
      });
    });
    expect(reached, `${width}x${height} vertical scroll reaches the whole arsenal`).toBe(true);
    // The whole arsenal stays tap-reachable: scrolling the block reaches the last shown macro.
    const shown = page.locator('.technique-controls button[data-lesson-needed=true]');
    await shown.last().scrollIntoViewIfNeeded();
    const lastBox = await shown.last().boundingBox();
    const tapped = await page.evaluate(({ x, y }) => {
      const hit = document.elementFromPoint(x, y);
      return !!hit && !!hit.closest('.technique-controls');
    }, { x: lastBox!.x + lastBox!.width / 2, y: lastBox!.y + lastBox!.height / 2 });
    expect(tapped, `${width}x${height} the last shown macro stays tap-reachable`).toBe(true);
    // The quick marks stay on the card, 44px and reachable without closing anything.
    for (const selector of ['#practice-free-reset', '#practice-free-swap']) {
      const b = await box(page, selector);
      expect(b.height, `${selector} height at ${width}x${height}`).toBeGreaterThanOrEqual(44);
      await expectReachable(page, selector);
    }
    const metrics = await box(page, '.practice-page');
    expect(metrics.pageWidth, `${width}x${height} horizontal overflow`).toBeLessThanOrEqual(width);
    expect(metrics.pageHeight, `${width}x${height} page height`).toBeLessThanOrEqual(height);
    await page.screenshot({ path: info.outputPath(`free-fight-${width}x${height}-ru.png`) });
  }
  expect(errors).toEqual([]);
});

test('free practice: a bottom technique acts with the arena fully visible at phone portrait (#356)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const runTo = async (read: () => Promise<string>, want: string): Promise<void> => {
    for (let i = 0; i < 400 && await read() !== want; i++) await page.clock.runFor(20);
  };
  const freeAttr = async (key: string) => attr(page, `free-${key}`);
  /** The page fits, never scrolls, and the whole canvas stays on screen. */
  const expectArenaIntact = async (state: string): Promise<void> => {
    const metrics = await box(page, '.practice-page');
    expect(metrics.pageHeight, `${state} page height`).toBeLessThanOrEqual(metrics.innerHeight);
    expect(await page.evaluate(() => window.scrollY), `${state} the document never scrolls`).toBe(0);
    await expectOnScreen(page, '#arena');
    const arenaBox = await box(page, '#arena');
    expect(arenaBox.height, `${state} the arena keeps its reading size`).toBeGreaterThanOrEqual(140);
  };
  /** Scrolls to the top, reaches the bottom row of the panel and acts it out on the visible arena. */
  const tapBottomMove = async (input: string, kind: string, shot: string): Promise<void> => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await expectArenaIntact(`${input} at top`);
    const button = page.locator(`[data-input=${input}]`);
    await expect(button).toBeVisible();
    await button.scrollIntoViewIfNeeded();
    await button.tap();
    await page.clock.runFor(120);
    await expect(arena(page)).toHaveAttribute('data-player-action', kind);
    await expectArenaIntact(`${input} acting`);
    await page.screenshot({ path: info.outputPath(shot) });
    await page.clock.runFor(2000);
    await expect(arena(page)).toHaveAttribute('data-player-action', '');
    await expectArenaIntact(`${input} recovered`);
  };

  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await runTo(() => attr(page, 'practice-mode'), 'free');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expectArenaIntact('free at top');
  await page.screenshot({ path: info.outputPath('free-top-390x844-ru.png') });

  // The Boxer's bottom row («Бэкфист») acts without moving the page or the arena.
  await tapBottomMove('backfist', 'backfist', 'free-bottom-backfist-390x844-ru.png');

  // Composition change: the driven Worker answers its own bottom macro the same way.
  // The kept-open setup (#1009): the selection stays in the pause, one resume
  // returns to the live exchange.
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-setup button[data-player=worker]').click();
  await runTo(() => freeAttr('player'), 'worker');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-free-player', 'worker');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
  await tapBottomMove('dirtFlick', 'dirtFlick', 'free-bottom-dirtflick-390x844-ru.png');
  // Directions and block stay reachable next to the scrolled panel, and the pause too.
  for (const input of ['left', 'right', 'block']) {
    await page.locator(`[data-input=${input}]`).scrollIntoViewIfNeeded();
    await expectReachable(page, `[data-input=${input}]`);
  }
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').scrollIntoViewIfNeeded();
  await expectReachable(page, '#resume');
  await page.locator('#resume').click();

  // The same top-to-bottom route on the other phone sizes, still with the Worker seat.
  for (const [width, height] of [[320, 568], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(60);
    await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await tapBottomMove('dirtFlick', 'dirtFlick', `free-bottom-dirtflick-${width}x${height}-ru.png`);
  }

  // Back at the reported size, a fixed lesson keeps the same screen contract.
  // The heel-swap exercise stages the Boxer trainee: switch back first (#513).
  // The setup stays open after the kept-pause selection (#1009); the picker
  // route starts the lesson from it.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(60);
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-setup button[data-player=boxer]').click();
  await runTo(() => freeAttr('player'), 'boxer');
  await page.clock.runFor(50);
  await page.locator('#practice-pause-picker button[data-practice-lesson=heelSwap]').click();
  await runTo(() => attr(page, 'lesson-scenario'), 'heelSwap');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'lesson');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await tapBottomMove('leadKick', 'leadKick', 'lesson-heel-swap-leadkick-390x844-ru.png');
  expect(errors).toEqual([]);
});

test('free practice: the arena stays on screen when a bottom move acts on a touch tablet (#374)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const runTo = async (read: () => Promise<string>, want: string): Promise<void> => {
    for (let i = 0; i < 400 && await read() !== want; i++) await page.clock.runFor(20);
  };
  const freeAttr = async (key: string) => attr(page, `free-${key}`);
  /** The page fits, never scrolls, and the whole canvas stays on screen. */
  const expectArenaIntact = async (state: string): Promise<void> => {
    const metrics = await box(page, '.practice-page');
    expect(metrics.pageHeight, `${state} page height`).toBeLessThanOrEqual(metrics.innerHeight);
    expect(await page.evaluate(() => window.scrollY), `${state} the document never scrolls`).toBe(0);
    await expectOnScreen(page, '#arena');
    const arenaBox = await box(page, '#arena');
    expect(arenaBox.height, `${state} the arena keeps its reading size`).toBeGreaterThanOrEqual(140);
  };
  /** Scrolls to the top, reaches the bottom row of the panel and acts it out on the visible arena. */
  const tapBottomMove = async (input: string, kind: string, shot: string): Promise<void> => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await expectArenaIntact(`${input} at top`);
    const button = page.locator(`[data-input=${input}]`);
    await expect(button).toBeVisible();
    await button.scrollIntoViewIfNeeded();
    await button.tap();
    await page.clock.runFor(120);
    await expect(arena(page)).toHaveAttribute('data-player-action', kind);
    await expectArenaIntact(`${input} acting`);
    await page.screenshot({ path: info.outputPath(shot) });
    await page.clock.runFor(2000);
    await expect(arena(page)).toHaveAttribute('data-player-action', '');
    await expectArenaIntact(`${input} recovered`);
  };

  // The reported tablet size: the Boxer drives, «Бэкфист» sits at the bottom of
  // the arsenal column, and tapping it must not scroll the document (#374).
  await page.setViewportSize({ width: 1024, height: 768 });
  await open(page);
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await runTo(() => attr(page, 'practice-mode'), 'free');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expectArenaIntact('free at top');
  await page.screenshot({ path: info.outputPath('free-top-1024x768-ru.png') });
  await tapBottomMove('backfist', 'backfist', 'free-bottom-backfist-1024x768-ru.png');

  // Composition change: the driven Worker answers its own bottom macro.
  // The kept-open setup (#1009): the selection stays in the pause, one resume
  // returns to the live exchange.
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-setup button[data-player=worker]').click();
  await runTo(() => freeAttr('player'), 'worker');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-free-player', 'worker');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
  await tapBottomMove('dirtFlick', 'dirtFlick', 'free-bottom-dirtflick-1024x768-ru.png');

  // Live rotation of the same session: portrait and back stay one screen.
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.waitForTimeout(60);
  await expectArenaIntact('portrait rotation');
  await tapBottomMove('dirtFlick', 'dirtFlick', 'free-bottom-dirtflick-768x1024-ru.png');
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.waitForTimeout(60);
  await expectArenaIntact('landscape rotation back');

  // Pause and its exits stay reachable at the tablet size.
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  for (const selector of ['#resume', '#pause-card [data-practice-exit]']) {
    await page.locator(selector).scrollIntoViewIfNeeded();
    await expectReachable(page, selector);
  }
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // A fixed lesson keeps its working layout on the wide touch screen.
  // The heel-swap exercise stages the Boxer trainee: switch back first (#513).
  // The setup stays open after the kept-pause selection (#1009); the picker
  // route starts the lesson from it.
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-setup button[data-player=boxer]').click();
  await runTo(() => freeAttr('player'), 'boxer');
  await page.clock.runFor(50);
  await page.locator('#practice-pause-picker button[data-practice-lesson=heelSwap]').click();
  await runTo(() => attr(page, 'lesson-scenario'), 'heelSwap');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'lesson');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await tapBottomMove('leadKick', 'leadKick', 'lesson-heel-swap-leadkick-1024x768-ru.png');

  // The main phone sizes keep the exit and the pause reachable after the change.
  for (const [width, height] of [[320, 568], [844, 390], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(60);
    await expectArenaIntact(`phone ${width}x${height}`);
    await page.keyboard.press('Escape');
    await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
    for (const selector of ['#resume', '#pause-card [data-practice-exit]']) {
      await page.locator(selector).scrollIntoViewIfNeeded();
      await expectReachable(page, selector);
    }
    await page.locator('#resume').click();
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  }
  expect(errors).toEqual([]);
});

test('free practice: the 900px boundary keeps the touch panel above the canvas and reachable (#388)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const runTo = async (read: () => Promise<string>, want: string): Promise<void> => {
    for (let i = 0; i < 400 && await read() !== want; i++) await page.clock.runFor(20);
  };
  const num = async (key: string) => Number(await arena(page).getAttribute(`data-${key}`));
  /** One screen, no scroll, whole arena above an untouched panel: the reported
      defects were the canvas painting over the direction row (900x650) and an
      18px sliver of the bottom row (900x661). */
  const expectFrameIntact = async (state: string): Promise<void> => {
    const metrics = await box(page, '.practice-page');
    expect(metrics.pageHeight, `${state} page height`).toBeLessThanOrEqual(metrics.innerHeight);
    expect(await page.evaluate(() => window.scrollY), `${state} the document never scrolls`).toBe(0);
    await expectOnScreen(page, '#arena');
    const arenaBox = await box(page, '#arena');
    expect(arenaBox.height, `${state} the arena keeps its reading size`).toBeGreaterThanOrEqual(140);
    const touchBox = await box(page, '.touch-controls');
    expect(arenaBox.bottom, `${state} the canvas ends above the panel rows`).toBeLessThanOrEqual(touchBox.top + 2);
  };
  /** The neutral state also hit-tests a full direction row: while a technique
      plays the panel follows the fighter (#303) and the directions leave it. */
  /** The neutral state also hit-tests a full direction row: while a technique
      plays the panel follows the fighter (#303) and the directions leave it,
      and after an arsenal scroll they come back with the window. */
  const expectPanelIntact = async (state: string): Promise<void> => {
    await expectFrameIntact(state);
    for (const input of ['left', 'right']) {
      await page.locator(`[data-input=${input}]`).scrollIntoViewIfNeeded();
      const button = await box(page, `[data-input=${input}]`);
      expect(button.top, `${state} ${input} row top`).toBeGreaterThanOrEqual(-0.5);
      expect(button.bottom, `${state} ${input} row bottom`).toBeLessThanOrEqual(button.innerHeight + 0.5);
      await expectReachable(page, `[data-input=${input}]`);
    }
  };
  /** Holds the direction like a finger does and confirms the fighter walked. */
  const walk = async (input: string, atLeast: number): Promise<void> => {
    const before = await num('player-x');
    const button = page.locator(`[data-input=${input}]`);
    await button.dispatchEvent('pointerdown', { pointerId: 7 });
    await page.clock.runFor(300);
    await button.dispatchEvent('pointerup', { pointerId: 7 });
    await page.clock.runFor(30);
    const moved = Math.abs(await num('player-x') - before);
    expect(moved, `${input} moves the fighter`).toBeGreaterThanOrEqual(atLeast);
  };
  /** Scrolls the arsenal window to a bottom macro and acts it with the arena intact. */
  const actBottom = async (input: string, kind: string, shot: string): Promise<void> => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await expectPanelIntact(`${input} at top`);
    const button = page.locator(`[data-input=${input}]`);
    await expect(button).toBeVisible();
    await button.scrollIntoViewIfNeeded();
    await button.tap();
    await page.clock.runFor(120);
    await expect(arena(page)).toHaveAttribute('data-player-action', kind);
    await expectFrameIntact(`${input} acting`);
    await page.screenshot({ path: info.outputPath(shot) });
    await page.clock.runFor(2000);
    await expect(arena(page)).toHaveAttribute('data-player-action', '');
    await expectPanelIntact(`${input} recovered`);
  };
  /** The pause layer and its exits stay reachable at the current size. */
  const pauseReachable = async (state: string): Promise<void> => {
    await page.keyboard.press('Escape');
    await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
    for (const selector of ['#resume', '#pause-card [data-practice-exit]']) {
      await page.locator(selector).scrollIntoViewIfNeeded();
      await expectReachable(page, selector);
    }
    await page.screenshot({ path: info.outputPath(`${state}-pause-ru.png`) });
    await page.locator('#resume').click();
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  };

  // The reported short boundary: the full-width canvas covered the direction
  // row and «Идти вправо» taps hit-tested to the canvas (900x650).
  await page.setViewportSize({ width: 900, height: 650 });
  await open(page);
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await runTo(() => attr(page, 'practice-mode'), 'free');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expectPanelIntact('free at 900x650');
  await page.screenshot({ path: info.outputPath('free-top-900x650-ru.png') });
  await walk('right', 40);
  await actBottom('backfist', 'backfist', 'free-bottom-backfist-900x650-ru.png');
  await pauseReachable('free-900x650');

  // The taller neighbour that left an 18px sliver of the bottom row: the same
  // session reflows live, the panel keeps a full row and scrolls the arsenal.
  await page.setViewportSize({ width: 900, height: 661 });
  await page.waitForTimeout(60);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expectPanelIntact('free at 900x661');
  await page.screenshot({ path: info.outputPath('free-top-900x661-ru.png') });
  await walk('left', 40);
  await actBottom('overhand', 'overhand', 'free-bottom-overhand-900x661-ru.png');
  await pauseReachable('free-900x661');

  // The neighbours keep their accepted layouts: just above the width boundary
  // (#374's tablet range) and the main phone portrait.
  for (const [width, height] of [[901, 650], [1024, 768], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(60);
    await expectPanelIntact(`free at ${width}x${height}`);
    await pauseReachable(`free-${width}x${height}`);
  }
  expect(errors).toEqual([]);
});


test('free practice: the touch panel follows the driven fighter and its real arsenal (#303)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const runTo = async (read: () => Promise<string>, want: string): Promise<void> => {
    for (let i = 0; i < 400 && await read() !== want; i++) await page.clock.runFor(20);
  };
  const padVisibility = async (input: string): Promise<string> => page.evaluate(sel => {
    const button = document.querySelector(`[data-input=${sel}]`);
    return button ? getComputedStyle(button).visibility : 'missing';
  }, input);
  /** One tap drives one whole technique: the shown action and its end both register. */
  const tapMove = async (input: string, kind: string): Promise<void> => {
    await page.locator(`[data-input=${input}]`).tap();
    await page.clock.runFor(200);
    await expect(arena(page)).toHaveAttribute('data-player-action', kind);
    await page.clock.runFor(2000);
    await expect(arena(page)).toHaveAttribute('data-player-action', '');
  };
  const goFree = async (): Promise<void> => {
    await page.keyboard.press('Escape');
    await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
    await runTo(() => attr(page, 'practice-mode'), 'free');
    await page.clock.runFor(50);
    await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  };
  const pickSeat = async (group: 'player' | 'dummy', value: string): Promise<void> => {
    await page.keyboard.press('Escape');
    await page.locator(`#practice-free-setup button[data-${group}=${value}]`).click();
    await runTo(() => attr(page, `free-${group}`), value);
    await page.clock.runFor(50);
    // The kept-open setup (#1009): the selection stays in the pause; the panel
    // checks continue on the resumed exchange.
    await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
    await page.locator('#resume').click();
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
  };

  // The source state: a Boxer lesson shows the Boxer panel and no Worker macros.
  await page.setViewportSize({ width: 320, height: 568 });
  await open(page);
  await expect(page.locator('[data-input=thrust]')).toBeHidden();
  await expect(page.locator('[data-input=leadKick]')).toHaveText('ПЕРЕДНЯЯ НОГА · N');

  // Free practice with the Boxer keeps the Boxer macros active.
  await goFree();
  await expect(page.locator('[data-input=heelSlide]')).toBeVisible();
  await expect(page.locator('[data-input=heelSlide]')).toHaveText('ПОДКАТ · НАЗАД → ВПЕРЁД + N');
  await expect(page.locator('[data-input=thrust]')).toBeHidden();
  await expect(await padVisibility('up')).toBe('visible');
  await expect(await padVisibility('dodge')).toBe('visible');
  await tapMove('heelSlide', 'heelSlide');

  // Switching the driven seat to the Worker swaps the whole panel: Boxer
  // macros leave, the Worker macros and technique labels arrive.
  await pickSeat('player', 'worker');
  await expect(page.locator('[data-input=heelSlide]')).toBeHidden();
  await expect(page.locator('[data-input=leadKick]')).toHaveText('ПОДСЕЧКА · N');
  await expect(page.locator('[data-input=rearKick]')).toHaveText('СВЕРХУ · M');
  await expect(page.locator('[data-input=thrust]')).toBeVisible();
  await expect(page.locator('[data-input=thrust]')).toHaveText('ВЫПАД · ВПЕРЁД ×2 + J');
  await expect(page.locator('[data-input=dirtFlick]')).toHaveText('ПОДБРОС ЗЕМЛИ · НАЗАД → ВПЕРЁД + J');
  // Directions and requests the Worker cannot answer leave the panel; the shared dash (#441) stays.
  await expect(await padVisibility('up')).toBe('hidden');
  await expect(await padVisibility('dodge')).toBe('visible');
  // Every shown Worker action fires its own technique on a real tap.
  await tapMove('thrust', 'thrust');
  await tapMove('dirtFlick', 'dirtFlick');
  await tapMove('leadKick', 'sweep');
  await page.screenshot({ path: info.outputPath('free-panel-worker-320x568-ru.png') });

  // The same seat contract in low landscape.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(60);
  await expect(page.locator('[data-input=thrust]')).toBeVisible();
  await expect(page.locator('[data-input=heelSlide]')).toBeHidden();
  await tapMove('lowHigh', 'lowHigh');
  await tapMove('rearKick', 'overhead');
  await page.screenshot({ path: info.outputPath('free-panel-worker-844x390-ru.png') });

  // Back to the Boxer: the Boxer panel and its labels return, and a tap fires a Boxer technique.
  await pickSeat('player', 'boxer');
  await expect(page.locator('[data-input=heelSlide]')).toBeVisible();
  await expect(page.locator('[data-input=leadKick]')).toHaveText('ПЕРЕДНЯЯ НОГА · N');
  await expect(page.locator('[data-input=thrust]')).toBeHidden();
  await expect(await padVisibility('up')).toBe('visible');
  await expect(await padVisibility('dodge')).toBe('visible');
  await tapMove('heelSlide', 'heelSlide');
  await page.screenshot({ path: info.outputPath('free-panel-boxer-844x390-ru.png') });

  // Returning to the lesson restores the Boxer panel and hides the Worker macros.
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-lesson=combo]').click();
  await runTo(() => attr(page, 'practice-mode'), 'lesson');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'lesson');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('[data-input=leadKick]')).toHaveText('ПЕРЕДНЯЯ НОГА · N');
  await expect(page.locator('[data-input=thrust]')).toBeHidden();

  // A fresh free visit at the second border viewport keeps the same contract.
  await page.setViewportSize({ width: 320, height: 568 });
  await page.waitForTimeout(60);
  await goFree();
  await expect(page.locator('[data-input=heelSlide]')).toBeVisible();
  await expect(page.locator('[data-input=thrust]')).toBeHidden();
  await page.screenshot({ path: info.outputPath('free-panel-boxer-320x568-ru.png') });
  expect(errors).toEqual([]);
});

test('free practice: the released Animator stages as trainee and partner with its own kit (#858)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const freeAttr = async (key: string) => attr(page, `free-${key}`);
  const runTo = async (read: () => Promise<string>, want: string): Promise<void> => {
    for (let i = 0; i < 400 && await read() !== want; i++) await page.clock.runFor(20);
  };
  await open(page);

  // One pause-picker action into the free session; the rebuild resumes fighting.
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await runTo(() => attr(page, 'practice-mode'), 'free');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // The Animator takes both seats through the picker buttons; every applied
  // change rebuilds the session back into the same pause (#1009), the row
  // resumes when asked.
  const setup = page.locator('#practice-free-setup');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await setup.locator('[data-player=animator]').click();
  await runTo(() => freeAttr('player'), 'animator');
  await expect(setup).toBeVisible();
  await setup.locator('[data-dummy=animator]').click();
  await runTo(() => freeAttr('dummy'), 'animator');
  await expect(setup).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-free-player', 'animator');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'animator');
  await expect(page.locator('.fighter-hud.player-hud strong')).toHaveText('АНИМАТОР');
  await expect(page.locator('.fighter-hud.worker-hud strong')).toHaveText('АНИМАТОР');
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  await expect(page.locator('#player-hp')).toHaveText('240 / 240');

  // The named policy backs the CPU recipe: the neutral-AI note stays hidden.
  await setup.locator('[data-mode=cpu]').click();
  await runTo(() => freeAttr('dummy-mode'), 'cpu');
  await expect(setup.locator('[data-mode=cpu]')).toBeEnabled();
  await expect(page.locator('#practice-free-ai-note')).toBeHidden();
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // The trainee Animator answers the Heavy button with its own registered swipe.
  await page.keyboard.press('k');
  let swiped = false;
  for (let i = 0; i < 40 && !swiped; i++) {
    await page.clock.runFor(30);
    swiped = await attr(page, 'player-action') === 'animatorLightLeft';
  }
  expect(swiped, 'the Animator trainee starts its own swipe').toBe(true);

  // The sides swap: the same kit mirrors into seat p2 through the picker.
  await page.locator('#practice-free-swap').click();
  await runTo(() => attr(page, 'free-side'), 'right');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-free-side', 'right');
  await expect(page.locator('.fighter-hud.player-hud strong')).toHaveText('АНИМАТОР');
  expect(errors).toEqual([]);
});

test('free practice: the released Angelika stages as trainee and partner with her own kit (#1090)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const freeAttr = async (key: string) => attr(page, `free-${key}`);
  const runTo = async (read: () => Promise<string>, want: string): Promise<void> => {
    for (let i = 0; i < 400 && await read() !== want; i++) await page.clock.runFor(20);
  };
  await open(page);

  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await runTo(() => attr(page, 'practice-mode'), 'free');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  const setup = page.locator('#practice-free-setup');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await setup.locator('[data-player=angelika]').click();
  await runTo(() => freeAttr('player'), 'angelika');
  await expect(setup).toBeVisible();
  await setup.locator('[data-dummy=angelika]').click();
  await runTo(() => freeAttr('dummy'), 'angelika');
  await expect(setup).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-free-player', 'angelika');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'angelika');
  await expect(page.locator('.fighter-hud.player-hud strong')).toHaveText('АНЖЕЛИКА');
  await expect(page.locator('.fighter-hud.worker-hud strong')).toHaveText('АНЖЕЛИКА');
  await expect(page.locator('#worker-hp')).toHaveText('180 / 180');
  await expect(page.locator('#player-hp')).toHaveText('180 / 180');
  const shots = () => verificationDirectory(test.info(), 'issue-1090');
  await page.screenshot({ path: path.join(shots(), 'release-free-practice-angelika-1366x768-ru.png') });

  await setup.locator('[data-mode=cpu]').click();
  await runTo(() => freeAttr('dummy-mode'), 'cpu');
  await expect(setup.locator('[data-mode=cpu]')).toBeEnabled();
  await expect(page.locator('#practice-free-ai-note')).toBeHidden();
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  await page.keyboard.press('j');
  let slapped = false;
  for (let i = 0; i < 40 && !slapped; i++) {
    await page.clock.runFor(30);
    slapped = await attr(page, 'player-action') === 'angelikaNearPalm';
  }
  expect(slapped, 'the Angelika trainee starts her own near-hand slap').toBe(true);

  await page.locator('#practice-free-swap').click();
  await runTo(() => attr(page, 'free-side'), 'right');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-free-side', 'right');
  await expect(page.locator('.fighter-hud.player-hud strong')).toHaveText('АНЖЕЛИКА');
  expect(errors).toEqual([]);
});

test('free practice: the released Bandit stages as trainee and partner with his own kit (#1042)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const freeAttr = async (key: string) => attr(page, `free-${key}`);
  const runTo = async (read: () => Promise<string>, want: string): Promise<void> => {
    for (let i = 0; i < 400 && await read() !== want; i++) await page.clock.runFor(20);
  };
  await open(page);

  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await runTo(() => attr(page, 'practice-mode'), 'free');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  const setup = page.locator('#practice-free-setup');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await setup.locator('[data-player=bandit]').click();
  await runTo(() => freeAttr('player'), 'bandit');
  await expect(setup).toBeVisible();
  await setup.locator('[data-dummy=bandit]').click();
  await runTo(() => freeAttr('dummy'), 'bandit');
  await expect(setup).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-free-player', 'bandit');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'bandit');
  await expect(page.locator('.fighter-hud.player-hud strong')).toHaveText('БАНДИТ');
  await expect(page.locator('.fighter-hud.worker-hud strong')).toHaveText('БАНДИТ');
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  await expect(page.locator('#player-hp')).toHaveText('240 / 240');
  const shots = () => verificationDirectory(test.info(), 'issue-1042');
  await page.screenshot({ path: path.join(shots(), 'release-free-practice-bandit-1366x768-ru.png') });

  await setup.locator('[data-mode=cpu]').click();
  await runTo(() => freeAttr('dummy-mode'), 'cpu');
  await expect(setup.locator('[data-mode=cpu]')).toBeEnabled();
  await expect(page.locator('#practice-free-ai-note')).toBeHidden();
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  await page.keyboard.press('j');
  let straight = false;
  for (let i = 0; i < 40 && !straight; i++) {
    await page.clock.runFor(30);
    straight = await attr(page, 'player-action') === 'banditNearStraight';
  }
  expect(straight, 'the Bandit trainee starts the near-hand straight').toBe(true);

  await page.locator('#practice-free-swap').click();
  await runTo(() => attr(page, 'free-side'), 'right');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-free-side', 'right');
  await expect(page.locator('.fighter-hud.player-hud strong')).toHaveText('БАНДИТ');
  expect(errors).toEqual([]);
});

test('free practice: the released Slider stages as trainee and partner with its own kit (#943)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const freeAttr = async (key: string) => attr(page, `free-${key}`);
  const runTo = async (read: () => Promise<string>, want: string): Promise<void> => {
    for (let i = 0; i < 400 && await read() !== want; i++) await page.clock.runFor(20);
  };
  await open(page);

  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await runTo(() => attr(page, 'practice-mode'), 'free');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  const setup = page.locator('#practice-free-setup');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await setup.locator('[data-player=slider]').click();
  await runTo(() => freeAttr('player'), 'slider');
  await expect(setup).toBeVisible();
  await setup.locator('[data-dummy=slider]').click();
  await runTo(() => freeAttr('dummy'), 'slider');
  await expect(setup).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-free-player', 'slider');
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'slider');
  await expect(page.locator('.fighter-hud.player-hud strong')).toHaveText('НЕФОРМАЛ');
  await expect(page.locator('.fighter-hud.worker-hud strong')).toHaveText('НЕФОРМАЛ');
  await expect(page.locator('#worker-hp')).toHaveText('180 / 180');
  await expect(page.locator('#player-hp')).toHaveText('180 / 180');

  await setup.locator('[data-mode=cpu]').click();
  await runTo(() => freeAttr('dummy-mode'), 'cpu');
  await expect(setup.locator('[data-mode=cpu]')).toBeEnabled();
  await expect(page.locator('#practice-free-ai-note')).toBeHidden();
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  await page.keyboard.press('j');
  let jabbed = false;
  for (let i = 0; i < 40 && !jabbed; i++) {
    await page.clock.runFor(30);
    const action = await attr(page, 'player-action');
    jabbed = action === 'sliderJabLeft' || action === 'sliderJabRight';
  }
  expect(jabbed, 'the Slider trainee starts its own jab').toBe(true);

  await page.locator('#practice-free-swap').click();
  await runTo(() => attr(page, 'free-side'), 'right');
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-free-side', 'right');
  await expect(page.locator('.fighter-hud.player-hud strong')).toHaveText('НЕФОРМАЛ');
  expect(errors).toEqual([]);
});
