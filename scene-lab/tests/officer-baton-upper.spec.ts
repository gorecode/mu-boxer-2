import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { installPad, type PadWindow } from './gamepad-helpers.ts';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * The Officer's crouching baton uppercut (#675) on the real hosts: the versus
 * two-human mirror gives both facings, a real held guard, the whiff and the
 * crouch release; the standalone fight host answers the standard pad and a real
 * multi-touch gesture; the free-practice seat stages the Officer; the DEV viewer
 * exposes the same five-key scene. The fake clock advances the fixed model, so
 * every assertion reads the authoritative arena diagnostics.
 */
const origin = harness.previewBase;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const hp = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${seat}-hp`).textContent())?.split('/')[0]?.trim());
const gap = async (page: Page): Promise<number> => (await num(page, 'worker-x')) - (await num(page, 'player-x'));

const settings = JSON.stringify({
  version: 1, locale: 'ru', soundEnabled: false, difficulty: 'warmup',
  dev: { showHitboxes: false, combatCameraEnabled: false },
});

/** One versus launch with the Officer mirror and two human keyboard seats on the fake clock. */
async function openMirror(page: Page): Promise<void> {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await page.clock.install({ time: new Date('2026-12-13T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-13T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-officer').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-officer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'officer-officer');
  for (let i = 0; i < 100 && (await attr(page, 'phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
}

/** Presses one keyboard button as a real key with a frame between down and up. */
async function tapKey(page: Page, code: string): Promise<void> {
  await page.keyboard.down(code);
  await page.clock.runFor(40);
  await page.keyboard.up(code);
  await page.clock.runFor(40);
}

/** Walks P1 forward until the pair is inside the launcher's reach. */
async function closeToLauncherRange(page: Page, target = 300): Promise<void> {
  for (let i = 0; i < 80 && (await gap(page)) > target; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(80);
    await page.keyboard.up('KeyD');
  }
  await page.clock.runFor(120);
  expect(await gap(page), 'P1 walked inside the launcher band').toBeLessThanOrEqual(target + 1);
}

/** Steps until the named seat's action clears. */
async function finishAction(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 60 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute(`data-${seat}-action`, '');
}

/** Collects the distinct officer drawings displayed while the seat keeps its action. */
async function collectPoses(page: Page, seat: 'player' | 'worker', onPose?: (pose: number) => Promise<void>): Promise<number[]> {
  const poses: number[] = [];
  for (let i = 0; i < 80; i++) {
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

async function canvasShot(page: Page, info: TestInfo, name: string): Promise<void> {
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  writeFileSync(info.outputPath(`${name}-canvas.png`), Buffer.from(png.split(',')[1]!, 'base64'));
}

test('the crouching launcher: entry, both facings, held and released crouch, guard and whiff', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'two keyboard seats');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openMirror(page);

  // Opening: outside the launcher's 431 px officer reach, so the first press whiffs.
  expect(await gap(page), 'the mirror opens outside the launcher reach').toBeGreaterThan(500);
  const openingHp = await hp(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await tapKey(page, 'KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'batonUpper');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(openingHp);
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);

  // Inside the band the same crouching press lands once at the 25-damage launch.
  await closeToLauncherRange(page);
  const beforeHit = await hp(page, 'worker');
  const xBefore = await num(page, 'player-x');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await tapKey(page, 'KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'batonUpper');
  const poses = await collectPoses(page, 'player', async pose => {
    if (pose === 28) await canvasShot(page, info, 'versus-p1-contact');
    if (pose === 30) expect(await num(page, 'worker-y'), 'the launcher leaves the target airborne').toBeGreaterThan(0);
  });
  expect(poses, 'the rise draws the approved five cels in order').toEqual([27, 28, 29, 30, 31]);
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(beforeHit - 25);
  expect(await num(page, 'player-x'), 'the rise keeps the root planted').toBe(xBefore);
  // Down is still held: normal held input resumes as the crouch.
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);

  // Releasing down inside the rise still shows the upright finish and returns to the idle.
  await closeToLauncherRange(page);
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyK');
  await page.keyboard.up('KeyS');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'batonUpper');
  const released = await collectPoses(page, 'player');
  expect(released, 'the released crouch still draws the upright finish').toEqual([27, 28, 29, 30, 31]);
  await finishAction(page, 'player');
  expect(['0', '1']).toContain(await attr(page, 'player-pose'));

  // A real held standing guard stops the overhead launcher without health damage.
  await closeToLauncherRange(page);
  await page.keyboard.down('Numpad5');
  await page.clock.runFor(120);
  const guarded = await hp(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'batonUpper');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(guarded);
  await canvasShot(page, info, 'versus-p1-guarded');
  await page.keyboard.up('Numpad5');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);

  // The mirrored left-facing seat: ArrowDown + Numpad9 rises and lands on P1.
  await closeToLauncherRange(page);
  const beforeLeft = await hp(page, 'player');
  await page.keyboard.down('ArrowDown');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-worker-pose', '11');
  await tapKey(page, 'Numpad9');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'batonUpper');
  expect(await collectPoses(page, 'worker', async pose => {
    if (pose === 28) await canvasShot(page, info, 'versus-p2-contact');
    if (pose === 30) expect(await num(page, 'player-y'), 'the mirrored launcher leaves the target airborne').toBeGreaterThan(0);
  }), 'the mirrored rise draws the same ladder').toEqual([27, 28, 29, 30, 31]);
  await finishAction(page, 'worker');
  expect(await hp(page, 'player')).toBe(beforeLeft - 25);
  await page.keyboard.up('ArrowDown');

  expect(errors).toEqual([]);
});

test('the buffered launcher follows the single and the plain Heavy keeps its binding on the real keyboard route', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'two keyboard seats');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openMirror(page);
  await closeToLauncherRange(page);
  // The walk's forward taps keep the closing-lunge chord open for its window;
  // the plain Heavy below answers only after the window has expired.
  await page.clock.runFor(300);

  // The plain Heavy starts the standing single.
  await tapKey(page, 'KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'baton');

  // Holding Down and tapping Heavy through the single's tail keeps the launcher
  // buffered: the baton resolves straight into the rise with no idle gap, and
  // the released stance never starts it.
  await page.keyboard.down('KeyS');
  const seen: string[] = [];
  for (let i = 0; i < 60; i++) {
    await tapKey(page, 'KeyK');
    const kind = await attr(page, 'player-action');
    if (kind !== seen.at(-1)) seen.push(kind);
    if (kind === 'batonUpper') break;
  }
  expect(seen, 'the single resolves straight into the buffered launcher').toEqual(['baton', 'batonUpper']);
  const rise = await collectPoses(page, 'player');
  expect(rise, 'the buffered launcher still plays the whole rise').toEqual([27, 28, 29, 30, 31]);
  await finishAction(page, 'player');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);
  expect(['0', '1']).toContain(await attr(page, 'player-pose'));

  // The plain Heavy keeps its registered binding after the launcher.
  await tapKey(page, 'KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'baton');
  await finishAction(page, 'player');

  expect(errors).toEqual([]);
});

test('the standalone fight host answers the pad and a real multi-touch crouch + Heavy', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'pointer and controlled pad routes');
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await installPad(page);
  await page.clock.install({ time: new Date('2026-12-13T09:00:00Z') });
  await page.goto(`${origin}/fight.html?renderScale=0.25`);
  await page.locator('#lineup-p1').selectOption('officer');
  await expect(page.locator('#start')).toHaveText(/НАЧАТЬ БОЙ/, { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-13T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'officer');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.locator('.arena-shell').focus();

  // Standard pad: hold D-pad Down (13) and press the heavy button (2).
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, false));
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(13, true));
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(2, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(2, false));
  await expect(arena(page)).toHaveAttribute('data-player-action', 'batonUpper');
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(13, false));
  await finishAction(page, 'player');
  await page.clock.runFor(200);

  // Real multi-touch: hold the touch Down button and tap the Heavy button.
  const downBox = await page.locator('button[data-input="down"]').boundingBox();
  const heavyBox = await page.locator('button[data-input="heavy"]').boundingBox();
  expect(downBox && heavyBox, 'the touch panel exposes the crouch and Heavy buttons').toBeTruthy();
  const downPoint = { x: downBox!.x + downBox!.width / 2, y: downBox!.y + downBox!.height / 2 };
  const heavyPoint = { x: heavyBox!.x + heavyBox!.width / 2, y: heavyBox!.y + heavyBox!.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchEnd', points: { x: number; y: number; id: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await touch('touchStart', [{ ...downPoint, id: 1 }]);
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await touch('touchStart', [{ ...downPoint, id: 1 }, { ...heavyPoint, id: 2 }]);
  await page.clock.runFor(80);
  await touch('touchEnd', [{ ...heavyPoint, id: 2 }]);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'batonUpper');
  await touch('touchEnd', [{ ...downPoint, id: 1 }]);
  const touchPoses = await collectPoses(page, 'player');
  expect(touchPoses, 'the touch gesture plays the whole rise including the upright finish').toEqual([27, 28, 29, 30, 31]);
  await finishAction(page, 'player');
  expect(['0', '1']).toContain(await attr(page, 'player-pose'));
  await canvasShot(page, info, 'fight-touch-upright');
  expect(errors).toEqual([]);
});

test('the Officer practice seat stages the crouching launcher and its guide row', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await page.clock.install({ time: new Date('2026-12-13T09:00:00Z') });
  await page.goto(`${origin}/practice.html?lang=ru`);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-13T10:00:00Z'));
  // Stage the Officer in free practice and inspect the same guide the pause shows.
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  for (let i = 0; i < 100 && (await attr(page, 'practice-mode')) !== 'free'; i++) await page.clock.runFor(20);
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-setup button[data-player=officer]').click();
  for (let i = 0; i < 100 && (await attr(page, 'free-player')) !== 'officer'; i++) await page.clock.runFor(20);
  // The kept-open setup (#1009): the selection stays in the pause; one resume
  // returns to the running session the guide inspection continues from.
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'officer');
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-guide').click();
  const guide = page.locator('#practice-free-guide-list');
  await expect(guide).toBeVisible();
  await expect(guide).toContainText('ДУБИНКА СНИЗУ ВВЕРХ');
  await expect(guide).toContainText('↓ + K');
  await page.locator('#resume').click();
  await page.clock.runFor(120);
  // Close in and perform the crouching strike with real keys.
  for (let i = 0; i < 100 && (await gap(page)) > 300; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(80);
    await page.keyboard.up('KeyD');
  }
  await page.clock.runFor(120);
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await tapKey(page, 'KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'batonUpper');
  expect(await collectPoses(page, 'player')).toEqual([27, 28, 29, 30, 31]);
  await canvasShot(page, info, 'practice-officer-upright');
  await finishAction(page, 'player');
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await page.keyboard.up('KeyS');
  expect(errors).toEqual([]);
});

test('the DEV animation viewer plays the same crouching launcher scene', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'viewer deep link');
  await page.clock.install({ time: new Date('2026-12-13T09:00:00Z') });
  await page.goto(`${origin}/animations.html?char=officer&id=batonUpper`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', 'officer:batonUpper:hit');
  await expect(frame).toHaveAttribute('data-sprite', /officer-(2[789]|3[01])/);
  await expect(page.locator('#viewer-char')).toHaveValue('officer');
  await expect(page.locator('#viewer-canvas')).toBeVisible();
});
