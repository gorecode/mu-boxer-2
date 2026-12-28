import { skipIntro } from './cutscene-input.ts';
import { expect, test, type Page } from '@playwright/test';
import { scenes } from '../src/scenes.ts';
import { harness } from '../browser-harness.ts';
import { installPad, press } from './gamepad-helpers.ts';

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

async function expectMenuFill(page: Page): Promise<void> {
  const viewport = page.viewportSize()!;
  const menu = await page.locator('.game-menu').boundingBox();
  const hint = await page.locator('#game-pad-status').boundingBox();
  expect(menu).not.toBeNull();
  expect(menu!.x).toBeCloseTo(0, 0);
  expect(menu!.y).toBeCloseTo(0, 0);
  expect(menu!.width).toBeCloseTo(viewport.width, 0);
  expect(menu!.y + menu!.height).toBeCloseTo(hint ? hint.y : viewport.height, 0);
}

/** The old system panel is gone; the corner fullscreen pictogram is the only quick shell control. */
async function expectQuickSystem(page: Page, protectedSelectors: string[]): Promise<void> {
  const viewport = page.viewportSize()!;
  await expect(page.locator('#game-system')).toHaveCount(0);
  await expect(page.locator('#game-dock')).toHaveCount(0);
  await expect(page.locator('#game-sound')).toHaveCount(0);
  await expect(page.locator('#lang-ru')).toHaveCount(0);
  await expect(page.locator('#lang-en')).toHaveCount(0);
  const button = page.locator('#game-fullscreen');
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
  expect(viewport.width - (box!.x + box!.width)).toBeLessThanOrEqual(24);
  expect(viewport.height - (box!.y + box!.height)).toBeLessThanOrEqual(24);
  const icon = await page.locator('#game-fullscreen svg').boundingBox();
  expect(icon).not.toBeNull();
  expect(icon!.width).toBeGreaterThanOrEqual(20);
  expect(icon!.width).toBeLessThanOrEqual(24);

  for (const selector of protectedSelectors) {
    const targets = page.locator(selector);
    const count = await targets.count();
    for (let index = 0; index < count; index++) {
      const target = targets.nth(index);
      if (!(await target.isVisible())) continue;
      const targetBox = await target.boundingBox();
      if (!targetBox) continue;
      const overlapX = Math.min(box!.x + box!.width, targetBox.x + targetBox.width) - Math.max(box!.x, targetBox.x);
      const overlapY = Math.min(box!.y + box!.height, targetBox.y + targetBox.height) - Math.max(box!.y, targetBox.y);
      expect(overlapX > 1 && overlapY > 1, `${selector} must not overlap the fullscreen control`).toBe(false);
    }
  }

  const hint = page.locator('#game-pad-status');
  if (await hint.count()) {
    const hintBox = await hint.boundingBox();
    if (hintBox) {
      const padding = await hint.evaluate(element => Number.parseFloat(getComputedStyle(element).paddingRight));
      expect(padding).toBeGreaterThanOrEqual(48);
    }
  }
  await expectNoPageScroll(page);
}

async function expectStartup(page: Page) {
  const panel = page.locator('#game-startup');
  await expect(panel.getByRole('heading', { name: 'МЕСТЬ БОКСЁРА II' })).toBeVisible();
  await expect(panel.getByRole('status')).toHaveText('Загрузка игры… Loading…');
  await expect(panel.locator('[lang="en"]')).toHaveText(['Loading…', 'Reload']);
  const retry = panel.getByRole('link', { name: 'Перезагрузить / Reload' });
  await expect(retry).toHaveAttribute('href', '');
  await expect(retry).toBeInViewport({ ratio: 1 });
  await expect(page.locator('#new-game')).toHaveCount(0);
  return retry;
}

