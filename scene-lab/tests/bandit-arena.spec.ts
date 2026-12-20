import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { scenes } from '../src/scenes.ts';
import { winPassiveWithKeys } from './gamepad-helpers.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';

const origin = harness.previewBase;
const proofUrl = harness.devUrl('/tests/fixtures/proof-bandit.html');
const shots = path.resolve(process.cwd(), '../docs/design/issue-788/after');
const BANDIT_PLATE = 'mfc-manager-office.webp';
const BANDIT_THUMBNAIL = 'mfc-manager-office-thumb.webp';
const YARD_PLATE = 'arena.webp';
const OFFICE_PLATE = 'precinct-office.webp';
const QUEUE_PLATE = 'mfc-queue.webp';
const duration = (id: string) => scenes.find(scene => scene.id === id)!.duration;

const arena = (page: Page) => page.locator('#arena');
const body = (page: Page) => page.locator('body');
const cutscene = (page: Page) => page.locator('#game-scene');
const number = async (page: Page, key: string) => Number(await arena(page).getAttribute(`data-${key}`));

interface OpenOptions {
  renderScale?: number;
  locale?: 'ru' | 'en';
  cameraEnabled?: boolean;
  campaignStage?: 'bandit';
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

async function openBanditFixture(page: Page, renderScale = 1): Promise<void> {
  await page.clock.install({ time: new Date('2026-12-15T09:00:00Z') });
  await page.clock.pauseAt(new Date('2026-12-15T09:00:00Z'));
  await page.goto(`${proofUrl}?renderScale=${renderScale}`);
  await expect(page.locator('#game-fight')).toHaveAttribute('data-stage', 'bandit');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-manager-office');
}

interface Pixel { r: number; g: number; b: number }

/** Maps a logical world point through the live camera and compares blocks of the live canvas and approved plate. */
async function compareWorldToPlate(page: Page, plate: string, worldX: number, worldY: number) {
  const dataUrl = `data:image/webp;base64,${readFileSync(path.resolve(process.cwd(), 'public/art/fight', plate)).toString('base64')}`;
  return page.evaluate(async ({ plateDataUrl, wx, wy }) => {
    const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
    const sx = canvas.width / 1600, sy = canvas.height / 900;
    const scale = Number(canvas.dataset.cameraScale) || 1;
    const left = Number(canvas.dataset.cameraLeft) || 0;
    const top = Number(canvas.dataset.cameraTop) || 0;
    const screenX = (wx - left) * scale;
    const screenY = (wy - top) * scale;
    const mean = (context: CanvasRenderingContext2D, px: number, py: number, w: number, h: number) => {
      const data = context.getImageData(px, py, w, h).data;
      let r = 0, g = 0, b = 0;
      for (let i = 0; i < w * h; i++) { r += data[i * 4]!; g += data[i * 4 + 1]!; b += data[i * 4 + 2]!; }
      const n = w * h;
      return { r: r / n, g: g / n, b: b / n };
    };
    const lw = Math.max(1, Math.round(24 * sx)), lh = Math.max(1, Math.round(12 * sy));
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
    const pw = Math.round(24 * image.naturalWidth / 1600), ph = Math.round(12 * image.naturalHeight / 900);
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

async function expectBanditBackground(page: Page, label: string, options: { phoneVisible?: boolean } = {}): Promise<void> {
  const floor = await compareWorldToPlate(page, BANDIT_PLATE, 800, 860);
  const yardFloor = await compareWorldToPlate(page, YARD_PLATE, 800, 860);
  if (sampleInFrame(floor.screen)) {
    expect(distance(floor.live, floor.plate), `${label}: floor matches the approved manager's office plate`).toBeLessThan(35);
    expect(distance(floor.live, floor.plate), `${label}: manager's office plate is closer than the courtyard`)
      .toBeLessThan(distance(floor.live, yardFloor.plate));
  }

  const foregroundLeft = await compareWorldToPlate(page, BANDIT_PLATE, 360, 875);
  if (sampleInFrame(foregroundLeft.screen)) {
    expect(distance(foregroundLeft.live, foregroundLeft.plate), `${label}: clear foreground floor left matches`).toBeLessThan(55);
  }
  const foregroundRight = await compareWorldToPlate(page, BANDIT_PLATE, 1240, 875);
  if (sampleInFrame(foregroundRight.screen)) {
    expect(distance(foregroundRight.live, foregroundRight.plate), `${label}: clear foreground floor right matches`).toBeLessThan(55);
  }

  const window = await compareWorldToPlate(page, BANDIT_PLATE, 690, 150);
  const windowYard = await compareWorldToPlate(page, YARD_PLATE, 690, 150);
  expect(window.screen.x, `${label}: office window is in frame`).toBeGreaterThan(12);
  expect(window.screen.x, `${label}: office window is in frame`).toBeLessThan(1588);
  expect(window.screen.y, `${label}: office window is in frame`).toBeGreaterThan(12);
  expect(window.screen.y, `${label}: office window is in frame`).toBeLessThan(888);
  expect(distance(window.live, window.plate), `${label}: office window matches the plate`).toBeLessThan(35);
  expect(distance(window.live, window.plate), `${label}: office window beats the courtyard`)
    .toBeLessThan(distance(window.live, windowYard.plate));

  const radiator = await compareWorldToPlate(page, BANDIT_PLATE, 650, 520);
  const radiatorYard = await compareWorldToPlate(page, YARD_PLATE, 650, 520);
  expect(radiator.screen.x, `${label}: radiator is in frame`).toBeGreaterThan(12);
  expect(radiator.screen.x, `${label}: radiator is in frame`).toBeLessThan(1588);
  expect(radiator.screen.y, `${label}: radiator is in frame`).toBeGreaterThan(12);
  expect(radiator.screen.y, `${label}: radiator is in frame`).toBeLessThan(888);
  expect(distance(radiator.live, radiator.plate), `${label}: radiator matches the plate`).toBeLessThan(35);
  expect(distance(radiator.live, radiator.plate), `${label}: radiator beats the courtyard`)
    .toBeLessThan(distance(radiator.live, radiatorYard.plate));

  const branches = await compareWorldToPlate(page, BANDIT_PLATE, 720, 200);
  expect(branches.screen.x, `${label}: bare branches are in frame`).toBeGreaterThan(12);
  expect(branches.screen.x, `${label}: bare branches are in frame`).toBeLessThan(1588);
  expect(branches.screen.y, `${label}: bare branches are in frame`).toBeGreaterThan(12);
  expect(branches.screen.y, `${label}: bare branches are in frame`).toBeLessThan(888);
  expect(distance(branches.live, branches.plate), `${label}: bare branches through the window match the plate`).toBeLessThan(35);

  const drawers = await compareWorldToPlate(page, BANDIT_PLATE, 1460, 300);
  const drawersQueue = await compareWorldToPlate(page, QUEUE_PLATE, 1460, 300);
  expect(drawers.screen.x, `${label}: cabinet drawers are in frame`).toBeGreaterThan(12);
  expect(drawers.screen.x, `${label}: cabinet drawers are in frame`).toBeLessThan(1588);
  expect(drawers.screen.y, `${label}: cabinet drawers are in frame`).toBeGreaterThan(12);
  expect(drawers.screen.y, `${label}: cabinet drawers are in frame`).toBeLessThan(888);
  expect(distance(drawers.live, drawers.plate), `${label}: cabinet drawers match the plate`).toBeLessThan(35);
  expect(distance(drawers.live, drawers.plate), `${label}: cabinet drawers beat the queue`)
    .toBeLessThan(distance(drawers.live, drawersQueue.plate));

  if (options.phoneVisible) {
    const phone = await compareWorldToPlate(page, BANDIT_PLATE, 1180, 505);
    const phoneOffice = await compareWorldToPlate(page, OFFICE_PLATE, 1180, 505);
    expect(phone.screen.x, `${label}: phone on the intact desk is in frame`).toBeGreaterThan(12);
    expect(phone.screen.x, `${label}: phone on the intact desk is in frame`).toBeLessThan(1588);
    expect(phone.screen.y, `${label}: phone on the intact desk is in frame`).toBeGreaterThan(12);
    expect(phone.screen.y, `${label}: phone on the intact desk is in frame`).toBeLessThan(888);
    expect(distance(phone.live, phone.plate), `${label}: phone on the intact desk matches the plate`).toBeLessThan(35);
    expect(distance(phone.live, phone.plate), `${label}: phone beats the officer office`)
      .toBeLessThan(distance(phone.live, phoneOffice.plate));
  }
}

async function capture(page: Page, info: TestInfo, name: string): Promise<void> {
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  const canvasPath = info.outputPath(`${name}-canvas.png`);
  const fullPath = info.outputPath(`${name}-full.png`);
  writeFileSync(canvasPath, Buffer.from(png.split(',')[1]!, 'base64'));
  await page.screenshot({ path: fullPath });
  if (process.env.CAPTURE_ISSUE_788 === '1') {
    mkdirSync(shots, { recursive: true });
    copyFileSync(canvasPath, path.join(shots, `${name}-canvas.png`));
    copyFileSync(fullPath, path.join(shots, `${name}-full.png`));
  }
}

async function expectTemporaryFight(page: Page): Promise<void> {
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'bandit');
  await expect(body(page)).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'story-dummy');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', 'Бандит');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-temporary', 'true');
  await expect(page.locator('#fight-temporary-opponent')).toHaveText('Временный противник: манекен');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'story-dummy');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
}

