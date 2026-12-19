import { expect, test, type Page } from '@playwright/test';
import { stepFight } from '../src/fight/model.ts';
import { arenaSurface } from '../src/lighting-lab/world.ts';
import { resolveLights, shade, type LightSettings } from '../src/lighting-lab/lights.ts';
import { appliesAt, createScenarioFight, durationTicks, scriptedInput, STEP } from '../src/lab-common/scenario-script.ts';
import { scenarios } from '../src/lighting-lab/scenarios.ts';
import { harness } from '../browser-harness.ts';
import { spriteCategories, spriteSets } from '../src/fight/sprite-sets.ts';

type Pixels = ArrayLike<number>;
interface Diff { mean: number; max: number; over2: number; over30: number }
interface GlStats { status: string; textures: number; programs: number; buffers: number; lost: number; restored: number; renderer: string; listeners: number }
interface LabStats { frames: number; loops: number; listeners: number; tick: number; ready: boolean; paused: boolean; gl: GlStats | null }
interface MeasureResult { renderer: string; seconds: number; intervals: { count: number; p50: number; p95: number; max: number }; baselineMs: { p50: number }; glMs: { p50: number }; litMs: { p50: number } }
interface LabApi {
  seek(seconds: number): void; render(): void; restart(): void; scenario(id: string): void; pause(): void; resume(): void;
  setLineup(lineup: { p1: string; p2: string }): void;
  setLight(patch: Partial<LightSettings>): void; light(): LightSettings; setBoxes(on: boolean): void;
  capture(view: 'baseline' | 'lit' | 'overlay' | 'gl', debug?: 'color' | 'light' | 'mask', options?: { fighters?: boolean }): Pixels;
  stats(): LabStats;
  measure(seconds: number, repeats: number): Promise<MeasureResult>;
  fight(): { player: { x: number; facing: number } };
}
interface HostApi { mount(): () => void; close: () => void; stats: () => LabStats | undefined }
interface LabWindow extends Window { lightingLab: LabApi; loseContext: WEBGL_lose_context | null }
interface HostWindow extends Window { lightingHost: HostApi }
declare const window: LabWindow & HostWindow;

const hostUrl = harness.devUrl('/tests/fixtures/lighting-host.html');
/** One albedo and one normal texture per registered drawing, plus the arena pair. */
const registeredTextures = (spriteCategories.reduce((sum, category) => sum + spriteSets[category].count, 0) + 1) * 2;
const noPoint = { x: 800, height: 400, depth: 0, intensity: 0, radius: 500, warmth: .5 };
const uniformLight: Partial<LightSettings> = {
  preset: 'custom', enabled: true, ambient: .8, minLight: 0, maxLight: 1, normalStrength: 1, moving: false, contact: false,
  point: noPoint, directional: { azimuth: 0, elevation: 45, intensity: 0, warmth: .5 },
};

async function open(page: Page, query = '', reduced = false): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-11-29T12:00:00Z') });
  if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`./lighting-lab.html${query}`);
  await expect(page.locator('#baseline')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  // The clock ran in real time while the drawings loaded. The lab is paused first, so the frames that
  // the fast-forward fires are cheap, and then the clock stops shortly after the current fake time.
  // The evaluate and the stop command keep the fake clock running between round trips, so on a loaded
  // runner the 400 ms window can close first; pauseAt has already stopped the clock by then, and one
  // retry re-reads the frozen time, which can no longer be outrun.
  await page.evaluate(() => window.lightingLab.pause());
  const now = await page.evaluate(() => Date.now());
  try {
    await page.clock.pauseAt(new Date(now + 400));
  } catch {
    await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 400));
  }
  return errors;
}
/** Opens the settings panel; the seat selectors live beside the light settings (#515). */
async function openPanel(page: Page): Promise<void> {
  const panel = page.locator('details.lab-panel');
  if (!(await panel.evaluate((element) => (element as HTMLDetailsElement).open))) {
    await page.locator('.lab-panel > summary').click();
  }
}
const attribute = async (page: Page, name: string): Promise<string> => (await page.locator('#lit').getAttribute(`data-${name}`)) ?? '';
/** The same scenario stepped in Node; the page must show exactly this model state. */
function reference(id: string, seconds: number): { playerX: number; playerY: number; workerX: number; playerHp: number; playerFacing: number; tick: number } {
  const scenario = scenarios.find(s => s.id === id)!, fight = createScenarioFight(scenario);
  let tick = 0;
  for (; tick < Math.min(durationTicks(scenario), Math.round(seconds / STEP)); tick++) {
    for (const beat of appliesAt(scenario, tick)) beat.apply?.(fight);
    stepFight(fight, scriptedInput(scenario, tick), STEP);
  }
  return { playerX: fight.player.x, playerY: fight.player.y, workerX: fight.worker.x, playerHp: fight.player.hp, playerFacing: fight.player.facing, tick };
}
/** First tick with a hit, guard break or block, found through the production model. */
function firstContact(id: string): number {
  const scenario = scenarios.find(s => s.id === id)!, fight = createScenarioFight(scenario);
  for (let tick = 0; tick < durationTicks(scenario); tick++) {
    for (const beat of appliesAt(scenario, tick)) beat.apply?.(fight);
    stepFight(fight, scriptedInput(scenario, tick), STEP);
    if (fight.events.some(event => event.type === 'hit' || event.type === 'break' || event.type === 'block')) return tick;
  }
  throw new Error(`the ${id} scenario has no contact`);
}