test('a failed initial script still leaves a native retry on both game entries', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 568 });
  for (const entry of ['index.html', 'game.html']) {
    const url = `${origin}/${entry}?renderScale=0.25`;
    await page.route('**/assets/*.js', route => route.abort());
    await page.goto(url);
    const retry = await expectStartup(page);
    await page.unroute('**/assets/*.js');
    if (info.project.name === 'mobile') await retry.tap();
    else {
      await page.keyboard.press('Tab');
      await expect(retry).toBeFocused();
      await page.keyboard.press('Enter');
    }
    await expect(page.locator('#new-game')).toBeFocused();
    await expect(page.locator('#game-startup')).toHaveCount(0);
    expect(page.url()).toBe(url);
  }
});

test('startup reflows while the module is pending and hands focus to Continue', async ({ page }, info) => {
  const entry = info.project.name === 'mobile' ? 'game.html' : 'index.html';
  const url = `${origin}/${entry}?renderScale=0.25`;
  const save = JSON.stringify({ version: 1, stage: 'bandit' });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/assets/main-*.js', async route => { await gate; await route.continue(); });
  try {
    await page.goto(url, { waitUntil: 'commit' });
    const retry = await expectStartup(page);
    await page.evaluate(value => localStorage.setItem('mu-boxer.campaign', value), save);
    await page.keyboard.press('Tab');
    await expect(retry).toBeFocused();
    for (const scale of [100, 200]) {
      await page.locator('html').evaluate((node, size) => { node.style.fontSize = size + '%'; }, scale);
      for (const [width, height] of [[390, 844], [568, 320], [320, 568], [1366, 768]]) {
        await page.setViewportSize({ width, height });
        const layout = await retry.evaluate(link => {
          const panel = link.parentElement!;
          const title = panel.querySelector('h1')!.getBoundingClientRect();
          const status = panel.querySelector('p')!.getBoundingClientRect();
          const box = link.getBoundingClientRect();
          return {
            fits: panel.scrollWidth <= panel.clientWidth && panel.scrollHeight <= panel.clientHeight
              && title.x >= 0 && title.right <= innerWidth && title.y >= 0 && box.bottom <= innerHeight,
            separate: title.bottom < status.top && status.bottom < box.top,
            focus: getComputedStyle(link).outlineStyle !== 'none',
            target: box.width >= 44 && box.height >= 44
              && link.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
          };
        });
        expect(layout, `${width}×${height} at ${scale}%`).toEqual({ fits: true, separate: true, focus: true, target: true });
      }
    }
    await page.locator('html').evaluate(node => node.style.removeProperty('font-size'));
    await expect(retry).toBeFocused();
  } finally {
    release();
  }
  await expect(page.locator('#continue')).toBeFocused();
  await expect(page.locator('#game-startup')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('mu-boxer.campaign'))).toBe(save);
  expect(page.url()).toBe(url);
});

test('the shell owns the viewport at wide, landscape, portrait and 320px sizes', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewport matrix');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));

  await openGame(page);
  await expect(page.locator('#game-fullscreen')).toBeVisible();
  await expect(page.locator('#game-system')).toHaveCount(0);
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
    await expectMenuFill(page);
    await expectQuickSystem(page, ['.game-menu-title', '.game-menu-actions']);
    if (viewport.width === 1440 || viewport.width === 390) {
      await page.locator('#game-root').screenshot({ path: info.outputPath(`menu-${viewport.width}x${viewport.height}.png`) });
    }
  }

  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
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
    await expect(page.locator('#game-fullscreen')).toHaveCount(0);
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
    await expect(page.locator('#game-fullscreen')).toHaveCount(0);
    expect(await body(page).getAttribute('data-token')).toBe(fightToken);
    expect(await arena(page).getAttribute('data-marker')).toBe('kept');
    expect(await arena(page).getAttribute('data-phase')).toBe('fighting');
    expect(await page.locator('#player-hp').textContent()).toBe(fightHp);
    expect(await page.locator('#timer').textContent()).toBe(fightTimer);
    const shell = await page.locator('.arena-shell').boundingBox();
    expect(shell!.width / shell!.height).toBeCloseTo(16 / 9, 2);
    expect(shell!.x).toBeGreaterThanOrEqual(0);
    expect(shell!.y).toBeGreaterThanOrEqual(0);
    expect(shell!.x + shell!.width).toBeLessThanOrEqual(viewport.width);
    if (viewport.width === 1440 || viewport.width === 390) {
      await page.locator('#game-root').screenshot({ path: info.outputPath(`fight-${viewport.width}x${viewport.height}.png`) });
    }
  }
  expect(errors).toEqual([]);
});

