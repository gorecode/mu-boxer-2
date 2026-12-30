import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { scenes } from '../src/scenes.ts';
import { winSliderFight } from './gamepad-helpers.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';
import { verificationDirectory } from './verification-frames.ts';

const origin = harness.previewBase;
const proofUrl = harness.devUrl('/tests/fixtures/proof-underpass.html');
const shots = () => verificationDirectory(test.info(), 'issue-785', 'after');
const UNDERPASS_PLATE = 'underpass.webp';
const UNDERPASS_THUMBNAIL = 'underpass-thumb.webp';
const YARD_PLATE = 'arena.webp';
const OFFICE_PLATE = 'precinct-office.webp';
const duration = (id: string) => scenes.find(scene => scene.id === id)!.duration;

const arena = (page: Page) => page.locator('#arena');
const body = (page: Page) => page.locator('body');
const cutscene = (page: Page) => page.locator('#game-scene');
const number = async (page: Page, key: string) => Number(await arena(page).getAttribute(`data-${key}`));

interface OpenOptions {
  renderScale?: number;
  locale?: 'ru' | 'en';
  cameraEnabled?: boolean;
  campaignStage?: 'slider';
}

async function openGame(page: Page, { renderScale = 0.25, locale = 'ru', cameraEnabled = true, campaignStage }: OpenOptions = {}): Promise<void> {
  await page.addInitScript(({ locale, cameraEnabled, campaignStage }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty: 'warmup', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: cameraEnabled },
    }));
    if (campaignStage) localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: campaignStage }));
  }, { locale, cameraEnabled, campaignStage });
  await page.clock.install({ time: new Date('2026-12-15T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=${renderScale}`);
  await page.clock.pauseAt(new Date('2026-12-15T10:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

function artRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', request => {
    const url = request.url();
    if (url.includes('/art/fight/')) requests.push(url.split('/').pop() ?? url);
  });
  return requests;
}

async function openUnderpassFixture(page: Page, renderScale = 1): Promise<void> {
  await page.clock.install({ time: new Date('2026-12-15T09:00:00Z') });
  await page.goto(`${proofUrl}?renderScale=${renderScale}`);
  await expect(page.locator('#game-fight')).toHaveAttribute('data-stage', 'slider');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'underpass');
  await expect(arena(page)).toHaveAttribute('data-arena', 'underpass');
}

interface Pixel { r: number; g: number; b: number }

/** Reads the live canvas at a logical world point through the live camera and the plate pixel there. */
async function compareWorldToPlate(page: Page, plate: string, worldX: number, worldY: number) {
  const dataUrl = `data:image/webp;base64,${readFileSync(path.resolve(process.cwd(), 'public/art/fight', plate)).toString('base64')}`;
  return page.evaluate(async ({ plateDataUrl, wx, wy }) => {
    const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
    const scale = Number(canvas.dataset.cameraScale) || 1;
    const left = Number(canvas.dataset.cameraLeft) || 0;
    const top = Number(canvas.dataset.cameraTop) || 0;
    const screenX = (wx - left) * scale;
    const screenY = (wy - top) * scale;
    const sx = canvas.width / 1600, sy = canvas.height / 900;
    const mean = (context: CanvasRenderingContext2D, px: number, py: number, w: number, h: number) => {
      const x = Math.max(0, Math.min(context.canvas.width - 1, px));
      const y = Math.max(0, Math.min(context.canvas.height - 1, py));
      const ww = Math.max(1, Math.min(w, context.canvas.width - x));
      const hh = Math.max(1, Math.min(h, context.canvas.height - y));
      const data = context.getImageData(x, y, ww, hh).data;
      let r = 0, g = 0, b = 0;
      for (let i = 0; i < ww * hh; i++) { r += data[i * 4]!; g += data[i * 4 + 1]!; b += data[i * 4 + 2]!; }
      const n = ww * hh;
      return { r: r / n, g: g / n, b: b / n };
    };
    const lw = Math.max(1, Math.round(12 * sx)), lh = Math.max(1, Math.round(8 * sy));
    const live = mean(
      canvas.getContext('2d')!,
      Math.round(screenX * sx - lw / 2),
      Math.round(screenY * sy - lh / 2),
      lw, lh,
    );
    const image = new Image();
    image.src = plateDataUrl;
    await image.decode();
    const off = document.createElement('canvas');
    off.width = image.naturalWidth;
    off.height = image.naturalHeight;
    const context = off.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const pw = Math.max(1, Math.round(12 * image.naturalWidth / 1600));
    const ph = Math.max(1, Math.round(8 * image.naturalHeight / 900));
    const platePixel = mean(
      context,
      Math.round(wx * image.naturalWidth / 1600 - pw / 2),
      Math.round(wy * image.naturalHeight / 900 - ph / 2),
      pw, ph,
    );
    return {
      live,
      screen: { x: screenX, y: screenY },
      plate: platePixel,
    };
  }, { plateDataUrl: dataUrl, wx: worldX, wy: worldY });
}

const distance = (a: Pixel, b: Pixel): number => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);

