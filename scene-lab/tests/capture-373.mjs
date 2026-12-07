// Measurement capture for #373: the versus round clock vs the score pips.
// Usage: node tests/capture-373.mjs <baseUrl> <outDir> <tagPrefix>
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4398/mu-boxer';
const out = process.argv[3] ?? '/tmp/opencode/issue-373';
const prefix = process.argv[4] ?? 'after';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

async function withPage(width, height, locale, fn) {
  const context = await browser.newContext({ viewport: { width, height }, locale, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await fn(page);
  await context.close();
}

async function openVersus(page, locale) {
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
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 20_000 });
}

async function driveP1Win(page) {
  // P1 walks right and jabs until the K.O. (real keyboard input, reduced motion on).
  const ended = () => page.evaluate(() => document.querySelector('#arena')?.getAttribute('data-phase') !== 'fighting');
  for (let burst = 0; burst < 90 && !(await ended()); burst += 1) {
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(500);
    await page.keyboard.up('KeyD');
    for (let jab = 0; jab < 8 && !(await ended()); jab += 1) {
      await page.keyboard.down('KeyJ');
      await page.waitForTimeout(70);
      await page.keyboard.up('KeyJ');
      await page.waitForTimeout(110);
    }
  }
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'countdown', null, { timeout: 30_000 });
}

async function driveP2Win(page) {
  const ended = () => page.evaluate(() => document.querySelector('#arena')?.getAttribute('data-phase') !== 'fighting');
  for (let burst = 0; burst < 90 && !(await ended()); burst += 1) {
    await page.keyboard.down('ArrowLeft');
    await page.waitForTimeout(500);
    await page.keyboard.up('ArrowLeft');
    for (let jab = 0; jab < 8 && !(await ended()); jab += 1) {
      await page.keyboard.down('Digit1');
      await page.waitForTimeout(70);
      await page.keyboard.up('Digit1');
      await page.waitForTimeout(110);
    }
  }
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'countdown', null, { timeout: 30_000 });
}

function overlap(a, b) {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? Math.round(w * h * 10) / 10 : 0;
}

async function report(page, tag, width, height, shot) {
  const data = await page.evaluate(() => {
    const rect = (sel) => {
      const node = document.querySelector(sel);
      if (!node) return null;
      const r = node.getBoundingClientRect();
      return { x: Math.round(r.x * 10) / 10, y: Math.round(r.y * 10) / 10, width: Math.round(r.width * 10) / 10, height: Math.round(r.height * 10) / 10 };
    };
    const pips = [...document.querySelectorAll('.versus-pips i')].map((node, i) => {
      const r = node.getBoundingClientRect();
      return { i, x: Math.round(r.x * 10) / 10, y: Math.round(r.y * 10) / 10, width: Math.round(r.width * 10) / 10, height: Math.round(r.height * 10) / 10 };
    });
    return {
      timer: rect('.round-clock > #timer'),
      clock: rect('.round-clock'),
      pipsPlate: rect('.versus-pips'),
      pips,
      hud: rect('.hud'),
      pause: rect('#pause'),
      p1plate: rect('.player-hud .name-row strong'),
      p2plate: rect('.worker-hud .name-row strong'),
      p1health: rect('.player-hud .health-track'),
      p2health: rect('.worker-hud .health-track'),
      won: [...document.querySelectorAll('.versus-pips i')].map(n => n.dataset.won),
    };
  });
  const p1 = Math.round((data.clock.x + data.clock.width / 2 - (data.pipsPlate.x + data.pipsPlate.width / 2)) * 10) / 10;
  const overlaps = {
    plateMinusClockCenter: p1,
    pipsVsTimer: data.pips.map(p => overlap(p, data.timer)),
    pipsVsPause: data.pips.map(p => overlap(p, data.pause)),
    pipsVsP1plate: data.pips.map(p => overlap(p, data.p1plate)),
    pipsVsP2plate: data.pips.map(p => overlap(p, data.p2plate)),
    pipsVsP1health: data.pips.map(p => overlap(p, data.p1health)),
    pipsVsP2health: data.pips.map(p => overlap(p, data.p2health)),
    pauseVsTimer: overlap(data.pause, data.timer),
  };
  console.log(JSON.stringify({ tag, viewport: `${width}x${height}`, ...data, ...overlaps }));
  if (shot) await page.screenshot({ path: `${out}/${prefix}-${shot}.jpg`, quality: 80, type: 'jpeg' });
}

// Geometry matrix, opening round 0:0.
for (const [width, height, locale] of [[320, 568, 'ru-RU'], [390, 844, 'ru-RU'], [768, 1024, 'ru-RU'], [844, 390, 'ru-RU'], [1366, 768, 'ru-RU'], [1920, 1080, 'ru-RU'], [320, 568, 'en-US'], [1366, 768, 'en-US']]) {
  await withPage(width, height, locale, async (page) => {
    await openVersus(page, locale.slice(0, 2));
    const tag = `${width}x${height}-${locale.slice(0, 2)}`;
    await report(page, tag, width, height, `${width}x${height}-${locale.slice(0, 2)}`);
  });
}

// Real round outcomes: 1:0 and 0:1 frames at the issue viewport, RU.
await withPage(320, 568, 'ru-RU', async (page) => {
  await openVersus(page, 'ru');
  await driveP1Win(page);
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 30_000 });
  await report(page, '320x568-ru-score-1-0', 320, 568, '320x568-ru-score-1-0');
});
await withPage(320, 568, 'ru-RU', async (page) => {
  await openVersus(page, 'ru');
  await driveP2Win(page);
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 30_000 });
  await report(page, '320x568-ru-score-0-1', 320, 568, '320x568-ru-score-0-1');
});
await browser.close();
