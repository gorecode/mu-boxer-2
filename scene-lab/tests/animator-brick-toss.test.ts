import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData, validateCombatData, CombatDataError } from '../src/fight/combat-data.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { moves, celAt } from '../src/fight/moves.ts';
import { brickFlightSeconds, brickHeight, brickReach, brickLive, initialBrickState } from '../src/fight/bricks.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { fighterTouchInputs } from '../src/fight/shell.ts';
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import { FightReplayRecorder, checkFightReplay, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, MatchConfig, PressButton, Seat } from '../src/fight/types.ts';

const tuning = combatData.brickToss;
const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
/** The brick chord: held relative Back + Heavy, read in the seat's screen directions. */
const brick = (seat: 'p1' | 'p2'): FightInput => frame(seat === 'p1' ? { left: true } : { right: true }, [press('heavy')]);
const block = (): FightInput => frame({ block: true });

interface Branch {
  round: PvPRound;
  s: Fight;
  me: Fight['player'];
  other: Fight['player'];
  seat: 'p1' | 'p2';
  facing: 1 | -1;
}

/** A two-human round with the Animator on the named seat and Boxer opposite at `gap`. */
function branch(seat: 'p1' | 'p2', gap: number, animatorX?: number): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'animator', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'animator', p2Controller: 'human' });
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  const facing: 1 | -1 = seat === 'p1' ? 1 : -1;
  const ax = animatorX ?? (seat === 'p1' ? 430 : 1170);
  const axSafe = Math.min(combatData.arena.maxX, Math.max(combatData.arena.minX, ax));
  const bx = axSafe + facing * gap;
  assert.ok(bx >= combatData.arena.minX && bx <= combatData.arena.maxX, `legal staging gap ${gap} stays inside the arena`);
  const me = seat === 'p1' ? s.player : s.worker;
  const other = seat === 'p1' ? s.worker : s.player;
  me.x = axSafe; me.facing = facing;
  other.x = bx; other.facing = facing === 1 ? -1 : 1;
  return { round, s, me, other, seat, facing };
}

function step(b: Branch, sample: FightInput = idleFightInput(), other: FightInput = idleFightInput()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

function finish(b: Branch, other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 260 && b.me.action !== null; i++) events.push(...step(b, idleFightInput(), other));
  assert.equal(b.me.action, null, 'the throw completes');
  return events;
}

/** Runs the whole staged throw: the armed window, the release and the flight to its end. */
function runFlight(b: Branch, other: FightInput = idleFightInput(), limit = 400): FightEvent[] {
  const events: FightEvent[] = [];
  let released = false;
  for (let i = 0; i < limit && !(released && b.s.brickToss.active.length === 0); i++) {
    const stepEvents = step(b, idleFightInput(), other);
    events.push(...stepEvents);
    released ||= stepEvents.some(event => event.type === 'brick' && event.brick?.phase === 'release');
  }
  return events;
}

test('the catalog brick tuning validates around the registered launch origin', () => {
  assert.deepEqual(tuning.launch, { ahead: 315.4, height: 411.1 }, 'the registered origin stays the catalog data (#890)');
  assert.ok(Math.abs(tuning.release - moves.animatorBrickPocket.windup) < 1e-9, 'the release boundary names the clip windup');
  assert.equal(tuning.maxActivePerOwner, 1, 'one live brick per owner');
  assert.ok(tuning.radius > 0 && tuning.forwardSpeed > 0 && tuning.upSpeed > 0 && tuning.gravity > 0);
  assert.ok(combatData.cooldowns.brickToss > 0, 'the reuse wait is catalog data');
  // The flight is the closed ballistic form from the launch origin back to the floor.
  const expectedFlight = (tuning.upSpeed + Math.sqrt(tuning.upSpeed ** 2 + 2 * tuning.gravity * tuning.launch.height)) / tuning.gravity;
  assert.ok(Math.abs(brickFlightSeconds - expectedFlight) < 1e-9);
  assert.ok(Math.abs(brickReach - (tuning.launch.ahead + tuning.forwardSpeed * brickFlightSeconds)) < 1e-9);
  assert.ok(brickReach > combatData.arena.maxX - combatData.arena.minX, 'the arc spans the whole arena');
  // The arc passes through the standing head band at the representative range.
  const at = (gap: number): number => brickHeight((gap - tuning.launch.ahead) / tuning.forwardSpeed);
  for (const gap of [700, 890, 950]) {
    assert.ok(at(gap) >= 450 && at(gap) <= 570, `the arc is at head height at gap ${gap} (${at(gap).toFixed(1)})`);
  }
  assert.ok(brickHeight(0) === tuning.launch.height, 'the flight leaves the registered origin');
  // The tuning is required catalog data, not code constants.
  const clone = (): { brickToss?: Record<string, unknown> } => JSON.parse(JSON.stringify(combatData)) as { brickToss?: Record<string, unknown> };
  const missing = clone();
  delete missing.brickToss!.forwardSpeed;
  assert.throws(() => validateCombatData(missing), CombatDataError, 'the flight tuning is required');
  const badRelease = clone();
  badRelease.brickToss!.release = 0.3;
  assert.throws(() => validateCombatData(badRelease), CombatDataError, 'the release boundary must name the clip windup');
  const badSpeed = clone();
  badSpeed.brickToss!.forwardSpeed = -1;
  assert.throws(() => validateCombatData(badSpeed), CombatDataError, 'the flight speed is bounded');
});

