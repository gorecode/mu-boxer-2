// Same-camera evidence capture for #1197 (Last Dance posed ankle loop alignment).
// Runs the public Two Players Versus route at 1366×768, RU, on a paused game
// clock and records latch, tug, release/detach, low block, whiff and wall
// frames plus a measurement ledger. Works on pre-fix and post-fix builds.
// Usage: node tests/capture-issue-1197.mjs <baseUrl> <outDir> <prefix>
import { chromium } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const base = process.argv[2] ?? 'http://127.0.0.1:24971/mu-boxer';
const outputRoot = path.resolve(import.meta.dirname, '../test-results');
mkdirSync(outputRoot, { recursive: true });
const out = process.argv[3] ?? mkdtempSync(path.join(outputRoot, 'issue-1197-'));
console.log(`Evidence output: ${out}`);
const prefix = process.argv[4] ?? 'after-';
mkdirSync(out, { recursive: true });

const KEY = 'angelikaLastDance';
const arena = page => page.locator('#arena');
const attr = async (page, key) => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async page => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));

const P1_KEYS = { left: ['KeyA'], right: ['KeyD'], down: ['KeyS'], up: ['KeyW'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'], jump: ['KeyI'] };
const P2_KEYS = { left: ['ArrowLeft'], right: ['ArrowRight'], down: ['ArrowDown'], up: ['ArrowUp'], light: ['Digit1'], heavy: ['Digit2'], leadKick: ['Digit3'], rearKick: ['Digit4'], block: ['Digit5'], jump: ['Digit6'] };

const hpNow = async (page, seat) => {
  const bar = await page.locator(`#${seat}-health`).getAttribute('aria-valuenow');
  if (bar !== null && bar !== '') return Number(bar);
  const hpText = page.locator(`#${seat}-hp`);
  if ((await hpText.count()) > 0) return Number((await hpText.innerText()).split('/')[0].trim());
  throw new Error(`no HP readout for ${seat}`);
};

async function settings(page) {
  await page.addInitScript(({ p1, p2 }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
      controls: { keyboard: { p1, p2 } },
    }));
  }, { p1: P1_KEYS, p2: P2_KEYS });
  await page.addInitScript(() => {
    const real = Math.random.bind(Math);
    Math.random = () => ((new Error().stack ?? '').includes('roundSeed') ? 1 / 4294967296 : real());
  });
}

async function openVersusTwoHuman(page, p1Char, p2Char) {
  await page.goto(`${base}/game.html?lang=ru`);
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 60_000);
  await page.locator('#versus').waitFor({ state: 'visible', timeout: 20_000 });
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').waitFor({ state: 'visible' });
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator(`#versus-card-${p1Char}`).click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator(`#versus-card-${p2Char}`).click();
  await page.locator('#versus-ready-p2').click();
  await page.locator('#arena-start').click();
  for (let i = 0; i < 300; i++) {
    if ((await attr(page, 'loaded')) === 'true' && (await attr(page, 'phase')) === 'fighting') break;
    await page.clock.runFor(100);
  }
  await arena(page).waitFor({ state: 'visible' });
  for (let i = 0; i < 200 && (await attr(page, 'phase')) !== 'fighting'; i++) await page.clock.runFor(100);
  if ((await attr(page, 'phase')) !== 'fighting') throw new Error('Versus fight did not reach fighting');
  if ((await attr(page, 'camera')) !== 'on') throw new Error('game camera is not on');
  await arena(page).focus();
}

