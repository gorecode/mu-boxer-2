import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { dashPhase, dashTravelSeconds } from '../src/fight/dash.ts';
import { copyTraining, createFight, idleInput, moves, sessionOf, stepFight, type Fight, type Input } from '../src/fight/model.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FightSession } from '../src/fight/session.ts';
import { createFightState } from '../src/fight/state.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { SETTLE_SPEED } from '../src/fight/contacts.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot, SnapshotError } from '../src/fight/snapshot.ts';
import { RULES_IDENTITY_VERSION, momentRulesIdentity } from '../src/fight/rules-identity.ts';
import { checkFightReplay, FightReplayRecorder, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';

const dt = 1 / 120;
const tuning = combatData.dash;
const order = (s: Fight): number => Math.sign(s.worker.x - s.player.x);
const gap = (s: Fight): number => Math.abs(s.worker.x - s.player.x);

/** A fighting-phase street fight on the issue's geometry; the AI is parked so only the scripted seats act. */
function arena(facing: 1 | -1 = 1, distance = 140, x = 600): Fight {
  const s = createFight('street', false);
  s.phase = 'fighting';
  s.player.x = x; s.worker.x = x + facing * distance;
  s.player.facing = facing; s.worker.facing = facing === 1 ? -1 : 1;
  s.aiWait = 999; s.brain.timer = 999;
  return s;
}
/** The dash command of the human seat: the direction toward the opponent and one fresh «dodge» press. */
function press(s: Fight, dodge = true): void {
  const forward = s.player.facing === 1 ? 'right' : 'left';
  stepFight(s, { ...idleInput(), [forward]: true, dodge }, dt);
}
function advance(s: Fight, seconds: number, input: Partial<Input> = {}): Fight['events'] {
  const events: Fight['events'] = [];
  for (let i = 0; i < Math.round(seconds / dt); i++) { stepFight(s, { ...idleInput(), ...input }, dt); events.push(...s.events); }
  return events;
}
/** Steps until the player's dash is over and reports the phases it went through. */
function finishDash(s: Fight, input: Partial<Input> = {}): { phases: Set<string>; maxStep: number; seconds: number } {
  const phases = new Set<string>();
  let maxStep = 0, previous = s.player.x, seconds = 0;
  for (let i = 0; i < 600 && (s.player.dash || i === 0); i++) {
    stepFight(s, { ...idleInput(), ...input }, dt);
    if (s.player.dash) { phases.add(dashPhase(s.player.dash)!); seconds += dt; }
    maxStep = Math.max(maxStep, Math.abs(s.player.x - previous)); previous = s.player.x;
  }
  return { phases, maxStep, seconds };
}

test('a dash passes a close opponent, swaps sides and leaves both fighters turned to the new position', () => {
  for (const facing of [1, -1] as const) {
    for (const distance of [140, 220, tuning.maxGap]) {
      const s = arena(facing, distance, facing === 1 ? 600 : 900), before = order(s);
      press(s);
      assert.notEqual(s.player.dash, null, `the press starts the dash at ${distance}`);
      const run = finishDash(s);
      assert.deepEqual([...run.phases], ['startup', 'travel', 'recovery']);
      assert.equal(order(s), -before, 'the pair swapped sides');
      assert.ok(Math.abs(gap(s) - tuning.clearance) < 1e-6, `landing clearance ${gap(s)}`);
      assert.equal(s.player.facing, -facing); assert.equal(s.worker.facing, facing);
      assert.equal(s.player.dash, null); assert.equal(s.player.hp, s.player.maxHp); assert.equal(s.worker.hp, s.worker.maxHp);
      assert.equal(s.hits, 0); assert.equal(s.blocked, 0);
      assert.ok(run.maxStep <= tuning.speed * dt + 1e-6, `no teleport: ${run.maxStep} px per step`);
      assert.ok(Math.abs(run.seconds - (tuning.startup + dashTravelSeconds(distance) + tuning.recovery)) < 2 * dt, `duration ${run.seconds}`);
      // The command meaning follows the new position: a plain jab of the dasher now reaches the worker.
      advance(s, .05);
      stepFight(s, { ...idleInput(), attackPressed: 'jab' }, dt);
      const events = advance(s, .2);
      assert.equal(events.some(event => event.type === 'hit' && event.target === 'worker'), true);
    }
  }
});

test('the command needs the direction toward the opponent and never starts two actions at once', () => {
  const back = arena(1);
  stepFight(back, { ...idleInput(), dodge: true }, dt);
  assert.equal(back.player.dash, null); assert.ok(back.player.dodge > 0, 'the Boxer keeps its back dodge');
  assert.equal(back.player.action, null);
  const forward = arena(1);
  press(forward);
  assert.notEqual(forward.player.dash, null); assert.equal(forward.player.dodge, 0, 'no back dodge beside the dash');
  assert.equal(forward.player.action, null, 'no attack beside the dash');
  const blocked = arena(1);
  press(blocked);
  assert.equal(blocked.player.blocking, false, 'the dash owns the step');
  // The Worker has no back dodge: the same press away from the opponent fails safely.
  const worker = createFightState('street', false, { p1: 'worker', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } });
  worker.phase = 'fighting'; worker.player.x = 600; worker.worker.x = 740; worker.player.facing = 1; worker.worker.facing = -1;
  worker.aiWait = 999; worker.brain.timer = 999;
  new FightSession('street', false, worker);
  stepFight(worker, { ...idleInput(), dodge: true }, dt);
  assert.equal(worker.player.dash, null); assert.equal(worker.player.dodge, 0); assert.equal(worker.player.action, null);
  assert.equal(worker.buffered, null, 'the Worker seat does not even buffer a back dodge');
  stepFight(worker, idleInput(), dt);
  press(worker);
  assert.notEqual(worker.player.dash, null, 'the Worker runs the same dash');
});

