import { expect, test, type Page } from '@playwright/test';
import { combatData } from '../src/fight/combat-data.ts';
import { arenaSeatMarkers, seatMarkerCompensation, seatMarkerViewport, SEAT_MARKER, SEAT_MARKER_MIN_TEXT } from '../src/fight/slot-draw.ts';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

// Canvas-pixel proof of the PvP seat markers (#290): the plates are read back
// from the arena backing store at their computed world positions, so a DOM
// label can never stand in for the real render. Positions come from the same
// diagnostic dataset contract the solo fight host keeps, projected through the
// published view transform (#310). Camera off and reduced motion pin the
// identity view, making the expected rects exact; the camera case reads the
// real projection from the dataset.
const REDUCED = '?renderScale=0.25';

const AMBER = [228, 166, 76] as const; // --p1
const BLUE = [105, 164, 186] as const; // --p2
const TOL = 26;

interface Rect { x: number; y: number; w: number; h: number }

const num = async (page: Page, key: string): Promise<number> =>
  Number(await page.locator('#arena').getAttribute(`data-${key}`));

const attr = async (page: Page, key: string): Promise<string> =>
  await page.locator('#arena').getAttribute(`data-${key}`) ?? '';

/** Live view transform (#310): the projection the plates were last drawn with. */
async function viewOf(page: Page): Promise<{ scale: number; x: number; y: number }> {
  return {
    scale: Number(await attr(page, 'view-scale')) || 1,
    x: Number(await attr(page, 'view-x')) || 0,
    y: Number(await attr(page, 'view-y')) || 0,
  };
}

/** Seat plate rect in raster pixels, derived from the live dataset anchors and the shared plan. */
async function plateRect(page: Page, seat: 'p1' | 'p2'): Promise<Rect> {
  const raster = Number(await page.locator('#arena').getAttribute('data-render-scale'));
  const view = await viewOf(page);
  const anchors = {
    p1: { x: await num(page, 'player-x'), y: combatData.arena.ground - await num(page, 'player-y') },
    p2: { x: await num(page, 'worker-x'), y: combatData.arena.ground - await num(page, 'worker-y') },
  };
  const cssWidth = await page.locator('#arena').evaluate((canvas: HTMLCanvasElement) => canvas.clientWidth);
  const boxes = arenaSeatMarkers(anchors, seatMarkerViewport(view, combatData.arena), seatMarkerCompensation(view.scale, cssWidth / combatData.arena.width));
  const box = boxes[seat];
  return {
    x: Math.round((box.left * view.scale + view.x) * raster),
    y: Math.round((box.top * view.scale + view.y) * raster),
    w: Math.max(2, Math.round(box.width * view.scale * raster)),
    h: Math.max(2, Math.round(box.height * view.scale * raster)),
  };
}

/**
 * The #310 contract: the compensated plates render at the readable screen
 * size, stay inside the canvas (no clip), and never overlap each other.
 * Geometry comes from the live dataset and view; the pixels prove the plates
 * are really drawn at that geometry.
 */
