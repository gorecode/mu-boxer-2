import { expect, test, type Page } from '@playwright/test';
import { devTools } from '../src/game/dev-tools.ts';
import { body, installPad, openGame, press } from './gamepad-helpers.ts';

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
  await openSubmenu(page);
  const links = page.locator('.game-dev-tool');
  await expect(links).toHaveCount(devTools.length);
  await expect(links.first()).toHaveAttribute('data-pad-default', 'true');
  await expect(page.locator('#dev-back')).toHaveAttribute('data-pad-back', 'true');
  const hrefs = await links.evaluateAll((anchors) => anchors.map((anchor) => anchor.getAttribute('href')));
  expect(hrefs).toEqual(devTools.map((tool) => tool.href));
  for (const href of hrefs) expect((await page.request.get(href!)).status()).toBe(200);

  await page.locator('#dev-back').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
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
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await installPad(page);
  await openGame(page);
  await press(page, 0); // selects the controller; the press is consumed
  await press(page, 1); // East skips the intro
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await press(page, 13); // down: the first item takes focus
  await expect(page.locator('#new-game')).toBeFocused();
  await press(page, 13);
  await press(page, 13);
  await expect(menuButton(page)).toBeFocused();
  await press(page, 0); // South opens the submenu
  await expect(body(page)).toHaveAttribute('data-screen', 'dev');
  await press(page, 13); // down: the first tool takes focus
  await expect(page.locator('#dev-scenes')).toBeFocused();
  await press(page, 1); // East: data-pad-back returns to the menu
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
});

test('submenu labels follow the interface language in both directions', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop language check');
  await openSubmenu(page);
  await expect(page.locator('#dev-title')).toHaveText('DEV-ИНСТРУМЕНТЫ');
  await expect(page.locator('#dev-scenes')).toHaveText('Просмотрщик и монтаж сцен');
  await expect(page.locator('#dev-back')).toHaveText('Назад');
  await page.locator('#lang-en').click();
  await expect(page.locator('#dev-title')).toHaveText('DEV TOOLS');
  await expect(page.locator('#dev-scenes')).toHaveText('Scene viewer and editing');
  await expect(page.locator('#dev-back')).toHaveText('Back');
  await page.locator('#lang-ru').click();
  await expect(page.locator('#dev-scenes')).toHaveText('Просмотрщик и монтаж сцен');
});

test('a narrow screen keeps the menu and the submenu readable', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'narrow layout');
  await openSubmenu(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('#dev-menu').screenshot({ path: info.outputPath('dev-submenu-mobile.png') });
  await page.locator('#dev-back').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await page.locator('.game-menu').screenshot({ path: info.outputPath('menu-mobile.png') });
});