test('without room behind the opponent the attempt is refused and nothing starts later', () => {
  for (const [facing, x] of [[1, 1150], [-1, 450]] as const) {
    const s = arena(facing, 140, x);
    const landing = s.worker.x + facing * tuning.clearance;
    assert.ok(landing > combatData.arena.maxX || landing < combatData.arena.minX, 'the landing really is outside the arena');
    press(s);
    assert.equal(s.player.dash, null);
    assert.ok(Math.abs(s.player.x - x) <= 355 * dt + 1e-9, 'at most one walking step, no dash travel');
    assert.equal(order(s), facing);
    // The refused request dies with its step: a later free state does not resurrect it.
    for (let i = 0; i < 90; i++) stepFight(s, { ...idleInput(), [facing === 1 ? 'right' : 'left']: true, dodge: i > 0 }, dt);
    assert.equal(s.player.dash, null);
    assert.equal(order(s), facing);
  }
});

test('a dash cannot start from a hit, a knockdown, the rise, a stun, an own move, a running series or the air', () => {
  const patches: Partial<Fight['player']>[] = [
    { action: { kind: 'jab', time: 0, connected: false } },
    { reaction: 'light', stun: .2 }, { reaction: 'heavy', stun: .3 }, { reaction: 'guard', stun: .12 },
    { reaction: 'down', stun: .4 }, { reaction: 'getup', stun: .4 }, { stun: .1 }, { y: 40, vy: 300 },
    { dashCooldown: .4 }, { hp: 0 },
  ];
  for (const patch of patches) {
    const s = arena(); Object.assign(s.player, patch);
    if (patch.hp === 0) s.phase = 'fighting';
    press(s);
    assert.equal(s.player.dash, null, JSON.stringify(patch));
  }
  // A running series is not cancelled by the dash: the queue keeps its links and nothing starts.
  const series = arena();
  series.series = ['jab']; series.player.action = { kind: 'jab', time: moves.jab.windup + moves.jab.active, connected: true, result: 'hit', contacts: [0] };
  series.comboQueue = ['cross'];
  press(series);
  assert.equal(series.player.dash, null); assert.equal(series.player.action?.kind, 'cross', 'the queued link still plays');
  // A knocked-down or rising opponent is not a target to pass.
  for (const reaction of ['down', 'getup'] as const) {
    const s = arena(); s.worker.reaction = reaction; s.worker.stun = .4;
    press(s);
    assert.equal(s.player.dash, null, `opponent ${reaction}`);
  }
  // Outside the fighting phase nothing starts either.
  for (const phase of ['menu', 'countdown', 'paused', 'win'] as const) {
    const s = arena(); s.phase = phase;
    press(s);
    assert.equal(s.player.dash, null, phase);
  }
  const ending = arena();
  ending.phase = 'ending'; ending.ending = { result: 'win', reason: 'ko', stage: 'fall', elapsed: 0 };
  press(ending);
  assert.equal(ending.player.dash, null, 'ending');
});

test('the dash opens in the window after a block and after a whiff, and the cooldown limits repeats', () => {
  const blocked = arena();
  blocked.player.reaction = 'guard'; blocked.player.stun = .12; blocked.player.blocking = true;
  press(blocked);
  assert.equal(blocked.player.dash, null, 'the guard reaction still owns the body');
  advance(blocked, .13);
  assert.equal(blocked.player.reaction, null);
  press(blocked);
  assert.notEqual(blocked.player.dash, null, 'the window after a block is open');
  finishDash(blocked);
  press(blocked);
  assert.equal(blocked.player.dash, null, 'the cooldown refuses an immediate repeat');
  advance(blocked, tuning.cooldown);
  press(blocked);
  assert.notEqual(blocked.player.dash, null, 'the cooldown expires');
  // A whiff of the opponent is a window too: its own recovery does not block the dash.
  const whiff = arena(1, 200);
  whiff.worker.action = { kind: 'poke', time: moves.poke.windup + moves.poke.active + .01, connected: false };
  press(whiff);
  assert.notEqual(whiff.player.dash, null);
  // Holding the button does not repeat the command: one press starts exactly one dash.
  const held = arena();
  let starts = 0;
  for (let i = 0; i < 240; i++) {
    const before = held.player.dash !== null;
    stepFight(held, { ...idleInput(), right: true, dodge: true }, dt);
    if (!before && held.player.dash !== null) starts++;
  }
  assert.equal(starts, 1);
});

