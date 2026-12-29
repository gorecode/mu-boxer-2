import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { scenes } from '../src/scenes.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';
import { verificationDirectory } from './verification-frames.ts';

const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-783', 'after');
const YARD_PLATE = 'arena.webp';
const YARD_THUMBNAIL = 'arena-thumb.webp';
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
}

async function openGame(page: Page, { renderScale = 0.25, locale = 'ru', cameraEnabled = true }: OpenOptions = {}): Promise<void> {
  await page.addInitScript(({ locale, cameraEnabled }) => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale, difficulty: 'warmup', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: cameraEnabled },
  })), { locale, cameraEnabled });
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

async function startToWorkerCutscene(page: Page): Promise<void> {
  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
}

async function enterWorkerFight(page: Page, mode: 'natural' | 'skip' = 'skip'): Promise<void> {
  await startToWorkerCutscene(page);
  if (mode === 'natural') {
    await page.clock.runFor(duration('worker') + 500);
  } else {
    await skipIntro(page);
  }
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'worker');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'courtyard');
  await expect(arena(page)).toHaveAttribute('data-arena', 'courtyard');
  await expect(body(page)).toHaveAttribute('data-arena', 'courtyard');
}

async function startWorkerFight(page: Page): Promise<void> {
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'worker');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

async function winFightWithKeys(page: Page): Promise<void> {
  await arena(page).focus();
  for (let i = 0; i < 300; i++) {
    if (await arena(page).getAttribute('data-phase') !== 'fighting') break;
    const px = await number(page, 'player-x');
    const wx = await number(page, 'worker-x');
    const key = wx >= px ? 'KeyD' : 'KeyA';
    await page.keyboard.up(key === 'KeyD' ? 'KeyA' : 'KeyD');
    await page.keyboard.down(key);
    await page.clock.runFor(120);
    await page.keyboard.press('KeyJ');
    await page.clock.runFor(220);
  }
  await page.keyboard.up('KeyA');
  await page.keyboard.up('KeyD');
  await page.clock.runFor(3000);
}

async function winWorkerToPrecinctCutscene(page: Page): Promise<void> {
  await winFightWithKeys(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await page.locator('#fight-continue').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'precinct');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'precinct');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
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
      world: { x: screenX, y: screenY },
      screen: { x: screenX, y: screenY },
      plate: platePixel,
    };
  }, { plateDataUrl: dataUrl, wx: worldX, wy: worldY });
}

const distance = (a: Pixel, b: Pixel): number => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);

function sampleInFrame(screen: { x: number; y: number }): boolean {
  return screen.x >= 12 && screen.x <= 1588 && screen.y >= 12 && screen.y <= 888;
}

async function expectCourtyardBackground(page: Page, label: string): Promise<void> {
  const floor = await compareWorldToPlate(page, YARD_PLATE, 800, 860);
  const officeFloor = await compareWorldToPlate(page, OFFICE_PLATE, 800, 860);
  if (sampleInFrame(floor.screen)) {
    expect(distance(floor.live, floor.plate), `${label}: floor matches the approved courtyard plate`).toBeLessThan(35);
    expect(distance(floor.live, floor.plate), `${label}: courtyard plate is closer than the office`)
      .toBeLessThan(distance(floor.live, officeFloor.plate));
  }

  const wet = await compareWorldToPlate(page, YARD_PLATE, 760, 660);
  expect(distance(wet.live, wet.plate), `${label}: wet concrete patch at the back matches the plate`).toBeLessThan(25);

  const tape = await compareWorldToPlate(page, YARD_PLATE, 800, 530);
  expect(distance(tape.live, tape.plate), `${label}: red-white tape at the back matches the plate`).toBeLessThan(25);

  const door = await compareWorldToPlate(page, YARD_PLATE, 1380, 400);
  if (sampleInFrame(door.screen)) {
    expect(distance(door.live, door.plate), `${label}: right-hand door matches the plate`).toBeLessThan(75);
  }

  const stoop = await compareWorldToPlate(page, YARD_PLATE, 1350, 620);
  if (sampleInFrame(stoop.screen)) {
    expect(distance(stoop.live, stoop.plate), `${label}: right-hand stoop matches the plate`).toBeLessThan(45);
  }
}

