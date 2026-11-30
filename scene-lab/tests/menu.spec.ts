import { expect, test, type Page } from '@playwright/test';
import { body } from './gamepad-helpers.ts';

/** Page tests hit the built preview; `MU_BOXER_PAGE_ORIGIN` moves it when the default port is busy. */
const origin = `${process.env.MU_BOXER_PAGE_ORIGIN ?? 'http://127.0.0.1:4197'}/mu-boxer`;
const gameUrl = () => `${origin}/game.html`;
const keysHint = (page: Page) => page.locator('#game-pad-status');
const markerOpacity = (page: Page, id: string) =>
  page.locator(`#${id}`).evaluate(element => getComputedStyle(element, '::before').opacity);

/** Opens the game, skips the intro and lands on the title screen. */
async function toMenu(page: Page): Promise<void> {
  await page.goto(gameUrl());
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await page.locator('#skip-intro').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

test('the title screen opens with «Начать игру» selected and arrows move that selection', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  await toMenu(page);
  await expect(page.locator('#new-game')).toBeFocused();
  await expect.poll(() => markerOpacity(page, 'new-game')).toBe('1');
  await expect.poll(() => markerOpacity(page, 'watch-intro')).toBe('0');

  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#watch-intro')).toBeFocused();
  await expect.poll(() => markerOpacity(page, 'watch-intro')).toBe('1');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#dev-tools')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#new-game')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('#dev-tools')).toBeFocused();

  // Synthetic repeats right after a real press stay inside the repeat delay.
  await page.dispatchEvent('#dev-tools', 'keydown', { key: 'ArrowUp', repeat: true });
  await page.dispatchEvent('#dev-tools', 'keydown', { key: 'ArrowUp', repeat: true });
  await expect(page.locator('#dev-tools')).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollTop)).toBe(0);
});

test('Enter confirms exactly once and a DEV round-trip refocuses the DEV item', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  await toMenu(page);
  // A held Enter (synthetic repeat) must not fire the default action.
  await page.dispatchEvent('#new-game', 'keydown', { key: 'Enter', repeat: true });
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#dev-tools')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(body(page)).toHaveAttribute('data-screen', 'dev');
  await page.locator('#dev-back').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#dev-tools')).toBeFocused();

  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('#new-game')).toBeFocused();
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'prologue');
  const token = Number(await body(page).getAttribute('data-token'));
  await page.waitForTimeout(300);
  expect(Number(await body(page).getAttribute('data-token'))).toBe(token);
});

test('the mouse and the DEV submenu agree with the visible selection', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop mouse route');
  await toMenu(page);
  await page.locator('#watch-intro').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');

  await toMenu(page);
  await page.locator('#dev-tools').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'dev');
  await page.locator('#dev-back').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#dev-tools')).toBeFocused();
  await expect.poll(() => markerOpacity(page, 'dev-tools')).toBe('1');
});

test('before a pad connects the hint line offers keyboard keys, not the gamepad warning', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop hint text');
  await toMenu(page);
  await expect(keysHint(page)).toHaveText('СТРЕЛКИ — ВЫБОР · ENTER — ПОДТВЕРДИТЬ');
  await page.locator('#lang-en').click();
  await expect(keysHint(page)).toHaveText('ARROWS — MOVE · ENTER — CONFIRM');
  await page.locator('#lang-ru').click();
  await expect(keysHint(page)).toHaveText('СТРЕЛКИ — ВЫБОР · ENTER — ПОДТВЕРДИТЬ');
});

test('the title screen keeps the wordmark and every item visible in both languages', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop compositions');
  for (const [width, height] of [[1440, 900], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    await toMenu(page);
    await expect(page.locator('#dev-tools')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
    const last = await page.locator('#dev-tools').boundingBox();
    expect(last).not.toBeNull();
    expect(last!.y + last!.height).toBeLessThanOrEqual(height);
    await page.locator('.game-menu').screenshot({ path: info.outputPath(`menu-ru-${width}x${height}.png`) });
    await page.locator('#lang-en').click();
    await expect(page.locator('#new-game')).toHaveText('New game');
    await page.locator('.game-menu').screenshot({ path: info.outputPath(`menu-en-${width}x${height}.png`) });
    await page.locator('#lang-ru').click();
    await expect(page.locator('#new-game')).toHaveText('Начать игру');
  }
});

test('reduced motion strips the decorative transitions from the menu', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop media emulation');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await toMenu(page);
  await expect(page.locator('#new-game')).toBeFocused();
  const durations = await page.locator('#new-game').evaluate((element) => [
    getComputedStyle(element).transitionDuration,
    getComputedStyle(element, '::before').transitionDuration,
  ]);
  for (const duration of durations) expect(duration === '0s' || duration === '').toBe(true);
});

test('touch activates items directly and the coarse hint stays empty', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch project');
  await page.setViewportSize({ width: 390, height: 844 });
  await toMenu(page);
  await expect(keysHint(page)).toHaveText('');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
  await page.locator('.game-menu').screenshot({ path: info.outputPath('menu-ru-390x844.png') });
  await page.tap('#dev-tools');
  await expect(body(page)).toHaveAttribute('data-screen', 'dev');
  await page.tap('#dev-back');
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
});
