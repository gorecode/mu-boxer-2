// Evidence capture for #493: press 2 CSS px inside the Pause chip's left edge,
// slide ~5 px so the finger ends just outside, and lift. The chip still gets
// the lift through implicit pointer capture, so the base revision paused the
// round from the short slide; the fix requires the lift to hit the chip.
// Same route on the base revision and on the fix, viewports 844×390 and
// 360×800, RU, real Chrome touch.
// Usage: node tests/capture-issue-493.mjs <baseUrl> <outDir>
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4491/mu-boxer/';
const out = process.argv[3] ?? '/tmp/opencode/issue-493/shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

async function openMatch(page, width, height) {
  await page.setViewportSize({ width, height });
  await page.goto(`${base}game.html`);
  await page.locator('#versus').tap();
  await page.locator('#versus-mode-cpu').tap();
  await page.locator('#versus-seat-p1').tap();
  await page.locator('#versus-ready-p1').tap();
  await page.locator('#versus-ready-p2').tap();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 60_000 });
  await page.waitForFunction(() => (document.querySelector('.versus-fight [data-player-action]')?.getAttribute('data-player-action') ?? '') === '', null, { timeout: 15_000 });
}

for (const [width, height] of [[844, 390], [360, 800]]) {
  const tag = `${width}x${height}`;
  const context = await browser.newContext({ locale: 'ru', deviceScaleFactor: 1, hasTouch: true });
  const page = await context.newPage();
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false },
  }));
  const session = await context.newCDPSession(page);
  await openMatch(page, width, height);

  const chip = await page.locator('#pause').boundingBox();
  const y = chip.y + chip.height / 2;
  const inside = { x: chip.x + 2, y };
  const outside = { x: chip.x - 3, y };
  const hits = await page.evaluate(({ inside, outside }) => {
    const element = document.querySelector('#pause');
    return {
      inside: element.contains(document.elementFromPoint(inside.x, inside.y)),
      outside: element.contains(document.elementFromPoint(outside.x, outside.y)),
    };
  }, { inside, outside });

  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...inside, id: 1 }] });
  await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...outside, id: 1 }] });
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(500);
  const phase = await page.locator('#arena').getAttribute('data-phase');
  await page.screenshot({ path: `${out}/a1-${tag}-outside-lift.png` });
  console.log(`${tag}: press hits chip=${hits.inside}, lift hits chip=${hits.outside}, phase after lift=${phase}`);
  await context.close();
}

await browser.close();
console.log(`captures written to ${out}`);
