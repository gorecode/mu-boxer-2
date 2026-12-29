import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { body, installPad, press, type PadWindow } from './gamepad-helpers.ts';

const origin = harness.previewBase;
const gameUrl = `${origin}/game.html`;
const arena = (page: Page) => page.locator('#arena');
const practiceExit = (page: Page) => page.locator('#practice-card [data-practice-exit]');

/** Opens the game; the menu is the initial screen. */
async function toMenu(page: Page): Promise<void> {
  await page.goto(gameUrl);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

/** Set and release a pad button without relying on the page still existing after a navigation. */
async function padClick(page: Page, button: number, url: RegExp): Promise<void> {
  const navigation = page.waitForURL(url);
  await page.evaluate(([index]) => (window as unknown as PadWindow).__pad.setButton(index as number, true), [button]);
  await page.clock.runFor(100).catch(() => undefined);
  await navigation;
  await page.evaluate(([index]) => (window as unknown as PadWindow).__pad.setButton(index as number, false), [button]).catch(() => undefined);
}

async function expectOnScreen(page: Page, selector: string): Promise<void> {
  const box = await page.locator(selector).boundingBox();
  expect(box, `${selector} must have a box`).not.toBeNull();
  const viewport = page.viewportSize()!;
  expect(box!.x).toBeGreaterThanOrEqual(-0.5);
  expect(box!.y).toBeGreaterThanOrEqual(-0.5);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 0.5);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 0.5);
}

test('keyboard goes menu → practice → a failed exercise → menu without a second intro, and repeat/reload stay clean', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await toMenu(page);

  await expect(page.locator('#practice')).toHaveText('Практика');
  await expect(page.locator('#practice .game-menu-item-note')).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#practice')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/practice\.html\?from=menu$/);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#start')).toBeHidden();
  await expect(page.locator('.masthead [data-practice-exit]')).toHaveText('В МЕНЮ ↗');
  await expect(page.locator('.masthead [data-practice-exit]')).toHaveAttribute('href', './index.html?focus=practice');
  await expect(practiceExit(page)).toHaveText('В МЕНЮ ↗');
  await expect(practiceExit(page)).toHaveAttribute('href', './index.html?focus=practice');

  // A real exchange reports a non-blocking hint before the exit is used.
  await page.keyboard.press('k');
  await expect(arena(page)).toHaveAttribute('data-lesson-last', 'failure:wrong-command');
  await expect(page.locator('#practice-state')).toHaveText('НЕ ТА КОМАНДА');
  await expect(page.locator('#practice-reason')).toContainText('На шаге 1 нажмите J.');
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(practiceExit(page)).toBeVisible();
  await page.screenshot({ path: info.outputPath('practice-hint-exit-1366x768-ru.png') });

  await practiceExit(page).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/index\.html\?focus=practice$/);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#practice')).toBeFocused();
  await expect(page.locator('#game-scene')).toHaveCount(0);
  await expect(page.locator('#arena')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('menu-return-practice-focus-1366x768-ru.png') });

  // The focused item opens practice again; a reload starts a clean continuous session.
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/practice\.html\?from=menu$/);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 30_000 });
  await page.reload();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#practice-tally')).toHaveText('');
  await expect(practiceExit(page)).toHaveText('В МЕНЮ ↗');
  await expect(practiceExit(page)).toHaveAttribute('href', './index.html?focus=practice');

  // A direct menu-return URL opens the menu itself, not a new intro.
  await page.goto(`${origin}/index.html?focus=practice`);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#practice')).toBeFocused();
  expect(errors).toEqual([]);
});

