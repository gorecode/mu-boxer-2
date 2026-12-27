// Evidence capture for #677: the Officer's short low crouch punch on the real
// Canvas of the versus host and the free-practice host. Real keyboard keys on
// this checkout's own preview server with the fake clock frozen; RU locale,
// 1366x768, full raster. The clip records the uninterrupted punch from both
// facings; phase shots name the crouch, the contact, the held and released
// crouch, the low guard, the standing guard the low line passes, the whiff, the
// plain lights before and after the punch, and the practice seat. A JSON ledger
// keeps the observed action, pose ladder, reaction and health.
// Usage: node tests/capture-issue-677.mjs <baseUrl> <outDir> [framesDir]
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4777/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-677-'));
const framesRoot = process.argv[4] ?? '/tmp/opencode/issue-677-frames';
mkdirSync(out, { recursive: true });
mkdirSync(framesRoot, { recursive: true });
const settings = JSON.stringify({
  version: 1, locale: 'ru', soundEnabled: false, difficulty: 'warmup',
  dev: { showHitboxes: false, combatCameraEnabled: false },
});
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const context = await browser.newContext({ locale: 'ru', viewport: { width: 1366, height: 768 } });
const page = await context.newPage();
page.on('pageerror', error => console.log('PAGEERROR', error.message));
const arena = page.locator('#arena');
const attr = async key => (await arena.getAttribute(`data-${key}`)) ?? '';
const num = async key => Number(await attr(key));
const hp = async seat => Number((await page.locator(`#${seat}-hp`).textContent())?.split('/')[0]?.trim());
const gap = async () => (await num('worker-x')) - (await num('player-x'));
const ledger = { whiff: null, closeWhiff: null, hit: null, plainLight: null, released: null, lowGuard: null, standingGuard: null, p2: null, practice: null };

const sleep = ms => page.clock.runFor(ms);

async function shot(name) {
  const png = await arena.evaluate(canvas => canvas.toDataURL('image/png'));
  writeFileSync(`${out}/${name}.png`, Buffer.from(png.split(',')[1], 'base64'));
  console.log('captured', name, 'player', await attr('player-action'), await attr('player-pose'), 'worker hp', await hp('worker'));
}

async function frameClip(dir, index) {
  const png = await arena.evaluate(canvas => canvas.toDataURL('image/png'));
  writeFileSync(`${framesRoot}/${dir}/frame-${String(index).padStart(3, '0')}.png`, Buffer.from(png.split(',')[1], 'base64'));
}

async function tapKey(code) {
  await page.keyboard.down(code);
  await sleep(40);
  await page.keyboard.up(code);
  await sleep(40);
}

async function waitFor(seat, key, value, limit = 160) {
  for (let i = 0; i < limit; i++) {
    if ((await attr(`${seat}-${key}`)) === value) return;
    await sleep(10);
  }
  throw new Error(`${seat} never reached ${key}=${value}; action ${await attr(`${seat}-action`)} pose ${await attr(`${seat}-pose`)}`);
}

async function finishAction(seat) {
  for (let i = 0; i < 100 && (await attr(`${seat}-action`)) !== ''; i++) await sleep(20);
  if ((await attr(`${seat}-action`)) !== '') throw new Error(`${seat} action never finished`);
}

/** Collects one named action's distinct drawings from its own start. */
async function collectActionPoses(seat, action, onPose) {
  const poses = [];
  for (let i = 0; i < 160; i++) {
    const current = await attr(`${seat}-action`);
    if (current === action) {
      const pose = Number(await attr(`${seat}-pose`));
      if (pose !== poses.at(-1)) {
        poses.push(pose);
        if (onPose) await onPose(pose);
      }
    } else if (poses.length) break;
    await sleep(10);
  }
  return poses;
}

async function closeToRange(target = 260) {
  for (let i = 0; i < 80 && (await gap()) > target; i++) {
    await page.keyboard.down('KeyD');
    await sleep(80);
    await page.keyboard.up('KeyD');
  }
  await sleep(120);
  if ((await gap()) > target + 2) throw new Error(`P1 never walked inside the punch band: gap ${await gap()}`);
}

