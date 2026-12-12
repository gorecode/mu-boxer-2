// Evidence capture for #481: the CPU Worker's medium-range space-gain dash on the two
// real routes. Route A is the story fight (root → new game → intro → prologue → worker
// scene), route B is Versus Against CPU. On each route the Boxer baits with whiffed lead
// kicks from a 260–340 px gap inside the gain-positive half of the arena: the first
// gain-positive medium crossing is left alone (the successful medium-range side change),
// every other attempt is punished with fresh jabs (the caught attempt).
//
// #488: the drive records the response it gave each dash, and dash-evidence.ts derives
// the outcome, gap, gain, sides and catch placement from the sampled frames. Each route
// must carry both examples separately — a watched, gain-positive medium crossing that
// landed uncaught, and a punished attempt that was caught. Up to three attempts are
// preserved on disk; if both examples are still missing the summary says `incomplete`
// and the process exits nonzero instead of publishing an ordinary summary.
//
// Every fighting frame must carry the round clock, nondecreasing inside its round with
// hitstop repeats allowed; a missing or invalid clock is an incomplete route and keeps
// the offending frames. Usage: node tests/capture-issue-481.mjs <baseUrl> <outDir>
import { chromium } from '@playwright/test';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildCaptureSummary, DASH_ARENA, dashGain, validateRoute } from './dash-evidence.ts';
import { setupProblems } from './dash-setup.ts';
import { planSteering } from './dash-steer.ts';

const base = process.argv[2] ?? 'http://127.0.0.1:4291/';
const out = process.argv[3] ?? '/tmp/opencode/issue-481/shots';
mkdirSync(out, { recursive: true });
const results = {};
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });

const ARENA = DASH_ARENA;

/** The launch the Versus route must produce: the human Boxer against the CPU Worker (#625). */
const VERSUS_LINEUP = { p1: 'boxer', p2: 'worker', p2Controller: 'ai' };

/** A wrong launch: the capture stops at setup instead of recording a route it cannot measure. */
class SetupError extends Error {}

