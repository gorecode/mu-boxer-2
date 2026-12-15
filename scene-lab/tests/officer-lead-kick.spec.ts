import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { installPad, type PadWindow } from './gamepad-helpers.ts';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * The Officer's standing lead kick (#678) on the real hosts: the versus
 * two-human mirror gives both facings with the real keyboard button, the
 * standalone fight host answers the touch panel's direct Lead Kick button and
 * the standard pad, and the DEV viewer exposes the approved two-cel scene.
 * The fake clock advances the fixed model, so every assertion reads the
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
  await page.clock.install({ time: new Date('2026-12-12T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.5&lang=ru`);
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

/** Walks P1 forward until the pair is inside the standing-kick band. */
async function closeToKickRange(page: Page, target = 260): Promise<void> {
  for (let i = 0; i < 80 && (await gap(page)) > target; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(80);
    await page.keyboard.up('KeyD');
  }
  await page.clock.runFor(120);
  expect(await gap(page), 'P1 walked inside the kick band').toBeLessThanOrEqual(target + 1);
}

/** Steps until the named seat's action and reaction clear. */
async function waitReady(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 80; i++) {
    if ((await attr(page, `${seat}-action`)) === '' && (await attr(page, `${seat}-reaction`)) === '') return;
    await page.clock.runFor(50);
  }
}

/** Steps until the named seat's action clears. */
async function finishAction(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 120 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(25);
  await expect(arena(page)).toHaveAttribute(`data-${seat}-action`, '');
}

/** Steps until the named seat's reaction clears. */
async function clearReaction(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 400 && (await attr(page, `${seat}-reaction`)) !== ''; i++) await page.clock.runFor(50);
  await expect(arena(page)).toHaveAttribute(`data-${seat}-reaction`, '');
}

async function canvasFrame(page: Page): Promise<Buffer> {
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  return Buffer.from(png.split(',')[1]!, 'base64');
}

async function canvasShot(page: Page, info: TestInfo, name: string): Promise<void> {
  writeFileSync(info.outputPath(`${name}-canvas.png`), await canvasFrame(page));
  await page.screenshot({ path: info.outputPath(`${name}.png`) });
}

/** One standing kick press as a real tap of the plain declared button, both seats' keys. */
async function kickTap(page: Page, seat: 'p1' | 'p2'): Promise<void> {
  const kick = seat === 'p1' ? 'KeyN' : 'Numpad1';
  await page.keyboard.down(kick);
  await page.clock.runFor(40);
  await page.keyboard.up(kick);
  await page.clock.runFor(60);
}

test('the keyboard kick: one clean hit on both facings, the mid block, the whiff and the distinct Down route', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'two keyboard seats');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openMirror(page);

  // Whiff from the opening distance: the kick starts, misses once, deals nothing.
  const farHp = await hp(page, 'worker');
  await kickTap(page, 'p1');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerLeadKick');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(farHp);
  expect(await attr(page, 'worker-reaction')).toBe('');
  await canvasShot(page, info, 'versus-p1-whiff');
  await page.clock.runFor(200);

  // In range: the mid contact lands exactly once, the root stays planted.
  await closeToKickRange(page);
  const startX = await num(page, 'player-x');
  const openingHp = await hp(page, 'worker');
  await kickTap(page, 'p1');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerLeadKick');
  // The active contact window runs 80..170 ms into the action; catch it for the shot.
  await page.clock.runFor(60);
  await canvasShot(page, info, 'versus-p1-contact');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(openingHp - 15);
  expect(await attr(page, 'worker-reaction')).toBe('heavy');
  expect(await num(page, 'player-x')).toBe(startX);
  expect(startX, 'P1 faces the opponent to his right').toBeLessThan(await num(page, 'worker-x'));
  await clearReaction(page, 'worker');
  await page.clock.runFor(200);

  // The standing guard is the mid block: it holds the kick out with no damage.
  await waitReady(page, 'player');
  await closeToKickRange(page);
  const guardedHp = await hp(page, 'worker');
  await page.keyboard.down('Numpad5');
  await page.clock.runFor(160);
  await kickTap(page, 'p1');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerLeadKick');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(guardedHp);
  expect(await attr(page, 'worker-reaction')).toBe('');
  await canvasShot(page, info, 'versus-p1-mid-guard');
  await page.keyboard.up('Numpad5');
  await page.clock.runFor(120);

  // The crouching command keeps its own route: Down + N is the crouch kick
  // (#680), never the standing kick.
  await waitReady(page, 'player');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(60);
  await page.keyboard.down('KeyN');
  await page.clock.runFor(40);
  await page.keyboard.up('KeyN');
  await page.clock.runFor(80);
  await page.keyboard.up('KeyN');
  expect(await attr(page, 'player-action')).toBe('officerCrouchKick');
  await finishAction(page, 'player');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(200);

  // The mirrored plain button: P2 taps his own kick key and lands the same kick.
  await waitReady(page, 'worker');
  const playerHp = await hp(page, 'player');
  for (let i = 0; i < 80 && (await gap(page)) > 260; i++) {
    await page.keyboard.down('ArrowLeft');
    await page.clock.runFor(80);
    await page.keyboard.up('ArrowLeft');
  }
  await page.clock.runFor(120);
  const p2Start = await num(page, 'worker-x');
  expect(p2Start, 'P2 faces the opponent to his left').toBeGreaterThan(await num(page, 'player-x'));
  await kickTap(page, 'p2');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'officerLeadKick');
  await page.clock.runFor(60);
  await canvasShot(page, info, 'versus-p2-contact');
  await finishAction(page, 'worker');
  expect(await hp(page, 'player')).toBe(playerHp - 15);
  expect(await attr(page, 'player-reaction')).toBe('heavy');
  expect(await num(page, 'worker-x')).toBe(p2Start);
  await clearReaction(page, 'player');

  // A short continuous clip of the real button on the real canvas, both facings.
  await closeToKickRange(page);
  const clipDir = info.outputPath('clip');
  mkdirSync(clipDir, { recursive: true });
  let clipFrame = 0;
  const snap = async (): Promise<void> => {
    await page.clock.runFor(25);
    writeFileSync(path.join(clipDir, `frame-${String(clipFrame++).padStart(3, '0')}.png`), await canvasFrame(page));
  };
  for (let i = 0; i < 10; i++) await snap();
  await page.keyboard.down('KeyN');
  await page.clock.runFor(20);
  await page.keyboard.up('KeyN');
  for (let i = 0; i < 26; i++) await snap();
  await finishAction(page, 'player');
  await clearReaction(page, 'worker');
  await page.clock.runFor(300);
  for (let i = 0; i < 10; i++) await snap();
  await page.keyboard.down('Numpad1');
  await page.clock.runFor(20);
  await page.keyboard.up('Numpad1');
  for (let i = 0; i < 26; i++) await snap();
  await finishAction(page, 'worker');
  for (let i = 0; i < 10; i++) await snap();

  expect(errors).toEqual([]);
});

