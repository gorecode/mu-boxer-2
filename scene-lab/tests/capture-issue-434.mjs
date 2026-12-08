// Visual acceptance capture for #434: the approved worker walk A «Ровный шаг».
// Scene B (versus, worker P1): real keys walk forward through the whole approved
// cycle, stop on the stance, reverse mid-step, retreat to the wall, press into the
// opponent, and a walking thrust; then the worker seat P2 shows the mirrored walk.
// Scene A (fight.html, normal fight): the AI worker pursues a retreating boxer and
// backs off an advancing one — the same cycle under the real brain.
// Usage: node tests/capture-issue-434.mjs <baseUrl> <outDir>
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4271/';
const out = process.argv[3] ?? '/tmp/opencode/issue-434/shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const arena = page => page.locator('#arena');
const burst = async (page, prefix, count, interval = 140) => {
  for (let i = 0; i < count; i++) {
    await arena(page).screenshot({ path: `${out}/${prefix}-${String(i).padStart(2, '0')}.png` });
    await page.waitForTimeout(interval);
  }
};

async function versus(seat) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
  }));
  await page.goto(`${base}/game.html`);
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator(`#versus-card-${seat === 'p1' ? 'worker' : 'boxer'}`).click();
  await page.locator('#versus-seat-p2').click();
  await page.locator(`#versus-card-${seat === 'p1' ? 'boxer' : 'worker'}`).click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 20_000 });
  await page.waitForTimeout(900);
  return { context, page };
}

// Scene B1: the worker in the P1 seat walks with real keys.
{
  const { context, page } = await versus('p1');
  await arena(page).screenshot({ path: `${out}/b00-stance.png` });
  // A full approved cycle plus wrap: 376 px at 320 px/s is ~1.2 s; hold for two.
  await page.keyboard.down('KeyD');
  await burst(page, 'b1-fwd', 18, 130);
  // Full stop on the stance.
  await page.keyboard.up('KeyD');
  await page.waitForTimeout(320);
  await arena(page).screenshot({ path: `${out}/b20-stop-stance.png` });
  // Reversal mid-step: the phase rewinds from where the approach stopped.
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(620);
  await page.keyboard.up('KeyD');
  await page.keyboard.down('KeyA');
  await burst(page, 'b2-reverse', 12, 130);
  // Retreat all the way to the arena wall: reverse playback, then the stance.
  await burst(page, 'b3-towall', 10, 150);
  await page.waitForTimeout(700);
  await arena(page).screenshot({ path: `${out}/b40-wall-stance.png` });
  await page.keyboard.up('KeyA');
  await page.waitForTimeout(300);
  // Walk into the opponent: pressed in, the stance holds.
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(2600);
  await arena(page).screenshot({ path: `${out}/b50-pressed-stance.png` });
  await page.waitForTimeout(200);
  await arena(page).screenshot({ path: `${out}/b51-pressed-stance.png` });
  // A walking thrust: double forward + light out of the walk.
  await page.keyboard.up('KeyD');
  await page.waitForTimeout(400);
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(120);
  await page.keyboard.down('KeyJ');
  await page.waitForTimeout(60);
  await page.keyboard.up('KeyJ');
  await page.waitForTimeout(100);
  await page.keyboard.up('KeyD');
  await page.keyboard.down('KeyD');
  await burst(page, 'b6-thrust', 10, 90);
  await page.keyboard.up('KeyD');
  await page.waitForTimeout(1800);
  await context.close();
}

// Scene B2: the worker in the P2 seat — the same cycle mirrored to the left.
// Seat P2 walks on the arrow keys.
{
  const { context, page } = await versus('p2');
  await arena(page).screenshot({ path: `${out}/e00-stance-mirrored.png` });
  await page.keyboard.down('ArrowLeft');
  await burst(page, 'e1-fwd-mirrored', 14, 130);
  await page.keyboard.up('ArrowLeft');
  await page.waitForTimeout(320);
  await arena(page).screenshot({ path: `${out}/e20-stop-stance-mirrored.png` });
  await context.close();
}

// Scene A: the AI worker pursues and backs off in a normal fight.
{
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
  }));
  await page.goto(`${base}/fight.html`);
  await page.waitForFunction(() => document.querySelector('#start')?.textContent === 'НАЧАТЬ БОЙ →', null, { timeout: 30_000 });
  await page.locator('#start').click();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 30_000 });
  await page.waitForTimeout(600);
  // The boxer retreats: the brain walks the worker in.
  await page.keyboard.down('KeyA');
  await burst(page, 'f1-ai-approach', 14, 150);
  // The boxer advances: the brain backs the worker off.
  await page.keyboard.up('KeyA');
  await page.keyboard.down('KeyD');
  await burst(page, 'f2-ai-retreat', 12, 150);
  await page.keyboard.up('KeyD');
  await context.close();
}

await browser.close();
console.log('captures done:', out);