async function capture(page: Page, info: TestInfo, name: string): Promise<void> {
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  const canvasPath = info.outputPath(`${name}-canvas.png`);
  const fullPath = info.outputPath(`${name}-full.png`);
  writeFileSync(canvasPath, Buffer.from(png.split(',')[1]!, 'base64'));
  await page.screenshot({ path: fullPath });
  if (process.env.CAPTURE_ISSUE_783 === '1') {
    copyFileSync(canvasPath, path.join(shots(), `${name}-canvas.png`));
    copyFileSync(fullPath, path.join(shots(), `${name}-full.png`));
  }
}

test('normal Worker scene end opens the fight in the courtyard and victory continues to the precinct scene', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production story route on the desktop project');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openGame(page);

  await enterWorkerFight(page, 'natural');
  await startWorkerFight(page);
  await expectCourtyardBackground(page, 'normal scene end spawn');
  expect(requests).toContain(YARD_PLATE);
  expect(requests).not.toContain(OFFICE_PLATE);
  expect(requests).not.toContain(YARD_THUMBNAIL);
  expect(requests.filter(name => name === YARD_PLATE)).toHaveLength(1);

  await winWorkerToPrecinctCutscene(page);
  expect(errors).toEqual([]);
});

test('skipping the Worker cutscene enters the courtyard; loss retry and in-round restart keep it', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production story route on the desktop project');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openGame(page);

  await enterWorkerFight(page, 'skip');
  await startWorkerFight(page);
  await expectCourtyardBackground(page, 'skip spawn');
  expect(requests).toContain(YARD_PLATE);
  expect(requests).not.toContain(OFFICE_PLATE);
  expect(requests.filter(name => name === YARD_PLATE)).toHaveLength(1);
  const token = Number(await body(page).getAttribute('data-token'));

  // Let the idle Boxer lose the Worker fight, then retry the same location.
  for (let i = 0; i < 45 && await arena(page).getAttribute('data-phase') === 'fighting'; i++) await page.clock.runFor(2000);
  await page.clock.runFor(3000);
  await expect(arena(page)).toHaveAttribute('data-phase', 'loss');
  await expect(body(page)).toHaveAttribute('data-result', 'loss');
  await page.locator('#restart').click();
  await expect(body(page)).toHaveAttribute('data-token', String(token + 1));
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'courtyard');
  await expect(arena(page)).toHaveAttribute('data-arena', 'courtyard');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expectCourtyardBackground(page, 'loss retry');
  expect(requests).not.toContain(OFFICE_PLATE);

  // The in-round restart key rebuilds the round on the same loaded plate.
  const loadsBeforeRestart = requests.filter(name => name === YARD_PLATE).length;
  await arena(page).focus();
  await page.keyboard.press('KeyR');
  await expect(arena(page)).toHaveAttribute('data-phase', 'countdown');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'courtyard');
  await expect(arena(page)).toHaveAttribute('data-arena', 'courtyard');
  await expectCourtyardBackground(page, 'in-round restart');
  expect(requests.filter(name => name === YARD_PLATE)).toHaveLength(loadsBeforeRestart);
  expect(requests).not.toContain(OFFICE_PLATE);

  await winWorkerToPrecinctCutscene(page);
  expect(errors).toEqual([]);
});

test('a courtyard plate load failure retries the same location and paints the approved first frame', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production story route on the desktop project');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  let failYard = true;
  await page.route(`**/art/fight/${YARD_PLATE}`, route => {
    if (failYard) { failYard = false; return route.abort(); }
    return route.continue();
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await openGame(page, { renderScale: 1 });

  await enterWorkerFight(page, 'skip');
  await expect(page.getByRole('alert')).toHaveText('Не удалось загрузить бой.');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'courtyard');
  await expect(arena(page)).toHaveAttribute('data-arena', 'courtyard');
  await expect(body(page)).toHaveAttribute('data-arena', 'courtyard');
  await expect(page.locator('#load-status')).toContainText(YARD_PLATE);
  expect(requests.filter(name => name === YARD_PLATE)).toHaveLength(1);
  expect(requests).not.toContain(OFFICE_PLATE);

  await page.locator('#retry').click();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'courtyard');
  await expect(arena(page)).toHaveAttribute('data-arena', 'courtyard');
  await capture(page, info, 'retry-first-frame-1366x768-ru');
  await expectCourtyardBackground(page, 'image-load retry first frame');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(requests.filter(name => name === YARD_PLATE)).toHaveLength(2);
  expect(requests).not.toContain(OFFICE_PLATE);
  expect(errors).toEqual([]);
});

