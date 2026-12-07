// Visual acceptance capture for #385: the approved Worker sweep palette in the
// real fight Canvas. Part 1 — deterministic training previews of every sweep
// phase and the lowHigh contact with hit boxes on. Part 2 — versus with real
// keyboard input: the human-driven worker walks in, performs sweep and lowHigh
// against a standing opponent in both facing directions, and a stepwise fake
// clock holds the contact, the hitstop freeze and the settle hold apart.
// Usage: node tests/capture-issue-385.mjs <baseUrl> <outDir>
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const base = process.argv[2] ?? 'http://127.0.0.1:4641';
const out = process.argv[3] ?? 'assets-sweep-capture';
mkdirSync(out, { recursive: true });

const cels = JSON.parse(readFileSync(new URL('../src/fight/combat-data.json', import.meta.url), 'utf8')).moves;
const celStart = (kind, index) => cels[kind].cels.slice(0, index).reduce((sum, cel) => sum + cel.duration, 0);

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const settings = JSON.stringify({ version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false } });

// ---------- Part 1: training previews of the frozen real canvas ----------
{
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await page.goto(`${base}/fight.html`);
  await page.waitForSelector('#arena[data-loaded="true"]', { timeout: 90_000 });
  await page.locator('#start').click();
  await page.waitForSelector('#arena[data-phase="fighting"]', { timeout: 60_000 });
  await page.locator('#training-mode').check();
  await page.waitForTimeout(200);
  const arena = page.locator('#arena');
  const preview = async (kind, phase, shot) => {
    await page.selectOption('#edit-attack', kind);
    await page.waitForTimeout(80);
    await page.selectOption('#edit-phase', String(phase));
    await page.waitForTimeout(80);
    await page.locator('#edit-preview').click();
    await page.waitForTimeout(250);
    await arena.screenshot({ path: `${out}/${shot}` });
    console.log('preview', shot, 'workerAction=', await page.evaluate(() => document.getElementById('arena').dataset.workerAction));
  };
  await preview('sweep', 0, 'preview-sweep-windup.png');
  await preview('sweep', 1, 'preview-sweep-contact.png');
  await preview('sweep', 2, 'preview-sweep-hold.png');
  await preview('sweep', 3, 'preview-sweep-recovery.png');
  await preview('lowHigh', 1, 'preview-lowhigh-contact.png');
  await context.close();
}

// ---------- Part 2: versus with real keyboard input ----------
const RECORDER = `(() => {
  const arena = document.getElementById('arena');
  window.__samples = [];
  const hp = id => document.getElementById(id)?.textContent ?? '';
  const tick = () => {
    window.__samples.push({
      time: arena.dataset.time, action: arena.dataset.workerAction, at: arena.dataset.workerActionTime,
      playerHp: hp('player-hp'), workerHp: hp('worker-hp'), phase: arena.dataset.phase,
    });
    if (window.__samples.length > 20000) window.__samples.length = 0;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return 'recorder-on';
})()`;

