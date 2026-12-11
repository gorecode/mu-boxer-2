// Screenshot capture for #572: the versus HUD ammo rows for shot-capable seats.
// Usage: node tests/capture-572.mjs <baseUrl> <outDir> <tagPrefix>
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4297/mu-boxer';
const out = process.argv[3] ?? '/tmp/opencode/issue-572/after';
const prefix = process.argv[4] ?? 'after';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

async function withPage(width, height, locale, fn) {
  const context = await browser.newContext({ viewport: { width, height }, locale, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await fn(page);
  await context.close();
}

async function openVersus(page, locale, p1, p2) {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale, soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
  }));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${base}/game.html`);
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator(`#versus-card-${p1}`).click();
  await page.locator('#versus-seat-p2').click();
  await page.locator(`#versus-card-${p2}`).click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 20_000 });
  await page.waitForTimeout(400);
}

async function shot(page, name) {
  await page.screenshot({ path: `${out}/${prefix}-${name}.png` });
}

// The Officer mirror at every compounding layout size, RU and EN.
for (const locale of ['ru', 'en']) {
  await withPage(1366, 768, locale, async page => {
    await openVersus(page, locale, 'officer', 'officer');
    await shot(page, `officer-mirror-1366x768-${locale}`);
  });
  await withPage(1920, 1080, locale, async page => {
    await openVersus(page, locale, 'officer', 'officer');
    await shot(page, `officer-mirror-1920x1080-${locale}`);
  });
  await withPage(768, 1024, locale, async page => {
    await openVersus(page, locale, 'officer', 'officer');
    await shot(page, `officer-mirror-768x1024-${locale}`);
  });
  await withPage(390, 844, locale, async page => {
    await openVersus(page, locale, 'officer', 'officer');
    await shot(page, `officer-mirror-390x844-${locale}`);
  });
  await withPage(844, 390, locale, async page => {
    await openVersus(page, locale, 'officer', 'officer');
    await shot(page, `officer-mirror-844x390-${locale}`);
  });
}

// The story pair keeps both rows hidden.
await withPage(1366, 768, 'ru', async page => {
  await openVersus(page, 'ru', 'worker', 'boxer');
  await shot(page, 'worker-boxer-1366x768-ru');
});

// A spent magazine keeps the row visible in the empty state.
await withPage(1366, 768, 'ru', async page => {
  await openVersus(page, 'ru', 'officer', 'officer');
  // P1 backs out of the shot band, then drains the whole magazine on misses.
  for (let i = 0; i < 4; i++) {
    await page.keyboard.down('KeyA');
    await page.waitForTimeout(300);
    await page.keyboard.up('KeyA');
  }
  for (let fired = 0; fired < 6; fired++) {
    await page.keyboard.down('KeyA');
    await page.waitForTimeout(80);
    await page.keyboard.up('KeyA');
    await page.keyboard.down('KeyD');
    await page.keyboard.down('KeyJ');
    await page.waitForTimeout(120);
    await page.keyboard.up('KeyD');
    await page.keyboard.up('KeyJ');
    await page.waitForTimeout(900);
  }
  const ammo = await page.evaluate(() => document.getElementById('player-ammo-value')?.textContent);
  console.log(`drained player ammo: ${ammo}`);
  await shot(page, 'officer-empty-1366x768-ru');
});

await browser.close();
console.log(`captured to ${out}`);
