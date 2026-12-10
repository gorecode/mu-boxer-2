import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { DASH_CLAMP_LIMIT, decideDash, initialDashMemory, type DashObservation } from '../src/fight/dash-policy.ts';
import { difficultyProfiles } from '../src/fight/difficulty.ts';
import { dashPhase } from '../src/fight/dash.ts';
import { createFight, idleInput, moves, stepFight, type Fight, type FightEvent, type Input } from '../src/fight/model.ts';

const dt = 1 / 120;
const params = difficultyProfiles.street.dash;

function observation(overrides: Partial<DashObservation> = {}): DashObservation {
  return {
    time: 1, distance: 140, atWall: true, selfCanAct: true, available: true, whiffWindow: false, liveWhiffWindow: false, defendWindow: false,
    repeatConfirmed: false, historyHits: 0, opponentAttacking: false, positionalGain: true, mistake: false, ...overrides,
  };
}

test('the escape policy needs a pinned worker, a real window and a filled meter', () => {
  // Nothing pinned: the meter decays and no attempt is asked for.
  const free = decideDash(params, observation({ atWall: false, distance: 600 }), { clamp: 2, intent: false });
  assert.equal(free.memory.clamp, 1); assert.equal(free.memory.intent, false);
  // Pinned by the wall and attacked, but no window yet: the meter fills without an attempt.
  let memory = initialDashMemory();
  for (let i = 0; i < params.clamp - 1; i++) memory = decideDash(params, observation({ opponentAttacking: true }), memory).memory;
  assert.equal(memory.clamp, params.clamp - 1); assert.equal(memory.intent, false);
  // The next pinned observation with a window asks for the attempt.
  const ready = decideDash(params, observation({ opponentAttacking: true, whiffWindow: true }), memory);
  assert.equal(ready.memory.clamp, params.clamp); assert.equal(ready.memory.intent, true);
  // A window alone does not escape: beyond the shared reach the rule itself refuses the
  // attempt, and that refusal is exactly what the brain observes at this distance.
  const far = decideDash(params, observation({ atWall: false, distance: 900, whiffWindow: true, opponentAttacking: true, available: false }), { clamp: 4, intent: false });
  assert.equal(far.memory.intent, false);
  // The meter never leaves its range.
  let high = initialDashMemory();
  for (let i = 0; i < 10; i++) high = decideDash(params, observation({ opponentAttacking: true }), high).memory;
  assert.equal(high.clamp, DASH_CLAMP_LIMIT);
});

test('a confirmed repeat forgives part of the meter, a mistake decision keeps the block', () => {
  const memory = { clamp: params.clamp - 2, intent: false };
  // Without the repeat the meter is one short; the confirmed repeat of one command closes the gap.
  assert.equal(decideDash(params, observation({ defendWindow: true }), memory).memory.intent, false);
  assert.equal(decideDash(params, observation({ defendWindow: true, repeatConfirmed: true }), memory).memory.intent, true);
  // The difficulty profile's mistake decision never asks for the escape.
  const mistake = decideDash(params, observation({ defendWindow: true, repeatConfirmed: true, mistake: true }), { clamp: 4, intent: false });
  assert.equal(mistake.memory.intent, false);
  // An attempt the shared rule refuses right now is not asked for, and the warm-up profile needs more pressure.
  assert.equal(decideDash(params, observation({ defendWindow: true, repeatConfirmed: true, available: false }), { clamp: 4, intent: false }).memory.intent, false);
  assert.equal(decideDash(params, observation({ defendWindow: true, repeatConfirmed: true, selfCanAct: false }), { clamp: 4, intent: false }).memory.intent, false);
  const warmup = difficultyProfiles.warmup.dash;
  assert.equal(decideDash(warmup, observation({ defendWindow: true }), { clamp: warmup.clamp - 2, intent: false }).memory.intent, false);
  assert.equal(decideDash(warmup, observation({ defendWindow: true }), { clamp: warmup.clamp - 1, intent: false }).memory.intent, true);
});

