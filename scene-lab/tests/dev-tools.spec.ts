import { expect, test, type Page } from '@playwright/test';
import { devTools } from '../src/game/dev-tools.ts';
import { body, installPad, openGame, press, type PadWindow } from './gamepad-helpers.ts';

const menuButton = (page: Page) => page.locator('#dev-tools');

/** Opens the root page of the build; the menu is the initial screen. */
async function toMenu(page: Page): Promise<void> {
  await page.goto('./');
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

async function openSubmenu(page: Page): Promise<void> {
  await toMenu(page);
  await menuButton(page).click();
  await expect(body(page)).toHaveAttribute('data-screen', 'dev');
  await expect(page.locator('#dev-menu')).toBeVisible();
}

/** Language lives on the existing Settings screen; the old quick panel is gone. */
async function switchLanguage(page: Page, locale: 'ru' | 'en'): Promise<void> {
  if (await page.locator('#dev-menu').count()) await page.locator('#dev-back').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await page.locator('#settings').click();
  await page.locator(`#settings-lang-${locale}`).click();
  await page.locator('#settings-back').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

test('the root page is the game itself, without the viewer underneath', async ({ page }) => {
  await page.goto('./');
  await expect(page).toHaveTitle('Месть Боксёра 2');
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#new-game')).toBeVisible();
  await expect(page.locator('#practice')).toBeVisible();
  await expect(page.locator('#dev-tools')).toBeVisible();
  await expect(page.locator('#scrub')).toHaveCount(0);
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

test('game.html keeps ignoring stand hashes: the shell opens the menu in place', async ({ page }) => {
  await page.goto('./game.html#scene=worker&t=0');
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#game-scene')).toHaveCount(0);
  await expect(page).toHaveURL(/\/mu-boxer\/game\.html#scene=worker&t=0$/);
});

test('the workshop keeps the approved composition, type scale and selection', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop composition');
  for (const [width, height] of [[1672, 941], [1920, 1080]] as const) {
    await page.setViewportSize({ width, height });
    await openSubmenu(page);
    await page.evaluate(() => document.fonts.ready);
    const metrics = await page.evaluate((expectedPanels) => {
      const element = (selector: string) => document.querySelector(selector)!;
      const rect = (selector: string) => {
        const box = element(selector).getBoundingClientRect();
        return { x: box.x, y: box.y, width: box.width, height: box.height, top: box.top, bottom: box.bottom, left: box.left, right: box.right };
      };
      const fontSize = (selector: string) => Number.parseFloat(getComputedStyle(element(selector)).fontSize);
      // The workshop composition is measured inside the screen it actually owns.
      const dev = element('.game-dev').getBoundingClientRect();
      const grid = rect('.game-dev-grid');
      const panels = Array.from(document.querySelectorAll('.game-dev-tool'), (panel) => {
        const box = panel.getBoundingClientRect();
        return box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth;
      });
      const canvas = document.createElement('canvas').getContext('2d')!;
      canvas.font = 'italic 900 100px "Workshop Display"';
      const displayWidth = canvas.measureText('МАСТЕРСКАЯ').width;
      canvas.font = 'italic 900 100px "DejaVu Sans"';
      const fallbackWidth = canvas.measureText('МАСТЕРСКАЯ').width;
      return {
        grid: {
          x: (grid.x - dev.x) / dev.width,
          y: (grid.y - dev.y) / dev.height,
          width: grid.width / dev.width,
          height: grid.height / dev.height,
        },
        titleFont: fontSize('#dev-title'),
        labelFont: fontSize('#dev-fight .game-dev-label'),
        backFont: fontSize('#dev-back'),
        selectedLabel: getComputedStyle(element('#dev-fight .game-dev-label')).backgroundColor,
        idleLabel: getComputedStyle(element('#dev-lighting .game-dev-label')).backgroundColor,
        displayFontLoaded: document.fonts.check('italic 900 100px "Workshop Display"', 'МАСТЕРСКАЯ'),
        displayWidth,
        fallbackWidth,
        allPanelsVisible: panels.length === expectedPanels && panels.every(Boolean),
        backVisible: (() => { const box = element('#dev-back').getBoundingClientRect(); return box.bottom <= innerHeight && box.top >= 0; })(),
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
      };
    }, devTools.length);
    const tolerance = { x: .03, y: .03, width: .03, height: .03 };
    expect(metrics.grid.x).toBeGreaterThanOrEqual(.135 - tolerance.x);
    expect(metrics.grid.x).toBeLessThanOrEqual(.135 + tolerance.x);
    expect(metrics.grid.y).toBeGreaterThanOrEqual(.220 - tolerance.y);
    expect(metrics.grid.y).toBeLessThanOrEqual(.220 + tolerance.y);
    expect(metrics.grid.width).toBeGreaterThanOrEqual(.740 - tolerance.width);
    expect(metrics.grid.width).toBeLessThanOrEqual(.740 + tolerance.width);
    expect(metrics.grid.height).toBeGreaterThanOrEqual(.655 - tolerance.height);
    expect(metrics.grid.height).toBeLessThanOrEqual(.655 + tolerance.height);
    expect(metrics.titleFont).toBeGreaterThanOrEqual(90);
    expect(metrics.titleFont).toBeLessThanOrEqual(115);
    expect(metrics.labelFont).toBeGreaterThanOrEqual(28);
    expect(metrics.labelFont).toBeLessThanOrEqual(36);
    expect(metrics.backFont).toBeGreaterThanOrEqual(18);
    expect(metrics.selectedLabel).not.toBe(metrics.idleLabel);
    expect(metrics.displayFontLoaded).toBe(true);
    expect(Math.abs(metrics.displayWidth - metrics.fallbackWidth)).toBeGreaterThan(metrics.fallbackWidth * .05);
    expect(metrics.allPanelsVisible).toBe(true);
    expect(metrics.backVisible).toBe(true);
    expect(metrics.scrollHeight).toBeLessThanOrEqual(height + 1);
    await page.screenshot({ path: info.outputPath(`dev-workshop-${width}x${height}.png`) });
  }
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
  await expect(page.locator('#dev-title')).toHaveText('МАСТЕРСКАЯ');
  await expect(page.locator('.game-dev-kicker')).toHaveCount(0);
  await expect(page.locator('#dev-ribbon')).toHaveCount(0);
  await expect(page.locator('#dev-caption')).toHaveCount(0);
  await expect(page.locator('.game-dev-hints')).toHaveCount(0);
  await expect(page.getByText('DEV-B')).toHaveCount(0);
  const hrefs = await links.evaluateAll((anchors) => anchors.map((anchor) => anchor.getAttribute('href')));
  expect(hrefs).toEqual(devTools.map((tool) => tool.href));
  expect(hrefs.some((href) => href!.includes('film'))).toBe(false);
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
  await expect(page.locator('#versus')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#practice')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#backstory')).toBeFocused();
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
  await expect(page.locator('#new-game')).toBeFocused(); // the title screen opens selected
  await press(page, 13);
  await press(page, 13);
  await press(page, 13);
  await press(page, 13);
  await expect(menuButton(page)).toBeFocused();
  await press(page, 0); // South opens the submenu
  await expect(body(page)).toHaveAttribute('data-screen', 'dev');
  await expect(page.locator('#dev-fight')).toBeFocused();
  await press(page, 15); // right: next column, not the next row
  await expect(page.locator('#dev-animations')).toBeFocused();
  await press(page, 13); // down: the column below
  await expect(page.locator('#dev-lighting')).toBeFocused();
  await page.locator('#dev-scenes').focus();
  await press(page, 15); // right edge of the first row stays put
  await expect(page.locator('#dev-scenes')).toBeFocused();
  await page.locator('#dev-lighting').focus();
  await press(page, 13); // down: the return control is reachable from the last row
  await expect(page.locator('#dev-back')).toBeFocused();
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
  await press(page, 13);
  await press(page, 13);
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
  await expect(page.locator('#dev-ribbon')).toHaveCount(0);
  await expect(page.locator('#dev-caption')).toHaveCount(0);
  await expect(page.locator('#dev-scenes')).toHaveText('Сцены и игрофильм');
  await expect(page.locator('#dev-back')).toHaveText('Назад в меню');
  await expect(page.locator('#game-fullscreen')).toBeVisible();
  await switchLanguage(page, 'en');
  await menuButton(page).click();
  await expect(page.locator('#dev-title')).toHaveText('WORKSHOP');
  await expect(page.locator('#dev-scenes')).toHaveText('Scenes and the film');
  await expect(page.locator('#dev-back')).toHaveText('Back to menu');
  await expect(page.locator('#dev-ribbon')).toHaveCount(0);
  await expect(page.locator('#dev-caption')).toHaveCount(0);
  await switchLanguage(page, 'ru');
  await menuButton(page).click();
  await expect(page.locator('#dev-scenes')).toHaveText('Сцены и игрофильм');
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
  await expect(page.locator('#dev-caption')).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#dev-lighting')).toBeFocused();
  await page.locator('#dev-scenes').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#dev-scenes')).toBeFocused();
  await page.locator('#dev-scenes').dispatchEvent('keydown', { key: 'Enter', repeat: true });
  await expect(body(page)).toHaveAttribute('data-screen', 'dev');
  await page.locator('#dev-lighting').focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#dev-back')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#dev-tools')).toBeFocused();

  await menuButton(page).click();
  await expect(page.locator('#dev-fight')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#dev-animations')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#dev-scenes')).toBeFocused();
  await page.locator('#dev-back').focus();
  await expect(page.locator('#dev-back')).toBeFocused();
  await page.screenshot({ path: info.outputPath('dev-workshop-wide-ru.png') });
});

test('a broken thumbnail keeps the label, the link and the way out', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop fallback');
  await page.route('**/art/worker-boxer-point-v2.webp', (route) => route.abort());
  await openSubmenu(page);
  await expect(page.locator('#dev-fight .game-dev-art')).toHaveAttribute('data-art', 'missing');
  await expect(page.locator('#dev-fight')).toHaveText('Бой и редактор');
  await expect(page.locator('#dev-fight')).toHaveAttribute('href', './fight.html');
  await expect(page.locator('#dev-sound')).toHaveCount(0);
  await expect(page.locator('a[href*="sound-lab"]')).toHaveCount(0);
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
  await expect(page.locator('#dev-lighting')).toBeFocused();
  await page.locator('#dev-back').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
});

test('phone and desktop layouts keep every tool and the return control without horizontal overflow', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'viewport is set explicitly');
  for (const [width, height, columns] of [[320, 568, 1], [390, 844, 1], [768, 1024, 2], [844, 390, 2], [1366, 768, 3]] as const) {
    await page.setViewportSize({ width, height });
    await openSubmenu(page);
    await fits(page);
    const painted = await page.locator('.game-dev-grid').evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length);
    expect(painted).toBe(columns);
    const box = await page.locator('#dev-scenes').boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    const labelFont = await page.locator('#dev-scenes .game-dev-label').evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
    expect(labelFont).toBeGreaterThanOrEqual(16);
    const backFont = await page.locator('#dev-back').evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize));
    expect(backFont).toBeGreaterThanOrEqual(16);
    await page.locator('#dev-back').scrollIntoViewIfNeeded();
    await expect(page.locator('#dev-back')).toBeInViewport();
    await expect(page.locator('#game-fullscreen')).toBeVisible();
    if (columns === 1) {
      await page.keyboard.press('ArrowRight');
      await expect(page.locator('#dev-fight')).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(page.locator('#dev-animations')).toBeFocused();
    }
    await page.screenshot({ path: info.outputPath(`dev-workshop-${width}x${height}.png`) });
    await switchLanguage(page, 'en');
    await menuButton(page).click();
    await expect(page.locator('#dev-scenes')).toHaveText('Scenes and the film');
    await fits(page);
    await page.screenshot({ path: info.outputPath(`dev-workshop-${width}x${height}-en.png`) });
    await switchLanguage(page, 'ru');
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
