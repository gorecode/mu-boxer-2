// Evidence capture for #679: the Officer's standing rear-leg kick on the real
// Canvas of the versus host and the free-practice host. Real keyboard keys on
// this checkout's own preview server with the fake clock frozen; RU locale,
// 1366x768, full raster. The clip records the uninterrupted kick from both
// facings; phase shots name the tip-range whiff, the contact, the held mid
// guard, the silent Lead Kick route and the practice seat. A JSON ledger keeps
// the observed action, pose ladder, reaction and health.
// Usage: node tests/capture-issue-679.mjs <baseUrl> <outDir> [framesDir]
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4899/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-679-'));
const framesRoot = process.argv[4] ?? '/tmp/opencode/issue-679-frames';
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
const ledger = { tipWhiff: null, hit: null, midGuard: null, leadKick: null, p2: null, practice: null };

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
  for (let i = 0; i < 120 && (await attr(`${seat}-action`)) !== ''; i++) await sleep(20);
  if ((await attr(`${seat}-action`)) !== '') throw new Error(`${seat} action never finished`);
}

async function walkTo(target) {
  for (let i = 0; i < 120 && (await gap()) > target; i++) {
    await page.keyboard.down('KeyD');
    await sleep(80);
    await page.keyboard.up('KeyD');
  }
  await sleep(120);
  if ((await gap()) > target + 1) throw new Error(`P1 never walked inside the band: gap ${await gap()}`);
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

/** The uninterrupted kick from one seat's real keys, framed every ~16 ms. */
async function captureKick(dir, kickKey, target) {
  mkdirSync(`${framesRoot}/${dir}`, { recursive: true });
  await walkTo(300);
  const attacker = target === 'worker' ? 'player' : 'worker';
  const before = await hp(target);
  const beforeX = await num(`${attacker}-x`);
  let index = 0;
  const frames = async count => {
    for (let i = 0; i < count; i++) {
      await sleep(16);
      await frameClip(dir, index++);
    }
  };
  await frameClip(dir, index++);
  await page.keyboard.down(kickKey);
  await frames(2);
  await page.keyboard.up(kickKey);
  await frames(34);
  await page.clock.runFor(200);
  await shot(`versus-${dir}-after`);
  return { frames: index, before, after: await hp(target), beforeX, afterX: await num(`${attacker}-x`) };
}

await openMirror();

// The opening is outside the rear-kick reach.
const opening = await gap();
if (opening < 700) throw new Error(`the opening is inside the rear-kick reach: gap ${opening}`);
const openingHp = await hp('worker');
await tapKey('KeyM');
await waitFor('player', 'action', 'officerRearKick');
await finishAction('player');
ledger.opening = { gap: opening, before: openingHp, after: await hp('worker') };

// A tip-range whiff: just outside the mirrored stance, the extended boot ends in the air.
await walkTo(620);
const tipGap = await gap();
if (tipGap <= 601) throw new Error(`the tip whiff is inside the boot overlap: gap ${tipGap}`);
const tipHp = await hp('worker');
const tipX = await num('player-x');
await tapKey('KeyM');
await waitFor('player', 'action', 'officerRearKick');
const tipPoses = [];
let tipPose = -1;
for (let i = 0; i < 120 && (i < 3 || (await attr('player-action')) !== ''); i++) {
  const current = Number(await attr('player-pose'));
  if (current !== tipPose) {
    tipPose = current;
    tipPoses.push(current);
    if (current === 1) await shot('versus-p1-tip-whiff');
  }
  await sleep(10);
}
await finishAction('player');
ledger.tipWhiff = { gap: tipGap, before: tipHp, after: await hp('worker'), poses: tipPoses, root: [tipX, await num('player-x')] };

// A landed kick: prepare, contact and retract, then the heavy reaction.
await walkTo(300);
const hitHp = await hp('worker');
const hitX = await num('player-x');
await page.keyboard.down('KeyM');
await sleep(30);
await page.keyboard.up('KeyM');
const poses = [];
let pose = -1;
for (let i = 0; i < 120 && (i < 3 || (await attr('player-action')) !== ''); i++) {
  const current = Number(await attr('player-pose'));
  if (current !== pose) {
    pose = current;
    poses.push(current);
    if (current === 0 && poses.length === 1) await shot('versus-p1-prepare');
    if (current === 1) await shot('versus-p1-contact');
  }
  await sleep(10);
}
await finishAction('player');
ledger.hit = {
  before: hitHp, after: await hp('worker'), beforeX: hitX, afterX: await num('player-x'),
  reaction: await attr('worker-reaction'), y: await num('worker-y'), poses,
};

// The standing Lead Kick is still ungranted: its press answers nothing.
const silentHp = await hp('worker');
await page.keyboard.down('KeyN');
await sleep(40);
await page.keyboard.up('KeyN');
await sleep(200);
ledger.leadKick = { action: await attr('player-action'), before: silentHp, after: await hp('worker') };
if (ledger.leadKick.action !== '') throw new Error(`the ungranted Lead Kick started ${ledger.leadKick.action}`);

// A held mid guard blocks the kick without health damage.
await walkTo(300);
await page.keyboard.down('Numpad5');
await sleep(120);
const guardedHp = await hp('worker');
await tapKey('KeyM');
await waitFor('player', 'action', 'officerRearKick');
await sleep(120);
await shot('versus-p1-mid-guard');
await finishAction('player');
ledger.midGuard = { before: guardedHp, after: await hp('worker'), blocking: await attr('worker-blocking') };
await page.keyboard.up('Numpad5');
await sleep(120);

// The mirrored left-facing seat.
await walkTo(300);
const p2Hp = await hp('player');
const p2X = await num('worker-x');
await page.keyboard.down('Numpad3');
await sleep(30);
await page.keyboard.up('Numpad3');
const p2Poses = [];
let p2Pose = -1;
for (let i = 0; i < 120 && (i < 3 || (await attr('worker-action')) !== ''); i++) {
  const current = Number(await attr('worker-pose'));
  if (current !== p2Pose) {
    p2Pose = current;
    p2Poses.push(current);
    if (current === 1) await shot('versus-p2-contact');
  }
  await sleep(10);
}
await finishAction('worker');
ledger.p2 = {
  before: p2Hp, after: await hp('player'), beforeX: p2X, afterX: await num('worker-x'),
  reaction: await attr('player-reaction'), poses: p2Poses,
};

// The clip from both facings, captured last so the earlier shots stay untouched.
const p1Clip = await captureKick('p1', 'KeyM', 'worker');
await page.clock.runFor(200);
const p2Clip = await captureKick('p2', 'Numpad3', 'player');

// The Officer free-practice seat: the same real key and the guide row.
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
await practice.keyboard.down('KeyM');
await practice.clock.runFor(40);
await practice.keyboard.up('KeyM');
for (let i = 0; i < 100 && (await practiceAttr('player-pose')) !== '1'; i++) await practice.clock.runFor(10);
const practicePng = await practiceArena.evaluate(canvas => canvas.toDataURL('image/png'));
writeFileSync(`${out}/practice-officer-contact.png`, Buffer.from(practicePng.split(',')[1], 'base64'));
for (let i = 0; i < 100 && (await practiceAttr('player-action')) !== ''; i++) await practice.clock.runFor(20);
ledger.practice = { character: await practiceAttr('player-character'), pose: await practiceAttr('player-pose') };
await practice.close();

writeFileSync(`${out}/evidence.json`, JSON.stringify({ ...ledger, clip: { p1: p1Clip, p2: p2Clip } }, null, 1) + '\n');
await context.close();
await browser.close();
console.log('rear kick evidence written to', out, 'frames', framesRoot);
