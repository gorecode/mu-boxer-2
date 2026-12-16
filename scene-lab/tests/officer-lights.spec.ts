import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { installPad, type PadWindow } from './gamepad-helpers.ts';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * The Officer's standalone light punches (#651) on the real hosts: the versus
 * two-human mirror gives both facings and a real held guard, the standalone
 * fight host answers the keyboard, touch pointer and the standard pad, and the
 * DEV animation viewer exposes both approved clips. The fake clock advances the
 * fixed model, so every assertion reads the authoritative arena diagnostics.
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
  await page.clock.install({ time: new Date('2026-12-12T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-12T10:00:00Z'));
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

/** Walks P1 forward until the pair is inside the light's reach. */
async function closeToLightRange(page: Page, target = 380): Promise<void> {
  for (let i = 0; i < 80 && (await gap(page)) > target; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(80);
    await page.keyboard.up('KeyD');
  }
  // The walk bursts are forward taps: let the shared forward-forward window
  // expire so the next plain Light stays the standalone light (#733).
  await page.clock.runFor(320);
  expect(await gap(page), 'P1 walked inside the light band').toBeLessThanOrEqual(target + 1);
}

/** Steps until the named seat's action and reaction clear. */
async function waitReady(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if ((await attr(page, `${seat}-action`)) === '' && (await attr(page, `${seat}-reaction`)) === '') return;
    await page.clock.runFor(50);
  }
}

/** Steps until the named seat's action clears. */
async function finishAction(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 60 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(25);
  await expect(arena(page)).toHaveAttribute(`data-${seat}-action`, '');
}

async function canvasFrame(page: Page): Promise<Buffer> {
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  return Buffer.from(png.split(',')[1]!, 'base64');
}

async function canvasShot(page: Page, info: TestInfo, name: string): Promise<void> {
  writeFileSync(info.outputPath(`${name}-canvas.png`), await canvasFrame(page));
  await page.screenshot({ path: info.outputPath(`${name}.png`) });
}

test('the keyboard light: one left and one right on both facings, the left footprint and the right plant', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'two keyboard seats');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openMirror(page);

  // P1 (right-facing): the first plain Light is the left, it lands once and keeps its forward footprint.
  await closeToLightRange(page);
  const startX = await num(page, 'player-x');
  const openingHp = await hp(page, 'worker');
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'lightLeft');
  await page.clock.runFor(80);
  await canvasShot(page, info, 'versus-p1-left-contact');
  await finishAction(page, 'player');
  const leftAdvance = (await num(page, 'player-x')) - startX;
  expect(leftAdvance, 'the left advances the registered step once').toBeGreaterThan(35);
  expect(leftAdvance).toBeLessThan(38);
  expect(await hp(page, 'worker')).toBe(openingHp - 9);
  await page.clock.runFor(120);

  // The isolated next press is the right; it starts and ends on the reached stance.
  const settledX = await num(page, 'player-x');
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'lightRight');
  await expect.poll(() => num(page, 'player-x')).toBeCloseTo(settledX, 0);
  await canvasShot(page, info, 'versus-p1-right-contact');
  await finishAction(page, 'player');
  expect(await num(page, 'player-x'), 'the right stays planted').toBeCloseTo(settledX, 0);
  expect(await hp(page, 'worker')).toBe(openingHp - 9 - 10);

  // P2 (left-facing mirror): a fresh alternation starts on the left, then the right.
  await waitReady(page, 'worker');
  await closeToLightRange(page);
  const p2Start = await num(page, 'worker-x');
  const p2Hp = await hp(page, 'player');
  await tapKey(page, 'Numpad7');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'lightLeft');
  await page.clock.runFor(60);
  await canvasShot(page, info, 'versus-p2-left-contact');
  await finishAction(page, 'worker');
  expect((await num(page, 'worker-x')) - p2Start, 'the mirrored left advances its own facing').toBeLessThan(-35);
  expect(await hp(page, 'player')).toBe(p2Hp - 9);
  await page.clock.runFor(120);
  const p2Settled = await num(page, 'worker-x');
  await tapKey(page, 'Numpad7');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'lightRight');
  await finishAction(page, 'worker');
  expect((await num(page, 'worker-x')) - p2Settled, 'the mirrored right stays planted').toBeCloseTo(0, 0);
  expect(await hp(page, 'player')).toBe(p2Hp - 9 - 10);

  // A real held guard stops the left without health damage; the step still plays.
  await waitReady(page, 'worker');
  await closeToLightRange(page);
  await page.keyboard.down('Numpad5');
  await page.clock.runFor(120);
  const guardedX = await num(page, 'player-x');
  const guardedHp = await hp(page, 'worker');
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'lightLeft');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(guardedHp);
  expect(await num(page, 'player-x')).toBeGreaterThan(guardedX + 35);
  await canvasShot(page, info, 'versus-p1-left-guarded');
  await page.keyboard.up('Numpad5');
  await page.clock.runFor(100);

  // The two shot chords still take their aims; a plain press after recovery stays the light.
  const beforeShot = await gap(page);
  await page.keyboard.down('KeyA');
  await page.clock.runFor(80);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(80);
  await page.keyboard.down('KeyD');
  await page.clock.runFor(60);
  await page.keyboard.down('KeyJ');
  await page.clock.runFor(40);
  await page.keyboard.up('KeyJ');
  await page.keyboard.up('KeyD');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'shot');
  await page.clock.runFor(320);
  expect(Number(await page.locator('#player-ammo-value').textContent()), 'the shot release spends one cartridge').toBe(5);
  await finishAction(page, 'player');
  await page.clock.runFor(1200);
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'lightRight', { timeout: 5000 });
  await finishAction(page, 'player');
  expect(beforeShot).toBeGreaterThan(0);

  // A short continuous clip of the two isolated presses on the real canvas.
  await closeToLightRange(page);
  const clipDir = info.outputPath('clip');
  mkdirSync(clipDir, { recursive: true });
  let clipFrame = 0;
  const snap = async (): Promise<void> => {
    await page.clock.runFor(25);
    writeFileSync(path.join(clipDir, `frame-${String(clipFrame++).padStart(3, '0')}.png`), await canvasFrame(page));
  };
  for (let i = 0; i < 8; i++) await snap();
  const clipStart = await num(page, 'player-x');
  await page.keyboard.down('KeyJ');
  await page.clock.runFor(25);
  await page.keyboard.up('KeyJ');
  for (let i = 0; i < 20; i++) await snap();
  await finishAction(page, 'player');
  for (let i = 0; i < 6; i++) await snap();
  await page.keyboard.down('KeyJ');
  await page.clock.runFor(25);
  await page.keyboard.up('KeyJ');
  for (let i = 0; i < 20; i++) await snap();
  await finishAction(page, 'player');
  expect(await num(page, 'player-x')).toBeGreaterThan(clipStart);

  expect(errors).toEqual([]);
});

