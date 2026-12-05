import { expect, test, type Page } from '@playwright/test';
import { combatData } from '../src/fight/combat-data.ts';
import { arenaSeatMarkers, seatMarkerViewport } from '../src/fight/slot-draw.ts';
import { harness } from '../browser-harness.ts';

// Canvas-pixel proof of the PvP seat markers (#290): the plates are read back
// from the arena backing store at their computed world positions, so a DOM
// label can never stand in for the real render. Positions come from the same
// diagnostic dataset contract the solo fight host keeps. Camera off and reduced
// motion pin the identity view, making the expected rects exact.
const REDUCED = '?renderScale=0.25';

const AMBER = [228, 166, 76] as const; // --p1
const BLUE = [105, 164, 186] as const; // --p2
const TOL = 26;

interface Rect { x: number; y: number; w: number; h: number }

const num = async (page: Page, key: string): Promise<number> =>
  Number(await page.locator('#arena').getAttribute(`data-${key}`));

const attr = async (page: Page, key: string): Promise<string> =>
  await page.locator('#arena').getAttribute(`data-${key}`) ?? '';

/** Seat plate rect in raster pixels, derived from the live dataset anchors and the shared plan. */
async function plateRect(page: Page, seat: 'p1' | 'p2'): Promise<Rect> {
  const raster = Number(await page.locator('#arena').getAttribute('data-render-scale'));
  const anchors = {
    p1: { x: await num(page, 'player-x'), y: combatData.arena.ground - await num(page, 'player-y') },
    p2: { x: await num(page, 'worker-x'), y: combatData.arena.ground - await num(page, 'worker-y') },
  };
  const boxes = arenaSeatMarkers(anchors, seatMarkerViewport({ scale: 1, x: 0, y: 0 }, combatData.arena));
  const box = boxes[seat];
  return {
    x: Math.round(box.left * raster),
    y: Math.round(box.top * raster),
    w: Math.max(2, Math.round(box.width * raster)),
    h: Math.max(2, Math.round(box.height * raster)),
  };
}

async function countPixels(page: Page, rect: Rect, seat: 'p1' | 'p2'): Promise<number> {
  const target = seat === 'p1' ? AMBER : BLUE;
  return page.locator('#arena').evaluate((canvas: HTMLCanvasElement, args: { rect: Rect; target: readonly number[]; tol: number }) => {
    const { rect, target, tol } = args;
    const x = Math.max(0, Math.min(canvas.width - 2, rect.x));
    const y = Math.max(0, Math.min(canvas.height - 2, rect.y));
    const w = Math.min(rect.w, canvas.width - x), h = Math.min(rect.h, canvas.height - y);
    if (w <= 0 || h <= 0) return 0;
    const data = canvas.getContext('2d')!.getImageData(x, y, w, h).data;
    let hits = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (Math.abs(data[i] - target[0]) <= tol && Math.abs(data[i + 1] - target[1]) <= tol && Math.abs(data[i + 2] - target[2]) <= tol) hits += 1;
    }
    return hits;
  }, { rect, target, tol: TOL });
}

/** The plate pixel evidence: its own color fills the computed rect, the other seat's color does not. */
async function expectPlate(page: Page, seat: 'p1' | 'p2'): Promise<void> {
  const rect = await plateRect(page, seat);
  const own = await countPixels(page, rect, seat);
  const other = await countPixels(page, rect, seat === 'p1' ? 'p2' : 'p1');
  expect(own, `${seat} plate pixels at its computed rect`).toBeGreaterThan(16);
  expect(other, `foreign color inside the ${seat} plate rect`).toBeLessThan(own / 4 + 2);
}

/** Wait until the seat fighter stands still again, so the dataset anchor matches the drawn silhouette. */
async function settle(page: Page, seat: 'player' | 'worker'): Promise<void> {
  const key = `${seat}-x`;
  await expect.poll(async () => {
    await page.clock.runFor(150);
    return `${await attr(page, key)}|${await attr(page, `${seat}-reaction`)}`;
  }, { timeout: 15_000 }).toMatch(/^\d+\.\d\|$/);
}