function sampleInFrame(screen: { x: number; y: number }): boolean {
  return screen.x >= 12 && screen.x <= 1588 && screen.y >= 12 && screen.y <= 888;
}

async function expectUnderpassBackground(page: Page, label: string): Promise<void> {
  const floor = await compareWorldToPlate(page, UNDERPASS_PLATE, 800, 860);
  const yardFloor = await compareWorldToPlate(page, YARD_PLATE, 800, 860);
  if (sampleInFrame(floor.screen)) {
    expect(distance(floor.live, floor.plate), `${label}: floor matches the approved underpass plate`).toBeLessThan(35);
    expect(distance(floor.live, floor.plate), `${label}: underpass plate is closer than the courtyard`)
      .toBeLessThan(distance(floor.live, yardFloor.plate));
  }

  const foregroundLeft = await compareWorldToPlate(page, UNDERPASS_PLATE, 360, 875);
  if (sampleInFrame(foregroundLeft.screen)) {
    expect(distance(foregroundLeft.live, foregroundLeft.plate), `${label}: clear foreground floor left matches`).toBeLessThan(55);
  }
  const foregroundRight = await compareWorldToPlate(page, UNDERPASS_PLATE, 1240, 875);
  if (sampleInFrame(foregroundRight.screen)) {
    expect(distance(foregroundRight.live, foregroundRight.plate), `${label}: clear foreground floor right matches`).toBeLessThan(55);
  }

  const sign = await compareWorldToPlate(page, UNDERPASS_PLATE, 760, 300);
  expect(distance(sign.live, sign.plate), `${label}: МФЦ → sign matches the plate`).toBeLessThan(35);

  const tube = await compareWorldToPlate(page, UNDERPASS_PLATE, 730, 125);
  const tubeYard = await compareWorldToPlate(page, YARD_PLATE, 730, 125);
  const tubeOffice = await compareWorldToPlate(page, OFFICE_PLATE, 730, 125);
  expect(distance(tube.live, tube.plate), `${label}: hanging fluorescent tube matches the plate`).toBeLessThan(45);
  expect(distance(tube.live, tube.plate), `${label}: tube matches the underpass rather than the courtyard`)
    .toBeLessThan(distance(tube.live, tubeYard.plate));
  expect(distance(tube.live, tube.plate), `${label}: tube matches the underpass rather than the office`)
    .toBeLessThan(distance(tube.live, tubeOffice.plate));

  const stairs = await compareWorldToPlate(page, UNDERPASS_PLATE, 160, 470);
  const stairsInFrame = stairs.screen.x >= 0 && stairs.screen.x <= 1600 && stairs.screen.y >= 0 && stairs.screen.y <= 900;
  if (stairsInFrame) {
    expect(distance(stairs.live, stairs.plate), `${label}: left stair opening matches the plate`).toBeLessThan(70);
  }
}

async function capture(page: Page, info: TestInfo, name: string): Promise<void> {
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  const canvasPath = info.outputPath(`${name}-canvas.png`);
  const fullPath = info.outputPath(`${name}-full.png`);
  writeFileSync(canvasPath, Buffer.from(png.split(',')[1]!, 'base64'));
  await page.screenshot({ path: fullPath });
  if (process.env.CAPTURE_ISSUE_785 === '1') {
    copyFileSync(canvasPath, path.join(shots(), `${name}-canvas.png`));
    copyFileSync(fullPath, path.join(shots(), `${name}-full.png`));
  }
}

async function expectSliderFight(page: Page): Promise<void> {
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'slider');
  await expect(body(page)).toHaveAttribute('data-arena', 'underpass');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'underpass');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'slider');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', 'Неформал');
  await expect(page.locator('#game-fight')).not.toHaveAttribute('data-temporary', /.?/);
  await expect(page.locator('#fight-temporary-opponent')).toHaveCount(0);
  await expect(page.locator('.worker-hud strong')).toHaveText('НЕФОРМАЛ');
  await expect(page.locator('#worker-hp')).toHaveText('180 / 180');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-arena', 'underpass');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'slider');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

test('production Slider natural cutscene end starts the real Slider fight on underpass and continues to service', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production story route on the desktop project');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openGame(page, { campaignStage: 'slider' });

  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'slider');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await expect(body(page)).toHaveAttribute('data-stage', 'slider');
  await page.clock.runFor(duration('slider') + 500);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expectSliderFight(page);
  expect(requests).toContain(UNDERPASS_PLATE);
  await winSliderFight(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await page.locator('#fight-continue').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'service');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'service');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  expect(errors).toEqual([]);
});