test('Back + Heavy starts the grounded standing brick toss in both seats and preserves the existing controls', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const plain = branch(seat, 400);
    step(plain, frame({}, [press('heavy')]));
    assert.equal(plain.me.action?.kind, 'animatorLightLeft', `${seat}: plain standing Heavy keeps the claw swipes (#894)`);
    plain.round.dispose();

    const b = branch(seat, 700);
    const handBefore = seat === 'p1' ? b.s.lightHand : b.s.p2.lightHand;
    step(b, brick(seat));
    assert.equal(b.me.action?.kind, 'animatorBrickPocket', `${seat}: held Back + Heavy starts the brick toss`);
    assert.equal(b.me.action?.time, 0);
    assert.equal(b.me.action?.chain, 0);
    assert.equal(b.me.crouch, false, `${seat}: the route is the standing neutral route`);
    assert.equal(b.s.series.length, 0, `${seat}: the standalone throw invents no series`);
    assert.equal(seat === 'p1' ? b.s.lightHand : b.s.p2.lightHand, handBefore, `${seat}: the shared light hand is untouched`);
    finish(b);
    b.round.dispose();

    // Refusals in the legal-exclusion states leave no throw or hidden start.
    const crouched = branch(seat, 700);
    step(crouched, frame({ down: true }));
    step(crouched, frame({ down: true, left: seat === 'p1', right: seat === 'p2' }, [press('heavy')]));
    for (let i = 0; i < 30; i++) step(crouched, frame({ down: true }));
    assert.notEqual(crouched.me.action?.kind, 'animatorBrickPocket', `${seat}: a crouched press never starts the throw`);
    crouched.round.dispose();

    const guarded = branch(seat, 700);
    step(guarded, frame({ block: true, left: seat === 'p1', right: seat === 'p2' }, [press('heavy')]));
    for (let i = 0; i < 20; i++) step(guarded, block());
    assert.equal(guarded.me.action, null, `${seat}: a guarded press is consumed without storing a throw`);
    for (let i = 0; i < 30; i++) step(guarded);
    assert.equal(guarded.me.action, null, `${seat}: releasing guard starts no delayed throw`);
    guarded.round.dispose();

    const air = branch(seat, 700);
    air.me.y = 120; air.me.vy = 0;
    step(air, brick(seat));
    for (let i = 0; i < 20; i++) step(air);
    assert.notEqual(air.me.action?.kind, 'animatorBrickPocket', `${seat}: airborne input cannot start the throw`);
    air.me.y = 0; air.me.vy = 0;
    for (let i = 0; i < 30; i++) step(air);
    assert.equal(air.me.action, null, `${seat}: the airborne press is not buffered into a landing throw`);
    air.round.dispose();

    // The claw swipe alternation keeps its own plain Heavy route after a throw
    // (#894), and the plain Light starts the standing bite (#908), never a claw.
    const after = branch(seat, 300);
    step(after, brick(seat));
    finish(after);
    for (let i = 0; i < 20; i++) step(after);
    step(after, frame({}, [press('light')]));
    assert.equal(after.me.action?.kind, 'animatorStandingBite', `${seat}: the plain Light starts the standing bite, not a claw swipe`);
    finish(after);
    for (let i = 0; i < 20; i++) step(after);
    step(after, frame({}, [press('heavy')]));
    const resumed = after.me.action as Fight['player']['action'];
    assert.equal(resumed?.kind, 'animatorLightLeft', `${seat}: the next plain Heavy still uses the untouched hand`);
    after.round.dispose();
  }
  const guide = versusGuideEntries('animator', FIGHTERS);
  assert.deepEqual(guide.find(entry => entry.move === 'animatorBrickPocket')?.steps, [{ hold: ['back'], button: 'heavy' }]);
  assert.ok(fighterTouchInputs('animator').includes('heavy'), 'the shared touch panel keeps the Heavy button');
  assert.ok(fighterTouchInputs('animator').includes('left') && fighterTouchInputs('animator').includes('right'),
    'the shared touch panel keeps both held directions for the relative Back chord');
});