/** The launched match as the live fight host announces it. */
const launchedLineup = page => page.evaluate(() => {
  const canvas = document.querySelector('#arena');
  const host = document.querySelector('.versus-fight');
  return {
    p1: canvas?.dataset.playerCharacter ?? '',
    p2: canvas?.dataset.workerCharacter ?? '',
    p2Controller: host?.dataset.p2Controller ?? '',
  };
});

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
const gain = s => dashGain(s.px, s.wx);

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
  const state = {
    dashes: 0, lastHeavy: 0, keys: { a: false, d: false, l: false },
    mediumWatched: false, current: null, responses: [], caught: false, success: false,
  };
  const key = async (code, down) => {
    if (state.keys[code.toLowerCase()] === down) return;
    state.keys[code.toLowerCase()] = down;
    if (down) await page.keyboard.down(code); else await page.keyboard.up(code);
  };
  const releaseAll = async () => { await key('KeyA', false); await key('KeyD', false); await key('KeyL', false); };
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
    // Steering: bait from 292–318 px. That band sits below the Worker's sliding thrust
    // range (it answers recoveries only from 320 px out) and below its approach trigger,
    // so a tap there is a clean contactless execution the brain can watch while the
    // shared reach (340 px) still covers the crossing; the brain judges its own gain per
    // poll. A tap every half second keeps the Worker's approach frozen into a guard most
    // of the time, which keeps its leaning hurt zones away from the kicks. A wall behind
    // the Boxer kills the landing: escaping it outranks all, so the plan walks inward and
    // taps nothing until the landing has room again (#524).
    const plan = s.wDash ? null : planSteering({
      px: s.px, wx: s.wx, free: !s.pAct && !s.pReact, tapDue: Date.now() - state.lastHeavy > 450,
    });
    if (Date.now() - lastTrace > 2000) {
      lastTrace = Date.now();
      console.log(`${label}: t=${Math.round((Date.now() - start) / 1000)}s gap=${Math.round(s.gap)} sum=${Math.round(s.px + s.wx)} px=${Math.round(s.px)} wx=${Math.round(s.wx)} pAct=${s.pAct || '-'} wAct=${s.wAct || '-'} pReact=${s.pReact || '-'} wReact=${s.wReact || '-'} cd=${s.wDashCd.toFixed(1)} steer=${plan?.reason ?? 'dash'}`);
    }
    // A dash that just left: pick the answer to this attempt and try to catch the moment.
    // The first gain-positive crossing from inside the medium band rides unimpeded — that
    // is the successful side change the issue asks to see; every other dash, close band
    // included, is punished with fresh jabs. The dash startup freezes both bodies, so the
    // pre-dash sample still carries the true start gap and the gain verdict.
    if (s.wDash && !lastSample.wDash) {
      const before = s.wDash.startsWith('startup') ? s : lastSample;
      const startGap = Math.round(before.gap);
      const verdict = gain(before);
      // Leave a 5 px margin at each end of the drive's watch band so a sampled start
      // gap can never put the watched dash outside the 260–340 px acceptance band.
      const mediumStart = startGap > ARENA.closeGap + 5 && startGap <= ARENA.maxGap - 5;
      const watched = mediumStart && verdict.gain && !state.mediumWatched;
      if (watched) state.mediumWatched = true;
      orderAtDash = verdict.dir;
      state.dashes++;
      state.responses.push(watched ? 'watch' : 'punish');
      state.current = { watched };
      events.push({
        kind: 'dash-start', n: state.dashes,
        gap: startGap, px: Math.round(before.px), wx: Math.round(before.wx),
        dir: verdict.dir, gainPositive: verdict.gain,
        landingOk: verdict.dir > 0 ? verdict.landing <= ARENA.maxX : verdict.landing >= ARENA.minX,
        landing: Math.round(verdict.landing),
        response: watched ? 'watch' : 'punish',
      });
      console.log(`${label}: dash #${state.dashes} at gap ${startGap} (gain ${verdict.gain}) → ${watched ? 'watch' : 'punish'}`);
      await releaseAll();
      // The punish jab leaves before the screenshot: its 0.08 s windup must still cover
      // the crossing, and a 0.2–0.3 s screenshot would let the Worker land behind first.
      if (!watched) await page.keyboard.press('KeyJ', { delay: 40 });
      events[events.length - 1].shot = await shot(`dash-${state.dashes}-start`);
    }
    // A dash that just ended: record how it ended and try to catch the pose.
    if (!s.wDash && lastSample.wDash) {
      const caught = !!s.wReact;
      const endDir = Math.sign(s.px - s.wx);
      const swapped = endDir !== 0 && endDir !== orderAtDash;
      const current = state.current ?? { watched: false };
      events.push({
        kind: caught ? 'caught' : 'finished', n: state.dashes,
        response: current.watched ? 'watch' : 'punish',
        workerReaction: s.wReact, sidesSwapped: swapped,
        catchTiming: caught ? (swapped ? 'after-swap' : 'before-swap') : null,
        px: Math.round(s.px), wx: Math.round(s.wx), gapAfter: Math.round(s.gap),
      });
      console.log(`${label}: dash #${state.dashes} ${caught ? 'CAUGHT' : 'finished'} (sides swapped: ${swapped}${caught ? `, ${swapped ? 'after' : 'before'}-swap` : ''})`);
      await releaseAll();
      events[events.length - 1].shot = await shot(`dash-${state.dashes}-${caught ? 'caught' : 'landed'}`);
      // The route is done once a watched medium crossing landed uncaught on the far side
      // and a separately punished attempt was caught: both halves of the evidence are in.
      if (!current.watched && caught) state.caught = true;
      if (current.watched && !caught && swapped) state.success = true;
      state.current = null;
      if (state.caught && state.success) break;
    }
    if (s.wReact && !lastSample.wReact) events.push({ kind: 'worker-hit', reaction: s.wReact, gap: Math.round(s.gap) });
    if (s.pAct === 'leadKick' && !lastSample.pAct) events.push({ kind: 'whiff-kick', gap: Math.round(s.gap), px: Math.round(s.px), wx: Math.round(s.wx) });
    // Keep answering the punished dash until it ends: the Boxer's own bait recovery can
    // swallow the first jab, and once the Worker has crossed the free Boxer turns and a
    // fresh jab catches the dash recovery — the after-swap case the summary must keep.
    if (state.current && !state.current.watched && s.wDash && lastSample.wDash
      && !s.pAct && !s.pReact) await page.keyboard.press('KeyJ', { delay: 40 });
    // Apply the plan: a tap first, then the walk keys it asks for.
    if (plan) {
      if (plan.bait) {
        state.lastHeavy = Date.now();
        await page.keyboard.press('KeyN', { delay: 40 });
      }
      await key('KeyA', plan.left);
      await key('KeyD', plan.right);
    }
    lastSample = s;
  }
  await releaseAll();
  // The per-frame log is authoritative for every outcome: dash-evidence.ts derives the
  // starts, gaps, gain, sides and catches from it, then validates the two required
  // examples. A failing clock or a missing example is an incomplete route, not a throw.
  const frames = await page.evaluate(() => window.__mu481 ?? []);
  writeFileSync(resolve(outDir, `${label}-frames.json`), JSON.stringify(frames));
  const evidence = validateRoute(frames, state.responses);
  for (const problem of evidence.problems) console.error(`${label}: ${problem.code}: ${problem.detail}`);
  const seen = evidence.dashes
    .map(d => `#${d.n} ${d.response} gap ${d.gap} gain ${d.gainPositive} → ${d.outcome}${d.catchTiming ? ` (${d.catchTiming})` : ''}`)
    .join('; ');
  console.log(`${label}: drive done, ${frames.length} frames, ${evidence.dashes.length} frame-derived dashes${seen ? `: ${seen}` : ''}`);
  return { live: events, evidence };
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
  // The open CPU pick answers through the human's own token: point it at the
  // Worker instead of confirming whichever opponent the cursor starts on (#625).
  await page.locator('#versus-card-worker').click();
  await page.waitForFunction(() => document.querySelector('#versus-card-worker')?.getAttribute('data-p2') === 'cursor', null, { timeout: 10_000 });
  await page.locator('#versus-ready-p2').click();
  await page.waitForFunction(() => document.querySelector('#arena')?.getAttribute('data-phase') === 'fighting', null, { timeout: 60_000 });
}

