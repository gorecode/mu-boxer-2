import { expect, test, type Page } from '@playwright/test';
import { body } from './gamepad-helpers.ts';
import { skipIntro } from './cutscene-input.ts';
import { campaignStorageKey, encodeCampaign } from '../src/game/campaign.ts';
import { harness } from '../browser-harness.ts';

/** Page tests hit the built preview. */
const origin = harness.previewBase;
const gameUrl = () => `${origin}/game.html`;
const padStatus = (page: Page) => page.locator('#game-pad-status');
const markerOpacity = (page: Page, id: string) =>
  page.locator(`#${id}`).evaluate(element => getComputedStyle(element, '::before').opacity);

/** Opens the game; the title screen is the initial screen. */
async function toMenu(page: Page): Promise<void> {
  await page.goto(gameUrl());
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

/** The quick panel is gone: language changes happen on the existing Settings screen. */
async function switchLanguage(page: Page, locale: 'ru' | 'en'): Promise<void> {
  await page.locator('#settings').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'settings');
  await page.locator(`#settings-lang-${locale}`).click();
  await expect(page.locator(`#settings-lang-${locale}`)).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#settings-back').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

/** Visible fraction of the menu art under object-fit: cover with object-position. */
type ArtWindow = { left: number; top: number; right: number; bottom: number };
type Point = { x: number; y: number };
const artWindow = (page: Page): Promise<ArtWindow> =>
  page.locator('.game-menu-art').evaluate((element) => {
    const img = element as HTMLImageElement;
    const box = img.getBoundingClientRect();
    const scaledWidth = img.naturalWidth * Math.max(box.width / img.naturalWidth, box.height / img.naturalHeight);
    const scaledHeight = img.naturalHeight * Math.max(box.width / img.naturalWidth, box.height / img.naturalHeight);
    const [x, y] = getComputedStyle(img).objectPosition.split(' ').map(parseFloat);
    const left = (scaledWidth - box.width) * x / 100 / scaledWidth;
    const top = (scaledHeight - box.height) * y / 100 / scaledHeight;
    return { left, top, right: left + box.width / scaledWidth, bottom: top + box.height / scaledHeight };
  });
const inWindow = (window: ArtWindow, point: Point): boolean =>
  point.x >= window.left && point.x <= window.right && point.y >= window.top && point.y <= window.bottom;
const overlaps = (
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test('the title screen opens with «Начать игру» selected and arrows move that selection', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  await toMenu(page);
  await expect(page.locator('#new-game')).toBeFocused();
  await expect.poll(() => markerOpacity(page, 'new-game')).toBe('1');
  await expect.poll(() => markerOpacity(page, 'versus')).toBe('0');

  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#versus')).toBeFocused();
  await expect.poll(() => markerOpacity(page, 'versus')).toBe('1');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#practice')).toBeFocused();
  await expect.poll(() => markerOpacity(page, 'practice')).toBe('1');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#backstory')).toBeFocused();
  await expect.poll(() => markerOpacity(page, 'backstory')).toBe('1');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#dev-tools')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#settings')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#game-fullscreen')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#new-game')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('#game-fullscreen')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('#settings')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('#dev-tools')).toBeFocused();

  // Synthetic repeats right after a real press stay inside the repeat delay.
  await page.dispatchEvent('#dev-tools', 'keydown', { key: 'ArrowUp', repeat: true });
  await page.dispatchEvent('#dev-tools', 'keydown', { key: 'ArrowUp', repeat: true });
  await expect(page.locator('#dev-tools')).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollTop)).toBe(0);
});

test('PvP sits right after «Новая игра»: one step down focuses it and Enter opens the select', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  await toMenu(page);
  const order = await page.locator('.game-menu-actions > *')
    .evaluateAll(elements => elements.map(element => element.id));
  expect(order).toEqual(['new-game', 'versus', 'practice', 'backstory', 'dev-tools', 'settings']);

  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#versus')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(body(page)).toHaveAttribute('data-screen', 'versus-select');
  await page.keyboard.press('Escape');
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#versus')).toBeFocused();
});

test('Enter confirms exactly once and a DEV round-trip refocuses the DEV item', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  await toMenu(page);
  // A held Enter (synthetic repeat) must not fire the default action.
  await page.dispatchEvent('#new-game', 'keydown', { key: 'Enter', repeat: true });
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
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
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('#new-game')).toBeFocused();
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  const token = Number(await body(page).getAttribute('data-token'));
  await page.waitForTimeout(300);
  expect(Number(await body(page).getAttribute('data-token'))).toBe(token);
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'prologue');
});

