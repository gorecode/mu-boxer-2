import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { scenes } from '../src/scenes.ts';
import { winAnimatorFight } from './gamepad-helpers.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';

const preview = harness.previewBase;
const shopfrontHost = harness.devUrl('/tests/fixtures/shopfront-story.html');
const shots = path.resolve(process.cwd(), '../docs/design/issue-784/after');
const SHOPFRONT_PLATE = 'shopfront.webp';
const SHOPFRONT_THUMBNAIL = 'shopfront-thumb.webp';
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
  campaignStage?: 'animator';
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
  await page.goto(`${preview}/game.html?renderScale=${renderScale}`);
  await page.clock.pauseAt(new Date('2026-12-15T10:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
}

async function openShopfrontHost(page: Page, renderScale = 0.25): Promise<void> {
  // The fixture mounts its fight host at page load, so the clock must already
  // be paused before navigation: the 20s art-load watchdog is a timer, while
  // the plate promise completes regardless of the frozen clock.
  await page.clock.install({ time: new Date('2026-12-15T09:00:00Z') });
  await page.clock.pauseAt(new Date('2026-12-15T09:00:00Z'));
  await page.goto(`${shopfrontHost}?renderScale=${renderScale}`);
}

/** Pin the CPU seat's per-round seed (#931) so the recorded exchange repeats on every run. */
async function pinRoundSeed(page: Page, seed: number): Promise<void> {
  await page.addInitScript(seedValue => {
    const real = Math.random.bind(Math);
    let roundCalls = 0;
    Math.random = () => {
      if ((new Error().stack ?? '').includes('roundSeed')) {
        roundCalls += 1;
        if (roundCalls === 2) return seedValue / 4294967296;
      }
      return real();
    };
  }, seed);
}

function artRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', request => {
    const url = request.url();
    if (url.includes('/art/fight/')) requests.push(url.split('/').pop() ?? url);
  });
  return requests;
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
  { name: 'window top with the hanging lamp', x: 930, y: 170 },
  { name: 'glazed display shelves', x: 900, y: 300 },
] as const;

/**
 * Samples the live canvas at the named scenery points: the world point is
 * mapped back to the logical canvas through the live camera, and the sampled
 * block must match the approved plate and beat the courtyard fallback there.
 */
async function expectShopfrontScenery(
  page: Page,
  label: string,
  points: ReadonlyArray<{ name: string; x: number; y: number }>,
): Promise<void> {
  for (const point of points) {
    const logical = await page.evaluate(({ wx, wy }) => {
      const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
      const scale = Number(canvas.dataset.cameraScale) || 1;
      const left = Number(canvas.dataset.cameraLeft) || 0;
      const top = Number(canvas.dataset.cameraTop) || 0;
      return { x: (wx - left) * scale, y: (wy - top) * scale };
    }, { wx: point.x, wy: point.y });
    expect(logical.x, `${label}: ${point.name} is inside the live camera view`).toBeGreaterThan(0);
    expect(logical.x, `${label}: ${point.name} is inside the live camera view`).toBeLessThan(1600);
    expect(logical.y, `${label}: ${point.name} is inside the live camera view`).toBeGreaterThan(0);
    expect(logical.y, `${label}: ${point.name} is inside the live camera view`).toBeLessThan(900);
    const shopfront = await compareBackgroundToPlate(page, SHOPFRONT_PLATE, logical.x, logical.y);
    const yard = await compareBackgroundToPlate(page, YARD_PLATE, logical.x, logical.y);
    const shopDist = distance(shopfront.live, shopfront.plate);
    const yardDist = distance(yard.live, yard.plate);
    expect(shopDist, `${label}: ${point.name} matches the approved shopfront plate`).toBeLessThan(30);
    expect(yardDist - shopDist, `${label}: ${point.name} is closer than the courtyard fallback`).toBeGreaterThan(20);
  }
}