async function positionAtGap(page, target, who = 'p1', tolerance = 12) {
  const meSlot = who === 'p1' ? 'player' : 'worker', otherSlot = who === 'p1' ? 'worker' : 'player';
  const rightKey = who === 'p1' ? 'KeyD' : 'ArrowRight', leftKey = who === 'p1' ? 'KeyA' : 'ArrowLeft';
  for (let i = 0; i < 420; i++) {
    const meX = Number(await attr(page, `${meSlot}-x`)), otherX = Number(await attr(page, `${otherSlot}-x`));
    const g = Math.abs(otherX - meX);
    if (Math.abs(g - target) <= tolerance) {
      await page.clock.runFor(100);
      if (Math.abs((await gap(page)) - target) <= tolerance + 10) return gap(page);
      continue;
    }
    const moveRight = g > target ? otherX > meX : otherX < meX;
    const key = moveRight ? rightKey : leftKey;
    await page.keyboard.down(key);
    await page.clock.runFor(20);
    await page.keyboard.up(key);
    await page.clock.runFor(32);
  }
  await page.clock.runFor(200);
  return gap(page);
}

async function waitFightersIdle(page) {
  for (let i = 0; i < 300; i++) {
    const busy = (await attr(page, 'player-action')) !== '' || (await attr(page, 'worker-action')) !== ''
      || (await attr(page, 'player-reaction')) !== '' || (await attr(page, 'worker-reaction')) !== '';
    if (!busy) { await page.clock.runFor(120); return; }
    await page.clock.runFor(40);
  }
  throw new Error('fighters did not return to idle');
}

async function chord(page, keys) {
  const downKey = keys.down, backKey = keys.back, heavyKey = keys.heavy;
  await page.keyboard.down(downKey);
  await page.clock.runFor(48);
  await page.keyboard.up(downKey);
  await page.clock.runFor(40);
  await page.keyboard.down(backKey);
  await page.clock.runFor(48);
  await page.keyboard.down(heavyKey);
  await page.clock.runFor(30);
  await page.keyboard.up(heavyKey);
  await page.clock.runFor(24);
  await page.keyboard.up(backKey);
}

async function actionBecomes(page, slot, value) {
  for (let i = 0; i < 160; i++) {
    if ((await attr(page, `${slot}-action`)) === value) return;
    await page.clock.runFor(16);
  }
  throw new Error(`${slot} never started ${value} (phase=${await attr(page, 'phase')})`);
}

async function actionClears(page, slot) {
  for (let i = 0; i < 400 && (await attr(page, `${slot}-action`)) !== ''; i++) await page.clock.runFor(16);
}

async function shot(page, file) {
  await page.screenshot({ path: path.join(out, `${prefix}${file}`) });
}

async function shotWhen(page, predicate, file, maxSteps = 800) {
  for (let i = 0; i < maxSteps; i++) {
    if (await predicate()) {
      await shot(page, file);
      return true;
    }
    await page.clock.runFor(4);
  }
  throw new Error(`condition for ${prefix}${file} never held`);
}

function loopMetrics(page) {
  return page.evaluate(() => {
    const el = document.querySelector('#arena');
    const d = el?.dataset ?? {};
    const lx = Number(d.lastDanceLoopX), ly = Number(d.lastDanceLoopY), ax = Number(d.lastDanceAnkleX), ay = Number(d.lastDanceAnkleY);
    const has = typeof d.lastDanceLoopX === 'string' && d.lastDanceLoopX !== '' && typeof d.lastDanceLoopY === 'string' && d.lastDanceLoopY !== '';
    let ringBandDark = null;
    if (has) {
      const c = el.getContext('2d');
      const raster = el.width / 1600;
      const factor = raster * Number(d.cameraScale);
      const px = Math.round((ax - Number(d.cameraLeft)) * factor), py = Math.round((ay - Number(d.cameraTop)) * factor);
      const r = Math.ceil(40 * factor);
      const img = c.getImageData(px - r, py - r, r * 2, r * 2).data;
      let count = 0;
      for (let y = 0; y < r * 2; y++) {
        for (let x = 0; x < r * 2; x++) {
          const dx = (px - r + x - px) / factor, dy = (py - r + y - py) / factor;
          const e = (dx * dx) / (26 * 26) + (dy * dy) / (14 * 14);
          if (e < 0.25 || e > 1.5) continue;
          const i = (y * r * 2 + x) * 4;
          if (Math.abs(img[i] - 42) < 20 && Math.abs(img[i + 1] - 27) < 20 && Math.abs(img[i + 2] - 21) < 20) count++;
        }
      }
      ringBandDark = count;
    }
    return { loopDrawn: has, loopX: has ? lx : null, loopY: has ? ly : null, ankleX: has ? ax : null, ankleY: has ? ay : null, err: has ? Math.hypot(lx - ax, ly - ay) : null, ringBandDark, loopStage: d.lastDanceStage, stageLive: d.lastDance };
  });
}

