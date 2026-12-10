// Evidence capture for #481: the CPU Worker's medium-range space-gain dash on the two
// real routes. Route A is the story fight (root → new game → intro → prologue → worker
// scene), route B is Versus Against CPU. On each route the Boxer baits with whiffed lead
// kicks from a 260–340 px gap inside the gain-positive half of the arena: the first
// Worker crossing from the medium band is left alone (the successful medium-range side
// change), every other attempt is punished with fresh jabs (the caught attempt). Every
// frame the page samples its own diagnostic data attributes, so the recorded gap and
// each fighter's action are exact; each route retries up to three times and keeps the
// attempt that shows both sides of the evidence. Every fighting frame must carry the
// round clock, nondecreasing inside its round with hitstop repeats allowed; a missing or
// invalid clock aborts the capture with the offending frames instead of a null time.
// Usage: node tests/capture-issue-481.mjs <baseUrl> <outDir>
import { chromium } from '@playwright/test';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { checkFightClock } from './dash-clock.ts';

const base = process.argv[2] ?? 'http://127.0.0.1:4291/';
const out = process.argv[3] ?? '/tmp/opencode/issue-481/shots';
mkdirSync(out, { recursive: true });
const results = {};
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

const ARENA = { minX: 215, maxX: 1385, clearance: 150, closeGap: 260, maxGap: 340 };

/** Per-frame sampler: one entry per rendered frame while the round fights. */
const SAMPLER = `(() => {
  const frames = [];
  const read = () => {
    const c = document.querySelector('#arena');
    if (!c) { requestAnimationFrame(read); return; }
    const d = c.dataset;
    if (d.phase !== 'fighting') { frames.push({ phase: d.phase }); requestAnimationFrame(read); return; }
    const rawTime = d.time;
    const time = rawTime === undefined || rawTime === '' ? NaN : Number(rawTime);
    frames.push({
      // A fighting frame without a usable clock keeps the raw value instead of a null time (#489).
      ...(Number.isFinite(time) ? { t: time } : { clock: rawTime ?? null }), phase: d.phase,
      px: Number(d.playerX), wx: Number(d.workerX),
      pAct: d.playerAction || '', wAct: d.workerAction || '',
      pDash: d.playerDash || '', wDash: d.workerDash || '',
      pReact: d.playerReaction || '', wReact: d.workerReaction || '',
      wDashCd: Number(d.workerDashCooldown ?? 0),
      aiIntent: d.aiIntent || '', aiWait: d.aiWait || '', aiResp: d.aiResponse || '',
    });
    requestAnimationFrame(read);
  };
  requestAnimationFrame(read);
  window.__mu481 = frames;
})();`;

const sample = page => page.evaluate(() => {
  const c = document.querySelector('#arena');
  const d = c?.dataset ?? {};
  return {
    phase: d.phase, px: Number(d.playerX), wx: Number(d.workerX),
    gap: Math.abs(Number(d.playerX) - Number(d.workerX)),
    pAct: d.playerAction || '', wAct: d.workerAction || '',
    wDash: d.workerDash || '', pReact: d.playerReaction || '', wReact: d.workerReaction || '',
    wDashCd: Number(d.workerDashCooldown ?? 0),
  };
});