test('production Slider cutscene skip starts the real Slider fight on underpass, Retry retains it, and a win continues to service', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production story route on the desktop project');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openGame(page, { campaignStage: 'slider' });

  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'slider');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expectSliderFight(page);
  expect(requests).toContain(UNDERPASS_PLATE);

  for (let seconds = 0; seconds < combatData.round.seconds
    && await arena(page).getAttribute('data-phase') === 'fighting'; seconds += 2) await page.clock.runFor(2000);
  await page.clock.runFor(3000);
  await expect(arena(page)).toHaveAttribute('data-phase', 'loss');
  await expect(body(page)).toHaveAttribute('data-result', 'loss');
  const lossToken = Number(await body(page).getAttribute('data-token'));
  await page.locator('#restart').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'slider');
  expect(Number(await body(page).getAttribute('data-token'))).toBe(lossToken + 1);
  await expectSliderFight(page);

  await winSliderFight(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await page.locator('#fight-continue').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'service');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'service');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  expect(errors).toEqual([]);
});

test('the upgraded Slider fixture runs the real fight host on the underpass plate under camera', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'full-raster canvas capture on the desktop project');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openUnderpassFixture(page, 1);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-15T10:00:00Z'));
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'officer');
  expect(await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
    return { width: canvas.width, height: canvas.height };
  })).toEqual({ width: 1600, height: 900 });
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expectUnderpassBackground(page, 'spawn capture');

  const spawn = {
    playerX: await number(page, 'player-x'),
    workerX: await number(page, 'worker-x'),
    cameraScale: await number(page, 'camera-scale'),
    cameraLeft: await number(page, 'camera-left'),
  };
  expect(spawn.playerX).toBeLessThan(600);
  expect(spawn.workerX).toBeGreaterThan(1000);
  expect(combatData.arena.ground).toBe(820);
  await capture(page, info, 'spawn-1366x768-ru');

  // Walk the Boxer toward the right wall; the follow camera pans/zooms while the fight stays on the underpass plate.
  await arena(page).focus();
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 90; i++) {
    await page.clock.runFor(60);
    if ((await number(page, 'player-x')) > 1050 && (await number(page, 'worker-x')) > 1330) break;
  }
  await page.keyboard.up('KeyD');
  await page.clock.runFor(100);
  const shifted = {
    playerX: await number(page, 'player-x'),
    workerX: await number(page, 'worker-x'),
    cameraScale: await number(page, 'camera-scale'),
    cameraLeft: await number(page, 'camera-left'),
  };
  expect(shifted.playerX).toBeGreaterThan(spawn.playerX + 300);
  expect(shifted.workerX).toBeGreaterThan(spawn.workerX + 100);
  expect(
    Math.abs(shifted.cameraScale - spawn.cameraScale) > 0.005 || Math.abs(shifted.cameraLeft - spawn.cameraLeft) > 5,
    'the in-round camera changed while the fight stayed on the underpass plate',
  ).toBe(true);
  await expect(arena(page)).toHaveAttribute('data-arena', 'underpass');
  await expectUnderpassBackground(page, 'right edge capture');
  await capture(page, info, 'wall-right-1366x768-ru');

  // Short landscape viewport of the live fight screen.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.clock.runFor(100);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(arena(page)).toBeVisible();
  await expect(page.locator('#pause')).toBeVisible();
  await expectUnderpassBackground(page, 'short landscape');
  await capture(page, info, 'short-landscape-844x390-ru');

  expect(requests).toContain(UNDERPASS_PLATE);
  expect(requests).not.toContain(UNDERPASS_THUMBNAIL);
  expect(requests).not.toContain(YARD_PLATE);
  expect(requests).not.toContain(OFFICE_PLATE);
  expect(errors).toEqual([]);
});

