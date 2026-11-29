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
async function retry(page: Page): Promise<void> {
  await page.locator('#practice-retry').click();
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
  await expect(page.locator('#practice-hint')).toContainText('J → J → K');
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
  await expect(page.locator('#practice-hint')).toContainText('← → + N');
  await directions(page, ['a', 'd', 'n']);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'heelSlide');
  await page.clock.runFor(1300);
  await expect(arena(page)).toHaveAttribute('data-player-facing', '-1');
  expect(Number(await attr(page, 'worker-x'))).toBeLessThan(Number(await attr(page, 'player-x')));
  await expect(page.locator('#practice-hint')).toContainText('← ← + J');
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
  await page.locator('#start').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-lesson', 'lowHigh');
  await page.locator('#practice-next').click();
  await expect(arena(page)).toHaveAttribute('data-lesson', 'punish');
  await expect(arena(page)).toHaveAttribute('data-lesson-state', 'running');
  await expect(page.locator('#practice-title')).toHaveText('Наказание промаха');
  await expect(page.locator('.prototype[href="./fight.html"]')).toHaveCount(1);
  await expect(page.locator('#practice-card a[href="./fight.html"]')).toHaveCount(1);
});