async function openIdentical(page: Page, characters: 'boxer' | 'worker'): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-05T09:00:00Z') });
  await page.goto(`${harness.previewBase}/game.html${REDUCED}`);
  // Hold the fake clock: without a pause it advances in real time and the
  // dataset reads race the frames they scan. runFor still works while paused.
  await page.clock.pauseAt(new Date('2026-12-05T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  if (characters === 'worker') {
    // The pointer seat follows the last clicked seat button: p2 first, then p1.
    await page.locator('#versus-card-worker').click();
    await page.locator('#versus-seat-p1').click();
    await page.locator('#versus-card-worker').click();
  }
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', `${characters}-${characters}`);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });
  await page.clock.runFor(3600);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
}

async function approach(page: Page): Promise<void> {
  await page.keyboard.down('KeyD');
  await page.keyboard.down('ArrowLeft');
  await page.clock.runFor(620);
  await page.keyboard.up('KeyD');
  await page.keyboard.up('ArrowLeft');
  await page.clock.runFor(200);
}

async function heelSlide(page: Page): Promise<void> {
  // P1 boxer: back-forward-leadKick starts the slide that throws p2 across.
  await page.keyboard.press('KeyA');
  await page.clock.runFor(45);
  await page.keyboard.press('KeyD');
  await page.clock.runFor(45);
  await page.keyboard.press('KeyN');
  await page.clock.runFor(20);
  await expect(page.locator('#arena')).toHaveAttribute('data-player-action', 'heelSlide');
  // Mid-flight: the thrown seat's plate rides its moving anchor.
  await expect.poll(async () => {
    await page.clock.runFor(60);
    return await num(page, 'worker-y');
  }, { timeout: 15_000 }).toBeGreaterThan(60);
  await expectPlate(page, 'p2');
  await expectPlate(page, 'p1');
  // Let the flight, knockdown and wake-up finish; the sides stay swapped.
  await settle(page, 'worker');
  expect(await num(page, 'worker-y')).toBe(0);
  expect(await num(page, 'worker-x')).toBeLessThan(await num(page, 'player-x'));
}

test('identical boxers carry P1/P2 plates on the canvas through approach, a strike, the throw and pause', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await openIdentical(page, 'boxer');

  await expectPlate(page, 'p1');
  await expectPlate(page, 'p2');
  const startP1X = await num(page, 'player-x'), startP2X = await num(page, 'worker-x');

  await approach(page);
  await expectPlate(page, 'p1');
  await expectPlate(page, 'p2');
  // The plates moved with their seats, not with fixed screen sides.
  expect(await num(page, 'player-x')).toBeGreaterThan(startP1X);
  expect(await num(page, 'worker-x')).toBeLessThan(startP2X);

  await page.keyboard.press('KeyJ');
  await page.clock.runFor(700);
  await expectPlate(page, 'p1');
  await expectPlate(page, 'p2');

  await heelSlide(page);
  await expectPlate(page, 'p1');
  await expectPlate(page, 'p2');

  await page.screenshot({ path: info.outputPath('versus-after-swap.png') });
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.screenshot({ path: info.outputPath('versus-pause.png') });
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeHidden();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.clock.runFor(120);
  await expectPlate(page, 'p1');
  await expectPlate(page, 'p2');
  expect(errors).toEqual([]);
});

test('identical workers get the plates too', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await openIdentical(page, 'worker');
  await expectPlate(page, 'p1');
  await expectPlate(page, 'p2');
  expect(errors).toEqual([]);
});

test('the solo fight host keeps the arena free of seat plates', async ({ page }) => {
  test.setTimeout(60_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-05T09:00:00Z') });
  await page.goto(`${harness.previewBase}/fight.html${REDUCED}`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-05T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(3600);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
  const rect = await plateRect(page, 'p1');
  expect(await countPixels(page, rect, 'p1'), 'no P1 plate in the solo arena').toBeLessThan(4);
  expect(await countPixels(page, rect, 'p2'), 'no P2 color in the solo P1 rect').toBeLessThan(4);
  const rect2 = await plateRect(page, 'p2');
  expect(await countPixels(page, rect2, 'p2'), 'no P2 plate in the solo arena').toBeLessThan(4);
  expect(errors).toEqual([]);
});
