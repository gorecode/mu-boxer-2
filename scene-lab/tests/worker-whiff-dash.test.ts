import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { createFight, idleInput, stepFight, type Fight, type Input } from '../src/fight/model.ts';

const dt = 1 / 120;

/**
 * The medium-range space-gain dash of the CPU Worker (#481): above the pinned close band a
 * visible, still-recovering whiff inside the shared 340 px reach lets the cornered Worker
 * cross without the pinned meter — but only when the crossing leaves more room behind it.
 * The close-band contract, the attempt's vulnerability and the shared dash rule itself stay
 * exactly as #441/#447 left them.
 *
 * The whiff-drive scenarios run the warm-up profile: its zero approach speed freezes the
 * pair, so the gap under the drive is the gap the policy judged. The street cadence and the
 * pressure path are covered by the close-band test below, the policy units and the real
 * routes captured for the issue.
 */

/** Two fighters facing each other at explicit spots; the Worker is the AI seat. */
function pair(workerX: number, playerX: number, difficulty: 'warmup' | 'street' = 'warmup'): Fight {
  const s = createFight(difficulty, true);
  s.phase = 'fighting'; s.training.dummy = 'cpu';
  s.worker.x = workerX; s.player.x = playerX;
  const facing: 1 | -1 = playerX > workerX ? -1 : 1;
  s.player.facing = facing; s.worker.facing = -facing as 1 | -1;
  s.aiWait = 0; s.brain.timer = 0;
  return s;
}
/** The Worker cornered at one wall with the Boxer at a chosen gap; `mirror` swaps the walls. */
function cornered(gap: number, mirror = false): Fight {
  const workerX = mirror ? combatData.arena.minX : combatData.arena.maxX;
  return pair(workerX, mirror ? workerX + gap : workerX - gap);
}

/** What one run saw: every dash start with the gap it began at, and how each attempt ended. */
interface Seen { dashes: number; gaps: number[]; finished: number; caught: number; workerHits: number }

/** Steps the fight under `script`, recording dash starts, uncaught crossings and catches. */
function run(s: Fight, seconds: number, script: (s: Fight, step: number, seen: Seen) => Partial<Input>): Seen {
  const seen: Seen = { dashes: 0, gaps: [], finished: 0, caught: 0, workerHits: 0 };
  let dashLive = false, orderAtDashStart = 0;
  for (let step = 0; step < Math.round(seconds / dt); step++) {
    const wasDashing = s.worker.dash !== null;
    const orderBefore = Math.sign(s.worker.x - s.player.x);
    stepFight(s, { ...idleInput(), ...script(s, step, seen) }, dt);
    if (!wasDashing && s.worker.dash) { seen.dashes++; dashLive = true; orderAtDashStart = orderBefore; seen.gaps.push(Math.round(Math.abs(s.player.x - s.worker.x))); }
    if (dashLive && s.worker.dash === null) {
      dashLive = false;
      // #447: a connecting strike cancels the dash (caught); only an attempt no strike touches
      // finishes on the other side of its start.
      if (s.worker.reaction !== null) { seen.caught++; }
      else if (Math.sign(s.worker.x - s.player.x) !== orderAtDashStart) seen.finished++;
    }
    for (const event of s.events) if (event.type === 'hit' && event.target === 'worker') seen.workerHits++;
  }
  return seen;
}

/** One heavy press every 100 steps until the first dash leaves, then silence. */
const whiffUntilDash = (_s: Fight, step: number, seen: Seen): Partial<Input> =>
  seen.dashes === 0 && step % 100 === 0 ? { attackPressed: 'heavy' } : {};
/** The heavy stream keeps going whatever the Worker answers. */
const whiffForever = (_s: Fight, step: number): Partial<Input> => (step % 100 === 0 ? { attackPressed: 'heavy' } : {});

