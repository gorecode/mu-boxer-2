import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { scenes } from '../src/scenes.ts';

const preview = harness.previewBase;
const dressingRoomHost = harness.devUrl('/tests/fixtures/dressing-room-story.html');
const shots = path.resolve(process.cwd(), '../docs/design/issue-786/after');
const DRESSING_ROOM_PLATE = 'dressing-room.webp';
const DRESSING_ROOM_THUMBNAIL = 'dressing-room-thumb.webp';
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
  await page.goto(`${preview}/game.html?renderScale=${renderScale}`);
  await page.clock.pauseAt(new Date('2026-12-15T10:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

async function openDressingRoomHost(page: Page, renderScale = 0.25): Promise<void> {
  // The fixture mounts its fight host at page load, so the clock must already
  // be paused before navigation: the 20s art-load watchdog is a timer, while
  // the plate promise completes regardless of the frozen clock.
  await page.clock.install({ time: new Date('2026-12-15T09:00:00Z') });
  await page.clock.pauseAt(new Date('2026-12-15T09:00:00Z'));
  await page.goto(`${dressingRoomHost}?renderScale=${renderScale}`);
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
    // The solo host keeps cameraScale/cameraLeft/cameraTop on the arena; the versus
    // host publishes the same projection as viewScale/viewX/viewY.
    const scale = Number(canvas.dataset.cameraScale ?? canvas.dataset.viewScale) || 1;
    const left = canvas.dataset.cameraLeft !== undefined
      ? Number(canvas.dataset.cameraLeft)
      : -Number(canvas.dataset.viewX) / scale;
    const top = canvas.dataset.cameraTop !== undefined
      ? Number(canvas.dataset.cameraTop)
      : -Number(canvas.dataset.viewY) / scale;
    const wx = Math.min(1599, Math.max(0, Math.round(left + x / scale)));
    const wy = Math.min(899, Math.max(0, Math.round(top + y / scale)));
    const mean = (context: CanvasRenderingContext2D, px: number, py: number, w: number, h: number) => {
      const data = context.getImageData(px, py, w, h).data;
      let r = 0, g = 0, b = 0;
      for (let i = 0; i < w * h; i++) { r += data[i * 4]!; g += data[i * 4 + 1]!; b += data[i * 4 + 2]!; }
      const n = w * h;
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
    const plate = mean(context,
      Math.round(wx * image.naturalWidth / 1600),
      Math.round(wy * image.naturalHeight / 900), 24, 12);
    return { live, world: { x: wx, y: wy }, plate };
  }, { plateDataUrl: dataUrl, x: screenX, y: screenY });
}

const distance = (a: Pixel, b: Pixel): number => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);

/** Named scenery of the approved plate in world coordinates (1600 × 900 plate space). */
const SCENERY = [
  { name: 'bulb-lit mirror glass on the right vanity', x: 1450, y: 400 },
  { name: 'feather boa on the garment rail', x: 855, y: 300 },
  { name: 'service door alley with the dumpster', x: 180, y: 430 },
  { name: 'vanity tabletop by the mirror', x: 1300, y: 520 },
] as const;

/**
 * Samples the live canvas at the named scenery points: the world point is
 * mapped back to the logical canvas through the live camera, and the sampled
 * block must match the approved plate and beat the courtyard fallback there.
 */