async function capture(page: Page, info: TestInfo, name: string): Promise<void> {
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  const canvasPath = info.outputPath(`${name}-canvas.png`);
  const fullPath = info.outputPath(`${name}-full.png`);
  writeFileSync(canvasPath, Buffer.from(png.split(',')[1]!, 'base64'));
  await page.screenshot({ path: fullPath });
  if (process.env.CAPTURE_ISSUE_784 === '1') {
    mkdirSync(shots, { recursive: true });
    copyFileSync(canvasPath, path.join(shots, `${name}-canvas.png`));
    copyFileSync(fullPath, path.join(shots, `${name}-full.png`));
  }
}

test('the Animator chapter runs the real Animator fight on the shopfront through KO, retry and its slider continuation', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production story route on the desktop project');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openGame(page, { campaignStage: 'animator' });

  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'animator');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('animator') + 500);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'animator');
  await expect(body(page)).toHaveAttribute('data-arena', 'shopfront');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'shopfront');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'animator');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-name', 'Аниматор');
  await expect(page.locator('#game-fight')).not.toHaveAttribute('data-temporary', /.?/);
  await expect(page.locator('#fight-temporary-opponent')).toHaveCount(0);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-arena', 'shopfront');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'animator');
  await expect(page.locator('.worker-hud strong')).toHaveText('АНИМАТОР');
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  await expect(page.locator('#worker-ammo')).toBeHidden();
  expect(requests).toContain(SHOPFRONT_PLATE);
  expect(requests).toContain('animator-0.webp');
  expect(requests).not.toContain(YARD_PLATE);
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // The named CPU Animator plays the real fight: it closes on foot through its
  // own registered walk before the exchange settles the round.
  let walked = false;
  for (let i = 0; i < 60 && !walked; i++) {
    await page.clock.runFor(120);
    walked = Number(await arena(page).getAttribute('data-worker-x')) < 1000;
  }
  expect(walked, 'the CPU Animator closes on foot from its spawn').toBe(true);

  // An idle Boxer loses the real fight, and the loss's Retry relaunches the
  // same Animator stage with full health — Retry retains the real opponent.
  for (let seconds = 0; seconds < combatData.round.seconds
    && await arena(page).getAttribute('data-phase') === 'fighting'; seconds += 2) await page.clock.runFor(2000);
  await page.clock.runFor(3000);
  await expect(arena(page)).toHaveAttribute('data-phase', 'loss');
  await expect(page.locator('#player-hp')).toHaveText('0 / 200');
  await expect(body(page)).toHaveAttribute('data-result', 'loss');
  const lossToken = Number(await body(page).getAttribute('data-token'));
  await page.locator('#restart').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'animator');
  expect(Number(await body(page).getAttribute('data-token'))).toBe(lossToken + 1);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'animator');
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // Real input takes the retry through a real KO against the named CPU.
  await winAnimatorFight(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win', { timeout: 30_000 });
  await expect(body(page)).toHaveAttribute('data-result', 'win');
  await expect(page.locator('#fight-continue')).toBeVisible();
  await page.locator('#fight-continue').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'cutscene');
  await expect(body(page)).toHaveAttribute('data-stage', 'slider');
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'slider');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  expect(await page.evaluate(() => (JSON.parse(localStorage.getItem('mu-boxer.campaign') ?? 'null') as { stage?: string } | null)?.stage ?? null)).toBe('slider');
  expect(errors).toEqual([]);
});

