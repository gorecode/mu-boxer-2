import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

/**
 * Issue #846: the Animator's registered fall and grounded cels keep their whole
 * visible silhouette inside the arena. The browser route drives a normal fight
 * from the stand with real keyboard input against the named CPU (#857), turns
 * the combat camera off, and records every rendered knockout cel through the
 * real Canvas 2D transform; the saved full-shell shots are the visual evidence.
 * The wall-edge silhouette bounds stay covered by the unit bounds suite; this
 * route proves the live transform through the real exchange.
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
  // The released Animator keeps combat vitals (#858), so this capture route
  // runs the Warmup profile: the named CPU paces its starts slower and its
  // contacts scale down, while the human Boxer's own damage stays full.
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'warmup', soundEnabled: false,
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

/**
 * Pressures the named CPU (#857) with sampled double jabs from the standing
 * guard: the named brain guards live threats and paces its own starts, so the
 * guard chips break under continuous pressure and the ordinary hits land,
 * drain the combat vitals and finish in the shared knockout pipeline.
 */
async function koAndCapture(page: Page): Promise<void> {
  await walkTo(page, 250, await approachKey(page));
  await page.keyboard.down('KeyL');
  for (let round = 0; round < 600 && await attr(page, 'phase') === 'fighting'; round++) {
    if (await gap(page) > 330) {
      await page.keyboard.up('KeyL');
      await walkTo(page, 250, await approachKey(page));
      await page.keyboard.down('KeyL');
      continue;
    }
    await page.keyboard.up('KeyL');
    await page.clock.runFor(20);
    for (let jab = 0; jab < 2; jab++) {
      await page.keyboard.down('KeyJ');
      await page.clock.runFor(40);
      await page.keyboard.up('KeyJ');
      await page.clock.runFor(150);
    }
    await page.keyboard.down('KeyL');
    await page.clock.runFor(40);
  }
  await page.keyboard.up('KeyL');
  await expect(arena(page)).toHaveAttribute('data-phase', 'ending');
  await expect(arena(page)).toHaveAttribute('data-ending-reason', 'ko');

  let sawFall = false, sawGround = false;
  for (let i = 0; i < 800 && await attr(page, 'phase') !== 'win'; i++) {
    if (await attr(page, 'phase') === 'ending') {
      const y = await num(page, 'worker-y');
      const pose = await attr(page, 'worker-pose');
      if (!sawFall && y >= 35 && pose === '3') {
        sawFall = true;
        await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'animator-fall-airborne-1366x768-ru.png') });
      }
      if (!sawGround && y === 0 && pose === '4') {
        sawGround = true;
        await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'animator-grounded-1366x768-ru.png') });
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
}

test.beforeAll(() => { mkdirSync(shots, { recursive: true }); });

test('a normal KO against the named CPU keeps the Animator knockout cels inside the arena', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard fight route with full-canvas evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await load(page);
  await launch(page);
  await koAndCapture(page);
  expect(errors).toEqual([]);
});

test('a normal KO against the mirrored CPU seat keeps the Animator knockout cels inside the arena', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard fight route with full-canvas evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await load(page);
  await launch(page);
  // The mirrored seat: the Boxer crosses with its real jump and re-establishes
  // the exchange from the Animator's right, where the same bait applies.
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 80 && await gap(page) > 190; i++) await page.clock.runFor(30);
  await page.keyboard.press('Space');
  await page.clock.runFor(1200);
  await page.keyboard.up('KeyD');
  await koAndCapture(page);
  expect(errors).toEqual([]);
});