test('the staged windup releases exactly one brick at the registered origin and arms the reuse wait', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 700);
    step(b, brick(seat));
    assert.equal(b.me.action?.kind, 'animatorBrickPocket');
    assert.equal(b.s.brickToss.pending[seat === 'p1' ? 'player' : 'worker']?.exec, b.me.action?.exec, 'the window rides the started execution');
    let spawnStep = -1, actionTimeAtSpawn = -1;
    const events: FightEvent[] = [];
    for (let i = 0; i < 200; i++) {
      const stepEvents = step(b);
      events.push(...stepEvents);
      const spawns = stepEvents.filter(event => event.type === 'brick' && event.brick?.phase === 'release');
      if (spawns.length) {
        spawnStep = i;
        actionTimeAtSpawn = b.me.action?.time ?? -1;
        assert.equal(spawns.length, 1, `${seat}: exactly one release event`);
        assert.equal(b.me.action?.kind, 'animatorBrickPocket');
      }
      if (spawnStep >= 0) break;
    }
    assert.ok(spawnStep >= 0, `${seat}: the release fires`);
    assert.ok(Math.abs(actionTimeAtSpawn - tuning.release) < 1 / 120 + 1e-9,
      `${seat}: the brick leaves at the windup->active boundary (${actionTimeAtSpawn})`);
    const slot = seat === 'p1' ? 'player' : 'worker';
    const brickFlight = brickLive(b.s, seat);
    assert.ok(brickFlight, `${seat}: one live brick`);
    assert.equal(b.s.brickToss.active.length, 1, `${seat}: the state keeps exactly one brick`);
    assert.equal(b.s.brickToss.pending[slot], null, `${seat}: the window closed at the release`);
    assert.ok(Math.abs(brickFlight!.x - (b.me.x + b.facing * tuning.launch.ahead)) < 1e-9, `${seat}: the spawn x is the registered origin`);
    assert.ok(Math.abs(brickFlight!.y - tuning.launch.height) < 1e-9, `${seat}: the spawn height is the registered origin`);
    assert.equal(brickFlight!.facing, b.facing, `${seat}: the brick commits to the launch facing`);
    assert.equal(brickFlight!.vx, b.facing * tuning.forwardSpeed, `${seat}: the flight speed is the catalog one`);
    assert.equal(brickFlight!.vy, tuning.upSpeed, `${seat}: the launch rise is the catalog one`);
    assert.ok(b.s.cooldowns.brickToss[slot] > b.s.time, `${seat}: the release commits the reuse wait`);
    // The staged release cel is drawn while the brick is already flying.
    assert.equal(celAt('animatorBrickPocket', b.me.action!.time, moves).cel.pose, 4, `${seat}: the empty release cel plays`);
    const later = finish(b);
    assert.equal(later.filter(event => event.type === 'brick' && event.brick?.phase === 'release').length, 0,
      `${seat}: the reuse wait keeps the clip from releasing again`);
    b.round.dispose();
  }
});