async function expectDressingRoomScenery(
  page: Page,
  label: string,
  points: ReadonlyArray<{ name: string; x: number; y: number }>,
): Promise<void> {
  for (const point of points) {
    const logical = await page.evaluate(({ wx, wy }) => {
      const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
      // The solo host keeps cameraScale/cameraLeft/cameraTop on the arena; the versus
      // host publishes the same projection as viewScale/viewX/viewY.
      const scale = Number(canvas.dataset.cameraScale ?? canvas.dataset.viewScale) || 1;
      const left = canvas.dataset.cameraLeft !== undefined
        ? Number(canvas.dataset.cameraLeft)
        : -Number(canvas.dataset.viewX) / scale;
      const top = canvas.dataset.cameraTop !== undefined
        ? Number(canvas.dataset.cameraTop)
        : -Number(canvas.dataset.viewY) / scale;
      return { x: (wx - left) * scale, y: (wy - top) * scale };
    }, { wx: point.x, wy: point.y });
    expect(logical.x, `${label}: ${point.name} is inside the live camera view`).toBeGreaterThan(0);
    expect(logical.x, `${label}: ${point.name} is inside the live camera view`).toBeLessThan(1600);
    expect(logical.y, `${label}: ${point.name} is inside the live camera view`).toBeGreaterThan(0);
    expect(logical.y, `${label}: ${point.name} is inside the live camera view`).toBeLessThan(900);
    const dressingRoom = await compareBackgroundToPlate(page, DRESSING_ROOM_PLATE, logical.x, logical.y);
    const yard = await compareBackgroundToPlate(page, YARD_PLATE, logical.x, logical.y);
    const dressingDist = distance(dressingRoom.live, dressingRoom.plate);
    const yardDist = distance(yard.live, yard.plate);
    expect(dressingDist, `${label}: ${point.name} matches the approved dressing-room plate`).toBeLessThan(30);
    expect(yardDist - dressingDist, `${label}: ${point.name} is closer than the courtyard fallback`).toBeGreaterThan(20);
  }
}

async function capture(page: Page, info: TestInfo, name: string): Promise<void> {
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  const canvasPath = info.outputPath(`${name}-canvas.png`);
  const fullPath = info.outputPath(`${name}-full.png`);
  writeFileSync(canvasPath, Buffer.from(png.split(',')[1]!, 'base64'));
  await page.screenshot({ path: fullPath });
  if (process.env.CAPTURE_ISSUE_786 === '1') {
    mkdirSync(shots, { recursive: true });
    copyFileSync(canvasPath, path.join(shots, `${name}-canvas.png`));
    copyFileSync(fullPath, path.join(shots, `${name}-full.png`));
  }
}

async function copyShot(info: TestInfo, name: string): Promise<void> {
  if (process.env.CAPTURE_ISSUE_786 === '1') {
    mkdirSync(shots, { recursive: true });
    copyFileSync(info.outputPath(name), path.join(shots, name));
  }
}

test('the Angelika chapter stays a stub on the production route and keeps its queue continuation', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production story route on the desktop project');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openGame(page);

  await startToWorkerFight(page);
  await winWorkerToPrecinctCutscene(page);
  await enterPrecinctFight(page, 'skip');
  await startOfficerFight(page);
  await winFightWithKeys(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await page.locator('#fight-continue').click();
  await expect(body(page)).toHaveAttribute('data-stage', 'animator');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'animator');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');

  // The Animator chapter keeps its own approved stub and slider continuation.
  await page.clock.runFor(duration('animator') + 500);
  await expect(body(page)).toHaveAttribute('data-screen', 'stub');
  await expect(body(page)).toHaveAttribute('data-stage', 'animator');
  await expect(page.locator('#stub-opponent')).toHaveText('Аниматор');
  await page.locator('#stub-continue').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'slider');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'slider');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('slider') + 500);
  await expect(body(page)).toHaveAttribute('data-screen', 'stub');
  await expect(body(page)).toHaveAttribute('data-stage', 'slider');
  await expect(page.locator('#stub-opponent')).toHaveText('Неформал');
  await page.locator('#stub-continue').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'service');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'service');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  // The film lead-in the issue anchors: the «Мальчик, мы закрыты» beat at ~t=13.
  await page.clock.runFor(13_000);
  await page.screenshot({ path: info.outputPath('service-lead-in-1366x768-ru-full.png') });
  await copyShot(info, 'service-lead-in-1366x768-ru-full.png');

  // The chapter end still opens the stub screen with its approved message, not a fight.
  requests.length = 0;
  await page.clock.runFor(duration('service') + 500 - 13_000);
  await expect(body(page)).toHaveAttribute('data-screen', 'stub');
  await expect(body(page)).toHaveAttribute('data-stage', 'service');
  await expect(body(page)).toHaveAttribute('data-arena', '');
  await expect(page.locator('#stub-opponent')).toHaveText('Анжелика');
  await expect(page.locator('#stub-text')).toHaveText('Заглушка боя с Анжеликой. После победы Боксёр отправился бы за справкой к другим сотрудникам.');
  expect(requests.filter(name => name.endsWith('.webp')), 'the stub mounts no fight host and loads no arena plate').toEqual([]);
  await page.screenshot({ path: info.outputPath('service-stub-1366x768-ru-full.png') });
  await copyShot(info, 'service-stub-1366x768-ru-full.png');

  // The approved continuation to queue is unchanged.
  await page.locator('#stub-continue').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'queue');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'queue');
  expect(errors).toEqual([]);
});

