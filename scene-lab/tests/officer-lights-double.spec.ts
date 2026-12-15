import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { installPad, type PadWindow } from './gamepad-helpers.ts';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * The Officer's chained light double (#652) on the real hosts: the versus
 * two-human mirror gives both facings and a real held guard, the standalone
 * fight host answers the same two taps on the touch Light button and the
 * standard pad, and the fake clock advances the fixed model so every assertion
 * reads the authoritative arena diagnostics.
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

/** Walks P1 forward until the pair sits inside the double's connect band. */
async function closeToDoubleRange(page: Page, target = 280): Promise<void> {
  for (let i = 0; i < 120 && (await gap(page)) > target; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(60);
    await page.keyboard.up('KeyD');
  }
  // The walk bursts are forward taps: let the shared forward-forward window
  // expire so the next plain Light starts the standalone left (#733).
  await page.clock.runFor(320);
  expect(await gap(page), 'P1 walked inside the double band').toBeLessThanOrEqual(target + 1);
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
  for (let i = 0; i < 80 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(25);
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

test('the keyboard JJ: both hands chain on both facings, the right stays planted, a guard never chains', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'two keyboard seats');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openMirror(page);

  // P1 (right-facing), left-ready: the first J is the left, the second J on the
  // beat chains the planted right, one contact per hand.
  await closeToDoubleRange(page);
  const startX = await num(page, 'player-x');
  const openingHp = await hp(page, 'worker');
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'lightLeft');
  await page.clock.runFor(60);
  await canvasShot(page, info, 'double-p1-left-contact');
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'lightRight');
  const plantedX = await num(page, 'player-x');
  await canvasShot(page, info, 'double-p1-right-contact');
  await finishAction(page, 'player');
  expect(await num(page, 'player-x'), 'the chained right stays planted').toBeCloseTo(plantedX, 0);
  expect(await hp(page, 'worker')).toBe(openingHp - 9 - 10);
  expect((await num(page, 'player-x')) - startX, 'no reset to the entry footprint').toBeGreaterThan(17);

  // The single J from the next left-ready stance: one light, the full settle.
  await page.clock.runFor(300);
  const singleX = await num(page, 'player-x');
  const singleHp = await hp(page, 'worker');
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'lightLeft');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(singleHp - 9);
  expect((await num(page, 'player-x')) - singleX, 'the standalone left settles its full step').toBeGreaterThan(35);

  // P2 (left-facing mirror): the same two taps chain the mirrored double.
  await waitReady(page, 'worker');
  for (let i = 0; i < 80 && Math.abs(await gap(page)) > 280; i++) {
    await page.keyboard.down('ArrowLeft');
    await page.clock.runFor(60);
    await page.keyboard.up('ArrowLeft');
  }
  await page.clock.runFor(320);
  const p2Hp = await hp(page, 'player');
  await tapKey(page, 'Numpad7');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'lightLeft');
  await page.clock.runFor(60);
  await tapKey(page, 'Numpad7');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'lightRight');
  await canvasShot(page, info, 'double-p2-right-contact');
  await finishAction(page, 'worker');
  expect(await hp(page, 'player')).toBe(p2Hp - 9 - 10);

  // A real held guard stops the left and the link never starts: no health loss.
  // The single above left the alternation on the cross turn, so one unasserted
  // press first re-anchors the hands to the left-ready stance.
  await waitReady(page, 'worker');
  await waitReady(page, 'player');
  await page.clock.runFor(200);
  await tapKey(page, 'KeyJ');
  await finishAction(page, 'player');
  await page.clock.runFor(200);
  await closeToDoubleRange(page);
  await page.keyboard.down('Numpad5');
  await page.clock.runFor(120);
  const guardedHp = await hp(page, 'worker');
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'lightLeft');
  await tapKey(page, 'KeyJ');
  await finishAction(page, 'player');
  await page.clock.runFor(300);
  expect(await hp(page, 'worker'), 'the held guard keeps full health through the taps').toBe(guardedHp);
  await canvasShot(page, info, 'double-p1-guarded');
  await page.keyboard.up('Numpad5');
  await page.clock.runFor(100);

  // A short continuous clip of the uninterrupted JJ on the real canvas.
  await waitReady(page, 'worker');
  await closeToDoubleRange(page);
  const clipDir = info.outputPath('clip');
  mkdirSync(clipDir, { recursive: true });
  let clipFrame = 0;
  const snap = async (): Promise<void> => {
    await page.clock.runFor(25);
    writeFileSync(path.join(clipDir, `frame-${String(clipFrame++).padStart(3, '0')}.png`), await canvasFrame(page));
  };
  for (let i = 0; i < 6; i++) await snap();
  const clipHp = await hp(page, 'worker');
  await page.keyboard.down('KeyJ');
  await page.clock.runFor(25);
  await page.keyboard.up('KeyJ');
  for (let i = 0; i < 10; i++) await snap();
  await page.keyboard.down('KeyJ');
  await page.clock.runFor(25);
  await page.keyboard.up('KeyJ');
  for (let i = 0; i < 26; i++) await snap();
  await finishAction(page, 'player');
  expect(await hp(page, 'worker'), 'the clipped double lands both hands').toBe(clipHp - 19);

  expect(errors).toEqual([]);
});

