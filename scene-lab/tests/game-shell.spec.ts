import { expect, test, type Page } from '@playwright/test';
import { scenes } from '../src/scenes.ts';
import { harness } from '../browser-harness.ts';

const origin = harness.previewBase;
const gameUrl = `${origin}/game.html`;
const duration = (id: string) => scenes.find((scene) => scene.id === id)!.duration;
const body = (page: Page) => page.locator('body');
const cutscene = (page: Page) => page.locator('#game-scene');
const arena = (page: Page) => page.locator('#arena');

async function openGame(page: Page): Promise<void> {
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(gameUrl);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
}

async function toMenu(page: Page): Promise<void> {
  await openGame(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

async function expectViewportBox(page: Page, selector: string): Promise<void> {
  const viewport = page.viewportSize()!;
  const box = await page.locator(selector).boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeCloseTo(0, 0);
  expect(box!.y).toBeCloseTo(0, 0);
  expect(box!.width).toBeCloseTo(viewport.width, 0);
  expect(box!.height).toBeCloseTo(viewport.height, 0);
}

async function expectNoPageScroll(page: Page): Promise<void> {
  const scroll = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    height: document.documentElement.scrollHeight,
    viewportWidth: innerWidth,
    viewportHeight: innerHeight,
  }));
  expect(scroll.width).toBeLessThanOrEqual(scroll.viewportWidth);
  expect(scroll.height).toBeLessThanOrEqual(scroll.viewportHeight);
}

/** The system sticker and every chip stay inside the viewport with 44px targets and clear of protected actions. */
async function expectSystemGroup(page: Page, protectedSelectors: string[]): Promise<void> {
  const viewport = page.viewportSize()!;
  const panel = await page.locator('#game-system').boundingBox();
  expect(panel).not.toBeNull();
  expect(panel!.x).toBeGreaterThanOrEqual(0);
  expect(panel!.y).toBeGreaterThanOrEqual(0);
  expect(panel!.x + panel!.width).toBeLessThanOrEqual(viewport.width);
  expect(panel!.y + panel!.height).toBeLessThanOrEqual(viewport.height);
  expect(panel!.x + panel!.width / 2).toBeCloseTo(viewport.width / 2, 0);
  const dock = await page.locator('#game-dock').boundingBox();
  expect(dock!.x).toBeCloseTo(0, 0);
  expect(dock!.y + dock!.height).toBeCloseTo(viewport.height, 0);

  const buttons = page.locator('#game-system button');
  const count = await buttons.count();
  expect(count).toBe(4);
  for (let index = 0; index < count; index++) {
    const box = await buttons.nth(index).boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }

  for (const selector of protectedSelectors) {
    const target = page.locator(selector).first();
    if (!(await target.count()) || !(await target.isVisible())) continue;
    const box = await target.boundingBox();
    if (!box) continue;
    const overlapX = Math.min(panel!.x + panel!.width, box.x + box.width) - Math.max(panel!.x, box.x);
    const overlapY = Math.min(panel!.y + panel!.height, box.y + box.height) - Math.max(panel!.y, box.y);
    expect(overlapX > 1 && overlapY > 1, `${selector} must not overlap the system controls`).toBe(false);
  }
  await expectNoPageScroll(page);
}