test('an ordinary strike catches the start, the crossing and the exit; the dash grants no invulnerability', () => {
  // The start: an active strike in front of the dasher lands during its startup.
  const start = arena();
  press(start);
  start.worker.action = { kind: 'poke', time: moves.poke.windup, connected: false };
  const startEvents = advance(start, .05);
  assert.equal(startEvents.some(event => event.type === 'hit' && event.target === 'player'), true);
  assert.equal(start.player.dash, null, 'the taken hit cancels the dash');
  assert.equal(order(start), 1, 'no side change from a caught start');
  assert.ok(start.player.hp < start.player.maxHp);

  // The crossing: a strike that becomes active while the body is still in front of it lands.
  const crossing = arena();
  press(crossing);
  for (let i = 0; i < 40 && !(dashPhase(crossing.player.dash) === 'travel' && gap(crossing) > 120); i++) stepFight(crossing, idleInput(), dt);
  assert.equal(dashPhase(crossing.player.dash), 'travel');
  crossing.worker.action = { kind: 'poke', time: moves.poke.windup, connected: false };
  const crossingEvents = advance(crossing, .03);
  assert.equal(crossingEvents.some(event => event.type === 'hit' && event.target === 'player'), true);
  assert.equal(crossing.player.dash, null);

  // The exit: a strike that lands in the recovery still hits, and the dasher gets no free hit.
  const exit = arena();
  press(exit);
  for (let i = 0; i < 200 && dashPhase(exit.player.dash) !== 'recovery'; i++) stepFight(exit, idleInput(), dt);
  assert.equal(dashPhase(exit.player.dash), 'recovery');
  assert.equal(order(exit), -1);
  exit.worker.facing = 1;
  exit.worker.action = { kind: 'poke', time: moves.poke.windup, connected: false };
  const exitEvents = advance(exit, .04);
  assert.equal(exitEvents.some(event => event.type === 'hit' && event.target === 'player'), true);

  // No free hit after the swap: a queued attack does not start during the dash and the opponent can block.
  const queued = arena();
  queued.buffered = { kind: 'jab', remaining: .12 };
  press(queued);
  assert.equal(queued.buffered, null, 'the dash drops the buffered request');
  assert.equal(queued.player.action, null);
  for (let i = 0; i < 200 && queued.player.dash; i++) stepFight(queued, idleInput(), dt);
  assert.equal(queued.player.action, null, 'no attack started inside the dash');
  assert.equal(queued.worker.facing, 1, 'a free opponent has already turned to the new side');
});

test('a strike in progress never turns mid-execution and the bodies may cross only during travel', () => {
  const s = arena(1, 180);
  // The Worker's sweep is already recovering: the execution is still live, so it keeps its vector.
  s.worker.action = { kind: 'sweep', time: moves.sweep.windup + moves.sweep.active + .01, connected: false };
  press(s);
  const facing = s.worker.facing;
  let crossedInsideTravel = false, overlapOutsideTravel = false, crossed = false;
  for (let i = 0; i < 400; i++) {
    stepFight(s, idleInput(), dt);
    if (s.worker.action) assert.equal(s.worker.facing, facing, 'the sweep keeps its vector');
    const phase = dashPhase(s.player.dash);
    if (phase === 'travel' && gap(s) < 140) crossedInsideTravel = true;
    if (phase !== 'travel' && !s.player.dash && gap(s) < 140 - 1e-6 && Math.abs(s.player.y - s.worker.y) < 125) overlapOutsideTravel = true;
    crossed ||= order(s) === -1;
  }
  assert.equal(crossedInsideTravel, true, 'the bodies really overlapped during travel');
  assert.equal(overlapOutsideTravel, false, 'no overlap outside the travel phase');
  assert.equal(crossed, true);
  assert.ok(gap(s) >= 140 - 1e-6, `the pair ends apart: ${gap(s)}`);
  assert.equal(s.player.dash, null); assert.equal(s.player.reaction, null);
});

test('an opponent that leaves the trajectory leaves the dasher where it really is, without a teleport or a stuck state', () => {
  const s = arena(1, 200);
  press(s);
  for (let i = 0; i < 40 && dashPhase(s.player.dash) !== 'travel'; i++) stepFight(s, idleInput(), dt);
  // The opponent leaves the trajectory mid-crossing: it ends up behind the dasher's start.
  s.worker.x = s.player.x - 500; s.worker.reaction = 'light'; s.worker.stun = .3;
  let previous = s.player.x, maxStep = 0;
  for (let i = 0; i < 400 && (s.player.dash || i < 2); i++) {
    stepFight(s, idleInput(), dt);
    maxStep = Math.max(maxStep, Math.abs(s.player.x - previous)); previous = s.player.x;
  }
  assert.ok(maxStep <= tuning.speed * dt + 1e-6, `no teleport: ${maxStep}`);
  assert.equal(s.player.dash, null, 'the dash still ends');
  assert.equal(order(s), -1, 'the dasher is on the other side of where the opponent stood');
  assert.equal(s.player.reaction, null);
  // The dasher regains control: a jab starts right after the recovery.
  stepFight(s, { ...idleInput(), attackPressed: 'jab' }, dt);
  assert.equal(s.player.action?.kind, 'jab');
});

