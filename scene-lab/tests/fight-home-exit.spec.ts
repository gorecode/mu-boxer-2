import { expect, test, type Page } from '@playwright/test';
import { installPad, type PadWindow } from './gamepad-helpers.ts';

/**
 * Issue #319: the standalone fight and its practice keep an explicit, reachable
 * way to the main menu on every viewport and in fullscreen, without the
 * masthead wordmark, browser history or a settled window size. The fight-entry
 * practice keeps its own back-to-fight exit beside the home action, and Escape
 * still closes exactly one layer.
 */

const FIGHT = './fight.html?renderScale=0.25';
const arena = (page: Page) => page.locator('#arena');
const menuExit = (page: Page) => page.locator('#pause-card a[href="./index.html"]');

interface Box { top: number; bottom: number; left: number; right: number; innerWidth: number; innerHeight: number }
async function box(page: Page, selector: string): Promise<Box> {
  return page.evaluate((sel) => {
    const element = document.querySelector(sel);
    if (!element) throw new Error(`Missing ${sel}`);
    const r = element.getBoundingClientRect();
    return {
      top: r.top, bottom: r.bottom, left: r.left, right: r.right,
      innerWidth: window.innerWidth, innerHeight: window.innerHeight,
    };
  }, selector);
}
/** Fully on screen and hit-testing reaches the element itself. */
async function expectReachable(page: Page, selector: string): Promise<void> {
  const r = await box(page, selector);
  expect(r.top, `${selector} top`).toBeGreaterThanOrEqual(-0.5);
  expect(r.bottom, `${selector} bottom`).toBeLessThanOrEqual(r.innerHeight + 0.5);
  expect(r.left, `${selector} left`).toBeGreaterThanOrEqual(-0.5);
  expect(r.right, `${selector} right`).toBeLessThanOrEqual(r.innerWidth + 0.5);
  const hit = await page.evaluate((sel) => {
    const element = document.querySelector(sel);
    if (!element) return false;
    const b = element.getBoundingClientRect();
    const target = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return !!target && (target === element || element.contains(target));
  }, selector);
  expect(hit, `${selector} is not covered`).toBe(true);
}

async function expectMenu(page: Page, search = ''): Promise<void> {
  await page.waitForURL((url) => url.pathname.endsWith('/index.html') && url.search === search);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#new-game')).toBeVisible();
}

async function startFight(page: Page): Promise<void> {
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#start').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });
}

test('the fight pause keeps its way home on every compact viewport, with the masthead out of the way', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
  test.setTimeout(120_000);
  // Landscape sizes hide the masthead wordmark; the exit must not depend on it.
  const sizes = [[1280, 610, true], [844, 390, true], [320, 568, false]] as const;
  for (const [width, height, mastheadHidden] of sizes) {
    await page.setViewportSize({ width, height });
    await page.goto(FIGHT);
    await startFight(page);
    await page.keyboard.press('Escape');
    await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
    await expect(menuExit(page)).toBeVisible();
    if (mastheadHidden) await expect(page.locator('.masthead')).toBeHidden();
    await menuExit(page).scrollIntoViewIfNeeded();
    await expectReachable(page, '#pause-card a[href="./index.html"]');
    await menuExit(page).click();
    await expectMenu(page);
  }
});

test('the keyboard walks from resume to the menu exit and Enter opens the game menu', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(FIGHT);
  await startFight(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('#resume')).toBeFocused();
  await expect(menuExit(page)).toHaveText('В главное меню');
  await page.keyboard.press('Tab');
  await expect(page.locator('#pause-guide')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('#pause-restart')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(menuExit(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expectMenu(page);
});

test('EN names the pause exit without changing the route', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop locale route');
  await page.goto(FIGHT);
  await startFight(page);
  await page.locator('#fight-lang-en').click();
  await page.keyboard.press('Escape');
  await expect(menuExit(page)).toHaveText('Main menu');
  await menuExit(page).click();
  await expectMenu(page);
});

test('the pad exits through East from the fight pause', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop pad route');
  await page.clock.install({ time: new Date('2026-12-06T09:00:00Z') });
  await page.clock.pauseAt(new Date('2026-12-06T10:00:00Z'));
  await installPad(page);
  await page.goto(FIGHT);
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(2, true));
  await page.clock.runFor(30);
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(2, false));
  await page.clock.runFor(30);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
  // East follows the card exit, the same contract the practice pause keeps.
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(1, true));
  await page.clock.runFor(100);
  await expectMenu(page);
});