async function snapshotState(page, label, extra = {}) {
  return {
    label,
    playerX: Number(await attr(page, 'player-x')),
    workerX: Number(await attr(page, 'worker-x')),
    playerFacing: Number(await attr(page, 'player-facing')),
    workerFacing: Number(await attr(page, 'worker-facing')),
    playerActionTime: Number(await attr(page, 'player-action-time')),
    workerActionTime: Number(await attr(page, 'worker-action-time')),
    playerY: Number(await attr(page, 'player-y')),
    workerY: Number(await attr(page, 'worker-y')),
    playerReaction: await attr(page, 'player-reaction'),
    workerReaction: await attr(page, 'worker-reaction'),
    lastDance: await attr(page, 'last-dance'),
    lastDanceStage: await attr(page, 'last-dance-stage'),
    loop: await loopMetrics(page),
    ...extra,
  };
}

const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
const pageErrors = [];
page.on('pageerror', e => pageErrors.push(e.message));
await settings(page);
await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });

const ledger = { base, prefix, viewport: '1366x768', locale: 'ru', camera: 'on', scenarios: {}, outcomes: {}, walls: {} };

const scenarios = [
  { name: 'p1-boxer', p1: 'angelika', p2: 'boxer', who: 'p1', casterSlot: 'player', victimSlot: 'worker', keys: { down: 'KeyS', back: 'KeyA', heavy: 'KeyK' } },
  { name: 'p2-boxer', p1: 'boxer', p2: 'angelika', who: 'p2', casterSlot: 'worker', victimSlot: 'player', keys: { down: 'ArrowDown', back: 'ArrowRight', heavy: 'Digit2' } },
  { name: 'p1-bandit', p1: 'angelika', p2: 'bandit', who: 'p1', casterSlot: 'player', victimSlot: 'worker', keys: { down: 'KeyS', back: 'KeyA', heavy: 'KeyK' } },
];

for (const sc of scenarios) {
  await openVersusTwoHuman(page, sc.p1, sc.p2);
  await positionAtGap(page, 395, sc.who, 12);
  await waitFightersIdle(page);
  const hpBefore = await hpNow(page, sc.victimSlot);
  const castGap = await gap(page);
  await chord(page, sc.keys);
  await actionBecomes(page, sc.casterSlot, KEY);

  const records = [];
  await shotWhen(page, async () => (await attr(page, 'last-dance-stage')) === 'latched', `${sc.name}-latch-1366x768-ru.png`);
  records.push(await snapshotState(page, 'latch'));

  await shotWhen(page, async () => (await attr(page, 'last-dance-stage')) === 'tugging', `${sc.name}-tug-early-1366x768-ru.png`);
  records.push(await snapshotState(page, 'tug-early'));

  await shotWhen(page, async () => (await attr(page, 'last-dance-stage')) === 'tugging' && Number(await attr(page, `${sc.casterSlot}-action-time`)) >= 0.415, `${sc.name}-tug-mid-1366x768-ru.png`);
  records.push(await snapshotState(page, 'tug-mid'));

  await shotWhen(page, async () => (await attr(page, 'last-dance-stage')) === 'tugging' && Number(await attr(page, `${sc.casterSlot}-action-time`)) >= 0.452, `${sc.name}-tug-late-1366x768-ru.png`);
  records.push(await snapshotState(page, 'tug-late'));

  await shotWhen(page, async () => (await attr(page, 'last-dance-stage')) === 'released', `${sc.name}-release-before-landing-1366x768-ru.png`, 60);
  records.push(await snapshotState(page, 'release-before-landing'));

  await shotWhen(page, async () => (await attr(page, 'last-dance')) === '' && (await attr(page, `${sc.victimSlot}-reaction`)) === 'down' && Number(await attr(page, `${sc.victimSlot}-y`)) > 8, `${sc.name}-detached-fall-1366x768-ru.png`, 200);
  records.push(await snapshotState(page, 'detached-fall'));

  for (let i = 0; i < 300 && (await attr(page, `${sc.victimSlot}-y`)) !== '0.0'; i++) await page.clock.runFor(20);
  await page.clock.runFor(380);
  await shot(page, `${sc.name}-grounded-hold-1366x768-ru.png`);
  records.push(await snapshotState(page, 'grounded-hold'));

  await actionClears(page, sc.casterSlot);
  await page.clock.runFor(1200);
  const hpAfter = await hpNow(page, sc.victimSlot);
  const loopErrors = records.filter(r => r.loop.loopDrawn && r.loop.err !== null).map(r => r.loop.err);
  ledger.scenarios[sc.name] = {
    castGap, hpBefore, hpAfter, hpDelta: hpBefore - hpAfter,
    rootAtLatch: sc.victimSlot === 'worker' ? records[0].workerX : records[0].playerX,
    rootAtRelease: sc.victimSlot === 'worker' ? records[4].workerX : records[4].playerX,
    maxLoopAnkleErr: loopErrors.length ? Math.max(...loopErrors) : null,
    records,
  };
}