test('an interruption before the release removes the staged throw and spawns nothing', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const slot = seat === 'p1' ? 'player' : 'worker';
    // A clean hit during the windup cancels the armed window.
    const hit = branch(seat, 140);
    step(hit, brick(seat));
    assert.equal(hit.me.action?.kind, 'animatorBrickPocket');
    const interrupts: FightEvent[] = [];
    for (let i = 0; i < 40; i++) {
      const other = i === 5 ? frame({}, [press('light')]) : idleFightInput();
      interrupts.push(...step(hit, idleFightInput(), other));
    }
    assert.equal(hit.me.action, null, `${seat}: the interrupted windup ends`);
    assert.equal(hit.me.reaction !== null || hit.me.stun > 0, true, `${seat}: the interrupt landed`);
    assert.equal(interrupts.filter(event => event.type === 'brick' && event.brick?.phase === 'expire' && event.brick.interrupted === 'interrupted').length, 1,
      `${seat}: the staged throw is removed by name`);
    assert.equal(interrupts.filter(event => event.type === 'brick' && event.brick?.phase === 'release').length, 0,
      `${seat}: no brick spawns from an interrupted windup`);
    assert.equal(hit.s.brickToss.pending[slot], null, `${seat}: the window is gone`);
    assert.equal(hit.s.brickToss.active.length, 0, `${seat}: no live brick`);
    assert.equal(hit.s.cooldowns.brickToss[slot], 0, `${seat}: a canceled start spends nothing`);
    hit.round.dispose();

    // The other seat's own staged window is untouched by this owner's cancel:
    // a mirror match arms both windows independently.
    const mirror = createPvPRound({ p1: 'animator', p2: 'animator', p2Controller: 'human' });
    mirror.start();
    const ms = mirror.state as unknown as Fight;
    for (let i = 0; i < 200 && ms.phase !== 'fighting'; i++) mirror.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
    ms.player.x = 500; ms.player.facing = 1;
    ms.worker.x = 500 + 700; ms.worker.facing = -1;
    mirror.stepFrame({ p1: brick('p1'), p2: idleFightInput() });
    assert.ok(ms.brickToss.pending.player, 'p1 arms its own window');
    mirror.stepFrame({ p1: idleFightInput(), p2: brick('p2') });
    assert.ok(ms.brickToss.pending.player, 'p1: this owner\'s window survives');
    assert.ok(ms.brickToss.pending.worker, 'the other owner arms its own window');
    for (let i = 0; i < 300; i++) mirror.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
    assert.equal(ms.brickToss.active.length, 0, 'both flights end inside the scene');
    mirror.dispose();
  }
});

test('the committed arc never re-aims and follows the closed form in both facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 700);
    step(b, brick(seat));
    let released = false;
    const startX = b.me.x;
    const samples: Array<{ x: number; y: number; age: number }> = [];
    for (let i = 0; i < 300 && !(released && b.s.brickToss.active.length === 0); i++) {
      // The target walks away mid-flight: the brick must not follow.
      const other = i === 80 ? frame({ left: b.facing === 1, right: b.facing === -1 }) : idleFightInput();
      const stepEvents = step(b, idleFightInput(), other);
      if (stepEvents.some(event => event.type === 'brick' && event.brick?.phase === 'release')) released = true;
      const live = b.s.brickToss.active[0];
      if (released && live) samples.push({ x: live.x, y: live.y, age: live.age });
    }
    assert.ok(released, `${seat}: the release happened`);
    assert.ok(samples.length > 30, `${seat}: the flight is sampled`);
    for (const sample of samples) {
      const expectedX = b.me.x + b.facing * (tuning.launch.ahead + tuning.forwardSpeed * sample.age);
      assert.ok(Math.abs(sample.x - expectedX) < 1e-6, `${seat}: the brick x is the committed horizontal travel`);
      assert.ok(Math.abs(sample.y - brickHeight(sample.age)) < 1e-6, `${seat}: the brick y is the closed arc`);
    }
    assert.ok(Math.abs(samples[0]!.y - tuning.launch.height) < 1e-9, `${seat}: the flight leaves the origin`);
    assert.equal(b.me.x, startX, `${seat}: the thrower stays planted`);
    b.round.dispose();
  }
});

test('an ordinary hit resolves once with the shipped damage and the shared reaction', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 700);
    const maxHp = b.other.maxHp;
    step(b, brick(seat));
    const events: FightEvent[] = [];
    let released = false;
    for (let i = 0; i < 400 && !(released && b.s.brickToss.active.length === 0); i++) {
      const stepEvents = step(b);
      events.push(...stepEvents);
      released ||= stepEvents.some(event => event.type === 'brick' && event.brick?.phase === 'release');
      if (stepEvents.some(event => event.type === 'hit' && event.attack === 'animatorBrickPocket')) {
        assert.ok(b.other.stop > 0, `${seat}: the contact applies hitstop at the contact step`);
      }
    }
    const hits = events.filter(event => event.type === 'hit' && event.attack === 'animatorBrickPocket');
    assert.equal(hits.length, 1, `${seat}: exactly one contact result`);
    assert.equal(b.other.hp, maxHp - 12, `${seat}: one damage application of 12`);
    assert.equal(events.filter(event => event.type === 'brick' && event.brick?.phase === 'contact').length, 1,
      `${seat}: the contact lifecycle resolves once`);
    assert.equal(b.s.brickToss.active.length, 0, `${seat}: the resolved contact consumes the brick`);
    assert.equal(b.me.action?.result, 'hit', `${seat}: the live throw records its contact outcome`);
    assert.equal(b.me.action?.connected, true, `${seat}: the live throw is marked connected`);
    b.round.dispose();
  }
});

