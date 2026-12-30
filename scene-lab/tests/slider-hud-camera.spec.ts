import { pinRoundSeed } from './round-seed.ts';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { chooseCpuOpponent, confirmArenaStep } from './versus-arena-step.ts';

/**
 * Story Underpass framing (#1004): the follow camera used a 640 px standing
 * proxy and the full canvas, so a 1.16× pan put the Slider’s drawn head under
 * the HUD. The live host now fits the drawn envelope into the area below the
 * HUD. These checks read the projected visible silhouette against the real
 * HUD and canvas, including camera-off, reduced motion and Retry.
 */
const origin = harness.previewBase;
const arena = (page: Page) => page.locator('#arena');
const body = (page: Page) => page.locator('body');

interface CameraRead {
  scale: number;
  left: number;
  top: number;
  enabled: string;
}

interface HeadClearance {
  headScreenY: number;
  feetScreenY: number;
  hudBottom: number;
  canvasTop: number;
  canvasBottom: number;
  camera: CameraRead;
  workerAction: string;
  playerAction: string;
  playerY: number;
  workerY: number;
}

async function openStory(page: Page, options: {
  cameraEnabled?: boolean; reducedMotion?: boolean; difficulty?: 'warmup' | 'street';
} = {}): Promise<void> {
  const cameraEnabled = options.cameraEnabled ?? true;
  if (options.reducedMotion) await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(({ cameraEnabled, difficulty }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale: 'ru', difficulty, soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: cameraEnabled },
    }));
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'slider' }));
  }, { cameraEnabled, difficulty: options.difficulty ?? 'warmup' });
  await page.clock.install({ time: new Date('2026-12-20T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=1`);
  await page.clock.pauseAt(new Date('2026-12-20T10:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await page.locator('#continue').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'slider');
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'slider');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
}

async function camera(page: Page): Promise<CameraRead> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
    if (canvas.dataset.cameraScale !== undefined) {
      return {
        scale: Number(canvas.dataset.cameraScale) || 1,
        left: Number(canvas.dataset.cameraLeft) || 0,
        top: Number(canvas.dataset.cameraTop) || 0,
        enabled: canvas.dataset.camera ?? '',
      };
    }
    const scale = Number(canvas.dataset.viewScale) || 1;
    return {
      scale,
      left: -(Number(canvas.dataset.viewX) || 0) / scale,
      top: -(Number(canvas.dataset.viewY) || 0) / scale,
      enabled: scale === 1 && !(Number(canvas.dataset.viewY) || 0) ? 'off' : 'on',
    };
  });
}