test('a whiffed heavy at medium range sends the cornered Worker across, on both sides of the arena', () => {
  for (const mirror of [false, true]) {
    const s = cornered(300, mirror);
    const hpAtStart = s.worker.hp;
    const seen = run(s, 4, whiffUntilDash);
    const side = mirror ? ' (left wall)' : '';
    assert.ok(seen.dashes >= 1, `warmup${side}: the whiff opened the dash`);
    const gap = seen.gaps[0]!;
    assert.ok(gap > 260 && gap <= 340, `warmup${side}: the dash started inside the medium band, at ${gap} px`);
    assert.equal(seen.caught, 0, `warmup${side}: the silenced stream touches no attempt`);
    assert.equal(seen.finished, 1, `warmup${side}: the attempt crosses uncaught`);
    assert.equal(seen.workerHits, 0, 'the whiffed heavies never connected');
    assert.equal(s.worker.reaction, null);
    assert.equal(s.worker.dash, null);
    assert.equal(Math.sign(s.worker.facing), -Math.sign(s.worker.x - s.player.x), 'the Worker ended facing the Boxer on the new side');
    assert.equal(s.worker.hp, hpAtStart, 'a clean crossing costs no HP');
  }
});

test('the shared reach boundary: 340 px is still eligible, one pixel more is never answered', () => {
  // Exactly at the shared limit the whiff still opens the dash.
  const atLimit = run(cornered(340), 3, whiffUntilDash);
  assert.ok(atLimit.dashes >= 1, 'the dash starts at the shared 340 px boundary');
  assert.equal(atLimit.gaps[0], 340);
  assert.equal(atLimit.finished, 1, 'the boundary attempt crosses uncaught');
  // One pixel beyond it the shared rule refuses every attempt, and the whiff cannot help.
  const beyond = run(cornered(341), 3, whiffForever);
  assert.equal(beyond.dashes, 0, 'beyond the shared reach no whiff opens the dash');
});

test('no landing room: a crossing into the far wall is never tried', () => {
  // The Boxer stands at the far wall, so the committed travel would land beyond the arena.
  const s = pair(combatData.arena.maxX - 300, combatData.arena.maxX);
  const seen = run(s, 3, whiffForever);
  assert.equal(seen.dashes, 0, 'the shared rule refused the landing, so the whiff opens nothing');
});

test('no positional gain: a crossing that ends with less room behind is never tried', () => {
  // Mid-arena, Boxer to the right: the landing keeps barely any room behind, the start has plenty.
  const s = pair(900, 1200);
  const seen = run(s, 3, whiffForever);
  assert.equal(seen.dashes, 0, 'a losing crossing is not an answer to the whiff');
});

