import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { installPad, type PadWindow } from './gamepad-helpers.ts';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * The Officer's standing baton uppercut (#674) on the real hosts: the versus
 * two-human mirror gives both facings, a real held guard and both whiffs; the
 * standalone fight host answers the standard pad up + light and a real
 * multi-touch gesture on the Officer panel's up direction; the free-practice
 * seat stages the Officer; the DEV viewer exposes the same five-key scene. The
 * fake clock advances the fixed model, so every assertion reads the
 * authoritative arena diagnostics.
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

/** Walks P1 forward until the pair is inside the standing launcher's reach. */
async function closeToLauncherRange(page: Page, target = 260): Promise<void> {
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

test('the standing launcher: opening whiff, the landed launch, the held guard, the close whiff and both facings', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'two keyboard seats');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openMirror(page);

  // Opening: the mirror opens outside the launcher's reach, so the first press whiffs.
  expect(await gap(page), 'the mirror opens outside the launcher reach').toBeGreaterThan(500);
  const openingHp = await hp(page, 'worker');
  await page.keyboard.down('KeyW');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'batonUpperStand');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(openingHp);
  await page.keyboard.up('KeyW');
  await page.clock.runFor(120);

  // Inside the band the same up + Light press lands once at the 25-damage launch.
  await closeToLauncherRange(page);
  const beforeHit = await hp(page, 'worker');
  const xBefore = await num(page, 'player-x');
  await page.keyboard.down('KeyW');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'batonUpperStand');
  const poses = await collectPoses(page, 'player', async pose => {
    if (pose === 33) await canvasShot(page, info, 'versus-p1-contact');
    if (pose === 35) expect(await num(page, 'worker-y'), 'the launcher leaves the target airborne').toBeGreaterThan(0);
  });
  expect(poses, 'the launcher draws the approved five cels in order').toEqual([32, 33, 34, 35, 36]);
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(beforeHit - 25);
  expect(await num(page, 'player-x'), 'the launcher keeps the root planted').toBe(xBefore);
  await page.keyboard.up('KeyW');
  await page.clock.runFor(120);
  // Plain Light after the launcher keeps the standing alternation.
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', /light(Left|Right)/);
  await finishAction(page, 'player');

  // A real held standing guard stops the high launcher without health damage.
  await closeToLauncherRange(page);
  await page.keyboard.down('Numpad5');
  await page.clock.runFor(120);
  const guarded = await hp(page, 'worker');
  await page.keyboard.down('KeyW');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'batonUpperStand');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(guarded);
  await canvasShot(page, info, 'versus-p1-guarded');
  await page.keyboard.up('Numpad5');
  await page.keyboard.up('KeyW');
  await page.clock.runFor(120);

  // A whiff just outside the active shape: the mirrored officer's outline reaches
  // 159.4 px into the high band, so 410 px keeps the baton in the air.
  for (let i = 0; i < 200 && (await gap(page)) < 410; i++) {
    await page.keyboard.down('KeyA');
    await page.clock.runFor(40);
    await page.keyboard.up('KeyA');
  }
  await page.clock.runFor(120);
  const whiffGap = await gap(page);
  expect(whiffGap, 'the close whiff stands outside the active shape').toBeGreaterThan(400);
  const whiffHp = await hp(page, 'worker');
  await page.keyboard.down('KeyW');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'batonUpperStand');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker'), 'the close whiff deals nothing').toBe(whiffHp);
  await canvasShot(page, info, 'versus-p1-whiff');
  await page.keyboard.up('KeyW');
  await page.clock.runFor(120);

  // The mirrored left-facing seat: ArrowUp + the Numpad light rises and lands on P1.
  await closeToLauncherRange(page);
  const beforeLeft = await hp(page, 'player');
  await page.keyboard.down('ArrowUp');
  await page.clock.runFor(120);
  await tapKey(page, 'Numpad7');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'batonUpperStand');
  expect(await collectPoses(page, 'worker', async pose => {
    if (pose === 33) await canvasShot(page, info, 'versus-p2-contact');
    if (pose === 35) expect(await num(page, 'player-y'), 'the mirrored launcher leaves the target airborne').toBeGreaterThan(0);
  }), 'the mirrored launcher draws the same ladder').toEqual([32, 33, 34, 35, 36]);
  await finishAction(page, 'worker');
  expect(await hp(page, 'player')).toBe(beforeLeft - 25);
  await page.keyboard.up('ArrowUp');

  expect(errors).toEqual([]);
});

