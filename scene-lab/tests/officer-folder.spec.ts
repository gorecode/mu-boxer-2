import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { installPad, type PadWindow } from './gamepad-helpers.ts';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * The Officer's Case Closed folder throw (#733) on the real hosts: the versus host
 * gives the default keyboard chord on both facings with a real held guard and a
 * real crouch, the standalone fight host answers the touch panel and the standard
 * pad, and the DEV animation viewer exposes the same approved composite scene. The
 * fake clock advances the fixed model, so every assertion reads the authoritative
 * arena diagnostics.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/design/issue-733/shots');
const CAPTURED = new Set(['folder-windup', 'folder-flight', 'folder-hit', 'folder-guard', 'folder-crouch', 'folder-mirrored', 'folder-windup-closeup', 'folder-flight-closeup', 'folder-hit-closeup']);
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const hp = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${seat}-hp`).textContent())?.split('/')[0]?.trim());
const guard = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number(await page.locator(`#${seat}-guard`).getAttribute('aria-valuenow'));
const gap = async (page: Page): Promise<number> => (await num(page, 'worker-x')) - (await num(page, 'player-x'));

const settings = JSON.stringify({
  version: 1, locale: 'ru', soundEnabled: false, difficulty: 'warmup',
  dev: { showHitboxes: false, combatCameraEnabled: false },
});

