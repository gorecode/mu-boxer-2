// Evidence capture for #678: the Officer's standing lead kick on the real
// Canvas of the versus host and the free-practice host. Real keyboard keys on
// this checkout's own preview server with the fake clock frozen; RU locale,
// 1366x768, full raster. The clip records the uninterrupted kick from both
// facings; phase shots name the whiff, the tip-range whiff, the contact, the
// mid block, the distinct Down route and the practice seat. A JSON ledger
// keeps the observed action, pose ladder, reaction and health.
// Usage: node tests/capture-issue-678.mjs <baseUrl> <outDir> [framesDir]
import path from 'node:path';
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:4697/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-678-'));
const framesRoot = process.argv[4] ?? '/tmp/opencode/issue-678-frames';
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
const ledger = { whiff: null, tipWhiff: null, hit: null, midGuard: null, wrongButtons: null, p2: null, practice: null };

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

/** Walks P1 forward until the gap is at most `target`, then backs off into the band. */
async function closeToGap(target, lower) {
  for (let i = 0; i < 80 && (await gap()) > target; i++) {
    await page.keyboard.down('KeyD');
    await sleep(80);
    await page.keyboard.up('KeyD');
  }
  await sleep(120);
  while (lower !== undefined && (await gap()) < lower) {
    await page.keyboard.down('KeyA');
    await sleep(40);
    await page.keyboard.up('KeyA');
    await sleep(80);
  }
  // Let the forward/back chord stamps expire, so the next attack press keeps
  // its plain mapping instead of resolving a firearm aim.
  await sleep(400);
  return gap();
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

/** The uninterrupted standing kick from one seat's real key, framed every ~14 ms. */
async function captureKick(dir, kickKey, target) {
  mkdirSync(`${framesRoot}/${dir}`, { recursive: true });
  await closeToGap(370);
  const attacker = target === 'worker' ? 'player' : 'worker';
  const before = await hp(target);
  const beforeX = await num(`${attacker}-x`);
  let index = 0;
  const frames = async count => {
    for (let i = 0; i < count; i++) {
      await sleep(14);
      await frameClip(dir, index++);
    }
  };
  await frameClip(dir, index++);
  await page.keyboard.down(kickKey);
  await frames(2);
  await page.keyboard.up(kickKey);
  await frames(32);
  await frames(8);
  const releasePose = await attr(`${attacker}-pose`);
  await page.clock.runFor(120);
  await shot(`versus-${dir}-after`);
  return { frames: index, before, after: await hp(target), beforeX, releasePose };
}

await openMirror();

// Opening whiff: the mirror opens outside the standing kick's reach.
const openingHp = await hp('worker');
await tapKey('KeyN');
await waitFor('player', 'action', 'officerLeadKick');
await page.clock.runFor(60);
await shot('versus-p1-whiff');
await finishAction('player');
ledger.whiff = { before: openingHp, after: await hp('worker') };
await sleep(120);

// A tip-range whiff: walk to just outside the boot boundary against the
// mirrored stance (the target's idle envelope reaches 166.9 px toward the
// attacker, so the measured 214 px boot stops short from 381 px on).
const tipGap = await closeToGap(384, 381);
if (tipGap < 381) throw new Error(`the tip whiff walked inside the boundary: gap ${tipGap}`);
const tipHp = await hp('worker');
await tapKey('KeyN');
await waitFor('player', 'action', 'officerLeadKick');
await sleep(60);
await shot('versus-p1-tip-whiff');
await finishAction('player');
ledger.tipWhiff = { gap: tipGap, before: tipHp, after: await hp('worker') };
await sleep(120);

// A clean hit: the standing kick lands once, the root stays planted, the
// heavy reaction plays, and the pose ladder is prepare → contact → retract.
const hitGap = await closeToGap(370);
const hitHp = await hp('worker');
const hitX = await num('player-x');
await page.keyboard.down('KeyN');
await sleep(24);
await page.keyboard.up('KeyN');
const poses = [];
let pose = -1;
for (let i = 0; i < 120 && (i < 3 || (await attr('player-action')) !== ''); i++) {
  const current = Number(await attr('player-pose'));
  if (current !== pose) {
    pose = current;
    poses.push(current);
    if (poses.length === 1) await shot('versus-p1-prepare');
    if (current === 1) await shot('versus-p1-contact');
  }
  await sleep(10);
}
await finishAction('player');
ledger.hit = {
  gap: hitGap, before: hitHp, after: await hp('worker'), beforeX: hitX, afterX: await num('player-x'),
  reaction: await attr('worker-reaction'), y: await num('worker-y'), poses,
};
await sleep(120);

// A held standing guard is the mid block: it keeps the kick out without damage.
await closeToGap(370);
await page.keyboard.down('Numpad5');
await sleep(120);
const guardedHp = await hp('worker');
await tapKey('KeyN');
await waitFor('player', 'action', 'officerLeadKick');
await sleep(40);
await shot('versus-p1-mid-guard');
await finishAction('player');
ledger.midGuard = { before: guardedHp, after: await hp('worker'), blocking: await attr('worker-blocking') };
await page.keyboard.up('Numpad5');
await sleep(120);

// The crouching command and the wrong buttons never start the standing kick.
await closeToGap(370);
await page.keyboard.down('KeyS');
await sleep(120);
const crouchHp = await hp('worker');
await tapKey('KeyN');
await waitFor('player', 'action', 'officerCrouchKick');
await sleep(40);
await shot('versus-p1-down-route');
await finishAction('player');
await page.keyboard.up('KeyS');
await sleep(120);
await tapKey('KeyM');
await waitFor('player', 'action', 'officerRearKick');
await sleep(60);
await shot('versus-p1-rear-route');
await finishAction('player');
ledger.wrongButtons = { crouchRoute: 'officerCrouchKick', crouchAfter: await hp('worker'), rearRoute: 'officerRearKick', before: crouchHp };
await sleep(120);

// The mirrored left-facing seat.
await closeToGap(370);
const p2Hp = await hp('player');
const p2X = await num('worker-x');
await page.keyboard.down('Numpad1');
await sleep(24);
await page.keyboard.up('Numpad1');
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
await sleep(120);

// The clip from both facings, captured last so the earlier shots stay untouched.
const p1Clip = await captureKick('p1', 'KeyN', 'worker');
await page.clock.runFor(200);
const p2Clip = await captureKick('p2', 'Numpad1', 'player');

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
for (let i = 0; i < 100 && (await practiceGap()) > 260; i++) {
  await practice.keyboard.down('KeyD');
  await practice.clock.runFor(80);
  await practice.keyboard.up('KeyD');
}
await practice.clock.runFor(120);
await practice.keyboard.down('KeyN');
await practice.clock.runFor(40);
await practice.keyboard.up('KeyN');
for (let i = 0; i < 100 && (await practiceAttr('player-pose')) !== '1'; i++) await practice.clock.runFor(10);
const practicePng = await practiceArena.evaluate(canvas => canvas.toDataURL('image/png'));
writeFileSync(`${out}/practice-officer-contact.png`, Buffer.from(practicePng.split(',')[1], 'base64'));
for (let i = 0; i < 100 && (await practiceAttr('player-action')) !== ''; i++) await practice.clock.runFor(20);
ledger.practice = { character: await practiceAttr('player-character'), pose: await practiceAttr('player-pose') };
await practice.close();

writeFileSync(`${out}/evidence.json`, JSON.stringify({ ...ledger, clip: { p1: p1Clip, p2: p2Clip } }, null, 1) + '\n');
await context.close();
await browser.close();
console.log('lead kick evidence written to', out, 'frames', framesRoot);