test('a facing guard takes the throw without health damage', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 700);
    const maxHp = b.other.maxHp;
    step(b, brick(seat), block());
    const events = runFlight(b, block());
    const blocks = events.filter(event => event.type === 'block' && event.attack === 'animatorBrickPocket');
    assert.equal(blocks.length, 1, `${seat}: the facing guard blocks the brick`);
    assert.equal(events.filter(event => event.type === 'hit').length, 0, `${seat}: no hit event`);
    assert.equal(b.other.hp, maxHp, `${seat}: block preserves HP`);
    assert.ok(b.other.guard < 100, `${seat}: the block spends the shared guard meter`);
    assert.equal(b.s.brickToss.active.length, 0, `${seat}: the guard consumes the brick`);
    b.round.dispose();
  }
});

test('a crouching target slips under the arc and a too-close target is the distance whiff', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // The stance whiff: the crouching hurt envelope stays below the arc at the
    // representative range, so the brick flies on to its arena exit.
    const crouch = branch(seat, 700);
    const maxHp = crouch.other.maxHp;
    for (let i = 0; i < 20; i++) step(crouch, idleFightInput(), frame({ down: true }));
    step(crouch, brick(seat), frame({ down: true }));
    const events = runFlight(crouch, frame({ down: true }));
    assert.equal(events.filter(event => event.type === 'hit' || event.type === 'block').length, 0, `${seat}: the crouch takes nothing`);
    assert.equal(crouch.other.hp, maxHp, `${seat}: the stance whiff deals no damage`);
    const expiry = events.find(event => event.type === 'brick' && event.brick?.phase === 'expire' && event.brick.reason);
    assert.ok(expiry, `${seat}: the flight ends by the shared lifecycle`);
    assert.equal(expiry!.brick!.reason, 'arena', `${seat}: the shallow arc leaves the arena before the floor`);
    crouch.round.dispose();

    // The distance whiff: a target closer than the release point never meets
    // the committed arc, which flies away from them.
    const close = branch(seat, 200);
    step(close, brick(seat));
    const closeEvents = finish(close);
    assert.equal(closeEvents.filter(event => event.type === 'hit' || event.type === 'block').length, 0, `${seat}: the close target takes nothing`);
    assert.equal(closeEvents.filter(event => event.type === 'miss').length, 1, `${seat}: the throw reports its whiff`);
    assert.equal(close.other.hp, close.other.maxHp, `${seat}: the distance whiff deals no damage`);
    close.round.dispose();
  }
});

test('one live brick per owner and the release cooldown bound the reuse', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const slot = seat === 'p1' ? 'player' : 'worker';
    const b = branch(seat, 900);
    step(b, brick(seat));
    assert.equal(b.me.action?.kind, 'animatorBrickPocket');
    // The started throw consumes the whole clip; a second press during the
    // recovery or the flight never starts a second throw.
    for (let i = 0; i < 80; i++) step(b, i === 70 ? brick(seat) : idleFightInput());
    assert.equal(b.s.brickToss.active.length, 1, `${seat}: the first brick is still the only one`);
    assert.equal(b.s.brickToss.active[0]!.owner, slot, `${seat}: the live brick belongs to the thrower`);
    const deadline = b.s.cooldowns.brickToss[slot];
    assert.ok(deadline > b.s.time, `${seat}: the reuse wait runs`);
    // The refused second request left no buffered start: the cooldown expires
    // and the next legal chord starts the next throw.
    let secondStart = -1;
    for (let i = 0; i < 600; i++) {
      const stepEvents = step(b, i % 40 === 0 ? brick(seat) : idleFightInput());
      if (stepEvents.some(event => event.type === 'brick' && event.brick?.phase === 'release') && b.s.time >= deadline - 1e-9) {
        secondStart = i;
        break;
      }
    }
    assert.ok(secondStart >= 0, `${seat}: after the wait the next chord starts the next throw`);
    const refused = [...(b.s.events as FightEvent[])].filter(event => event.type === 'brick' && event.brick?.phase === 'release');
    assert.equal(refused.length, 1, `${seat}: exactly one new release after the wait`);
    b.round.dispose();
  }
});

