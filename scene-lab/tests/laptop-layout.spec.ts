import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * Issue #322: the whole game path keeps its actions reachable at the MacBook
 * Pro 2019 laptop window sizes measured in docs/design/issue-322. Chrome on
 * Linux emulation; the fake clock only advances the CPU match in the result
 * test, while every click and key is a real event.
 */
const origin = harness.previewBase;

/** Measured laptop CSS viewports: 13" (1280×800) and 16" (1536×960) screens,
    standard Chrome windows and the 125%-zoom equivalents. */
const LAPTOPS = [
  { label: '13-window', width: 1280, height: 670 },
  { label: '13-bookmarks', width: 1280, height: 610 },
  { label: '13-fullscreen', width: 1280, height: 800 },
  { label: '16-window', width: 1536, height: 825 },
  { label: '13-zoom-125', width: 1024, height: 536 },
  { label: '16-zoom-125', width: 1229, height: 660 },
] as const;

/** The centre is inside the viewport and hit-testing reaches the element itself. */
async function expectReachable(page: Page, selector: string): Promise<void> {
  const reachable = await page.evaluate((sel) => {
    const element = document.querySelector(sel);
    if (!element) return false;
    const r = element.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return false;
    const hit = document.elementFromPoint(x, y);
    return !!hit && (hit === element || element.contains(hit));
  }, selector);
  expect(reachable, `${selector} must be reachable`).toBe(true);
}

/** Fully on screen, including the right edge, and no horizontal page overflow. */
async function expectOnScreen(page: Page, selector: string): Promise<void> {
  const probe = await page.evaluate((sel) => {
    const element = document.querySelector(sel);
    if (!element) return null;
    const r = element.getBoundingClientRect();
    return {
      top: r.top, bottom: r.bottom, left: r.left, right: r.right,
      innerWidth, innerHeight,
      pageWidth: document.documentElement.scrollWidth,
    };
  }, selector);
  expect(probe, `${selector} exists`).not.toBeNull();
  expect(probe!.top, `${selector} top`).toBeGreaterThanOrEqual(-0.5);
  expect(probe!.bottom, `${selector} bottom`).toBeLessThanOrEqual(probe!.innerHeight + 0.5);
  expect(probe!.left, `${selector} left`).toBeGreaterThanOrEqual(-0.5);
  expect(probe!.right, `${selector} right`).toBeLessThanOrEqual(probe!.innerWidth + 0.5);
  expect(probe!.pageWidth, `${selector} horizontal overflow`).toBeLessThanOrEqual(probe!.innerWidth);
}

/** Reachable the way a player gets there: scrolled into view inside its own
    scrollable card first, then hit-tested. */
async function expectReachableAfterScroll(page: Page, selector: string): Promise<void> {
  await page.locator(selector).scrollIntoViewIfNeeded();
  await expectReachable(page, selector);
}

test('title menu, select, versus fight, pause and settings stay reachable at the laptop sizes', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit laptop viewport matrix');
  test.setTimeout(240_000);
  for (const { label, width, height } of LAPTOPS) {
    await page.setViewportSize({ width, height });
    await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
    await expect(page.locator('#menu')).toBeVisible({ timeout: 30_000 });

    for (const id of ['#new-game', '#practice', '#backstory', '#dev-tools', '#settings', '#versus', '#game-fullscreen']) {
      await expectReachable(page, id);
    }

    await page.locator('#versus').click();
    const select = page.locator('#versus-select');
    await expect(select).toBeVisible();
    await expectReachable(page, '#versus-exit');
    for (const id of ['#versus-mode-two', '#versus-mode-cpu']) await expectReachable(page, id);

    // The mode door closes; the seats open for the human.
    await page.locator('#versus-mode-cpu').click();
    await expect(select).toHaveAttribute('data-mode', 'cpu');
    await expectReachable(page, '#versus-seat-p1');
    // The dock owns the bottom edge: seat cards, ready buttons and the roster
    // keep inside the viewport at every laptop size (the 125%-zoom window was
    // the failing size before the compact block took over 521-560 heights).
    for (const sel of ['.versus-select-seat-p1', '.versus-select-seat-p2', '.versus-select-roster', '.versus-select-card']) {
      await expectOnScreen(page, sel);
    }
    await page.locator('#versus-seat-p1').click();
    await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
    await expectReachable(page, '#versus-ready-p1');
    await page.locator('#versus-ready-p1').click();

    const arena = page.locator('#arena');
    await expect(arena).toHaveAttribute('data-phase', 'fighting', { timeout: 30_000 });
    await expectReachable(page, '#pause');
    await expectOnScreen(page, '.arena-shell');
    const ratio = await page.evaluate(() => {
      const shell = document.querySelector('.arena-shell');
      const r = shell!.getBoundingClientRect();
      return r.width / r.height;
    });
    expect(ratio, `${label} versus arena keeps 16:9`).toBeCloseTo(16 / 9, 1);

    await page.keyboard.press('Escape');
    await expect(page.locator('.pause-card')).toBeVisible();
    for (const id of ['#resume', '#pause-guide', '#versus-devices-toggle', '#versus-settings-toggle', '#versus-quit']) {
      await expectReachableAfterScroll(page, id);
    }

    // The shared settings panel opens over the pause and returns to it.
    await page.locator('#versus-settings-toggle').click();
    await expect(page.locator('#versus-settings-host .game-settings')).toBeVisible();
    await expectReachableAfterScroll(page, '.game-settings-back');
    await page.locator('.game-settings-back').click();
    await expect(page.locator('#resume')).toBeVisible();
    await page.locator('#resume').click();
    await expect(arena).toHaveAttribute('data-phase', 'fighting', { timeout: 30_000 });

    await page.screenshot({ path: info.outputPath(`versus-${label}.png`) });
    await page.goto('about:blank');
  }
});