async function clearance(page: Page, plate: string, seat: 'player' | 'worker'): Promise<HeadClearance> {
  const plateUrl = `data:image/webp;base64,${readFileSync(path.resolve(process.cwd(), 'public/art/fight', plate)).toString('base64')}`;
  return page.evaluate(async ({ plateUrl, seat }) => {
    const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
    const hud = document.querySelector('.hud')!;
    const canvasBox = canvas.getBoundingClientRect();
    const hudBox = hud.getBoundingClientRect();
    const scale = canvas.dataset.cameraScale !== undefined
      ? Number(canvas.dataset.cameraScale) || 1
      : Number(canvas.dataset.viewScale) || 1;
    const left = canvas.dataset.cameraLeft !== undefined
      ? Number(canvas.dataset.cameraLeft) || 0
      : -(Number(canvas.dataset.viewX) || 0) / scale;
    const top = canvas.dataset.cameraTop !== undefined
      ? Number(canvas.dataset.cameraTop) || 0
      : -(Number(canvas.dataset.viewY) || 0) / scale;
    const worldX = Number(seat === 'player' ? canvas.dataset.playerX : canvas.dataset.workerX);
    const screenX = (worldX - left) * scale;
    const image = new Image();
    image.src = plateUrl;
    await image.decode();
    const plateCanvas = document.createElement('canvas');
    plateCanvas.width = canvas.width;
    plateCanvas.height = canvas.height;
    const plateCtx = plateCanvas.getContext('2d')!;
    const raster = canvas.width / 1600;
    plateCtx.setTransform(raster, 0, 0, raster, 0, 0);
    plateCtx.drawImage(image, 0, 0, 1600, 900);
    plateCtx.translate(-left * scale, -top * scale);
    plateCtx.scale(scale, scale);
    plateCtx.drawImage(image, 0, 0, 1600, 900);
    plateCtx.setTransform(raster, 0, 0, raster, 0, 0);
    const vignette = plateCtx.createRadialGradient(800, 430, 340, 800, 430, 1000);
    vignette.addColorStop(0, '#100d1900');
    vignette.addColorStop(1, '#160f2266');
    plateCtx.fillStyle = vignette;
    plateCtx.fillRect(0, 0, 1600, 900);
    const platePixels = plateCtx.getImageData(0, 0, canvas.width, canvas.height).data;
    const live = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    const x0 = Math.max(0, Math.floor((screenX - 90) * raster));
    const x1 = Math.min(canvas.width - 1, Math.ceil((screenX + 90) * raster));
    let head = canvas.height, feet = 0, found = false;
    for (let y = 0; y < canvas.height; y++) {
      let hits = 0;
      for (let x = x0; x <= x1; x++) {
        const i = (y * canvas.width + x) * 4;
        const dist = Math.hypot(live[i]! - platePixels[i]!, live[i + 1]! - platePixels[i + 1]!, live[i + 2]! - platePixels[i + 2]!);
        if (dist >= 55) hits++;
      }
      if (hits < 4) continue;
      found = true;
      if (y < head) head = y;
      if (y > feet) feet = y;
    }
    if (!found) throw new Error(`no drawn ${seat} silhouette against the underlaid plate`);
    const toScreenY = (pixelY: number) => canvasBox.top + pixelY / canvas.height * canvasBox.height;
    return {
      headScreenY: toScreenY(head),
      feetScreenY: toScreenY(feet),
      hudBottom: hudBox.bottom,
      canvasTop: canvasBox.top,
      canvasBottom: canvasBox.bottom,
      camera: { scale, left, top, enabled: canvas.dataset.camera ?? '' },
      workerAction: canvas.dataset.workerAction ?? '',
      playerAction: canvas.dataset.playerAction ?? '',
      playerY: Number(canvas.dataset.playerY),
      workerY: Number(canvas.dataset.workerY),
    };
  }, { plateUrl, seat });
}

function expectHeadClear(sample: HeadClearance, label: string): void {
  expect(sample.headScreenY, `${label}: visible head stays below the HUD`).toBeGreaterThanOrEqual(sample.hudBottom - 1);
  expect(sample.headScreenY, `${label}: visible head stays inside the canvas`).toBeGreaterThanOrEqual(sample.canvasTop - 1);
  expect(sample.feetScreenY, `${label}: silhouette stays inside the canvas`).toBeLessThanOrEqual(sample.canvasBottom + 1);
}

function expectHeadInCanvas(sample: HeadClearance, label: string): void {
  expect(sample.headScreenY, `${label}: visible head stays inside the canvas`).toBeGreaterThanOrEqual(sample.canvasTop - 1);
  expect(sample.feetScreenY, `${label}: silhouette stays inside the canvas`).toBeLessThanOrEqual(sample.canvasBottom + 1);
}

async function capture(page: Page, info: TestInfo, name: string): Promise<void> {
  await page.locator('.arena-shell').screenshot({ path: info.outputPath(`${name}.png`) });
}

async function expectArenaPlateCover(page: Page, label: string): Promise<void> {
  const pixel = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
    const sx = canvas.width / 1600, sy = canvas.height / 900;
    const data = canvas.getContext('2d')?.getImageData(Math.round(8 * sx), Math.round(8 * sy), 1, 1).data;
    return data ? { r: data[0]!, g: data[1]!, b: data[2]!, a: data[3]! } : null;
  });
  expect(pixel, `${label}: canvas top stays painted`).not.toBeNull();
  expect(pixel!.a, `${label}: canvas top stays opaque`).toBe(255);
  // An uncovered clear plus the corner vignette lands near rgb(9, 6, 14).
  // A dark Underpass corner can still sit near 75, so reject only that empty band.
  const emptyVignette = pixel!.r < 20 && pixel!.g < 20 && pixel!.b < 40;
  expect(emptyVignette, `${label}: downward pan keeps the arena plate on the canvas`).toBe(false);
  expect(pixel!.r + pixel!.g + pixel!.b, `${label}: canvas top is not the cleared vignette`).toBeGreaterThan(50);
}