async function route(label, open, outDir, deadlineMs = 90_000, expected = null) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'ru', deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
  }));
  await page.addInitScript(SAMPLER);
  await open(page);
  if (expected) {
    const launched = await launchedLineup(page);
    const problems = setupProblems(launched, expected);
    if (problems.length) {
      await context.close();
      throw new SetupError(`${label}: wrong launch — ${problems.join('; ')}`);
    }
    console.log(`${label}: launched ${launched.p1} vs ${launched.p2} (p2 ${launched.p2Controller})`);
  }
  await sleep(500);
  const where = await sample(page);
  console.log(`${label}: fighting at gap ${Math.round(where.gap)} (px ${Math.round(where.px)}, wx ${Math.round(where.wx)})`);
  const { evidence, live: events } = await drive(page, label, outDir, deadlineMs);
  await context.close();
  return { evidence, events };
}

/** Attaches the screenshots the drive took to the frame-derived dash records. */
function withShots(evidence, events) {
  const shots = new Map();
  for (const event of events) {
    if (!event.shot) continue;
    const current = shots.get(event.n) ?? {};
    if (event.kind === 'dash-start') current.start = event.shot;
    else if (event.kind === 'caught' || event.kind === 'finished') current.outcome = event.shot;
    shots.set(event.n, current);
  }
  const dashes = evidence.dashes.map(dash => shots.has(dash.n) ? { ...dash, shot: shots.get(dash.n) } : dash);
  const byNumber = n => dashes.find(dash => dash.n === n) ?? null;
  return {
    ...evidence,
    dashes,
    crossing: evidence.crossing ? byNumber(evidence.crossing.n) : null,
    caught: evidence.caught ? byNumber(evidence.caught.n) : null,
  };
}