/** The Worker's own space-gain verdict for the current pair of positions (#481). */
const gain = s => {
  const dir = Math.sign(s.px - s.wx) || 1;
  const landing = s.px + dir * ARENA.clearance;
  const behindBefore = dir > 0 ? s.wx - ARENA.minX : ARENA.maxX - s.wx;
  const behindAfter = dir > 0 ? ARENA.maxX - landing : landing - ARENA.minX;
  return { dir, gain: behindAfter > behindBefore, landing };
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * The bait drive: walk the pair into the gain-positive half of the arena, hold the gap
 * inside the eligible 260–340 px band, whiff a heavy about every 0.7 s, leave the first
 * Worker crossing alone (the successful medium-range side change) and punish a later one
 * with a fresh jab. Walking toward the Worker always drags the pair into the better half,
 * walking away always leaves it, so the two directions repair both the band and the sum.
 * Returns the recorded events.
 */
async function drive(page, label, outDir, deadlineMs) {
  const events = [];
  const state = { dashes: 0, lastHeavy: 0, keys: { a: false, d: false, l: false }, mediumWatched: false, caught: false, success: false };
  const key = async (code, down) => {
    if (state.keys[code.toLowerCase()] === down) return;
    state.keys[code.toLowerCase()] = down;
    if (down) await page.keyboard.down(code); else await page.keyboard.up(code);
  };
  const releaseAll = async () => { await key('KeyA', false); await key('KeyD', false); await key('KeyL', false); };
  const toward = dir => (dir > 0 ? 'KeyA' : 'KeyD');
  const away = dir => (dir > 0 ? 'KeyD' : 'KeyA');
  const shot = async name => {
    await page.screenshot({ path: resolve(outDir, `${label}-${name}.png`) });
    return `${label}-${name}.png`;
  };
  const start = Date.now();
  let lastSample = await sample(page);
  let orderAtDash = 0;
  let lastTrace = 0;
  while (Date.now() - start < deadlineMs) {
    await sleep(40);
    const s = await sample(page);
    if (s.phase !== 'fighting') { if (s.phase === 'win' || s.phase === 'loss' || s.phase === 'draw') break; continue; }
    if (Date.now() - lastTrace > 2000) {
      lastTrace = Date.now();
      console.log(`${label}: t=${Math.round((Date.now() - start) / 1000)}s gap=${Math.round(s.gap)} sum=${Math.round(s.px + s.wx)} px=${Math.round(s.px)} wx=${Math.round(s.wx)} pAct=${s.pAct || '-'} wAct=${s.wAct || '-'} pReact=${s.pReact || '-'} wReact=${s.wReact || '-'} cd=${s.wDashCd.toFixed(1)}`);
    }
    const dir = Math.sign(s.px - s.wx) || 1;
    const { gain: ok, landing } = gain(s);
    const landingOk = dir > 0 ? landing <= ARENA.maxX : landing >= ARENA.minX;
    // A dash that just left: pick the answer to this attempt and try to catch the moment.
    // The first crossing from inside the medium band rides unimpeded — that is the
    // successful side change the issue asks to see; every other dash, close band included,
    // is punished with fresh jabs.
    if (s.wDash && !lastSample.wDash) {
      orderAtDash = Math.sign(lastSample.px - lastSample.wx) || 1;
      state.dashes++;
      const mediumStart = Math.round(s.gap) > 260 && Math.round(s.gap) <= 340;
      const punish = !(mediumStart && !state.mediumWatched);
      if (!punish) state.mediumWatched = true;
      events.push({
        kind: 'dash-start', n: state.dashes,
        gap: Math.round(s.gap), px: Math.round(s.px), wx: Math.round(s.wx),
        dir, gainPositive: ok, landingOk, landing: Math.round(landing),
        punishedWith: punish ? 'jab' : 'nothing',
      });
      console.log(`${label}: dash #${state.dashes} at gap ${Math.round(s.gap)} (gain ${ok}, landing ${landingOk}) → ${punish ? 'punish' : 'watch'}`);
      await releaseAll();
      events[events.length - 1].shot = await shot(`dash-${state.dashes}-start`);
    }
    // A dash that just ended: record how it ended and try to catch the pose.
    if (!s.wDash && lastSample.wDash) {
      const caught = !!s.wReact;
      const swapped = Math.sign(s.px - s.wx) !== orderAtDash;
      events.push({
        kind: caught ? 'caught' : 'finished', n: state.dashes,
        workerReaction: s.wReact, sidesSwapped: swapped,
        px: Math.round(s.px), wx: Math.round(s.wx), gapAfter: Math.round(s.gap),
      });
      console.log(`${label}: dash #${state.dashes} ${caught ? 'CAUGHT' : 'finished'} (sides swapped: ${swapped})`);
      await releaseAll();
      events[events.length - 1].shot = await shot(`dash-${state.dashes}-${caught ? 'caught' : 'landed'}`);
      // The route is done once a watched medium crossing landed uncaught on the far side
      // and a punished attempt was caught: both halves of the issue's evidence are in.
      const start = events.findLast(e => e.kind === 'dash-start' && e.n === state.dashes);
      const medium = start && start.gap > 260 && start.gap <= 340;
      if (caught) state.caught = true;
      if (!caught && swapped && medium) state.success = true;
      if (state.caught && state.success) break;
    }
    if (s.wReact && !lastSample.wReact) events.push({ kind: 'worker-hit', reaction: s.wReact, gap: Math.round(s.gap) });
    if (s.pAct === 'leadKick' && !lastSample.pAct) events.push({ kind: 'whiff-kick', gap: Math.round(s.gap), px: Math.round(s.px), wx: Math.round(s.wx) });
    // The punishment jabs: pressed again on every free tick while a later dash is in
    // flight and still on the Boxer's side of the pair, so a hitstun cannot swallow the
    // answer; once the Worker has crossed, a forward jab would whiff behind it.
    if (state.dashes >= 2 && s.wDash && !s.pAct && !s.pReact
      && Math.sign(s.px - s.wx) === orderAtDash) await page.keyboard.press('KeyJ', { delay: 40 });
    // Steering: bait from 292–318 px. That band sits below the Worker's sliding thrust
    // range (it answers recoveries only from 320 px out) and below its approach trigger,
    // so a tap there is a clean contactless execution the brain can watch while the
    // shared reach (340 px) still covers the crossing; the brain judges its own gain per
    // poll. A tap every half second keeps the Worker's approach frozen into a guard most
    // of the time, which keeps its leaning hurt zones away from the kicks. A wall behind
    // the Boxer kills the landing: escaping it outranks all.
    if (!s.wDash) {
      const inBand = s.gap >= 292 && s.gap <= 318;
      const sum = s.px + s.wx;
      const wantHigh = dir < 0; // dir < 0: gain needs sum > 1750; dir > 0: sum < 1450
      const marginOk = wantHigh ? sum > 1745 : sum < 1400;
      const wallHazard = dir > 0 ? s.px > ARENA.maxX - ARENA.clearance - 20 : s.px < ARENA.minX + ARENA.clearance + 20;
      if (inBand && Date.now() - state.lastHeavy > 450 && !s.pAct && !s.pReact) {
        state.lastHeavy = Date.now();
        await page.keyboard.press('KeyN', { delay: 40 });
      }
      if (wallHazard) {
        await key(away(dir), true); await key(toward(dir), false);
      } else if (!marginOk) {
        // Build the margin with a pure walk toward the Worker: the player's own walk is
        // faster than the Worker's chase, so the pair as a whole drifts into the half the
        // crossing gains, at +185 px of sum per second — without ever stopping the walk.
        // Kicks here would halt the walk for their whole animation and give the approach
        // back to the Worker, so this phase never taps. Below 260 px the Worker's arms
        // wake up, so the walk out of that zone outranks the build.
        if (s.gap < 260) { await key(away(dir), true); await key(toward(dir), false); }
        else { await key(toward(dir), true); await key(away(dir), false); }
        if (!wantHigh && s.gap < 230) await releaseAll();
      } else if (s.gap < 292) {
        await key(away(dir), true); await key(toward(dir), false);
      } else if (s.gap > 318) {
        await releaseAll();
      } else {
        await releaseAll();
      }
    }
    lastSample = s;
  }
  await releaseAll();
  // The per-frame log is the authoritative record: the drive ticks are far coarser than a
  // frame, so every dash is re-derived from the frames, with exact gaps and outcomes.
  const frames = await page.evaluate(() => window.__mu481 ?? []);
  writeFileSync(resolve(outDir, `${label}-frames.json`), JSON.stringify(frames));
  const clock = checkFightClock(frames);
  if (clock.problems.length) {
    for (const problem of clock.problems.slice(0, 5)) {
      const detail = problem.reason === 'decreased'
        ? `${problem.previous} → ${problem.value}`
        : `raw ${JSON.stringify(problem.clock ?? null)}`;
      console.error(`${label}: FIGHT CLOCK ${problem.reason} at frame ${problem.index} (${problem.phase}, round ${problem.round}): ${detail}`);
    }
    throw new Error(`${label}: ${clock.problems.length} fighting frames have a missing or invalid fight clock; ${label}-frames.json keeps the raw samples`);
  }
  const exact = [];
  let n = 0, startFrame = null, orderAt = 0;
  for (const f of frames) {
    if (f.phase !== 'fighting' || f.px === undefined) continue;
    if (f.wDash && !startFrame) {
      n++;
      startFrame = f;
      orderAt = Math.sign(f.px - f.wx) || 1;
      const dir = Math.sign(f.px - f.wx) || 1;
      const landing = f.px + dir * ARENA.clearance;
      const wb = dir > 0 ? f.wx - ARENA.minX : ARENA.maxX - f.wx;
      const wa = dir > 0 ? ARENA.maxX - landing : landing - ARENA.minX;
      exact.push({
        kind: 'dash', n, startTime: f.t, phase: f.wDash,
        gap: Math.round(Math.abs(f.px - f.wx)), px: Math.round(f.px), wx: Math.round(f.wx),
        dir, gainPositive: wa > wb, landing: Math.round(landing),
        shot: events.find(e => e.kind === 'dash-start' && e.n === n)?.shot,
      });
    } else if (!f.wDash && startFrame) {
      const caught = !!f.wReact;
      exact.push({
        kind: caught ? 'caught' : 'finished', n,
        endTime: f.t, workerReaction: f.wReact ?? '',
        sidesSwapped: Math.sign(f.px - f.wx) !== orderAt,
        gapAfter: Math.round(Math.abs(f.px - f.wx)),
        shot: events.find(e => (e.kind === 'caught' || e.kind === 'finished') && e.n === n)?.shot,
      });
      startFrame = null;
    }
  }
  console.log(`${label}: drive done, ${frames.length} frames, ${exact.length} exact dash records`);
  return { live: events, dashes: exact, clock };
}

async function openStory(page) {
  await page.goto(`${base}`);
  await page.locator('body[data-screen="menu"]').waitFor({ timeout: 30_000 });
  await page.locator('#new-game').click();
  // Skip every story scene with the real hold gesture until the fight itself loads.
  for (let i = 0; i < 6; i++) {
    const fighting = await page.evaluate(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting');
    if (fighting) return;
    const scene = page.locator('#game-scene');
    if (await scene.count()) {
      await page.waitForFunction(() => document.querySelector('#game-scene')?.getAttribute('data-load') === 'ready', null, { timeout: 30_000 }).catch(() => {});
      await page.locator('#stage').focus();
      await page.keyboard.down('Space');
      await sleep(900);
      await page.keyboard.up('Space');
      await sleep(120);
    }
  }
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 60_000 });
}

