import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { scenes } from '../src/scenes.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';
import { verificationDirectory } from './verification-frames.ts';

const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-782', 'after');
const OFFICE_PLATE = 'precinct-office.webp';
const OFFICE_THUMBNAIL = 'precinct-office-thumb.webp';
const YARD_PLATE = 'arena.webp';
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

async function startToWorkerFight(page: Page): Promise<void> {
  await page.locator('#new-game').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'intro');
  await expect(body(page)).toHaveAttribute('data-context', 'new-game');
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'worker');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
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

async function enterPrecinctFight(page: Page, mode: 'natural' | 'skip'): Promise<void> {
  if (mode === 'natural') {
    await page.clock.runFor(duration('precinct') + 500);
  } else {
    await skipIntro(page);
  }
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'precinct');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'precinct-office');
  await expect(arena(page)).toHaveAttribute('data-arena', 'precinct-office');
  await expect(body(page)).toHaveAttribute('data-arena', 'precinct-office');
}

async function startOfficerFight(page: Page): Promise<void> {
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'officer');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

interface Pixel { r: number; g: number; b: number }

/** Maps a logical canvas pixel through the live camera to the approved plate pixel; both sides average a small block. */
async function compareBackgroundToPlate(page: Page, plate: string, screenX: number, screenY: number) {
  const dataUrl = `data:image/webp;base64,${readFileSync(path.resolve(process.cwd(), 'public/art/fight', plate)).toString('base64')}`;
  return page.evaluate(async ({ plateDataUrl, x, y }) => {
    const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
    const sx = canvas.width / 1600, sy = canvas.height / 900;
    const scale = Number(canvas.dataset.cameraScale) || 1;
    const left = Number(canvas.dataset.cameraLeft) || 0;
    const top = Number(canvas.dataset.cameraTop) || 0;
    const wx = Math.min(1599, Math.max(0, Math.round(left + x / scale)));
    const wy = Math.min(899, Math.max(0, Math.round(top + y / scale)));
    const mean = (context: CanvasRenderingContext2D, px: number, py: number, w: number, h: number) => {
      const cx = Math.max(0, Math.min(context.canvas.width - 1, px));
      const cy = Math.max(0, Math.min(context.canvas.height - 1, py));
      const ww = Math.max(1, Math.min(w, context.canvas.width - cx));
      const hh = Math.max(1, Math.min(h, context.canvas.height - cy));
      const data = context.getImageData(cx, cy, ww, hh).data;
      let r = 0, g = 0, b = 0;
      for (let i = 0; i < ww * hh; i++) { r += data[i * 4]!; g += data[i * 4 + 1]!; b += data[i * 4 + 2]!; }
      const n = ww * hh;
      return { r: r / n, g: g / n, b: b / n };
    };
    const live = mean(canvas.getContext('2d')!, Math.round(x * sx), Math.round(y * sy),
      Math.max(1, Math.round(24 * sx)), Math.max(1, Math.round(12 * sy)));
    const image = new Image();
    image.src = plateDataUrl;
    await image.decode();
    const off = document.createElement('canvas');
    off.width = image.naturalWidth;
    off.height = image.naturalHeight;
    const context = off.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const platePixel = mean(context,
      Math.round(wx * image.naturalWidth / 1600),
      Math.round(wy * image.naturalHeight / 900), 24, 12);
    return { live, world: { x: wx, y: wy }, plate: platePixel };
  }, { plateDataUrl: dataUrl, x: screenX, y: screenY });
}

const distance = (a: Pixel, b: Pixel): number => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);

async function expectOfficeBackground(page: Page, label: string): Promise<void> {
  // Follow-camera zoom can put a fighter over the old centre-floor pixel.
  // Keep the first clear canvas sample that still maps onto the office plate.
  const candidates = [800, 640, 500, 960, 360, 1100, 1240];
  let matched = false;
  for (const screenX of candidates) {
    const office = await compareBackgroundToPlate(page, OFFICE_PLATE, screenX, 860);
    const yard = await compareBackgroundToPlate(page, YARD_PLATE, screenX, 860);
    const officeDist = distance(office.live, office.plate);
    const yardDist = distance(yard.live, yard.plate);
    if (officeDist < 30 && officeDist < yardDist) {
      matched = true;
      break;
    }
  }
  expect(matched, `${label}: canvas floor matches the approved office plate`).toBe(true);
}

async function capture(page: Page, info: TestInfo, name: string): Promise<void> {
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  const canvasPath = info.outputPath(`${name}-canvas.png`);
  const fullPath = info.outputPath(`${name}-full.png`);
  writeFileSync(canvasPath, Buffer.from(png.split(',')[1]!, 'base64'));
  await page.screenshot({ path: fullPath });
  if (process.env.CAPTURE_ISSUE_782 === '1') {
    copyFileSync(canvasPath, path.join(shots(), `${name}-canvas.png`));
    copyFileSync(fullPath, path.join(shots(), `${name}-full.png`));
  }
}