// Low block: zero-damage low block, never latches, no loop drawn.
{
  await openVersusTwoHuman(page, 'angelika', 'boxer');
  await positionAtGap(page, 380, 'p1', 12);
  await waitFightersIdle(page);
  await page.keyboard.down('ArrowDown');
  await page.keyboard.down('Digit5');
  await page.clock.runFor(80);
  const hpBefore = await hpNow(page, 'worker');
  await chord(page, { down: 'KeyS', back: 'KeyA', heavy: 'KeyK' });
  await actionBecomes(page, 'player', KEY);
  let sawLatch = false, sawLoop = false;
  await shotWhen(page, async () => {
    if ((await attr(page, 'last-dance')) !== '') sawLatch = true;
    const m = await loopMetrics(page);
    if (m.loopDrawn) sawLoop = true;
    return (await attr(page, 'player-cel')) === 'active' && (await attr(page, 'worker-blocking')) === 'true';
  }, `low-block-1366x768-ru.png`);
  await actionClears(page, 'player');
  await page.keyboard.up('Digit5');
  await page.keyboard.up('ArrowDown');
  await page.clock.runFor(500);
  const hpAfter = await hpNow(page, 'worker');
  ledger.outcomes.lowBlock = { hpBefore, hpAfter, sawLatch, sawLoop, lastDance: await attr(page, 'last-dance') };
}

// Whiff: out-of-range cast never latches or deals damage and recovers to stance.
{
  await openVersusTwoHuman(page, 'angelika', 'boxer');
  await positionAtGap(page, 610, 'p1', 18);
  await waitFightersIdle(page);
  const hpBefore = await hpNow(page, 'worker');
  const castGap = await gap(page);
  await chord(page, { down: 'KeyS', back: 'KeyA', heavy: 'KeyK' });
  await actionBecomes(page, 'player', KEY);
  let sawLatch = false, sawLoop = false;
  await shotWhen(page, async () => {
    if ((await attr(page, 'last-dance')) !== '') sawLatch = true;
    if ((await loopMetrics(page)).loopDrawn) sawLoop = true;
    return (await attr(page, 'player-cel')) === 'active';
  }, `whiff-active-1366x768-ru.png`);
  await actionClears(page, 'player');
  await page.clock.runFor(400);
  const hpAfter = await hpNow(page, 'worker');
  const loopAfter = await loopMetrics(page);
  if (loopAfter.loopDrawn) sawLoop = true;
  ledger.outcomes.whiff = { castGap, hpBefore, hpAfter, sawLatch, sawLoop, playerActionAfter: await attr(page, 'player-action') };
}