async function versusRun(lineup, tag) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await page.clock.install({ time: new Date('2026-12-06T09:00:00Z') });
  await page.goto(`${base}/game.html?lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-06T10:00:00Z'));
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator(`#versus-card-${lineup.p1}`).click();
  await page.locator('#versus-seat-p2').click();
  await page.locator(`#versus-card-${lineup.p2}`).click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && await arena.getAttribute('data-phase') !== 'countdown'; i++) await page.clock.runFor(100);
  for (let i = 0; i < 100 && await arena.getAttribute('data-phase') !== 'fighting'; i++) await page.clock.runFor(100);
  console.log(tag, 'lineup=', await page.evaluate(() => document.body.dataset.lineup), 'phase=', await page.evaluate(() => document.getElementById('arena').dataset.phase));
  await arena.focus();

  // The p2/p1 key cluster of the worker seat: walk key and the sweep/heavy buttons.
  const seat = lineup.workerSeat; // 'p2' → worker on the right facing left; 'p1' → worker on the left facing right
  const walk = seat === 'p2' ? 'ArrowLeft' : 'KeyD';
  const sweepKey = seat === 'p2' ? 'Digit3' : 'KeyN';
  const heavyKey = seat === 'p2' ? 'Digit2' : 'KeyK';
  const downKey = seat === 'p2' ? 'ArrowDown' : 'KeyS';
  const actorAction = seat === 'p2' ? 'workerAction' : 'playerAction';
  const victimHpId = seat === 'p2' ? 'player-hp' : 'worker-hp';
  const read = key => page.evaluate(k => document.getElementById('arena').dataset[k], key);
  const hp = () => page.evaluate(id => document.getElementById(id)?.textContent ?? '', victimHpId);
  const samples = () => page.evaluate(() => window.__samples ?? []);
  await page.evaluate(RECORDER);

  // Walk until the opponent is inside the sweep reach; positions come from the arena contract.
  const gap = () => page.evaluate(() => {
    const a = document.getElementById('arena').dataset;
    return Math.abs(Number(a.playerX) - Number(a.workerX));
  });
  for (let i = 0; i < 10 && await gap() > 300; i++) {
    await page.keyboard.down(walk);
    await page.clock.runFor(200);
    await page.keyboard.up(walk);
    await page.clock.runFor(60);
  }
  console.log(tag, 'approach gap', await gap());
  // Start the sweep, verify it actually started, else finish the cycle and close more distance.
  await page.keyboard.press(sweepKey);
  await page.clock.runFor(120);
  let started = await read(actorAction) === 'sweep';
  for (let attempt = 0; !started && attempt < 3; attempt++) {
    await page.clock.runFor(1100);
    await page.keyboard.down(walk);
    await page.clock.runFor(400);
    await page.keyboard.up(walk);
    await page.clock.runFor(100);
    await page.keyboard.press(sweepKey);
    await page.clock.runFor(120);
    started = await read(actorAction) === 'sweep';
  }
  if (!started) throw new Error(`${tag}: the worker sweep never started`);
  // Contact, hitstop freeze, active tail, settle hold — one small runFor at a time.
  const startHp = await hp();
  await page.clock.runFor(celStart('sweep', 1) * 1000 - 120 - 40); // the last windup slice before contact
  const sweepFrames = [];
  const shot = async name => {
    await arena.screenshot({ path: `${out}/${tag}-${name}.png` });
    sweepFrames.push({ name, action: await read(actorAction), hp: await hp() });
  };
  await shot('sweep-windup');
  await page.clock.runFor(45); // → contact instant; the hit lands and hitstop holds the pose
  await shot('sweep-contact-hitstop-a');
  await page.clock.runFor(20);
  await shot('sweep-contact-hitstop-b');
  await page.clock.runFor(30); // 95ms total ≥ 85ms stop: the freeze releases inside the active window
  await shot('sweep-active-after-hitstop');
  await page.clock.runFor(100);
  await shot('sweep-hold');
  console.log(tag, 'sweep frames', JSON.stringify(sweepFrames), 'hpDrop', startHp, '→', await hp());

  // lowHigh: ↓ + heavy of the same seat, contact pose 9 on cel 1. The sweep recovery
  // drains first so the buffer is empty; the retry closes more distance if it whiffed.
  const lowStart = await hp();
  const lowAttempt = async () => {
    await page.keyboard.down(downKey);
    await page.clock.runFor(80);
    await page.keyboard.down(heavyKey);
    await page.clock.runFor(80);
    await page.keyboard.up(heavyKey);
    await page.keyboard.up(downKey);
    await page.clock.runFor(celStart('lowHigh', 1) * 1000 - 120);
    const frames = [];
    const snap = async name => {
      await arena.screenshot({ path: `${out}/${tag}-${name}.png` });
      frames.push({ name, action: await read(actorAction), time: await read('time'), hp: await hp() });
    };
    await snap('lowhigh-windup');
    await page.clock.runFor(120);
    await snap('lowhigh-contact-hitstop-a');
    await page.clock.runFor(20);
    await snap('lowhigh-contact-hitstop-b');
    await page.clock.runFor(30);
    await snap('lowhigh-active-after-hitstop');
    return frames;
  };
  await page.clock.runFor(1400); // drain the sweep recovery and the opponent's getup
  let lowFrames = await lowAttempt();
  for (let attempt = 0; (await hp()) === lowStart && attempt < 3; attempt++) {
    await page.clock.runFor(1800);
    await page.keyboard.down(walk);
    await page.clock.runFor(400);
    await page.keyboard.up(walk);
    await page.clock.runFor(300);
    lowFrames = await lowAttempt();
  }
  console.log(tag, 'lowHigh frames', JSON.stringify(lowFrames), 'hpDrop', lowStart, '→', await hp());

  const dump = { lineup, tag, sweepFrames, lowFrames, samples: await samples() };
  writeFileSync(resolve(`${out}/${tag}-recorder.json`), JSON.stringify(dump));
  console.log(tag, 'recorder samples', dump.samples.length);
  await context.close();
}

