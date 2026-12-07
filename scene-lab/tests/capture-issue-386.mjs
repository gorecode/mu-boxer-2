// Visual acceptance capture for #386: the approved no-step worker overhead.
// Scene A (fight.html training, 1/4 speed): stance and every phase from the
// training preview operation, then a real release into hit, hitstop, standing
// block, crouch block and a whiff. Scene B (versus, worker seat P1): the real
// KeyM rear-kick command draws the same phases mirrored to the right.
// Usage: node tests/capture-issue-386.mjs <baseUrl> <outDir>
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4271/';
const out = process.argv[3] ?? '/tmp/opencode/issue-386/shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const hp = async page => ({
  player: (await page.locator('#player-hp').textContent())?.trim(),
  worker: (await page.locator('#worker-hp').textContent())?.trim(),
});

// Scene A: the training editor drives the worker (P2, drawn facing left).
{
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${base}/fight.html`);
  await page.waitForFunction(() => document.querySelector('#start')?.textContent === 'НАЧАТЬ БОЙ →', null, { timeout: 30_000 });
  await page.locator('#training-mode').check();
  await page.locator('#training-speed').selectOption('0.25');
  await page.locator('#start').click();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 30_000 });
  await page.waitForTimeout(900);
  const arena = page.locator('#arena');
  await arena.screenshot({ path: `${out}/a0-stance.png` });

  const phases = [[0, 'windup'], [1, 'contact'], [2, 'hold'], [3, 'recovery']];
  for (const [index, name] of phases) {
    await page.locator('#edit-attack').selectOption('overhead');
    await page.locator('#edit-phase').selectOption(String(index));
    await page.locator('#edit-preview').click();
    await arena.screenshot({ path: `${out}/a${index + 1}-${name}-hitboxes.png` });
    await page.locator('#hitboxes').uncheck();
    await arena.screenshot({ path: `${out}/a${index + 1}-${name}.png` });
    await page.locator('#hitboxes').check();
  }

  // The preview operation stages both fighters at its own 300 px preview
  // distance, so every release below connects or blocks by design; the real
  // out-of-range whiff is scene B at the spawn distance.
  await page.locator('#hitboxes').uncheck();
  const before = await hp(page);
  await page.locator('#edit-attack').selectOption('overhead');
  await page.locator('#edit-phase').selectOption('0');
  await page.locator('#edit-preview').click();
  await page.locator('#training-freeze').click();
  const playerHp = page.locator('#player-hp');
  await page.waitForFunction(expected => document.querySelector('#player-hp')?.textContent !== expected, await playerHp.textContent(), { timeout: 8000 });
  await arena.screenshot({ path: `${out}/a6-hit-contact.png` });
  await page.waitForTimeout(120);
  await arena.screenshot({ path: `${out}/a7-hit-hitstop-early.png` });
  await page.waitForTimeout(150);
  await arena.screenshot({ path: `${out}/a8-hit-hitstop-late.png` });
  await page.waitForTimeout(900);
  await arena.screenshot({ path: `${out}/a9-hit-after.png` });
  console.log('hit hp before/after:', JSON.stringify(before), JSON.stringify(await hp(page)));

  // Standing block: hold block through the whole overhead.
  await page.locator('#edit-attack').selectOption('overhead');
  await page.locator('#edit-phase').selectOption('0');
  await page.locator('#edit-preview').click();
  await page.keyboard.down('KeyL');
  await page.locator('#training-freeze').click();
  await page.waitForTimeout(2500);
  await arena.screenshot({ path: `${out}/a10-block-standing.png` });
  console.log('standing block hp:', JSON.stringify(await hp(page)));
  await page.waitForTimeout(1500);
  await arena.screenshot({ path: `${out}/a11-block-standing-after.png` });
  await page.keyboard.up('KeyL');

  // Crouching block does not stop an overhead: the guard is beaten.
  await page.keyboard.down('KeyS');
  await page.keyboard.down('KeyL');
  await page.locator('#edit-attack').selectOption('overhead');
  await page.locator('#edit-phase').selectOption('0');
  await page.locator('#edit-preview').click();
  await page.locator('#training-freeze').click();
  await page.waitForTimeout(2500);
  await arena.screenshot({ path: `${out}/a12-block-crouching.png` });
  console.log('crouch block hp:', JSON.stringify(await hp(page)));
  await page.keyboard.up('KeyS');
  await page.keyboard.up('KeyL');
  await page.waitForTimeout(2500);
  // the finished move leaves the worker standing in the preview staging spot:
  // the stance feet registered in the same canvas position as every phase
  await arena.screenshot({ path: `${out}/a14-stance-after.png` });

  await context.close();
}

// Scene B: versus, the worker in the P1 seat — the real rear-kick key draws the
// same phases mirrored to the right against a standing opponent.
{
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
  }));
  await page.goto(`${base}/game.html`);
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-worker').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 20_000 });
  const arena = page.locator('#arena');
  await page.waitForTimeout(800);
  await arena.screenshot({ path: `${out}/b0-stance-mirrored.png` });
  await page.keyboard.press('KeyM');
  // screenshot pacing (~300 ms each) spreads the burst across the 1220 ms move:
  // windup, contact, hold, recovery and the return to stance
  for (let i = 1; i <= 9; i++) {
    await arena.screenshot({ path: `${out}/b${i}-move.png` });
  }
  await page.waitForTimeout(1500);
  await arena.screenshot({ path: `${out}/b10-stance-return.png` });
  await context.close();
}

await browser.close();
console.log('captures done:', out);