async function openMirror() {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await page.clock.install({ time: new Date('2026-12-13T09:00:00Z') });
  await page.goto(`${base}/game.html?renderScale=1&lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-13T10:00:00Z'));
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-officer').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-officer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  for (let i = 0; i < 100 && (await attr('phase')) !== 'countdown'; i++) await sleep(100);
  await sleep(3600);
  await arena.focus();
}

/** The uninterrupted punch from one seat's real keys, framed every ~14 ms. */
async function capturePunch(dir, downKey, lightKey, target) {
  mkdirSync(`${framesRoot}/${dir}`, { recursive: true });
  await closeToRange();
  const attacker = target === 'worker' ? 'player' : 'worker';
  const before = await hp(target);
  const beforeX = await num(`${attacker}-x`);
  await page.keyboard.down(downKey);
  await sleep(120);
  await waitFor(attacker, 'pose', '11');
  await shot(`versus-${dir}-crouch`);
  let index = 0;
  const frames = async count => {
    for (let i = 0; i < count; i++) {
      await sleep(14);
      await frameClip(dir, index++);
    }
  };
  await frameClip(dir, index++);
  await page.keyboard.down(lightKey);
  await frames(2);
  await page.keyboard.up(lightKey);
  await frames(24);
  await page.keyboard.up(downKey);
  await frames(8);
  const releasePose = await attr(`${attacker}-pose`);
  await page.clock.runFor(120);
  await shot(`versus-${dir}-after`);
  return { frames: index, before, after: await hp(target), beforeX, releasePose };
}

await openMirror();

// Opening whiff: the mirror opens outside the Officer's punch reach.
const openingHp = await hp('worker');
await page.keyboard.down('KeyS');
await sleep(120);
await page.keyboard.down('KeyJ');
await sleep(30);
await waitFor('player', 'action', 'officerCrouchPunch');
await page.keyboard.up('KeyJ');
await page.clock.runFor(60);
await shot('versus-p1-whiff');
await finishAction('player');
ledger.whiff = { before: openingHp, after: await hp('worker') };
await page.keyboard.up('KeyS');
await sleep(120);

// A close whiff: walk to just outside the punch's active shape. The mirrored
// officer's own stance reaches 166.9 px toward the attacker, so the fist
// overlaps it from 463 px; ~475 keeps the fist in the air.
for (let i = 0; i < 200 && (await gap()) > 478; i++) {
  await page.keyboard.down('KeyD');
  await sleep(30);
  await page.keyboard.up('KeyD');
}
await sleep(120);
const closeWhiffGap = await gap();
if (closeWhiffGap <= 463) throw new Error(`the close whiff is inside the punch overlap: gap ${closeWhiffGap}`);
await page.keyboard.down('KeyS');
await sleep(120);
const closeWhiffHp = await hp('worker');
await page.keyboard.down('KeyJ');
await sleep(30);
await waitFor('player', 'action', 'officerCrouchPunch');
await page.keyboard.up('KeyJ');
await sleep(60);
await shot('versus-p1-close-whiff');
await finishAction('player');
ledger.closeWhiff = { gap: closeWhiffGap, before: closeWhiffHp, after: await hp('worker') };
await page.keyboard.up('KeyS');
await sleep(120);

// A landed punch with down held through the retract and the returned crouch.
await closeToRange();
const hitHp = await hp('worker');
const hitX = await num('player-x');
await page.keyboard.down('KeyS');
await sleep(120);
await page.keyboard.down('KeyJ');
let shotPrepare = false;
const poses = await collectActionPoses('player', 'officerCrouchPunch', async pose => {
  if (pose === 0 && !shotPrepare) { shotPrepare = true; await shot('versus-p1-prepare'); }
  if (pose === 1) await shot('versus-p1-contact');
});
await page.keyboard.up('KeyJ');
const heldPose = await attr('player-pose');
await finishAction('player');
ledger.hit = {
  before: hitHp, after: await hp('worker'), beforeX: hitX, afterX: await num('player-x'),
  reaction: await attr('worker-reaction'), y: await num('worker-y'), poses, heldPose,
};
// The held crouch resumes after recovery.
if ((await attr('player-pose')) !== '11') throw new Error(`the held crouch did not resume: ${await attr('player-pose')}`);
await page.keyboard.up('KeyS');
await sleep(120);

// Plain Light before and after: the standing alternation must not advance.
await tapKey('KeyJ');
await waitFor('player', 'action', 'lightLeft');
await finishAction('player');
const beforeLight = 'lightLeft';
await closeToRange();
await page.keyboard.down('KeyS');
await sleep(120);
await page.keyboard.down('KeyJ');
await collectActionPoses('player', 'officerCrouchPunch');
await page.keyboard.up('KeyJ');
await finishAction('player');
await page.keyboard.up('KeyS');
await sleep(120);
await tapKey('KeyJ');
await waitFor('player', 'action', 'lightRight');
await finishAction('player');
ledger.plainLight = { before: beforeLight, after: 'lightRight', advancedOnlyOnce: true };

// Releasing down inside the punch still plays the retract and returns to idle.
await closeToRange();
await page.keyboard.down('KeyS');
await sleep(120);
await page.keyboard.down('KeyJ');
await sleep(20);
await page.keyboard.up('KeyS');
const releasedPoses = await collectActionPoses('player', 'officerCrouchPunch');
await page.keyboard.up('KeyJ');
await finishAction('player');
await shot('versus-p1-released');
if (!['0', '1'].includes(await attr('player-pose'))) throw new Error(`the released crouch did not return to idle: ${await attr('player-pose')}`);
ledger.released = { poses: releasedPoses, finalPose: await attr('player-pose') };

// A real held low guard stops the low punch without health damage.
await closeToRange();
await page.keyboard.down('Numpad5');
await page.keyboard.down('ArrowDown');
await sleep(120);
await page.keyboard.down('KeyS');
await sleep(120);
const guardedHp = await hp('worker');
await tapKey('KeyJ');
await waitFor('player', 'action', 'officerCrouchPunch');
await sleep(40);
await shot('versus-p1-low-guard');
await finishAction('player');
ledger.lowGuard = { before: guardedHp, after: await hp('worker'), blocking: await attr('worker-blocking') };
await page.keyboard.up('ArrowDown');
await page.keyboard.up('Numpad5');
await page.keyboard.up('KeyS');
await sleep(120);

// A standing guard stops highs only: the low line passes it and still takes 11.
await closeToRange();
await page.keyboard.down('Numpad5');
await sleep(120);
await page.keyboard.down('KeyS');
await sleep(120);
const standingHp = await hp('worker');
await tapKey('KeyJ');
await waitFor('player', 'action', 'officerCrouchPunch');
await sleep(40);
await shot('versus-p1-standing-guard');
await finishAction('player');
ledger.standingGuard = { before: standingHp, after: await hp('worker'), blocking: await attr('worker-blocking') };
await page.keyboard.up('Numpad5');
await page.keyboard.up('KeyS');
await sleep(120);

// The mirrored left-facing seat.
await closeToRange();
const p2Hp = await hp('player');
const p2X = await num('worker-x');
await page.keyboard.down('ArrowDown');
await sleep(120);
await page.keyboard.down('Numpad7');
const p2Poses = await collectActionPoses('worker', 'officerCrouchPunch', async pose => {
  if (pose === 1) await shot('versus-p2-contact');
});
await page.keyboard.up('Numpad7');
await finishAction('worker');
ledger.p2 = {
  before: p2Hp, after: await hp('player'), beforeX: p2X, afterX: await num('worker-x'),
  reaction: await attr('player-reaction'), poses: p2Poses,
};
await page.keyboard.up('ArrowDown');
await sleep(120);

// The clip from both facings, captured last so the earlier shots stay untouched.
const p1Clip = await capturePunch('p1', 'KeyS', 'KeyJ', 'worker');
await page.clock.runFor(200);
const p2Clip = await capturePunch('p2', 'ArrowDown', 'Numpad7', 'player');

// The Officer free-practice seat: the same real keys and the guide row.
const practice = await context.newPage();
practice.on('pageerror', error => console.log('PAGEERROR', error.message));
await practice.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
await practice.clock.install({ time: new Date('2026-12-13T09:00:00Z') });
await practice.goto(`${base}/practice.html?lang=ru`);
const practiceArena = practice.locator('#arena');
const practiceAttr = async key => (await practiceArena.getAttribute(`data-${key}`)) ?? '';
for (let i = 0; i < 400 && (await practiceAttr('phase')) !== 'fighting'; i++) await practice.clock.runFor(20);
await practice.clock.pauseAt(new Date('2026-12-13T10:00:00Z'));
await practice.keyboard.press('Escape');
await practice.locator('#practice-pause-picker button[data-practice-mode=free]').click();
for (let i = 0; i < 200 && (await practiceAttr('practice-mode')) !== 'free'; i++) await practice.clock.runFor(20);
await practice.keyboard.press('Escape');
await practice.locator('#practice-free-setup button[data-player=officer]').click();
for (let i = 0; i < 200 && (await practiceAttr('free-player')) !== 'officer'; i++) await practice.clock.runFor(20);
await practice.keyboard.press('Escape');
await practice.locator('#practice-free-guide').click();
await practice.locator('#practice-free-guide-list').screenshot({ path: `${out}/practice-guide.png` });
await practice.locator('#resume').click();
await practice.clock.runFor(120);
const practiceGap = async () => Number(await practiceAttr('worker-x')) - Number(await practiceAttr('player-x'));
for (let i = 0; i < 100 && (await practiceGap()) > 260; i++) {
  await practice.keyboard.down('KeyD');
  await practice.clock.runFor(80);
  await practice.keyboard.up('KeyD');
}
await practice.clock.runFor(120);
await practice.keyboard.down('KeyS');
await practice.clock.runFor(120);
await practice.keyboard.down('KeyJ');
for (let i = 0; i < 100 && (await practiceAttr('player-pose')) !== '1'; i++) await practice.clock.runFor(4);
const practicePng = await practiceArena.evaluate(canvas => canvas.toDataURL('image/png'));
writeFileSync(`${out}/practice-officer-contact.png`, Buffer.from(practicePng.split(',')[1], 'base64'));
await practice.keyboard.up('KeyJ');
for (let i = 0; i < 100 && (await practiceAttr('player-action')) !== ''; i++) await practice.clock.runFor(20);
ledger.practice = { character: await practiceAttr('player-character'), pose: await practiceAttr('player-pose') };
await practice.close();

writeFileSync(`${out}/evidence.json`, JSON.stringify({ ...ledger, clip: { p1: p1Clip, p2: p2Clip } }, null, 1) + '\n');
await context.close();
await browser.close();
console.log('crouch punch evidence written to', out, 'frames', framesRoot);
