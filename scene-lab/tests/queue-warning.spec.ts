import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { combatData } from '../src/fight/combat-data.ts';

/**
 * The ordered-frame Chrome regression for the Queue Starts Here warning and
 * barrier lifecycle (#1080): before the fix, an immediate overlap resolved the
 * barrier before any rendered frame, so D, D, K at close range dealt damage
 * with no visible warning. The regression samples the live canvas over ordered
 * frames: the floor warning shows during the pending cast while the defender
 * is still at full health, the lit barrier stands at activation — in range it
 * stays on screen across the resolve with exactly one contact — and past the
 * barrier's own time the drawing has left. The chord's forward taps carry the
 * player a short fixed step, so each test records the clean plate at both
 * drift offsets before the cast and anchors the barrier samples at the live
 * player position plus the registered launchAhead.
 */
const origin = harness.previewBase;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const gap = async (page: Page): Promise<number> => Math.abs(await num(page, 'worker-x') - await num(page, 'player-x'));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number(await page.locator(`#${seat}-health`).getAttribute('aria-valuenow'));
const tuning = combatData.projectile.queue;

const settings = (page: Page): Promise<void> =>
  page.addInitScript(() => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: false },
      controls: { keyboard: { p1: { heavy: ['KeyK'] } } },
    }));
  }).then(() => undefined);

async function load(page: Page): Promise<void> {
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-24T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p1').selectOption('grandma');
  await page.locator('#lineup-p2').selectOption('boxer');
  await page.clock.pauseAt(new Date('2026-12-24T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
}

async function setDummyIdle(page: Page): Promise<void> {
  if (!(await page.locator('#training-mode').isChecked())) {
    await page.locator('#training-dummy').evaluate((select, value) => { (select as HTMLSelectElement).value = value; }, 'idle');
    await page.locator('#training-mode').check();
    await page.clock.runFor(1800);
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await arena(page).focus();
    return;
  }
  await page.locator('#training-dummy').evaluate((select, value) => {
    const element = select as HTMLSelectElement;
    element.value = value;
    element.dispatchEvent(new Event('change'));
  }, 'idle');
  await page.clock.runFor(120);
}

async function walkTo(page: Page, key: string, stop: number): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 600 && await gap(page) > stop; i++) await page.clock.runFor(40);
  await page.keyboard.up(key);
  await page.clock.runFor(200);
}

/** One relative Forward → Forward + Heavy chord as real key taps. */
async function queueChord(page: Page): Promise<void> {
  await page.keyboard.down('KeyD');
  await page.clock.runFor(40);
  await page.keyboard.up('KeyD');
  await page.clock.runFor(40);
  await page.keyboard.down('KeyD');
  await page.clock.runFor(40);
  await page.keyboard.up('KeyD');
  await page.clock.runFor(40);
  await page.keyboard.down('KeyK');
  await page.clock.runFor(30);
  await page.keyboard.up('KeyK');
}

async function actionBecomes(page: Page, value: string): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (await attr(page, 'player-action') === value) return;
    await page.clock.runFor(20);
  }
  expect(await attr(page, 'player-action')).toBe(value);
}

interface Rgb { r: number; g: number; b: number }
const colorDelta = (a: Rgb, b: Rgb): number => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);

/** Samples the mean color of a small world-anchored block on the live canvas. */
async function sampleWorld(page: Page, wx: number, wy: number, w = 24, h = 8): Promise<Rgb> {
  return page.evaluate(({ wx, wy, w, h }) => {
    const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
    const sx = canvas.width / 1600, sy = canvas.height / 900;
    const scale = Number(canvas.dataset.cameraScale) || 1;
    const left = Number(canvas.dataset.cameraLeft) || 0;
    const top = Number(canvas.dataset.cameraTop) || 0;
    const px = Math.round(((wx - left) * scale) * sx), py = Math.round(((wy - top) * scale) * sy);
    const data = canvas.getContext('2d')!.getImageData(px - Math.round(w / 2), py - Math.round(h / 2), w, h).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < w * h; i++) { r += data[i * 4]!; g += data[i * 4 + 1]!; b += data[i * 4 + 2]!; }
    const n = w * h;
    return { r: r / n, g: g / n, b: b / n };
  }, { wx, wy, w, h });
}

