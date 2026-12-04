import assert from 'node:assert/strict';
import { test } from 'node:test';
import { difficultyProfiles } from '../src/fight/difficulty.ts';
import { createFight, copyTraining, idleInput, moves, pauseFight, resumeFight, stepFight, type Fight, type Input } from '../src/fight/model.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import type { FightInput } from '../src/fight/control-input.ts';
import { parseTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';

const dt = 1 / 120;
const street = difficultyProfiles.street.thrust;
const toward = (facing: 1 | -1): Partial<Input> => facing === 1 ? { right: true } : { left: true };
const away = (facing: 1 | -1): Partial<Input> => facing === 1 ? { left: true } : { right: true };

function ready(distance = 520, facing: 1 | -1 = 1, difficulty: 'street' | 'warmup' = 'street'): Fight {
  const s = createFight(difficulty, true);
  s.phase = 'fighting'; s.training.dummy = 'cpu';
  s.worker.x = facing === 1 ? 1100 : 500;
  s.player.x = s.worker.x - facing * distance;
  s.player.facing = facing; s.worker.facing = facing === 1 ? -1 : 1;
  s.brain.observedDistance = distance; s.aiWait = 0;
  return s;
}
function advance(s: Fight, seconds: number, input: Partial<Input> = {}): void {
  for (let i = 0; i < Math.round(seconds / dt); i++) stepFight(s, { ...idleInput(), ...input }, dt);
}
function until(s: Fight, done: () => boolean, input: Partial<Input> = {}, seconds = 3): void {
  for (let i = 0; i < Math.round(seconds / dt) && !done(); i++) stepFight(s, { ...idleInput(), ...input }, dt);
  assert.ok(done(), 'transition did not occur in bounded wait');
}
/** Keeps a real walk inside the thrust band so a dash into melee is not required. */
function park(s: Fight, facing: 1 | -1, done: () => boolean, seconds: number): void {
  const home = 520;
  for (let i = 0; i < Math.round(seconds / dt) && !done(); i++) {
    stepFight(s, { ...idleInput(), ...toward(facing) }, dt);
    if (done()) break;
    if (Math.abs(s.player.x - s.worker.x) < 450) {
      s.player.x = s.worker.x - facing * home;
      s.player.velocity = facing * 120;
    }
  }
  assert.ok(done(), 'transition did not occur in bounded wait');
}

test('a sustained mid-range approach draws one delayed sliding thrust on both sides', () => {
  for (const facing of [1, -1] as const) {
    const s = ready(560, facing);
    advance(s, .05, toward(facing));
    assert.equal(s.worker.action, null);
    park(s, facing, () => s.worker.action?.kind === 'thrust', 2);
    const gap = Math.abs(s.player.x - s.worker.x);
    assert.ok(gap > street.minGap && gap <= street.maxGap, `thrust began at ${gap}`);
    assert.ok(s.time >= .5); assert.equal(s.worker.action!.time, 0); assert.equal(s.player.hp, s.player.maxHp);
    assert.equal(s.brain.thrustCooldown, street.cooldown);
  }
});

test('warmup commits to the same approach later than street', () => {
  const streetFight = ready(640, 1, 'street');
  const warmup = ready(640, 1, 'warmup');
  let streetAt = -1, warmupAt = -1;
  const hold = (s: Fight, mark: number) => {
    stepFight(s, { ...idleInput(), right: true }, dt);
    if (s.worker.action?.kind === 'thrust') return mark < 0 ? s.time : mark;
    if (Math.abs(s.player.x - s.worker.x) < 450) { s.player.x = s.worker.x - 520; s.player.velocity = 120; }
    return mark;
  };
  for (let i = 0; i < Math.round(3 / dt) && (streetAt < 0 || warmupAt < 0); i++) {
    streetAt = hold(streetFight, streetAt);
    warmupAt = hold(warmup, warmupAt);
  }
  assert.ok(streetAt >= .5, `street thrust at ${streetAt}`);
  assert.ok(warmupAt > streetAt, `warmup ${warmupAt} must stay slower than street ${streetAt}`);
});

test('melee and unreachable gaps do not spend the thrust', () => {
  for (const facing of [1, -1] as const) {
    const close = ready(260, facing);
    const kinds = new Set<string>();
    for (let i = 0; i < Math.round(1.6 / dt); i++) {
      stepFight(close, { ...idleInput(), ...toward(facing) }, dt);
      if (close.worker.action) kinds.add(close.worker.action.kind);
    }
    assert.equal(kinds.has('thrust'), false);
    assert.ok([...kinds].some(kind => kind === 'poke' || kind === 'shove' || kind === 'lowHigh' || kind === 'sweep'));
    const far = ready(680, facing);
    advance(far, 1.2, away(facing));
    assert.notEqual(far.worker.action?.kind, 'thrust');
  }
});

test('a retreat inside the slide reach eventually thrusts; a short retreat does not', () => {
  for (const facing of [1, -1] as const) {
    const s = ready(380, facing);
    advance(s, .12, away(facing));
    assert.notEqual(s.worker.action?.kind, 'thrust');
    until(s, () => s.worker.action?.kind === 'thrust', away(facing), 1.6);
    assert.ok(s.time >= .4);
    assert.equal(s.player.hp, s.player.maxHp);
  }
});

test('a careless recovery at mid range is answered with the thrust, not on the first recovery tick', () => {
  const s = ready(500);
  stepFight(s, { ...idleInput(), attackPressed: 'heavy' }, dt);
  advance(s, .2);
  assert.notEqual(s.worker.action?.kind, 'thrust');
  until(s, () => s.worker.action?.kind === 'thrust', {}, 1.2);
  assert.ok(s.time > .4);
  assert.equal(s.brain.response, null);
});

test('the thrust cooldown survives the move, pause and hitstop, and blocks an immediate repeat', () => {
  const s = ready(560);
  park(s, 1, () => s.worker.action?.kind === 'thrust', 2);
  const started = s.time;
  assert.equal(s.brain.thrustCooldown, street.cooldown);
  pauseFight(s); advance(s, .4); assert.equal(s.brain.thrustCooldown, street.cooldown);
  resumeFight(s);
  s.worker.stop = .2; advance(s, .1); assert.equal(s.brain.thrustCooldown, street.cooldown);
  s.worker.stop = 0;
  until(s, () => s.worker.action === null, {}, 3);
  s.player.x = s.worker.x - 560; s.player.facing = 1; s.worker.facing = -1;
  s.brain.observedDistance = 560; s.brain.observedClosing = true; s.brain.pressure = 2;
  s.brain.waiting = 0; s.brain.retreatMemory = 0; s.brain.response = null; s.aiWait = 0; s.brain.timer = 0.01;
  advance(s, .05, { right: true });
  assert.notEqual(s.worker.action?.kind, 'thrust');
  assert.ok(s.brain.thrustCooldown > 0);
  s.brain.thrustCooldown = 0; s.brain.observedDistance = 560; s.brain.observedClosing = true; s.brain.pressure = 2; s.brain.timer = 0.01; s.aiWait = 0;
  until(s, () => s.worker.action?.kind === 'thrust', { right: true }, 1);
  assert.ok(s.time - started > street.cooldown * .4);
});

test('a blocked thrust stays punishable and does not chain into a second hit', () => {
  const s = ready(560);
  park(s, 1, () => s.worker.action?.kind === 'thrust', 2);
  let blocked = false;
  until(s, () => {
    blocked ||= s.events.some(event => event.type === 'block' && event.attack === 'thrust');
    return s.worker.action === null;
  }, { block: true }, 3);
  assert.equal(blocked, true);
  assert.equal(s.player.hp, s.player.maxHp);
  assert.notEqual(s.worker.action?.kind, 'thrust');
  const gap = Math.abs(s.player.x - s.worker.x);
  s.player.x = s.worker.x - Math.min(gap, 220) * 1;
  stepFight(s, { ...idleInput(), attackPressed: 'jab' }, dt);
  advance(s, .25);
  assert.ok(s.worker.hp < s.worker.maxHp);
  assert.notEqual(s.worker.action?.kind, 'thrust');
});

test('every HP phase can still choose the thrust, and a phase change drops the retreat memory', () => {
  for (const stage of [1, 2, 3] as const) {
    const s = ready(560);
    s.brain.stage = stage;
    s.worker.hp = stage === 1 ? s.worker.maxHp : stage === 2 ? s.worker.maxHp * 2 / 3 : s.worker.maxHp / 3;
    park(s, 1, () => s.worker.action?.kind === 'thrust', 2);
    assert.equal(s.brain.stage, stage);
  }
  const reset = ready(400);
  advance(reset, .3, { left: true });
  assert.ok(reset.brain.retreatMemory > 0);
  reset.worker.hp = reset.worker.maxHp * 2 / 3;
  stepFight(reset, idleInput(), dt);
  assert.equal(reset.brain.stage, 2);
  assert.equal(reset.brain.retreatMemory, 0);
  assert.equal(reset.brain.response, null);
});

test('pause, a snapshot and a human Worker keep the thrust policy honest', () => {
  const s = ready(520);
  s.brain.thrustCooldown = 1.25; s.brain.retreatMemory = .4; s.brain.observedRetreat = true;
  const copy = copyTraining(s);
  assert.equal(copy.brain.thrustCooldown, 1.25);
  assert.equal(copy.brain.retreatMemory, .4);
  assert.equal(copy.brain.observedRetreat, true);
  const restored = parseTrainingSnapshot(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false }));
  assert.equal(restored.state.brain.thrustCooldown, 1.25);
  assert.equal(restored.state.brain.retreatMemory, .4);
  const legacy = serializeTrainingSnapshot(s, { speed: 1, hitboxes: false });
  const data = JSON.parse(legacy) as { state: { brain: Record<string, unknown> } };
  delete data.state.brain.thrustCooldown; delete data.state.brain.retreatMemory; delete data.state.brain.observedRetreat;
  const old = parseTrainingSnapshot(JSON.stringify(data));
  assert.equal(old.state.brain.thrustCooldown, 0);
  assert.equal(old.state.brain.retreatMemory, 0);
  assert.equal(old.state.brain.observedRetreat, false);

  const round = createPvPRound({ p1: 'boxer', p2: 'worker' });
  round.start();
  const fight = round.view() as Fight;
  const frame = (right: boolean): FightInput => ({ held: { left: false, right, down: false, up: false, block: false }, events: [], jump: false, dodge: false });
  for (let i = 0; i < 200 && fight.phase === 'countdown'; i++) round.stepFrame({ p1: frame(false), p2: frame(false) });
  fight.player.x = 600; fight.worker.x = 1100; fight.player.facing = 1; fight.worker.facing = -1;
  for (let i = 0; i < Math.round(1.5 / dt); i++) round.stepFrame({ p1: frame(true), p2: frame(false) });
  assert.notEqual(fight.worker.action?.kind, 'thrust');
  assert.equal(moves.thrust.travel!.slide, 256);
});
