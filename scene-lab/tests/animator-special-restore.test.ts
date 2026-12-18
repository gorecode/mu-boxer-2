import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { AIR_WHEEL_REUSE_SECONDS } from '../src/fight/animator-brain.ts';
import { brickLive } from '../src/fight/bricks.ts';
import { copyTraining, idleInput, stepFight, type Fight } from '../src/fight/model.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot, SnapshotError } from '../src/fight/snapshot.ts';
import { createFightState, initialAnimatorMemory, opponentSeat, seatSlot } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import type { MatchConfig, Seat } from '../src/fight/types.ts';

/**
 * The Animator CPU's special pacing across a training moment (#923). The named
 * production policy keeps the Air Wheel and off-screen edge-return repeat
 * guards, their bounded reuse intervals and the Air Wheel's free-step count in
 * the per-seat policy memory, so a moment saved mid-execution or inside a
 * running reuse interval restores into the same policy and must choose the same
 * next action on the same fixed step the uninterrupted session chooses — for
 * both CPU seats, through the file codec and the in-memory copy alike. The
 * brick's own guard and reuse cooldown and the pounce's guard ride the same
 * memory and the shared cooldown state (#906, #891).
 */

const dt = 1 / 120;
const options = { speed: 1 as const, hitboxes: false };

const match = (seat: Seat): MatchConfig => seat === 'p2'
  ? { p1: 'boxer', p2: 'animator', controllers: { p1: 'human', p2: 'ai' } }
  : { p1: 'animator', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } };

/** A fresh Street training fight with the named Animator CPU on one seat and an idle human Boxer on the other. */
function staged(seat: Seat): Fight {
  const s = createFightState('street', true, match(seat));
  s.phase = 'fighting'; s.countdown = 0; s.training.dummy = 'cpu';
  stageGap(s, seat, 700, 1250);
  new FightSession('street', true, s);
  return s;
}

/** Places the seats at fixed standing positions, facing each other, with clean velocities. */
function stageGap(s: Fight, seat: Seat, meX: number, otherX: number): void {
  const me = s[seatSlot[seat]], other = s[seatSlot[opponentSeat(seat)]];
  me.x = meX; other.x = otherX;
  const facing: 1 | -1 = otherX >= meX ? 1 : -1;
  me.facing = facing; other.facing = (-facing) as 1 | -1;
  me.velocity = 0; other.velocity = 0;
}

/** The cornered staging (#896): the CPU pinned at the right wall, the Boxer 895 away looking at it. */
function stageCorner(s: Fight, seat: Seat): void { stageGap(s, seat, combatData.arena.maxX, 490); }

/** The brick opener's reuse wait is spent: a legal runtime precondition a resolved first throw leaves behind. */
function spendBrick(s: Fight, seat: Seat): void {
  s.cooldowns.brickToss[seatSlot[seat]] = s.time + combatData.cooldowns.brickToss;
}

/** One fixed step; the CPU seat runs its own policy and the human seat idles. */
function step(s: Fight): void { stepFight(s, idleInput(), dt); }

/** Steps until the predicate holds; false when the budget runs out first. */
function until(s: Fight, predicate: () => boolean, limit = 1200): boolean {
  for (let i = 0; i < limit && !predicate(); i++) step(s);
  return predicate();
}

/** Both seats are free and standing, so a restage stages nothing but their marks. */
function bothFree(s: Fight): boolean {
  return [s.player, s.worker].every(f => f.action === null && f.reaction === null && f.stun <= 0 && f.y === 0 && f.invulnerable <= 0);
}

/** Every offensive start of the CPU seat with the tick it appeared, by execution id. */
interface StartRecord { kind: string; tick: number }

function startedKinds(s: Fight, seat: Seat, steps: number): StartRecord[] {
  const f = s[seatSlot[seat]];
  const records: StartRecord[] = [];
  let live: number | undefined;
  for (let tick = 0; tick < steps; tick++) {
    step(s);
    const action = f.action;
    if (action && action.exec !== live) { live = action.exec; records.push({ kind: action.kind, tick }); }
    if (!action) live = undefined;
  }
  return records;
}