test('one simulation drives both views; lighting off reproduces the baseline and keeps hitboxes and HUD unlit', async ({ page, isMobile }, info) => {
  test.skip(isMobile, 'full-frame pixel reads run on the desktop project');
  test.setTimeout(120_000);
  const errors = await open(page, '?light=off');
  const report: Record<string, Diff> = {};
  for (const [id, seconds] of [['idle', .5], ['jabs', 1.02], ['jabs', 1.95], ['switch', 1.05], ['switch', 2.3], ['wall-right', .62], ['ko', 1.3], ['slide', .9]] as const) {
    const result = await page.evaluate(([id, seconds]) => {
      const l = window.lightingLab;
      l.scenario(id); l.seek(seconds); l.render();
      let sum = 0, max = 0, over2 = 0, over30 = 0;
      const a = l.capture('baseline'), b = l.capture('lit'), frame = [46, 32, 41];
      for (let i = 0; i < a.length; i += 4) for (let c = 0; c < 3; c++) {
        // Where the shake leaves the baseline transparent, the page background shows through it.
        const alpha = a[i + 3]! / 255, expected = a[i + c]! * alpha + frame[c]! * (1 - alpha);
        const d = Math.abs(expected - b[i + c]!); sum += d; if (d > max) max = d; if (d > 2) over2++; if (d > 30) over30++;
      }
      return { mean: sum / (a.length / 4 * 3), max, over2, over30, lit: { ...document.querySelector<HTMLElement>('#lit')!.dataset }, base: { ...document.querySelector<HTMLElement>('#baseline')!.dataset } };
    }, [id, seconds] as [string, number]);
    report[`${id}@${seconds}`] = { mean: result.mean, max: result.max, over2: result.over2, over30: result.over30 };
    for (const key of ['tick', 'time', 'playerX', 'playerY', 'workerX', 'playerHp', 'workerHp', 'playerFacing', 'phase', 'scenario', 'paused']) expect(result.lit[key], key).toBe(result.base[key]);
    const ref = reference(id, seconds);
    expect(Number(result.lit['playerX'])).toBeCloseTo(ref.playerX, 1); expect(Number(result.lit['playerY'])).toBeCloseTo(ref.playerY, 1);
    expect(Number(result.lit['workerX'])).toBeCloseTo(ref.workerX, 1); expect(result.lit['playerHp']).toBe(String(ref.playerHp));
    expect(result.lit['playerFacing']).toBe(String(ref.playerFacing)); expect(result.lit['tick']).toBe(String(ref.tick));
  }
  info.attach('lighting-off-diff', { body: JSON.stringify(report, null, 1), contentType: 'application/json' });
  // Hitboxes and the screen HUD stay outside the light: the box outlines are the same Canvas 2D pixels in both views.
  const boxes = await page.evaluate(() => {
    const l = window.lightingLab;
    l.scenario('jabs'); l.seek(.62); l.setBoxes(true); l.setLight({ preset: 'strong' });
    const a = l.capture('baseline'), b = l.capture('lit'), overlay = l.capture('overlay');
    let hurt = 0, mismatch = 0;
    for (let i = 0; i < a.length; i += 4) {
      // Read the opaque outline from the effect layer so a scene pixel that merely matches the stroke colour is not a box.
      if (overlay[i + 3] !== 255) continue;
      if (!(overlay[i] === 66 && overlay[i + 1] === 232 && overlay[i + 2] === 239 || overlay[i] === 255 && overlay[i + 1] === 66 && overlay[i + 2] === 100)) continue;
      hurt++; if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) mismatch++;
    }
    return { hurt, mismatch };
  });
  expect(boxes.hurt).toBeGreaterThan(500); expect(boxes.mismatch).toBe(0);
  expect(await page.locator('.view-lit .lab-hud').evaluate(el => getComputedStyle(el).filter)).toContain('drop-shadow');
  // Residual: bilinear GL resampling of the 1600 × 900 arena plate against the Canvas 2D filter (≈ 0.6/255 mean) and the
  // sub-pixel sampling phase of 1.19× drawings on single-pixel ink lines. No structural difference remains.
  for (const [name, d] of Object.entries(report)) {
    expect(d.mean, `${name}: mean abs channel difference`).toBeLessThan(1);
    expect(d.over2 / (1600 * 900 * 3), `${name}: share of channels off by more than 2`).toBeLessThan(.04);
    expect(d.max, `${name}: largest channel difference`).toBeLessThan(36);
    expect(d.over30, `${name}: channels off by more than 30`).toBe(0);
  }
  expect(errors).toEqual([]);
});

