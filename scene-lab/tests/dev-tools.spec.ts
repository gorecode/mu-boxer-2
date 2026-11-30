import { expect, test, type Page } from '@playwright/test';
import { devTools } from '../src/game/dev-tools.ts';
import { body, installPad, openGame, press, type PadWindow } from './gamepad-helpers.ts';

const menuButton = (page: Page) => page.locator('#dev-tools');

/** Opens the root page of the build, skips the intro and lands in the menu. */
async function toMenu(page: Page): Promise<void> {
  await page.goto('./');
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await page.locator('#skip-intro').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

async function openSubmenu(page: Page): Promise<void> {
  await toMenu(page);
  await menuButton(page).click();
  await expect(body(page)).toHaveAttribute('data-screen', 'dev');
  await expect(page.locator('#dev-menu')).toBeVisible();
}

test('the root page is the game itself, without the viewer underneath', async ({ page }) => {
  await page.goto('./');
  await expect(page).toHaveTitle('Месть Боксёра 2');
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(page.locator('#skip-intro')).toBeVisible();
  await expect(page.locator('#scrub')).toHaveCount(0);
  await page.locator('#skip-intro').click();
  await expect(page.locator('#new-game')).toBeVisible();
  await expect(page.locator('#dev-tools')).toBeVisible();
});

test('a legacy stand link on the root page opens the viewer with the same hash', async ({ page }) => {
  // The redirect runs during module evaluation; Playwright may report the
  // interrupted first navigation, the URL assertion waits for the real one.
  await page.goto('./index.html#scene=precinct&t=6.5').catch(() => {});
  await expect(page).toHaveURL(/\/mu-boxer\/scenes\.html#scene=precinct&t=6\.5$/);
  await expect(page.locator('#scene-select')).toHaveValue('precinct');
  await expect(page.locator('#scrub')).toHaveValue('6500');
  await expect(page.locator('#skip-intro')).toHaveCount(0);
});

test('game.html keeps ignoring stand hashes: the shell starts the intro in place', async ({ page }) => {
  await page.goto('./game.html#scene=worker&t=0');
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(page).toHaveURL(/\/mu-boxer\/game\.html#scene=worker&t=0$/);
});

test('the submenu lists every built tool and «Назад» returns to the menu', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop submenu');
  await page.setViewportSize({ width: 1600, height: 900 });
  await openSubmenu(page);
  const links = page.locator('.game-dev-tool');
  await expect(links).toHaveCount(devTools.length);
  await expect(page.locator('#dev-fight')).toBeFocused();
  await expect(links.first()).toHaveAttribute('data-pad-default', 'true');
  await expect(page.locator('#dev-back')).toHaveAttribute('data-pad-back', 'true');
  await expect(page.locator('#dev-caption')).toHaveText('Тренировка и настройка приёмов');
  await expect(page.getByText('DEV-B')).toHaveCount(0);
  const hrefs = await links.evaluateAll((anchors) => anchors.map((anchor) => anchor.getAttribute('href')));
  expect(hrefs).toEqual(devTools.map((tool) => tool.href));
  for (const href of hrefs) expect((await page.request.get(href!)).status()).toBe(200);
  const columns = await page.locator('.game-dev-grid').evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length);
  expect(columns).toBe(3);
  await page.screenshot({ path: info.outputPath('dev-workshop-selected.png') });

  await page.locator('#dev-back').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#dev-tools')).toBeFocused();
  await expect(page.locator('#dev-fight')).toHaveCount(0);
});

test('keyboard reaches the submenu, links open real pages and the game comes back fresh', async ({ page }) => {
  await toMenu(page);
  await page.locator('#new-game').focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('#watch-intro')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(menuButton(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(body(page)).toHaveAttribute('data-screen', 'dev');

  await page.locator('#dev-scenes').click();
  await expect(page).toHaveURL(/\/mu-boxer\/scenes\.html$/);
  await expect(page.locator('#scene-select')).toBeVisible();
  await expect(page.locator('#start')).toBeEnabled();
  await expect(page.locator('#game-pad-status')).toHaveCount(0);

  await page.goBack();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await page.locator('#skip-intro').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await menuButton(page).click();
  await expect(page.locator('#dev-menu')).toBeVisible();
});

test('the gamepad drives the submenu through the shared menu adapter', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop pad route');
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await installPad(page);
  await openGame(page);
  await press(page, 0); // selects the controller; the press is consumed
  await press(page, 1); // East skips the intro
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#new-game')).toBeFocused(); // the title screen opens selected
  await press(page, 13);
  await press(page, 13);
  await expect(menuButton(page)).toBeFocused();
  await press(page, 0); // South opens the submenu
  await expect(body(page)).toHaveAttribute('data-screen', 'dev');
  await expect(page.locator('#dev-fight')).toBeFocused();
  await press(page, 15); // right: next column, not the next row
  await expect(page.locator('#dev-animations')).toBeFocused();
  await press(page, 13); // down: the column below
  await expect(page.locator('#dev-film')).toBeFocused();
  await page.locator('#dev-getup').focus();
  await press(page, 15); // right edge of the first row stays put
  await expect(page.locator('#dev-getup')).toBeFocused();
  await press(page, 1); // East: data-pad-back returns to the menu
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#dev-tools')).toBeFocused();
});

test('a held South opens the focused tool once and a stick does not take two steps', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop pad route');
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await installPad(page);
  await openGame(page);
  await press(page, 0);
  await press(page, 1);
  await press(page, 13);
  await press(page, 13);
  await press(page, 0);
  await expect(page.locator('#dev-fight')).toBeFocused();
  await page.evaluate(() => {
    const pad = (window as unknown as PadWindow).__pad;
    pad.setAxis(0, 1);
    pad.setAxis(1, 1);
  });
  await page.clock.runFor(80);
  await expect(page.locator('#dev-animations')).toBeFocused();
  await page.evaluate(() => {
    const pad = (window as unknown as PadWindow).__pad;
    pad.setAxis(0, 0);
    pad.setAxis(1, 0);
  });
  await page.clock.runFor(40);
  await page.locator('#dev-fight').focus();
  let documents = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/fight.html')) documents += 1;
  });
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(0, true));
  await page.clock.runFor(500);
  await expect(page).toHaveURL(/\/fight\.html$/);
  expect(documents).toBe(1);
});