test('the corner fullscreen control follows the shell policy while the old system panel is gone', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop shell');
  test.setTimeout(120_000);
  await openGame(page);
  await expectQuickSystem(page, ['.game-menu-title', '.game-menu-actions']);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');

  // Settings remains the only home for language and sound; its fullscreen row is
  // the in-page control, so the corner icon is not duplicated there.
  await page.locator('#settings').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'settings');
  await expect(page.locator('#settings-sound')).toBeVisible();
  await expect(page.locator('#settings-lang-ru')).toBeVisible();
  await expect(page.locator('#settings-fullscreen')).toBeVisible();
  await expect(page.locator('#game-fullscreen')).toHaveCount(0);
  await page.locator('#settings-back').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#settings')).toBeFocused();

  await page.locator('#new-game').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'intro');
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await expect(page.locator('#game-fullscreen')).toBeVisible();
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await expect(page.locator('#game-fullscreen')).toHaveCount(0);

  await page.clock.runFor(duration('prologue') + 500);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('worker') + 500);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#game-fullscreen')).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expectQuickSystem(page, ['#pause-card', '#resume', '#pause-guide']);
  // The pause card no longer downloads a fight, and fullscreen works without leaving the pause.
  await expect(page.locator('#fight-export')).toHaveCount(0);
  await page.locator('#game-fullscreen').click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('game-root');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.evaluate(() => document.exitFullscreen());
  await expect(page.locator('#game-fullscreen')).toHaveAttribute('aria-pressed', 'false');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#pause-guide').click();
  await expect(page.locator('#guide-card')).toBeVisible();
  await expect(page.locator('#game-fullscreen')).toBeHidden();
  await page.locator('#guide-back').click();
  await expect(page.locator('#game-fullscreen')).toBeVisible();
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#game-fullscreen')).toHaveCount(0);
});