test('a failed underpass plate retry keeps the location and captures the first displayed frame', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'full-raster canvas capture on the desktop project');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  let failPlate = true;
  await page.route(`**/art/fight/${UNDERPASS_PLATE}`, route => {
    if (failPlate) { failPlate = false; return route.abort(); }
    return route.continue();
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await openUnderpassFixture(page, 1);

  await expect(page.getByRole('alert')).toHaveText('Не удалось загрузить бой.');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'underpass');
  await expect(arena(page)).toHaveAttribute('data-arena', 'underpass');
  await expect(page.locator('#load-status')).toContainText(UNDERPASS_PLATE);
  expect(requests.filter(name => name === UNDERPASS_PLATE)).toHaveLength(1);
  expect(requests).not.toContain(YARD_PLATE);
  expect(requests).not.toContain(OFFICE_PLATE);
  await page.clock.pauseAt(new Date('2026-12-15T10:00:00Z'));

  await page.locator('#retry').click();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'underpass');
  await expect(arena(page)).toHaveAttribute('data-arena', 'underpass');
  await capture(page, info, 'retry-first-frame-1366x768-ru');
  await expectUnderpassBackground(page, 'retry first frame');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(requests.filter(name => name === UNDERPASS_PLATE)).toHaveLength(2);
  expect(requests).not.toContain(YARD_PLATE);
  expect(requests).not.toContain(OFFICE_PLATE);
  expect(errors).toEqual([]);
});

test('the production Versus arena step offers the underpass for any lineup in RU and EN and launches it', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production Versus select on the desktop project');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openGame(page, { renderScale: 0.25 });
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'select');

  // Two-human visit with a non-default lineup: the underpass is offered beside the yard and office.
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-worker').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-officer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#arena-option-courtyard')).toHaveText('Двор у участкового');
  await expect(page.locator('#arena-option-precinct-office')).toHaveText('Кабинет участкового');
  await expect(page.locator('#arena-option-underpass')).toHaveText('Подземный переход');
  await page.locator('#arena-option-underpass').click();
  await expect(page.locator('#arena-preview-name')).toHaveText('Подземный переход');
  await expect(page.locator('#arena-preview')).toHaveAttribute('data-preview', 'underpass');
  await expect(page.locator('#arena-preview img')).toHaveAttribute('src', new RegExp(UNDERPASS_THUMBNAIL.replace('.', '\\.')));
  await expect.poll(() => page.locator('#arena-preview img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(640);
  await expect.poll(() => page.locator('#arena-preview img').evaluate(img => (img as HTMLImageElement).naturalHeight)).toBe(360);
  await page.locator('#arena-start').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-arena', 'underpass');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'worker-officer');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', 'underpass');
  await expect.poll(() => arena(page).getAttribute('data-phase'), { timeout: 30_000 }).toMatch(/countdown|fighting/);
  await expect(arena(page)).toHaveAttribute('data-arena', 'underpass');
  await expect.poll(async () => {
    const sample = await compareWorldToPlate(page, UNDERPASS_PLATE, 800, 860);
    if (!sampleInFrame(sample.screen)) {
      const sign = await compareWorldToPlate(page, UNDERPASS_PLATE, 760, 300);
      return distance(sign.live, sign.plate) < 35;
    }
    return distance(sample.live, sample.plate) < 35;
  }, { timeout: 30_000 }).toBe(true);
  expect(requests).toContain(UNDERPASS_PLATE);
  expect(requests).toContain(UNDERPASS_THUMBNAIL);
  expect(requests).not.toContain(YARD_PLATE);
  expect(requests).not.toContain(OFFICE_PLATE);

  // CPU visit with another lineup: the selected arena is independent of the seated fighters and controller.
  await arena(page).focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#versus-quit').click();
  await expect(page.locator('#menu')).toBeVisible();
  await page.locator('#settings').click();
  await page.locator('#settings-lang-en').click();
  await page.locator('#settings-back').click();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-officer').click();
  await page.locator('#versus-ready-p1').click();
  await chooseCpuOpponent(page, 'boxer');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#arena-option-courtyard')).toHaveText('Yard by the Precinct');
  await expect(page.locator('#arena-option-precinct-office')).toHaveText("Officer's Office");
  await expect(page.locator('#arena-option-underpass')).toHaveText('Underpass');
  await page.locator('#arena-option-underpass').click();
  await expect(page.locator('#arena-preview-name')).toHaveText('Underpass');
  await page.locator('#arena-start').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-arena', 'underpass');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'officer-boxer');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', 'underpass');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai', { timeout: 20_000 });
  await expect.poll(() => arena(page).getAttribute('data-phase'), { timeout: 30_000 }).toMatch(/countdown|fighting/);
  await expect(arena(page)).toHaveAttribute('data-arena', 'underpass');
  await expect.poll(async () => {
    const sample = await compareWorldToPlate(page, UNDERPASS_PLATE, 800, 860);
    if (!sampleInFrame(sample.screen)) {
      const sign = await compareWorldToPlate(page, UNDERPASS_PLATE, 760, 300);
      return distance(sign.live, sign.plate) < 35;
    }
    return distance(sample.live, sample.plate) < 35;
  }, { timeout: 30_000 }).toBe(true);
  expect(requests).not.toContain(YARD_PLATE);
  expect(requests).not.toContain(OFFICE_PLATE);
  expect(errors).toEqual([]);
});
