import { readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

/**
 * Issue #860: the passive Story mannequin shows the authored falling and
 * grounded drawings in a real Story fight on the production host, using normal
 * keyboard controls. The probe records every drawn reaction cel through the
 * live Canvas 2D transform, so the full silhouette, mirroring, scale and floor
 * contact are checked on the actual canvas. Saved shots are the visual
 * evidence; the before/after GIFs sit beside them.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/design/issue-860');
test.use({ video: 'off' });

interface DrawnBounds {
  index: number; left: number; right: number; top: number; bottom: number;
  a: number; b: number; c: number; d: number;
}
type ProbeWindow = Window & { storyDummyDrawn?: DrawnBounds[] };

const body = (page: Page) => page.locator('body');
const cutscene = (page: Page) => page.locator('#game-scene');
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const gap = async (page: Page): Promise<number> => Math.abs(await num(page, 'worker-x') - await num(page, 'player-x'));
const hpNow = async (page: Page): Promise<number> =>
  Number(await page.locator('#worker-health').getAttribute('aria-valuenow'));

async function openStoryFight(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.addInitScript(() => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: false },
    }));
    // The still-temporary Bandit chapter stages the mannequin fight: the
    // released Grandma chapter runs the real fight (#1020).
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'bandit' }));
  });
  await page.addInitScript((manifest: unknown) => {
    const frames = (manifest as { storyDummy: Array<{ visibleBounds?: number[] }> }).storyDummy;
    const probe = window as ProbeWindow;
    probe.storyDummyDrawn = [];
    CanvasRenderingContext2D.prototype.drawImage = new Proxy(CanvasRenderingContext2D.prototype.drawImage, {
      apply(draw, context: CanvasRenderingContext2D, args: Parameters<CanvasRenderingContext2D['drawImage']>) {
        const image = args[0];
        if (context.canvas === document.querySelector<HTMLCanvasElement>('#arena') && image instanceof HTMLImageElement) {
          const match = image.src.match(/story-dummy-(\d+)\.webp$/);
          const bounds = match ? frames[Number(match[1])]?.visibleBounds : undefined;
          if (match && bounds) {
            const dx = Number(args[1]), dy = Number(args[2]), matrix = context.getTransform();
            const corners = [[bounds[0], bounds[1]], [bounds[2], bounds[1]], [bounds[2], bounds[3]], [bounds[0], bounds[3]]]
              .map(([sx, sy]) => matrix.transformPoint(new DOMPoint(dx + sx!, dy + sy!)));
            probe.storyDummyDrawn!.push({
              index: Number(match[1]),
              left: Math.min(...corners.map(point => point.x)), right: Math.max(...corners.map(point => point.x)),
              top: Math.min(...corners.map(point => point.y)), bottom: Math.max(...corners.map(point => point.y)),
              a: matrix.a, b: matrix.b, c: matrix.c, d: matrix.d,
            });
          }
        }
        return Reflect.apply(draw, context, args);
      },
    });
  }, manifestJson);
  await page.clock.install({ time: new Date('2026-12-16T09:00:00Z') });
  await page.goto(`${origin}/game.html`);
  await page.clock.pauseAt(new Date('2026-12-16T10:00:00Z'));
  await expect(body(page)).toHaveAttribute('data-screen', 'menu');
  await page.locator('#continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'bandit');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(body(page)).toHaveAttribute('data-screen', 'fight');
  await expect(body(page)).toHaveAttribute('data-stage', 'bandit');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'story-dummy');
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
}

async function walkTo(page: Page, stop: number, key: string, limit = 120): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < limit && await gap(page) > stop; i++) await page.clock.runFor(60);
  await page.keyboard.up(key);
}

async function approachKey(page: Page): Promise<string> {
  return await num(page, 'worker-x') > await num(page, 'player-x') ? 'KeyD' : 'KeyA';
}

async function pushToWall(page: Page, wall: 'left' | 'right'): Promise<void> {
  const key = wall === 'right' ? 'KeyD' : 'KeyA';
  await page.keyboard.down(key);
  for (let i = 0; i < 240; i++) {
    const x = await num(page, 'worker-x');
    if (wall === 'right' ? x >= 1384 : x <= 216) break;
    await page.clock.runFor(30);
  }
  await page.keyboard.up(key);
  await walkTo(page, 205, key);
}

async function weakenToLethalHeavy(page: Page): Promise<void> {
  for (let round = 0; round < 8 && await hpNow(page) > 20; round++) {
    await walkTo(page, 205, await approachKey(page));
    const hp = await hpNow(page);
    await page.keyboard.press('KeyK');
    await page.clock.runFor(900);
    expect(await hpNow(page), 'the weakening Heavy lands').toBeLessThan(hp);
    expect(await attr(page, 'phase')).toBe('fighting');
  }
  expect(await hpNow(page)).toBeGreaterThan(0);
  expect(await hpNow(page)).toBeLessThanOrEqual(20);
}

interface WallCapture { fallY: number; groundedStage: string; poses: string[] }

async function koAtWall(page: Page, wall: 'left' | 'right'): Promise<WallCapture> {
  await pushToWall(page, wall);
  const wallX = await num(page, 'worker-x');
  if (wall === 'right') expect(wallX, 'the Story dummy stands at the right wall').toBeGreaterThanOrEqual(1380);
  else expect(wallX, 'the Story dummy stands at the left wall').toBeLessThanOrEqual(220);
  await walkTo(page, 205, await approachKey(page));
  await page.keyboard.press('KeyK');
  let fallY = 0, groundedStage = '';
  const poses: string[] = [];
  let fallShot = false, groundedShot = false;
  for (let i = 0; i < 500 && await attr(page, 'phase') !== 'win'; i++) {
    const phase = await attr(page, 'phase');
    const pose = await attr(page, 'worker-pose');
    const y = await num(page, 'worker-y');
    if (phase === 'ending') {
      if (poses.at(-1) !== pose) poses.push(pose);
      if (!fallShot && pose === '2' && y >= 30) {
        fallShot = true;
        fallY = y;
        await page.locator('.arena-shell').screenshot({
          path: path.join(shots, wall === 'right'
            ? 'dummy-fall-story-1366x768-ru.png'
            : 'dummy-fall-mirrored-left-wall-1366x768-ru.png'),
        });
      }
      if (!groundedShot && pose === '3' && y === 0) {
        groundedShot = true;
        groundedStage = await attr(page, 'ending');
        await page.locator('.arena-shell').screenshot({
          path: path.join(shots, wall === 'right'
            ? 'dummy-grounded-story-1366x768-ru.png'
            : 'dummy-grounded-mirrored-left-wall-1366x768-ru.png'),
        });
      }
    }
    await page.clock.runFor(20);
  }
  expect(fallShot, 'the authored fall cel was captured before the result').toBe(true);
  expect(groundedShot, 'the authored grounded cel was captured before the result').toBe(true);
  expect(fallY).toBeGreaterThanOrEqual(30);
  expect(['fall', 'ko']).toContain(groundedStage);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  expect(await hpNow(page)).toBe(0);
  await expect(page.locator('#worker-hp')).toHaveText('0 / 90');
  return { fallY, groundedStage, poses };
}

async function verifyProbe(page: Page, wall: 'left' | 'right'): Promise<DrawnBounds[]> {
  const draws = await page.evaluate(() => (window as ProbeWindow).storyDummyDrawn!);
  const fall = draws.filter(draw => draw.index === 2);
  const grounded = draws.filter(draw => draw.index === 3);
  expect(fall.length, 'the authored falling cel drew on the real canvas').toBeGreaterThan(0);
  expect(grounded.length, 'the authored grounded cel drew on the real canvas').toBeGreaterThan(0);
  const reaction = [...fall, ...grounded];
  for (const draw of reaction) {
    expect(draw.left, `pose ${draw.index} stays inside the left canvas edge`).toBeGreaterThanOrEqual(0);
    expect(draw.right, `pose ${draw.index} stays inside the right canvas edge`).toBeLessThanOrEqual(1600);
    expect(draw.top, `pose ${draw.index} stays inside the top canvas edge`).toBeGreaterThanOrEqual(0);
    expect(draw.bottom, `pose ${draw.index} stays inside the bottom canvas edge`).toBeLessThanOrEqual(900);
    expect(Math.abs(draw.b), `pose ${draw.index} has no fall rotation`).toBeLessThan(1e-6);
    expect(Math.abs(draw.c), `pose ${draw.index} has no fall shearing`).toBeLessThan(1e-6);
    expect(Math.abs(Math.abs(draw.a) - draw.d), `pose ${draw.index} keeps an unsquashed scale`).toBeLessThan(1e-6);
  }
  // No sudden size change: both authored cels draw at the one registered scale.
  const scales = reaction.map(draw => draw.d);
  expect(Math.max(...scales) - Math.min(...scales), 'both reaction cels keep one scale').toBeLessThan(1e-6);
  expect(Math.abs(scales[0]! - 0.4024556616643929), 'the registered mannequin scale is applied once').toBeLessThan(1e-6);
  // The airborne falling cel rises with the model during the launch; impact
  // shake can move the scene a few pixels, so the floor claim belongs to the
  // settled grounded cel.
  expect(Math.min(...fall.map(draw => draw.bottom)), 'the falling cel rises above the floor during the launch').toBeLessThan(810);
  expect(Math.max(...fall.map(draw => draw.bottom)), 'the falling cel never sinks below the floor and shake').toBeLessThanOrEqual(830);
  for (const draw of grounded) {
    expect(Math.abs(draw.bottom - 820), 'the grounded cel rests on the floor line without hovering').toBeLessThan(2);
  }
  if (wall === 'right') {
    expect(Math.max(...grounded.map(draw => draw.right)), 'the right-wall finish composes near the right side').toBeGreaterThan(1400);
  } else {
    expect(Math.min(...grounded.map(draw => draw.left)), 'the mirrored left-wall finish composes near the left side').toBeLessThan(200);
  }
  return draws;
}

test.beforeAll(() => { mkdirSync(shots, { recursive: true }); });

test('a normal Story mannequin fight shows hit, authored fall and grounded finish before the result, then Continue', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard Story fight with full-canvas evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await openStoryFight(page);
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'story-dummy');
  await expect(arena(page)).toHaveAttribute('data-worker-pose', '0');
  await expect(arena(page)).toHaveAttribute('data-worker-facing', '-1');

  // An ordinary jab draws the existing taking-hit cel before any fall.
  await walkTo(page, 205, 'KeyD');
  await page.keyboard.press('KeyJ');
  let sawHurt = false;
  for (let i = 0; i < 80 && !sawHurt; i++) {
    if (await attr(page, 'worker-pose') === '1') sawHurt = true;
    else await page.clock.runFor(20);
  }
  expect(sawHurt, 'the ordinary hit draws the taking-hit cel').toBe(true);
  expect(await hpNow(page)).toBeLessThan(90);
  await expect(arena(page)).toHaveAttribute('data-worker-reaction', 'light');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'dummy-hit-story-1366x768-ru.png') });
  for (let i = 0; i < 100 && (await attr(page, 'worker-pose') !== '0' || await attr(page, 'worker-reaction') !== ''); i++) {
    await page.clock.runFor(20);
  }
  await expect(arena(page)).toHaveAttribute('data-worker-pose', '0');

  await weakenToLethalHeavy(page);
  const capture = await koAtWall(page, 'right');
  expect(capture.poses, 'the lethal sequence draws the authored fall and grounded cels').toEqual(['2', '3']);
  await verifyProbe(page, 'right');
  await expect(body(page)).toHaveAttribute('data-result', 'win');

  // Normal Story Continue advances to the next authored chapter.
  await expect(page.locator('#fight-continue')).toBeVisible();
  await page.locator('#fight-continue').click();
  await expect(cutscene(page)).toHaveAttribute('data-scene', 'epilogue');
  await expect(cutscene(page)).toHaveAttribute('data-load', 'ready');
  expect(errors).toEqual([]);
});

test('a mirrored Story mannequin fight near the opposite wall keeps both authored cels inside the canvas', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard Story fight with full-canvas evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await openStoryFight(page);
  // Jump over the dummy, then walk it into the left wall so the left-facing
  // source is drawn mirrored (model facing right).
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 100 && await gap(page) > 190; i++) await page.clock.runFor(30);
  await page.keyboard.press('Space');
  await page.clock.runFor(1200);
  await page.keyboard.up('KeyD');
  expect(await num(page, 'player-x'), 'the Boxer crossed to the dummy\'s right').toBeGreaterThan(await num(page, 'worker-x'));
  await expect(arena(page)).toHaveAttribute('data-worker-facing', '1');
  await weakenToLethalHeavy(page);
  const capture = await koAtWall(page, 'left');
  expect(capture.poses, 'the mirrored lethal sequence draws the same authored cels').toEqual(['2', '3']);
  await verifyProbe(page, 'left');
  expect(errors).toEqual([]);
});

test('the decoded runtime fall and grounded cels match the pinned handoff sources pixel-exact', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'canvas decode evidence on the desktop project');
  test.setTimeout(60_000);
  const handoff = JSON.parse(readFileSync(new URL('../../handoff/story-dummy/fall-v1/registration.json', import.meta.url), 'utf8')) as {
    poses: Record<string, { size: number[]; bounds: number[]; clear: number }>;
  };
  const sources = [
    { name: 'falling', index: 2, png: readFileSync(new URL('../../handoff/story-dummy/fall-v1/falling.png', import.meta.url)).toString('base64') },
    { name: 'grounded', index: 3, png: readFileSync(new URL('../../handoff/story-dummy/fall-v1/grounded.png', import.meta.url)).toString('base64') },
  ];
  await page.goto(`${origin}/fight.html`);
  const result = await page.evaluate(async ({ sources, expected }) => {
    const load = (src: string): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`failed to load ${src.slice(0, 40)}`));
      image.src = src;
    });
    const out: Array<Record<string, unknown>> = [];
    for (const source of sources) {
      const original = await load(`data:image/png;base64,${source.png}`);
      const runtime = await load(`./art/fight/story-dummy-${source.index}.webp`);
      const canvas = document.createElement('canvas');
      canvas.width = runtime.naturalWidth; canvas.height = runtime.naturalHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      context.drawImage(runtime, 0, 0);
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let clear = 0, left = canvas.width, top = canvas.height, right = 0, bottom = 0;
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          const alpha = data[(y * canvas.width + x) * 4 + 3]!;
          if (alpha === 0) { clear++; continue; }
          if (alpha >= 128) {
            left = Math.min(left, x); top = Math.min(top, y);
            right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1);
          }
        }
      }
      const sourceCanvas = document.createElement('canvas');
      sourceCanvas.width = original.naturalWidth; sourceCanvas.height = original.naturalHeight;
      const sourceContext = sourceCanvas.getContext('2d', { willReadFrequently: true })!;
      sourceContext.drawImage(original, 0, 0);
      const sourceData = sourceContext.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height).data;
      let alphaDiff = 0, opaqueRgbDiff = 0;
      if (sourceData.length !== data.length) alphaDiff = 1;
      for (let i = 0; i < data.length; i += 4) {
        if (sourceData[i + 3] !== data[i + 3]) { alphaDiff++; continue; }
        if (data[i + 3] !== 255) continue;
        if (sourceData[i] !== data[i] || sourceData[i + 1] !== data[i + 1] || sourceData[i + 2] !== data[i + 2]) opaqueRgbDiff++;
      }
      out.push({
        name: source.name, width: canvas.width, height: canvas.height, clear, bbox: [left, top, right, bottom],
        alphaDiff, opaqueRgbDiff, expected: expected[source.name],
      });
    }
    return out;
  }, { sources, expected: handoff.poses });
  for (const record of result) {
    const expected = record.expected as { size: number[]; bounds: number[]; clear: number };
    expect([record.width, record.height], `${record.name}: dimensions`).toEqual(expected.size);
    expect(record.bbox, `${record.name}: alpha silhouette bounds`).toEqual(expected.bounds);
    expect(record.clear, `${record.name}: transparent pixel count`).toBe(expected.clear);
    expect(record.alphaDiff, `${record.name}: decoded alpha equals the pinned source`).toBe(0);
    expect(record.opaqueRgbDiff, `${record.name}: decoded opaque pixels equal the pinned source`).toBe(0);
  }
});