test('the standalone fight host answers plain Light from touch and the standard pad', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'pointer and controlled pad routes');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await installPad(page);
  await page.clock.install({ time: new Date('2026-12-12T09:00:00Z') });
  await page.goto(`${origin}/fight.html?renderScale=0.25`);
  await page.locator('#lineup-p1').selectOption('officer');
  // A click before the boot art load ends re-enters the loader instead of
  // starting the fight, so wait for the ready label like the other hosts.
  await expect(page.locator('#start')).toHaveText(/НАЧАТЬ БОЙ/, { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-12T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'officer');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.locator('.arena-shell').focus();

  // The Officer touch panel keeps the shared Light button; its tap starts the left.
  const lightButton = page.locator('button[data-input="light"]');
  await expect(lightButton).toBeVisible();
  await lightButton.click();
  await page.clock.runFor(80);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'lightLeft');
  await canvasShot(page, info, 'touch-left-start');
  await finishAction(page, 'player');
  await page.clock.runFor(300);
  // The second isolated tap takes the right.
  await lightButton.click();
  await page.clock.runFor(80);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'lightRight');
  await finishAction(page, 'player');
  await page.clock.runFor(300);

  // The same press through the standard pad (A/×, index 0) after waking the poller.
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, false));
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, false));
  await page.clock.runFor(60);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'lightLeft');
  await canvasShot(page, info, 'pad-left-start');
  await finishAction(page, 'player');
  expect(errors).toEqual([]);
});

test('the DEV animation viewer plays both standalone light scenes', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'viewer deep link');
  await page.clock.install({ time: new Date('2026-12-12T09:00:00Z') });
  await page.goto(`${origin}/animations.html?char=officer&id=lightLeft`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', 'officer:lightLeft:hit');
  await expect(frame).toHaveAttribute('data-sprite', /officerLight-[012]/);
  await expect(page.locator('#viewer-char')).toHaveValue('officer');
  await page.goto(`${origin}/animations.html?char=officer&id=lightRight`);
  await expect(frame).toHaveAttribute('data-scene', 'officer:lightRight:hit');
  await expect(frame).toHaveAttribute('data-sprite', /officerLight-[34]/);
});