const attemptSummary = attempts => attempts.map(attempt => ({
  attempt: attempt.attempt,
  status: attempt.evidence?.status ?? 'error',
  problems: attempt.evidence?.problems ?? [{ code: 'attempt-error', detail: attempt.error }],
}));

// Each route gets up to three live attempts; every attempt keeps its frames, screenshots
// and classified evidence on disk for diagnosis. The first attempt that shows BOTH
// examples wins and is promoted to the evidence folder; after three misses the route
// stays incomplete and the capture exits nonzero.
for (const [label, open, expected] of [['story', openStory, null], ['versus', openVersus, VERSUS_LINEUP]]) {
  const attempts = [];
  for (let attempt = 1; attempt <= 3; attempt++) {
    const attemptDir = resolve(out, `${label}-attempt${attempt}`);
    mkdirSync(attemptDir, { recursive: true });
    try {
      const { evidence, events } = await route(label, open, attemptDir, 90_000, expected);
      const record = withShots(evidence, events);
      writeFileSync(resolve(attemptDir, `${label}-evidence.json`), JSON.stringify(record, null, 2));
      attempts.push({ attempt, attemptDir, evidence: record });
      console.log(`${label}: attempt ${attempt} ${record.status}${record.problems.length ? ` (${record.problems.map(problem => problem.code).join(', ')})` : ' (both examples)'}`);
      if (record.status === 'complete') break;
    } catch (error) {
      // A wrong launch fails the run at setup: retrying the same route would only
      // record more frames of a match this capture cannot measure (#625).
      if (error instanceof SetupError) {
        console.error(`SETUP ERROR: ${error.message}`);
        await browser.close();
        process.exit(2);
      }
      const detail = `${error?.stack ?? error}`;
      attempts.push({ attempt, attemptDir, error: detail });
      console.error(`${label}: attempt ${attempt} failed: ${detail}`);
    }
  }
  const complete = attempts.find(attempt => attempt.evidence?.status === 'complete');
  const best = complete ?? attempts
    .filter(attempt => attempt.evidence)
    .sort((a, b) => (b.evidence.caught ? 1 : 0) + (b.evidence.crossing ? 1 : 0)
      - ((a.evidence.caught ? 1 : 0) + (a.evidence.crossing ? 1 : 0)))[0];
  if (!best) {
    const detail = attempts.map(attempt => `attempt ${attempt.attempt}: ${attempt.error ?? 'no evidence'}`).join(' | ');
    results[label] = {
      status: 'incomplete', dashes: [], crossing: null, caught: null,
      problems: [{ code: 'attempt-error', detail }],
      clock: { frames: 0, segments: [], problems: [] },
      attempt: null, attempts: attemptSummary(attempts),
    };
    continue;
  }
  console.log(`${label}: selected attempt ${best.attempt} (${best.evidence.status})`);
  writeFileSync(resolve(out, `${label}-frames.json`), readFileSync(resolve(best.attemptDir, `${label}-frames.json`)));
  for (const f of readdirSync(best.attemptDir)) if (f.endsWith('.png')) copyFileSync(resolve(best.attemptDir, f), resolve(out, f));
  results[label] = { ...best.evidence, attempt: best.attempt, attempts: attemptSummary(attempts) };
}

const summary = buildCaptureSummary({ story: results.story, versus: results.versus });
writeFileSync(resolve(out, 'capture-summary.json'), JSON.stringify(summary, null, 2));
console.log('summary written to', resolve(out, 'capture-summary.json'), `(${summary.status})`);
await browser.close();
if (summary.status !== 'complete') {
  for (const label of ['story', 'versus']) {
    for (const problem of summary[label].problems) console.error(`${label}: ${problem.code}: ${problem.detail}`);
  }
  console.error(`EVIDENCE INCOMPLETE: ${summary.exitCode}`);
  process.exitCode = summary.exitCode;
}
