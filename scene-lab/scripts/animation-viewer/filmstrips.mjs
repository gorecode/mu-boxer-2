#!/usr/bin/env node
// Filmstrips of the animation viewer scenarios for visual review.
// Usage from scene-lab against a running preview build:
//   node scripts/animation-viewer/filmstrips.mjs [--port 4531] [--out public/previews/animation-viewer]
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, '../..', 'public/previews/animation-viewer');
const port = process.argv.includes('--port') ? process.argv[process.argv.indexOf('--port') + 1] : 4531;
const base = `http://127.0.0.1:${port}/mu-boxer/animations.html`;
const FRAMES = 8;

const CASES = [
  ['boxer-jab-hit', 'Боксёр: джеб, попадание', 'char=boxer&id=jab&out=hit'],
  ['boxer-cross-hit', 'Боксёр: второй лёгкий, попадание', 'char=boxer&id=cross&out=hit'],
  ['boxer-heavy-left', 'Боксёр: тяжёлый левой, попадание', 'char=boxer&id=heavy-left&out=hit'],
  ['boxer-heavy-right', 'Боксёр: тяжёлый правой, попадание', 'char=boxer&id=heavy-right&out=hit'],
  ['boxer-walk', 'Боксёр: ходьба вперёд', 'char=boxer&id=walkFwd'],
  ['boxer-ram-hit', 'Боксёр: таран, попадание', 'char=boxer&id=ram&out=hit'],
  ['boxer-ram-whiff', 'Боксёр: таран, промах', 'char=boxer&id=ram&out=whiff'],
  ['boxer-counter-hit', 'Боксёр: подшаг → двойка, попадание', 'char=boxer&id=counter&out=hit'],
  ['boxer-rising-hit', 'Боксёр: апперкот с подскоком, попадание', 'char=boxer&id=rising&out=hit'],
  ['worker-poke-hit', 'Рабочий: тычок, попадание', 'char=worker&id=poke&out=hit'],
  ['worker-sweep-hit', 'Рабочий: подсечка, попадание', 'char=worker&id=sweep&out=hit'],
  ['worker-overhead-hit', 'Рабочий: сверху, попадание', 'char=worker&id=overhead&out=hit'],
  ['worker-thrust-whiff', 'Рабочий: дальний выпад, промах', 'char=worker&id=thrust&out=whiff'],
  ['worker-spin-hit', 'Рабочий: вертушка, попадание', 'char=worker&id=spin&out=hit'],
  ['worker-shove-hit', 'Рабочий: отбой древком, попадание', 'char=worker&id=shove&out=hit'],
  ['worker-lowHigh-block', 'Рабочий: подсечка → сверху, блок', 'char=worker&id=lowHigh&out=block'],
];

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--force-color-profile=srgb'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
await mkdir(OUT, { recursive: true });
for (const [name, title, query] of CASES) {
  await page.goto(`${base}?${query}`);
  await page.locator('#viewer-canvas').evaluate(node => new Promise(resolvePromise => {
    const check = () => node.dataset.loaded === 'true' ? resolvePromise() : setTimeout(check, 100);
    check();
  }));
  await page.locator('#viewer-play').click();
  const data = await page.evaluate(async ({ title, frames }) => {
    const canvas = document.getElementById('viewer-canvas');
    const range = document.getElementById('viewer-range');
    const total = Number(canvas.dataset.total);
    const width = 320, height = 180, label = 34;
    const strip = document.createElement('canvas');
    strip.width = width * frames; strip.height = height + label;
    const context = strip.getContext('2d');
    context.fillStyle = '#141115';
    context.fillRect(0, 0, strip.width, strip.height);
    context.font = 'bold 15px Arial';
    context.fillStyle = '#f1d6bc';
    context.fillText(`${title}`, 6, 23);
    for (let index = 0; index < frames; index++) {
      const step = Math.round(total * index / (frames - 1));
      range.value = String(step);
      range.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(resolvePromise => {
        const check = () => Number(canvas.dataset.step) === step ? resolvePromise() : requestAnimationFrame(check);
        check();
      });
      context.drawImage(canvas, 0, 0, 1600, 900, index * width, label, width, height);
      context.fillStyle = '#d39072';
      context.fillText(`${(step / 120).toFixed(2)}с · ${canvas.dataset.phase} · ${canvas.dataset.sprite}`, index * width + 4, strip.height - 6);
    }
    return strip.toDataURL('image/png');
  }, { title, frames: FRAMES });
  await writeFile(join(OUT, `${name}.png`), Buffer.from(data.split(',')[1], 'base64'));
  console.log('saved', name);
}
await browser.close();