await versusRun({ p1: 'boxer', p2: 'worker', workerSeat: 'p2' }, 'mirror-left');
await versusRun({ p1: 'worker', p2: 'boxer', workerSeat: 'p1' }, 'mirror-right');

// ---------- Part 3: numeric hitstop evidence on the solo fight host ----------
// The training preview freezes the real fight at the sweep contact; releasing it
// lets the active window hit the standing player. In a live fight the model clock
// only stops for hitstop, so frozen `time`/`workerActionTime` samples with the
// player HP dropped ARE the hitstop record.
{
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await page.goto(`${base}/fight.html`);
  await page.waitForSelector('#arena[data-loaded="true"]', { timeout: 90_000 });
  await page.locator('#start').click();
  await page.waitForSelector('#arena[data-phase="fighting"]', { timeout: 60_000 });
  await page.locator('#training-mode').check();
  await page.selectOption('#edit-attack', 'sweep');
  await page.waitForTimeout(80);
  await page.selectOption('#edit-phase', '1');
  await page.waitForTimeout(80);
  await page.locator('#edit-preview').click();
  await page.waitForTimeout(200);
  await page.evaluate(`(() => {
    const arena = document.getElementById('arena');
    window.__samples = [];
    const tick = () => {
      const a = arena.dataset;
      window.__samples.push({ time: a.time, action: a.workerAction, at: a.workerActionTime, php: document.getElementById('player-hp')?.textContent, whp: document.getElementById('worker-hp')?.textContent });
      if (window.__samples.length > 20000) window.__samples.length = 0;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })()`);
  await page.locator('#training-freeze').click(); // ПУСТИТЬ — the fight resumes from the contact pose
  await page.waitForTimeout(1200);
  const rows = await page.evaluate(() => window.__samples);
  const frozen = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i], p = rows[i - 1];
    if (r.time === p.time && r.action === 'sweep' && r.php !== p.php) frozen.push({ i, ...r });
  }
  writeFileSync(resolve(`${out}/solo-hitstop-recorder.json`), JSON.stringify(rows));
  console.log('solo hitstop: samples', rows.length, '| hp-drop+time-frozen frames', frozen.length);
  const hpDrops = [];
  for (let i = 1; i < rows.length; i++) if (rows[i].php !== rows[i - 1].php) hpDrops.push({ i, from: rows[i - 1].php, to: rows[i].php, time: rows[i].time, at: rows[i].at });
  console.log('solo hp drops:', JSON.stringify(hpDrops.slice(0, 4)));
  console.log('solo around-hit samples:', JSON.stringify(rows.slice(Math.max(0, (hpDrops[0]?.i ?? 1) - 4), (hpDrops[0]?.i ?? 1) + 5)));
  await context.close();
}

await browser.close();
console.log('done');
