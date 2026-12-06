#!/usr/bin/env node
// Deterministic A/B frames of the lighting lab for the research note. Usage from scene-lab:
//   npm run build && node scripts/lighting-lab/capture.mjs --out ../docs/research/lighting-lab/.frames [--port 4421] [--scenarios jabs,worker]
// Serves dist/ itself, steps the lab by ticks (never by real time), renders every scenario under the three
// presets plus a light-only view of the key poses, and writes PNG frames and manifest.json for assemble.py.
import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { durationTicks, STEP } from '../src/lab-common/scenario-script.ts';
import { scenarios } from '../src/lighting-lab/scenarios.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(HERE, '../../dist');
const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const OUT = resolve(option('--out', resolve(HERE, '../../.lighting')));
const PORT = Number(option('--port', 4421));
const FRAMES_PER_SECOND = Number(option('--fps', 20));
const ONLY = option('--scenarios', scenarios.map(s => s.id).join(',')).split(',');
const PRESETS = ['off', 'moderate', 'strong'];
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' };

const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, 'http://x').pathname.replace(/^\/mu-boxer\/?/, '')) || 'lighting-lab.html';
  const file = resolve(DIST, path);
  if (!file.startsWith(DIST) || !existsSync(file)) { response.writeHead(404); response.end(); return; }
  response.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
  response.end(readFileSync(file));
});
await new Promise(resolve => server.listen(PORT, '127.0.0.1', resolve));

const browser = await chromium.launch({ executablePath: existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on('pageerror', error => { console.error('page error', error.message); process.exitCode = 1; });
await page.goto(`http://127.0.0.1:${PORT}/mu-boxer/lighting-lab.html?scenario=idle&light=off`);
await page.waitForFunction(() => document.querySelector('#baseline')?.dataset.ready === 'true', null, { timeout: 120_000 });
const renderer = await page.evaluate(() => { window.lightingLab.pause(); return window.lightingLab.stats().gl.renderer; });
console.log('GPU:', renderer);
const manifest = { renderer, fps: FRAMES_PER_SECOND, presets: PRESETS, scenarios: {} };
await mkdir(OUT, { recursive: true });
/** `debug` renders the raw GL buffer in a diagnostic view; otherwise the lit composite. */
const capture = (tick, preset, debug = null) => page.evaluate(([tick, preset, debug]) => {
  const l = window.lightingLab;
  l.seek(tick / 120);
  l.setLight({ preset });
  const data = debug ? l.capture('gl', debug) : l.capture('lit');
  const canvas = document.createElement('canvas'); canvas.width = 1600; canvas.height = 900;
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data), 1600, 900), 0, 0);
  return canvas.toDataURL('image/png');
}, [tick, preset, debug]);
const save = (dir, name, url) => writeFile(join(dir, name), Buffer.from(url.split(',')[1], 'base64'));

for (const scenario of scenarios.filter(s => ONLY.includes(s.id))) {
  const dir = join(OUT, scenario.id);
  await mkdir(dir, { recursive: true });
  await page.evaluate((id) => window.lightingLab.scenario(id), scenario.id);
  const ticks = durationTicks(scenario), step = Math.max(1, Math.round(120 / FRAMES_PER_SECOND));
  const frames = [];
  for (let tick = 0; tick < ticks; tick += step) frames.push(tick);
  if (frames.at(-1) !== ticks - 1) frames.push(ticks - 1);
  manifest.scenarios[scenario.id] = { label: scenario.label, duration: scenario.duration, step, frames: [], keys: {} };
  for (const [index, tick] of frames.entries()) {
    manifest.scenarios[scenario.id].frames.push({ tick, index, time: tick * STEP });
    for (const preset of PRESETS) await save(dir, `f${String(index).padStart(4, '0')}-${preset}.png`, await capture(tick, preset, null));
  }
  for (const key of scenario.keys) {
    manifest.scenarios[scenario.id].keys[key] = { position: await page.evaluate((key) => { const l = window.lightingLab; l.seek(key / 120); return { player: l.fight().player.x, worker: l.fight().worker.x }; }, key) };
    for (const preset of [...PRESETS, 'light', 'normal']) {
      const name = `k${String(key).padStart(4, '0')}-${preset}.png`;
      manifest.scenarios[scenario.id].keys[key][preset] = name;
      // Diagnostic views keep the strong candidate's light; the normal view ignores light altogether.
      const diagnostic = preset === 'light' || preset === 'normal';
      await save(dir, name, await capture(key, diagnostic ? 'strong' : preset, diagnostic ? preset : null));
    }
  }
  console.log(`${scenario.id}: ${frames.length} frames × ${PRESETS.length}, ${scenario.keys.length} key poses`);
}
await writeFile(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1));
await browser.close();
server.close();