test('the shipped animator stage runs the real Animator fight through the real host on the shopfront', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'canvas evidence on the desktop project');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  // The camera assertion reads the exchange the scripted bursts produce, so the
  // CPU seat plays the same seeded round on every run (#931): the witness pins
  // the second boundary call and the page's own unrelated Math.random consumers
  // stay on the real source.
  await pinRoundSeed(page, 7);
  await openShopfrontHost(page, 1);

  // The first displayed image of the successful lead-in: the loaded plate before the clock advances.
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await capture(page, info, 'lead-in-1366x768-ru');
  // During the countdown both seats stand on their authored spawn points, so the
  // named scenery sample cannot hit a fighter silhouette.
  await expectShopfrontScenery(page, 'spawn', SCENERY);
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');

  // The shipped stage is plain story data: the real screen resolved the
  // authored shopfront through the shipped catalog and seated the released Animator (#858).
  expect(await page.evaluate(() => (window as unknown as { shopfrontStory: { stage(): { id: string; character: string | null; arena: string | null } } }).shopfrontStory.stage()))
    .toEqual({ id: 'animator', character: 'animator', arena: 'shopfront' });
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'shopfront');
  await expect(arena(page)).toHaveAttribute('data-arena', 'shopfront');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'animator');
  expect(await page.evaluate(() => (window as unknown as { shopfrontStory: { hudName(seat: string): string } }).shopfrontStory.hudName('right')))
    .toContain('АНИМАТОР');
  expect(await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
    return { width: canvas.width, height: canvas.height };
  })).toEqual({ width: 1600, height: 900 });
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  expect(requests).toContain(SHOPFRONT_PLATE);
  expect(requests).not.toContain(YARD_PLATE);
  expect(requests).not.toContain(SHOPFRONT_THUMBNAIL);
  expect(requests.filter(name => name === SHOPFRONT_PLATE)).toHaveLength(1);
  const spawn = {
    playerX: await number(page, 'player-x'),
    workerX: await number(page, 'worker-x'),
    cameraScale: await number(page, 'camera-scale'),
    cameraLeft: await number(page, 'camera-left'),
  };
  expect(spawn.playerX).toBeLessThan(600);
  expect(spawn.workerX).toBeGreaterThan(1000);
  await capture(page, info, 'spawn-1366x768-ru');

  // Walk the Boxer toward the right edge; the camera pans/zooms while the fight
  // stays on the shopfront plate. The real CPU Animator holds the inside lane,
  // so each walk burst rides a jab: while the Boxer's spent jab recovers, the
  // named CPU backs off and the lane toward the wall opens. Every burst adds
  // one ordered camera sample, so the tracking is measured across the exchange:
  // the camera may settle back near its opening transform by the final burst,
  // which only endpoint samples cannot distinguish from a camera that never
  // moved (#1089).
  const tracked: Array<{ scale: number; left: number }> = [];
  await arena(page).focus();
  for (let burst = 0; burst < 60; burst++) {
    if ((await number(page, 'player-x')) > 1050) break;
    await page.keyboard.down('KeyJ');
    await page.clock.runFor(30);
    await page.keyboard.up('KeyJ');
    await page.clock.runFor(60);
    // Walk only inside the CPU's back-off window: it yields while the Boxer's
    // spent jab is still live, so each burst trades one jab for a step right.
    await page.keyboard.down('KeyD');
    for (let i = 0; i < 4; i++) await page.clock.runFor(60);
    await page.keyboard.up('KeyD');
    tracked.push({ scale: await number(page, 'camera-scale'), left: await number(page, 'camera-left') });
  }
  await page.clock.runFor(100);
  const shifted = {
    playerX: await number(page, 'player-x'),
    cameraScale: await number(page, 'camera-scale'),
    cameraLeft: await number(page, 'camera-left'),
  };
  expect(shifted.playerX).toBeGreaterThan(spawn.playerX + 300);
  // The tracked maxima over the ordered samples carry the assertion: a camera
  // frozen at the opening transform keeps every sample inside the tolerance and
  // fails here, while a camera that moved mid-exchange and returned still passes.
  const maxScale = Math.max(spawn.cameraScale, ...tracked.map(sample => sample.scale));
  const minScale = Math.min(spawn.cameraScale, ...tracked.map(sample => sample.scale));
  const maxLeft = Math.max(spawn.cameraLeft, ...tracked.map(sample => sample.left));
  const minLeft = Math.min(spawn.cameraLeft, ...tracked.map(sample => sample.left));
  expect(
    maxScale - minScale > 0.005 || maxLeft - minLeft > 5,
    `the in-round camera tracked the ordered exchange (scale ${minScale}–${maxScale}, left ${minLeft}–${maxLeft}) while the fight stayed on the shopfront plate`,
  ).toBe(true);
  await expect(arena(page)).toHaveAttribute('data-arena', 'shopfront');
  await expectShopfrontScenery(page, 'edge capture', SCENERY.slice(0, 1));
  await capture(page, info, 'edge-right-1366x768-ru');

  // Short landscape viewport of the live fight screen.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.clock.runFor(100);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(arena(page)).toBeVisible();
  await expect(page.locator('#pause')).toBeVisible();
  await expectShopfrontScenery(page, 'short landscape', SCENERY.slice(0, 1));
  await capture(page, info, 'short-landscape-844x390-ru');

  expect(requests).toContain(SHOPFRONT_PLATE);
  expect(requests).not.toContain(YARD_PLATE);
  expect(errors).toEqual([]);
});