test('pause, hitstop, retry and a mid-flight snapshot preserve the flight state and one landing', () => {
  // Pause freezes the flight, the clock and the throw clip.
  const paused = branch('p1', 700);
  step(paused, brick('p1'));
  for (let i = 0; i < 70; i++) step(paused);
  assert.ok(paused.s.brickToss.active.length === 1, 'the brick is mid-flight');
  paused.round.pause();
  const frozen = {
    x: paused.s.brickToss.active[0]!.x, y: paused.s.brickToss.active[0]!.y,
    time: paused.me.action?.time ?? null, fight: paused.s.time,
  };
  for (let i = 0; i < 20; i++) step(paused);
  assert.deepEqual({
    x: paused.s.brickToss.active[0]!.x, y: paused.s.brickToss.active[0]!.y,
    time: paused.me.action?.time ?? null, fight: paused.s.time,
  }, frozen, 'pause freezes the brick with the world');
  paused.round.resume();
  step(paused);
  assert.notEqual(paused.s.brickToss.active[0]?.age, (frozen as { x: number }).x, 'resuming continues the same flight');
  paused.round.dispose();

  // A practice retry/reset clears the flight back to the marks.
  const retryState = createFightState('street', true, { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  retryState.phase = 'fighting'; retryState.countdown = 0;
  const retry = new FightSession('street', true, retryState, undefined, undefined, FIGHTERS);
  retry.stepFrame(brick('p1'));
  for (let i = 0; i < 70; i++) retry.stepFrame(idleFightInput());
  assert.ok(retryState.brickToss.active.length === 1, 'the brick is flying before the reset');
  retry.training.stageFreePractice(false);
  assert.equal(retryState.brickToss.active.length, 0, 'the retry boundary clears the flight');
  assert.equal(retryState.brickToss.pending.player, null, 'the retry boundary disarms the window');
  assert.deepEqual([retryState.player.x, retryState.worker.x], [600, 830]);
  assert.deepEqual(retryState.brickToss, initialBrickState());
  retry.dispose();

  // Snapshot mid-flight: the same arc continues and lands the one contact once.
  const match: MatchConfig = { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', true, match, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1; state.worker.x = 1170; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(brick('p1'));
  for (let i = 0; i < 80; i++) session.stepFrame(idleFightInput());
  assert.ok(state.brickToss.active.length === 1, 'the saved moment is mid-flight');
  assert.ok(state.brickToss.active[0]!.age > 0.1, 'the saved flight has travelled');
  const savedText = serializeTrainingSnapshot(state, { speed: 1, hitboxes: false });
  const snapshot = parseTrainingSnapshot(savedText, { fighters: FIGHTERS });
  assert.deepEqual(snapshot.state.brickToss!.active[0], {
    ...state.brickToss.active[0]!,
  }, 'the persisted flight carries the same world state');
  const restored = restoreTrainingSnapshot(snapshot);
  assert.deepEqual(restored.brickToss.active[0], state.brickToss.active[0], 'the restore keeps the same flight');
  assert.deepEqual(restored.cooldowns.brickToss, state.cooldowns.brickToss, 'the restore keeps the reuse wait');
  const reference = sessionOf(restored);
  let hits = 0;
  for (let i = 0; i < 300 && (state.brickToss.active.length > 0 || restored.brickToss.active.length > 0); i++) {
    if (state.brickToss.active.length > 0) session.stepFrame(idleFightInput());
    if (restored.brickToss.active.length > 0) reference.stepFrame(idleFightInput());
    if ((restored.events as FightEvent[]).some(event => event.type === 'hit' && event.attack === 'animatorBrickPocket')) hits++;
    if (state.brickToss.active.length > 0 && restored.brickToss.active.length > 0) {
      assert.ok(Math.abs(state.brickToss.active[0]!.x - restored.brickToss.active[0]!.x) < 1e-6, 'the restored flight follows the same arc');
      assert.ok(Math.abs(state.brickToss.active[0]!.y - restored.brickToss.active[0]!.y) < 1e-6, 'the restored flight keeps the same height');
    }
  }
  assert.equal(restored.brickToss.active.length, 0);
  assert.equal(hits, 1, 'the restored mid-flight moment lands exactly one brick hit');
  assert.equal(restored.worker.hp, state.worker.hp, 'the restored contact matches the uninterrupted one');
  session.dispose();

  // A recording of the whole throw replays the same arc: the recorded window
  // covers the release and the swept contact, and the deterministic check
  // re-simulates the identical resolution.
  const replayMatch: MatchConfig = { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const replayState = createFightState('street', false, replayMatch, FIGHTERS);
  const replaySession = new FightSession('street', false, replayState, undefined, undefined, FIGHTERS);
  const build = 'test-build';
  const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: 'idle', match: replayMatch, build }, replaySession.profile());
  replaySession.start();
  recorder.transition('start');
  const record = (input: FightInput): FightEvent[] => {
    replaySession.stepFrame(input);
    recorder.record(replaySession.state, input);
    return [...replayState.events];
  };
  for (let i = 0; i < 200 && replayState.phase !== 'fighting'; i++) record(idleFightInput());
  assert.equal(replayState.phase, 'fighting');
  record(brick('p1'));
  let replayContact = false;
  // The recording runs past the contact and past the throw clip's deadline, so
  // the paused final carries the resolved damage without the live action.
  for (let i = 0; i < 200 && !(replayContact && replayState.player.action === null); i++) {
    const events = record(idleFightInput());
    replayContact ||= events.some(event => event.type === 'hit' || event.type === 'block');
  }
  assert.equal(replayContact, true, 'the recorded window covers the release and the swept contact');
  assert.equal(replayState.player.action, null, 'the recorded throw clip completed');
  replaySession.pause();
  recorder.transition('pause');
  const replay = parseFightReplay(serializeFightReplay(recorder.snapshot(replaySession.state, replaySession.profile())), { build });
  assert.equal(replay.final.worker.hp, replayState.worker.maxHp - 12, 'the replay final state carries the resolved contact');
  const check = checkFightReplay(replay, { build });
  assert.deepEqual(check.mismatches, []);
  assert.equal(check.ok, true);
  replaySession.dispose();
});

test('sustained pressure at long range stays bounded and a real defense answers at both difficulties', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const response of ['idle', 'block'] as const) {
        const match: MatchConfig = seat === 'p1'
          ? { p1: 'animator', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
          : { p1: 'boxer', p2: 'animator', controllers: { p1: 'human', p2: 'ai' } };
        const state = createFightState(difficulty, false, match);
        state.phase = 'fighting'; state.countdown = 0;
        const animator = state[seat === 'p1' ? 'player' : 'worker'], boxer = state[seat === 'p1' ? 'worker' : 'player'];
        animator.x = seat === 'p1' ? combatData.arena.minX : combatData.arena.maxX;
        boxer.x = seat === 'p1' ? combatData.arena.maxX : combatData.arena.minX;
        animator.facing = seat === 'p1' ? 1 : -1;
        boxer.facing = seat === 'p1' ? -1 : 1;
        const session = new FightSession(difficulty, false, state);
        const held = idleFightInput();
        const boxerInput: FightInput = response === 'block'
          ? { ...held, held: { ...held.held, block: true } }
          : held;
        const step = (): FightEvent[] => {
          if (seat === 'p2') session.stepFrame(boxerInput);
          else session.stepRound({ p1: idleFightInput(), p2: boxerInput });
          return [...(state.events as FightEvent[])];
        };
        let lastExec: number | undefined;
        const starts: string[] = [];
        let throwsSeen = 0, consecutive = 0, maxConsecutive = 0;
        let brickHit = false, brickBlocked = false;
        let releaseSeen = false, flightSeen = false, contactSeen = false;
        const events: FightEvent[] = [];
        for (let tick = 0; tick < 120 * 9 && state.phase === 'fighting'; tick++) {
          const stepEvents = step();
          events.push(...stepEvents);
          const action = animator.action;
          if (action && action.exec !== lastExec) {
            lastExec = action.exec;
            starts.push(action.kind);
            if (action.kind === 'animatorBrickPocket') {
              throwsSeen++;
              consecutive++;
              maxConsecutive = Math.max(maxConsecutive, consecutive);
            } else {
              consecutive = 0;
            }
          }
          for (const event of stepEvents) {
            if (event.type === 'brick' && event.brick?.phase === 'release') releaseSeen = true;
            if (event.type === 'brick' && event.brick?.phase === 'contact') contactSeen = true;
            if ((event.type === 'hit' || event.type === 'block') && event.attack === 'animatorBrickPocket') {
              if (event.type === 'hit') brickHit = true;
              else brickBlocked = true;
            }
          }
          flightSeen ||= state.brickToss.active.length > 0;
        }
        assert.ok(throwsSeen >= 1, `${difficulty} ${seat} ${response}: the production CPU uses the long-range throw`);
        assert.ok(releaseSeen && flightSeen, `${difficulty} ${seat} ${response}: the release and the independent flight are observable`);
        assert.ok(contactSeen, `${difficulty} ${seat} ${response}: the flight resolves through the contact lifecycle`);
        assert.ok(throwsSeen <= 4, `${difficulty} ${seat} ${response}: the unchanged setup does not loop the throw (${throwsSeen})`);
        assert.equal(maxConsecutive, 1, `${difficulty} ${seat} ${response}: the throw never starts consecutively`);
        if (response === 'block') {
          assert.equal(brickBlocked, true, `${difficulty} ${seat}: the held guard blocks the brick`);
          assert.equal(brickHit, false, `${difficulty} ${seat}: the blocked brick deals no HP damage`);
        } else {
          assert.equal(brickHit, true, `${difficulty} ${seat}: the idle player is struck by the long-range throw`);
        }
        session.dispose();
      }
    }
  }
});

