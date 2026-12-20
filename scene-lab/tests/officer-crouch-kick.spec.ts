import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { installPad, type PadWindow } from './gamepad-helpers.ts';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * The Officer's short low crouch kick (#680) on the real hosts: the versus
 * two-human mirror gives both facings, a real held low guard, a standing guard
 * the low line passes, and the whiff; the standalone fight host answers the
 * standard pad and a real multi-touch gesture; the free-practice seat stages
 * the Officer and the DEV viewer exposes the same two-cel scene. The fake clock
 * advances the fixed model, so every assertion reads the authoritative arena
 * diagnostics.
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

/** Walks P1 forward until the pair is inside the crouch kick's reach. */
async function closeToKickRange(page: Page, target = 300): Promise<void> {
  for (let i = 0; i < 80 && (await gap(page)) > target; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(80);
    await page.keyboard.up('KeyD');
  }
  await page.clock.runFor(120);
  expect(await gap(page), 'P1 walked inside the kick band').toBeLessThanOrEqual(target + 1);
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

test('the crouch kick: entry, both facings, held and released crouch, low guard, standing guard and whiff', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'two keyboard seats');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openMirror(page);

  // Opening: outside the kick's 363.5 px officer reach, so the first press whiffs.
  expect(await gap(page), 'the mirror opens outside the kick reach').toBeGreaterThan(500);
  const openingHp = await hp(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await tapKey(page, 'KeyN');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerCrouchKick');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(openingHp);
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);

  // A close whiff: just outside the catalog range the boot stops in the air.
  // The mirrored officer's own stance reaches 166.9 px toward the attacker, so
  // the boot overlaps it from 465.4 px; 490 keeps the boot in the air by ~15 px.
  for (let i = 0; i < 80 && (await gap(page)) > 490; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(80);
    await page.keyboard.up('KeyD');
  }
  await page.clock.runFor(120);
  expect(await gap(page), 'the close whiff starts just outside the kick overlap').toBeGreaterThan(466);
  const closeWhiffHp = await hp(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyN');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerCrouchKick');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker'), 'the close whiff deals no damage').toBe(closeWhiffHp);
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);

  // Inside the band the same crouching press lands once, low and without knockdown.
  await closeToKickRange(page);
  const beforeHit = await hp(page, 'worker');
  const xBefore = await num(page, 'player-x');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await tapKey(page, 'KeyN');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerCrouchKick');
  const poses = await collectPoses(page, 'player', async pose => {
    if (pose === 1) await canvasShot(page, info, 'versus-p1-contact');
  });
  expect(poses, 'the kick draws the prepare, the contact and the prepare retract').toEqual([0, 1, 0]);
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(beforeHit - 13);
  expect(await num(page, 'player-x'), 'the kick keeps the root planted').toBe(xBefore);
  expect(await attr(page, 'worker-reaction'), 'a clean hit is an ordinary reaction').toBe('light');
  expect(await num(page, 'worker-y'), 'a clean hit never knocks down').toBe(0);
  // Down is still held: normal held input resumes as the crouch.
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);

  // Releasing down inside the kick still plays the retract and returns to the idle.
  await closeToKickRange(page);
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyN');
  await page.keyboard.up('KeyS');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerCrouchKick');
  const released = await collectPoses(page, 'player');
  expect(released, 'the released crouch still draws the whole kick').toEqual([0, 1, 0]);
  await finishAction(page, 'player');
  expect(['0', '1']).toContain(await attr(page, 'player-pose'));

  // The existing low guard blocks the low line without health damage.
  await closeToKickRange(page);
  await page.keyboard.down('Numpad5');
  await page.keyboard.down('ArrowDown');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-worker-blocking', 'true');
  const guarded = await hp(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyN');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerCrouchKick');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(guarded);
  await canvasShot(page, info, 'versus-p1-low-guard');
  await page.keyboard.up('ArrowDown');
  await page.keyboard.up('Numpad5');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);

  // A standing guard stops highs only: the low kick passes it and still takes 13.
  await closeToKickRange(page);
  await page.keyboard.down('Numpad5');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-worker-blocking', 'true');
  const standingGuardHp = await hp(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyN');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerCrouchKick');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(standingGuardHp - 13);
  await canvasShot(page, info, 'versus-p1-standing-guard');
  await page.keyboard.up('Numpad5');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);

  // The mirrored left-facing seat: ArrowDown + Numpad1 kicks and lands on P1.
  await closeToKickRange(page);
  const beforeLeft = await hp(page, 'player');
  await page.keyboard.down('ArrowDown');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-worker-pose', '11');
  await tapKey(page, 'Numpad1');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'officerCrouchKick');
  expect(await collectPoses(page, 'worker', async pose => {
    if (pose === 1) await canvasShot(page, info, 'versus-p2-contact');
  }), 'the mirrored kick draws the same two cels').toEqual([0, 1, 0]);
  await finishAction(page, 'worker');
  expect(await hp(page, 'player')).toBe(beforeLeft - 13);
  expect(await attr(page, 'player-reaction'), 'the mirrored hit is no knockdown').toBe('light');
  await page.keyboard.up('ArrowDown');

  expect(errors).toEqual([]);
});

