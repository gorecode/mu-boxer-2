#!/usr/bin/env node
// Deterministic A/B frames of the getup lab for the research note. Usage from scene-lab:
//   npm run build && node scripts/getup-lab/capture.mjs --out .getup/frames [--port 4293] [--scenarios wake,meaty,ai,wall]
// Serves dist/ itself, steps the lab by ticks (never by real time), seeks every frame of the listed scenarios and
// writes both panes (baseline above, delayed getup below) plus the state badges as PNG frames and manifest.json
// for assemble.py. The left pane is the normal getup under the rule unless --approved is given.
import { chromium } from '@playwright/test';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STEP, scenarios } from '../../src/getup-lab/scenarios.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(HERE, '../../dist');
const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const OUT = resolve(option('--out', resolve(HERE, '../../.getup/frames')));
const PORT = Number(option('--port', 4293));
const FRAMES_PER_SECOND = Number(option('--fps', 20));
const ONLY = option('--scenarios', scenarios.map(s => s.id).join(',')).split(',');
const APPROVED = args.includes('--approved');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' };

const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, 'http://x').pathname.replace(/^\/mu-boxer\/?/, '')) || 'getup-lab.html';
  const file = resolve(DIST, path);
  if (!file.startsWith(DIST) || !existsSync(file)) { response.writeHead(404); response.end(); return; }
  response.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
  response.end(readFileSync(file));
});
await new Promise(resolve => server.listen(PORT, '127.0.0.1', resolve));

const browser = await chromium.launch({ executablePath: existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1700, height: 1100 } });
page.on('pageerror', error => { console.error('page error', error.message); process.exitCode = 1; });
await page.goto(`http://127.0.0.1:${PORT}/mu-boxer/getup-lab.html?scenario=${ONLY[0]}`);
await page.waitForFunction(() => document.querySelector('#experiment')?.dataset.ready === 'true', null, { timeout: 120_000 });
await page.evaluate(approved => { window.getupLab.pause(); if (approved) document.querySelector('#approved').click(); }, APPROVED);
await mkdir(OUT, { recursive: true });
const manifest = { fps: FRAMES_PER_SECOND, step: Math.max(1, Math.round(120 / FRAMES_PER_SECOND)), approved: APPROVED, scenarios: {} };
const save = (dir, name, url) => writeFile(join(dir, name), Buffer.from(url.split(',')[1], 'base64'));

for (const scenario of scenarios.filter(s => ONLY.includes(s.id))) {
  const dir = join(OUT, scenario.id);
  await mkdir(dir, { recursive: true });
  await page.evaluate(id => window.getupLab.scenario(id), scenario.id);
  await page.evaluate(() => window.getupLab.pause());
  const ticks = Math.round(scenario.duration / STEP), step = manifest.step;
  const frames = [];
  for (let tick = 0; tick < ticks; tick += step) frames.push(tick);
  if (frames.at(-1) !== ticks - 1) frames.push(ticks - 1);
  manifest.scenarios[scenario.id] = { label: scenario.label, note: scenario.note, duration: scenario.duration, frames: [] };
  for (const [index, tick] of frames.entries()) {
    const info = await page.evaluate(tick => {
      window.getupLab.seek(tick);
      const read = id => {
        const d = document.getElementById(id).dataset;
        return { badge: document.querySelector(`[data-state][for=${id}]`).textContent, summary: document.querySelector(`[data-state][for=${id}]`).closest('.view').querySelector('[data-summary]').textContent,
          playerX: Number(d.playerX), playerY: Number(d.playerY), workerX: Number(d.workerX), hits: d.hits, blocks: d.blocks, whiffs: d.whiffs, answer: d.answer, state: d.playerState, reaction: d.playerReaction };
      };
      return { baseline: read('baseline'), experiment: read('experiment'), images: window.getupLab.capture() };
    }, tick);
    manifest.scenarios[scenario.id].frames.push({ tick, index, time: Number((tick * STEP).toFixed(4)), baseline: info.baseline, experiment: info.experiment });
    await save(dir, `f${String(index).padStart(4, '0')}-baseline.png`, info.images[0]);
    await save(dir, `f${String(index).padStart(4, '0')}-experiment.png`, info.images[1]);
  }
  console.log(`${scenario.id}: ${frames.length} frames × 2 panes`);
}
await writeFile(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1));
await browser.close();
server.close();