test('the other Animator routes keep their own starts beside the brick', () => {
  // A close crouching target is answered by the crouch kick, not by a brick.
  for (const seat of ['p1', 'p2'] as const) {
    const f = animatorFight(seat, 550);
    if (seat === 'p1') f.target.crouch = true;
    let kicked = false, thrown = false;
    for (let i = 0; i < 500 && !kicked; i++) {
      const events = stepStance(f, 'crouch');
      thrown ||= f.animator.action?.kind === 'animatorBrickPocket'
        || events.some(event => event.type === 'brick' && event.brick?.phase === 'release');
      kicked ||= f.animator.action?.kind === 'animatorCrouchKick';
    }
    assert.equal(thrown, false, `${seat}: a crouching target is a negative choice for the arc`);
    assert.equal(kicked, true, `${seat}: the installed crouch-kick route still answers`);
    f.session.dispose();

    // A close standing target keeps the swipe alternation.
    const close = animatorFight(seat, 300);
    assert.equal(firstAction(close), 'animatorLightLeft', `${seat}: the close band keeps the claw swipes`);
    close.session.dispose();
  }
});

// --- Animator-policy style fixture for the route checks above ---

interface Fixture {
  state: Fight;
  session: FightSession;
  seat: Seat;
  animator: Fight['player'];
  target: Fight['player'];
}