test('the shader runs the documented lighting (GPU field equals the CPU reference) and stays still on an unchanged drawing', async ({ page, isMobile }) => {
  test.skip(isMobile, 'reference comparison runs on the desktop project');
  test.setTimeout(120_000);
  await open(page, '?light=strong&moving=0');
  const points: [number, number][] = [];
  for (let y = 40; y <= 200; y += 40) for (let x = 60; x < 1600; x += 130) points.push([x, y]);
  for (let y = 840; y <= 890; y += 25) for (let x = 60; x < 1600; x += 130) points.push([x, y]);
  const { samples, settings } = await page.evaluate((points: [number, number][]) => {
    const l = window.lightingLab; l.seek(.4);
    const field = l.capture('gl', 'light');
    // Only the sampled channels cross to Node; the full 4.3-million-element field stays in the page.
    return { samples: points.map(([x, y]) => { const i = (y * 1600 + x) * 4; return [field[i]!, field[i + 1]!, field[i + 2]!]; }), settings: l.light() };
  }, points);
  const lights = resolveLights(settings, .4, null);
  let worst = 0, checked = 0;
  for (const [i, [x, y]] of points.entries()) {
    // The light view writes the linear factor; compare it with the reference scaled to bytes.
    const expected = shade(lights, arenaSurface(x, y), 1, 0).map(v => Math.round(v * 255));
    const rgb = samples[i]!;
    for (let c = 0; c < 3; c++) { worst = Math.max(worst, Math.abs(expected[c]! - rgb[c]!)); checked++; }
  }
  expect(checked).toBeGreaterThan(250);
  expect(worst, 'largest channel difference between GPU and reference, 0..255').toBeLessThanOrEqual(1);
  // Static sources from here on: an unchanged drawing keeps a bit-identical field, a new drawing changes it smoothly.
  await page.evaluate(() => { window.lightingLab.setLight({ preset: 'moderate', moving: false, contact: false }); });
  const stats = await page.evaluate(([idle, jabs, walk]) => {
    const l = window.lightingLab;
    const run = (id: string, ticks: number[]) => {
      l.scenario(id);
      const frames = ticks.map(tick => {
        l.seek(tick / 120);
        return { tick, field: l.capture('gl', 'light'), mask: l.capture('gl', 'mask'), x: l.fight().player.x };
      });
      return frames.slice(1).map((b, i) => {
        const a = frames[i]!, cx = Math.round(a.x);
        let sum = 0, count = 0, max = 0; const all: number[] = [];
        for (let y = 430; y < 690; y++) for (let x = cx - 70; x < cx + 70; x++) {
          const ia = (y * 1600 + x) * 4;
          if (a.mask[ia]! < 250 || b.mask[ia]! < 250) continue;
          const d = Math.abs(a.field[ia]! - b.field[ia]!); sum += d; count++; all.push(d); if (d > max) max = d;
        }
        all.sort((m, n) => m - n);
        return { from: a.tick, to: b.tick, mean: sum / count, p99: all[Math.floor(all.length * .99)]!, max, count };
      });
    };
    return { idle: run('idle', idle), changed: [...run('jabs', jabs), ...run('walk', walk)] };
  }, [[30, 60, 90, 120], [30, 46, 52], [60, 66, 72, 78, 84, 90]] as [number[], number[], number[]]);
  for (const s of stats.idle) {
    expect(s.count, `idle ticks ${s.from}→${s.to}: pixels inside the body in both frames`).toBeGreaterThan(20_000);
    expect(s.max, `idle ticks ${s.from}→${s.to}: an unchanged drawing under static lights keeps a bit-identical field`).toBe(0);
  }
  expect(stats.changed.length).toBeGreaterThanOrEqual(6);
  for (const s of stats.changed) {
    expect(s.count, `ticks ${s.from}→${s.to}: pixels inside the body in both frames`).toBeGreaterThan(10_000);
    // A new drawing brings new silhouette normals; the change follows the drawing and stays smooth (measured: mean 0.2–8, p99 ≤ 28).
    expect(s.mean, `ticks ${s.from}→${s.to}: mean light-field change in the chest window`).toBeLessThan(10);
    expect(s.p99, `ticks ${s.from}→${s.to}: 99th percentile`).toBeLessThan(40);
  }
});