/**
 * Restores the current state both ways, keeps untouched branch-state clones of
 * both restores for the field assertions, then steps the uninterrupted,
 * file-restored and copied sessions over the same window: every started action
 * must appear on the same fixed step in all three. The moment file format
 * carries only human-p1 compositions (#516), so a CPU seat p1 has no file
 * restore path — its moment restores through the in-memory copy alone, and the
 * comparison covers exactly the paths the seat has.
 */
function compareRestores(source: Fight, seat: Seat, steps: number, label: string): {
  expected: StartRecord[]; branch: { file: Fight | null; memory: Fight };
} {
  const memory = copyTraining(source);
  const file = seat === 'p2' ? restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(source, options))) : null;
  const branch = { file: file ? structuredClone(file) : null, memory: structuredClone(memory) };
  const expected = startedKinds(source, seat, steps);
  if (file) assert.deepEqual(startedKinds(file, seat, steps), expected, `${label}: the restored file session makes the same next action choices`);
  assert.deepEqual(startedKinds(memory, seat, steps), expected, `${label}: the restored in-memory session makes the same next action choices`);
  return { expected, branch };
}

/** The longest run of one kind without a different attack between them. */
function consecutive(kinds: readonly string[], kind: string): number {
  let run = 0, longest = 0;
  for (const entry of kinds) {
    run = entry === kind ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return longest;
}

test('a moment saved mid-Air-Wheel restores the guard and reuse interval: the same next actions on the same steps', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const s = staged(seat);
    const me = () => s[seatSlot[seat]];
    assert.equal(until(s, () => me().action?.kind === 'animatorAirWheel' && me().action!.time > 0.4), true, `${seat}: the CPU opens with the Air Wheel`);
    const memory = s.animator[seat];
    assert.equal(memory.lastWasAirWheel, true, `${seat}: the started wheel arms its repeat guard`);
    assert.ok(memory.airWheelPause > 1, `${seat}: the started wheel arms its reuse interval (${memory.airWheelPause.toFixed(2)})`);
    const atBranch = structuredClone(memory);
    const { expected, branch } = compareRestores(s, seat, 900, `${seat}: mid-Air-Wheel`);
    if (branch.file) assert.deepEqual(branch.file.animator[seat], atBranch, `${seat}: the file carries the special pacing`);
    assert.deepEqual(branch.memory.animator[seat], atBranch, `${seat}: the in-memory moment carries the special pacing`);
    assert.ok(consecutive(expected.map(record => record.kind), 'animatorAirWheel') <= 1, `${seat}: the wheel never starts twice in a row`);
  }
});

test('a moment saved inside the Air Wheel reuse interval after a bite keeps the interval', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const s = staged(seat);
    const me = () => s[seatSlot[seat]];
    assert.equal(until(s, () => me().action?.kind === 'animatorAirWheel'), true, `${seat}: the CPU opens with the Air Wheel`);
    assert.equal(until(s, () => me().action?.kind === 'animatorStandingBite'), true, `${seat}: the CPU answers the landed gap with the bite`);
    assert.equal(until(s, () => bothFree(s)), true, `${seat}: the bite completes with both seats free`);
    const memory = s.animator[seat];
    assert.equal(memory.lastWasAirWheel, false, `${seat}: the bite cleared the consecutive guard`);
    assert.ok(memory.airWheelPause > 0.3, `${seat}: the reuse interval is still running (${memory.airWheelPause.toFixed(2)})`);
    stageGap(s, seat, 700, 1250);
    const atBranch = structuredClone(memory);
    const { expected, branch } = compareRestores(s, seat, 900, `${seat}: Air Wheel interval`);
    if (branch.file) assert.deepEqual(branch.file.animator[seat], atBranch, `${seat}: the file carries the running interval`);
    assert.deepEqual(branch.memory.animator[seat], atBranch, `${seat}: the in-memory moment carries the running interval`);
    assert.notEqual(expected[0]?.kind, 'animatorAirWheel', `${seat}: the uninterrupted session defers the wheel until its interval ends`);
  }
});

