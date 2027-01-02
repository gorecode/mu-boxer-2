import { expect, test, type Locator, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { body, installPad, press, type PadWindow } from './gamepad-helpers.ts';
import { delayExclusiveSettingsLock, readCommittedSettingsJson } from './settings-storage.ts';

const origin = harness.previewBase;
const gameUrl = `${origin}/game.html`;
const arena = (page: Page) => page.locator('#arena');
const practiceExit = (page: Page) => page.locator('#practice-card [data-practice-exit]');
const chapter = (page: Page) => page.locator('.masthead .chapter');
const wordmark = (page: Page) => page.locator('.masthead .wordmark');
const mastheadExit = (page: Page) => page.locator('.masthead [data-practice-exit]');
const rawSettings = (page: Page) => page.evaluate(() => localStorage.getItem('mu-boxer.settings'));
const pendingMarker = (page: Page) => page.evaluate(() => localStorage.getItem('mu-boxer.locale.pending'));

const mastheadText = {
  ru: { chapter: ['ПРАКТИКА', 'НЕПРЕРЫВНАЯ ТРЕНИРОВКА'], menu: 'В МЕНЮ ↗', fight: 'К БОЮ ↗' },
  en: { chapter: ['PRACTICE', 'CONTINUOUS TRAINING'], menu: 'TO MENU ↗', fight: 'TO THE FIGHT ↗' },
} as const;
const exitHref = { menu: './index.html?focus=practice', fight: './fight.html' } as const;
type Locale = keyof typeof mastheadText;

const effectiveLang = (locator: Locator): Promise<string> =>
  locator.evaluate(node => node.closest('[lang]')?.getAttribute('lang') ?? '');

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

async function expectChapter(page: Page, locale: Locale): Promise<void> {
  const [title, subtitle] = mastheadText[locale].chapter;
  const parts = chapter(page);
  await expect(parts).toBeVisible();
  await expect(parts).toHaveText(`${title} ${subtitle}`);
  const first = parts.getByText(title, { exact: true });
  const second = parts.getByText(subtitle, { exact: true });
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  expect(await effectiveLang(first)).toBe(locale);
  expect(await effectiveLang(second)).toBe(locale);
  const [left, dot, right] = [await first.boundingBox(), await parts.locator('i').boundingBox(), await second.boundingBox()];
  expect(dot, 'the chapter separator must have a box').not.toBeNull();
  expect(left!.x + left!.width).toBeLessThanOrEqual(dot!.x + 0.5);
  expect(dot!.x + dot!.width).toBeLessThanOrEqual(right!.x + 0.5);
}

async function expectRussianWordmark(page: Page): Promise<void> {
  await expect(wordmark(page)).toHaveText('МЕСТЬ БОКСЁРА II');
  expect(await effectiveLang(wordmark(page))).toBe('ru');
}

async function expectExit(page: Page, locale: Locale, entry: keyof typeof exitHref): Promise<void> {
  for (const exit of [mastheadExit(page), practiceExit(page)]) {
    await expect(exit).toHaveText(mastheadText[locale][entry]);
    await expect(exit).toHaveAttribute('href', exitHref[entry]);
    expect(await effectiveLang(exit)).toBe(locale);
  }
}

async function expectMastheadIntact(page: Page): Promise<void> {
  const row = await page.evaluate(() => {
    const head = document.querySelector('.masthead')!;
    const box = head.getBoundingClientRect();
    const parts = [...head.children].map(element => {
      const part = element.getBoundingClientRect();
      return {
        left: part.left, right: part.right, shown: part.width > 0 && part.height > 0,
        clipped: element.scrollWidth > element.clientWidth + 1,
      };
    });
    return {
      parts, left: box.left, right: box.right,
      clipped: head.scrollWidth > head.clientWidth + 1,
      pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
  const shown = row.parts.filter(part => part.shown).sort((a, b) => a.left - b.left);
  expect(shown.length, 'the masthead must show its parts').toBeGreaterThanOrEqual(2);
  for (const part of shown) {
    expect(part.clipped, 'a masthead part is clipped').toBe(false);
    expect(part.left, 'a masthead part leaves the row').toBeGreaterThanOrEqual(row.left - 0.5);
    expect(part.right, 'a masthead part leaves the row').toBeLessThanOrEqual(row.right + 0.5);
  }
  for (let index = 1; index < shown.length; index++) {
    expect(shown[index - 1].right, 'masthead parts overlap').toBeLessThanOrEqual(shown[index].left + 0.5);
  }
  expect(row.clipped, 'the masthead row clips its content').toBe(false);
  expect(row.pageOverflow, 'the page overflows horizontally').toBeLessThanOrEqual(0);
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

test('the menu entry masthead follows the locale', async ({ page }, info) => {
  const touch = info.project.name === 'mobile';
  const viewport = touch ? { width: 390, height: 844 } : { width: 1366, height: 768 };
  const activate = (target: Locator): Promise<void> => touch ? target.tap() : target.click();
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize(viewport);
  await page.goto(`${origin}/practice.html?from=menu`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  await expectChapter(page, 'ru');
  await expectRussianWordmark(page);
  await expectExit(page, 'ru', 'menu');
  await expectMastheadIntact(page);

  await activate(page.locator('#fight-lang-en'));
  await expectChapter(page, 'en');
  await expectRussianWordmark(page);
  await expectExit(page, 'en', 'menu');
  await expectMastheadIntact(page);

  await page.reload();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expectChapter(page, 'en');
  await expectExit(page, 'en', 'menu');

  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator('.masthead')).toBeHidden();
  await expect(chapter(page)).toBeHidden();
  await expect(practiceExit(page)).toBeVisible();
  await expectExit(page, 'en', 'menu');
  await expectOnScreen(page, '#practice-card [data-practice-exit]');
  await page.setViewportSize(viewport);
  await expectChapter(page, 'en');
  await expectMastheadIntact(page);

  await activate(page.locator('#fight-lang-ru'));
  await expectChapter(page, 'ru');
  await expectExit(page, 'ru', 'menu');
  await expectMastheadIntact(page);

  if (touch) {
    await expect(mastheadExit(page)).toBeHidden();
    await expectOnScreen(page, '#practice-card [data-practice-exit]');
  } else {
    await expect(mastheadExit(page)).toBeVisible();
  }
  await activate(touch ? practiceExit(page) : mastheadExit(page));
  await expect(page).toHaveURL(/index\.html\?focus=practice$/);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#practice')).toBeFocused();
  expect(errors).toEqual([]);
});

test('the fight entry masthead follows the locale', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop route contexts');
  test.setTimeout(60_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${origin}/practice.html?from=fight`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  const home = page.locator('#practice-card [data-practice-home]');
  await expectChapter(page, 'ru');
  await expectRussianWordmark(page);
  await expectExit(page, 'ru', 'fight');
  await expect(home).toHaveText('В МЕНЮ ↗');
  await expect(home).toHaveAttribute('href', exitHref.menu);

  await page.locator('#fight-lang-en').click();
  await expectChapter(page, 'en');
  await expectRussianWordmark(page);
  await expectExit(page, 'en', 'fight');
  await expect(home).toHaveText('TO MENU ↗');
  await expectMastheadIntact(page);

  await mastheadExit(page).click();
  await expect(page).toHaveURL(/fight\.html$/);
  expect(errors).toEqual([]);
});

test('a switch reloaded before its write commits keeps the choice, stores it and drops the marker', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop storage route');
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await delayExclusiveSettingsLock(page, 1000);
  for (const entry of ['menu', 'fight'] as const) {
    for (const [from, to] of [['en', 'ru'], ['ru', 'en']] as const) {
      await page.goto(`${origin}/practice.html?from=${entry}`);
      await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });

      await page.locator(`#fight-lang-${from}`).click();
      await expectChapter(page, from);
      expect(JSON.parse(await readCommittedSettingsJson(page)).locale).toBe(from);
      await expect.poll(() => pendingMarker(page)).toBeNull();

      await page.locator(`#fight-lang-${to}`).click();
      await expectChapter(page, to);
      expect(await pendingMarker(page)).not.toBeNull();
      expect(JSON.parse((await rawSettings(page))!).locale).toBe(from);

      await page.reload();
      await expectChapter(page, to);
      await expectExit(page, to, entry);
      await expect(page.locator('html')).toHaveAttribute('lang', to);
      expect(JSON.parse(await readCommittedSettingsJson(page)).locale).toBe(to);
      await expect.poll(() => pendingMarker(page)).toBeNull();
    }
  }
});
