// Evidence capture for #600: the Officer's approved hit, fall and ground poses
// in a live practice fight (real jab and sweep inputs on the idle dummy), the
// swapped facing through a real CPU hit on the driven Officer, the campaign
// versus KO followed by a fresh round, and the shared DEV viewer states. Real
// Chrome input on this checkout's own preview server (port 4298), RU locale,
// 1366×768. Usage: node tests/capture-issue-600.mjs <baseUrl> <outDir>
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4298/';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-600-'));
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const context = await browser.newContext({ locale: 'ru', deviceScaleFactor: 1, viewport: { width: 1366, height: 768 } });
const page = await context.newPage();
const arena = page.locator('#arena');
const attr = async key => (await arena.getAttribute(`data-${key}`)) ?? '';
const waitAttr = async (key, want, tries = 100) => {
  for (let i = 0; i < tries && await attr(key) !== want; i++) await page.waitForTimeout(100);
  return attr(key);
};
const shot = async name => {
  await page.locator('.arena-shell').screenshot({ path: `${out}/${name}.png` });
  console.log('shot', name, 'pose', await attr('worker-pose'), await attr('player-pose'));
};
// Each setup pick rebuilds the session and closes the pause: reopen it for the next pick.
const openSetup = async () => {
  for (let i = 0; i < 20 && !(await page.locator('#practice-free-setup').isVisible()); i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }
  await page.locator('#practice-free-setup').waitFor({ state: 'visible', timeout: 10_000 });
};
// The exact canvas raster of one moment; the GIF is assembled from these.
const canvasShot = async name => {
  const png = await page.evaluate(() => document.querySelector('#arena').toDataURL('image/png'));
  writeFileSync(`${out}/${name}.png`, Buffer.from(png.split(',')[1], 'base64'));
  console.log('canvas', name, 'ending', await attr('ending'), 'pose', await attr('worker-pose'));
};

await page.goto(`${base}practice.html`, { waitUntil: 'load' });
await page.locator('#arena[data-loaded="true"]').waitFor({ timeout: 60_000 });
await page.locator('#arena[data-phase="fighting"]').waitFor({ timeout: 60_000 });

// Free practice with the driven Worker and the Officer dummy, idle mode.
await page.keyboard.press('Escape');
await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
await waitAttr('practice-mode', 'free');
await page.waitForTimeout(500);
await openSetup();
await page.locator('#practice-free-setup [data-player=worker]').click();
await waitAttr('free-player', 'worker');
await openSetup();
await page.locator('#practice-free-setup [data-dummy=officer]').click();
await waitAttr('free-dummy', 'officer');
await openSetup();
await page.locator('#resume').click();
await page.waitForTimeout(600);
console.log('lineup', await attr('free-player'), 'vs', await attr('free-dummy'), 'phase', await attr('phase'));

// Close the gap, then a real poke: the dummy Officer answers with his own hit cel.
await page.keyboard.down('KeyD');
await page.waitForTimeout(900);
await page.keyboard.up('KeyD');
let hurtPose = '';
for (let i = 0; i < 40 && hurtPose === ''; i++) {
  await page.keyboard.press('KeyJ');
  await page.waitForTimeout(120);
  hurtPose = await attr('worker-pose');
  if (hurtPose !== '14') hurtPose = '';
}
console.log('poke landed, pose', hurtPose);
await shot('01-officer-hit');

// Let the reaction settle back to the idle stance.
for (let i = 0; i < 60 && await attr('worker-pose') !== '0' && await attr('worker-pose') !== '1'; i++) await page.waitForTimeout(100);
console.log('recovered, pose', await attr('worker-pose'));

// A real sweep (the Worker's lead kick): the fall and the grounded hold.
await page.keyboard.press('KeyN');
await waitAttr('worker-pose', '15', 60);
await shot('02-officer-falling');
await waitAttr('worker-pose', '16', 60);
await shot('03-officer-grounded');

// The natural rise returns him to the idle stance.
for (let i = 0; i < 80 && await attr('worker-pose') !== '0' && await attr('worker-pose') !== '1'; i++) await page.waitForTimeout(100);
console.log('after the sweep, pose', await attr('worker-pose'));
await shot('04-officer-recovered');

