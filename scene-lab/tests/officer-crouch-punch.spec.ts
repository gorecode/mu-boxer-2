import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { installPad, type PadWindow } from './gamepad-helpers.ts';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * The Officer's short low crouch punch (#677) on the real hosts: the versus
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

/**
 * Walks P1 forward until the pair is inside the crouch punch's reach. A target
 * still carrying a hit reaction drifts away from the closed gap, so the walk
 * waits that drift out and closes the remaining distance once before asserting.
 */
async function closeToPunchRange(page: Page, target = 260): Promise<void> {
  for (let i = 0; i < 80 && (await gap(page)) > target; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(80);
    await page.keyboard.up('KeyD');
  }
  for (let i = 0; i < 80 && (await attr(page, 'worker-reaction')) !== ''; i++) await page.clock.runFor(20);
  for (let i = 0; i < 40 && (await gap(page)) > target; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(40);
    await page.keyboard.up('KeyD');
  }
  await page.clock.runFor(120);
  expect(await gap(page), 'P1 walked inside the punch band').toBeLessThanOrEqual(target + 2);
}

/** Steps until the named seat's action clears. */
async function finishAction(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 60 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute(`data-${seat}-action`, '');
}

/**
 * Samples the distinct drawings of one named action from its own start. The
 * three approved cels are only 60/70/50 ms, so the sampler begins before the
 * press is released and ignores the idle/crouch drawings of the entry stance.
 */
async function collectActionPoses(page: Page, seat: 'player' | 'worker', action: string, onPose?: (pose: number) => Promise<void>): Promise<number[]> {
  const poses: number[] = [];
  for (let i = 0; i < 160; i++) {
    const current = await attr(page, `${seat}-action`);
    if (current === action) {
      const pose = Number(await attr(page, `${seat}-pose`));
      if (pose !== poses.at(-1)) {
        poses.push(pose);
        await onPose?.(pose);
      }
    } else if (poses.length) break;
    await page.clock.runFor(10);
  }
  return poses;
}

async function canvasShot(page: Page, info: TestInfo, name: string): Promise<void> {
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  writeFileSync(info.outputPath(`${name}-canvas.png`), Buffer.from(png.split(',')[1]!, 'base64'));
}

test('the crouch punch: entry, both facings, held and released crouch, low guard, standing guard and whiff', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'two keyboard seats');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openMirror(page);

  // Opening: outside the punch's 296.1 px reach, so the first press whiffs.
  expect(await gap(page), 'the mirror opens outside the punch reach').toBeGreaterThan(500);
  const openingHp = await hp(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await page.keyboard.down('KeyJ');
  await page.clock.runFor(30);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerCrouchPunch');
  await page.keyboard.up('KeyJ');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(openingHp);
  await canvasShot(page, info, 'versus-p1-whiff');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);

  // A close whiff: just outside the active shape the fist stops in the air.
  // The mirrored officer's own stance reaches 166.9 px toward the attacker, so
  // the punch overlaps it from 463 px; 480 keeps the fist in the air.
  for (let i = 0; i < 200 && (await gap(page)) > 478; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(30);
    await page.keyboard.up('KeyD');
  }
  await page.clock.runFor(120);
  expect(await gap(page), 'the close whiff starts just outside the punch overlap').toBeGreaterThan(463);
  const closeWhiffHp = await hp(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await page.keyboard.down('KeyJ');
  await page.clock.runFor(30);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerCrouchPunch');
  await page.keyboard.up('KeyJ');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker'), 'the close whiff deals no damage').toBe(closeWhiffHp);
  await canvasShot(page, info, 'versus-p1-close-whiff');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);

  // Inside the band the same crouching press lands once, low and without knockdown.
  await closeToPunchRange(page);
  const beforeHit = await hp(page, 'worker');
  const xBefore = await num(page, 'player-x');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await page.keyboard.down('KeyJ');
  const poses = await collectActionPoses(page, 'player', 'officerCrouchPunch', async pose => {
    if (pose === 1) await canvasShot(page, info, 'versus-p1-contact');
  });
  await page.keyboard.up('KeyJ');
  expect(poses, 'the punch draws the prepare, the contact and the prepare retract').toEqual([0, 1, 0]);
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(beforeHit - 11);
  expect(await num(page, 'player-x'), 'the punch keeps the root planted').toBe(xBefore);
  expect(await attr(page, 'worker-reaction'), 'a clean hit is an ordinary reaction').toBe('light');
  expect(await num(page, 'worker-y'), 'a clean hit never knocks down').toBe(0);
  // Down is still held: normal held input resumes as the crouch.
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);
  // The contact still stands on the Canvas once the crouch is released.
  await canvasShot(page, info, 'versus-p1-after');

  // Plain Light before and after: the standing alternation must not be advanced
  // by the crouch punch. The first light is the left, the next is the right.
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'lightLeft');
  await finishAction(page, 'player');
  await closeToPunchRange(page);
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerCrouchPunch');
  await finishAction(page, 'player');
  await canvasShot(page, info, 'versus-p1-plain-light-between');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyJ');
  await expect(arena(page), 'the punch takes no hand from the standing alternation').toHaveAttribute('data-player-action', 'lightRight');
  await finishAction(page, 'player');

  // Releasing down inside the punch still plays the retract and returns to idle.
  await closeToPunchRange(page);
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await page.keyboard.down('KeyJ');
  await page.clock.runFor(20);
  await page.keyboard.up('KeyS');
  const released = await collectActionPoses(page, 'player', 'officerCrouchPunch');
  await page.keyboard.up('KeyJ');
  expect(released, 'the released crouch still draws the whole punch').toEqual([0, 1, 0]);
  await finishAction(page, 'player');
  expect(['0', '1']).toContain(await attr(page, 'player-pose'));
  await canvasShot(page, info, 'versus-p1-released');

  // The existing low guard blocks the low line without health damage.
  await closeToPunchRange(page);
  await page.keyboard.down('Numpad5');
  await page.keyboard.down('ArrowDown');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-worker-blocking', 'true');
  const guarded = await hp(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerCrouchPunch');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(guarded);
  await canvasShot(page, info, 'versus-p1-low-guard');
  await page.keyboard.up('ArrowDown');
  await page.keyboard.up('Numpad5');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);

  // A standing guard stops highs only: the low punch passes it and still takes 11.
  await closeToPunchRange(page);
  await page.keyboard.down('Numpad5');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-worker-blocking', 'true');
  const standingGuardHp = await hp(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerCrouchPunch');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(standingGuardHp - 11);
  await canvasShot(page, info, 'versus-p1-standing-guard');
  await page.keyboard.up('Numpad5');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(120);

  // The mirrored left-facing seat: ArrowDown + Numpad7 punches and lands on P1.
  await closeToPunchRange(page);
  const beforeLeft = await hp(page, 'player');
  await page.keyboard.down('ArrowDown');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-worker-pose', '11');
  await page.keyboard.down('Numpad7');
  expect(await collectActionPoses(page, 'worker', 'officerCrouchPunch', async pose => {
    if (pose === 1) await canvasShot(page, info, 'versus-p2-contact');
  }), 'the mirrored punch draws the same two cels').toEqual([0, 1, 0]);
  await page.keyboard.up('Numpad7');
  await finishAction(page, 'worker');
  expect(await hp(page, 'player')).toBe(beforeLeft - 11);
  expect(await attr(page, 'player-reaction'), 'the mirrored hit is no knockdown').toBe('light');
  await page.keyboard.up('ArrowDown');
  await canvasShot(page, info, 'versus-p2-after');

  expect(errors).toEqual([]);
});