test('the floor warning shows during the pending cast and the lit barrier leaves by its own time (out of range)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'canvas pixel sampling on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page);
  await setDummyIdle(page);
  // The default marks leave the dummy far beyond the contact zone, so the
  // sampled plate region stays static across frames and the overlay deltas
  // are the barrier's own drawing.
  const playerX = await num(page, 'player-x');
  const probeX = playerX + tuning.launchAhead;
  const floorY = combatData.arena.ground - 4, barY = combatData.arena.ground - 80;
  const preFloor = await sampleWorld(page, probeX, floorY);
  const hp0 = await hpNow(page, 'worker');

  await queueChord(page);
  await actionBecomes(page, 'grandmaQueue');
  // The pending warning frame, sampled inside the startup window: the floor
  // mark is out, the defender still at full health, and the upright's clean
  // plate — the pending cast draws only the floor mark — anchors the later
  // barrier deltas at the exact same point.
  const barrierX = (await num(page, 'player-x')) + tuning.launchAhead;
  const cleanBar = await sampleWorld(page, barrierX, barY, 24, 40);
  const warningFloor = await sampleWorld(page, probeX, floorY);
  expect(colorDelta(preFloor, warningFloor), 'the floor warning appears during the pending cast').toBeGreaterThan(8);
  expect(await hpNow(page, 'worker'), 'the warning shows while the defender is still at full health').toBe(hp0);

  // The activation frame: the lit barrier stands ahead of the rooted player.
  await page.clock.runFor(Math.ceil(tuning.startup * 1000));
  const litBar = await sampleWorld(page, barrierX, barY, 24, 40);
  expect(colorDelta(litBar, cleanBar), 'the lit barrier stands at the cast point').toBeGreaterThan(40);
  expect(await hpNow(page, 'worker'), 'an out-of-range cast deals no damage').toBe(hp0);

  // Past the barrier's own time the drawing has left the plate.
  await page.clock.runFor(Math.ceil((tuning.ttl + tuning.fade) * 1000));
  const goneBar = await sampleWorld(page, barrierX, barY, 24, 40);
  expect(colorDelta(goneBar, cleanBar), 'the barrier drawing leaves by its own time').toBeLessThan(6);
  expect(await hpNow(page, 'worker'), 'the whiff dealt nothing across the fade').toBe(hp0);
  expect(errors).toEqual([]);
});

test('an in-range contact resolves once with the barrier still on screen, and Retry clears all visuals', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page);
  await setDummyIdle(page);
  await walkTo(page, 'KeyD', 300);
  const barY = combatData.arena.ground - 80;
  const hp0 = await hpNow(page, 'worker');

  await queueChord(page);
  await actionBecomes(page, 'grandmaQueue');
  const barrierX = (await num(page, 'player-x')) + tuning.launchAhead;
  // The clean plate at the contact point, sampled inside the startup window
  // where the pending cast draws only the floor mark.
  const cleanBar = await sampleWorld(page, barrierX, barY, 24, 40);
  // The activation frame: the lit barrier and the in-range contact.
  await page.clock.runFor(Math.ceil(tuning.startup * 1000));
  const litBar = await sampleWorld(page, barrierX, barY, 24, 40);
  expect(await hpNow(page, 'worker'), 'the in-range contact lands exactly once at activation').toBe(hp0 - tuning.damage);
  expect(colorDelta(litBar, cleanBar), 'the barrier stays on screen across the resolve').toBeGreaterThan(40);

  // Retry resets the arena: the contact point carries no stale barrier drawing.
  await page.keyboard.press('Escape');
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  const retryBar = await sampleWorld(page, barrierX, barY, 24, 40);
  // A lingering upright would hold the lit drawing (~90 delta); the slack
  // covers the sub-pixel camera rounding between the two samples.
  expect(colorDelta(retryBar, cleanBar), 'the retry clears all barrier visuals').toBeLessThan(30);
  expect(errors).toEqual([]);
});
