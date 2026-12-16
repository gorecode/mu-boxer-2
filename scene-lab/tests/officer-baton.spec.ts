import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { installPad, type PadWindow } from './gamepad-helpers.ts';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * The Officer's plain Heavy baton single (#654) on the real hosts: the versus
 * two-human mirror gives both facings and a real held guard, the standalone
 * fight host answers the keyboard, touch pointer and the standard pad, and the
 * DEV animation viewer exposes the same four-key scene. The fake clock advances
 * the fixed model, so every assertion reads the authoritative arena diagnostics.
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

/** Walks P1 forward until the pair is inside the baton's reach. */
async function closeToBatonRange(page: Page, target = 380): Promise<void> {
  for (let i = 0; i < 80 && (await gap(page)) > target; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(80);
    await page.keyboard.up('KeyD');
  }
  await page.clock.runFor(120);
  // The walk bursts are forward taps: let the shared double-forward window
  // expire so the next plain Heavy keeps its standalone single (#734).
  await page.clock.runFor(320);
  expect(await gap(page), 'P1 walked inside the baton band').toBeLessThanOrEqual(target + 1);
}

/** Steps until the named seat's action clears; returns whether `hp` of the target changed. */
async function finishAction(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 40 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(25);
  await expect(arena(page)).toHaveAttribute(`data-${seat}-action`, '');
}

async function canvasShot(page: Page, info: TestInfo, name: string): Promise<void> {
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  writeFileSync(info.outputPath(`${name}-canvas.png`), Buffer.from(png.split(',')[1]!, 'base64'));
}

test('the keyboard strike: whiff, hit and held guard on both facings', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'two keyboard seats');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openMirror(page);

  // Opening 740 px: outside the 359.5 px baton tip plus the target envelope.
  const openingWorkerHp = await hp(page, 'worker');
  await tapKey(page, 'KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'baton');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(openingWorkerHp);
  await canvasShot(page, info, 'versus-p1-whiff');

  // Inside the band the same press lands once; the target loses the ordinary heavy 20.
  await closeToBatonRange(page);
  const beforeHit = await hp(page, 'worker');
  await tapKey(page, 'KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'baton');
  await page.clock.runFor(310);
  await expect(arena(page)).toHaveAttribute('data-worker-reaction', 'heavy');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(beforeHit - 20);
  const idle = ['0', '1'].includes(await attr(page, 'player-pose'));
  expect(idle, 'the stow returns the Officer to his idle cel').toBe(true);

  // A real held guard on the far seat stops the high hit without health damage.
  await closeToBatonRange(page);
  await page.keyboard.down('Numpad5');
  await page.clock.runFor(120);
  const guarded = await hp(page, 'worker');
  await tapKey(page, 'KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'baton');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(guarded);
  await canvasShot(page, info, 'versus-p1-guarded');
  await page.keyboard.up('Numpad5');
  await page.clock.runFor(100);

  // Mirrored left-facing seat: the same plain Heavy on P2 lands and is guarded on P1.
  await closeToBatonRange(page);
  const beforeLeft = await hp(page, 'player');
  await tapKey(page, 'Numpad9');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'baton');
  await page.clock.runFor(310);
  await expect(arena(page)).toHaveAttribute('data-player-reaction', 'heavy');
  await finishAction(page, 'worker');
  expect(await hp(page, 'player')).toBe(beforeLeft - 20);
  await canvasShot(page, info, 'versus-p2-hit');

  await closeToBatonRange(page);
  await page.keyboard.down('KeyL');
  await page.clock.runFor(120);
  const guardedLeft = await hp(page, 'player');
  await tapKey(page, 'Numpad9');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'baton');
  await finishAction(page, 'worker');
  expect(await hp(page, 'player')).toBe(guardedLeft);
  await page.keyboard.up('KeyL');

  expect(errors).toEqual([]);
});

test('the standalone fight host answers plain Heavy from touch and the standard pad', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'pointer and controlled pad routes');
  test.setTimeout(150_000);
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

  // The touch panel keeps the shared Heavy button and its tap starts the single.
  const heavy = page.locator('button[data-input="heavy"]');
  await expect(heavy).toBeVisible();
  await heavy.click();
  await page.clock.runFor(80);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'baton');
  await finishAction(page, 'player');
  await page.clock.runFor(300);

  // The same press through the standard pad (X/□, index 2) after waking the poller.
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, false));
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(2, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(2, false));
  await page.clock.runFor(60);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'baton');
  await finishAction(page, 'player');
  expect(errors).toEqual([]);
});

test('the DEV animation viewer plays the same baton scene', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'viewer deep link');
  await page.clock.install({ time: new Date('2026-12-12T09:00:00Z') });
  await page.goto(`${origin}/animations.html?char=officer&id=baton`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', 'officer:baton:hit');
  await expect(frame).toHaveAttribute('data-sprite', /officer-2[0-3]/);
  await expect(page.locator('#viewer-char')).toHaveValue('officer');
});