test('the practice host answers the touch panel and the standard pad with the standing kick', async ({ page }, info: TestInfo) => {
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

  // The shared Lead Kick button is on the Officer panel; a plain tap starts
  // the standing kick with no direction held.
  const kickButton = page.locator('button[data-input="leadKick"]');
  await expect(kickButton).toBeVisible();
  await kickButton.dispatchEvent('pointerdown', { pointerId: 2 });
  await page.clock.runFor(40);
  await kickButton.dispatchEvent('pointerup', { pointerId: 2 });
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerLeadKick');
  for (let i = 0; i < 40 && (await attr(page, 'player-cel')) !== 'active'; i++) await page.clock.runFor(10);
  await canvasShot(page, info, 'touch-kick-contact');
  await page.clock.runFor(600);
  await finishAction(page, 'player');
  await page.clock.runFor(300);

  // The same plain press through the standard pad: the first front wakes the
  // poller (its press starts and finishes the plain light), then the front
  // kick face button.
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(0, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(0, false));
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
  await finishAction(page, 'player');
  await page.clock.runFor(300);
  // The default pad profile binds the Lead Kick to the East face button (index 1).
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(1, true));
  await page.clock.runFor(40);
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(1, false));
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerLeadKick');
  await finishAction(page, 'player');
  await canvasShot(page, info, 'pad-kick-start');
  expect(errors).toEqual([]);
});

test('the DEV animation viewer plays the approved standing-kick scene', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-12T09:00:00Z') });
  await page.goto(`${origin}/animations.html?char=officer&id=officerLeadKick`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', 'officer:officerLeadKick:hit');
  await expect(frame).toHaveAttribute('data-sprite', /officerLeadKick-[01]/);
  await expect(page.locator('#viewer-char')).toHaveValue('officer');
});