// The swapped facing: the Officer drives from the left mark facing right, and the
// CPU Worker dummy lands a real hit on him.
await openSetup();
await page.locator('#practice-free-setup [data-player=officer]').click();
await waitAttr('free-player', 'officer');
await openSetup();
await page.locator('#practice-free-setup [data-dummy=worker]').click();
await waitAttr('free-dummy', 'worker');
await openSetup();
await page.locator('#practice-free-setup [data-mode=cpu]').click();
await waitAttr('free-dummy-mode', 'cpu');
await openSetup();
await page.locator('#resume').click();
await page.waitForTimeout(800);
console.log('driven lineup', await attr('free-player'), 'vs', await attr('free-dummy'), 'mode', await attr('free-dummy-mode'));
let drivenHurt = '';
for (let i = 0; i < 600 && drivenHurt === ''; i++) {
  await page.waitForTimeout(100);
  if (await attr('player-pose') === '14') drivenHurt = '14';
}
console.log('driven officer hit, pose', drivenHurt);
await shot('05-swapped-hit');
await openSetup();
await page.locator('#pause-card [data-practice-exit]').click();
await page.waitForTimeout(400);

// The versus KO: the human Boxer takes the round from the CPU Officer, the
// ending plays the approved fall and ground cels, then the fresh round counts in.
await page.goto(`${base}game.html?lang=ru`, { waitUntil: 'load' });
await page.locator('#versus').click();
await page.locator('#versus-select').waitFor({ timeout: 30_000 });
await page.locator('#versus-mode-cpu').click();
await page.waitForTimeout(200);
await page.locator('#versus-seat-p1').click();
await page.waitForTimeout(200);
await page.locator('#versus-ready-p1').click();
await page.waitForTimeout(200);
await page.locator('#versus-card-officer').click();
await page.waitForTimeout(200);
console.log('cpu pick', await page.locator('#versus-select').getAttribute('data-cpu-pick'),
  'p2', await page.locator('#versus-card-officer').getAttribute('data-p2'));
await page.locator('#versus-ready-p2').click();
for (let i = 0; i < 100 && await attr('phase') !== 'countdown'; i++) await page.waitForTimeout(100);
for (let i = 0; i < 100 && await attr('phase') !== 'fighting'; i++) await page.waitForTimeout(100);
await page.locator('#arena').focus();
console.log('versus fighting, lineup', await attr('player-character'), 'vs', await attr('opponent-character'));

// Chase the retreating Officer and jab until the KO ends the round.
let fallFrames = 0;
for (let i = 0; i < 900; i++) {
  const phase = await attr('phase');
  if (phase === 'fighting') {
    const px = Number(await attr('player-x')), wx = Number(await attr('worker-x'));
    const key = wx >= px ? 'KeyD' : 'KeyA';
    await page.keyboard.down(key);
    await page.waitForTimeout(110);
    await page.keyboard.up(key);
    await page.keyboard.press('KeyJ');
    await page.waitForTimeout(170);
    continue;
  }
  if (phase === 'ending') {
    // The ending: chase the stage transitions and sample the fall and landing.
    const ending = await attr('ending');
    if (ending === 'fall' && fallFrames < 8) {
      await canvasShot(`ko-fall-${String(fallFrames + 1).padStart(2, '0')}`);
      fallFrames++;
      await page.waitForTimeout(90);
      continue;
    }
    if (ending === 'ko' && fallFrames < 10) {
      await canvasShot(`ko-fall-${String(fallFrames + 1).padStart(2, '0')}`);
      fallFrames++;
      await page.waitForTimeout(240);
      continue;
    }
    if (ending === 'fade') { await page.waitForTimeout(200); continue; }
    await page.waitForTimeout(100);
    continue;
  }
  break;
}
console.log('fall frames', fallFrames, 'phase', await attr('phase'));
// The fresh round counts in after the fade.
for (let i = 0; i < 100 && await attr('phase') !== 'countdown'; i++) await page.waitForTimeout(100);
await page.waitForTimeout(400);
await shot('06-fresh-round');
console.log('fresh round', await attr('phase'), 'ending cleared:', await attr('ending') === '');

await context.close();

// The shared DEV viewer: the Officer's reaction scenes through the catalog.
for (const [id, name] of [['hurtLight', '07-viewer-hurt-light'], ['hurtHeavy', '08-viewer-hurt-heavy'], ['down', '09-viewer-down'], ['ko', '10-viewer-ko']]) {
  const dev = await browser.newContext({ locale: 'ru', deviceScaleFactor: 1, viewport: { width: 1366, height: 768 } });
  const devPage = await dev.newPage();
  await devPage.goto(`${base}animations.html?char=officer&id=${id}`, { waitUntil: 'load' });
  await devPage.locator('#viewer-canvas[data-loaded="true"]').waitFor({ timeout: 60_000 });
  await devPage.waitForTimeout(600);
  await devPage.screenshot({ path: `${out}/${name}.png` });
  console.log('shot', name);
  await dev.close();
}

await browser.close();
console.log('done');
