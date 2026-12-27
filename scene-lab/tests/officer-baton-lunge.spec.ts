import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { copyFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { installPad, type PadWindow } from './gamepad-helpers.ts';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * The Officer's closing baton lunge (#734) on the real hosts: the versus host
 * gives the keyboard chord on both facings and a real held guard, the standalone
 * fight host answers the touch panel and the standard pad, and the DEV animation
 * viewer exposes the same composite scene. The fake clock advances the fixed
 * model, so every assertion reads the authoritative arena diagnostics.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-734', 'shots');
const CAPTURED = new Set(['lunge-hit', 'lunge-guard', 'lunge-whiff', 'lunge-mirrored', 'lunge-corner']);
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

/** One versus launch with an explicit lineup and two human keyboard seats on the fake clock. */
async function openVersus(page: Page, p1: 'officer' | 'boxer', p2: 'officer' | 'boxer'): Promise<void> {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await page.clock.install({ time: new Date('2026-12-14T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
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

/** Types the forward, forward + heavy lunge chord with the seat's own keyboard bindings. */
async function lunge(page: Page, seat: 'p1' | 'p2'): Promise<void> {
  const forward = seat === 'p1' ? 'KeyD' : 'ArrowLeft';
  const heavy = seat === 'p1' ? 'KeyK' : 'Numpad9';
  for (let i = 0; i < 2; i++) {
    await page.keyboard.down(forward);
    await page.clock.runFor(16);
    await page.keyboard.up(forward);
    await page.clock.runFor(24);
  }
  await page.keyboard.press(heavy);
  await page.clock.runFor(40);
}

/** Steps until the named seat's action clears. */
async function finishAction(page: Page, seat: 'p1' | 'p2'): Promise<void> {
  for (let i = 0; i < 80 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(25);
  expect(await attr(page, `${seat}-action`), `the ${seat} action completes`).toBe('');
}

/** Polls one diagnostic until it matches; returns the value. */
async function waitFor(page: Page, key: string, match: RegExp | string, limit = 80): Promise<string> {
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
    playerHp: await hp(page, 'player'), workerHp: await hp(page, 'worker'),
    phase: await attr(page, 'phase'), time: await attr(page, 'time'),
  }, null, 1));
  if (process.env.CAPTURE_OFFICER_LUNGE === '1' && CAPTURED.has(name)) {
    for (const suffix of ['.png', '-full.png', '-canvas.png', '.json']) {
      copyFileSync(info.outputPath(`${name}${suffix}`), path.join(shots(), `${name}${suffix}`));
    }
  }
}

test('the keyboard lunge: hit, guard, retreat and the wall corner from the same distance', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'two keyboard seats');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openVersus(page, 'officer', 'boxer');

  // The opening 740 px is outside the stationary baton; the test walks into the
  // 640 px starting distance where both the hit and the guard meet the thrust.
  const startGap = await walkToGap(page, 640);
  const openingHp = await hp(page, 'worker');
  const before = await num(page, 'player-x');
  await lunge(page, 'p1');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'batonLunge');
  // The contact draws the extended baton and lands once.
  await waitFor(page, 'worker-reaction', 'heavy');
  await capture(page, info, 'lunge-hit');
  await finishAction(page, 'p1');
  expect(await hp(page, 'worker'), `the mid contact takes the provisional 22 from the ${startGap} px start`).toBe(openingHp - 22);
  const advanced = (await num(page, 'player-x')) - before;
  expect(advanced, 'the Officer advanced farther than the stationary reach').toBeGreaterThan(180);
  expect(advanced).toBeLessThan(270);

  // A real held guard on the far seat stops the slide in front of the defender.
  await walkToGap(page, 640);
  await page.keyboard.down('Numpad5');
  await page.clock.runFor(120);
  const guarded = await hp(page, 'worker');
  const guardStart = await num(page, 'player-x');
  await lunge(page, 'p1');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'batonLunge');
  await waitFor(page, 'worker-reaction', 'guard');
  await capture(page, info, 'lunge-guard');
  await finishAction(page, 'p1');
  await page.keyboard.up('Numpad5');
  expect(await hp(page, 'worker'), 'the guard stops the lunge without health damage').toBe(guarded);
  const guardTravel = (await num(page, 'player-x')) - guardStart;
  expect(guardTravel, 'the guard stops the slide before its full travel').toBeLessThan(230);
  expect(await gap(page), 'the officer stays in front of the defender').toBeGreaterThan(140 - 1);

  // A retreat leaves visible clearance at full reach: the whole slide plays, the
  // defender is outside the extended baton and takes nothing. He starts with room
  // behind him so the retreat, not the wall, is what leaves the lunge empty.
  await page.clock.runFor(300);
  await page.keyboard.down('ArrowLeft');
  for (let i = 0; i < 60 && (await num(page, 'worker-x')) > 1050; i++) await page.clock.runFor(60);
  await page.keyboard.up('ArrowLeft');
  await walkToGap(page, 640);
  await page.keyboard.down('ArrowRight');
  const whiffHp = await hp(page, 'worker');
  const whiffStart = await num(page, 'player-x');
  await lunge(page, 'p1');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'batonLunge');
  await page.clock.runFor(460);
  await capture(page, info, 'lunge-whiff');
  const clearance = await gap(page);
  await finishAction(page, 'p1');
  await page.keyboard.up('ArrowRight');
  expect(await hp(page, 'worker'), 'the retreat leaves the lunge empty').toBe(whiffHp);
  const whiffTravel = (await num(page, 'player-x')) - whiffStart;
  expect(whiffTravel, 'the whiff completes the bounded slide').toBeGreaterThan(235);
  expect(whiffTravel).toBeLessThan(270);
  expect(clearance, 'the defender keeps visible clearance at full reach').toBeGreaterThan(560);

  // Corner: the guard is backed into the arena wall; the slide stops in front of
  // him, the officer never leaves the arena and the guard keeps full health.
  await page.keyboard.down('ArrowRight');
  for (let i = 0; i < 60 && (await num(page, 'worker-x')) < 1370; i++) await page.clock.runFor(60);
  await page.keyboard.up('ArrowRight');
  await page.keyboard.down('Numpad5');
  await walkToGap(page, 640);
  await page.clock.runFor(120);
  const cornerHp = await hp(page, 'worker');
  const wallStart = await num(page, 'player-x');
  await lunge(page, 'p1');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'batonLunge');
  await waitFor(page, 'worker-reaction', 'guard');
  await capture(page, info, 'lunge-corner');
  await finishAction(page, 'p1');
  await page.keyboard.up('Numpad5');
  expect(await hp(page, 'worker'), 'the wall guard keeps full health').toBe(cornerHp);
  expect(await num(page, 'player-x'), 'the officer keeps the arena bounds').toBeLessThanOrEqual(1385.1);
  expect(await num(page, 'player-x') - wallStart, 'the wall guard stops the slide').toBeLessThan(230);
  expect(await gap(page)).toBeGreaterThan(140 - 1);

  expect(errors).toEqual([]);
});