test('the restored Air Wheel reuse interval expires on the same step: the wheel restarts together', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const s = staged(seat);
    stageGap(s, seat, 700, 1293);
    // A legal runtime state a resolved wheel and later different attacks leave:
    // the consecutive guard cleared, the reuse interval still running, and the
    // resolved pounce's, brick's and hop bites' guards holding the cheaper
    // openers off while the walk crosses their bands.
    const memory = s.animator[seat];
    memory.lastWasAirWheel = false; memory.airWheelPause = 0.3;
    memory.lastWasPounce = true; memory.lastWasBrick = true;
    memory.lastWasHopDart = true; memory.lastWasHopRise = true;
    const { expected, branch } = compareRestores(s, seat, 300, `${seat}: Air Wheel expiry`);
    if (branch.file) assert.equal(branch.file.animator[seat].airWheelPause, 0.3, `${seat}: the file carries the running interval`);
    const wheel = expected.find(record => record.kind === 'animatorAirWheel');
    assert.ok(wheel && wheel.tick > 0, `${seat}: the uninterrupted session restarts the wheel only after its interval expires`);
  }
});

test('the restored hop-bite reuse interval expires on the same step: the dart restarts together', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const s = staged(seat);
    stageGap(s, seat, 700, 1285);
    // A legal runtime state a resolved dart and later different attacks leave:
    // the consecutive guard cleared, the shared hop interval still running, and
    // the resolved wheel's, pounce's and brick's guards holding the cheaper
    // openers off while the walk crosses the dart's advancing band.
    const memory = s.animator[seat];
    memory.lastWasAirWheel = true;
    memory.lastWasPounce = true; memory.lastWasBrick = true;
    memory.lastWasHopDart = false; memory.hopPause = 0.3;
    const { expected, branch } = compareRestores(s, seat, 300, `${seat}: hop expiry`);
    if (branch.file) assert.equal(branch.file.animator[seat].hopPause, 0.3, `${seat}: the file carries the running interval`);
    const dart = expected.find(record => record.kind === 'animatorHopDart');
    assert.ok(dart && dart.tick > 0, `${seat}: the uninterrupted session restarts the dart only after its interval expires`);
  }
});

test('a moment saved mid-edge-return restores the guard and reuse interval: the same next actions on the same steps', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const s = staged(seat);
    stageCorner(s, seat);
    spendBrick(s, seat);
    s.animator[seat].lastWasPounce = true; // a resolved pounce left its guard armed
    const me = () => s[seatSlot[seat]];
    assert.equal(until(s, () => me().action?.kind === 'animatorEdgeReturn' && me().action!.time > 0.4), true, `${seat}: the cornered CPU escapes with the edge return`);
    const memory = s.animator[seat];
    assert.equal(memory.lastWasEdgeReturn, true, `${seat}: the started return arms its repeat guard`);
    assert.ok(memory.edgeReturnPause > 2, `${seat}: the started return arms its reuse interval (${memory.edgeReturnPause.toFixed(2)})`);
    const atBranch = structuredClone(memory);
    const { expected, branch } = compareRestores(s, seat, 900, `${seat}: mid-edge-return`);
    if (branch.file) assert.deepEqual(branch.file.animator[seat], atBranch, `${seat}: the file carries the special pacing`);
    assert.deepEqual(branch.memory.animator[seat], atBranch, `${seat}: the in-memory moment carries the special pacing`);
    assert.ok(consecutive(expected.map(record => record.kind), 'animatorEdgeReturn') <= 1, `${seat}: the edge return never starts twice in a row`);
  }
});

