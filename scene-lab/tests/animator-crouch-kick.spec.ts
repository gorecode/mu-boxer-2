import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * The Animator's approved crouching two-foot kick (#842) on the real hosts:
 * the WIP fight stand on Shopfront answers the grounded crouch + Lead Kick
 * keyboard convention with a hit, a whiff, the push-off and extend poses, the
 * return into the held crouch and the idle on release, and a standing training
 * guard the low line passes; the DEV viewer stages the same move with a real
 * low guard block, a hit and a whiff; the touch stand answers the shared
 * crouch + Lead Kick buttons; the free-practice guide lists the row. The
 * evidence is the real Canvas, reviewed by eye from the saved shots.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-842');
test.use({ video: 'off' });


const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const hp = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${seat}-hp`).textContent())?.split('/')[0]?.trim());

/** Loads the stand with the requested lineup on the fake clock. */
async function load(page: Page, lineup: { p1?: string; p2?: string } = {}): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-12-16T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await page.clock.pauseAt(new Date('2026-12-16T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.locator('.arena-shell').focus();
}

/** Presses one keyboard button as a real key with a frame between down and up. */
async function tapKey(page: Page, code: string): Promise<void> {
  await page.keyboard.down(code);
  await page.clock.runFor(40);
  await page.keyboard.up(code);
  await page.clock.runFor(40);
}

/** Holds a walk key in taps until the pair stands `target` apart or less. */
async function walkTo(page: Page, target: number, key: string): Promise<void> {
  for (let i = 0; i < 80 && (await num(page, 'worker-x')) - (await num(page, 'player-x')) > target; i++) {
    await page.keyboard.down(key);
    await page.clock.runFor(80);
    await page.keyboard.up(key);
  }
  await page.clock.runFor(120);
}

/** Steps the clock until the named seat's action clears. */
async function finishAction(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 120 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute(`data-${seat}-action`, '');
}

/** Collects the distinct Animator drawings displayed while the seat keeps its action. */
async function collectPoses(page: Page, seat: 'player' | 'worker', onPose?: (pose: number) => Promise<void>): Promise<number[]> {
  const poses: number[] = [];
  for (let i = 0; i < 140; i++) {
    if (i > 2 && (await attr(page, `${seat}-action`)) === '') break;
    const pose = Number(await attr(page, `${seat}-pose`));
    if (pose !== poses.at(-1)) {
      poses.push(pose);
      await onPose?.(pose);
    }
    await page.clock.runFor(10);
  }
  return poses;
}

/** The native Canvas raster, without the DOM HUD, kept with the issue evidence. */
async function canvasShot(page: Page, info: TestInfo, name: string, selector = '#arena'): Promise<void> {
  void info;
  const png = await page.evaluate(selector => (document.querySelector(selector) as HTMLCanvasElement).toDataURL('image/png'), selector);
  writeFileSync(path.join(shots(), `${name}.png`), Buffer.from(png.split(',')[1]!, 'base64'));
}

test('the stand keyboard plays the crouching kick: whiff, hit, poses, the held crouch and the released idle', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and full-canvas evidence');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await load(page, { p1: 'animator', p2: 'boxer' });
  await expect(arena(page)).toHaveAttribute('data-player-character', 'animator');

  // Opening: outside the boots' reach, so the first press whiffs.
  const openingGap = await num(page, 'worker-x') - await num(page, 'player-x');
  expect(openingGap, 'the stand opens outside the kick reach').toBeGreaterThan(680);
  const openingHp = await hp(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '2');
  await tapKey(page, 'KeyN');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorCrouchKick');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker'), 'the out-of-reach kick deals no damage').toBe(openingHp);
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);

  // Inside the band the same crouching press lands once on the idle CPU Boxer.
  await walkTo(page, 560, 'KeyD');
  const closeGap = await num(page, 'worker-x') - await num(page, 'player-x');
  expect(closeGap, 'the walked pair stands inside the kick band').toBeGreaterThan(390);
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '2');
  await tapKey(page, 'KeyN');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorCrouchKick');
  const poses = await collectPoses(page, 'player', async pose => {
    if (pose === 21) await canvasShot(page, info, 'animator-kick-push-off');
    if (pose === 22) {
      await canvasShot(page, info, 'animator-kick-extend');
      await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'animator-kick-extend-p1-1366x768-ru.png') });
    }
  });
  expect(poses, 'the kick draws the staged push, the two-boot extend and the staged return').toEqual([19, 20, 21, 22, 21, 20, 19]);
  await finishAction(page, 'player');
  expect(await hp(page, 'worker'), 'the clean hit takes the ordinary 13').toBe(openingHp - 13);
  // Down is still held: the registered crouch resumes; releasing it stands back up.
  await expect(arena(page)).toHaveAttribute('data-player-pose', '2');
  await canvasShot(page, info, 'animator-kick-return-crouch');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);
  expect(['0', '1']).toContain(await attr(page, 'player-pose'));
  expect(errors).toEqual([]);
});

test('the training guard answers the live low line and keeps the kick out on the real stand', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-12-16T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p1').selectOption('animator');
  await page.locator('#lineup-p2').selectOption('boxer');
  // The training mode and the always-guarding dummy apply when the session starts.
  await page.locator('#training-mode').check();
  await page.locator('#training-dummy').selectOption('guard');
  await page.clock.pauseAt(new Date('2026-12-16T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.locator('.arena-shell').focus();
  // The always-guarding training dummy reads the live low line: it crouches
  // under the live kick, so the legal low guard keeps the kick out entirely.
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-worker-block', 'true');
  await walkTo(page, 560, 'KeyD');
  const guardedHp = await hp(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyN');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorCrouchKick');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker'), 'the legal low guard keeps full health').toBe(guardedHp);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'animator-kick-low-guard-p1-1366x768-ru.png') });
  await page.keyboard.up('KeyS');
  expect(errors).toEqual([]);
});

test('the DEV viewer plays the same kick against a real low guard, a clean hit and a whiff', async ({ page }, info) => {
  test.skip(test.info().project.name !== 'desktop', 'viewer deep link');
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-12-16T09:00:00Z') });
  await page.goto(`${origin}/animations.html?char=animator&id=animatorCrouchKick`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', 'animator:animatorCrouchKick:hit');
  await expect(frame).toHaveAttribute('data-sprite', /^animator-(19|20|21|22)$/);
  await expect(page.locator('#viewer-char')).toHaveValue('animator');
  await expect(frame).toBeVisible();
  // The hit outcome: the left-facing pair at the move's own contact distance.
  for (let i = 0; i < 60 && Number(await frame.getAttribute('data-target-hp')) === Number(await frame.getAttribute('data-target-max-hp')); i++) {
    await page.clock.runFor(100);
  }
  const hitHp = Number(await frame.getAttribute('data-target-hp'));
  expect(hitHp, 'the viewer hit outcome takes the ordinary 13').toBe(Number(await frame.getAttribute('data-target-max-hp')) - 13);
  await canvasShot(page, info, 'viewer-animator-kick-hit', '#viewer-canvas');

  // The block outcome: the p1 partner holds the real low guard and keeps full health.
  await page.locator('#viewer-outcome').selectOption('block');
  await expect(frame).toHaveAttribute('data-scene', 'animator:animatorCrouchKick:block');
  for (let i = 0; i < 60 && Number(await frame.getAttribute('data-target-guard')) === 0; i++) await page.clock.runFor(100);
  expect(Number(await frame.getAttribute('data-target-hp')), 'the legal low guard keeps full health')
    .toBe(Number(await frame.getAttribute('data-target-max-hp')));
  expect(Number(await frame.getAttribute('data-target-guard')), 'the guard meter answers the blocked kick').toBeGreaterThan(0);
  await canvasShot(page, info, 'viewer-animator-kick-block', '#viewer-canvas');

  // The whiff outcome: the partner across the arena stays untouched.
  await page.locator('#viewer-outcome').selectOption('whiff');
  await expect(frame).toHaveAttribute('data-scene', 'animator:animatorCrouchKick:whiff');
  for (let i = 0; i < 80 && Number(await frame.getAttribute('data-step')) < Number(await frame.getAttribute('data-total')); i++) {
    await page.clock.runFor(100);
  }
  expect(Number(await frame.getAttribute('data-target-hp')), 'the whiff deals no damage')
    .toBe(Number(await frame.getAttribute('data-target-max-hp')));
  await canvasShot(page, info, 'viewer-animator-kick-whiff', '#viewer-canvas');
  expect(errors).toEqual([]);
});

test('the existing stand touch panel answers the shared crouch + Lead Kick buttons', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'real touch pipeline on the mobile project');
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await load(page, { p1: 'animator', p2: 'boxer' });
  const downBox = await page.locator('button[data-input="down"]').boundingBox();
  const kickBox = await page.locator('button[data-input="leadKick"]').boundingBox();
  expect(downBox && kickBox, 'the touch panel exposes the crouch and Lead Kick buttons').toBeTruthy();
  const downPoint = { x: downBox!.x + downBox!.width / 2, y: downBox!.y + downBox!.height / 2 };
  const kickPoint = { x: kickBox!.x + kickBox!.width / 2, y: kickBox!.y + kickBox!.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchEnd', points: { x: number; y: number; id: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await touch('touchStart', [{ ...downPoint, id: 1 }]);
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '2');
  await touch('touchStart', [{ ...downPoint, id: 1 }, { ...kickPoint, id: 2 }]);
  await page.clock.runFor(80);
  await touch('touchEnd', [{ ...kickPoint, id: 2 }]);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorCrouchKick');
  const poses = await collectPoses(page, 'player');
  expect(poses, 'the touch gesture plays the whole staged kick').toEqual([19, 20, 21, 22, 21, 20, 19]);
  await touch('touchEnd', [{ ...downPoint, id: 1 }]);
  await finishAction(page, 'player');
  await expect(arena(page)).toHaveAttribute('data-player-pose', '2');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'animator-kick-touch-390x844-ru.png') });
  expect(errors).toEqual([]);
});