async function walkTowardSlider(page: Page): Promise<void> {
  await page.keyboard.down('KeyD');
  await page.clock.runFor(80);
}

test('Story Underpass keeps Slider heads and cues below the HUD at 1366×768 and 1024×768', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop Story framing');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  await pinRoundSeed(page);
  for (const viewport of [{ width: 1366, height: 768 }, { width: 1024, height: 768 }] as const) {
    await page.setViewportSize(viewport);
    await openStory(page);
    const tag = `${viewport.width}x${viewport.height}`;
    const idle = await clearance(page, 'underpass.webp', 'worker');
    expectHeadClear(idle, `${tag} idle`);
    expect((await camera(page)).enabled).toBe('on');
    await expectArenaPlateCover(page, `${tag} idle`);
    await capture(page, info, `after-idle-${tag}-ru`);

    await walkTowardSlider(page);
    const walking = await clearance(page, 'underpass.webp', 'worker');
    expect(walking.workerAction, `${tag} walk is captured before the CPU scream`).not.toBe('sliderScream');
    expectHeadClear(walking, `${tag} walk`);
    await capture(page, info, `after-walk-${tag}-ru`);

    let screamed = (await arena(page).getAttribute('data-worker-action')) === 'sliderScream';
    for (let i = 0; i < 120 && !screamed; i++) {
      await page.clock.runFor(20);
      screamed = (await arena(page).getAttribute('data-worker-action')) === 'sliderScream';
    }
    await page.keyboard.up('KeyD');
    expect(screamed, `${tag} Story CPU starts Normie Nightmare`).toBe(true);
    const scream = await clearance(page, 'underpass.webp', 'worker');
    expect(scream.workerAction).toBe('sliderScream');
    expectHeadClear(scream, `${tag} scream windup`);
    await expectArenaPlateCover(page, `${tag} scream windup`);
    await capture(page, info, `after-scream-${tag}-ru`);

    await page.keyboard.press('r');
    await page.clock.runFor(1840);
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    const retried = await camera(page);
    expect(Math.abs(retried.scale - idle.camera.scale), `${tag} Retry resets toward a fresh fit`).toBeLessThan(0.03);
    expect(Math.abs(retried.left - idle.camera.left), `${tag} Retry restores the spawn pan`).toBeLessThan(12);
    expectHeadClear(await clearance(page, 'underpass.webp', 'worker'), `${tag} after Retry`);
    await capture(page, info, `after-retry-${tag}-ru`);
  }
  expect(errors).toEqual([]);
});

test('Story Underpass camera stays smooth through the scream, slide and knockdown recovery', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop Story framing');
  await page.setViewportSize({ width: 1366, height: 768 });
  await pinRoundSeed(page);
  await openStory(page, { difficulty: 'street' });
  const actions = new Set<string>();
  const reactions = new Set<string>();
  let maxZoomStep = 0, maxScreenStep = 0;
  const screenPoint = (view: CameraRead) => [(800 - view.left) * view.scale, (450 - view.top) * view.scale] as const;
  let view = await camera(page);
  const start = view;

  await page.keyboard.down('KeyD');
  for (let frame = 0; frame < 360; frame++) {
    if (frame === 42) {
      await page.keyboard.up('KeyD');
      await page.keyboard.down('KeyL');
    }
    if (frame === 92) {
      await page.keyboard.up('KeyL');
      await page.keyboard.down('KeyS');
    }
    if (frame === 125) await page.keyboard.up('KeyS');
    if ([149, 206, 282].includes(frame)) await page.keyboard.press('KeyJ');
    if (frame === 220) await page.keyboard.down('KeyA');
    if (frame === 275) await page.keyboard.up('KeyA');
    await page.clock.runFor(16);
    const sample = await arena(page).evaluate((canvas: HTMLCanvasElement) => ({
      enabled: canvas.dataset.camera ?? '',
      scale: Number(canvas.dataset.cameraScale),
      left: Number(canvas.dataset.cameraLeft),
      top: Number(canvas.dataset.cameraTop),
      action: canvas.dataset.workerAction ?? '',
      reaction: canvas.dataset.playerReaction ?? '',
    }));
    actions.add(sample.action);
    reactions.add(sample.reaction);
    const [x0, y0] = screenPoint(view);
    const [x1, y1] = screenPoint(sample);
    maxScreenStep = Math.max(maxScreenStep, Math.hypot(x1 - x0, y1 - y0));
    maxZoomStep = Math.max(maxZoomStep, Math.abs(view.scale - sample.scale));
    view = sample;
  }
  expect([...actions]).toEqual(expect.arrayContaining(['sliderScream', 'sliderKneeSlide']));
  expect(reactions.has('down')).toBe(true);
  expect(reactions.has('getup')).toBe(true);
  expect(view.enabled).toBe('on');
  expect(Math.abs(view.top - start.top) + Math.abs(view.left - start.left)).toBeGreaterThan(1);
  expect(maxZoomStep, 'maximum zoom change per frame').toBeLessThan(.025);
  expect(maxScreenStep, 'maximum movement of the arena midpoint in logical pixels').toBeLessThan(24);
});