async function openVersus(page) {
  await page.goto(`${base}game.html`);
  await page.locator('#versus').click();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-ready-p1').click();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 60_000 });
}

async function route(label, open, outDir, deadlineMs = 90_000) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
  }));
  await page.addInitScript(SAMPLER);
  await open(page);
  await sleep(500);
  const where = await sample(page);
  console.log(`${label}: fighting at gap ${Math.round(where.gap)} (px ${Math.round(where.px)}, wx ${Math.round(where.wx)})`);
  const { dashes, clock } = await drive(page, label, outDir, deadlineMs);
  await context.close();
  return { dashes, clock };
}

// The watched medium crossing and the caught attempt are named with the finite model times
// their dash-start and outcome frames carried, so the summary can be placed on the round clock.
const crossingOf = dashes => {
  const index = dashes.findIndex((d, i) => d.kind === 'dash' && d.gap > 260 && d.gap <= 340
    && dashes[i + 1]?.kind === 'finished' && dashes[i + 1].n === d.n && dashes[i + 1].sidesSwapped);
  if (index < 0) return null;
  const dash = dashes[index], outcome = dashes[index + 1];
  return {
    n: dash.n, startTime: dash.startTime, endTime: outcome.endTime,
    gap: dash.gap, gainPositive: dash.gainPositive, sidesSwapped: outcome.sidesSwapped,
  };
};
const caughtOf = dashes => {
  const index = dashes.findIndex(d => d.kind === 'caught');
  if (index < 0) return null;
  const outcome = dashes[index];
  const dash = dashes.slice(0, index).reverse().find(d => d.kind === 'dash' && d.n === outcome.n);
  if (!dash) return null;
  return {
    n: outcome.n, startTime: dash.startTime, endTime: outcome.endTime,
    gap: dash.gap, workerReaction: outcome.workerReaction, sidesSwapped: outcome.sidesSwapped,
  };
};