async function expectReadablePlates(page: Page): Promise<void> {
  const view = await viewOf(page);
  const cssWidth = await page.locator('#arena').evaluate((canvas: HTMLCanvasElement) => canvas.clientWidth);
  const cssHeight = await page.locator('#arena').evaluate((canvas: HTMLCanvasElement) => canvas.clientHeight);
  const canvasWidth = await page.locator('#arena').evaluate((canvas: HTMLCanvasElement) => canvas.width);
  const cssPerRaster = cssWidth / canvasWidth;
  const scale = seatMarkerCompensation(view.scale, cssWidth / combatData.arena.width);
  const cssPerLogical = (cssWidth / combatData.arena.width) * view.scale;
  // The floor on the text propagates to the whole plate: text and plate render
  // at the matching readable height on screen.
  const minPlateCssHeight = (SEAT_MARKER_MIN_TEXT / SEAT_MARKER.text) * SEAT_MARKER.height;
  expect(SEAT_MARKER.text * scale * cssPerLogical, 'seat text on screen').toBeGreaterThanOrEqual(SEAT_MARKER_MIN_TEXT - 1e-9);
  const rects: Record<'p1' | 'p2', Rect> = { p1: await plateRect(page, 'p1'), p2: await plateRect(page, 'p2') };
  for (const seat of ['p1', 'p2'] as const) {
    const rect = rects[seat];
    const cssH = rect.h * cssPerRaster, cssX = rect.x * cssPerRaster, cssY = rect.y * cssPerRaster, cssW = rect.w * cssPerRaster;
    // The floor propagates to the whole plate; the quarter-raster readback
    // quantizes the rect, so allow one raster pixel of rounding.
    expect(rect.h, `${seat} plate meets the readable screen floor`).toBeGreaterThanOrEqual(minPlateCssHeight / cssPerRaster - 1);
    // No clip: the whole compensated rect fits into the laid-out canvas.
    expect(cssX, `${seat} plate left edge`).toBeGreaterThanOrEqual(-0.5);
    expect(cssY, `${seat} plate top edge`).toBeGreaterThanOrEqual(-0.5);
    if (scale > 1) {
      const floor = (combatData.arena.ground * view.scale + view.y) * cssWidth / combatData.arena.width;
      expect(cssY, `${seat} stays below the fighting surface`).toBeGreaterThan(floor);
    }
    expect(cssX + cssW, `${seat} plate right edge`).toBeLessThanOrEqual(cssWidth + 0.5);
    expect(cssY + cssH, `${seat} plate bottom edge`).toBeLessThanOrEqual(cssHeight + 0.5);
    // Really drawn at that geometry, in the seat's own color family.
    const own = await countPlatePixels(page, rect, seat);
    const other = await countPlatePixels(page, rect, seat === 'p1' ? 'p2' : 'p1');
    expect(own, `${seat} plate pixels at its compensated rect`).toBeGreaterThan(16);
    expect(other, `foreign color inside the ${seat} plate rect`).toBeLessThan(own / 4 + 2);
  }
  const gap = Math.abs((rects.p2.x + rects.p2.w / 2) - (rects.p1.x + rects.p1.w / 2));
  expect(gap, 'compensated plates keep their on-screen separation').toBeGreaterThanOrEqual(Math.min(rects.p1.w, rects.p2.w) - 1);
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

/**
 * Vignette-tolerant plate read (#310): the arena vignette darkens the outer
 * floor, so the readability states compare the color family (amber R>G>B,
 * blue B>R) instead of exact RGB. The ink border, text and background fail
 * both family tests, foreign seat color stays distinguishable.
 */
async function countPlatePixels(page: Page, rect: Rect, seat: 'p1' | 'p2'): Promise<number> {
  return page.locator('#arena').evaluate((canvas: HTMLCanvasElement, args: { rect: Rect; amber: boolean }) => {
    const rect = args.rect;
    const x = Math.max(0, Math.min(canvas.width - 2, rect.x));
    const y = Math.max(0, Math.min(canvas.height - 2, rect.y));
    const w = Math.min(rect.w, canvas.width - x), h = Math.min(rect.h, canvas.height - y);
    if (w <= 0 || h <= 0) return 0;
    const data = canvas.getContext('2d')!.getImageData(x, y, w, h).data;
    let hits = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (args.amber ? r > g && g > b && r - b > 50 : b > r && b - g > 8) hits += 1;
    }
    return hits;
  }, { rect, amber: seat === 'p1' });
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
  await page.locator('#versus-mode-two').click();
  // The pointer seat follows the last clicked seat button, so seat first,
  // card second assigns each seat its own character.
  await page.locator('#versus-seat-p1').click();
  await page.locator(`#versus-card-${characters}`).click();
  await page.locator('#versus-seat-p2').click();
  await page.locator(`#versus-card-${characters}`).click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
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

/** Mixed lineups: P1 boxer against P2 worker, same flow as the identical openers. */
async function openMixed(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-05T09:00:00Z') });
  await page.goto(`${harness.previewBase}/game.html${REDUCED}`);
  await page.clock.pauseAt(new Date('2026-12-05T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-worker');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });
  await page.clock.runFor(3600);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
}

/**
 * The follow camera on and normal motion: the plates share the zoomed,
 * panned view, so the readable-screen-size proof runs against the real
 * projection instead of the pinned identity view.
 */