/** One versus launch with an explicit lineup and two human keyboard seats on the fake clock. */
async function openVersus(page: Page, p1: 'officer' | 'boxer', p2: 'officer' | 'boxer', renderScale = 0.25): Promise<void> {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await page.clock.install({ time: new Date('2026-12-14T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=${renderScale}&lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-14T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator(`#versus-card-${p1}`).click();
  await page.locator('#versus-seat-p2').click();
  await page.locator(`#versus-card-${p2}`).click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-lineup', `${p1}-${p2}`);
  for (let i = 0; i < 100 && (await attr(page, 'phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
}

/** Walks P1 (or P2) forward or back until the pair reaches the requested gap. */
async function walkToGap(page: Page, target: number, seat: 'p1' | 'p2' = 'p1'): Promise<number> {
  for (let i = 0; i < 120; i++) {
    const distance = await gap(page);
    if (Math.abs(distance - target) <= 12) break;
    const closer = distance > target;
    const key = seat === 'p1' ? closer ? 'KeyD' : 'KeyA' : closer ? 'ArrowLeft' : 'ArrowRight';
    await page.keyboard.down(key);
    await page.clock.runFor(36);
    await page.keyboard.up(key);
    await page.clock.runFor(40);
  }
  const distance = await gap(page);
  expect(Math.abs(distance - target), `the pair reached the ${target} px starting distance (${distance.toFixed(1)})`).toBeLessThanOrEqual(16);
  return distance;
}

/** Types the forward, forward + light folder chord with the seat's own keyboard bindings. */
async function throwFolder(page: Page, seat: 'p1' | 'p2'): Promise<void> {
  const forward = seat === 'p1' ? 'KeyD' : 'ArrowLeft';
  const light = seat === 'p1' ? 'KeyJ' : 'Numpad7';
  for (let i = 0; i < 2; i++) {
    await page.keyboard.down(forward);
    await page.clock.runFor(16);
    await page.keyboard.up(forward);
    await page.clock.runFor(24);
  }
  await page.keyboard.press(light);
  await page.clock.runFor(40);
}

/** Steps until the named seat's action clears. */
async function finishAction(page: Page, seat: 'p1' | 'p2'): Promise<void> {
  for (let i = 0; i < 100 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(25);
  expect(await attr(page, `${seat}-action`), `the ${seat} action completes`).toBe('');
}

/** Polls one diagnostic until it matches; returns the value. */
async function waitFor(page: Page, key: string, match: RegExp | string, limit = 120): Promise<string> {
  for (let i = 0; i < limit; i++) {
    const value = await attr(page, key);
    if (typeof match === 'string' ? value === match : match.test(value)) return value;
    await page.clock.runFor(20);
  }
  const value = await attr(page, key);
  expect(value, `the ${key} diagnostic reaches ${String(match)}`).toMatch(match);
  return value;
}

/** Shell viewport, full page, the exact Canvas raster and the diagnostics of one captured moment. */
async function capture(page: Page, info: TestInfo, name: string): Promise<void> {
  await page.locator('.arena-shell').screenshot({ path: info.outputPath(`${name}.png`) });
  await page.screenshot({ path: info.outputPath(`${name}-full.png`) });
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  writeFileSync(info.outputPath(`${name}-canvas.png`), Buffer.from(png.split(',')[1]!, 'base64'));
  writeFileSync(info.outputPath(`${name}.json`), JSON.stringify({
    playerX: await attr(page, 'player-x'), playerFacing: await attr(page, 'player-facing'),
    playerAction: await attr(page, 'player-action'), playerCel: await attr(page, 'player-cel'),
    playerReaction: await attr(page, 'player-reaction'),
    workerX: await attr(page, 'worker-x'), workerFacing: await attr(page, 'worker-facing'),
    workerAction: await attr(page, 'worker-action'), workerCel: await attr(page, 'worker-cel'),
    workerReaction: await attr(page, 'worker-reaction'), workerBlocking: await attr(page, 'worker-blocking'),
    folders: await attr(page, 'folders'), folderOwner: await attr(page, 'folder-owner'),
    folderX: await attr(page, 'folder-x'), folderY: await attr(page, 'folder-y'), folderAge: await attr(page, 'folder-age'),
    playerHp: await hp(page, 'player'), workerHp: await hp(page, 'worker'),
    playerGuard: await guard(page, 'player'), workerGuard: await guard(page, 'worker'),
    phase: await attr(page, 'phase'), time: await attr(page, 'time'),
  }, null, 1));
  if (process.env.CAPTURE_OFFICER_FOLDER === '1' && CAPTURED.has(name)) {
    mkdirSync(shots, { recursive: true });
    for (const suffix of ['.png', '-full.png', '-canvas.png', '.json']) {
      copyFileSync(info.outputPath(`${name}${suffix}`), path.join(shots, `${name}${suffix}`));
    }
  }
}

/** A native-raster crop around one world point: the prop and papers stay sharp for review. */
async function closeup(page: Page, info: TestInfo, name: string, worldX: number, worldY: number): Promise<void> {
  const box = await page.locator('#arena').boundingBox();
  if (!box) throw new Error('The arena has no box');
  const scaleX = box.width / 1600, scaleY = box.height / 900;
  await page.screenshot({
    path: info.outputPath(`${name}.png`),
    clip: {
      x: Math.max(0, box.x + (worldX - 260) * scaleX), y: Math.max(0, box.y + (worldY - 220) * scaleY),
      width: Math.min(box.width, 560 * scaleX), height: Math.min(box.height, 420 * scaleY),
    },
  });
  if (process.env.CAPTURE_OFFICER_FOLDER === '1' && CAPTURED.has(name)) {
    mkdirSync(shots, { recursive: true });
    copyFileSync(info.outputPath(`${name}.png`), path.join(shots, `${name}.png`));
  }
}

test('the keyboard throw: readable windup, spin, clean hit and papers from the same distance', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'two keyboard seats');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openVersus(page, 'officer', 'boxer');

  // The opening 740 px is inside the folder band; the approved staging sits at 700.
  const startGap = await walkToGap(page, 700);
  const openingHp = await hp(page, 'worker');
  await throwFolder(page, 'p1');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'folder');
  // The held folder is a readable part of the windup (the approved windup key is
  // officerLight-3); no pass exists before the boundary.
  await expect(arena(page)).toHaveAttribute('data-player-pose', '3');
  expect(await attr(page, 'folders'), 'no folder exists before the release boundary').toBe('0');
  await capture(page, info, 'folder-windup');
  // The release starts the visible slow pass on the high line.
  await waitFor(page, 'folders', '1');
  await page.clock.runFor(120);
  const flightY = await num(page, 'folder-y');
  expect(await attr(page, 'folder-owner'), 'the pass belongs to the throwing seat').toBe('player');
  expect(flightY, 'the pass rides the high line').toBeGreaterThan(425);
  expect(flightY, 'the pass stays below the head top and above a crouch').toBeLessThan(480);
  await capture(page, info, 'folder-flight');
  // The papers and the light reaction mark the single physical contact.
  await waitFor(page, 'worker-reaction', 'light');
  expect(await attr(page, 'folders'), 'the contact consumes the folder').toBe('0');
  await capture(page, info, 'folder-hit');
  await finishAction(page, 'p1');
  expect(await hp(page, 'worker'), `the clean hit takes the provisional 18 from the ${startGap} px start`).toBe(openingHp - 18);
  expect(await guard(page, 'worker'), 'a clean hit does not spend the guard meter').toBe(100);

  // A real held guard on the far seat meets the pass as the ordinary block.
  await page.clock.runFor(300);
  await walkToGap(page, 700);
  await page.keyboard.down('Numpad5');
  await page.clock.runFor(120);
  const guarded = await hp(page, 'worker');
  const guardBefore = await guard(page, 'worker');
  await throwFolder(page, 'p1');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'folder');
  await waitFor(page, 'worker-reaction', 'guard');
  await capture(page, info, 'folder-guard');
  await finishAction(page, 'p1');
  await page.keyboard.up('Numpad5');
  expect(await hp(page, 'worker'), 'the ordinary guard takes no health damage').toBe(guarded);
  expect(await guard(page, 'worker'), 'the ordinary guard spends its meter').toBeLessThan(guardBefore);
  expect(await attr(page, 'folders'), 'the guarded contact consumes the folder too').toBe('0');

  // A crouch read ducks under the high line: no contact, no damage, the pass expires.
  await page.clock.runFor(300);
  await walkToGap(page, 700);
  const crouched = await hp(page, 'worker');
  await throwFolder(page, 'p1');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'folder');
  await page.keyboard.down('ArrowDown');
  await waitFor(page, 'folders', '1');
  await expect(arena(page)).toHaveAttribute('data-worker-reaction', '');
  // The folder leaves the world at its authored range; the crouch keeps full health.
  for (let i = 0; i < 120 && (await attr(page, 'folders')) !== '0'; i++) await page.clock.runFor(20);
  await capture(page, info, 'folder-crouch');
  await page.keyboard.up('ArrowDown');
  await finishAction(page, 'p1');
  expect(await attr(page, 'folders'), 'the crouch-under pass expires').toBe('0');
  expect(await hp(page, 'worker'), 'the crouch-under takes no damage').toBe(crouched);
  expect(await attr(page, 'worker-reaction'), 'the crouch-under gives no reaction').toBe('');

  expect(errors).toEqual([]);
});

test('the approved prop reads at the native raster', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'two keyboard seats');
  test.setTimeout(180_000);
  await openVersus(page, 'officer', 'boxer', 1);
  await walkToGap(page, 700);
  await throwFolder(page, 'p1');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'folder');
  await expect(arena(page)).toHaveAttribute('data-player-pose', '3');
  // The held folder sits at the approved hand point ahead of the thrower.
  await closeup(page, info, 'folder-windup-closeup', (await num(page, 'player-x')) + 120, 820 - 421);
  await waitFor(page, 'folders', '1');
  await page.clock.runFor(140);
  // The pass keeps its sharp silhouette on the high line.
  await closeup(page, info, 'folder-flight-closeup', await num(page, 'folder-x'), 820 - (await num(page, 'folder-y')));
  await waitFor(page, 'worker-reaction', 'light');
  // The approved papers leave the folder at the physical contact.
  await closeup(page, info, 'folder-hit-closeup', (await num(page, 'worker-x')) - 70, 820 - 445);
});

