// Measurement capture for #355: the versus pause chip vs the P2 HUD plate and
// HP bar. DOM rects of #pause and the seat HUD boxes at the issue viewports,
// plus full-viewport screenshots (RU/EN, mixed lineup, pause open, 200% zoom).
// Usage: node tests/capture-issue-355.mjs <baseUrl> <outDir>
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4271/mu-boxer';
const out = process.argv[3] ?? '/tmp/opencode/issue-355';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

async function withPage(width, height, locale, fn) {
  const context = await browser.newContext({ viewport: { width, height }, locale, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await fn(page);
  await context.close();
}

async function openVersus(page, locale, p2card = 'boxer') {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale, soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
  }));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${base}/game.html`);
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator(`#versus-card-${p2card}`).click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 20_000 });
}

function overlap(a, b) {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? Math.round(w * h * 10) / 10 : 0;
}

async function report(page, tag, width, height) {
  const rects = await page.evaluate(() => {
    const rect = (sel) => {
      const node = document.querySelector(sel);
      if (!node) return null;
      const r = node.getBoundingClientRect();
      return { x: Math.round(r.x * 10) / 10, y: Math.round(r.y * 10) / 10, width: Math.round(r.width * 10) / 10, height: Math.round(r.height * 10) / 10 };
    };
    return {
      pause: rect('#pause'),
      p2box: rect('.worker-hud'),
      p2plate: rect('.worker-hud .name-row strong'),
      p2health: rect('.worker-hud .health-track'),
      p1box: rect('.player-hud'),
      clock: rect('.round-clock'),
    };
  });
  console.log(JSON.stringify({
    tag, viewport: `${width}x${height}`,
    pauseVsP2box: rects.pause && rects.p2box ? overlap(rects.pause, rects.p2box) : null,
    pauseVsP2plate: rects.pause && rects.p2plate ? overlap(rects.pause, rects.p2plate) : null,
    pauseVsP2health: rects.pause && rects.p2health ? overlap(rects.pause, rects.p2health) : null,
    pauseVsP1box: rects.pause && rects.p1box ? overlap(rects.pause, rects.p1box) : null,
    pauseVsClock: rects.pause && rects.clock ? overlap(rects.pause, rects.clock) : null,
    pauseSize: rects.pause ? `${rects.pause.width}x${rects.pause.height}` : null,
  }));
}

// The issue viewports, RU, identical Boxer lineup.
for (const [width, height] of [[320, 568], [390, 844], [844, 390], [1366, 768]]) {
  await withPage(width, height, 'ru-RU', async (page) => {
    await openVersus(page, 'ru');
    await report(page, 'identical-ru', width, height);
    await page.screenshot({ path: `${out}/fight-${width}x${height}-ru.jpg`, quality: 80, type: 'jpeg' });
    if (width === 320) {
      await page.locator('#pause').click();
      await page.waitForFunction(() => !document.querySelector('#pause-card')?.hidden);
      await page.screenshot({ path: `${out}/pause-${width}x${height}-ru.jpg`, quality: 80, type: 'jpeg' });
      await page.locator('#resume').click();
      await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting');
    }
  });
}

// EN lineups and a mixed lineup.
for (const [width, height, locale, p2] of [[320, 568, 'en-US', 'boxer'], [844, 390, 'en-US', 'boxer'], [320, 568, 'ru-RU', 'worker'], [390, 844, 'en-US', 'worker']]) {
  await withPage(width, height, locale, async (page) => {
    await openVersus(page, locale.startsWith('en') ? 'en' : 'ru', p2);
    await report(page, `${locale.startsWith('en') ? 'en' : 'ru'}-${p2 === p2 ? 'mixed' : 'mixed'}`, width, height);
    await page.screenshot({ path: `${out}/fight-${width}x${height}-${locale.startsWith('en') ? 'en' : 'ru'}-${p2}.jpg`, quality: 80, type: 'jpeg' });
  });
}

// 200% page zoom: the chip keeps its own slot and stays on screen.
for (const [width, height] of [[320, 568], [1366, 768]]) {
  await withPage(width, height, 'ru-RU', async (page) => {
    await openVersus(page, 'ru');
    await page.evaluate(() => { document.body.style.zoom = '2'; });
    await page.waitForTimeout(150);
    await report(page, 'zoom200', width, height);
    await page.screenshot({ path: `${out}/fight-${width}x${height}-ru-zoom200.jpg`, quality: 80, type: 'jpeg' });
  });
}

await browser.close();