test('the shell owns the viewport at wide, landscape, portrait and 320px sizes', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewport matrix');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await openGame(page);
  await expect(page.locator('#game-system')).toBeVisible();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1366, height: 768 },
    { width: 844, height: 390 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 320, height: 568 },
    { width: 683, height: 384 },
  ]) {
    await page.setViewportSize(viewport);
    await expectViewportBox(page, '#game-root');
    await expectViewportBox(page, '#game-menu, .game-menu');
    await expectNoPageScroll(page);
    const panel = await page.locator('#game-system').boundingBox();
    expect(panel!.x).toBeGreaterThanOrEqual(0);
    expect(panel!.y).toBeGreaterThanOrEqual(0);
    expect(panel!.x + panel!.width).toBeLessThanOrEqual(viewport.width);
    expect(panel!.y + panel!.height).toBeLessThanOrEqual(viewport.height);
    if (viewport.width === 1440 || viewport.width === 390) {
      await page.locator('#game-root').screenshot({ path: info.outputPath(`menu-${viewport.width}x${viewport.height}.png`) });
    }
  }

  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await page.locator('#skip-intro').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(3000);
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1366, height: 768 },
    { width: 844, height: 390 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 320, height: 568 },
    { width: 683, height: 384 },
  ]) {
    await page.setViewportSize(viewport);
    await expectViewportBox(page, '#game-root');
    await expectNoPageScroll(page);
    const stage = await page.locator('#stage').boundingBox();
    expect(stage!.width / stage!.height).toBeCloseTo(4 / 3, 1);
    expect(stage!.x).toBeGreaterThanOrEqual(0);
    expect(stage!.y).toBeGreaterThanOrEqual(0);
    expect(stage!.x + stage!.width).toBeLessThanOrEqual(viewport.width);
    expect(stage!.y + stage!.height).toBeLessThanOrEqual(viewport.height);
    const caption = await page.locator('#subtitle').boundingBox();
    expect(caption!.y).toBeGreaterThanOrEqual(stage!.y);
    expect(caption!.y + caption!.height).toBeLessThanOrEqual(stage!.y + stage!.height);
    if (viewport.width === 1440 || viewport.width === 390) {
      await page.locator('#game-root').screenshot({ path: info.outputPath(`cutscene-${viewport.width}x${viewport.height}.png`) });
    }
  }

  await page.clock.runFor(duration('prologue') + 500);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('worker') + 500);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  const fightToken = await body(page).getAttribute('data-token');
  const fightHp = await page.locator('#player-hp').textContent();
  const fightTimer = await page.locator('#timer').textContent();
  await page.evaluate(() => { document.querySelector<HTMLElement>('#arena')!.dataset.marker = 'kept'; });
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1366, height: 768 },
    { width: 844, height: 390 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 320, height: 568 },
    { width: 683, height: 384 },
  ]) {
    await page.setViewportSize(viewport);
    await expectViewportBox(page, '#game-root');
    await expectNoPageScroll(page);
    expect(await body(page).getAttribute('data-token')).toBe(fightToken);
    expect(await arena(page).getAttribute('data-marker')).toBe('kept');
    expect(await arena(page).getAttribute('data-phase')).toBe('fighting');
    expect(await page.locator('#player-hp').textContent()).toBe(fightHp);
    expect(await page.locator('#timer').textContent()).toBe(fightTimer);
    const shell = await page.locator('.arena-shell').boundingBox();
    const ratio = viewport.width <= 600 ? 16 / 10 : 16 / 9;
    expect(shell!.width / shell!.height).toBeCloseTo(ratio, 1);
    expect(shell!.x).toBeGreaterThanOrEqual(0);
    expect(shell!.y).toBeGreaterThanOrEqual(0);
    expect(shell!.x + shell!.width).toBeLessThanOrEqual(viewport.width);
    if (viewport.width === 1440 || viewport.width === 390) {
      await page.locator('#game-root').screenshot({ path: info.outputPath(`fight-${viewport.width}x${viewport.height}.png`) });
    }
  }
  expect(errors).toEqual([]);
});

test('system controls are in the game shell on menu screens and out of the scene and fight', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop shell');
  test.setTimeout(120_000);
  await openGame(page);
  await expect(page.locator('#game-system')).toBeVisible();
  await expect(page.locator('#game-sound')).toBeVisible();
  await expect(page.locator('#game-fullscreen')).toBeVisible();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');

  await page.locator('#new-game').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'intro');
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await page.locator('#skip-intro').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await expect(page.locator('#game-system')).toHaveCount(0);
  await expect(page.locator('#game-pad-status')).toHaveCount(0);

  await page.clock.runFor(duration('prologue') + 500);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('worker') + 500);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#game-system')).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('#game-system')).toBeVisible();
  await expect(page.locator('#game-sound')).toBeVisible();
  await expect(page.locator('#lang-en')).toBeVisible();
  await page.locator('#game-sound').click();
  await expect(page.locator('#game-sound')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#game-system')).toHaveCount(0);
});