test('real fight canvas evidence: spawn, left wall and short landscape keep the dry lane and scenery', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'full-raster canvas capture on the desktop project');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openGame(page, { renderScale: 1, cameraEnabled: true });

  await enterWorkerFight(page, 'skip');
  await startWorkerFight(page);
  expect(await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
    return { width: canvas.width, height: canvas.height };
  })).toEqual({ width: 1600, height: 900 });
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await expectCourtyardBackground(page, 'spawn capture');
  const spawn = {
    playerX: await number(page, 'player-x'),
    workerX: await number(page, 'worker-x'),
    cameraScale: await number(page, 'camera-scale'),
    cameraLeft: await number(page, 'camera-left'),
  };
  expect(spawn.playerX).toBeLessThan(500);
  expect(spawn.workerX).toBeGreaterThan(1100);
  // The wet slab ends around y=740; the shared ground anchor at 820 holds both pairs of boots on the dry lane.
  expect(combatData.arena.ground).toBe(820);
  expect(combatData.arena.ground).toBeGreaterThan(740);
  await capture(page, info, 'spawn-1366x768-ru');

  // Walk the Boxer back to the left wall; the follow camera changes while both fighters stay on the courtyard plate.
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 30; i++) {
    await page.clock.runFor(60);
    if ((await number(page, 'player-x')) <= 230) break;
  }
  await page.keyboard.up('KeyA');
  await page.clock.runFor(100);
  const shifted = {
    playerX: await number(page, 'player-x'),
    workerX: await number(page, 'worker-x'),
    cameraScale: await number(page, 'camera-scale'),
    cameraLeft: await number(page, 'camera-left'),
  };
  expect(shifted.playerX).toBeLessThanOrEqual(235);
  expect(shifted.workerX).toBeGreaterThan(1000);
  expect(
    Math.abs(shifted.cameraScale - spawn.cameraScale) > 0.005 || Math.abs(shifted.cameraLeft - spawn.cameraLeft) > 5,
    'the in-round camera changed while the fight stayed on the courtyard plate',
  ).toBe(true);
  await expect(arena(page)).toHaveAttribute('data-arena', 'courtyard');
  await expectCourtyardBackground(page, 'left wall capture');
  await capture(page, info, 'wall-left-1366x768-ru');

  // Short landscape viewport of the live fight screen.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.clock.runFor(100);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(arena(page)).toBeVisible();
  await expect(page.locator('#pause')).toBeVisible();
  await expectCourtyardBackground(page, 'short landscape');
  await capture(page, info, 'short-landscape-844x390-ru');

  expect(requests).toContain(YARD_PLATE);
  expect(requests).not.toContain(OFFICE_PLATE);
  expect(errors).toEqual([]);
});