test('normal cutscene end opens the Officer fight in precinct-office and victory continues to animator', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production story route on the desktop project');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openGame(page);

  await startToWorkerFight(page);
  // Worker remains in the courtyard, not the office.
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'courtyard');
  await expect(arena(page)).toHaveAttribute('data-arena', 'courtyard');
  await expect(body(page)).toHaveAttribute('data-arena', 'courtyard');
  expect(requests).toContain(YARD_PLATE);
  expect(requests).not.toContain(OFFICE_PLATE);

  await winWorkerToPrecinctCutscene(page);
  requests.length = 0;
  await enterPrecinctFight(page, 'natural');
  await startOfficerFight(page);
  await expectOfficeBackground(page, 'natural end spawn');
  expect(requests).toContain(OFFICE_PLATE);
  expect(requests).not.toContain(YARD_PLATE);
  expect(requests).not.toContain(OFFICE_THUMBNAIL);
  expect(requests.filter(name => name === OFFICE_PLATE)).toHaveLength(1);

  await winFightWithKeys(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await page.locator('#fight-continue').click();
  await expect(body(page)).toHaveAttribute('data-stage', 'animator');
  expect(errors).toEqual([]);
});

test('skipping the precinct cutscene enters the office; loss retry and the in-round restart keep it', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production story route on the desktop project');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openGame(page);
  await startToWorkerFight(page);
  await winWorkerToPrecinctCutscene(page);
  requests.length = 0;

  await enterPrecinctFight(page, 'skip');
  await startOfficerFight(page);
  await expectOfficeBackground(page, 'skip spawn');
  expect(requests).toContain(OFFICE_PLATE);
  expect(requests).not.toContain(YARD_PLATE);
  expect(requests.filter(name => name === OFFICE_PLATE)).toHaveLength(1);
  const token = Number(await body(page).getAttribute('data-token'));

  // Let the idle Boxer lose the Officer fight, then retry the same location.
  for (let i = 0; i < 20 && await arena(page).getAttribute('data-phase') === 'fighting'; i++) await page.clock.runFor(2000);
  await page.clock.runFor(3000);
  await expect(arena(page)).toHaveAttribute('data-phase', 'loss');
  await expect(body(page)).toHaveAttribute('data-result', 'loss');
  await page.locator('#restart').click();
  await expect(body(page)).toHaveAttribute('data-token', String(token + 1));
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'precinct-office');
  await expect(arena(page)).toHaveAttribute('data-arena', 'precinct-office');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expectOfficeBackground(page, 'loss retry');
  expect(requests).not.toContain(YARD_PLATE);

  // The story host exposes the in-round restart key; it rebuilds the round on the same loaded office plate.
  const loadsBeforeRestart = requests.filter(name => name === OFFICE_PLATE).length;
  await arena(page).focus();
  await page.keyboard.press('KeyR');
  await expect(arena(page)).toHaveAttribute('data-phase', 'countdown');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'precinct-office');
  await expect(arena(page)).toHaveAttribute('data-arena', 'precinct-office');
  await expectOfficeBackground(page, 'in-round restart');
  expect(requests.filter(name => name === OFFICE_PLATE)).toHaveLength(loadsBeforeRestart);
  expect(requests).not.toContain(YARD_PLATE);
  expect(errors).toEqual([]);
});

test('an office plate load failure retries the same location and paints the office', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production story route on the desktop project');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  let failOffice = true;
  await page.route(`**/art/fight/${OFFICE_PLATE}`, route => {
    if (failOffice) { failOffice = false; return route.abort(); }
    return route.continue();
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await openGame(page);
  await startToWorkerFight(page);
  await winWorkerToPrecinctCutscene(page);
  requests.length = 0;

  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'precinct');
  await expect(page.getByRole('alert')).toHaveText('Не удалось загрузить бой.');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'precinct-office');
  await expect(arena(page)).toHaveAttribute('data-arena', 'precinct-office');
  await expect(body(page)).toHaveAttribute('data-arena', 'precinct-office');
  await expect(page.locator('#load-status')).toContainText(OFFICE_PLATE);
  expect(requests.filter(name => name === OFFICE_PLATE)).toHaveLength(1);
  expect(requests).not.toContain(YARD_PLATE);

  await page.locator('#retry').click();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'precinct-office');
  await expect(arena(page)).toHaveAttribute('data-arena', 'precinct-office');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expectOfficeBackground(page, 'image-load retry');
  expect(requests.filter(name => name === OFFICE_PLATE)).toHaveLength(2);
  expect(requests).not.toContain(YARD_PLATE);
  expect(errors).toEqual([]);
});

