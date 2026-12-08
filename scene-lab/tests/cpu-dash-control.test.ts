import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { dashPhase } from '../src/fight/dash.ts';
import { createFight, idleInput, stepFight, type Fight } from '../src/fight/model.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';

const dt = 1 / 120;

/** The issue's pinned scene (#447): the Worker held at its right wall, the Boxer 140 px away, both AI timers at zero. */
function pinned(): Fight {
  const s = createFight('street', true);
  s.phase = 'fighting'; s.training.dummy = 'cpu';
  s.worker.x = combatData.arena.maxX; s.worker.facing = -1; s.player.x = combatData.arena.maxX - 140; s.player.facing = 1;
  s.aiWait = 0; s.brain.timer = 0;
  return s;
}

/** The audit's drive (#447): a crouching sweep every 70 simulation steps; the first CPU dash starts at zero-based step 217. */
function driveToDash(s: Fight): number {
  for (let step = 0; step < 400; step++) {
    stepFight(s, { ...idleInput(), attackPressed: step % 70 === 0 ? 'crouchSweep' : undefined }, dt);
    if (s.worker.dash) return step;
  }
  return -1;
}

/**
 * One step of a dash in flight belongs to the dash alone (#447): the brain must not guard,
 * crouch or attack, and only travel may move the body. `before` is the phase read before the
 * step; a step that straddles a phase boundary executes the fraction of the travel it spans,
 * so movement is allowed whenever either side of the step is the travel. Returns the phase
 * after the step.
 */
function assertDashStep(s: Fight, previous: number, step: number, before: string): string {
  const after = dashPhase(s.worker.dash)!;
  assert.equal(s.worker.blocking, false, `step ${step} ${before}: the brain must not guard during the dash`);
  assert.equal(s.worker.crouch, false, `step ${step} ${before}: the brain must not crouch during the dash`);
  assert.equal(s.worker.action, null, `step ${step} ${before}: the brain must not attack during the dash`);
  const drift = Math.abs(s.worker.x - previous);
  if (before === 'travel' || after === 'travel') {
    assert.ok(drift <= combatData.dash.speed * dt + 1e-9, `step ${step}: only the dash itself may move the body (${drift} px)`);
  } else {
    assert.equal(s.worker.x, previous, `step ${step} ${before}→${after}: no ordinary movement outside the travel`);
  }
  return after;
}

test('the CPU dash owns every phase: no guard, no crouch, no ordinary movement, no attack (#447)', () => {
  const s = pinned();
  assert.equal(driveToDash(s), 217, 'the audit drive starts the first CPU dash at step 217');
  assert.ok(s.worker.dash);
  // The drive leaves a sweep in flight; removing it makes this run the uninterrupted escape.
  // The caught attempt under that same sweep is pinned by the moment replay below.
  s.player.action = null;
  const hpAtDash = s.worker.hp;
  const phases: string[] = [];
  let previous = s.worker.x, steps = 0;
  while (s.worker.dash && steps < 120) {
    const phase = dashPhase(s.worker.dash)!;
    stepFight(s, idleInput(), dt);
    steps++;
    if (!s.worker.dash) break;
    phases.push(assertDashStep(s, previous, steps, phase));
    previous = s.worker.x;
  }
  assert.deepEqual([...new Set(phases)], ['startup', 'travel', 'recovery'], 'the escape ran through every phase');
  assert.equal(s.worker.dash, null);
  assert.equal(Math.sign(s.worker.x - s.player.x), -1, 'the uninterrupted escape swapped sides');
  assert.equal(s.worker.facing, 1, 'the worker turned to the new side');
  assert.equal(s.worker.reaction, null);
  assert.equal(s.worker.hp, hpAtDash, 'a clean escape costs no HP');
  // The acting clocks kept running inside the dash: the Worker can act right after the recovery.
  let acted = -1;
  for (let i = 0; i < 120 && acted < 0; i++) {
    stepFight(s, idleInput(), dt);
    if (s.worker.action) acted = i;
  }
  assert.ok(acted >= 0, 'the Worker acts after the recovery');
});

test('the imported moment replays unguarded and its timed sweep catches the Worker (#447)', () => {
  const s = pinned();
  assert.equal(driveToDash(s), 217);
  // The deterministic drive regenerates the exact moment the audit captured for 5e17937 as
  // cpu-dash-start.json (state, profile and options are byte-identical), so this replay is
  // the imported file on the current rules identity.
  const moment = serializeTrainingSnapshot(s, { speed: 1, hitboxes: false });
  const replay = restoreTrainingSnapshot(parseTrainingSnapshot(moment));
  assert.ok(replay.worker.dash, 'the restored moment carries the dash in flight');
  const phases: string[] = [];
  let previous = replay.worker.x, steps = 0, caught = -1;
  while (replay.worker.dash && steps < 80) {
    const phase = dashPhase(replay.worker.dash)!;
    stepFight(replay, idleInput(), dt);
    steps++;
    if (caught < 0 && replay.events.some(event => event.type === 'hit' && event.target === 'worker')) caught = steps;
    if (!replay.worker.dash) break;
    phases.push(assertDashStep(replay, previous, steps, phase));
    previous = replay.worker.x;
  }
  // The bug's own signatures are gone: step 1 guarded during startup and step 31 started a
  // shove in travel on the captured revision; now the dash carries no stance and no attack.
  assert.deepEqual([...new Set(phases)], ['startup', 'travel'], 'the replay ran unguarded through startup and travel');
  // A correctly timed strike catches the unguarded Worker: the moment's own sweep connects.
  assert.ok(caught > 0, 'the sweep in flight caught the dasher');
  assert.equal(replay.worker.dash, null, 'the connected strike cancelled the dash');
  assert.notEqual(replay.worker.reaction, null, 'the Worker took the reaction');
  assert.ok(replay.worker.hp < replay.worker.maxHp, 'the catch dealt real damage');
  assert.equal(Math.sign(replay.worker.x - replay.player.x), 1, 'a caught attempt swaps no sides');
});
