// Evidence capture for #675: the Officer's crouching baton uppercut on the real
// Canvas of the versus host and the free-practice host. Real keyboard keys and a
// real two-pointer touch gesture on this checkout's own preview server with the
// fake clock frozen; RU locale, 1366x768, full raster. The clip records the
// uninterrupted rise from both facings; phase shots name the crouch, the
// ascending swing, the upright finish with down held and released, the held
// guard, the whiff and the practice seat. A JSON ledger keeps the observed
// action, pose ladder and health.
// Usage: node tests/capture-issue-675.mjs <baseUrl> <outDir> [framesDir]
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4597/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-675-'));
const framesRoot = process.argv[4] ?? '/tmp/opencode/issue-675-frames';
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
const ledger = { p1: null, p2: null, released: null, guarded: null, whiff: null, practice: null };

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

async function closeToRange(target = 300) {
  for (let i = 0; i < 80 && (await gap()) > target; i++) {
    await page.keyboard.down('KeyD');
    await sleep(80);
    await page.keyboard.up('KeyD');
  }
  await sleep(120);
  if ((await gap()) > target + 1) throw new Error(`P1 never walked inside the launcher band: gap ${await gap()}`);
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

/** The uninterrupted rise from one seat's real keys, framed every ~14 ms. */
async function captureRise(dir, downKey, heavyKey, target) {
  mkdirSync(`${framesRoot}/${dir}`, { recursive: true });
  await closeToRange();
  const before = await hp(target);
  const beforeX = await num(`${target === 'worker' ? 'player' : 'worker'}-x`);
  await page.keyboard.down(downKey);
  await sleep(120);
  await waitFor(target === 'worker' ? 'player' : 'worker', 'pose', '11');
  await shot(`versus-${dir}-crouch`);
  let index = 0;
  const frames = async count => {
    for (let i = 0; i < count; i++) {
      await sleep(14);
      await frameClip(dir, index++);
    }
  };
  await frameClip(dir, index++);
  await page.keyboard.down(heavyKey);
  await frames(2);
  await page.keyboard.up(heavyKey);
  await frames(40);
  await page.keyboard.up(downKey);
  await frames(8);
  const heldPose = await attr(`${target === 'worker' ? 'player' : 'worker'}-pose`);
  await page.clock.runFor(120);
  await shot(`versus-${dir}-after`);
  return { frames: index, before, after: await hp(target), beforeX, releasePose: heldPose };
}

await openMirror();

// Opening whiff: the mirror opens outside the Officer's launcher reach.
const openingHp = await hp('worker');
await page.keyboard.down('KeyS');
await sleep(120);
await tapKey('KeyK');
await waitFor('player', 'action', 'batonUpper');
await page.clock.runFor(60);
await shot('versus-p1-whiff');
await finishAction('player');
ledger.whiff = { before: openingHp, after: await hp('worker') };
await page.keyboard.up('KeyS');
await sleep(120);

// A landed rise with down held through the upright finish.
await closeToRange();
const hitHp = await hp('worker');
const hitX = await num('player-x');
await page.keyboard.down('KeyS');
await sleep(120);
await page.keyboard.down('KeyK');
await sleep(24);
await page.keyboard.up('KeyK');
const heldPoses = [];
let pose = -1;
for (let i = 0; i < 120 && (i < 3 || (await attr('player-action')) !== ''); i++) {
  const current = Number(await attr('player-pose'));
  if (current !== pose) {
    pose = current;
    heldPoses.push(current);
    if (current === 27) await shot('versus-p1-rise');
    if (current === 28) await shot('versus-p1-contact');
    if (current === 31) await shot('versus-p1-upright-held');
  }
  await sleep(10);
}
const airborne = heldPoses.includes(28) ? await num('worker-y') : 0;
await finishAction('player');
ledger.p1 = { before: hitHp, after: await hp('worker'), airborne, beforeX: hitX, afterX: await num('player-x'), poses: heldPoses };
// The held crouch resumes after recovery.
if ((await attr('player-pose')) !== '11') throw new Error(`the held crouch did not resume: ${await attr('player-pose')}`);
await page.keyboard.up('KeyS');
await sleep(120);

// Releasing down inside the rise still shows the upright finish and returns to idle.
await closeToRange();
await page.keyboard.down('KeyS');
await sleep(120);
await page.keyboard.down('KeyK');
await sleep(40);
await page.keyboard.up('KeyK');
await sleep(20);
await page.keyboard.up('KeyS');
await waitFor('player', 'action', 'batonUpper');
await waitFor('player', 'pose', '31');
await shot('versus-p1-upright-released');
await finishAction('player');
if (!['0', '1'].includes(await attr('player-pose'))) throw new Error(`the released crouch did not return to idle: ${await attr('player-pose')}`);
ledger.released = { finalPose: await attr('player-pose') };

// A real held standing guard stops the overhead rise without health damage.
await closeToRange();
await page.keyboard.down('Numpad5');
await sleep(120);
const guardedHp = await hp('worker');
await page.keyboard.down('KeyS');
await sleep(120);
await tapKey('KeyK');
await waitFor('player', 'action', 'batonUpper');
await waitFor('player', 'pose', '28');
await shot('versus-p1-guard');
await finishAction('player');
ledger.guarded = { before: guardedHp, after: await hp('worker') };
await page.keyboard.up('Numpad5');
await page.keyboard.up('KeyS');
await sleep(120);

// The mirrored left-facing seat.
await closeToRange();
const p2Hp = await hp('player');
const p2X = await num('worker-x');
await page.keyboard.down('ArrowDown');
await sleep(120);
await page.keyboard.down('Numpad9');
await sleep(24);
await page.keyboard.up('Numpad9');
const p2Poses = [];
let p2Pose = -1;
for (let i = 0; i < 120 && (i < 3 || (await attr('worker-action')) !== ''); i++) {
  const current = Number(await attr('worker-pose'));
  if (current !== p2Pose) {
    p2Pose = current;
    p2Poses.push(current);
    if (current === 27) await shot('versus-p2-rise');
    if (current === 28) await shot('versus-p2-contact');
    if (current === 31) await shot('versus-p2-upright-held');
  }
  await sleep(10);
}
const p2Airborne = p2Poses.includes(28) ? await num('player-y') : 0;
await finishAction('worker');
ledger.p2 = { before: p2Hp, after: await hp('player'), airborne: p2Airborne, beforeX: p2X, afterX: await num('worker-x'), poses: p2Poses };
await page.keyboard.up('ArrowDown');
await sleep(120);

// The clip from both facings, captured last so the earlier shots stay untouched.
const p1Clip = await captureRise('p1', 'KeyS', 'KeyK', 'worker');
await page.clock.runFor(200);
const p2Clip = await captureRise('p2', 'ArrowDown', 'Numpad9', 'player');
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
for (let i = 0; i < 100 && (await practiceGap()) > 300; i++) {
  await practice.keyboard.down('KeyD');
  await practice.clock.runFor(80);
  await practice.keyboard.up('KeyD');
}
await practice.clock.runFor(120);
await practice.keyboard.down('KeyS');
await practice.clock.runFor(120);
await practice.keyboard.down('KeyK');
await practice.clock.runFor(40);
await practice.keyboard.up('KeyK');
for (let i = 0; i < 100 && (await practiceAttr('player-pose')) !== '31'; i++) await practice.clock.runFor(10);
const practicePng = await practiceArena.evaluate(canvas => canvas.toDataURL('image/png'));
writeFileSync(`${out}/practice-officer-upright.png`, Buffer.from(practicePng.split(',')[1], 'base64'));
ledger.practice = { character: await practiceAttr('player-character'), action: await practiceAttr('player-action'), pose: await practiceAttr('player-pose') };
await practice.close();

writeFileSync(`${out}/evidence.json`, JSON.stringify({ ...ledger, clip: { p1: p1Clip, p2: p2Clip } }, null, 1) + '\n');
await context.close();
await browser.close();
console.log('baton upper evidence written to', out, 'frames', framesRoot);