test('submenu labels follow the interface language in both directions', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop language check');
  await openSubmenu(page);
  await expect(page.locator('#dev-title')).toHaveText('МАСТЕРСКАЯ');
  await expect(page.locator('#dev-ribbon')).toHaveText('DEV-ИНСТРУМЕНТЫ');
  await expect(page.locator('#dev-scenes')).toHaveText('Сцены и монтаж');
  await expect(page.locator('#dev-layers')).toHaveText('Многослойный этюд');
  await expect(page.locator('#dev-back')).toHaveText('Назад в меню');
  await expect(page.locator('#game-sound')).toBeVisible();
  await page.locator('#lang-en').click();
  await expect(page.locator('#dev-title')).toHaveText('WORKSHOP');
  await expect(page.locator('#dev-ribbon')).toHaveText('DEV TOOLS');
  await expect(page.locator('#dev-scenes')).toHaveText('Scenes and editing');
  await expect(page.locator('#dev-layers')).toHaveText('Layer study');
  await expect(page.locator('#dev-back')).toHaveText('Back to menu');
  await expect(page.locator('#dev-caption')).toHaveText('Training and move setup');
  await page.locator('#lang-ru').click();
  await expect(page.locator('#dev-scenes')).toHaveText('Сцены и монтаж');
});

async function fits(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
}

test('keyboard walks the grid, confirms once, and Escape returns without a leftover handler', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  await page.setViewportSize({ width: 1600, height: 900 });
  await openSubmenu(page);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#dev-animations')).toBeFocused();
  await expect(page.locator('#dev-caption')).toHaveText('Кадры и клипы персонажей');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#dev-film')).toBeFocused();
  await page.locator('#dev-getup').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#dev-getup')).toBeFocused();
  await page.locator('#dev-getup').dispatchEvent('keydown', { key: 'Enter', repeat: true });
  await expect(body(page)).toHaveAttribute('data-screen', 'dev');
  await page.keyboard.press('Escape');
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#dev-tools')).toBeFocused();

  await menuButton(page).click();
  await expect(page.locator('#dev-fight')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#dev-animations')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#dev-getup')).toBeFocused();
  await page.locator('#dev-back').focus();
  await expect(page.locator('#dev-back')).toBeFocused();
  await page.screenshot({ path: info.outputPath('dev-workshop-wide-ru.png') });
});

test('a broken thumbnail keeps the label, the link and the way out', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop fallback');
  await page.route('**/art/intro-gym-v4.webp', (route) => route.abort());
  await openSubmenu(page);
  await expect(page.locator('#dev-fight .game-dev-art')).toHaveAttribute('data-art', 'missing');
  await expect(page.locator('#dev-fight')).toHaveText('Бой и редактор');
  await expect(page.locator('#dev-fight')).toHaveAttribute('href', './fight.html');
  await expect(page.locator('#dev-sound .game-dev-art')).toHaveAttribute('data-art', 'drawn');
  await page.locator('#dev-back').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
});

test('reduced motion keeps the workshop selectable and the return control', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop media emulation');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openSubmenu(page);
  await expect(page.locator('#dev-fight')).toBeFocused();
  const duration = await page.locator('#dev-fight').evaluate((element) => getComputedStyle(element).transitionDuration);
  expect(duration === '0s' || duration === '').toBe(true);
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#dev-scenes')).toBeFocused();
  await page.locator('#dev-back').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
});

test('phone layouts keep every tool and the return control without horizontal overflow', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'viewport is set explicitly');
  for (const [width, height, columns] of [[390, 844, 1], [844, 390, 2]] as const) {
    await page.setViewportSize({ width, height });
    await openSubmenu(page);
    await fits(page);
    const painted = await page.locator('.game-dev-grid').evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length);
    expect(painted).toBe(columns);
    const box = await page.locator('#dev-layers').boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await page.locator('#dev-back').scrollIntoViewIfNeeded();
    await expect(page.locator('#dev-back')).toBeInViewport();
    await expect(page.locator('#lang-en')).toBeVisible();
    if (columns === 1) {
      await page.keyboard.press('ArrowRight');
      await expect(page.locator('#dev-fight')).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(page.locator('#dev-animations')).toBeFocused();
    }
    await page.screenshot({ path: info.outputPath(`dev-workshop-${width}x${height}.png`) });
    await page.locator('#lang-en').click();
    await expect(page.locator('#dev-layers')).toHaveText('Layer study');
    await fits(page);
    await page.locator('#lang-ru').click();
  }
});

test('a narrow screen keeps the menu and the submenu readable', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'narrow layout');
  await page.setViewportSize({ width: 390, height: 844 });
  await openSubmenu(page);
  await fits(page);
  await page.locator('#dev-menu').screenshot({ path: info.outputPath('dev-submenu-mobile.png') });
  const target = await page.locator('#dev-back').boundingBox();
  expect(target).not.toBeNull();
  expect(target!.height).toBeGreaterThanOrEqual(44);
  await page.tap('#dev-animations');
  await expect(page).toHaveURL(/\/animations\.html$/);
});