test('the production Versus arena step selects the courtyard for any lineup in RU and EN and launches it', async ({ page }, info) => {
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

  // Two-human visit with a non-default lineup: the courtyard stays available beside the office.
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
  await page.locator('#arena-option-courtyard').click();
  await expect(page.locator('#arena-preview-name')).toHaveText('Двор у участкового');
  await expect(page.locator('#arena-preview')).toHaveAttribute('data-preview', 'courtyard');
  await expect(page.locator('#arena-preview img')).toHaveAttribute('src', new RegExp(YARD_THUMBNAIL.replace('.', '\\.')));
  await expect.poll(() => page.locator('#arena-preview img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(640);
  await expect.poll(() => page.locator('#arena-preview img').evaluate(img => (img as HTMLImageElement).naturalHeight)).toBe(360);
  await page.locator('#arena-start').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-arena', 'courtyard');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'worker-officer');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', 'courtyard');
  await expect.poll(() => arena(page).getAttribute('data-phase'), { timeout: 30_000 }).toMatch(/countdown|fighting/);
  await expect(arena(page)).toHaveAttribute('data-arena', 'courtyard');
  await expect.poll(async () => {
    const sample = await compareWorldToPlate(page, YARD_PLATE, 800, 860);
    if (!sampleInFrame(sample.screen)) {
      const tape = await compareWorldToPlate(page, YARD_PLATE, 800, 530);
      return distance(tape.live, tape.plate) < 25;
    }
    return distance(sample.live, sample.plate) < 35;
  }, { timeout: 30_000 }).toBe(true);
  expect(requests).toContain(YARD_PLATE);
  expect(requests).toContain(YARD_THUMBNAIL);
  expect(requests).not.toContain(OFFICE_PLATE);

  // CPU visit with another lineup: the selected arena is independent of the seated fighters and controller.
  await page.locator('#arena').focus();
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
  await page.locator('#arena-option-courtyard').click();
  await expect(page.locator('#arena-preview-name')).toHaveText('Yard by the Precinct');
  await page.locator('#arena-start').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-arena', 'courtyard');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'officer-boxer');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', 'courtyard');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai', { timeout: 20_000 });
  await expect.poll(() => arena(page).getAttribute('data-phase'), { timeout: 30_000 }).toMatch(/countdown|fighting/);
  await expect(arena(page)).toHaveAttribute('data-arena', 'courtyard');
  await expect.poll(async () => {
    const sample = await compareWorldToPlate(page, YARD_PLATE, 800, 860);
    if (!sampleInFrame(sample.screen)) {
      const tape = await compareWorldToPlate(page, YARD_PLATE, 800, 530);
      return distance(tape.live, tape.plate) < 25;
    }
    return distance(sample.live, sample.plate) < 35;
  }, { timeout: 30_000 }).toBe(true);
  expect(requests).not.toContain(OFFICE_PLATE);
  expect(errors).toEqual([]);
});

test('standalone and Practice default consumers paint the approved courtyard through the shared loader', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'shared default consumer routes on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  await page.goto(`${origin}/fight.html`);
  const standalone = arena(page);
  await expect(standalone).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(standalone).toHaveAttribute('data-arena', 'courtyard');
  await expectCourtyardBackground(page, 'standalone default');

  await page.goto(`${origin}/practice.html?from=menu`);
  const practice = arena(page);
  await expect(practice).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(practice).toHaveAttribute('data-arena', 'courtyard');
  await expect(practice).toHaveAttribute('data-phase', 'fighting', { timeout: 15_000 });

  const fullLoads = requests.filter(name => name === YARD_PLATE);
  expect(fullLoads.length, 'both default hosts requested the shared courtyard bitmap').toBeGreaterThanOrEqual(2);
  expect(requests).not.toContain(YARD_THUMBNAIL);
  expect(requests).not.toContain(OFFICE_PLATE);
  expect(errors).toEqual([]);
});

test('the yard loses its spare shovel only while a Worker occupies either seat', async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, soundEnabled: false, dev: { combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-12-29T04:00:00Z') });
  await page.goto(`${origin}/practice.html`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.pauseAt(new Date('2026-12-29T05:00:00Z'));
  const courtyard = async () => {
    await page.clock.runFor(80);
    const blade = await compareWorldToPlate(page, YARD_PLATE, 1183, 670);
    const handle = await compareWorldToPlate(page, YARD_PLATE, 1220, 379);
    const step = await compareWorldToPlate(page, YARD_PLATE, 1294, 670);
    for (const part of [blade, handle, step]) expect(sampleInFrame(part.screen)).toBe(true);
    return { blade: blade.live, handle: handle.live, step: step.live };
  };
  const worker = await courtyard();
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await page.keyboard.press('Escape');
  for (const [seat, fighter, removed] of [['dummy', 'officer', false], ['player', 'worker', true], ['player', 'boxer', false]] as const) {
    await page.locator(`#practice-free-setup [data-${seat}=${fighter}]`).click();
    await expect(arena(page)).toHaveAttribute(`data-free-${seat}`, fighter);
    await page.locator('#resume').click();
    const scene = await courtyard();
    // Same plate, camera and lighting. Only the two shovel samples should
    // change on swapping out the Worker. Neither fighter covers these points.
    expect(distance(scene.step, worker.step)).toBeLessThan(5);
    for (const part of ['blade', 'handle'] as const) {
      const delta = distance(scene[part], worker[part]);
      if (removed) expect(delta, part).toBeLessThan(5);
      else expect(delta, part).toBeGreaterThan(35);
    }
    await page.keyboard.press('Escape');
  }
});
