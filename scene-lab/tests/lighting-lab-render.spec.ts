import { expect, test } from '@playwright/test';
import { arenaSurface } from '../src/lighting-lab/world.ts';
import { resolveLights, shade } from '../src/lighting-lab/lights.ts';
import { STEP } from '../src/lab-common/scenario-script.ts';
import {
  attribute, firstContact, hostUrl, open, openPanel, registeredTextures, uniformLight,
  type HostWindow, type LabWindow,
} from './lighting-lab-helpers.ts';

declare const window: LabWindow & HostWindow;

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