/** A two-seat round on the issue's geometry: both seats are human, so the opponent can really walk away. */
function versus(facing: 1 | -1, distance: number, x = 700, matchup: { p1: 'boxer' | 'worker'; p2: 'boxer' | 'worker' } = { p1: 'boxer', p2: 'worker' }): { round: ReturnType<typeof createPvPRound>; s: Fight } {
  const round = createPvPRound({ ...matchup, p2Controller: 'human' });
  round.start();
  for (let i = 0; i < Math.round(1.7 / dt); i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  const s = round.view() as unknown as Fight;
  s.player.x = x; s.worker.x = x + facing * distance;
  s.player.facing = facing; s.worker.facing = facing === 1 ? -1 : 1;
  return { round, s };
}
const held = (left: boolean, right: boolean): FightInput['held'] => ({ left, right, down: false, up: false, block: false });

test('an opponent retreating into the landing is never snapped on the dash exit and the pair settles apart', () => {
  for (const facing of [1, -1] as const) {
    const { round, s } = versus(facing, 220), before = order(s);
    // Both seats hold the same screen direction: the dasher toward the opponent, the opponent away from the dasher's start.
    const away = held(facing === -1, facing === 1);
    round.stepFrame({ p1: { held: away, events: [], jump: false, dodge: true }, p2: { held: away, events: [], jump: false, dodge: false } });
    assert.notEqual(s.player.dash, null, `the press starts the dash facing ${facing}`);
    let previousPlayer = s.player.x, previousWorker = s.worker.x, maxPlayer = 0, maxWorker = 0;
    for (let i = 0; i < 400 && s.player.dash; i++) {
      round.stepFrame({ p1: { held: away, events: [], jump: false, dodge: false }, p2: { held: away, events: [], jump: false, dodge: false } });
      maxPlayer = Math.max(maxPlayer, Math.abs(s.player.x - previousPlayer));
      maxWorker = Math.max(maxWorker, Math.abs(s.worker.x - previousWorker));
      previousPlayer = s.player.x; previousWorker = s.worker.x;
    }
    assert.equal(order(s), -before, 'the dasher really passed the retreating opponent');
    // The exit used to move the opponent 39 px against its own input in one step.
    assert.ok(maxWorker <= (SETTLE_SPEED + combatData.fighters.worker.walk) * dt + 1e-6, `the opponent is not snapped: ${maxWorker} px in one step`);
    assert.ok(maxPlayer <= Math.max(tuning.speed, SETTLE_SPEED) * dt + 1e-6, `the dasher is not snapped: ${maxPlayer} px in one step`);
    assert.ok(gap(s) >= 140 - 1e-6, `the leftover overlap settled inside the recovery: ${gap(s)}`);
    assert.equal(s.player.dash, null); assert.equal(s.player.reaction, null); assert.equal(s.worker.reaction, null);
    // Nothing is stuck: the dasher answers a press right after the dash, from its new side.
    round.stepFrame({ p1: { held: held(false, false), events: [{ type: 'press', button: 'light' }], jump: false, dodge: false }, p2: { held: held(false, false), events: [], jump: false, dodge: false } });
    assert.equal(s.player.action?.kind, 'jab');
  }
});

test('a pair still overlapped when the dash recovery expires keeps separating at the bounded speed, at both walls', () => {
  // The issue's geometry: the dasher's landing is the wall itself, so its recovery ends pinned
  // there while the retreating opponent keeps walking into it and the gap is still too small.
  for (const facing of [1, -1] as const) {
    const { round, s } = versus(facing, 332, facing === 1 ? 903 : 697, { p1: 'boxer', p2: 'boxer' }), before = order(s);
    const away = held(facing === -1, facing === 1), dodgeAt = Math.round(.2 / dt);
    let previousPlayer = s.player.x, previousWorker = s.worker.x, maxPlayer = 0, maxWorker = 0, gapWhenDashEnded: number | null = null;
    for (let i = 0; i < 400; i++) {
      const dashing = s.player.dash !== null;
      round.stepFrame({
        p1: { held: away, events: [], jump: false, dodge: i === 0 },
        p2: { held: away, events: [], jump: false, dodge: i === dodgeAt },
      });
      maxPlayer = Math.max(maxPlayer, Math.abs(s.player.x - previousPlayer));
      maxWorker = Math.max(maxWorker, Math.abs(s.worker.x - previousWorker));
      previousPlayer = s.player.x; previousWorker = s.worker.x;
      if (dashing && s.player.dash === null) gapWhenDashEnded = gap(s);
      if (!s.player.dash && gap(s) >= 140 - 1e-6) break;
    }
    assert.equal(order(s), -before, `facing ${facing}: the dasher passed the retreating opponent`);
    assert.ok(gapWhenDashEnded !== null && gapWhenDashEnded < 140 - 1e-6,
      `facing ${facing}: the recovery really expired on a still overlapped pair (${gapWhenDashEnded})`);
    // The one-step layout used to snap the retreating opponent 21.54 px against its own input here.
    assert.ok(maxWorker <= (SETTLE_SPEED + 500) * dt + 1e-6, `facing ${facing}: the opponent stays inside the per-step budget: ${maxWorker} px`);
    assert.ok(maxPlayer <= Math.max(tuning.speed, SETTLE_SPEED) * dt + 1e-6, `facing ${facing}: the dasher is not snapped: ${maxPlayer} px`);
    assert.ok(gap(s) >= 140 - 1e-6, `facing ${facing}: the pair reaches the body gap: ${gap(s)}`);
    assert.equal(s.player.dash, null); assert.equal(s.player.reaction, null); assert.equal(s.worker.reaction, null);
    for (const f of [s.player, s.worker]) {
      assert.ok(f.x >= combatData.arena.minX && f.x <= combatData.arena.maxX, `facing ${facing}: the body stays in the arena: ${f.x}`);
    }
    assert.equal(s.dashResidual, false, 'the leftover overlap is over once the pair is apart');
    // Nothing is stuck: the dasher answers a press right after the dash, from its new side.
    round.stepFrame({ p1: { held: held(false, false), events: [{ type: 'press', button: 'light' }], jump: false, dodge: false }, p2: { held: held(false, false), events: [], jump: false, dodge: false } });
    assert.equal(s.player.action?.kind, 'jab');
  }
});

test('an overlap without a dash behind it still resolves to the symmetric layout in one step', () => {
  const s = arena(1, 100);
  stepFight(s, idleInput(), dt);
  assert.equal(gap(s), 140, 'the ordinary separation is instant');
  assert.equal(s.player.x, 580); assert.equal(s.worker.x, 720);
  assert.equal(s.dashResidual, false);
  // A leftover dash overlap hands the next overlap back to the ordinary rule once the pair is apart.
  s.player.x = 600; s.worker.x = 690; s.dashResidual = true;
  for (let i = 0; i < 20 && s.dashResidual; i++) stepFight(s, idleInput(), dt);
  assert.equal(s.dashResidual, false, 'the bounded rule ends with the overlap');
  assert.equal(gap(s), 140);
  s.player.x = 600; s.worker.x = 690;
  stepFight(s, idleInput(), dt);
  assert.equal(gap(s), 140, 'a later ordinary overlap is instant again');
});

test('the largest leftover overlap and a body at its wall settle inside the recovery without leaving the arena', () => {
  // A travel that ends exactly on the opponent's body is the largest overlap the handoff can leave.
  for (const facing of [1, -1] as const) {
    const s = arena(facing, 0, facing === 1 ? 600 : 1000);
    s.player.dash = { time: tuning.startup + dashTravelSeconds(0), travel: dashTravelSeconds(0), direction: facing };
    let previousPlayer = s.player.x, previousWorker = s.worker.x, maxPlayer = 0, maxWorker = 0;
    for (let i = 0; i < 200 && s.player.dash; i++) {
      stepFight(s, idleInput(), dt);
      maxPlayer = Math.max(maxPlayer, Math.abs(s.player.x - previousPlayer));
      maxWorker = Math.max(maxWorker, Math.abs(s.worker.x - previousWorker));
      previousPlayer = s.player.x; previousWorker = s.worker.x;
    }
    assert.equal(s.player.dash, null, 'the dash still ends');
    assert.ok(maxPlayer <= SETTLE_SPEED * dt + 1e-6, `the dasher is not snapped: ${maxPlayer}`);
    assert.ok(maxWorker <= SETTLE_SPEED * dt + 1e-6, `the opponent is not snapped: ${maxWorker}`);
    assert.ok(gap(s) >= 140 - 1e-6, `the pair settled apart: ${gap(s)}`);
  }
  // A body pinned at its wall hands the whole shift to the other one; neither leaves the arena.
  for (const facing of [1, -1] as const) {
    const wall = facing === 1 ? combatData.arena.maxX : combatData.arena.minX;
    const s = arena(facing, 0, wall);
    s.player.dash = { time: tuning.startup + dashTravelSeconds(0), travel: dashTravelSeconds(0), direction: facing };
    for (let i = 0; i < 200 && s.player.dash; i++) stepFight(s, idleInput(), dt);
    assert.ok(s.player.x === wall || s.worker.x === wall, 'the pinned body stays at its wall');
    assert.ok(gap(s) >= 140 - 1e-6, `the pair settled apart: ${gap(s)}`);
    for (const f of [s.player, s.worker]) {
      assert.ok(f.x >= combatData.arena.minX && f.x <= combatData.arena.maxX, `the body stays in the arena: ${f.x}`);
    }
  }
});

test('the round end clears a dash in flight and a KO inside a dash still resolves the round', () => {
  const timeout = arena();
  press(timeout);
  timeout.remaining = 0;
  advance(timeout, .02);
  assert.equal(timeout.phase, 'ending'); assert.equal(timeout.player.dash, null);
  const ko = arena();
  press(ko);
  ko.worker.hp = 0;
  advance(ko, .02);
  assert.equal(ko.phase, 'ending'); assert.equal(ko.player.dash, null);
  assert.equal(ko.ending?.reason, 'ko');
  // The frozen round never starts a dash from a leftover request.
  const idle = arena();
  idle.phase = 'win';
  press(idle);
  assert.equal(idle.player.dash, null);
});

test('both human seats of a two-seat round run the same dash, whatever character each one plays', () => {
  for (const matchup of [{ p1: 'boxer', p2: 'worker' }, { p1: 'worker', p2: 'boxer' }, { p1: 'worker', p2: 'worker' }] as const) {
    const round = createPvPRound({ ...matchup, p2Controller: 'human' });
    round.start();
    for (let i = 0; i < Math.round(1.7 / dt); i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
    const s = round.view() as unknown as Fight;
    s.player.x = 600; s.worker.x = 740; s.player.facing = 1; s.worker.facing = -1;
    const dashInput = (): FightInput => ({ held: { left: true, right: false, down: false, up: false, block: false }, events: [], jump: false, dodge: true });
    round.stepFrame({ p1: idleFightInput(), p2: dashInput() });
    assert.notEqual(s.worker.dash, null, `${matchup.p1}/${matchup.p2}: seat p2 starts the dash`);
    assert.equal(s.player.dash, null);
    for (let i = 0; i < 400 && s.worker.dash; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
    assert.equal(order(s), -1, `${matchup.p1}/${matchup.p2}: the seats swapped`);
    assert.equal(s.player.facing, -1); assert.equal(s.worker.facing, 1);
    assert.equal(s.player.hp, s.player.maxHp); assert.equal(s.worker.hp, s.worker.maxHp);
    // The other seat may answer from its new side.
    round.stepFrame({ p1: { held: { left: false, right: false, down: false, up: false, block: false }, events: [{ type: 'press', button: 'light' }], jump: false, dodge: false }, p2: idleFightInput() });
    for (let i = 0; i < 60; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
    assert.ok(s.worker.hp < s.worker.maxHp || s.player.action !== null, 'the swap leaves a live exchange');
  }
});

test('a training moment keeps a dash in flight and the rules identity names the new mechanics', () => {
  const s = createFight('street', true);
  s.phase = 'fighting'; s.player.x = 600; s.worker.x = 760; s.player.facing = 1; s.worker.facing = -1;
  s.aiWait = 999; s.brain.timer = 999;
  press(s);
  for (let i = 0; i < 30; i++) stepFight(s, idleInput(), dt);
  const text = serializeTrainingSnapshot(s, { speed: 1, hitboxes: false });
  const parsed = parseTrainingSnapshot(text);
  assert.equal(parsed.rules.version, RULES_IDENTITY_VERSION);
  assert.ok(RULES_IDENTITY_VERSION >= 32, 'the rules identity moves with the mechanics');
  assert.equal(parsed.rules.digest, momentRulesIdentity(sessionOf(s).fighters, s.match, sessionOf(s).profile()).digest);
  assert.notEqual(parsed.state.player.dash, null);
  const restored = restoreTrainingSnapshot(parsed);
  assert.deepEqual(restored.player.dash, s.player.dash);
  // The copy continues exactly like the original.
  for (let i = 0; i < 200; i++) { stepFight(s, idleInput(), dt); stepFight(restored, idleInput(), dt); }
  assert.equal(restored.player.x, s.player.x); assert.equal(restored.worker.x, s.worker.x);
  assert.equal(restored.player.dash, null);
  // A moment of the previous mechanics is refused as a whole.
  const older = JSON.parse(text) as { rules: { version: number } };
  older.rules.version = RULES_IDENTITY_VERSION - 1;
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(older)), SnapshotError);
  // A copied training fight keeps the dash too.
  const copy = copyTraining(s);
  assert.deepEqual(copy.player.dash, s.player.dash);
});

test('a moment taken while the pair still settles keeps the leftover overlap and continues identically', () => {
  const s = createFight('street', true);
  s.phase = 'fighting'; s.player.x = 600; s.worker.x = 690; s.player.facing = 1; s.worker.facing = -1;
  s.aiWait = 999; s.brain.timer = 999;
  s.dashResidual = true;
  const text = serializeTrainingSnapshot(s, { speed: 1, hitboxes: false });
  const parsed = parseTrainingSnapshot(text);
  assert.equal(parsed.state.dashResidual, true);
  const restored = restoreTrainingSnapshot(parsed);
  assert.equal(restored.dashResidual, true);
  for (let i = 0; i < 40; i++) { stepFight(s, idleInput(), dt); stepFight(restored, idleInput(), dt); }
  assert.equal(restored.player.x, s.player.x); assert.equal(restored.worker.x, s.worker.x);
  assert.equal(s.dashResidual, false); assert.equal(restored.dashResidual, false);
  assert.ok(gap(s) >= 140 - 1e-6, `the pair settled apart: ${gap(s)}`);
  // A file without the marker loads as a pair that is already apart.
  const older = JSON.parse(text) as { state: { dashResidual?: boolean } };
  delete older.state.dashResidual;
  assert.equal(parseTrainingSnapshot(JSON.stringify(older)).state.dashResidual, false);
});

test('a recorded fight with a dash replays the same way on the current model', () => {
  const session = new FightSession('street', true);
  session.training.setDummy('idle');
  const recorder = new FightReplayRecorder({ difficulty: 'street', training: true, dummy: 'idle', build: 'dash-test' }, session.profile());
  session.start();
  recorder.transition('start');
  const idle = idleFightInput();
  const forward: FightInput = { held: { left: false, right: true, down: false, up: false, block: false }, events: [], jump: false, dodge: false };
  const step = (input: FightInput): void => { session.stepFrame(input); recorder.record(session.state, input); };
  for (let i = 0; i < Math.round(1.7 / dt); i++) step(idle);
  const s = session.state as unknown as Fight;
  // Walk the recorded input into reach; the dummy keeps its mark, so the dash has room behind it.
  for (let i = 0; i < 600 && s.worker.x - s.player.x > 300; i++) step(forward);
  assert.equal(s.phase, 'fighting');
  step({ ...forward, dodge: true });
  assert.notEqual(s.player.dash, null, 'the recorded input really starts the dash');
  for (let i = 0; i < 120; i++) step(idle);
  assert.equal(order(s), -1);
  const replay = parseFightReplay(serializeFightReplay(recorder.snapshot(s, session.profile())), { build: 'dash-test' });
  const check = checkFightReplay(replay, { build: 'dash-test' });
  assert.equal(check.ok, true, check.mismatches.join('; '));
  assert.equal(check.final.player.x, s.player.x); assert.equal(check.final.worker.x, s.worker.x);
});

/** The same fighting-phase arena, stepped through the real `FightInput` device path. */
function deviceArena(facing: 1 | -1 = 1, distance = 264, x = facing === 1 ? 600 : 900): Fight {
  const s = arena(facing, distance, x);
  s.countdown = 0;
  return s;
}
/** A fighting-phase arena with a human Worker seat in slot p1, stepped through the device path. */
function deviceWorkerArena(facing: 1 | -1 = 1, distance = 264, x = facing === 1 ? 600 : 900): Fight {
  const s = createFightState('street', false, { p1: 'worker', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } });
  s.phase = 'fighting'; s.countdown = 0;
  s.player.x = x; s.worker.x = x + facing * distance;
  s.player.facing = facing; s.worker.facing = facing === 1 ? -1 : 1;
  s.aiWait = 999; s.brain.timer = 999;
  new FightSession('street', false, s);
  return s;
}
const forwardOf = (facing: 1 | -1): FightInput['held'] => held(facing === -1, facing === 1);
/** One fixed device step of the session behind `s`. */
function deviceStep(s: Fight, input: FightInput): void { sessionOf(s).stepFrame(input); }

test('a fresh dodge press classifies by the direction captured at its edge (#770)', () => {
  for (const facing of [1, -1] as const) {
    const forward = forwardOf(facing);
    // (a) The press lands from neutral and the direction arrives before the next update:
    // the Boxer's back dodge, never the side-change dash past the Worker.
    const late = deviceArena(facing);
    deviceStep(late, { held: forward, events: [{ type: 'directions', frame: forward }], jump: false, dodge: true, dodgeContext: held(false, false) });
    assert.equal(late.player.dash, null, `facing ${facing}: the late direction does not turn the press into a dash`);
    assert.ok(late.player.dodge > 0, `facing ${facing}: the press back-dodges`);
    assert.equal(late.player.action, null, `facing ${facing}: no attack beside the dodge`);
    assert.equal(order(late), facing, `facing ${facing}: no side change`);
    for (let i = 0; i < 120; i++) deviceStep(late, idleFightInput());
    assert.equal(late.player.dash, null, `facing ${facing}: the stale press never starts a dash on a later update`);
    assert.equal(order(late), facing, `facing ${facing}: the back dodge leaves the side alone`);

    // (b) The press is made while forward is held and the direction leaves before the
    // next update: the side-change dash, never the back dodge.
    const released = deviceArena(facing);
    deviceStep(released, { held: held(false, false), events: [
      { type: 'directions', frame: forward }, { type: 'directions', frame: held(false, false) },
    ], jump: false, dodge: true, dodgeContext: forward });
    assert.notEqual(released.player.dash, null, `facing ${facing}: the released direction does not turn the press into a back dodge`);
    assert.equal(released.player.dodge, 0, `facing ${facing}: no back dodge beside the dash`);
    for (let i = 0; i < 400 && released.player.dash; i++) deviceStep(released, idleFightInput());
    assert.equal(order(released), -facing, `facing ${facing}: the dasher passed the opponent`);
    assert.equal(released.player.facing, -facing); assert.equal(released.worker.facing, facing);
    assert.equal(released.player.dash, null); assert.equal(released.player.reaction, null);

    // (c) The passing control: the direction held through the update keeps the dash, and a
    // frame without a captured context (the scenario and preview shape) classifies from its held frame.
    const through = deviceArena(facing);
    deviceStep(through, { held: forward, events: [{ type: 'directions', frame: forward }], jump: false, dodge: true, dodgeContext: forward });
    assert.notEqual(through.player.dash, null, `facing ${facing}: the direction held through the update dashes`);
    const plain = deviceArena(facing);
    deviceStep(plain, { held: forward, events: [], jump: false, dodge: true });
    assert.notEqual(plain.player.dash, null, `facing ${facing}: no captured context classifies from the held frame`);
  }
});

test('the Worker answers a dodge press by its captured direction and a refused dash dies with its step (#770)', () => {
  for (const facing of [1, -1] as const) {
    const forward = forwardOf(facing);
    // A neutral dodge press produces no action for the Worker seat.
    const idle = deviceWorkerArena(facing);
    deviceStep(idle, { held: held(false, false), events: [], jump: false, dodge: true, dodgeContext: held(false, false) });
    assert.equal(idle.player.dash, null, `facing ${facing}: no dash away from the opponent`);
    assert.equal(idle.player.dodge, 0, `facing ${facing}: the Worker keeps no back dodge`);
    assert.equal(idle.player.action, null); assert.equal(idle.buffered, null, 'the Worker seat does not even buffer a back dodge');
    // The captured direction still runs the Worker dash.
    const dash = deviceWorkerArena(facing);
    deviceStep(dash, { held: forward, events: [{ type: 'directions', frame: forward }], jump: false, dodge: true, dodgeContext: forward });
    assert.notEqual(dash.player.dash, null, `facing ${facing}: the Worker runs the same dash`);

    // No room behind the opponent: the attempt is refused and cannot fire on a later update.
    const x = facing === 1 ? 1150 : 450;
    const refused = deviceArena(facing, 140, x);
    deviceStep(refused, { held: forward, events: [], jump: false, dodge: true, dodgeContext: forward });
    assert.equal(refused.player.dash, null, `facing ${facing}: the landing is outside the arena`);
    assert.equal(order(refused), facing, `facing ${facing}: no side change from a refused press`);
    for (let i = 0; i < 90; i++) deviceStep(refused, { held: forward, events: [], jump: false, dodge: false });
    assert.equal(refused.player.dash, null, `facing ${facing}: the refused request never resurrects on a later update`);
    assert.equal(order(refused), facing, `facing ${facing}: the side stays through the later updates`);
  }
});

test('a recording keeps the dodge press direction and replays the same actions (#770)', () => {
  const session = new FightSession('street', true);
  session.training.setDummy('idle');
  const recorder = new FightReplayRecorder({ difficulty: 'street', training: true, dummy: 'idle', build: 'dodge-order-test' }, session.profile());
  session.start();
  recorder.transition('start');
  const forward: FightInput = { held: held(false, true), events: [], jump: false, dodge: false };
  const idle = idleFightInput();
  const step = (input: FightInput): void => { session.stepFrame(input); recorder.record(session.state, input); };
  for (let i = 0; i < Math.round(1.7 / dt); i++) step(idle);
  const s = session.state as unknown as Fight;
  for (let i = 0; i < 600 && s.worker.x - s.player.x > 300; i++) step(forward);
  assert.equal(s.phase, 'fighting');
  // (a) The press is captured from neutral while forward arrives with the consuming sample.
  step({ ...forward, dodge: true, dodgeContext: held(false, false), events: [{ type: 'directions', frame: held(false, true) }] });
  assert.equal(s.player.dash, null, 'the recorded press back-dodges');
  assert.ok(s.player.dodge > 0, 'the recorded press really dodges');
  for (let i = 0; i < 60; i++) step(idle);
  assert.equal(s.player.dodge, 0);
  // (b) The press is captured forward and the direction leaves before the consuming sample.
  for (let i = 0; i < 600 && s.worker.x - s.player.x > 300; i++) step(forward);
  step({ held: held(false, false), events: [
    { type: 'directions', frame: held(false, true) }, { type: 'directions', frame: held(false, false) },
  ], jump: false, dodge: true, dodgeContext: held(false, true) });
  assert.notEqual(s.player.dash, null, 'the recorded press dashes');
  for (let i = 0; i < 200; i++) step(idle);
  assert.equal(order(s), -1, 'the recorded dash passed the dummy');
  const replay = parseFightReplay(serializeFightReplay(recorder.snapshot(s, session.profile())), { build: 'dodge-order-test' });
  assert.deepEqual(replay.inputs.filter(entry => entry.dodge).map(entry => entry.dodgeContext ?? null),
    [held(false, false), held(false, true)], 'the file carries the captured direction beside each press');
  const check = checkFightReplay(replay, { build: 'dodge-order-test' });
  assert.equal(check.ok, true, check.mismatches.join('; '));
  assert.equal(check.final.player.x, s.player.x); assert.equal(check.final.worker.x, s.worker.x);
});