test('a moment saved inside the edge return reuse interval after a bite keeps the interval', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const s = staged(seat);
    stageCorner(s, seat);
    spendBrick(s, seat);
    s.animator[seat].lastWasPounce = true; // a resolved pounce left its guard armed
    const me = () => s[seatSlot[seat]];
    assert.equal(until(s, () => me().action?.kind === 'animatorEdgeReturn'), true, `${seat}: the cornered CPU escapes with the edge return`);
    // The pass-over pushes the Boxer just past the bite's band, so the different
    // attack that follows the landing is the alternating swipe.
    assert.equal(until(s, () => { const a = me().action; return a !== null && a.kind !== 'animatorEdgeReturn'; }), true, `${seat}: the CPU follows the landing with a different attack`);
    assert.equal(until(s, () => bothFree(s)), true, `${seat}: the exchange settles with both seats free`);
    const memory = s.animator[seat];
    assert.equal(memory.lastWasEdgeReturn, false, `${seat}: the bite cleared the consecutive guard`);
    assert.ok(memory.edgeReturnPause > 1, `${seat}: the reuse interval is still running (${memory.edgeReturnPause.toFixed(2)})`);
    stageCorner(s, seat);
    spendBrick(s, seat);
    s.animator[seat].lastWasPounce = true; // the restage re-arms the resolved-pounce guard
    const atBranch = structuredClone(memory);
    const { expected, branch } = compareRestores(s, seat, 900, `${seat}: edge return interval`);
    if (branch.file) assert.deepEqual(branch.file.animator[seat], atBranch, `${seat}: the file carries the running interval`);
    assert.deepEqual(branch.memory.animator[seat], atBranch, `${seat}: the in-memory moment carries the running interval`);
    assert.notEqual(expected[0]?.kind, 'animatorEdgeReturn', `${seat}: the uninterrupted session defers the return until its interval ends`);
  }
});

test('the restored edge return reuse interval expires on the same step: the return restarts together', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const s = staged(seat);
    stageCorner(s, seat);
    spendBrick(s, seat);
    // A legal runtime state a resolved return and a later different attack leave:
    // the consecutive guard cleared, the reuse interval still running, and the
    // resolved pounce's guard holding the cheaper opener off.
    const memory = s.animator[seat];
    memory.lastWasEdgeReturn = false; memory.edgeReturnPause = 0.3;
    memory.lastWasPounce = true;
    const { expected, branch } = compareRestores(s, seat, 300, `${seat}: edge return expiry`);
    if (branch.file) assert.equal(branch.file.animator[seat].edgeReturnPause, 0.3, `${seat}: the file carries the running interval`);
    const back = expected.find(record => record.kind === 'animatorEdgeReturn');
    assert.ok(back && back.tick > 0, `${seat}: the uninterrupted session repeats the return only after its interval expires`);
  }
});

test('a moment saved mid-brick-clip restores the same next actions on the same steps', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const s = staged(seat);
    stageGap(s, seat, 500, 1350);
    const me = () => s[seatSlot[seat]];
    assert.equal(until(s, () => me().action?.kind === 'animatorBrickPocket' && me().action!.time > 0.3), true, `${seat}: the CPU opens with the brick`);
    const atBranch = { brickToss: structuredClone(s.brickToss), cooldowns: structuredClone(s.cooldowns) };
    const { branch } = compareRestores(s, seat, 900, `${seat}: mid-brick`);
    if (branch.file) {
      assert.deepEqual(branch.file.brickToss, atBranch.brickToss, `${seat}: the file carries the armed release window`);
      assert.deepEqual(branch.file.cooldowns, atBranch.cooldowns, `${seat}: the file carries the shared cooldown state`);
    }
    assert.deepEqual(branch.memory.brickToss, atBranch.brickToss, `${seat}: the in-memory moment carries the armed release window`);
    assert.deepEqual(branch.memory.cooldowns, atBranch.cooldowns, `${seat}: the in-memory moment carries the shared cooldown state`);
  }
});

test('a moment saved after a brick and a different attack keeps the brick cooldown through the restore', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const s = staged(seat);
    stageGap(s, seat, 500, 1350);
    const me = () => s[seatSlot[seat]];
    assert.equal(until(s, () => me().action?.kind === 'animatorBrickPocket'), true, `${seat}: the CPU opens with the brick`);
    assert.equal(until(s, () => { const a = me().action; return a !== null && a.kind !== 'animatorBrickPocket'; }), true, `${seat}: the CPU follows with a different attack`);
    assert.equal(until(s, () => bothFree(s) && brickLive(s, seat) === null), true, `${seat}: the exchange settles with both seats free`);
    const memory = s.animator[seat];
    assert.equal(memory.lastWasBrick, false, `${seat}: the different attack cleared the brick guard`);
    assert.ok(s.cooldowns.brickToss[seatSlot[seat]] > s.time, `${seat}: the brick reuse cooldown is running`);
    stageGap(s, seat, 500, 1350);
    spendBrick(s, seat);
    const { expected, branch } = compareRestores(s, seat, 900, `${seat}: brick cooldown`);
    if (branch.file) assert.ok(branch.file.cooldowns.brickToss[seatSlot[seat]] > branch.file.time, `${seat}: the file carries the running cooldown`);
    assert.ok(branch.memory.cooldowns.brickToss[seatSlot[seat]] > branch.memory.time, `${seat}: the in-memory moment carries the running cooldown`);
    assert.notEqual(expected[0]?.kind, 'animatorBrickPocket', `${seat}: the uninterrupted session defers the brick until its cooldown ends`);
  }
});

