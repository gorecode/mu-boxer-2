import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { verificationDirectory } from './verification-frames.ts';

/** Real-input Shopfront evidence for the Animator's approved standing claw swipes on Heavy (#843, #894). */
const shots = () => verificationDirectory(test.info(), 'issue-894');
const fixture = `${harness.devBase}/tests/fixtures/animator-walk-shopfront.html`;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const hp = async (page: Page): Promise<number> => Number(await page.locator('#worker-health').getAttribute('aria-valuenow'));
const gap = async (page: Page): Promise<number> => Math.abs((await num(page, 'worker-x')) - (await num(page, 'player-x')));
test.use({ video: 'off' });


async function installClock(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-12-16T10:00:00Z') });
}

async function launch(page: Page): Promise<void> {
  await page.goto(fixture);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-16T11:00:00Z'));
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-arena', 'shopfront');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'animator');
  await arena(page).focus();
}

async function tapKey(page: Page, code: string): Promise<void> {
  await page.keyboard.down(code);
  await page.clock.runFor(20);
  await page.keyboard.up(code);
  await page.clock.runFor(20);
}

async function finishAction(page: Page): Promise<void> {
  for (let i = 0; i < 80 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(25);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
}

async function poseBecomes(page: Page, pose: number): Promise<void> {
  for (let i = 0; i < 20 && (await attr(page, 'player-pose')) !== String(pose); i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-player-pose', String(pose));
}

async function approach(page: Page, target = 300): Promise<void> {
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 100 && (await gap(page)) > target; i++) await page.clock.runFor(40);
  await page.keyboard.up('KeyD');
  await page.clock.runFor(320);
  expect(await gap(page)).toBeLessThanOrEqual(target + 1);
}

async function canvasShot(page: Page, name: string): Promise<void> {
  const png = await page.evaluate(() => document.querySelector<HTMLCanvasElement>('#arena')!.toDataURL('image/png'));
  writeFileSync(path.join(shots(), name), Buffer.from(png.split(',')[1]!, 'base64'));
}

async function touchTap(page: Page, input: string): Promise<void> {
  const selector = `button[data-input="${input}"]`;
  const button = page.locator(selector);
  await button.scrollIntoViewIfNeeded();
  const box = await button.boundingBox();
  expect(box, `${selector} is visible`).not.toBeNull();
  const point = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
  expect(await page.evaluate(({ x, y, selector }) => !!document.elementFromPoint(x, y)?.closest(selector), { ...point, selector })).toBe(true);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...point, id: 1 }] });
  await page.clock.runFor(30);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(30);
  await cdp.detach();
}

test('Shopfront keyboard Heavy plays the left chest turn and the full right back turn, hits once each and resets the hand', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and full-viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await installClock(page);
  await launch(page);
  await approach(page);

  const planted = await num(page, 'player-x');
  await tapKey(page, 'KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorLightLeft');
  await poseBecomes(page, 16);
  await canvasShot(page, 'animator-claw-left-contact-canvas.png');
  await page.screenshot({ path: path.join(shots(), 'animator-claw-left-hit-1366x768-ru.png') });
  await finishAction(page);
  expect(await hp(page)).toBe(191);
  expect(await num(page, 'player-x')).toBe(planted);

  // R is the real restart path: after a completed left, the next round must not
  // continue with the right. The next legal pair then demonstrates both hands.
  await page.keyboard.press('KeyR');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  await approach(page);
  const resetPlanted = await num(page, 'player-x');
  await tapKey(page, 'KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorLightLeft');
  await finishAction(page);
  expect(await hp(page)).toBe(191);
  await page.clock.runFor(140);

  await tapKey(page, 'KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorLightRight');
  await expect(arena(page)).toHaveAttribute('data-player-pose', '17');
  await canvasShot(page, 'animator-claw-right-turn-canvas.png');
  await poseBecomes(page, 18);
  await canvasShot(page, 'animator-claw-right-contact-canvas.png');
  await page.screenshot({ path: path.join(shots(), 'animator-claw-right-hit-1366x768-ru.png') });
  await finishAction(page);
  expect(await hp(page)).toBe(181);
  expect(await num(page, 'player-x')).toBe(resetPlanted);
  expect(Number(await attr(page, 'player-pose')), 'recovery returns to the registered idle').toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});

test('Shopfront touch Heavy starts the same approved left swipe through the real pointer pipeline', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'real touch pipeline on the mobile project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await installClock(page);
  await launch(page);
  await touchTap(page, 'heavy');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorLightLeft');
  await poseBecomes(page, 16);
  await page.screenshot({ path: path.join(shots(), 'animator-claw-left-touch-360x800-ru.png') });
  await finishAction(page);
  expect(errors).toEqual([]);
});