test('transparent edges keep their colour under a uniform light, and the background is never lit by the fighter mask', async ({ page, isMobile }) => {
  test.skip(isMobile, 'pixel reads run on the desktop project');
  test.setTimeout(120_000);
  await open(page, '?light=off');
  const uniform = await page.evaluate((patch) => {
    const l = window.lightingLab;
    l.scenario('idle'); l.seek(.5);
    l.setLight({ preset: 'custom', enabled: false });
    const off = l.capture('gl'), arenaOff = l.capture('gl', 'color', { fighters: false });
    l.setLight(patch);
    const lit = l.capture('gl'), arenaLit = l.capture('gl', 'color', { fighters: false }), mask = l.capture('gl', 'mask');
    const lin = (x: number): number => x / 255 <= .04045 ? x / 255 / 12.92 : ((x / 255 + .055) / 1.055) ** 2.4;
    const enc = (x: number): number => Math.round((x <= .0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - .055) * 255);
    let edge = 0, edgeOver3 = 0, edgeMax = 0, body = 0, bodyOver2 = 0;
    for (let i = 0; i < mask.length; i += 4) for (let c = 0; c < 3; c++) {
      const a = mask[i]!;
      if (a === 255) {
        body++;
        // Interior: one layer, so the scaled straight colour is exact.
        if (Math.abs(enc(lin(off[i + c]!) * .8) - lit[i + c]!) > 2) bodyOver2++;
      } else if (a >= 64 && a < 255) {
        // Edge: recover the straight sprite colour from the known coverage and arena behind it, scale both layers, blend again.
        const albedo = (off[i + c]! - (1 - a / 255) * arenaOff[i + c]!) / (a / 255);
        const expected = a / 255 * enc(Math.max(0, lin(Math.min(255, albedo))) * .8) + (1 - a / 255) * arenaLit[i + c]!;
        const d = Math.abs(expected - lit[i + c]!);
        edge++; if (d > 3) edgeOver3++; edgeMax = Math.max(edgeMax, d);
      }
    }
    return { edge, edgeOver3, edgeMax, body, bodyOver2 };
  }, uniformLight);
  expect(uniform.edge).toBeGreaterThan(2000);
  expect(uniform.edgeOver3 / uniform.edge, 'edge channels deviating from the premultiplied blend of the scaled layers').toBeLessThan(.02);
  expect(uniform.edgeMax).toBeLessThanOrEqual(10);
  expect(uniform.bodyOver2 / uniform.body, 'body channels deviating from the exact ×0.8 scaling').toBeLessThan(.002);

  const leak = await page.evaluate(() => {
    const l = window.lightingLab;
    l.setLight({ preset: 'strong' });
    const mask = l.capture('gl', 'mask'), withFighters = l.capture('gl'), arenaOnly = l.capture('gl', 'color', { fighters: false });
    let bg = 0, covered = 0, bgMax = 0, bgOver1 = 0;
    for (let i = 0; i < mask.length; i += 4) {
      if (mask[i] !== 0) { covered++; continue; }
      bg++;
      for (let c = 0; c < 3; c++) { const d = Math.abs(withFighters[i + c]! - arenaOnly[i + c]!); bgMax = Math.max(bgMax, d); if (d > 1) bgOver1++; }
    }
    return { bg, covered, bgMax, bgOver1 };
  });
  expect(leak.covered).toBeGreaterThan(20_000); expect(leak.bg).toBeGreaterThan(1600 * 900 * .8);
  expect(leak.bgOver1, 'background channels changed by the fighter layer').toBe(0);
  expect(leak.bgMax).toBeLessThanOrEqual(1);
});