test('the standalone fight host answers the same two taps on touch Light and the standard pad', async ({ page }, info: TestInfo) => {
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
  // The boot art load must run on the real network: the fake clock stalls it
  // and its own 20 s timeout fires on the first jump. Wait for the ready
  // label in real time, then freeze the clock and start the fight.
  await expect(page.locator('#start')).toHaveText(/НАЧАТЬ БОЙ/, { timeout: 30_000 });
  await page.clock.install({ time: new Date('2026-12-12T09:00:00Z') });
  await page.clock.pauseAt(new Date('2026-12-12T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'officer');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.locator('.arena-shell').focus();

  // The CPU worker walks in; both hands must reach, so wait for the close band.
  const hostGap = async (): Promise<number> => (await num(page, 'worker-x')) - (await num(page, 'player-x'));
  for (let i = 0; i < 400 && Math.abs(await hostGap()) > 280; i++) await page.clock.runFor(50);

  /** One two-tap attempt on a device; retries past a dummy hit that interrupted the pair. */
  const twoTaps = async (tap: () => Promise<void>, label: string): Promise<void> => {
    for (let attempt = 0; attempt < 6; attempt++) {
      for (let i = 0; i < 400 && Math.abs(await hostGap()) > 280; i++) await page.clock.runFor(50);
      for (let i = 0; i < 40; i++) {
        if ((await attr(page, 'player-action')) === '' && (await attr(page, 'player-reaction')) === '') break;
        await page.clock.runFor(50);
      }
      await tap();
      await page.clock.runFor(60);
      if ((await attr(page, 'player-action')) !== 'lightLeft') { await page.clock.runFor(300); continue; }
      await tap();
      // The link starts at the left's cancel beat (~120 ms in), so poll for it.
      let chained = false;
      for (let i = 0; i < 24 && !(chained = (await attr(page, 'player-action')) === 'lightRight'); i++) await page.clock.runFor(20);
      if (chained) return;
      await finishAction(page, 'player');
      await page.clock.runFor(300);
    }
    throw new Error(`${label}: the two taps never chained the planted right`);
  };

  // Two touch Light taps: the left starts, the second tap chains the planted right.
  const lightButton = page.locator('button[data-input="light"]');
  await expect(lightButton).toBeVisible();
  await twoTaps(async () => { await lightButton.click(); }, 'touch');
  await canvasShot(page, info, 'touch-double');
  await finishAction(page, 'player');
  await page.clock.runFor(400);

  // The same two taps through the standard pad (A/×, index 0), after waking the poller.
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, false));
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
  await twoTaps(async () => {
    await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, true));
    await page.clock.runFor(60);
    await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, false));
    await page.clock.runFor(40);
  }, 'pad');
  await canvasShot(page, info, 'pad-double');
  await finishAction(page, 'player');
  expect(errors).toEqual([]);
});