async function openIdenticalWithCamera(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: true },
  })));
  await page.clock.install({ time: new Date('2026-12-05T09:00:00Z') });
  await page.goto(`${harness.previewBase}/game.html${REDUCED}`);
  await page.clock.pauseAt(new Date('2026-12-05T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-boxer');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });
  await page.clock.runFor(3600);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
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

test('compact Worker mirrors keep the strip through a sweep, fall and rotation', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await openIdentical(page, 'worker');
  await expectReadablePlates(page);
  await page.keyboard.down('KeyD');
  await page.keyboard.down('ArrowLeft');
  await page.clock.runFor(750);
  await page.keyboard.up('KeyD');
  await page.keyboard.up('ArrowLeft');
  await page.clock.runFor(150);
  await page.keyboard.down('KeyD');
  await page.keyboard.press('KeyU');
  await page.keyboard.up('KeyD');
  await page.clock.runFor(900);
  expect(await num(page, 'worker-x')).toBeLessThan(await num(page, 'player-x'));
  await expectReadablePlates(page);
  await page.keyboard.down('KeyA');
  await page.keyboard.down('ArrowLeft');
  await page.clock.runFor(1880);
  await page.keyboard.up('KeyA');
  await page.keyboard.up('ArrowLeft');
  await page.clock.runFor(80);
  await page.keyboard.press('KeyN');
  await page.clock.runFor(320);
  expect(await attr(page, 'player-action')).toBe('sweep');
  await expectReadablePlates(page);
  await page.clock.runFor(450);
  expect(await attr(page, 'worker-reaction')).toBe('down');
  await expectReadablePlates(page);
  await page.setViewportSize({ width: 568, height: 320 });
  await page.clock.runFor(64);
  await expectReadablePlates(page);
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

test('the plates keep a readable screen size at narrow portrait and low landscape viewports', async ({ page }, info) => {
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  for (const [width, height] of [[320, 568], [390, 844], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    await openIdentical(page, 'boxer');
    await page.clock.runFor(200);
    await expectReadablePlates(page);
    await page.screenshot({ path: info.outputPath(`readable-${width}x${height}-ru.png`) });
    // Walking toward each other stays readable at the compensated size.
    await approach(page);
    await expectReadablePlates(page);
    if (width === 320) {
      // Arena edge: the clamped plate stays whole and readable (#310).
      await page.keyboard.down('KeyA');
      await page.clock.runFor(1400);
      await page.keyboard.up('KeyA');
      await page.clock.runFor(200);
      await expectReadablePlates(page);
      await page.screenshot({ path: info.outputPath('readable-320x568-ru-edge.png') });
      // Back into range, then the throw: after the swap the plates ride their
      // own anchors across the whole arena.
      await approach(page);
      await heelSlide(page);
      await expectReadablePlates(page);
      await page.screenshot({ path: info.outputPath('readable-320x568-ru-after-swap.png') });
    }
  }
  expect(errors).toEqual([]);
});

test('a mixed versus lineup keeps the arena clear of seat plates', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await openMixed(page);
  const rect = await plateRect(page, 'p1');
  expect(await countPixels(page, rect, 'p1'), 'no P1 plate for boxer vs worker').toBeLessThan(4);
  const rect2 = await plateRect(page, 'p2');
  expect(await countPixels(page, rect2, 'p2'), 'no P2 plate for boxer vs worker').toBeLessThan(4);
  expect(errors).toEqual([]);
});

test('with the follow camera on the plates stay readable through the real projection at 320×568', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 320, height: 568 });
  await openIdenticalWithCamera(page);
  await page.clock.runFor(600);
  const view = await viewOf(page);
  // A short 320×568 canvas can keep scale 1 when the HUD band leaves no room
  // to zoom; the follow camera still pans so the plates use the live projection.
  expect(
    view.scale > 1 || view.x !== 0 || view.y !== 0,
    'the follow camera leaves the identity view',
  ).toBe(true);
  await expectReadablePlates(page);
  await page.screenshot({ path: info.outputPath('readable-320x568-ru-camera.png') });
  expect(errors).toEqual([]);
});