/** A CPU fight with the Worker against its wall and the Boxer inside reach; `mirror` puts the wall on the left. */
function clamped(mirror = false): Fight {
  const s = createFight('street', true);
  s.phase = 'fighting'; s.training.dummy = 'cpu';
  s.worker.x = mirror ? combatData.arena.minX : combatData.arena.maxX;
  s.player.x = s.worker.x + (mirror ? 140 : -140);
  s.player.facing = mirror ? -1 : 1; s.worker.facing = mirror ? 1 : -1;
  s.aiWait = 0; s.brain.timer = 0;
  return s;
}
const jabSpam = (_s: Fight, step: number): Partial<Input> => (step % 40 === 0 ? { attackPressed: 'jab' } : {});
const sweepSpam = (_s: Fight, step: number): Partial<Input> => (step % 70 === 0 ? { attackPressed: 'crouchSweep' } : {});
const mixed = (_s: Fight, step: number): Partial<Input> =>
  (step % 45 === 0 ? { attackPressed: (['jab', 'leadKick', 'heavy', 'low'] as const)[Math.floor(step / 45) % 4] } : {});
/** The same jab pressure, but the Boxer answers the visible dash start with a fresh jab. */
const counter = (s: Fight, step: number, state: { answered: boolean }): Partial<Input> => {
  if (s.worker.dash && !state.answered) { state.answered = true; return { attackPressed: 'jab' }; }
  return jabSpam(s, step);
};

interface Run { dashes: number; swaps: number; finished: number; caught: number; workerHits: number; playerHits: number; events: FightEvent[]; last: Fight }
function run(script: (s: Fight, step: number) => Partial<Input>, seconds = 5, mirror = false): Run {
  const s = clamped(mirror);
  let dashes = 0, swaps = 0, finished = 0, caught = 0, workerHits = 0, playerHits = 0, lastOrder = Math.sign(s.worker.x - s.player.x);
  const events: FightEvent[] = [];
  let dashLive = false, orderAtDashStart = lastOrder;
  for (let i = 0; i < Math.round(seconds / dt); i++) {
    const wasDashing = s.worker.dash !== null;
    const orderBefore = Math.sign(s.worker.x - s.player.x);
    stepFight(s, { ...idleInput(), ...script(s, i) }, dt);
    if (!wasDashing && s.worker.dash) { dashes++; dashLive = true; orderAtDashStart = orderBefore; }
    if (dashLive && s.worker.dash === null) {
      dashLive = false;
      // #447: the committed dash guards nothing — a strike that connects cancels it (caught),
      // only an attempt no strike touches finishes on the other side of the pinned start.
      if (s.worker.reaction !== null) caught++;
      else if (Math.sign(s.worker.x - s.player.x) !== orderAtDashStart) finished++;
    }
    const order = Math.sign(s.worker.x - s.player.x);
    if (order !== lastOrder) { swaps++; lastOrder = order; }
    for (const event of s.events) {
      events.push(event);
      if (event.type === 'hit' && event.target === 'worker') workerHits++;
      if (event.type === 'hit' && event.target === 'player') playerHits++;
    }
  }
  return { dashes, swaps, finished, caught, workerHits, playerHits, events, last: s };
}

/** Pressure with a real gap between strikes: one execution, then silence longer than a whole dash. */
const jabRest = (_s: Fight, step: number): Partial<Input> => (step % 130 === 0 ? { attackPressed: 'jab' } : {});
const sweepRest = (_s: Fight, step: number): Partial<Input> => (step % 130 === 0 ? { attackPressed: 'crouchSweep' } : {});
const mixedRest = (_s: Fight, step: number): Partial<Input> =>
  (step % 90 === 0 ? { attackPressed: (['jab', 'leadKick', 'heavy', 'low'] as const)[Math.floor(step / 90) % 4] } : {});