test('mirrored fighters turn their shading with them at both walls and after a side switch', async ({ page, isMobile }) => {
  test.skip(isMobile, 'pixel reads run on the desktop project');
  test.setTimeout(120_000);
  await open(page, '?light=off');
  // All pixel work stays in the page; only small results cross the boundary.
  const twins = (seconds: number): Promise<{ facing: [string, string]; sum: number; count: number; over12: number }> => page.evaluate((seconds) => {
    const l = window.lightingLab;
    const shot = (id: string, azimuth: number): { pixels: ArrayLike<number>; mask: ArrayLike<number>; x: number; facing: string } => {
      l.scenario(id); l.seek(seconds);
      l.setLight({ preset: 'custom', enabled: true, ambient: .2, minLight: 0, maxLight: 1.2, normalStrength: 1, moving: false, contact: false,
        point: { x: 800, height: 400, depth: 0, intensity: 0, radius: 500, warmth: .5 }, directional: { azimuth, elevation: 20, intensity: 1, warmth: .5 } });
      return { pixels: l.capture('gl'), mask: l.capture('gl', 'mask'), x: l.fight().player.x, facing: String(l.fight().player.facing) };
    };
    // The mirrored twin gets the mirrored light, so the two images must be mirror images of each other.
    const left = shot('wall-left', 180), right = shot('wall-right', 0);
    let sum = 0, count = 0, over12 = 0;
    for (let dy = -600; dy <= 20; dy++) for (let dx = -260; dx <= 260; dx++) {
      // Pixel centres mirror as lx + rx = left.x + right.x - 1.
      const lx = Math.round(left.x) + dx, rx = Math.round(left.x + right.x) - lx - 1, y = 820 + dy;
      if (y < 0 || y >= 900 || lx < 0 || lx >= 1600 || rx < 0 || rx >= 1600) continue;
      const li = (y * 1600 + lx) * 4, ri = (y * 1600 + rx) * 4;
      if (left.mask[li]! < 250 || right.mask[ri]! < 250) continue;
      count++;
      for (let c = 0; c < 3; c++) { const d = Math.abs(left.pixels[li + c]! - right.pixels[ri + c]!); sum += d; if (d > 12) over12++; }
    }
    return { facing: [left.facing, right.facing], sum, count, over12 };
  }, seconds);
  for (const [seconds, label] of [[.2, 'idle'], [.62, 'jab contact']] as const) {
    const result = await twins(seconds);
    expect(result.facing).toEqual(['1', '-1']);
    expect(result.count, `${label}: interior fighter pixels`).toBeGreaterThan(50_000);
    expect(result.sum / (result.count * 3), `${label}: mean abs diff between the lit boxer and the mirror of his mirrored twin`).toBeLessThan(1);
    expect(result.over12, `${label}: channels off by more than 12`).toBe(0);
  }
  // The same light from the left before and after the jump-over: the lit half swaps with the drawing.
  const balance = (seconds: number): Promise<{ facing: string; x: number; balance: number }> => page.evaluate((seconds) => {
    const l = window.lightingLab;
    l.scenario('switch'); l.seek(seconds);
    l.setLight({ preset: 'custom', enabled: true, ambient: .2, minLight: 0, maxLight: 1.2, normalStrength: 1, moving: false, contact: false,
      point: { x: 800, height: 400, depth: 0, intensity: 0, radius: 500, warmth: .5 }, directional: { azimuth: 180, elevation: 20, intensity: 1, warmth: .5 } });
    const cx = Math.round(l.fight().player.x), pixels = l.capture('gl'), mask = l.capture('gl', 'mask');
    let total = 0;
    for (let dy = -560; dy <= -60; dy++) for (let dx = 20; dx <= 200; dx++) {
      const y = 820 + dy, li = (y * 1600 + cx - dx) * 4, ri = (y * 1600 + cx + dx) * 4;
      if (mask[li]! < 250 || mask[ri]! < 250) continue;
      total += Math.sign(pixels[li]! + pixels[li + 1]! + pixels[li + 2]! - pixels[ri]! - pixels[ri + 1]! - pixels[ri + 2]!);
    }
    return { facing: String(l.fight().player.facing), x: cx, balance: total };
  }, seconds);
  // Idle stance on both sides of the jump: on the ground before it, landed and settled after it. The normals turn
  // with the drawing, so the half towards the world light stays the lit half; only the body part in it changes
  // (his back before the jump, his chest after). Normals left in source space would light the other half.
  const before = await balance(.1), after = await balance(1.9);
  expect(before.facing).toBe('1'); expect(after.facing).toBe('-1'); expect(after.x).toBeGreaterThan(before.x + 150);
  expect(before.balance, 'facing right under a light from the left: the half towards the light is lit').toBeGreaterThan(0);
  expect(after.balance, 'facing left under the same light: the half towards the light is still lit').toBeGreaterThan(0);
});