test('the mirrored seat throws the same approved pass', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'two keyboard seats');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openVersus(page, 'boxer', 'officer');
  await walkToGap(page, 700);
  const before = await hp(page, 'player');
  await throwFolder(page, 'p2');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'folder');
  await waitFor(page, 'folders', '1');
  await page.clock.runFor(120);
  expect(await attr(page, 'folder-owner')).toBe('worker');
  await capture(page, info, 'folder-mirrored');
  await waitFor(page, 'player-reaction', 'light');
  await finishAction(page, 'p2');
  expect(await hp(page, 'player'), 'the mirrored contact takes the same provisional 18').toBe(before - 18);
  expect(errors).toEqual([]);
});

test('the standalone fight host answers the chord from touch and the standard pad', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'pointer and controlled pad routes');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await installPad(page);
  await page.clock.install({ time: new Date('2026-12-14T09:00:00Z') });
  await page.goto(`${origin}/fight.html?renderScale=0.25`);
  await page.locator('#lineup-p1').selectOption('officer');
  await expect(page.locator('#start')).toHaveText(/НАЧАТЬ БОЙ/, { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-14T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'officer');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.locator('.arena-shell').focus();

  // Touch: two taps of the forward direction and the Light panel button.
  const right = page.locator('button[data-input="right"]');
  const light = page.locator('button[data-input="light"]');
  await expect(right).toBeVisible();
  await expect(light).toBeVisible();
  await right.click();
  await page.clock.runFor(24);
  await right.click();
  await page.clock.runFor(24);
  await light.click();
  await page.clock.runFor(60);
  await expect(arena(page), 'the touch chord starts Case Closed').toHaveAttribute('data-player-action', 'folder');
  await finishAction(page, 'p1');
  await page.clock.runFor(500);

  // The same chord through the standard pad: D-pad right twice and A/×.
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, false));
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(15, true));
    await page.clock.runFor(24);
    await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(15, false));
    await page.clock.runFor(24);
  }
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, true));
  await page.clock.runFor(40);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, false));
  await page.clock.runFor(60);
  await expect(arena(page), 'the pad chord starts Case Closed').toHaveAttribute('data-player-action', 'folder');
  await finishAction(page, 'p1');
  expect(errors).toEqual([]);
});

test('the DEV animation viewer plays the approved composite scene', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'viewer deep link');
  await page.clock.install({ time: new Date('2026-12-14T09:00:00Z') });
  await page.goto(`${origin}/animations.html?char=officer&id=folder`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', 'officer:folder:hit');
  await expect(frame).toHaveAttribute('data-sprite', /officerLight-(2|3|4)/);
  await expect(page.locator('#viewer-char')).toHaveValue('officer');
});

test('the pause reference teaches the playable binding on both seats', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'keyboard seats');
  await openVersus(page, 'officer', 'officer');
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  await page.locator('#versus-guide-p1').click();
  const p1Row = page.locator('#versus-guide-list li').filter({ hasText: 'ДЕЛО ЗАКРЫТО' });
  await expect(p1Row).toHaveText(/→ ×2 \+ J$/);
  await page.locator('#versus-guide-p2').click();
  const p2Row = page.locator('#versus-guide-list li').filter({ hasText: 'ДЕЛО ЗАКРЫТО' });
  await expect(p2Row).toHaveText(/← ×2 \+ Num 7$/);
});
