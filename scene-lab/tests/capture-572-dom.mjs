// DOM-state dump for #572 evidence: the ammo row before vs after the fix.
// Usage: node tests/capture-572-dom.mjs <baseUrl> <tagPrefix>
import { chromium } from '@playwright/test';

const base = process.argv[2] ?? 'http://127.0.0.1:4297/mu-boxer';
const prefix = process.argv[3] ?? 'after';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
  version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
}));
await page.goto(`${base}/game.html`);
await page.locator('#versus').click();
await page.locator('#versus-mode-two').click();
await page.locator('#versus-seat-p1').click();
await page.locator('#versus-card-officer').click();
await page.locator('#versus-seat-p2').click();
await page.locator('#versus-card-officer').click();
await page.locator('#versus-ready-p1').click();
await page.locator('#versus-ready-p2').click();
await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 20_000 });

const dump = label => page.evaluate(label2 => {
  const row = document.getElementById('player-ammo');
  const value = document.getElementById('player-ammo-value');
  const workerRow = document.getElementById('worker-ammo');
  const workerValue = document.getElementById('worker-ammo-value');
  return {
    label: label2,
    fresh: {
      playerHidden: row?.hidden, playerText: value?.textContent,
      workerHidden: workerRow?.hidden, workerText: workerValue?.textContent,
      playerAmmoDataset: document.getElementById('arena')?.getAttribute('data-player-ammo'),
      workerAmmoDataset: document.getElementById('arena')?.getAttribute('data-worker-ammo'),
    },
  };
}, label);

const fresh = await dump(`${prefix}: fresh round`);
// Drain P1's magazine on out-of-band misses.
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
const drained = await page.evaluate(prefix2 => {
  const row = document.getElementById('player-ammo');
  return {
    label: `${prefix2}: after 6 releases`,
    playerHidden: row?.hidden,
    playerText: document.getElementById('player-ammo-value')?.textContent,
    emptyClass: row?.parentElement?.classList.contains('empty-ammo'),
    playerAmmoDataset: document.getElementById('arena')?.getAttribute('data-player-ammo'),
    workerAmmoDataset: document.getElementById('arena')?.getAttribute('data-worker-ammo'),
    workerHp: document.getElementById('worker-hp')?.textContent,
  };
}, prefix);
console.log(JSON.stringify({ fresh, drained }, null, 2));
await browser.close();