test('the standalone fight host answers the pad and a real multi-touch up + Light', async ({ page }, info: TestInfo) => {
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

  // Standard pad: hold D-pad Up (12) and press the light button (0).
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, false));
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(12, true));
  await page.clock.runFor(120);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, false));
  await expect(arena(page)).toHaveAttribute('data-player-action', 'batonUpperStand');
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(12, false));
  await finishAction(page, 'player');
  await page.clock.runFor(200);

  // Real multi-touch: hold the panel's up button and tap the light button.
  const upBox = await page.locator('button[data-input="up"]').boundingBox();
  const lightBox = await page.locator('button[data-input="light"]').boundingBox();
  expect(upBox && lightBox, 'the touch panel exposes the up direction and Light').toBeTruthy();
  const upPoint = { x: upBox!.x + upBox!.width / 2, y: upBox!.y + upBox!.height / 2 };
  const lightPoint = { x: lightBox!.x + lightBox!.width / 2, y: lightBox!.y + lightBox!.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchEnd', points: { x: number; y: number; id: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await touch('touchStart', [{ ...upPoint, id: 1 }]);
  await page.clock.runFor(120);
  await touch('touchStart', [{ ...upPoint, id: 1 }, { ...lightPoint, id: 2 }]);
  await page.clock.runFor(80);
  await touch('touchEnd', [{ ...lightPoint, id: 2 }]);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'batonUpperStand');
  await touch('touchEnd', [{ ...upPoint, id: 1 }]);
  const touchPoses = await collectPoses(page, 'player');
  expect(touchPoses, 'the touch gesture plays the whole launcher including the idle recovery').toEqual([32, 33, 34, 35, 36]);
  await finishAction(page, 'player');
  expect(['0', '1']).toContain(await attr(page, 'player-pose'));
  await canvasShot(page, info, 'fight-touch-idle');
  expect(errors).toEqual([]);
});

test('the Officer practice seat stages the standing launcher and its guide row', async ({ page }, info: TestInfo) => {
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
  await expect(guide).toContainText('АППЕРКОТ ДУБИНКОЙ СТОЯ');
  await expect(guide).toContainText('↑ + J');
  await page.locator('#resume').click();
  await page.clock.runFor(120);
  // Close in and perform the standing swing with real keys.
  for (let i = 0; i < 100 && (await gap(page)) > 260; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(80);
    await page.keyboard.up('KeyD');
  }
  await page.clock.runFor(120);
  await page.keyboard.down('KeyW');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'batonUpperStand');
  expect(await collectPoses(page, 'player')).toEqual([32, 33, 34, 35, 36]);
  await canvasShot(page, info, 'practice-officer-contact');
  await finishAction(page, 'player');
  await expect(arena(page)).toHaveAttribute('data-player-pose', /0|1/);
  await page.keyboard.up('KeyW');
  expect(errors).toEqual([]);
});

test('the DEV animation viewer plays the same standing launcher scene', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'viewer deep link');
  await page.clock.install({ time: new Date('2026-12-13T09:00:00Z') });
  await page.goto(`${origin}/animations.html?char=officer&id=batonUpperStand`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', 'officer:batonUpperStand:hit');
  await expect(frame).toHaveAttribute('data-sprite', /officer-3[2-6]/);
  await expect(page.locator('#viewer-char')).toHaveValue('officer');
  await expect(page.locator('#viewer-canvas')).toBeVisible();
});