// Bounded same-side wall spacing at the left and right walls (Angelika P1 stays on the left facing right).
for (const side of ['left', 'right']) {
  await openVersusTwoHuman(page, 'angelika', 'boxer');
  const walkKey = side === 'left' ? 'KeyA' : 'ArrowRight';
  const watchSlot = side === 'left' ? 'player' : 'worker';
  for (let i = 0; i < 120; i++) {
    const before = Number(await attr(page, `${watchSlot}-x`));
    await page.keyboard.down(walkKey);
    await page.clock.runFor(100);
    await page.keyboard.up(walkKey);
    await page.clock.runFor(30);
    const after = Number(await attr(page, `${watchSlot}-x`));
    const limit = side === 'left' ? 232 : 1368;
    if (side === 'left' ? after <= limit : after >= limit) break;
    if (Math.abs(after - before) < 0.05 && i > 5) break;
  }
  await waitFightersIdle(page);
  await positionAtGap(page, 395, side === 'left' ? 'p2' : 'p1', 12);
  await waitFightersIdle(page);
  const hpBefore = await hpNow(page, 'worker');
  const gapAtCast = await gap(page);
  const casterX = Number(await attr(page, 'player-x'));
  const sideSign = Math.sign(Number(await attr(page, 'worker-x')) - casterX);
  await chord(page, { down: 'KeyS', back: 'KeyA', heavy: 'KeyK' });
  await actionBecomes(page, 'player', KEY);
  let sameSide = true;
  let minRoot = Number(await attr(page, 'worker-x')), maxRoot = minRoot;
  const track = async () => {
    const wx = Number(await attr(page, 'worker-x')), ax = Number(await attr(page, 'player-x'));
    minRoot = Math.min(minRoot, wx); maxRoot = Math.max(maxRoot, wx);
    if (Math.sign(wx - ax) !== sideSign) sameSide = false;
  };
  await shotWhen(page, async () => { await track(); return (await attr(page, 'last-dance-stage')) === 'latched'; }, `wall-${side}-latch-1366x768-ru.png`);
  const latchRoot = Number(await attr(page, 'worker-x'));
  await shotWhen(page, async () => { await track(); return (await attr(page, 'last-dance-stage')) === 'tugging' && Number(await attr(page, 'player-action-time')) >= 0.44; }, `wall-${side}-tug-1366x768-ru.png`);
  await shotWhen(page, async () => { await track(); return (await attr(page, 'last-dance-stage')) === 'released'; }, `wall-${side}-release-1366x768-ru.png`, 60);
  await track();
  await actionClears(page, 'player');
  for (let i = 0; i < 200; i++) {
    await page.clock.runFor(40);
    await track();
    if ((await attr(page, 'last-dance')) === '' && (await attr(page, 'worker-reaction')) === 'down' && Number(await attr(page, 'worker-y')) === 0) break;
  }
  await shot(page, `wall-${side}-grounded-1366x768-ru.png`);
  const hpAfter = await hpNow(page, 'worker');
  ledger.walls[side] = {
    casterX, gapAtCast, sideSign, sameSide, latchRoot, releaseRoot: Number(await attr(page, 'worker-x')),
    rootRange: [minRoot, maxRoot], hpBefore, hpAfter,
    finalGap: Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x'))),
  };
}

ledger.pageErrors = pageErrors;
writeFileSync(path.join(out, `${prefix}ledger.json`), JSON.stringify(ledger, null, 2));
await browser.close();
console.log(JSON.stringify({ ok: pageErrors.length === 0, scenarios: Object.fromEntries(Object.entries(ledger.scenarios).map(([k, v]) => [k, { hpDelta: v.hpDelta, maxLoopAnkleErr: v.maxLoopAnkleErr }])), outcomes: ledger.outcomes, walls: ledger.walls, pageErrors }, null, 2));