test('real fight canvas evidence: spawn, shifted to a wall, and short landscape', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'full-raster canvas capture on the desktop project');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openGame(page, { renderScale: 1, cameraEnabled: true });
  await startToWorkerFight(page);
  await winWorkerToPrecinctCutscene(page);
  requests.length = 0;
  await enterPrecinctFight(page, 'skip');
  await startOfficerFight(page);

  expect(await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
    return { width: canvas.width, height: canvas.height };
  })).toEqual({ width: 1600, height: 900 });
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await expectOfficeBackground(page, 'spawn capture');
  const spawn = {
    playerX: await number(page, 'player-x'),
    workerX: await number(page, 'worker-x'),
    cameraScale: await number(page, 'camera-scale'),
    cameraLeft: await number(page, 'camera-left'),
  };
  expect(spawn.playerX).toBeLessThan(600);
  expect(spawn.workerX).toBeGreaterThan(1000);
  await capture(page, info, 'spawn-1366x768-ru');

  // Walk the Boxer toward the right wall; the Officer backs off ahead of him,
  // so both end near one wall while the follow camera pans/zooms on the office plate.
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
    'the in-round camera changed while the fight stayed on the office plate',
  ).toBe(true);
  await expect(arena(page)).toHaveAttribute('data-arena', 'precinct-office');
  await expectOfficeBackground(page, 'wall capture');
  await capture(page, info, 'wall-right-1366x768-ru');

  // A grounded low kick keeps its boots and strike pose readable on the office floor.
  await arena(page).focus();
  await page.keyboard.down('KeyS');
  await page.keyboard.press('KeyN');
  await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'crouchKick');
  await expectOfficeBackground(page, 'low kick capture');
  await capture(page, info, 'low-kick-1366x768-ru');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(1200);

  // Short landscape viewport of the live fight screen.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.clock.runFor(100);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(arena(page)).toBeVisible();
  await expect(page.locator('#pause')).toBeVisible();
  await expectOfficeBackground(page, 'short landscape');
  await capture(page, info, 'short-landscape-844x390-ru');

  expect(requests).toContain(OFFICE_PLATE);
  expect(requests).not.toContain(YARD_PLATE);
  expect(errors).toEqual([]);
});

test('the production Versus arena step offers the office for any lineup in RU and EN and launches it', async ({ page }, info) => {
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

  // Two-human visit with a non-default lineup: the arena step offers the office beside the courtyard.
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
  await expect(page.locator('#arena-option-precinct-office')).toBeVisible();
  await page.locator('#arena-option-precinct-office').click();
  await expect(page.locator('#arena-preview-name')).toHaveText('Кабинет участкового');
  await expect(page.locator('#arena-preview')).toHaveAttribute('data-preview', 'precinct-office');
  await expect(page.locator('#arena-preview img')).toHaveAttribute('src', new RegExp(OFFICE_THUMBNAIL.replace('.', '\\.')));
  await expect.poll(() => page.locator('#arena-preview img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(640);
  await page.locator('#arena-start').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-arena', 'precinct-office');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'worker-officer');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', 'precinct-office');
  await expect.poll(() => arena(page).getAttribute('data-phase'), { timeout: 30_000 }).toMatch(/countdown|fighting/);
  await expect(arena(page)).toHaveAttribute('data-arena', 'precinct-office');
  await expect.poll(async () => {
    const sample = await compareBackgroundToPlate(page, OFFICE_PLATE, 800, 860);
    return distance(sample.live, sample.plate) < 30;
  }, { timeout: 30_000 }).toBe(true);
  expect(requests).toContain(OFFICE_PLATE);
  expect(requests).toContain(OFFICE_THUMBNAIL);
  expect(requests).not.toContain(YARD_PLATE);

  // CPU visit with another lineup: the query is independent of fighter selection and controller.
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
  await page.locator('#arena-option-precinct-office').click();
  await expect(page.locator('#arena-preview-name')).toHaveText("Officer's Office");
  await page.locator('#arena-start').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-arena', 'precinct-office');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'officer-boxer');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', 'precinct-office');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai', { timeout: 20_000 });
  await expect.poll(() => arena(page).getAttribute('data-phase'), { timeout: 30_000 }).toMatch(/countdown|fighting/);
  await expect(arena(page)).toHaveAttribute('data-arena', 'precinct-office');
  await expect.poll(async () => {
    const sample = await compareBackgroundToPlate(page, OFFICE_PLATE, 800, 860);
    return distance(sample.live, sample.plate) < 30;
  }, { timeout: 30_000 }).toBe(true);
  expect(requests).not.toContain(YARD_PLATE);
  expect(errors).toEqual([]);
});