test('no eligible recovery and a fresh execution: only the live visible recovery opens the dash', () => {
  const s = cornered(341);
  const heavyLive = (t: number): boolean => t >= 0 && t < .65; // windup .25 + active .12 + recovery .28
  let dashStep = -1, stepOf = 0;
  const step = (press: boolean): void => {
    stepFight(s, { ...idleInput(), ...(press ? { attackPressed: 'heavy' as const } : {}) }, dt);
    // Test device: the Worker's own attack rhythm is frozen, so the poll's judgment — not its
    // poke cadence — decides every phase. The dash acting half does not read this clock.
    s.aiWait = Math.max(s.aiWait, .01);
    if (dashStep < 0 && s.worker.dash) dashStep = stepOf;
  };
  // Phase 1 (steps 0..143): the drive sits one pixel beyond the shared reach, so the heavy's
  // whole life — live recovery included — is ineligible and nothing may answer it.
  s.player.x = s.worker.x - 341; s.player.facing = 1; s.worker.facing = -1;
  for (stepOf = 0; stepOf <= 143; stepOf++) step(stepOf === 0);
  assert.equal(dashStep, -1, 'the out-of-reach whiff stayed unanswered through its whole life');
  // Phase 2 (steps 144..209): the Boxer steps into the band while the heavy is long over.
  // Stepping is a test device: the pair of positions is all the brain ever observes. Every
  // poll now sees a cold corpse — never a window.
  s.player.x = s.worker.x - 300;
  for (; stepOf <= 209; stepOf++) step(false);
  assert.equal(dashStep, -1, 'the ended execution opens nothing at an eligible gap');
  // Phase 3 (steps 210..285): the fresh heavy runs its windup and active frames — no poll
  // may answer those either.
  for (; stepOf <= 285; stepOf++) step(stepOf === 210);
  assert.equal(s.player.action?.kind, 'heavy', 'the fresh heavy really started');
  assert.equal(dashStep, -1, 'the fresh execution in windup and active opens nothing');
  // Phase 4: its own recovery is the live visible whiff — that one opens the dash.
  const before = stepOf;
  for (; stepOf <= 380 && dashStep < 0; stepOf++) step(false);
  assert.ok(dashStep > 0, 'the live recovery of the fresh heavy opened the dash');
  const gapAtDash = Math.round(Math.abs(s.player.x - s.worker.x));
  assert.ok(gapAtDash > 260 && gapAtDash <= 340, `the dash judged the real gap (${gapAtDash} px)`);
  assert.ok(heavyLive((dashStep - 210) * dt) === false, 'the dash waited past the windup and active frames');
  assert.ok(dashStep - before < Math.round(.5 / dt), 'the recovery window was answered while it was still fresh');
});

test('the caught attempt: a fresh jab into the crossing cancels it, swaps no sides and costs real HP', () => {
  const s = cornered(300);
  const hpAtStart = s.worker.hp;
  let jabAtDash = false, dashSeen = false, caught = false, swappedAtCatch = false;
  for (let step = 0; step < Math.round(4 / dt) && !caught; step++) {
    const wasDashing = s.worker.dash !== null;
    const orderBefore = Math.sign(s.worker.x - s.player.x);
    // The heavy stream whiffs until the dash leaves; the very next instant the Boxer jabs.
    const press = !dashSeen && step % 100 === 0 ? { attackPressed: 'heavy' as const }
      : wasDashing && !jabAtDash ? (jabAtDash = true, { attackPressed: 'jab' as const }) : {};
    stepFight(s, { ...idleInput(), ...press }, dt);
    if (!wasDashing && s.worker.dash) dashSeen = true;
    if (dashSeen && s.worker.dash === null) {
      caught = s.worker.reaction !== null;
      swappedAtCatch = Math.sign(s.worker.x - s.player.x) !== orderBefore;
    }
  }
  assert.equal(dashSeen, true, 'the Worker really tried the medium crossing');
  assert.equal(caught, true, 'the fresh jab caught the attempt');
  assert.equal(swappedAtCatch, false, 'a caught attempt swaps no sides');
  assert.equal(s.worker.dash, null);
  assert.ok(s.worker.hp < hpAtStart, 'the catch dealt real damage');
});

test('the close-band contract is intact: real pressure still escapes the corner, silence never does', () => {
  // Continuous close pressure keeps its metered escape (#441): the Worker pinned at the wall
  // under a real sweep stream still answers with the dash.
  const pinned = pair(combatData.arena.maxX, combatData.arena.maxX - 140, 'street');
  const pressured = run(pinned, 5, (_s, step) => (step % 70 === 0 ? { attackPressed: 'crouchSweep' } : {}));
  assert.ok(pressured.dashes >= 1, 'the metered corner escape still fires under real pressure');
  assert.ok(pressured.workerHits > 0, 'the pressure was real');
  // Silence keeps the corner: with nothing connecting and nothing defending, no dash at all.
  const quiet = run(pair(combatData.arena.maxX, combatData.arena.maxX - 140, 'street'), 3, () => ({}));
  assert.equal(quiet.dashes, 0, 'an idle Boxer at close range opens no dash');
});
