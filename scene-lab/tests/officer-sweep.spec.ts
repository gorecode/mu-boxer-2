import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { installPad, type PadWindow } from './gamepad-helpers.ts';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * The Officer's grounded crouching sweep (#681) on the real hosts: the versus
 * two-human mirror gives both facings and mirrored relative Back with real
 * keyboard chords, the standalone fight host answers the touch panel and the
 * standard pad, and the DEV viewer exposes the approved two-cel scene. The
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

/** Walks P1 forward until the pair is inside the sweep band. */
async function closeToSweepRange(page: Page, target = 300): Promise<void> {
  for (let i = 0; i < 80 && (await gap(page)) > target; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(80);
    await page.keyboard.up('KeyD');
  }
  await page.clock.runFor(120);
  expect(await gap(page), 'P1 walked inside the sweep band').toBeLessThanOrEqual(target + 1);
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

/** Steps until the named seat's reaction clears (a knockdown needs the wake-up). */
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

/** One grounded sweep press as a real chord: Down + relative Back held at the Lead Kick tap, all released after. */
async function sweepChord(page: Page, seat: 'p1' | 'p2'): Promise<void> {
  const [down, back, kick] = seat === 'p1' ? ['KeyS', 'KeyA', 'KeyN'] : ['ArrowDown', 'ArrowRight', 'Numpad1'];
  await page.keyboard.down(down);
  await page.keyboard.down(back);
  await page.clock.runFor(40);
  await page.keyboard.down(kick);
  await page.clock.runFor(60);
  await page.keyboard.up(kick);
  await page.keyboard.up(down);
  await page.keyboard.up(back);
  await page.clock.runFor(60);
}

test('the keyboard sweep: knockdown once on both facings, low guard, whiff and the distinct Down kick', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'two keyboard seats');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openMirror(page);

  // Whiff from the opening distance: the sweep starts, misses once, deals nothing.
  const farHp = await hp(page, 'worker');
  await sweepChord(page, 'p1');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerSweep');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(farHp);
  expect(await attr(page, 'worker-reaction')).toBe('');
  await canvasShot(page, info, 'versus-p1-whiff');
  await page.clock.runFor(200);

  // In range: the grounded contact knocks the mirror down exactly once, the root stays planted.
  await closeToSweepRange(page);
  const startX = await num(page, 'player-x');
  const openingHp = await hp(page, 'worker');
  await sweepChord(page, 'p1');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerSweep');
  // The active contact window runs 110..210 ms into the action; catch it for the shot.
  await page.clock.runFor(60);
  await canvasShot(page, info, 'versus-p1-contact');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(openingHp - 18);
  expect(await attr(page, 'worker-reaction')).toBe('down');
  expect(await num(page, 'player-x')).toBe(startX);
  expect(startX, 'P1 faces the opponent to his right').toBeLessThan(await num(page, 'worker-x'));
  await clearReaction(page, 'worker');
  await page.clock.runFor(200);

  // The low guard holds the sweep out; the standing guard cannot (shared low rule).
  await waitReady(page, 'player');
  await closeToSweepRange(page);
  const guardedHp = await hp(page, 'worker');
  await page.keyboard.down('Numpad5');
  await page.keyboard.down('ArrowDown');
  await page.clock.runFor(160);
  await sweepChord(page, 'p1');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerSweep');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(guardedHp);
  expect(await attr(page, 'worker-reaction')).not.toBe('down');
  await canvasShot(page, info, 'versus-p1-low-guard');
  await page.keyboard.up('Numpad5');
  await page.keyboard.up('ArrowDown');
  await page.clock.runFor(120);

  // Plain Down + Lead Kick stays distinct: without Back it is the short low
  // crouch kick (#680), never the sweep.
  await waitReady(page, 'player');
  await closeToSweepRange(page);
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

  // Released versus held Down: the sweep released mid-run still lands once.
  await sweepChord(page, 'p1');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerSweep');
  await page.keyboard.up('KeyS');
  await page.keyboard.up('KeyA');
  await finishAction(page, 'player');
  expect(await attr(page, 'worker-reaction')).toBe('down');
  await clearReaction(page, 'worker');
  await page.clock.runFor(400);

  // The mirrored relative Back: P2 faces left, so Back is the right arrow.
  await waitReady(page, 'worker');
  const playerHp = await hp(page, 'player');
  for (let i = 0; i < 80 && (await gap(page)) > 300; i++) {
    await page.keyboard.down('ArrowLeft');
    await page.clock.runFor(80);
    await page.keyboard.up('ArrowLeft');
  }
  await page.clock.runFor(120);
  const p2Start = await num(page, 'worker-x');
  expect(p2Start, 'P2 faces the opponent to his left').toBeGreaterThan(await num(page, 'player-x'));
  await sweepChord(page, 'p2');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'officerSweep');
  await page.clock.runFor(60);
  await canvasShot(page, info, 'versus-p2-contact');
  await finishAction(page, 'worker');
  expect(await hp(page, 'player')).toBe(playerHp - 18);
  expect(await attr(page, 'player-reaction')).toBe('down');
  expect(await num(page, 'worker-x')).toBe(p2Start);
  await clearReaction(page, 'player');

  // A short continuous clip of the real chord on the real canvas, both facings.
  await closeToSweepRange(page);
  const clipDir = info.outputPath('clip');
  mkdirSync(clipDir, { recursive: true });
  let clipFrame = 0;
  const snap = async (): Promise<void> => {
    await page.clock.runFor(25);
    writeFileSync(path.join(clipDir, `frame-${String(clipFrame++).padStart(3, '0')}.png`), await canvasFrame(page));
  };
  for (let i = 0; i < 10; i++) await snap();
  await page.keyboard.down('KeyS');
  await page.keyboard.down('KeyA');
  await page.clock.runFor(20);
  await page.keyboard.down('KeyN');
  await page.clock.runFor(20);
  await page.keyboard.up('KeyN');
  for (let i = 0; i < 26; i++) await snap();
  await page.keyboard.up('KeyS');
  await page.keyboard.up('KeyA');
  await finishAction(page, 'player');
  for (let i = 0; i < 10; i++) await snap();
  await clearReaction(page, 'worker');
  await page.clock.runFor(300);
  for (let i = 0; i < 10; i++) await snap();
  await page.keyboard.down('ArrowDown');
  await page.keyboard.down('ArrowRight');
  await page.clock.runFor(20);
  await page.keyboard.down('Numpad1');
  await page.clock.runFor(20);
  await page.keyboard.up('Numpad1');
  for (let i = 0; i < 26; i++) await snap();
  await page.keyboard.up('ArrowDown');
  await page.keyboard.up('ArrowRight');
  await finishAction(page, 'worker');
  for (let i = 0; i < 10; i++) await snap();

  expect(errors).toEqual([]);
});