test('production Bandit natural cutscene end starts the temporary fight on mfc-manager-office and continues to epilogue', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production story route on the desktop project');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openGame(page, { campaignStage: 'bandit' });

  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'bandit');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await expect(body(page)).toHaveAttribute('data-stage', 'bandit');
  await page.clock.runFor(duration('bandit') + 500);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expectTemporaryFight(page);
  expect(requests).toContain(BANDIT_PLATE);
  expect(await winPassiveWithKeys(page), 'the mannequin hurt pose answered a real contact').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await page.locator('#fight-continue').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'epilogue');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'epilogue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  expect(errors).toEqual([]);
});

test('production Bandit cutscene skip starts the temporary fight on mfc-manager-office and continues to epilogue', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production story route on the desktop project');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openGame(page, { campaignStage: 'bandit' });

  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'bandit');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expectTemporaryFight(page);
  expect(requests).toContain(BANDIT_PLATE);
  expect(await winPassiveWithKeys(page), 'the mannequin hurt pose answered a real contact').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await page.locator('#fight-continue').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'epilogue');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'epilogue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  expect(errors).toEqual([]);
});

test("the upgraded Bandit fixture runs the real fight host on the manager's office plate under camera", async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'full-raster canvas capture on the desktop project');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openBanditFixture(page, 1);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });

  // First displayed image of the successful lead-in: the loaded plate before the countdown advances.
  await capture(page, info, 'lead-in-1366x768-ru');
  expect(await page.evaluate(() => (window as unknown as { banditStory: { stage(): { id: string; character: string | null; arena: string | null } } }).banditStory.stage()))
    .toEqual({ id: 'bandit', character: 'officer', arena: 'mfc-manager-office' });
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'officer');
  expect(await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
    return { width: canvas.width, height: canvas.height };
  })).toEqual({ width: 1600, height: 900 });
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'boxer');
  expect(await page.evaluate(() => document.querySelector('.fighter-hud.worker-hud strong')?.textContent ?? ''))
    .toContain('УЧАСТКОВЫЙ');
  await capture(page, info, 'spawn-1366x768-ru');
  await expectBanditBackground(page, 'spawn capture');

  const spawn = {
    playerX: await number(page, 'player-x'),
    workerX: await number(page, 'worker-x'),
    cameraScale: await number(page, 'camera-scale'),
    cameraLeft: await number(page, 'camera-left'),
  };
  expect(spawn.playerX).toBeLessThan(600);
  expect(spawn.workerX).toBeGreaterThan(1000);
  expect(combatData.arena.ground).toBe(820);

  // Walk the Boxer toward the right wall; the follow camera pans/zooms while the fight stays on the manager's office plate.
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
    "the in-round camera changed while the fight stayed on the manager's office plate",
  ).toBe(true);
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-manager-office');
  await capture(page, info, 'wall-right-1366x768-ru');
  await expectBanditBackground(page, 'right edge capture', { phoneVisible: true });

  // Short landscape viewport of the live fight screen.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.clock.runFor(100);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(arena(page)).toBeVisible();
  await expect(page.locator('#pause')).toBeVisible();
  await expectBanditBackground(page, 'short landscape', { phoneVisible: true });
  await capture(page, info, 'short-landscape-844x390-ru');

  expect(requests).toContain(BANDIT_PLATE);
  expect(requests).not.toContain(BANDIT_THUMBNAIL);
  expect(requests).not.toContain(YARD_PLATE);
  expect(requests).not.toContain(OFFICE_PLATE);
  expect(requests).not.toContain(QUEUE_PLATE);
  expect(errors).toEqual([]);
});