test('the corner fullscreen control stays a 44px target clear of menu, intro and pause actions', async ({ page }, info) => {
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
    await expectMenuFill(page);
    await expectQuickSystem(page, ['.game-menu-title', '.game-menu-actions']);
    await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  }

  // The menu keyboard registry reaches the corner control after the five items.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#new-game').focus();
  for (let index = 0; index < 6; index++) await page.keyboard.press('Tab');
  await expect(page.locator('#game-fullscreen')).toBeFocused();
  const focusRing = await page.locator('#game-fullscreen').evaluate((element) => {
    const style = getComputedStyle(element);
    const tip = getComputedStyle(element, '::after');
    return {
      focusVisible: element.matches(':focus-visible'),
      style: style.outlineStyle,
      width: style.outlineWidth,
      color: style.outlineColor,
      content: tip.content,
    };
  });
  expect(focusRing.focusVisible).toBe(true);
  expect(focusRing.style).toBe('solid');
  expect(focusRing.width).toBe('2px');
  expect(focusRing.color).toBe('rgb(255, 244, 220)');
  expect(focusRing.content).toContain('Полный экран');

  // Space on the focused corner control toggles fullscreen instead of paging the intro.
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.locator('#backstory').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  const cue = await cutscene(page).getAttribute('data-cue');
  await page.locator('#game-fullscreen').focus();
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('game-root');
  await expect(page.locator('#game-fullscreen')).toHaveAttribute('data-expanded', 'true');
  await expect(cutscene(page)).toHaveAttribute('data-cue', cue!);
  await expect(cutscene(page)).toHaveAttribute('data-hold', '');
  await page.evaluate(() => document.exitFullscreen());
  await expect(page.locator('#game-fullscreen')).toHaveAttribute('data-expanded', 'false');
  await expect(cutscene(page)).toHaveAttribute('data-cue', cue!);
  await expect(cutscene(page)).toHaveAttribute('data-hold', '');

  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    await expectQuickSystem(page, ['#stage']);
    await expect(cutscene(page)).toHaveAttribute('data-scene', 'intro');
  }

  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');

  await page.setViewportSize({ width: 1600, height: 900 });
  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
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
    await expectQuickSystem(page, ['#pause-card', '#resume', '#pause-guide', '.toolbar', '#guard-state', '.direction-controls button', '.attack-controls button', '.technique-controls button']);
    await page.locator('#pause-guide').click();
    await expect(page.locator('#guide-card')).toBeVisible();
    await expect(page.locator('#game-fullscreen')).toBeHidden();
    await page.locator('#guide-back').click();
    await expect(page.locator('#game-fullscreen')).toBeVisible();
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
  await expect(page.locator('#game-fullscreen')).toHaveAttribute('data-expanded', 'true');
  await expect(page.locator('#game-fullscreen')).toHaveAttribute('aria-label', 'Выйти из полного экрана');
  await expect(page.locator('#game-fullscreen')).toHaveAttribute('data-tip', 'Выйти из полного экрана');

  // A system exit is mirrored by the control while the shell is on screen.
  await page.evaluate(() => document.exitFullscreen());
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
  await expect(page.locator('#game-fullscreen')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#game-fullscreen')).toHaveAttribute('data-expanded', 'false');
  await expect(page.locator('#game-fullscreen')).toHaveAttribute('aria-label', 'Полный экран');

  await page.locator('#game-fullscreen').click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('game-root');
  const token = await body(page).getAttribute('data-token');
  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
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

test('the gamepad reaches and toggles the corner fullscreen control', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop pad route');
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await installPad(page);
  await page.goto(gameUrl);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await press(page, 0); // selects the controller; the press is consumed
  await expect(page.locator('#new-game')).toBeFocused();
  for (let index = 0; index < 6; index++) await press(page, 13);
  await expect(page.locator('#game-fullscreen')).toBeFocused();

  await press(page, 0);
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.id)).toBe('game-root');
  await expect(page.locator('#game-fullscreen')).toHaveAttribute('aria-pressed', 'true');
  await press(page, 0);
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
  await expect(page.locator('#game-fullscreen')).toHaveAttribute('aria-pressed', 'false');

  await press(page, 12); // up: the menu selection continues from the corner control
  await expect(page.locator('#settings')).toBeFocused();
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
      await expect(page.locator('#game-quick-system')).toHaveCount(0);
      await expect(page.locator('#game-system')).toHaveCount(0);
    } else {
      await page.locator('#game-fullscreen').click();
      await expect(page.locator('#game-fullscreen')).toHaveAttribute('aria-pressed', 'false');
      await expect(page.locator('#game-fullscreen')).toHaveAttribute('data-expanded', 'false');
      await expect(page.locator('#game-quick-system .game-fullscreen-error')).toHaveText('Полный экран недоступен в этом браузере.');
      expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
      for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 320, height: 568 }]) {
        await page.setViewportSize(viewport);
        await expectQuickSystem(page, ['#new-game']);
      }
      await page.setViewportSize({ width: 1280, height: 720 });
    }
    await expectViewportBox(page, '#game-root');
    await expectNoPageScroll(page);
    await page.locator('#new-game').click();
    await expect(body(page)).toHaveAttribute('data-context', 'new-game');
    await skipIntro(page);
    await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
    await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
    await expect(page.locator('#game-scene')).toHaveAttribute('data-playing', 'true');
  });
}