// Each route gets up to three live attempts; the attempt that shows the watched medium
// crossing land uncaught on the far side AND a punished attempt caught wins, and its
// frames and screenshots are promoted to the evidence folder.
for (const [label, open] of [['story', openStory], ['versus', openVersus]]) {
  let best = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const attemptDir = resolve(out, `${label}-attempt${attempt}`);
    mkdirSync(attemptDir, { recursive: true });
    const { dashes, clock } = await route(label, open, attemptDir);
    const hasSuccess = dashes.some((d, i) => d.kind === 'dash' && d.gap > 260 && d.gap <= 340
      && dashes[i + 1]?.kind === 'finished' && dashes[i + 1].n === d.n && dashes[i + 1].sidesSwapped);
    const hasCaught = dashes.some(d => d.kind === 'caught');
    const score = (hasSuccess ? 1 : 0) + (hasCaught ? 1 : 0);
    console.log(`${label}: attempt ${attempt} score ${score} (medium side change ${hasSuccess}, caught attempt ${hasCaught})`);
    if (!best || score > best.score) best = { score, attemptDir, dashes, clock, hasSuccess, hasCaught, attempt };
    if (score === 2) break;
  }
  console.log(`${label}: best attempt ${best.attempt} (score ${best.score})`);
  writeFileSync(resolve(out, `${label}-frames.json`), readFileSync(resolve(best.attemptDir, `${label}-frames.json`)));
  for (const f of readdirSync(best.attemptDir)) if (f.endsWith('.png')) copyFileSync(resolve(best.attemptDir, f), resolve(out, f));
  results[label] = {
    clock: best.clock,
    dashes: best.dashes,
    crossing: crossingOf(best.dashes),
    caught: caughtOf(best.dashes),
  };
}
writeFileSync(resolve(out, 'capture-summary.json'), JSON.stringify({ story: results.story, versus: results.versus, arena: ARENA }, null, 2));
console.log('summary written to', resolve(out, 'capture-summary.json'));
await browser.close();