test('the moment file carries the special pacing, an older file loads with it off, and malformed pacing is refused', () => {
  const s = staged('p2');
  assert.equal(until(s, () => s.worker.action?.kind === 'animatorAirWheel' && s.worker.action!.time > 0.4), true);
  const text = serializeTrainingSnapshot(s, options);
  const data = JSON.parse(text) as { state: Record<string, unknown> };
  assert.deepEqual(data.state.animator, s.animator, 'the file stores the per-seat policy state');

  // An older file written before the special pacing: the known fields load, the specials start clean.
  const before = { ...data.state, animator: {
    p1: { lastWasPounce: false },
    p2: { lastWasPounce: true, lastWasBrick: true, lastBite: 'animatorStandingBite', lastBiteSetup: 'stand:outer', exchange: 'closing', attackPause: 0.4, burstUsed: 2 },
  } };
  const compatible = restoreTrainingSnapshot(parseTrainingSnapshot(JSON.stringify({ ...data, state: before })));
  assert.deepEqual(compatible.animator.p2, { ...initialAnimatorMemory().p2, lastWasPounce: true, lastWasBrick: true, lastBite: 'animatorStandingBite', lastBiteSetup: 'stand:outer', exchange: 'closing', attackPause: 0.4, burstUsed: 2 },
    'the special pacing loads with the explicit compatible default');

  const legacy = JSON.parse(text) as { state: Record<string, unknown> };
  delete legacy.state.animator;
  const older = restoreTrainingSnapshot(parseTrainingSnapshot(JSON.stringify(legacy)));
  assert.deepEqual(older.animator, initialAnimatorMemory(),
    'a file written before the memory loads with the explicit compatible default');

  for (const broken of [
    { p1: { lastWasPounce: true }, p2: {} },
    { p1: { lastWasPounce: true }, p2: { lastWasPounce: false, lastWasAirWheel: 'yes' } },
    { p1: { lastWasPounce: true }, p2: { lastWasPounce: false, airWheelPause: -1 } },
    { p1: { lastWasPounce: true }, p2: { lastWasPounce: false, airWheelPause: 'soon' } },
    { p1: { lastWasPounce: true }, p2: { lastWasPounce: false, lastWasEdgeReturn: 1 } },
    { p1: { lastWasPounce: true }, p2: { lastWasPounce: false, edgeReturnPause: -0.5 } },
    { p1: { lastWasPounce: true }, p2: { lastWasPounce: false, targetFreeSteps: -1 } },
    { p1: { lastWasPounce: true }, p2: { lastWasPounce: false, targetFreeSteps: 1.5 } },
    { p1: { lastWasPounce: true, airWheelPause: 11 }, p2: { lastWasPounce: false } },
    { p1: { lastWasPounce: true, edgeReturnPause: 2.5, extra: 1 }, p2: { lastWasPounce: false } },
    [],
  ]) {
    const malformed = JSON.parse(text) as { state: Record<string, unknown> };
    malformed.state.animator = broken;
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(malformed)), SnapshotError, `refuses ${JSON.stringify(broken)}`);
  }
});

test('a fresh round starts without special pacing on either seat', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const s = staged(seat);
    assert.deepEqual(s.animator, initialAnimatorMemory(), `${seat}: a fresh round starts clean`);
    const me = s[seatSlot[seat]];
    assert.equal(until(s, () => me.action?.kind === 'animatorAirWheel', 300), true, `${seat}: a fresh round still opens with the Air Wheel from the staged band`);
    assert.equal(s.animator[seat].airWheelPause, AIR_WHEEL_REUSE_SECONDS, `${seat}: the fresh wheel arms its interval again`);
  }
});
