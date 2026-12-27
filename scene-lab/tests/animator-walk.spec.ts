import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { verificationDirectory } from './verification-frames.ts';

/** Real-input evidence for the Animator's approved upright walk (#832). */
const shots = () => verificationDirectory(test.info(), 'issue-832');
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const number = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
test.use({ video: 'off' });


async function installClock(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: true },
  })));
  await page.clock.install({ time: new Date('2026-12-16T09:00:00Z') });
}

/** The native Canvas raster, without the DOM HUD, for cel-by-cel reference review. */
async function captureCanvas(page: Page, directory: string, name: string): Promise<void> {
  const png = await page.evaluate(() => document.querySelector<HTMLCanvasElement>('#arena')!.toDataURL('image/png'));
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, name), Buffer.from(png.split(',')[1]!, 'base64'));
}

test('Shopfront plays the approved strut through real approach, release, retreat, interruption and wall blocking', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and full-canvas evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await installClock(page);
  await page.goto(`${harness.devBase}/tests/fixtures/animator-walk-shopfront.html`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-16T10:00:00Z'));
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-arena', 'shopfront');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'animator');
  await arena(page).focus();
  expect(Number(await attr(page, 'player-pose')), 'the opening uses one of the two registered idle cels').toBeLessThanOrEqual(1);
  await page.screenshot({ path: path.join(shots(), 'animator-walk-idle-1366x768-ru.png') });

  const startX = await number(page, 'player-x');
  const seen: number[] = [];
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 110 && seen.length < 7; i++) {
    await page.clock.runFor(20);
    const pose = Number(await attr(page, 'player-pose'));
    if (pose >= 5 && pose <= 11 && pose !== seen.at(-1)) {
      seen.push(pose);
      await captureCanvas(page, info.outputPath('ordered-cels'), `strut-${pose}-shopfront-1366x768-ru.png`);
      if (pose === 9) await page.screenshot({ path: path.join(shots(), 'animator-strut-load-1366x768-ru.png') });
    }
  }
  expect(seen, 'all seven live cels, including the final weight-transfer drawing').toEqual([5, 6, 7, 8, 9, 10, 11]);
  expect(await number(page, 'player-x'), 'the approach really advances').toBeGreaterThan(startX + 500);
  await expect(arena(page)).toHaveAttribute('data-player-facing', '1');
  await page.keyboard.up('KeyD');
  await page.clock.runFor(100);
  expect(await attr(page, 'player-walk-cel'), 'release clears the cycle').toBe('');
  expect(Number(await attr(page, 'player-pose')), 'release returns to the registered idle').toBeLessThanOrEqual(1);
  const stoppedX = await number(page, 'player-x');
  await page.screenshot({ path: path.join(shots(), 'animator-walk-release-1366x768-ru.png') });

  // A fresh retreat wraps below zero to the last cel and keeps facing the Boxer.
  await page.keyboard.down('KeyA');
  await page.clock.runFor(40);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await expect(arena(page)).toHaveAttribute('data-player-facing', '1');
  expect(await number(page, 'player-x'), 'retreat moves away without turning').toBeLessThan(stoppedX);
  await page.screenshot({ path: path.join(shots(), 'animator-walk-retreat-1366x768-ru.png') });

  // Holding Down interrupts the step without granting crouch-walk.
  await page.keyboard.down('KeyS');
  await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '2');
  await expect(arena(page)).toHaveAttribute('data-player-walk-cel', '');
  const interruptedX = await number(page, 'player-x');
  await page.clock.runFor(120);
  expect(await number(page, 'player-x'), 'the interrupted body stays planted').toBe(interruptedX);
  await page.keyboard.up('KeyS');

  // Continue the same retreat to the left wall: no resolved ground means idle.
  for (let i = 0; i < 100 && await number(page, 'player-x') > 215; i++) await page.clock.runFor(50);
  expect(await number(page, 'player-x')).toBe(215);
  expect(await attr(page, 'player-walk-cel'), 'the wall leaves no voluntary cycle').toBe('');
  expect(Number(await attr(page, 'player-pose')), 'the wall shows the idle, not a sliding walk cel').toBeLessThanOrEqual(1);
  await page.screenshot({ path: path.join(shots(), 'animator-walk-wall-1366x768-ru.png') });
  await page.keyboard.up('KeyA');
  expect(errors).toEqual([]);
});

/** Holds the real on-screen direction through Chromium's touch input pipeline. */
async function touchHold(page: Page, key: 'left' | 'right' | 'down', ms: number): Promise<void> {
  const selector = `button[data-input="${key}"]`;
  const button = page.locator(selector);
  await button.scrollIntoViewIfNeeded();
  const box = await button.boundingBox();
  expect(box, `${selector} is visible`).not.toBeNull();
  const point = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
  expect(await page.evaluate(({ x, y, selector }) =>
    !!document.elementFromPoint(x, y)?.closest(selector), { ...point, selector }), `${selector} is the hit target`).toBe(true);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...point, id: 1 }] });
  await page.clock.runFor(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

test('the existing stand touch controls advance, reverse and stop the Animator walk', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'real touch pipeline on the mobile project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await installClock(page);
  await page.goto(`${harness.previewBase}/fight.html?renderScale=0.25`);
  await page.locator('#lineup-p1').selectOption('animator');
  await page.locator('#lineup-p2').selectOption('boxer');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-16T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'animator');
  const startX = await number(page, 'player-x');
  await touchHold(page, 'right', 320);
  expect(await number(page, 'player-x')).toBeGreaterThan(startX + 50);
  expect(Number(await attr(page, 'player-pose')), 'the touch direction plays a live strut cel before lift').toBeGreaterThanOrEqual(5);
  await page.screenshot({ path: path.join(shots(), 'animator-walk-touch-360x800-ru.png') });
  await page.clock.runFor(100);
  expect(await attr(page, 'player-walk-cel'), 'lifting the finger stops the cycle').toBe('');
  const forwardX = await number(page, 'player-x');
  await touchHold(page, 'left', 320);
  expect(await number(page, 'player-x'), 'the left touch direction retreats').toBeLessThan(forwardX - 50);
  await touchHold(page, 'down', 100);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '2');
  expect(errors).toEqual([]);
});
