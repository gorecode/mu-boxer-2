import { expect, test } from '@playwright/test';
import { arena, button, closeDistance, installPad, num, openTraining, press, selectPad, type PadWindow } from './gamepad-helpers.ts';

test.use({ video: process.env.PAD_VIDEO ? 'on' : 'off' });

test('polled pad input drives the real fight: all attack families, blocking, release windows and no repeats', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop pad mechanics');
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await installPad(page);
  await openTraining(page);
  await selectPad(page);
  await expect(page.locator('#gamepad-state')).toContainText('XBOX');
  await expect(arena(page)).toHaveAttribute('data-pad-family', 'xbox');
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('gamepad-ready.png') });

  await closeDistance(page, 200);
  await press(page, 0);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'jab');
  await page.clock.runFor(300);
  await expect(page.locator('#worker-hp')).toHaveText('231 / 240');

  await closeDistance(page, 200);
  await page.clock.runFor(300);
  await press(page, 0);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'cross');
  await page.clock.runFor(300);

  await closeDistance(page, 200);
  await page.clock.runFor(400);
  await press(page, 2);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'heavy');
  await page.clock.runFor(700);

  await closeDistance(page, 200);
  await button(page, 13, true);
  await press(page, 2);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'upper');
  await button(page, 13, false);
  await page.clock.runFor(1200);

  await closeDistance(page, 200);
  await press(page, 1);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'leadKick');
  await page.clock.runFor(700);
  await closeDistance(page, 200);
  await press(page, 3);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'rearKick');
  await page.clock.runFor(1000);

  await button(page, 4, true);
  await expect(arena(page)).toHaveAttribute('data-player-block', 'high');
  await button(page, 13, true);
  await expect(arena(page)).toHaveAttribute('data-player-block', 'low');
  await button(page, 13, false);
  await button(page, 4, false);
  await page.clock.runFor(200);

  // Forward, forward then heavy: the same command path as the keyboard, through the pad.
  await closeDistance(page, 200);
  await button(page, 15, true);
  await page.clock.runFor(80);
  await button(page, 15, false);
  await page.clock.runFor(80);
  await button(page, 15, true);
  await page.clock.runFor(80);
  await press(page, 2);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'long');
  await button(page, 15, false);
  await page.clock.runFor(700);

  // One press is one attack even across many render frames and simulation substeps,
  // and holding the button does not repeat it.
  await page.locator('#training-health').click();
  await closeDistance(page, 200);
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  await button(page, 0, true);
  await page.clock.runFor(1000);
  await expect(page.locator('#worker-hp')).toHaveText('231 / 240');
  await button(page, 0, false);
  await page.clock.runFor(300);

  await button(page, 9, true);
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.clock.runFor(700);
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await button(page, 9, false);
  await press(page, 13);
  await expect(page.locator('#pause-guide')).toBeFocused();
  await press(page, 13);
  await expect(page.locator('#pause-restart')).toBeFocused();
  await press(page, 12);
  await expect(page.locator('#pause-guide')).toBeFocused();
  await press(page, 12);
  await expect(page.locator('#resume')).toBeFocused();
  await page.locator('#pause-card').screenshot({ path: info.outputPath('gamepad-pause.png') });
  await expect(page.locator('#gamepad-state')).toContainText('XBOX');
  await press(page, 9);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  const video = page.video();
  await page.close();
  if (video) await video.saveAs(info.outputPath('gamepad-special.webm'));
  expect(errors).toEqual([]);
});

test('disconnect pauses and clears input; reconnect needs a new press; keyboard and pad never double a front', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop pad mechanics');
  test.setTimeout(90_000);
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await installPad(page);
  await openTraining(page);
  await selectPad(page);
  const startX = await num(page, 'player-x');
  await page.keyboard.down('a');
  await button(page, 15, true);
  await page.clock.runFor(400);
  expect(Math.abs(await num(page, 'player-x') - startX)).toBeLessThan(2);
  await page.keyboard.up('a');
  await button(page, 15, false);
  await page.clock.runFor(100);
  await closeDistance(page);

  await page.keyboard.down('j');
  await page.clock.runFor(30);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'jab');
  await page.clock.runFor(500);
  const hp = await page.locator('#worker-hp').textContent();
  await press(page, 0);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  await expect(page.locator('#worker-hp')).toHaveText(hp!);
  await page.keyboard.up('j');
  await page.clock.runFor(100);
  await press(page, 0);
  await expect(arena(page)).toHaveAttribute('data-player-action', /jab|cross/);
  await page.clock.runFor(500);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');

  await page.evaluate(() => (window as unknown as PadWindow).__pad.connect(false));
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(arena(page)).toHaveAttribute('data-pad', 'disconnected');
  await expect(page.locator('#gamepad-state')).toContainText('ОТКЛЮЧЁН');

  await page.evaluate(() => (window as unknown as PadWindow).__pad.connect(true));
  await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.clock.runFor(200);
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await press(page, 0);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expect(arena(page)).toHaveAttribute('data-player-action', '');

  await button(page, 0, true);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await button(page, 0, false);
  await page.clock.runFor(400);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
});

test('an unknown mapping is reported, keeps keyboard working, and never fakes a press', async ({ page }) => {
  test.setTimeout(60_000);
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await installPad(page, { mapping: '', id: 'Generic USB Joystick' });
  await openTraining(page);
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(0, true));
  await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-pad', 'unsupported');
  await expect(page.locator('#gamepad-state')).toContainText('STANDARD');
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(0, false));
  await page.keyboard.press('j');
  await page.clock.runFor(30);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'jab');
});

test('pad presses chain a late-starting light-light-heavy series through the same command path', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop pad mechanics');
  test.setTimeout(60_000);
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await installPad(page);
  await openTraining(page);
  await selectPad(page);
  await closeDistance(page, 200);
  await press(page, 0); await page.clock.runFor(100);
  await press(page, 0); await page.clock.runFor(100);
  await press(page, 2); await page.clock.runFor(900);
  await expect(arena(page)).toHaveAttribute('data-combo', '3');
  await expect(page.locator('#worker-hp')).toHaveText('204 / 240');
  await expect(arena(page)).toHaveAttribute('data-gap', 'false');
});