test('a really clamped CPU worker tries the dash under continuous pressure, and the stream catches every attempt', () => {
  for (const [label, script] of [['jabs', jabSpam], ['sweeps', sweepSpam], ['mixed', mixed]] as const) {
    for (const mirror of [false, true]) {
      const result = run(script, 5, mirror);
      assert.ok(result.dashes >= 1, `${label}${mirror ? ' (left wall)' : ''}: the pinned worker tries the dash`);
      assert.equal(result.last.worker.dash, null);
      assert.ok(result.workerHits > 0, 'the pressure was real');
      // #447: the dash owns no stance, so the uninterrupted stream of strikes connects and cancels it.
      assert.ok(result.caught >= 1, `${label}${mirror ? ' (left wall)' : ''}: the unguarded attempt is caught`);
    }
  }
  // Without pressure the worker never spends the dash on its own.
  const quiet = run(() => ({}), 3);
  assert.equal(quiet.dashes, 0);
});

test('a clamped CPU worker really escapes to the other side when the pressure has a gap (#447)', () => {
  for (const [label, script] of [['jabs', jabRest], ['sweeps', sweepRest], ['mixed', mixedRest]] as const) {
    for (const mirror of [false, true]) {
      const result = run(script, 5, mirror);
      assert.ok(result.dashes >= 1, `${label}${mirror ? ' (left wall)' : ''}: the pinned worker tries the dash`);
      assert.ok(result.finished >= 1, `${label}${mirror ? ' (left wall)' : ''}: the uninterrupted escape reaches the other side`);
      assert.ok(result.workerHits > 0, 'the pressure before the escape was real');
      assert.equal(result.last.worker.dash, null);
    }
  }
});

test('the escape is not free: the same position with a changed rhythm catches the attempt', () => {
  const state = { answered: false };
  const s = clamped();
  let caught = false, swappedAtCatch = false, dashSeen = false;
  for (let i = 0; i < Math.round(5 / dt); i++) {
    const before = s.worker.dash !== null;
    const orderBefore = Math.sign(s.worker.x - s.player.x);
    stepFight(s, { ...idleInput(), ...counter(s, i, state) }, dt);
    if (!before && s.worker.dash) dashSeen = true;
    if (dashSeen && !caught && s.worker.dash === null && s.worker.reaction !== null) {
      caught = true;
      swappedAtCatch = Math.sign(s.worker.x - s.player.x) !== orderBefore;
    }
    if (caught) break;
  }
  assert.equal(dashSeen, true, 'the worker really tried to escape');
  assert.equal(caught, true, 'the fresh jab caught the attempt');
  assert.equal(swappedAtCatch, false, 'a caught attempt swaps no sides');
  assert.ok(s.worker.hp < s.worker.maxHp);
  // The escape attempt itself stays vulnerable at the start: the dash is gone, not paused.
  assert.equal(s.worker.dash, null);
  assert.notEqual(dashPhase(s.worker.dash), 'travel');
});

test('a continuous series still plays out: the dash never cancels a running combo', () => {
  const s = clamped();
  const before = s.worker.hp;
  const landed: string[] = [];
  let dashedBeforeLastLink = false;
  stepFight(s, { ...idleInput(), attackPressed: 'jab' }, dt);
  for (let i = 0; i < Math.round(1.2 / dt); i++) {
    const queue = i === 12 ? [{ type: 'attack' as const, kind: 'cross' as const }] : i === 30 ? [{ type: 'attack' as const, kind: 'heavy' as const }] : [];
    stepFight(s, { ...idleInput(), ...(queue.length ? { events: queue } : {}) }, dt);
    for (const event of s.events) if (event.type === 'hit' && event.target === 'worker' && event.attack) landed.push(event.attack);
    if (landed.length < 3 && s.worker.dash) dashedBeforeLastLink = true;
  }
  assert.deepEqual(landed, ['jab', 'cross', 'heavy'], 'every link of the series lands');
  assert.equal(dashedBeforeLastLink, false, 'no dash inside the running series');
  assert.equal(before - s.worker.hp, moves.jab.damage + (9) + (18), 'the series keeps its continuation damage');
  assert.equal(s.hits, 3);
});

// #481: above the pinned band a visible still-recovering whiff inside the shared reach opens
// the same dash as a space gain, without the pinned meter.