test('a shopfront plate load failure retries the same location and paints the shopfront', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production story host on the desktop project');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  let failShopfront = true;
  await page.route(`**/art/fight/${SHOPFRONT_PLATE}`, route => {
    if (failShopfront) { failShopfront = false; return route.abort(); }
    return route.continue();
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await openShopfrontHost(page, 0.5);
  await expect(page.getByRole('alert')).toHaveText('Не удалось загрузить бой.');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-arena', 'shopfront');
  await expect(arena(page)).toHaveAttribute('data-arena', 'shopfront');
  await expect(page.locator('#load-status')).toContainText(SHOPFRONT_PLATE);
  expect(requests.filter(name => name === SHOPFRONT_PLATE)).toHaveLength(1);
  expect(requests).not.toContain(YARD_PLATE);

  await page.locator('#retry').click();
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await capture(page, info, 'retry-lead-in-1366x768-ru');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expectShopfrontScenery(page, 'image-load retry', SCENERY);
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  expect(requests.filter(name => name === SHOPFRONT_PLATE)).toHaveLength(2);
  expect(requests).not.toContain(YARD_PLATE);
  expect(errors).toEqual([]);
});

test('the production Versus arena step offers the shopfront for any lineup in RU and EN and launches it', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production Versus select on the desktop project');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const requests = artRequests(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openGame(page, { renderScale: 0.5 });
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'select');

  // Two-human visit with a non-default lineup: the arena step offers the shopfront.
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
  await expect(page.locator('#arena-option-shopfront')).toBeVisible();
  await page.locator('#arena-option-shopfront').click();
  await expect(page.locator('#arena-preview-name')).toHaveText('У магазина');
  await expect(page.locator('#arena-preview')).toHaveAttribute('data-preview', 'shopfront');
  await expect(page.locator('#arena-preview img')).toHaveAttribute('src', new RegExp(SHOPFRONT_THUMBNAIL.replace('.', '\\.')));
  await expect.poll(() => page.locator('#arena-preview img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBe(640);
  await page.locator('#arena-start').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-arena', 'shopfront');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'worker-officer');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', 'shopfront');
  await expect.poll(() => arena(page).getAttribute('data-phase'), { timeout: 30_000 }).toMatch(/countdown|fighting/);
  await expect(arena(page)).toHaveAttribute('data-arena', 'shopfront');
  await expectShopfrontScenery(page, 'versus two-human', SCENERY);
  expect(requests).toContain(SHOPFRONT_PLATE);
  expect(requests).toContain(SHOPFRONT_THUMBNAIL);
  expect(requests).not.toContain(YARD_PLATE);
  await page.screenshot({ path: info.outputPath('versus-shopfront-1366x768-ru-full.png') });
  if (process.env.CAPTURE_ISSUE_784 === '1') {
    mkdirSync(shots, { recursive: true });
    copyFileSync(info.outputPath('versus-shopfront-1366x768-ru-full.png'), path.join(shots, 'versus-shopfront-1366x768-ru-full.png'));
  }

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
  await expect(page.locator('#arena-option-shopfront')).toHaveText('Outside the Shop');
  await page.locator('#arena-option-shopfront').click();
  await expect(page.locator('#arena-preview-name')).toHaveText('Outside the Shop');
  await page.locator('#arena-start').click();
  await expect(body(page)).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-arena', 'shopfront');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-lineup', 'officer-boxer');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-arena', 'shopfront');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai', { timeout: 20_000 });
  await expect.poll(() => arena(page).getAttribute('data-phase'), { timeout: 30_000 }).toMatch(/countdown|fighting/);
  await expect(arena(page)).toHaveAttribute('data-arena', 'shopfront');
  await expectShopfrontScenery(page, 'versus cpu', SCENERY);
  expect(requests).not.toContain(YARD_PLATE);
  expect(errors).toEqual([]);
});
