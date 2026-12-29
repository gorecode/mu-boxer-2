import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { button, installPad, press } from './gamepad-helpers.ts';

// A trusted touch can generate a second, compatibility click after pointerup.
// Mouse emulation or dispatchEvent('pointerup') alone cannot exercise that path.
async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  return {
    async down() {
      const box = (await page.locator('#stage').boundingBox())!;
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...point, id: 1 }] });
      return point;
    },
    up: () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }),
    cancel: () => cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }),
  };
}

test.beforeEach(async ({ page, browserName }, info) => {
  test.skip(info.project.name !== 'mobile' || browserName !== 'chromium', 'Chromium touch input');
  await page.setViewportSize({ width: 844, height: 390 });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
});

async function openGame(page: Page) {
  await page.goto(harness.previewUrl('/game.html'));
  await expect(page.locator('#new-game')).toBeVisible();
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
}

async function openWorker(page: Page) {
  await openGame(page);
  await page.locator('#new-game').tap();
  for (const scene of ['intro', 'prologue']) {
    await expect(page.locator(`#game-scene[data-scene="${scene}"]`)).toHaveAttribute('data-load', 'ready');
    await page.locator('#cutscene-menu-toggle').tap();
    await page.locator('#cutscene-menu-skip').tap();
  }
  await expect(page.locator('#game-scene[data-scene="worker"]')).toHaveAttribute('data-load', 'ready');
}

test('lifting a skip over the newly mounted exit stays in the fight, a fresh tap exits', async ({ page }) => {
  await openWorker(page);
  const touch = await finger(page);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/art/fight/manifest.json', async route => {
    await gate;
    await route.continue().catch(() => {}); // Leaving the fight can abort the request.
  });
  try {
    const point = await touch.down();
    await page.clock.runFor(1040);
    const exit = page.locator('#load-quit');
    await expect(exit).toBeVisible();
    expect(await exit.evaluate((el, { x, y }) => el.contains(document.elementFromPoint(x, y)), point)).toBe(true);
    await touch.up();
    await page.clock.runFor(80);
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
    await exit.tap();
    await expect(page.locator('#continue')).toBeFocused();
    await page.locator('#continue').tap();
    await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'worker');
  } finally {
    release();
  }
});

test('a cancelled hold can be retried and lifting in live combat preserves the first strike', async ({ page }) => {
  await openWorker(page);
  const touch = await finger(page);
  const scene = page.locator('#game-scene');
  const cue = await scene.getAttribute('data-cue');
  await touch.down();
  await page.clock.runFor(550);
  await expect(page.locator('#cutscene-hint')).toBeVisible();
  await touch.cancel();
  await page.clock.runFor(320);
  await expect(scene).toHaveAttribute('data-hold', '');
  expect(await scene.getAttribute('data-cue')).toBe(cue);
  await touch.down();
  await page.clock.runFor(1040);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await touch.up();
  await page.clock.runFor(50);
  await expect(arena).toHaveAttribute('data-player-action', '');
  await page.locator('.touch-controls [data-input="light"]').tap();
  await page.clock.runFor(80);
  await expect(arena).toHaveAttribute('data-player-action', 'jab');
});

test('a pad skip does not consume the next picture tap or the first Space press', async ({ page }) => {
  await installPad(page);
  await openGame(page);
  await press(page, 0); // Select the controller.
  await press(page, 0);
  await expect(page.locator('#game-scene[data-scene="intro"]')).toHaveAttribute('data-load', 'ready');
  await button(page, 0, true);
  await page.clock.runFor(950);
  await button(page, 0, false);
  const scene = page.locator('#game-scene[data-scene="prologue"]');
  await expect(scene).toHaveAttribute('data-load', 'ready');
  await expect(scene).toHaveAttribute('data-cue', 'training');
  await page.locator('#stage').tap();
  await page.clock.runFor(80);
  await expect(scene).toHaveAttribute('data-cue', 'tomorrow');
  await page.keyboard.down('Space');
  await page.clock.runFor(900);
  await page.keyboard.up('Space');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'worker');
});
