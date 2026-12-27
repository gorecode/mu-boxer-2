import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { verificationDirectory } from './verification-frames.ts';

/** Real-input Shopfront evidence for the Animator's approved grounded high two-foot kick (#849). */
const shots = () => verificationDirectory(test.info(), 'issue-849');
const p1Fixture = `${harness.devBase}/tests/fixtures/animator-walk-shopfront.html`;
const versusFixture = `${harness.devBase}/tests/fixtures/animator-high-kick-versus.html`;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const gap = async (page: Page): Promise<number> => Math.abs((await num(page, 'worker-x')) - (await num(page, 'player-x')));
test.use({ video: 'off' });


async function installClock(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: true },
  })));
  await page.clock.install({ time: new Date('2026-12-16T10:00:00Z') });
}

async function launchP1(page: Page): Promise<void> {
  await page.goto(p1Fixture);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-16T11:00:00Z'));
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-arena', 'shopfront');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'animator');
  await arena(page).focus();
}

async function launchVersus(page: Page): Promise<void> {
  await page.goto(versusFixture);
  await expect(arena(page)).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => attr(page, 'phase'), { timeout: 30_000 }).toBe('fighting');
  await expect(arena(page)).toHaveAttribute('data-arena', 'shopfront');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'animator');
  await page.clock.pauseAt(new Date('2026-12-16T11:00:00Z'));
}

async function tapKey(page: Page, code: string): Promise<void> {
  await page.keyboard.down(code);
  await page.clock.runFor(20);
  await page.keyboard.up(code);
  await page.clock.runFor(20);
}

async function approach(page: Page, key: string, target = 380): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 140 && await gap(page) > target; i++) await page.clock.runFor(30);
  await page.keyboard.up(key);
  await page.clock.runFor(320);
  expect(await gap(page)).toBeLessThanOrEqual(target + 1);
}

async function poseBecomes(page: Page, seat: 'player' | 'worker', pose: number): Promise<void> {
  for (let i = 0; i < 40 && await attr(page, `${seat}-pose`) !== String(pose); i++) await page.clock.runFor(15);
  await expect(arena(page)).toHaveAttribute(`data-${seat}-pose`, String(pose));
}

async function finishAction(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 120 && await attr(page, `${seat}-action`) !== ''; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute(`data-${seat}-action`, '');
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

async function claimSeat(page: Page, code: string, seat: 'p1' | 'p2'): Promise<void> {
  await page.keyboard.press(code);
  await page.clock.runFor(20);
  await expect.poll(() => page.evaluate(seat =>
    document.querySelector('main.fight-page')?.getAttribute(`data-${seat}-device`) ?? '', seat), { timeout: 5_000 }).not.toBe('');
}

test('Shopfront keyboard input braces on both palms, hits head height once, recovers and keeps the root planted', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and full-viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await installClock(page);
  await launchP1(page);
  await approach(page, 'KeyD', 380);
  const planted = await num(page, 'player-x');
  expect(await attr(page, 'player-facing'), 'the first seat mirrors the left-facing source rightward').toBe('1');
  const hp = await page.locator('#worker-health').getAttribute('aria-valuenow');
  expect(hp).toBe('200');
  await page.screenshot({ path: path.join(shots(), 'animator-high-kick-approach-1366x768-ru.png') });

  await tapKey(page, 'KeyM');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorHighKick');
  await poseBecomes(page, 'player', 2);
  await page.screenshot({ path: path.join(shots(), 'animator-high-kick-brace-1366x768-ru.png') });
  await poseBecomes(page, 'player', 4);
  await canvasShot(page, 'animator-high-kick-contact-canvas.png');
  await page.screenshot({ path: path.join(shots(), 'animator-high-kick-contact-1366x768-ru.png') });
  expect(await num(page, 'player-x'), 'the planted root does not travel').toBe(planted);
  expect(await page.locator('#worker-health').getAttribute('aria-valuenow')).toBe('182');

  await poseBecomes(page, 'player', 2);
  await page.screenshot({ path: path.join(shots(), 'animator-high-kick-recovery-1366x768-ru.png') });
  await finishAction(page, 'player');
  expect(await page.locator('#worker-health').getAttribute('aria-valuenow')).toBe('182');
  expect(Number(await attr(page, 'player-pose')), 'recovery returns to the registered idle').toBeLessThanOrEqual(1);
  expect(await num(page, 'player-x')).toBe(planted);
  expect(errors).toEqual([]);
});

test('Shopfront mobile touch Rear Kick starts the same high kick through the real pointer pipeline', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'real touch pipeline on the mobile project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await installClock(page);
  await page.goto(p1Fixture);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-16T11:00:00Z'));
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await touchTap(page, 'rearKick');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorHighKick');
  await poseBecomes(page, 'player', 4);
  await page.screenshot({ path: path.join(shots(), 'animator-high-kick-touch-360x800-ru.png') });
  await finishAction(page, 'player');
  expect(errors).toEqual([]);
});

test('the opposite-facing p2 Animator kicks at head height in the Shopfront versus canvas; the standing guard holds', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and full-viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await installClock(page);
  await launchVersus(page);
  await claimSeat(page, 'ArrowLeft', 'p2');
  await approach(page, 'ArrowLeft', 380);
  expect(await num(page, 'worker-x'), 'the p2 Animator sits on the right and faces left').toBeGreaterThan(await num(page, 'player-x'));
  await tapKey(page, 'Digit4');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'animatorHighKick');
  await poseBecomes(page, 'worker', 4);
  await page.screenshot({ path: path.join(shots(), 'animator-high-kick-mirrored-contact-1366x768-ru.png') });
  expect(await page.locator('#player-health').getAttribute('aria-valuenow')).toBe('182');
  await finishAction(page, 'worker');
  await page.clock.runFor(200);

  // A fresh standing guard on p1 holds the high boot zone without HP loss.
  await claimSeat(page, 'KeyL', 'p1');
  await page.clock.runFor(300);
  await approach(page, 'ArrowLeft', 380);
  const guardBefore = Number(await page.locator('#player-health').getAttribute('aria-valuenow'));
  const meterBefore = Number(await page.locator('#player-guard').getAttribute('aria-valuenow'));
  await page.keyboard.down('KeyL');
  await page.clock.runFor(80);
  await tapKey(page, 'Digit4');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'animatorHighKick');
  await poseBecomes(page, 'worker', 4);
  await page.screenshot({ path: path.join(shots(), 'animator-high-kick-guarded-1366x768-ru.png') });
  await finishAction(page, 'worker');
  await page.keyboard.up('KeyL');
  expect(await page.locator('#player-health').getAttribute('aria-valuenow')).toBe(String(guardBefore));
  expect(Number(await page.locator('#player-guard').getAttribute('aria-valuenow'))).toBeLessThan(meterBefore);
  expect(errors).toEqual([]);
});

test('a crouched Boxer ducks under the high boot zone and takes no damage', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and full-viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await installClock(page);
  await launchVersus(page);
  await claimSeat(page, 'ArrowLeft', 'p2');
  await approach(page, 'ArrowLeft', 380);
  await claimSeat(page, 'KeyS', 'p1');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await tapKey(page, 'Digit4');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'animatorHighKick');
  await poseBecomes(page, 'worker', 4);
  await page.screenshot({ path: path.join(shots(), 'animator-high-kick-ducked-1366x768-ru.png') });
  await finishAction(page, 'worker');
  await page.keyboard.up('KeyS');
  expect(await page.locator('#player-health').getAttribute('aria-valuenow'), 'the crouched Boxer is under the high boots').toBe('200');
  expect(errors).toEqual([]);
});