test('a medium-range whiff opens the dash without the meter, inside the band above the close threshold', () => {
  const fresh = initialDashMemory();
  const whiff = observation({ atWall: false, distance: 300, liveWhiffWindow: true });
  // The meter stays at zero: nothing pins the worker, yet the whiff alone asks for the attempt.
  const medium = decideDash(params, whiff, fresh);
  assert.equal(medium.memory.clamp, 0, 'an unpinned whiff fills no pinned meter');
  assert.equal(medium.memory.intent, true);
  // The threshold tie: the close threshold itself belongs to the pinned band, so the fresh
  // whiff at exactly 260 px is no answer — without pressure the meter never fills either.
  assert.equal(decideDash(params, observation({ atWall: false, distance: 260, liveWhiffWindow: true }), fresh).memory.intent, false);
  // One pixel above it does.
  assert.equal(decideDash(params, observation({ atWall: false, distance: 261, liveWhiffWindow: true }), fresh).memory.intent, true);
  // The shared reach boundary as the brain observes it: the shared rule refused the attempt
  // (the gap passed its limit) — the option dies with it.
  assert.equal(decideDash(params, observation({ atWall: false, distance: 341, liveWhiffWindow: true, available: false }), fresh).memory.intent, false);
});

test('the medium-range option needs the whiff, the room and the gain; a mistake keeps it still', () => {
  const fresh = initialDashMemory();
  const medium = { atWall: false, distance: 300, liveWhiffWindow: true } as const;
  // No eligible recovery: the observed execution connected, or it is not recovering at all.
  assert.equal(decideDash(params, observation({ ...medium, liveWhiffWindow: false }), fresh).memory.intent, false);
  // No landing room: the shared rule refused the attempt right now.
  assert.equal(decideDash(params, observation({ ...medium, available: false }), fresh).memory.intent, false);
  // The worker cannot act through its own move, stun or reaction.
  assert.equal(decideDash(params, observation({ ...medium, selfCanAct: false }), fresh).memory.intent, false);
  // No positional gain: the crossing would leave less room behind than the worker has now.
  assert.equal(decideDash(params, observation({ ...medium, positionalGain: false }), fresh).memory.intent, false);
  // The difficulty profile's mistake decision skips this answer like every other.
  assert.equal(decideDash(params, observation({ ...medium, mistake: true }), fresh).memory.intent, false);
  // A meter left over from earlier pressure never substitutes for the whiff.
  assert.equal(decideDash(params, observation({ atWall: false, distance: 300, historyHits: 2 }), { clamp: 4, intent: false }).memory.intent, false);
});

// #500: the metered close-band and wall escapes keep the previous poll's window; only the
// medium-range space gain reads the live execution on the decision step (#487).

test('the metered escape spends its own poll window, the medium-range gain needs the live one', () => {
  // The close band with a filled meter and real pressure: a live decision-step whiff alone
  // does not ask for the metered attempt when the poll that filled the meter saw no recovery.
  const stale = observation({ atWall: false, distance: 250, historyHits: 1, liveWhiffWindow: true });
  assert.equal(decideDash(params, stale, { clamp: 3, intent: false }).memory.intent, false);
  // The same pinned state with the poll's own recovering window still escapes.
  const observed = observation({ atWall: false, distance: 250, historyHits: 1, whiffWindow: true });
  assert.equal(decideDash(params, observed, { clamp: 3, intent: false }).memory.intent, true);
  // The wall escape is metered too: the observed window alone opens it even when the live
  // execution is gone, and the blocked gain keeps the medium-range option out of the answer.
  const wall = observation({ atWall: true, distance: 300, historyHits: 1, whiffWindow: true, positionalGain: false });
  assert.equal(decideDash(params, wall, { clamp: 3, intent: false }).memory.intent, true);
  const wallStale = observation({ atWall: true, distance: 300, historyHits: 1, liveWhiffWindow: true, positionalGain: false });
  assert.equal(decideDash(params, wallStale, { clamp: 3, intent: false }).memory.intent, false);
  // Above the close band the two windows separate the other way: the poll's stale window
  // cannot substitute for the live execution, which the medium-range option requires.
  assert.equal(decideDash(params, observation({ atWall: false, distance: 300, whiffWindow: true }), initialDashMemory()).memory.intent, false);
  assert.equal(decideDash(params, observation({ atWall: false, distance: 300, liveWhiffWindow: true }), initialDashMemory()).memory.intent, true);
});