test('pause, restart, scenario change, resize, DPR and context loss keep one loop and one set of resources', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = await open(page);
  const stats = (): Promise<LabStats> => page.evaluate(() => window.lightingLab.stats());
  const first = await stats();
  expect(first.loops).toBe(1); expect(first.gl?.status).toBe('ok'); expect(first.gl?.textures).toBe(registeredTextures); expect(first.gl?.programs).toBe(1); expect(first.gl?.buffers).toBe(1);
  expect(first.listeners).toBe(6);
  const setPaused = async (paused: boolean): Promise<void> => {
    if ((await attribute(page, 'paused')) !== String(paused)) await page.locator('#play').click();
    await page.clock.runFor(50);
    expect(await attribute(page, 'paused')).toBe(String(paused));
  };
  for (let i = 0; i < 3; i++) {
    await setPaused(true);
    const frozen = Number(await attribute(page, 'tick'));
    await page.clock.runFor(300);
    expect(Number(await attribute(page, 'tick'))).toBe(frozen);
    // A few real frames are enough to cross each boundary; the longer virtual blocks redrew the same transition.
    await setPaused(false); await page.clock.runFor(100);
    await page.locator('#restart').click(); await page.clock.runFor(50);
    await page.locator('#scenario').selectOption(scenarios[(i + 1) % scenarios.length]!.id); await page.clock.runFor(50);
    await page.setViewportSize({ width: 1100 + i * 300, height: 800 });
  }
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 3, mobile: false });
  await page.clock.runFor(50);
  await session.send('Emulation.clearDeviceMetricsOverride');
  await page.clock.runFor(50);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await page.clock.runFor(50);
  expect(await attribute(page, 'paused')).toBe('true');
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); window.dispatchEvent(new Event('blur')); });
  await page.clock.runFor(50);
  expect(await attribute(page, 'paused')).toBe('true');
  const last = await stats();
  expect(last.loops).toBe(1); expect(last.gl?.lost).toBe(0); expect(last.gl?.textures).toBe(registeredTextures); expect(last.gl?.programs).toBe(1);
  expect(last.listeners).toBe(first.listeners);
  expect(last.frames).toBeGreaterThan(first.frames + 20);
  expect(await page.evaluate(() => [document.querySelector<HTMLCanvasElement>('#lit')!.width, document.querySelector<HTMLCanvasElement>('#lit')!.height])).toEqual([1600, 900]);
  expect(errors).toEqual([]);
  // Losing the context keeps the baseline and the fight; restoring rebuilds exactly one set of resources.
  await setPaused(false);
  const before = await page.evaluate(() => window.lightingLab.stats());
  await page.evaluate(() => { window.loseContext = document.querySelector<HTMLCanvasElement>('#lit')!.getContext('webgl2')!.getExtension('WEBGL_lose_context'); window.loseContext!.loseContext(); });
  await page.clock.runFor(100);
  await expect(page.locator('#lit')).toHaveAttribute('data-gl', 'lost');
  const tick = Number(await attribute(page, 'tick'));
  await page.clock.runFor(400);
  expect(Number(await attribute(page, 'tick'))).toBe(tick + 48);
  const lost = await page.evaluate(() => { const l = window.lightingLab; l.render(); return { stats: l.stats(), baseline: l.capture('baseline')[400]! }; });
  expect(lost.stats.gl?.textures).toBe(0); expect(lost.stats.gl?.programs).toBe(0); expect(lost.baseline).toBeGreaterThan(0);
  expect(await page.locator('#lit').getAttribute('data-gl-message')).toContain('Контекст WebGL потерян');
  await page.evaluate(() => { window.loseContext!.restoreContext(); });
  await page.clock.runFor(50);
  await expect(page.locator('#lit')).toHaveAttribute('data-gl', 'ok');
  await expect(page.locator('#lit')).toHaveAttribute('data-restored', '1');
  const after = await page.evaluate(() => window.lightingLab.stats());
  expect(after.gl?.textures).toBe(before.gl?.textures); expect(after.gl?.programs).toBe(1); expect(after.gl?.buffers).toBe(1);
  expect(after.gl?.lost).toBe(1); expect(after.loops).toBe(1);
  const frame = await page.evaluate(() => { const l = window.lightingLab; l.render(); let m = 0; const p = l.capture('gl'); for (let i = 0; i < p.length; i++) m = Math.max(m, p[i]!); return m; });
  expect(frame).toBeGreaterThan(200);
});

test('reduced motion disables the contact flash; the checkbox switches it separately', async ({ page }, info) => {
  test.skip((test.info().project.name !== 'desktop'), 'the motion preference does not depend on the layout; checked on the desktop project');
  test.setTimeout(120_000);
  const hit = firstContact('jabs'), before = (hit - 1) * STEP;
  // The existing model seek places the fight on the tick before the recorded hit without drawing the
  // run-up frames; the real animation loop then crosses the contact. The peak is reset by each restart.
  const throughContact = async (): Promise<number> => {
    await page.locator('#restart').click();
    await page.evaluate(() => window.lightingLab.render());
    expect(Number(await attribute(page, 'contact-peak')), 'restart clears the recorded peak').toBe(0);
    await page.evaluate(seconds => window.lightingLab.seek(seconds), before);
    await page.locator('#play').click();
    await page.clock.runFor(60);
    expect(Number(await attribute(page, 'tick')), 'playback crossed the recorded contact tick').toBeGreaterThan(hit);
    return Number(await attribute(page, 'contact-peak'));
  };
  // The rendered frame with the flash minus the same model tick replayed with the contact switch off:
  // the pose, lights and settings are identical, so only the contact light can differ.
  const flash = async (): Promise<{ mean: number; max: number; over2: number }> => {
    const tick = Number(await attribute(page, 'tick'));
    return page.evaluate((seconds) => {
      const l = window.lightingLab;
      const lit = l.capture('gl');
      l.setLight({ contact: false });
      l.seek(seconds);
      const plain = l.capture('gl');
      l.setLight({ contact: true });
      let sum = 0, count = 0, max = 0, over2 = 0;
      for (let y = 300; y < 800; y++) for (let x = 600; x < 1100; x++) {
        const i = (y * 1600 + x) * 4;
        for (let c = 0; c < 3; c++) {
          const d = Math.abs(lit[i + c]! - plain[i + c]!);
          sum += d; count++; if (d > max) max = d; if (d > 2) over2++;
        }
      }
      return { mean: sum / count, max, over2 };
    }, tick * STEP);
  };
  await open(page, '?scenario=jabs', true);
  expect(await page.locator('#contact').isChecked(), 'the contact light starts enabled').toBe(true);
  const reduced = await throughContact();
  info.attach('contact-peak-reduced', { body: String(reduced), contentType: 'text/plain' });
  expect(reduced).toBe(0);
  expect((await flash()).max, 'reduced motion: no contact flash in the rendered frame').toBe(0);
  // Switching the preference live keeps the lab working and lets the real contact flash through.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.runFor(50);
  const motion = await throughContact();
  info.attach('contact-peak-motion', { body: String(motion), contentType: 'text/plain' });
  expect(motion).toBeGreaterThan(.5);
  const pixels = await flash();
  info.attach('contact-flash-pixels', { body: JSON.stringify(pixels), contentType: 'application/json' });
  expect(pixels.max, 'the contact lights the drawing').toBeGreaterThan(20);
  expect(pixels.over2, 'channels changed by the contact light').toBeGreaterThan(500);
  await page.locator('#contact').uncheck();
  expect(await throughContact()).toBe(0);
});