function animatorFight(seat: Seat, gap: number, animatorOnLeft = true): Fixture {
  const match: MatchConfig = seat === 'p1'
    ? { p1: 'animator', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
    : { p1: 'boxer', p2: 'animator', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', false, match, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  const animator = state[seat === 'p1' ? 'player' : 'worker'], target = state[seat === 'p1' ? 'worker' : 'player'];
  animator.x = 800; target.x = animatorOnLeft ? 800 + gap : 800 - gap;
  animator.facing = animatorOnLeft ? 1 : -1; target.facing = animatorOnLeft ? -1 : 1;
  const session = new FightSession('street', false, state, undefined, undefined, FIGHTERS);
  return { state, session, seat, animator, target };
}

function stepFight(f: Fixture, boxer: ReturnType<typeof idleInput> = idleInput()): FightEvent[] {
  f.session.step(boxer, 1 / 120);
  return [...(f.state.events as FightEvent[])];
}

function stepStance(f: Fixture, stance: 'stand' | 'crouch'): FightEvent[] {
  if (f.seat === 'p2') return stepFight(f, stance === 'crouch' ? { ...idleInput(), down: true } : idleInput());
  f.session.stepRound({
    p1: idleFightInput(),
    p2: { held: { left: false, right: false, down: stance === 'crouch', up: false, block: false }, events: [], jump: false, dodge: false },
  });
  return [...(f.state.events as FightEvent[])];
}

function firstAction(f: Fixture): string | null {
  for (let i = 0; i < 900; i++) {
    stepStance(f, 'stand');
    if (f.animator.action) return f.animator.action.kind;
  }
  return null;
}