test('the intro screen offers the way home before the fight and after a failed art load', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop intro route');
  // A fresh page still shows the exit while the art loads.
  await page.setViewportSize({ width: 1280, height: 610 });
  await page.goto(FIGHT);
  await expect(page.locator('#load-quit')).toBeVisible();
  await expect(page.locator('#load-quit')).toHaveText('В МЕНЮ');
  await page.locator('#load-quit').click();
  await expectMenu(page);

  // A failed resource keeps the exit next to the retry action.
  await page.route('**/art/fight/manifest.json', route => route.fulfill({ status: 500, body: '' }));
  await page.goto(FIGHT);
  await expect(page.locator('#load-status')).toHaveText('Не загрузился список рисунков.');
  await expect(page.locator('#start')).toHaveText('ПОВТОРИТЬ ЗАГРУЗКУ');
  await expect(page.locator('#load-quit')).toBeVisible();
  await expectReachable(page, '#load-quit');
  await page.locator('#load-quit').click();
  await expectMenu(page);
});

test('Escape closes one layer: the guide first, then the pause, and the exit stays last', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop escape route');
  await page.goto(FIGHT);
  await startFight(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-card')).toBeVisible();
  await expect(page.locator('#pause-card')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.locator('#guide-card')).toBeHidden();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  // One more pause opens the same card with the exit in it.
  await page.keyboard.press('Escape');
  await expect(menuExit(page)).toBeVisible();
  await menuExit(page).click();
  await expectMenu(page);
});

test('fullscreen keeps the pause exit reachable when the masthead is out of the screen', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop fullscreen route');
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto(FIGHT);
  await startFight(page);
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  // The arena fills the screen: everything outside it, the masthead included, is gone.
  await page.locator('#fullscreen').click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className)).toContain('arena-shell');
  await expect(page.locator('.masthead')).toBeHidden();
  await expect(menuExit(page)).toBeVisible();
  await expectReachable(page, '#pause-card a[href="./index.html"]');
  await menuExit(page).click();
  await expectMenu(page);
});

const practiceExits = (page: Page) => page.locator('#practice-card [data-practice-exit]');
const practiceHome = (page: Page) => page.locator('#practice-card [data-practice-home]');

async function openPractice(page: Page, entry: 'fight' | 'menu'): Promise<void> {
  await page.goto(`./practice.html?from=${entry}`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

test('the fight-entry practice keeps «К бою» and adds the menu action where the wordmark is hidden', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
  test.setTimeout(180_000);
  for (const [width, height] of [[844, 390], [320, 568]] as const) {
    await page.setViewportSize({ width, height });
    await openPractice(page, 'fight');
    await expect(page.locator('.practice-page > .masthead')).toBeHidden();
    await expect(practiceExits(page)).toHaveCount(1);
    await expect(practiceHome(page)).toHaveCount(1);
    await expect(practiceExits(page)).toHaveText('К БОЮ ↗');
    await expect(practiceHome(page)).toHaveText('В МЕНЮ ↗');
    await expectReachable(page, '#practice-card [data-practice-exit]');
    await expectReachable(page, '#practice-card [data-practice-home]');

    // The entry exit still leads back to the standalone fight.
    await practiceExits(page).click();
    await page.waitForURL(/\/fight\.html$/);
    await expect(page.locator('.fight-standalone')).toBeVisible();

    // The home action opens the game menu with the practice item focused.
    await page.goto(`./practice.html?from=fight`);
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 30_000 });
    await practiceHome(page).click();
    await expectMenu(page, '?focus=practice');
    await expect(page.locator('#practice')).toBeFocused();
  }
});

test('the fight-entry practice pause card repeats both exits on a compact screen', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
  await page.setViewportSize({ width: 844, height: 390 });
  await openPractice(page, 'fight');
  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  const pauseHome = page.locator('#pause-card [data-practice-home]');
  await expect(page.locator('#pause-card [data-practice-exit]')).toHaveText('К БОЮ ↗');
  await expect(pauseHome).toHaveText('В МЕНЮ ↗');
  // The pause card scrolls on short screens, like its picker and restart action.
  await pauseHome.scrollIntoViewIfNeeded();
  await expectReachable(page, '#pause-card [data-practice-home]');
  await pauseHome.click();
  await expectMenu(page, '?focus=practice');
});

test('the menu-entry practice keeps its single exit and the focused return', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'practice return route');
  await page.setViewportSize({ width: 320, height: 568 });
  await openPractice(page, 'menu');
  await expect(page.locator('.practice-page > .masthead')).toBeHidden();
  await expect(practiceExits(page)).toHaveCount(1);
  await expect(practiceHome(page)).toHaveCount(0);
  await expect(practiceExits(page)).toHaveText('В МЕНЮ ↗');
  await expectReachable(page, '#practice-card [data-practice-exit]');
  await practiceExits(page).click();
  await expectMenu(page, '?focus=practice');
  await expect(page.locator('#practice')).toBeFocused();
});