test('system actions stay a compact 44px group clear of intro, menu and pause actions', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewport matrix');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const viewports = [
    { width: 1600, height: 900 },
    { width: 768, height: 1024 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 320, height: 568 },
    { width: 683, height: 384 },
  ];

  await openGame(page);
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await expectSystemGroup(page, ['.game-menu-title', '.game-menu-actions', '#game-pad-status']);
    await expect(page.locator('#lang-ru')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#lang-en').click();
    await expect(page.locator('#lang-en')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#lang-ru')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#game-sound-state')).toHaveText('ON');
    await expect(page.locator('#game-sound')).toHaveAttribute('aria-label', 'Sound: ON');
    await expect(body(page)).toHaveAttribute('data-screen', 'menu');
    await page.locator('#lang-ru').click();
    await expect(page.locator('#game-sound-state')).toHaveText('ВКЛ');
    await expect(page.locator('#game-sound')).toHaveAttribute('aria-label', 'Звук: ВКЛ');
    await page.locator('#game-sound').click();
    await expect(page.locator('#game-sound-state')).toHaveText('ВЫКЛ');
    await expect(page.locator('#game-sound')).toHaveAttribute('aria-pressed', 'false');
    await page.locator('#game-sound').click();
    await expect(page.locator('#game-sound-state')).toHaveText('ВКЛ');
  }

  await page.locator('#backstory').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await expect(page.locator('#game-system')).toBeVisible();
    await expectSystemGroup(page, ['#skip-intro', '#cutscene-next', '.cutscene-frame']);
    await expect(page.locator('#lang-ru')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#lang-en').click();
    await expect(page.locator('#lang-en')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#lang-ru')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#game-sound-state')).toHaveText('ON');
    await expect(body(page)).toHaveAttribute('data-screen', 'intro');
    await page.locator('#lang-ru').click();
    await expect(page.locator('#game-sound-state')).toHaveText('ВКЛ');
  }

  await page.locator('#skip-intro').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#new-game').focus();
  for (let index = 0; index < 5; index++) await page.keyboard.press('Tab');
  await expect(page.locator('#lang-ru')).toBeFocused();
  const focusRing = await page.locator('#lang-ru').evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      style: style.outlineStyle,
      width: style.outlineWidth,
      color: style.outlineColor,
      selected: getComputedStyle(element, '::before').content,
      unselected: getComputedStyle(document.querySelector('#lang-en')!, '::before').content,
    };
  });
  expect(focusRing).toEqual({
    style: 'solid',
    width: '2px',
    color: 'rgb(255, 244, 220)',
    selected: '"✓"',
    unselected: 'none',
  });
  // Moving focus to the other language must not change the selected value.
  await page.keyboard.press('Tab');
  await expect(page.locator('#lang-en')).toBeFocused();
  await expect(page.locator('#lang-ru')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#lang-en')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#lang-ru')).toHaveCSS('background-color', 'rgb(239, 189, 124)');

  await page.setViewportSize({ width: 1600, height: 900 });
  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await page.locator('#skip-intro').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('prologue') + 500);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('worker') + 500);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await page.keyboard.press('Escape');
    await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
    await expectSystemGroup(page, ['#pause-card', '#resume', '#pause-guide', '.toolbar', '#guard-state', '.direction-controls', '.attack-controls']);
    await page.locator('#game-sound').click();
    await expect(page.locator('#game-sound')).toHaveAttribute('aria-pressed', 'false');
    await page.locator('#game-sound').click();
    await expect(page.locator('#game-sound')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#pause-guide').click();
    await expect(page.locator('#guide-card')).toBeVisible();
    await expect(page.locator('#game-system')).toBeHidden();
    await page.locator('#guide-back').click();
    await expect(page.locator('#game-system')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  }
  expect(errors).toEqual([]);
});

