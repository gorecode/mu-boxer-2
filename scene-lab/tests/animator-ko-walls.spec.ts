import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

/**
 * Issue #846: the Animator's registered fall and grounded cels keep their whole
 * visible silhouette inside the arena at either wall. The browser route drives
 * a normal fight from the stand with real keyboard input, turns the combat
 * camera off, and records every rendered knockout cel through the real Canvas
 * 2D transform; the saved full-shell shots are the visual evidence.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/design/issue-846');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const gap = async (page: Page): Promise<number> => Math.abs(await num(page, 'worker-x') - await num(page, 'player-x'));
const hpNow = async (page: Page): Promise<number> =>
  Number(await page.locator('#worker-health').getAttribute('aria-valuenow'));

interface DrawnBounds {
  index: number; left: number; right: number; top: number; bottom: number;
}
type AnimatedProbe = Window & { animatorDrawnBounds?: DrawnBounds[] };

async function load(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
  })));
  await page.clock.install({ time: new Date('2026-12-15T09:00:00Z') });
  // Capture what the real Canvas transform puts on screen for the two registered
  // knockout cels: source visible bounds map through drawImage's destination rect
  // and the live 2D matrix, so shake, mirroring and placement all count.
  await page.addInitScript((manifest: unknown) => {
    const frames = (manifest as { animator: Array<{ visibleBounds?: number[] }> }).animator;
    const probe = window as AnimatedProbe;
    probe.animatorDrawnBounds = [];
    CanvasRenderingContext2D.prototype.drawImage = new Proxy(CanvasRenderingContext2D.prototype.drawImage, {
      apply(draw, context: CanvasRenderingContext2D, args: Parameters<CanvasRenderingContext2D['drawImage']>) {
        const image = args[0];
        if (context.canvas === document.querySelector<HTMLCanvasElement>('#arena') && image instanceof HTMLImageElement) {
          const match = image.src.match(/animator-(\d+)\.webp/);
          const bounds = match ? frames[Number(match[1])]?.visibleBounds : undefined;
          if (match && bounds) {
            const dx = Number(args[1]), dy = Number(args[2]), matrix = context.getTransform();
            const corners = [[bounds[0], bounds[1]], [bounds[2], bounds[1]], [bounds[2], bounds[3]], [bounds[0], bounds[3]]]
              .map(([sx, sy]) => matrix.transformPoint(new DOMPoint(dx + sx!, dy + sy!)));
            probe.animatorDrawnBounds!.push({
              index: Number(match[1]),
              left: Math.min(...corners.map(point => point.x)), right: Math.max(...corners.map(point => point.x)),
              top: Math.min(...corners.map(point => point.y)), bottom: Math.max(...corners.map(point => point.y)),
            });
          }
        }
        return Reflect.apply(draw, context, args);
      },
    });
  }, manifestJson);
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p2').selectOption('animator');
  await page.clock.pauseAt(new Date('2026-12-15T10:00:00Z'));
}

async function launch(page: Page): Promise<void> {
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
}

async function walkTo(page: Page, stop: number, key: string, limit = 100): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < limit && await gap(page) > stop; i++) await page.clock.runFor(60);
  await page.keyboard.up(key);
}

async function approachKey(page: Page): Promise<string> {
  return await num(page, 'worker-x') > await num(page, 'player-x') ? 'KeyD' : 'KeyA';
}

/** Finishes the push and captures the airborne fall and the grounded finish. */
async function koAndCapture(page: Page, wall: 'left' | 'right'): Promise<void> {
  for (let round = 0; round < 10 && await hpNow(page) > 25; round++) {
    await walkTo(page, 205, await approachKey(page));
    await page.keyboard.press('KeyK');
    await page.clock.runFor(900);
  }
  for (let round = 0; round < 8 && await attr(page, 'phase') === 'fighting'; round++) {
    await walkTo(page, 205, await approachKey(page));
    await page.keyboard.press('KeyK');
    await page.clock.runFor(700);
  }
  await expect(arena(page)).toHaveAttribute('data-phase', 'ending');
  await expect(arena(page)).toHaveAttribute('data-ending-reason', 'ko');
  await expect(arena(page)).toHaveAttribute('data-worker-reaction', 'down');
  const koX = await num(page, 'worker-x');
  if (wall === 'right') expect(koX, 'the KO finishes at the right wall').toBeGreaterThanOrEqual(1380);
  else expect(koX, 'the KO finishes at the left wall').toBeLessThanOrEqual(220);

  let sawFall = false, sawGround = false;
  for (let i = 0; i < 800 && await attr(page, 'phase') !== 'win'; i++) {
    if (await attr(page, 'phase') === 'ending') {
      const y = await num(page, 'worker-y');
      const pose = await attr(page, 'worker-pose');
      if (!sawFall && y >= 35 && pose === '3') {
        sawFall = true;
        await page.locator('.arena-shell').screenshot({ path: path.join(shots, `animator-fall-airborne-${wall}-1366x768-ru.png`) });
      }
      if (!sawGround && y === 0 && pose === '4' && await attr(page, 'ending') === 'fall') {
        sawGround = true;
        await page.locator('.arena-shell').screenshot({ path: path.join(shots, `animator-grounded-${wall}-1366x768-ru.png`) });
      }
    }
    await page.clock.runFor(30);
  }
  expect(sawFall, 'the airborne fall cel was observed').toBe(true);
  expect(sawGround, 'the grounded cel settled before the KO callout').toBe(true);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win');
  expect(await hpNow(page)).toBe(0);

  const draws = await page.evaluate(() => (window as AnimatedProbe).animatorDrawnBounds!);
  for (const index of [3, 4]) {
    const frames = draws.filter(draw => draw.index === index);
    expect(frames.length, `pose ${index} drew during the knockout`).toBeGreaterThan(0);
    for (const draw of frames) {
      expect(draw.left, `pose ${index} stays inside the left arena edge`).toBeGreaterThanOrEqual(0);
      expect(draw.right, `pose ${index} stays inside the right arena edge`).toBeLessThanOrEqual(1600);
    }
    const last = frames.at(-1)!;
    if (index === 3) expect(frames.every(draw => draw.bottom <= 820), 'the airborne cel stays above the floor line').toBe(true);
    else expect(Math.abs(last.bottom - 820), 'the grounded cel rests on the floor line').toBeLessThan(2);
  }
  const grounded = draws.filter(draw => draw.index === 4);
  if (wall === 'right') expect(Math.max(...grounded.map(draw => draw.right)), 'the right-wall finish reaches the edge safely').toBeGreaterThan(1580);
  else expect(Math.min(...grounded.map(draw => draw.left)), 'the left-wall mirror finish reaches the edge safely').toBeLessThan(20);
}

test.beforeAll(() => { mkdirSync(shots, { recursive: true }); });

test('a normal KO near the right wall keeps the Animator knockout cels inside the arena', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard fight route with full-canvas evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await load(page);
  await launch(page);
  await koAndCapture(page, 'right');
  expect(errors).toEqual([]);
});

test('a normal KO near the left wall keeps the mirrored Animator knockout cels inside the arena', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard fight route with full-canvas evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await load(page);
  await launch(page);
  // Cross the Animator with the Boxer's real jump, then walk into it from the
  // right: body separation carries it to the left wall before the Heavy finish.
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 80 && await gap(page) > 190; i++) await page.clock.runFor(30);
  await page.keyboard.press('Space');
  await page.clock.runFor(1200);
  await page.keyboard.up('KeyD');
  expect(await num(page, 'player-x'), 'the Boxer crossed to the Animator\'s right').toBeGreaterThan(await num(page, 'worker-x'));
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 200 && await num(page, 'worker-x') > 216; i++) await page.clock.runFor(30);
  await page.keyboard.up('KeyA');
  expect(await num(page, 'worker-x'), 'the Animator stands at the left wall').toBeLessThanOrEqual(216);
  await koAndCapture(page, 'left');
  expect(errors).toEqual([]);
});