test('the standalone fight sends practice back to the fight while unknown return values fall back to the menu', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop route contexts');
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${origin}/fight.html`);
  const fightPractice = page.locator('.masthead a[data-i18n="common:nav.practice"]');
  await expect(fightPractice).toHaveText('ПРАКТИКА ↗');
  await expect(fightPractice).toHaveAttribute('href', './practice.html?from=fight');
  await fightPractice.click();
  await expect(page).toHaveURL(/practice\.html\?from=fight$/);
  await expect(page.locator('.masthead [data-practice-exit]')).toHaveText('К БОЮ ↗');
  await expect(practiceExit(page)).toHaveText('К БОЮ ↗');
  await expect(practiceExit(page)).toHaveAttribute('href', './fight.html');
  await practiceExit(page).click();
  await expect(page).toHaveURL(/fight\.html$/);

  // Only `from=menu|fight` is a context; a return URL in the query is ignored.
  await page.goto(`${origin}/practice.html?from=https%3A%2F%2Fevil.example&return=https%3A%2F%2Fevil.example`);
  await expect(practiceExit(page)).toHaveText('В МЕНЮ ↗');
  await expect(practiceExit(page)).toHaveAttribute('href', './index.html?focus=practice');
  const links = await page.locator('a[href]').evaluateAll(anchors => anchors.map(anchor => anchor.getAttribute('href') ?? ''));
  expect(links.some(href => href.includes('evil'))).toBe(false);
  await practiceExit(page).click();
  await expect(page).toHaveURL(/index\.html\?focus=practice$/);
  await expect(page.locator('#practice')).toBeFocused();
});

test('the Standard pad enters practice and returns to the focused item; browser Back stays in continuous practice', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop pad route');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await installPad(page);
  await page.clock.install({ time: new Date('2026-12-02T09:00:00Z') });
  await toMenu(page);
  await press(page, 0); // selects the controller; the press is consumed
  await press(page, 13);
  await press(page, 13);
  await expect(page.locator('#practice')).toBeFocused();
  await padClick(page, 0, /practice\.html\?from=menu$/);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await press(page, 0); // selects the controller on the practice page
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');

  // Pause keeps the exchange stopped and the back control still leaves to the menu.
  await press(page, 9);
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await padClick(page, 1, /index\.html\?focus=practice$/);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#practice')).toBeFocused();

  // Browser Back may restore the practice page from the cache; the continuous session is ready at once.
  await page.goBack();
  await expect(page).toHaveURL(/practice\.html/);
  await expect(page.locator('#practice-card')).toBeVisible();
  await expect(page.locator('#start')).toBeHidden();
  expect(await arena(page).getAttribute('data-phase')).not.toBe('countdown');
  expect(['fighting', 'paused']).toContain(await arena(page).getAttribute('data-phase'));
  expect(errors).toEqual([]);
});

test('touch enters practice and returns to the focused menu item at 390×844 and 844×390', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch project');
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  for (const [width, height] of [[390, 844], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    await toMenu(page);
    await expectOnScreen(page, '#practice');
    await page.locator('#practice').tap();
    await expect(page).toHaveURL(/practice\.html\?from=menu$/);
    await expect(practiceExit(page)).toHaveText('В МЕНЮ ↗');
    await expectOnScreen(page, '#practice-card [data-practice-exit]');
    await expect(practiceExit(page)).toHaveAttribute('href', './index.html?focus=practice');
    const target = await practiceExit(page).boundingBox();
    expect(target!.height).toBeGreaterThanOrEqual(44);
    await page.screenshot({ path: info.outputPath(`practice-exit-${width}x${height}-ru.png`) });
    await practiceExit(page).tap();
    await expect(page).toHaveURL(/index\.html\?focus=practice$/);
    await expect(body(page)).toHaveAttribute('data-screen', 'menu');
    await expect(page.locator('#practice')).toBeFocused();

    await page.locator('#settings').click();
    await page.locator('#settings-lang-en').click();
    await page.locator('#settings-back').click();
    await expect(page.locator('#practice')).toHaveText('Practice');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`menu-return-practice-focus-${width}x${height}-en.png`) });
    await page.locator('#settings').click();
    await page.locator('#settings-lang-ru').click();
    await page.locator('#settings-back').click();
  }
  expect(errors).toEqual([]);
});