test('native fullscreen covers the persistent root, survives story transitions and a rotation, and syncs a system exit', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop fullscreen');
  test.setTimeout(120_000);
  await openGame(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await page.locator('#game-fullscreen').click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('game-root');
  await expect(page.locator('#game-fullscreen')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#game-display-state')).toHaveText('ПОЛНЫЙ');
  await expect(page.locator('#game-fullscreen')).toHaveAttribute('aria-label', 'Выйти из полного экрана');

  // A system exit is mirrored by the control while the shell is on screen.
  await page.evaluate(() => document.exitFullscreen());
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
  await expect(page.locator('#game-fullscreen')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#game-display-state')).toHaveText('ОКНО');
  await expect(page.locator('#game-fullscreen')).toHaveAttribute('aria-label', 'Полный экран');

  await page.locator('#game-fullscreen').click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('game-root');
  const token = await body(page).getAttribute('data-token');
  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await page.locator('#skip-intro').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('game-root');
  const storyToken = await body(page).getAttribute('data-token');
  expect(storyToken).not.toBe(token);
  await page.evaluate(() => { document.querySelector<HTMLElement>('#stage')!.dataset.marker = 'kept'; });

  for (const viewport of [{ width: 844, height: 390 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('game-root');
    await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
    expect(await body(page).getAttribute('data-token')).toBe(storyToken);
    expect(await page.locator('#stage').getAttribute('data-marker')).toBe('kept');
    await expectViewportBox(page, '#game-root');
  }

  await page.evaluate(() => document.exitFullscreen());
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  expect(await body(page).getAttribute('data-token')).toBe(storyToken);
  expect(await page.locator('#stage').getAttribute('data-marker')).toBe('kept');
});

test('a pending fullscreen request is never duplicated', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop fullscreen');
  await page.addInitScript(() => {
    const browser = window as unknown as Window & { fullscreenRequests: number; finishFullscreen: () => void };
    browser.fullscreenRequests = 0;
    Element.prototype.requestFullscreen = () => {
      browser.fullscreenRequests++;
      return new Promise<void>((resolve) => { browser.finishFullscreen = resolve; });
    };
  });
  await toMenu(page);
  await page.locator('#game-fullscreen').click();
  await expect(page.locator('#game-fullscreen')).toHaveAttribute('aria-busy', 'true');
  await page.locator('#game-fullscreen').click();
  expect(await page.evaluate(() => (window as unknown as { fullscreenRequests: number }).fullscreenRequests)).toBe(1);
  await page.evaluate(() => (window as unknown as { finishFullscreen: () => void }).finishFullscreen());
  await expect(page.locator('#game-fullscreen')).not.toHaveAttribute('aria-busy', 'true');
  await page.locator('#game-fullscreen').click();
  expect(await page.evaluate(() => (window as unknown as { fullscreenRequests: number }).fullscreenRequests)).toBe(2);
});

for (const api of ['missing', 'rejected'] as const) {
  test(`${api} fullscreen keeps the viewport shell fully playable`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'desktop fullscreen');
    test.setTimeout(60_000);
    await page.addInitScript((mode) => {
      Object.defineProperty(Element.prototype, 'requestFullscreen', {
        configurable: true,
        value: mode === 'missing' ? undefined : () => Promise.reject(new Error('Unavailable')),
      });
    }, api);
    await toMenu(page);
    if (api === 'missing') {
      await expect(page.locator('#game-fullscreen')).toHaveCount(0);
    } else {
      await page.locator('#game-fullscreen').click();
      await expect(page.locator('#game-fullscreen')).toHaveAttribute('aria-pressed', 'false');
      await expect(page.locator('#game-system .game-system-error')).toHaveText('Полный экран недоступен в этом браузере.');
      expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
      for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 320, height: 568 }]) {
        await page.setViewportSize(viewport);
        await expectSystemGroup(page, ['#new-game', '#game-pad-status']);
      }
      await page.setViewportSize({ width: 1280, height: 720 });
    }
    await expectViewportBox(page, '#game-root');
    await expectNoPageScroll(page);
    await page.locator('#new-game').click();
    await expect(body(page)).toHaveAttribute('data-context', 'new-game');
    await page.locator('#skip-intro').click();
    await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
    await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
    await expect(page.locator('#game-scene')).toHaveAttribute('data-playing', 'true');
  });
}