test('camera-off and reduced motion keep the identity view with Slider heads in frame', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop Story framing');
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1366, height: 768 });

  await openStory(page, { cameraEnabled: false });
  expect(await camera(page)).toMatchObject({ scale: 1, left: 0, top: 0 });
  expectHeadInCanvas(await clearance(page, 'underpass.webp', 'worker'), 'camera-off idle');
  await capture(page, info, 'after-camera-off-1366x768-ru');

  await openStory(page, { reducedMotion: true });
  expect(await camera(page)).toMatchObject({ scale: 1, left: 0, top: 0 });
  expectHeadInCanvas(await clearance(page, 'underpass.webp', 'worker'), 'reduced-motion idle');
  await capture(page, info, 'after-reduced-motion-1366x768-ru');
});

test('Versus Slider on the left keeps an elevated pose, scream cue and wall-side Boxer clear of the HUD', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop Versus framing');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'warmup', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: true },
  })));
  await page.clock.install({ time: new Date('2026-12-20T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=1&lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-20T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-slider').click();
  await expect(page.locator('#versus-card-slider')).toHaveAttribute('data-p1', 'cursor');
  await page.locator('#versus-ready-p1').click();
  await chooseCpuOpponent(page, 'boxer');
  await confirmArenaStep(page);
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'slider-boxer');
  for (let i = 0; i < 100 && (await arena(page).getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();

  expectHeadClear(await clearance(page, 'arena.webp', 'player'), 'versus Slider idle');
  await capture(page, info, 'after-versus-idle-1366x768-ru');

  await page.keyboard.down('KeyA');
  await page.clock.runFor(30);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(30);
  await page.keyboard.down('KeyD');
  await page.clock.runFor(30);
  await page.keyboard.press('KeyK');
  await page.keyboard.up('KeyD');
  await page.clock.runFor(40);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'sliderScream');
  const scream = await clearance(page, 'arena.webp', 'player');
  expectHeadClear(scream, 'versus scream windup');
  await capture(page, info, 'after-versus-scream-1366x768-ru');
  for (let i = 0; i < 80 && (await arena(page).getAttribute('data-player-action')) !== ''; i++) await page.clock.runFor(20);

  await page.keyboard.press('KeyM');
  await page.clock.runFor(30);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'sliderKneeJump');
  for (let i = 0; i < 40 && Number(await arena(page).getAttribute('data-player-y')) === 0; i++) await page.clock.runFor(10);
  expect(Number(await arena(page).getAttribute('data-player-y'))).toBeGreaterThan(0);
  expectHeadClear(await clearance(page, 'arena.webp', 'player'), 'versus elevated jumping knee');
  await capture(page, info, 'after-versus-jump-1366x768-ru');
  for (let i = 0; i < 80 && (await arena(page).getAttribute('data-player-action')) !== ''; i++) await page.clock.runFor(20);

  await page.keyboard.down('KeyA');
  for (let i = 0; i < 80 && Number(await arena(page).getAttribute('data-player-x')) > 180; i++) await page.clock.runFor(40);
  await page.keyboard.up('KeyA');
  const wall = await clearance(page, 'arena.webp', 'worker');
  expectHeadClear(wall, 'versus wall-side Boxer');
  expect(wall.feetScreenY).toBeLessThanOrEqual(wall.canvasBottom + 1);
  await capture(page, info, 'after-versus-wall-1366x768-ru');
  expect(errors).toEqual([]);
});