test('the mirrored seat gives the same closing travel and contact', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'two keyboard seats');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openVersus(page, 'boxer', 'officer');
  await walkToGap(page, 640);
  const before = await hp(page, 'player');
  await lunge(page, 'p2');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'batonLunge');
  const p2Start = await num(page, 'worker-x');
  await waitFor(page, 'player-reaction', 'heavy');
  await capture(page, info, 'lunge-mirrored');
  await finishAction(page, 'p2');
  expect(await hp(page, 'player'), 'the mirrored contact takes the same provisional 22').toBe(before - 22);
  expect(p2Start - (await num(page, 'worker-x')), 'the mirrored seat travels forward the same way').toBeGreaterThan(180);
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

  // Touch: two taps of the forward direction and the Heavy panel button.
  const right = page.locator('button[data-input="right"]');
  const heavy = page.locator('button[data-input="heavy"]');
  await expect(right).toBeVisible();
  await expect(heavy).toBeVisible();
  await right.click();
  await page.clock.runFor(24);
  await right.click();
  await page.clock.runFor(24);
  await heavy.click();
  await page.clock.runFor(60);
  await expect(arena(page), 'the touch chord starts the closing lunge').toHaveAttribute('data-player-action', 'batonLunge');
  await finishAction(page, 'p1');
  await page.clock.runFor(400);

  // The same chord through the standard pad: D-pad right twice and X/□.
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
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(2, true));
  await page.clock.runFor(40);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(2, false));
  await page.clock.runFor(60);
  await expect(arena(page), 'the pad chord starts the closing lunge').toHaveAttribute('data-player-action', 'batonLunge');
  await finishAction(page, 'p1');
  expect(errors).toEqual([]);
});

test('the DEV animation viewer plays the same composite scene', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'viewer deep link');
  await page.clock.install({ time: new Date('2026-12-14T09:00:00Z') });
  await page.goto(`${origin}/animations.html?char=officer&id=batonLunge`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', 'officer:batonLunge:hit');
  await expect(frame).toHaveAttribute('data-sprite', /officer-(1|20|21|22|23|24|27)/);
  await expect(page.locator('#viewer-char')).toHaveValue('officer');
});

test('the pause reference teaches the binding on both seats', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'keyboard seats');
  await openVersus(page, 'officer', 'officer');
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  await page.locator('#versus-guide-p1').click();
  const p1Row = page.locator('#versus-guide-list li').filter({ hasText: 'ПРОЙДЁМТЕ' });
  await expect(p1Row).toHaveText(/→ ×2 \+ K$/);
  await page.locator('#versus-guide-p2').click();
  const p2Row = page.locator('#versus-guide-list li').filter({ hasText: 'ПРОЙДЁМТЕ' });
  await expect(p2Row).toHaveText(/← ×2 \+ Num 9$/);
});
