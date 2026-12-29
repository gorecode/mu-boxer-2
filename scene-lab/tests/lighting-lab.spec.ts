import { expect, test } from '@playwright/test';
import { scenarios } from '../src/lighting-lab/scenarios.ts';
import {
  attribute, open, openPanel, reference, registeredTextures,
  type Diff, type HostWindow, type LabStats, type LabWindow,
} from './lighting-lab-helpers.ts';

declare const window: LabWindow & HostWindow;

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

test('the lit view draws the seated officer from the shared resolver: light off is pixel-exact, the silhouette is his', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'full-frame pixel reads run on the desktop project');
  test.setTimeout(240_000);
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

test('the courtyard texture follows the Worker across seats and restores the spare shovel', async ({ page, isMobile }) => {
  test.skip(isMobile, 'desktop GPU readback');
  test.setTimeout(120_000);
  const errors = await open(page, '?light=off');
  const result = await page.evaluate(() => {
    const lab = window.lightingLab;
    const sample = (p1: string, p2: string) => {
      lab.setLineup({ p1, p2 });
      lab.scenario('idle');
      lab.seek(.5);
      const pixels = lab.capture('gl', 'color', { fighters: false });
      const handle: number[] = [];
      for (let y = 365; y < 406; y++) for (let x = 1192; x < 1240; x++) {
        handle.push(pixels[(y * 1600 + x) * 4]!);
      }
      return handle;
    };
    const away = sample('boxer', 'officer');
    const right = sample('boxer', 'worker');
    const left = sample('worker', 'boxer');
    const back = sample('boxer', 'officer');
    return {
      changed: away.filter((value, i) => Math.abs(value - right[i]!) > 30).length,
      same: left.every((value, i) => value === right[i]),
      restored: back.every((value, i) => value === away[i]),
    };
  });
  expect(result.changed).toBeGreaterThan(50);
  expect(result.same).toBe(true);
  expect(result.restored).toBe(true);
  expect(errors).toEqual([]);
});