test('the standalone fight host answers the pad and a real multi-touch crouch + Lead Kick', async ({ page }, info: TestInfo) => {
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

  // Standard pad: hold D-pad Down (13) and press the Lead Kick button (1).
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, false));
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(13, true));
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(1, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(1, false));
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerCrouchKick');
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(13, false));
  await finishAction(page, 'player');
  await page.clock.runFor(200);

  // Real multi-touch: hold the touch Down button and tap the Lead Kick button.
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
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await touch('touchStart', [{ ...downPoint, id: 1 }, { ...kickPoint, id: 2 }]);
  await page.clock.runFor(80);
  await touch('touchEnd', [{ ...kickPoint, id: 2 }]);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerCrouchKick');
  await touch('touchEnd', [{ ...downPoint, id: 1 }]);
  const touchPoses = await collectPoses(page, 'player');
  expect(touchPoses, 'the touch gesture plays the whole kick').toEqual([0, 1, 0]);
  await finishAction(page, 'player');
  expect(['0', '1']).toContain(await attr(page, 'player-pose'));
  await canvasShot(page, info, 'fight-touch-kick');
  expect(errors).toEqual([]);
});

test('the Officer practice seat stages the crouch kick and its guide row', async ({ page }, info: TestInfo) => {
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
  await expect(guide).toContainText('ПРЯМОЙ ИЗ ПРИСЕДА');
  await expect(guide).toContainText('↓ + N');
  await page.locator('#resume').click();
  await page.clock.runFor(120);
  // Close in and perform the crouching kick with real keys.
  for (let i = 0; i < 100 && (await gap(page)) > 300; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(80);
    await page.keyboard.up('KeyD');
  }
  await page.clock.runFor(120);
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await tapKey(page, 'KeyN');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerCrouchKick');
  expect(await collectPoses(page, 'player', async pose => {
    if (pose === 1) await canvasShot(page, info, 'practice-officer-contact');
  })).toEqual([0, 1, 0]);
  await finishAction(page, 'player');
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await page.keyboard.up('KeyS');
  expect(errors).toEqual([]);
});

test('the DEV animation viewer plays the same crouch-kick scene', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'viewer deep link');
  await page.clock.install({ time: new Date('2026-12-13T09:00:00Z') });
  await page.goto(`${origin}/animations.html?char=officer&id=officerCrouchKick`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', 'officer:officerCrouchKick:hit');
  await expect(frame).toHaveAttribute('data-sprite', /officerCrouchKick-/);
  await expect(page.locator('#viewer-char')).toHaveValue('officer');
  await expect(page.locator('#viewer-canvas')).toBeVisible();
});