test("a failed manager's office plate retry keeps the location and captures the first displayed frame", async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'full-raster canvas capture on the desktop project');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  let failPlate = true;
  await page.route(`**/art/fight/${BANDIT_PLATE}`, route => {
    if (failPlate) { failPlate = false; return route.abort(); }
    return route.continue();
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await openBanditFixture(page, 1);

  await expect(page.getByRole('alert')).toHaveText('Не удалось загрузить бой.');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(page.locator('#load-status')).toContainText(BANDIT_PLATE);
  expect(requests.filter(name => name === BANDIT_PLATE)).toHaveLength(1);
  expect(requests).not.toContain(YARD_PLATE);
  expect(requests).not.toContain(OFFICE_PLATE);
  expect(requests).not.toContain(QUEUE_PLATE);

  await page.locator('#retry').click();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-manager-office');
  await capture(page, info, 'retry-first-frame-1366x768-ru');
  await expectBanditBackground(page, 'retry first frame');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(requests.filter(name => name === BANDIT_PLATE)).toHaveLength(2);
  expect(requests).not.toContain(YARD_PLATE);
  expect(requests).not.toContain(OFFICE_PLATE);
  expect(requests).not.toContain(QUEUE_PLATE);
  expect(errors).toEqual([]);
});

test("the production Versus arena step offers mfc-manager-office for any lineup in RU and EN and launches it", async ({ page }, info) => {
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

  // Two-human visit with a non-default lineup: the manager's office is offered after the earlier locations.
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
  await expect(page.locator('#arena-option-mfc-queue')).toHaveText('Очередь в МФЦ');
  await expect(page.locator('#arena-option-mfc-manager-office')).toHaveText('Кабинет начальника МФЦ');
  await page.locator('#arena-option-mfc-manager-office').click();
  await expect(page.locator('#arena-preview-name')).toHaveText('Кабинет начальника МФЦ');
  await expect(page.locator('#arena-preview')).toHaveAttribute('data-preview', 'mfc-manager-office');
  await expect(page.locator('#arena-preview img')).toHaveAttribute('src', new RegExp(BANDIT_THUMBNAIL.replace('.', '\\.')));
  await expect.poll(() => page.locator('#arena-preview img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(640);
  await expect.poll(() => page.locator('#arena-preview img').evaluate(img => (img as HTMLImageElement).naturalHeight)).toBe(360);
  await page.locator('#arena-start').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'worker-officer');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect.poll(() => arena(page).getAttribute('data-phase'), { timeout: 30_000 }).toMatch(/countdown|fighting/);
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect.poll(async () => {
    const sample = await compareWorldToPlate(page, BANDIT_PLATE, 800, 860);
    if (!sampleInFrame(sample.screen)) {
      const window = await compareWorldToPlate(page, BANDIT_PLATE, 690, 150);
      return distance(window.live, window.plate) < 35;
    }
    return distance(sample.live, sample.plate) < 35;
  }, { timeout: 30_000 }).toBe(true);
  expect(requests).toContain(BANDIT_PLATE);
  expect(requests).toContain(BANDIT_THUMBNAIL);
  expect(requests).not.toContain(YARD_PLATE);
  expect(requests).not.toContain(OFFICE_PLATE);
  expect(requests).not.toContain(QUEUE_PLATE);
  await page.screenshot({ path: info.outputPath('versus-mfc-manager-office-1366x768-ru-full.png') });
  if (process.env.CAPTURE_ISSUE_788 === '1') {
    mkdirSync(shots, { recursive: true });
    copyFileSync(info.outputPath('versus-mfc-manager-office-1366x768-ru-full.png'), path.join(shots, 'versus-mfc-manager-office-1366x768-ru-full.png'));
  }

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
  await expect(page.locator('#arena-option-mfc-queue')).toHaveText('Public Services Center Queue');
  await expect(page.locator('#arena-option-mfc-manager-office')).toHaveText("Manager's Office");
  await page.locator('#arena-option-mfc-manager-office').click();
  await expect(page.locator('#arena-preview-name')).toHaveText("Manager's Office");
  await page.locator('#arena-start').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'officer-boxer');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai', { timeout: 20_000 });
  await expect.poll(() => arena(page).getAttribute('data-phase'), { timeout: 30_000 }).toMatch(/countdown|fighting/);
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect.poll(async () => {
    const sample = await compareWorldToPlate(page, BANDIT_PLATE, 800, 860);
    if (!sampleInFrame(sample.screen)) {
      const window = await compareWorldToPlate(page, BANDIT_PLATE, 690, 150);
      return distance(window.live, window.plate) < 35;
    }
    return distance(sample.live, sample.plate) < 35;
  }, { timeout: 30_000 }).toBe(true);
  expect(requests).not.toContain(YARD_PLATE);
  expect(requests).not.toContain(OFFICE_PLATE);
  expect(requests).not.toContain(QUEUE_PLATE);
  expect(errors).toEqual([]);
});