test('the shipped service stage upgraded to a real fight runs the dressing room through the real host', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'canvas evidence on the desktop project');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openDressingRoomHost(page, 1);

  // The first displayed image of the successful lead-in: the loaded plate before the clock advances.
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await capture(page, info, 'lead-in-1366x768-ru');
  // During the countdown both seats stand on their authored spawn points, so the
  // named scenery sample cannot hit a fighter silhouette.
  await expectDressingRoomScenery(page, 'spawn', SCENERY);
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // The upgraded stage is plain story data: the real screen resolved the
  // authored dressing room through the shipped catalog and seated the registered worker.
  expect(await page.evaluate(() => (window as unknown as { dressingRoomStory: { stage(): { id: string; character: string | null; arena: string | null } } }).dressingRoomStory.stage()))
    .toEqual({ id: 'service', character: 'worker', arena: 'dressing-room' });
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'dressing-room');
  await expect(arena(page)).toHaveAttribute('data-arena', 'dressing-room');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'worker');
  expect(await page.evaluate(() => (window as unknown as { dressingRoomStory: { hudName(seat: string): string } }).dressingRoomStory.hudName('right')))
    .toContain('РАБОЧИЙ');
  expect(await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
    return { width: canvas.width, height: canvas.height };
  })).toEqual({ width: 1600, height: 900 });
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  expect(requests).toContain(DRESSING_ROOM_PLATE);
  expect(requests).not.toContain(YARD_PLATE);
  expect(requests).not.toContain(DRESSING_ROOM_THUMBNAIL);
  expect(requests.filter(name => name === DRESSING_ROOM_PLATE)).toHaveLength(1);
  const spawn = {
    playerX: await number(page, 'player-x'),
    workerX: await number(page, 'worker-x'),
    cameraScale: await number(page, 'camera-scale'),
    cameraLeft: await number(page, 'camera-left'),
  };
  expect(spawn.playerX).toBeLessThan(600);
  expect(spawn.workerX).toBeGreaterThan(1000);
  await capture(page, info, 'spawn-1366x768-ru');

  // Walk the Boxer toward the right edge; the camera pans/zooms while the fight stays on the dressing-room plate.
  await arena(page).focus();
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 90; i++) {
    await page.clock.runFor(60);
    if ((await number(page, 'player-x')) > 1050) break;
  }
  await page.keyboard.up('KeyD');
  await page.clock.runFor(100);
  const shifted = {
    playerX: await number(page, 'player-x'),
    cameraScale: await number(page, 'camera-scale'),
    cameraLeft: await number(page, 'camera-left'),
  };
  expect(shifted.playerX).toBeGreaterThan(spawn.playerX + 300);
  expect(
    Math.abs(shifted.cameraScale - spawn.cameraScale) > 0.005 || Math.abs(shifted.cameraLeft - spawn.cameraLeft) > 5,
    'the in-round camera changed while the fight stayed on the dressing-room plate',
  ).toBe(true);
  await expect(arena(page)).toHaveAttribute('data-arena', 'dressing-room');
  await expectDressingRoomScenery(page, 'edge capture', SCENERY.slice(0, 1));
  await capture(page, info, 'edge-right-1366x768-ru');

  // Short landscape viewport of the live fight screen.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.clock.runFor(100);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(arena(page)).toBeVisible();
  await expect(page.locator('#pause')).toBeVisible();
  await expectDressingRoomScenery(page, 'short landscape', SCENERY.slice(0, 1));
  await capture(page, info, 'short-landscape-844x390-ru');

  expect(requests).toContain(DRESSING_ROOM_PLATE);
  expect(requests).not.toContain(YARD_PLATE);
  expect(errors).toEqual([]);
});