test('no WebGL2 leaves a working baseline and explains why', async ({ page }) => {
  // The whole-registry baseline load grows with every approved set (the Mane
  // Windmill #977 adds the four-cel set): the 30 s default timed out on slower
  // CI runners, so the route keeps the 120 s headroom its sibling routes
  // already document.
  test.setTimeout(120_000);
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
      return kind === 'webgl2' ? null : (original as unknown as (...a: unknown[]) => unknown).apply(this, [kind, ...rest]);
    } as typeof original;
  });
  await page.goto('./lighting-lab.html?scenario=walk');
  await expect(page.locator('#baseline')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await expect(page.locator('#lit')).toHaveAttribute('data-gl', 'unavailable');
  expect(await page.locator('#lit').getAttribute('data-gl-message')).toContain('WebGL2 недоступен');
  const first = Number(await attribute(page, 'tick'));
  await expect.poll(async () => Number(await attribute(page, 'tick'))).toBeGreaterThan(first);
  const baseline = await page.evaluate(() => { let m = 0; const p = window.lightingLab.capture('baseline'); for (let i = 0; i < p.length; i++) m = Math.max(m, p[i]!); return m; });
  expect(baseline).toBe(255);
});

test('a shader that fails to compile reports the reason and keeps the baseline', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the shader status does not depend on the layout; checked on the desktop project');
  // The whole-registry host load grows with every approved set: the 30 s
  // default timed out on slower CI runners, so the route keeps the 120 s
  // headroom its sibling whole-registry routes already document.
  test.setTimeout(120_000);
  await page.goto(`${hostUrl}?shader=broken&auto=1`);
  await expect(page.locator('#host-root #lit')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await expect(page.locator('#host-root #lit')).toHaveAttribute('data-gl', 'error');
  expect(await page.locator('#host-root #lit').getAttribute('data-gl-message')).toContain('Шейдер света не собрался');
  const state = await page.evaluate(() => {
    const l = window.lightingLab; l.render();
    let baseline = 0, gl = 0;
    for (const [view, target] of [['baseline', 'b'], ['gl', 'g']] as const) { const p = l.capture(view); for (let i = 0; i < p.length; i++) { const v = p[i]!; if (target === 'b') baseline = Math.max(baseline, v); else gl = Math.max(gl, v); } }
    return { ...l.stats().gl, loops: l.stats().loops, baseline, gl };
  });
  expect(state.textures).toBe(0); expect(state.programs).toBe(0); expect(state.loops).toBe(1);
  expect(state.baseline).toBe(255); expect(state.gl).toBe(0);
});

test('disposing releases the context, the loop and the listeners; remounting starts clean', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the lifecycle does not depend on the layout; checked on the desktop project');
  test.setTimeout(150_000);
  await page.goto(`${hostUrl}?auto=0`);
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => window.lightingHost.mount());
    await expect.poll(() => page.evaluate(() => window.lightingHost.stats()?.ready ?? false), { timeout: 60_000 }).toBe(true);
    const stats = await page.evaluate(() => window.lightingHost.stats()!);
    expect(stats.loops).toBe(1); expect(stats.listeners).toBe(6);
    expect([stats.gl?.textures, stats.gl?.programs, stats.gl?.listeners]).toEqual([registeredTextures, 1, 2]);
    const closed = await page.evaluate(async () => {
      const canvas = document.querySelector<HTMLCanvasElement>('#lit')!, gl = canvas.getContext('webgl2')!, frames = Number(canvas.dataset.frames);
      window.lightingHost.close();
      await new Promise(resolve => setTimeout(resolve, 300));
      return { listeners: window.lightingHost.stats()?.listeners, gl: window.lightingHost.stats()?.gl ?? null, lost: gl.isContextLost(), framesStopped: Number(canvas.dataset.frames) === frames };
    });
    expect(closed).toEqual({ listeners: 0, gl: null, lost: true, framesStopped: true });
  }
});