test('the CPU match result and rematch keep their actions reachable at the constrained laptop sizes', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit laptop viewport matrix');
  test.setTimeout(300_000);
  for (const { label, width, height } of [LAPTOPS[0], LAPTOPS[4]] as const) {
    await page.setViewportSize({ width, height });
    await page.clock.install({ time: new Date('2026-12-06T09:00:00Z') });
    await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
    await page.clock.pauseAt(new Date('2026-12-06T10:00:00Z'));
    await page.locator('#versus').click();
    await expect(page.locator('#versus-select')).toBeVisible();
    await page.locator('#versus-mode-cpu').click();
    await page.locator('#versus-seat-p1').click();
    await page.locator('#versus-ready-p1').click();
    const arena = page.locator('#arena');
    for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
    await page.clock.runFor(3600);
    await expect(arena).toHaveAttribute('data-phase', 'fighting');

    // An idle human seat loses both rounds to the CPU; the match ends.
    const host = page.locator('.versus-fight');
    for (let i = 0; i < 900 && (await arena.getAttribute('data-phase')) === 'fighting'; i++) await page.clock.runFor(250);
    for (let i = 0; i < 700 && (await host.getAttribute('data-versus-phase')) !== 'result'; i++) await page.clock.runFor(250);
    await expect(host).toHaveAttribute('data-versus-phase', 'result');
    await expect(page.locator('#versus-result')).toBeVisible();
    for (const id of ['#versus-rematch', '#versus-reselect', '#versus-result-quit']) {
      await expectReachableAfterScroll(page, id);
    }
    await expectOnScreen(page, '#versus-result-title');
    await page.screenshot({ path: info.outputPath(`result-${label}.png`) });

    await page.locator('#versus-rematch').click();
    for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
    await expect(arena).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });
    await expectReachable(page, '#pause');
    await page.clock.runFor(3600);
    await expect(arena).toHaveAttribute('data-phase', 'fighting');
    await page.goto('about:blank');
  }
});

test('the standalone fight and practice keep their pause exits reachable at the laptop sizes', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit laptop viewport matrix');
  test.setTimeout(240_000);
  const sizes = [LAPTOPS[0], LAPTOPS[1]] as const;
  for (const { label, width, height } of sizes) {
    await page.setViewportSize({ width, height });

    await page.goto(`${origin}/fight.html?renderScale=0.25&lang=ru`);
    await page.waitForSelector('#start:not([disabled])', { timeout: 60_000 });
    await expectReachable(page, '#start');
    await page.locator('#start').click();
    await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 30_000 });
    await expectReachable(page, '#pause');
    await expectOnScreen(page, '.arena-shell');
    await page.keyboard.press('Escape');
    await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
    for (const id of ['#resume', '#pause-guide', '#pause-restart', '#pause-quit']) {
      await expectReachableAfterScroll(page, id);
    }
    await page.screenshot({ path: info.outputPath(`fight-pause-${label}.png`) });

    await page.goto(`${origin}/practice.html?renderScale=0.25&lang=ru`);
    await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 60_000 });
    await expectReachable(page, '#pause');
    await expectOnScreen(page, '.arena-shell');
    await page.keyboard.press('Escape');
    await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
    for (const id of ['#resume', '#pause-restart', '#pause-card [data-practice-exit]']) {
      await expectReachableAfterScroll(page, id);
    }
    await page.screenshot({ path: info.outputPath(`practice-pause-${label}.png`) });
    await page.goto('about:blank');
  }
});

test('the menu survives the windowed-fullscreen-windowed transition at the 13-inch laptop window', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'explicit laptop viewport matrix');
  test.setTimeout(120_000);
  const { width, height } = LAPTOPS[0];
  await page.setViewportSize({ width, height });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await expect(page.locator('#menu')).toBeVisible({ timeout: 30_000 });

  await page.locator('#game-fullscreen').click();
  await page.waitForFunction(() => !!document.fullscreenElement, undefined, { timeout: 15_000 });
  await expect(page.locator('#menu')).toBeVisible();
  for (const id of ['#new-game', '#versus', '#settings']) {
    await expectReachable(page, id);
  }
  await expectOnScreen(page, '.game-menu-actions');
  await page.screenshot({ path: info.outputPath('menu-fullscreen.png') });

  await page.evaluate(() => document.exitFullscreen());
  await page.waitForFunction(() => !document.fullscreenElement, undefined, { timeout: 15_000 });
  await expect(page.locator('#menu')).toBeVisible();
  await expectReachable(page, '#new-game');
  await expectReachable(page, '#game-fullscreen');
  await page.screenshot({ path: info.outputPath('menu-windowed.png') });
});