test('the standalone fight host answers the pad and a real multi-touch crouch + Light', async ({ page }, info: TestInfo) => {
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

  // Standard pad: hold D-pad Down (13) and press the light button (0).
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, false));
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
  await page.clock.runFor(60);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(13, true));
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, true));
  expect(await collectActionPoses(page, 'player', 'officerCrouchPunch'), 'the pad draws the whole punch').toEqual([0, 1, 0]);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, false));
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(13, false));
  await finishAction(page, 'player');
  await page.clock.runFor(200);

  // Real multi-touch: hold the touch Down button and tap the Light button.
  const downBox = await page.locator('button[data-input="down"]').boundingBox();
  const lightBox = await page.locator('button[data-input="light"]').boundingBox();
  expect(downBox && lightBox, 'the touch panel exposes the crouch and light buttons').toBeTruthy();
  const downPoint = { x: downBox!.x + downBox!.width / 2, y: downBox!.y + downBox!.height / 2 };
  const lightPoint = { x: lightBox!.x + lightBox!.width / 2, y: lightBox!.y + lightBox!.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchEnd', points: { x: number; y: number; id: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await touch('touchStart', [{ ...downPoint, id: 1 }]);
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await touch('touchStart', [{ ...downPoint, id: 1 }, { ...lightPoint, id: 2 }]);
  const touchPoses = await collectActionPoses(page, 'player', 'officerCrouchPunch');
  await touch('touchEnd', [{ ...lightPoint, id: 2 }]);
  await touch('touchEnd', [{ ...downPoint, id: 1 }]);
  expect(touchPoses, 'the touch gesture plays the whole punch').toEqual([0, 1, 0]);
  await finishAction(page, 'player');
  await page.clock.runFor(120);
  expect(['0', '1']).toContain(await attr(page, 'player-pose'));
  await canvasShot(page, info, 'fight-touch-punch');
  expect(errors).toEqual([]);
});

test('the Officer practice seat stages the crouch punch and its guide row', async ({ page }, info: TestInfo) => {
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
  await expect(guide).toContainText('ПРЯМОЙ РУКОЙ ИЗ ПРИСЕДА');
  await expect(guide).toContainText('↓ + J');
  await page.locator('#resume').click();
  await page.clock.runFor(120);
  // Close in and perform the crouching punch with real keys.
  for (let i = 0; i < 100 && (await gap(page)) > 260; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(80);
    await page.keyboard.up('KeyD');
  }
  await page.clock.runFor(120);
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await page.keyboard.down('KeyJ');
  expect(await collectActionPoses(page, 'player', 'officerCrouchPunch', async pose => {
    if (pose === 1) await canvasShot(page, info, 'practice-officer-contact');
  })).toEqual([0, 1, 0]);
  await page.keyboard.up('KeyJ');
  await finishAction(page, 'player');
  await expect(arena(page)).toHaveAttribute('data-player-pose', '11');
  await page.keyboard.up('KeyS');
  expect(errors).toEqual([]);
});

test('the DEV animation viewer plays the same crouch-punch scene', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'viewer deep link');
  await page.clock.install({ time: new Date('2026-12-13T09:00:00Z') });
  await page.goto(`${origin}/animations.html?char=officer&id=officerCrouchPunch`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', 'officer:officerCrouchPunch:hit');
  await expect(frame).toHaveAttribute('data-sprite', /officerCrouchPunch-/);
  await expect(page.locator('#viewer-char')).toHaveValue('officer');
  await expect(page.locator('#viewer-canvas')).toBeVisible();
});