test('the practice host answers the touch panel and the standard pad with the sweep', async ({ page }, info: TestInfo) => {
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

  // The shared Lead Kick button is on the Officer panel; the direction buttons
  // hold Down and relative Back (P1 faces right, so Back is the left button).
  const kickButton = page.locator('button[data-input="leadKick"]');
  await expect(kickButton).toBeVisible();
  const downButton = page.locator('button[data-input="down"]');
  const backButton = page.locator('button[data-input="left"]');
  // Synthetic pointers need distinct ids: one pointer per finger, exactly like a real multi-touch chord.
  await downButton.dispatchEvent('pointerdown', { pointerId: 2 });
  await backButton.dispatchEvent('pointerdown', { pointerId: 3 });
  await page.clock.runFor(60);
  await kickButton.dispatchEvent('pointerdown', { pointerId: 4 });
  await page.clock.runFor(40);
  await kickButton.dispatchEvent('pointerup', { pointerId: 4 });
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerSweep');
  for (let i = 0; i < 40 && (await attr(page, 'player-cel')) !== 'active'; i++) await page.clock.runFor(10);
  await canvasShot(page, info, 'touch-sweep-contact');
  await page.clock.runFor(600);
  await finishAction(page, 'player');
  await downButton.dispatchEvent('pointerup', { pointerId: 2 });
  await backButton.dispatchEvent('pointerup', { pointerId: 3 });
  await page.clock.runFor(400);

  // The same chord through the standard pad: the first front wakes the poller
  // (its press starts and finishes the plain light), then D-pad down + left and
  // the front kick face button.
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(0, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(0, false));
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
  await finishAction(page, 'player');
  await page.clock.runFor(300);
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(13, true));
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(14, true));
  await page.clock.runFor(80);
  // The default pad profile binds the Lead Kick to the East face button (index 1).
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(1, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(1, false));
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerSweep');
  await finishAction(page, 'player');
  await canvasShot(page, info, 'pad-sweep-start');
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(13, false));
  await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(14, false));
  expect(errors).toEqual([]);
});

test('the DEV animation viewer plays the approved sweep scene', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-12T09:00:00Z') });
  await page.goto(`${origin}/animations.html?char=officer&id=officerSweep`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', 'officer:officerSweep:hit');
  await expect(frame).toHaveAttribute('data-sprite', /officerSweep-[01]/);
  await expect(page.locator('#viewer-char')).toHaveValue('officer');
});