test('the frame measurement reports wall-clock frame intervals and synchronous draw cost with the GPU name', async ({ page, isMobile }, info) => {
  test.skip(isMobile, 'the timing sample is taken once, on the desktop project');
  test.setTimeout(90_000);
  await page.goto('./lighting-lab.html?scenario=walk&light=strong');
  await expect(page.locator('#baseline')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  const result = await page.evaluate(() => window.lightingLab.measure(3, 30));
  info.attach('lighting-frame-times', { body: JSON.stringify(result, null, 1), contentType: 'application/json' });
  console.log(`[lighting-lab] GPU: ${result.renderer}`);
  console.log(`[lighting-lab] rAF intervals over ${result.seconds.toFixed(2)} s: n=${result.intervals.count} p50=${result.intervals.p50.toFixed(2)} p95=${result.intervals.p95.toFixed(2)} max=${result.intervals.max.toFixed(1)} ms`);
  console.log(`[lighting-lab] one draw with forced finish, median: Canvas 2D ${result.baselineMs.p50.toFixed(2)} ms, WebGL ${result.glMs.p50.toFixed(2)} ms, WebGL + effects ${result.litMs.p50.toFixed(2)} ms`);
  expect(result.renderer).not.toBe('');
  expect(result.seconds).toBeGreaterThanOrEqual(3); expect(result.seconds).toBeLessThan(6);
  // Headless Chrome on a shared software renderer runs animation frames at a low and varying rate; the sample
  // records it rather than asserting a frame rate.
  expect(result.intervals.count).toBeGreaterThan(4);
  expect(result.intervals.p50).toBeGreaterThan(8);
  expect(result.baselineMs.p50).toBeGreaterThan(0); expect(result.glMs.p50).toBeGreaterThan(0); expect(result.litMs.p50).toBeGreaterThan(0);
});

test('the narrow layout stacks both views without horizontal overflow', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'the narrow layout is checked by the mobile project');
  test.setTimeout(60_000);
  await open(page);
  expect(await page.locator('.views').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth));
  await expect(page.locator('#lit')).toHaveAttribute('data-gl', 'ok');
});

test('the registry lineup stages both panes: the officer falls back to the neutral stance with an explanation', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'full-frame pixel reads run on the desktop project');
  test.setTimeout(60_000);
  const errors = await open(page);
  await openPanel(page);
  await page.locator('#scenario').selectOption('jabs');
  // The idle-only Officer cannot run the jabs: activation resolves before the rebuild (#515).
  await page.locator('#lineup-p1').selectOption('officer');
  await expect(page.locator('#scenario')).toHaveValue('idle');
  await expect(page.locator('#lineup-note')).toBeVisible();
  await expect(page.locator('#lineup-note')).toContainText('УЧАСТКОВЫЙ');
  await expect(page.locator('#lineup-note')).toContainText('джеб');
  await page.evaluate(() => window.lightingLab.render());
  for (const pane of ['#baseline', '#lit']) {
    await expect(page.locator(pane)).toHaveAttribute('data-lineup-p1', 'officer');
    await expect(page.locator(pane)).toHaveAttribute('data-lineup-p2', 'worker');
  }
  await expect(page.locator('[data-player-name]').first()).toHaveText('УЧАСТКОВЫЙ');
  // A compatible pick keeps the authored scenario and clears the note.
  await page.locator('#lineup-p2').selectOption('worker');
  await page.locator('#scenario').selectOption('walk');
  await expect(page.locator('#scenario')).toHaveValue('walk');
  await expect(page.locator('#lineup-note')).toBeHidden();
  expect(errors).toEqual([]);
});

test('the lit view draws the seated officer from the shared resolver: light off is pixel-exact, the silhouette is his', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'full-frame pixel reads run on the desktop project');
  test.setTimeout(120_000);
  const errors = await open(page, '?light=off');
  await openPanel(page);
  await page.locator('#lineup-p1').selectOption('officer');
  const report = await page.evaluate(() => {
    const l = window.lightingLab;
    l.scenario('idle'); l.seek(.5); l.render();
    let sum = 0, max = 0;
    const a = l.capture('baseline'), b = l.capture('lit'), frame = [46, 32, 41];
    for (let i = 0; i < a.length; i += 4) for (let c = 0; c < 3; c++) {
      // Where the shake leaves the baseline transparent, the page background shows through it.
      const alpha = a[i + 3]! / 255, expected = a[i + c]! * alpha + frame[c]! * (1 - alpha);
      const d = Math.abs(expected - b[i + c]!); sum += d; if (d > max) max = d;
    }
    const glOfficer = Array.from(l.capture('gl', 'mask'));
    return { mean: sum / (a.length / 4 * 3), max, glOfficer };
  });
  // The residual matches the established light-off tolerance: bilinear GL resampling against the Canvas 2D filter.
  expect(report.mean).toBeLessThan(1);
  expect(report.max).toBeLessThan(36);
  const boxerReport = await page.evaluate(() => {
    const l = window.lightingLab;
    l.setLineup({ p1: 'boxer', p2: 'worker' });
    l.scenario('idle'); l.seek(.5); l.render();
    return Array.from(l.capture('gl', 'mask'));
  });
  expect(await page.locator('#lit').getAttribute('data-lineup-p1')).toBe('boxer');
  expect(report.glOfficer).not.toEqual(boxerReport);
  // The officer's mask is a real subset of the arena: neither view is empty.
  for (const pixels of [report.glOfficer, boxerReport]) {
    const lit = pixels.filter((_, i) => i % 4 === 0 && pixels[i]! > 40).length;
    expect(lit).toBeGreaterThan(1000);
  }
  expect(errors).toEqual([]);
});