test('the mouse and the DEV submenu agree with the visible selection', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop mouse route');
  await toMenu(page);
  await page.locator('#backstory').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(body(page)).toHaveAttribute('data-context', 'backstory');

  await toMenu(page);
  await page.locator('#dev-tools').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'dev');
  await page.locator('#dev-back').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#dev-tools')).toBeFocused();
  await expect.poll(() => markerOpacity(page, 'dev-tools')).toBe('1');
});

test('the title screen has no permanent key legend or repeated caption', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop hint text');
  await toMenu(page);
  await expect(padStatus(page)).toHaveText('');
  await expect(page.locator('.game-menu .eyebrow')).toHaveCount(0);
  await expect(page.locator('#practice .game-menu-item-note')).toHaveCount(0);
  await expect(page.locator('.game-menu')).not.toContainText('СТРЕЛКИ');
  await expect(page.locator('.game-menu')).not.toContainText('МОСКВА. ДО ТУРНИРА');
  await switchLanguage(page, 'en');
  await expect(page.locator('#new-game')).toHaveText('New game');
  await expect(padStatus(page)).toHaveText('');
  await expect(page.locator('.game-menu')).not.toContainText('ARROWS');
  await switchLanguage(page, 'ru');
  await expect(padStatus(page)).toHaveText('');
});

test('the title screen keeps the wordmark and every item visible in both languages', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop compositions');
  // 683×384 is a 1366×768 browser at 200% zoom.
  for (const [width, height] of [[1600, 900], [1920, 1080], [1366, 768], [768, 1024], [390, 844], [844, 390], [320, 568], [683, 384]] as const) {
    await page.setViewportSize({ width, height });
    await toMenu(page);
    await expect(page.locator('#practice')).toBeVisible();
    await expect(page.locator('#dev-tools')).toBeVisible();
    await expect(page.locator('#dev-tools')).toHaveText('Мастерская');
    await expect(page.locator('#settings')).toBeVisible();
    await expect(page.locator('#versus')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
    const last = await page.locator('#settings').boundingBox();
    expect(last).not.toBeNull();
    expect(last!.y + last!.height).toBeLessThanOrEqual(height);
    await page.locator('.game-menu').screenshot({ path: info.outputPath(`menu-ru-${width}x${height}.png`) });
    await switchLanguage(page, 'en');
    await expect(page.locator('#new-game')).toHaveText('New game');
    await expect(page.locator('#practice')).toHaveText('Practice');
    await expect(page.locator('#dev-tools')).toHaveText('Workshop');
    await page.locator('.game-menu').screenshot({ path: info.outputPath(`menu-en-${width}x${height}.png`) });
    await switchLanguage(page, 'ru');
    await expect(page.locator('#new-game')).toHaveText('Начать игру');
  }
});