test('a dressing-room plate load failure retries the same location and paints the dressing room', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production story host on the desktop project');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  let failDressingRoom = true;
  await page.route(`**/art/fight/${DRESSING_ROOM_PLATE}`, route => {
    if (failDressingRoom) { failDressingRoom = false; return route.abort(); }
    return route.continue();
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await openDressingRoomHost(page, 1);
  await expect(page.getByRole('alert')).toHaveText('Не удалось загрузить бой.');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'dressing-room');
  await expect(arena(page)).toHaveAttribute('data-arena', 'dressing-room');
  await expect(page.locator('#load-status')).toContainText(DRESSING_ROOM_PLATE);
  expect(requests.filter(name => name === DRESSING_ROOM_PLATE)).toHaveLength(1);
  expect(requests).not.toContain(YARD_PLATE);

  await page.locator('#retry').click();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await capture(page, info, 'retry-lead-in-1366x768-ru');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expectDressingRoomScenery(page, 'image-load retry', SCENERY);
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(requests.filter(name => name === DRESSING_ROOM_PLATE)).toHaveLength(2);
  expect(requests).not.toContain(YARD_PLATE);
  expect(errors).toEqual([]);
});

test('the production Versus arena step offers the dressing room for any lineup in RU and EN and launches it', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production Versus select on the desktop project');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openGame(page, { renderScale: 1 });
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'select');

  // Two-human visit with a non-default lineup: the arena step offers the dressing room.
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
  await expect(page.locator('#arena-option-shopfront')).toHaveText('У магазина');
  await expect(page.locator('#arena-option-dressing-room')).toHaveText('Гримёрная Анжелики');
  await expect(page.locator('#arena-option-dressing-room')).toBeVisible();
  await page.locator('#arena-option-dressing-room').click();
  await expect(page.locator('#arena-preview-name')).toHaveText('Гримёрная Анжелики');
  await expect(page.locator('#arena-preview')).toHaveAttribute('data-preview', 'dressing-room');
  await expect(page.locator('#arena-preview img')).toHaveAttribute('src', new RegExp(DRESSING_ROOM_THUMBNAIL.replace('.', '\\.')));
  await expect.poll(() => page.locator('#arena-preview img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(640);
  await page.locator('#arena-start').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-arena', 'dressing-room');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'worker-officer');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', 'dressing-room');
  await expect.poll(() => arena(page).getAttribute('data-phase'), { timeout: 30_000 }).toMatch(/countdown|fighting/);
  await expect(arena(page)).toHaveAttribute('data-arena', 'dressing-room');
  await expectDressingRoomScenery(page, 'versus two-human', SCENERY);
  expect(requests).toContain(DRESSING_ROOM_PLATE);
  expect(requests).toContain(DRESSING_ROOM_THUMBNAIL);
  expect(requests).not.toContain(YARD_PLATE);
  await page.screenshot({ path: info.outputPath('versus-dressing-room-1366x768-ru-full.png') });
  await copyShot(info, 'versus-dressing-room-1366x768-ru-full.png');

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
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p2').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#arena-option-courtyard')).toHaveText('Yard by the Precinct');
  await expect(page.locator('#arena-option-dressing-room')).toHaveText("Angelika's Dressing Room");
  await page.locator('#arena-option-dressing-room').click();
  await expect(page.locator('#arena-preview-name')).toHaveText("Angelika's Dressing Room");
  await page.locator('#arena-start').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-arena', 'dressing-room');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'officer-boxer');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', 'dressing-room');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
  await expect.poll(() => arena(page).getAttribute('data-phase'), { timeout: 30_000 }).toMatch(/countdown|fighting/);
  await expect(arena(page)).toHaveAttribute('data-arena', 'dressing-room');
  await expectDressingRoomScenery(page, 'versus cpu', SCENERY);
  expect(requests).not.toContain(YARD_PLATE);
  expect(errors).toEqual([]);
});