test('the menu crop keeps the hero in frame and the layers stay apart', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop viewport matrix');
  const eyes = { x: .744, y: .354 };
  const knuckles = { x: .544, y: .62 };
  await toMenu(page);
  await expect(page.locator('.game-menu-art')).toHaveAttribute('src', /\/art\/boxer-cover\.jpg$/);
  await expect.poll(() => page.locator('.game-menu-art').evaluate(element => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  for (const [width, height] of [
    [1366, 768], [1920, 1080], [844, 390], [390, 844], [320, 568], [568, 320], [768, 1024], [683, 384],
  ] as const) {
    await page.setViewportSize({ width, height });
    const where = `${width}x${height}`;
    const window = await artWindow(page);
    expect(inWindow(window, eyes), `${where}: the eyes stay in the crop`).toBe(true);
    expect(inWindow(window, knuckles), `${where}: the fist stays in the crop`).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const quick = await page.locator('#game-fullscreen').boundingBox();
    expect(quick).not.toBeNull();
    const picture = (await page.locator('.game-menu-art').boundingBox())!;
    const title = (await page.locator('.game-menu-title').boundingBox())!;
    for (const point of [eyes, knuckles]) {
      const x = picture.x + (point.x - window.left) * picture.width / (window.right - window.left);
      const y = picture.y + (point.y - window.top) * picture.height / (window.bottom - window.top);
      expect(overlaps(title, { x, y, width: 1, height: 1 }), `${where}: title clear of hero`).toBe(false);
      expect(await page.evaluate(([px, py]) => !document.elementFromPoint(px!, py!)?.closest('button, a'), [x, y])).toBe(true);
    }
    const layers = [page.locator('.game-menu-title'), ...['new-game', 'backstory', 'dev-tools', 'versus'].map(id => page.locator(`#${id}`))];
    for (const layer of layers) {
      const box = await layer.boundingBox();
      expect(box, `${where}: ${layer}`).not.toBeNull();
      expect(overlaps(box!, quick!), `${where}: the menu clears the fullscreen control`).toBe(false);
    }
    expect(await page.locator('#game-system').count()).toBe(0);
  }
});

test('story and quick match explain their destinations before activation and after a save', async ({ page }) => {
  await toMenu(page);
  const hint = async (id: string, text: string) => {
    const item = page.locator('#' + id);
    await expect(item).toHaveAccessibleDescription(text);
    expect(await item.evaluate(el => getComputedStyle(el, '::after').content)).toContain(text);
  };
  await hint('new-game', 'Сюжет · 7 боёв');
  await hint('versus', 'Вдвоём или против ИИ');
  await switchLanguage(page, 'en');
  await hint('new-game', 'Story · 7 fights');
  await hint('versus', 'Play a friend or the CPU');
  await page.evaluate(({ key, value }) => localStorage.setItem(key, value), {
    key: campaignStorageKey, value: encodeCampaign('precinct'),
  });
  await page.reload();
  await expect(page.locator('#continue')).toBeFocused();
  await hint('new-game', 'Restart the story');
  await switchLanguage(page, 'ru');
  await hint('new-game', 'Сюжет с начала');
  await page.locator('#new-game').click();
  await expect(page.locator('#cancel-new-game')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#new-game')).toBeFocused();
  await expect(page.locator('#continue')).toHaveText('Продолжить Участковый');
});

test('saved menu clears fullscreen on rotation and scrolls the focused row into view at 200% text', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch and narrow viewports');
  await toMenu(page);
  await page.evaluate(({ key, value }) => localStorage.setItem(key, value), {
    key: campaignStorageKey, value: encodeCampaign('precinct'),
  });
  await page.reload();
  await expect(page.locator('#continue')).toBeFocused();
  await page.evaluate(() => document.fonts.ready);
  const covered = (selector: string) => page.locator(selector).evaluateAll(items => items.filter(item => {
    const r = item.getBoundingClientRect();
    return r.width < 44 || r.height < 44 || item.scrollWidth > item.clientWidth ||
      [r.left + 2, r.right - 2].some(x => [r.top + 2, r.bottom - 2].some(y => !item.contains(document.elementFromPoint(x, y))));
  }).map(item => item.id));
  const buttons = '.game-menu-item, #game-fullscreen';
  await expect(page.locator(buttons)).toHaveCount(8);
  for (const [width, height] of [[390, 844], [844, 390], [568, 320], [320, 568]]) {
    await page.setViewportSize({ width, height });
    expect(await covered(buttons), `${width}×${height}`).toEqual([]);
  }
  await page.tap('#versus');
  await page.tap('#versus-exit');
  await expect(page.locator('#versus')).toBeFocused();
  await page.addStyleTag({ content: 'html { font-size: 200% }' });
  for (const id of ['practice', 'backstory', 'dev-tools', 'settings', 'game-fullscreen', 'continue']) {
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('#' + id)).toBeFocused();
    expect(await covered('#' + id)).toEqual([]);
  }
  await page.tap('#continue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'precinct');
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
  await expect(padStatus(page)).toHaveText('');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
  await page.locator('.game-menu').screenshot({ path: info.outputPath('menu-ru-390x844.png') });
  const quick = await page.locator('#game-fullscreen').boundingBox();
  expect(quick).not.toBeNull();
  expect(quick!.width).toBeGreaterThanOrEqual(44);
  expect(quick!.height).toBeGreaterThanOrEqual(44);
  await expect(page.locator('#game-system')).toHaveCount(0);
  await expect(page.locator('#game-sound')).toHaveCount(0);

  await page.tap('#settings');
  await expect(body(page)).toHaveAttribute('data-screen', 'settings');
  for (const id of ['settings-sound', 'settings-lang-ru', 'settings-lang-en', 'settings-fullscreen']) {
    const target = await page.locator(`#${id}`).boundingBox();
    expect(target).not.toBeNull();
    expect(target!.width).toBeGreaterThanOrEqual(44);
    expect(target!.height).toBeGreaterThanOrEqual(44);
  }
  await page.tap('#settings-sound');
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  await page.tap('#settings-sound');
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'true');
  await page.tap('#settings-lang-en');
  await expect(page.locator('#settings-tab-game')).toHaveText('GAME');
  await page.tap('#settings-back');
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#new-game')).toHaveText('New game');
  await page.tap('#settings');
  await page.tap('#settings-lang-ru');
  await page.tap('#settings-back');
  await expect(page.locator('#new-game')).toHaveText('Начать игру');
  await page.tap('#dev-tools');
  await expect(body(page)).toHaveAttribute('data-screen', 'dev');
  await page.tap('#dev-back');
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
});
