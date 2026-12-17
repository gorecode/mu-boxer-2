import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CombatDataError, combatData, validateCombatData } from '../src/fight/combat-data.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { idleFallbackSprite } from '../src/fight/boxer-animation.ts';
import { deriveHurt, moves, pounceHeight, pouncePlan, pounceTravel, poseLimit } from '../src/fight/moves.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { fighterTouchInputs } from '../src/fight/shell.ts';
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import { FightReplayRecorder, checkFightReplay, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, MatchConfig, PressButton } from '../src/fight/types.ts';

const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const pounce = (): FightInput => frame({ up: true }, [press('light')]);
const light = (): FightInput => frame({}, [press('light')]);
const heavy = (): FightInput => frame({}, [press('heavy')]);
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
  assert.equal(b.me.action, null, 'the pounce completes');
  return events;
}

function drawn(b: Branch): { category: string; index: number } {
  return idleFallbackSprite('animator', b.me, b.s.time, FIGHTERS);
}

test('the catalog pounce keeps its measured four-pose clip and validates its arc tuning', () => {
  const move = moves.animatorClawPounce;
  assert.deepEqual(move.cels.map(cel => [cel.phase, cel.pose]), [
    ['windup', 1], ['active', 2], ['active', 3], ['recovery', 3], ['recovery', 1],
  ]);
  assert.deepEqual(pouncePlan(move), { start: 0.15, duration: 0.7, distance: 560, height: 420 });
  assert.ok(Math.abs(move.windup - 0.15) < 1e-9);
  assert.ok(Math.abs(move.active - (0.7 + 1 / 120)) < 1e-9);
  assert.ok(Math.abs(move.recovery - (0.11666666666666667 + 0.26)) < 1e-9);
  assert.equal(move.damage, 20);
  assert.equal(move.level, 'mid');
  assert.equal(move.reaction, 'heavy');
  assert.equal(move.lift, 0);
  assert.equal(move.range, 339.8);
  assert.equal(poseLimit('animatorClawPounce'), 3);
  for (const cel of move.cels) assert.deepEqual(cel.hurt, combatData.geometry.animatorClawPounce[cel.pose], `pose ${cel.pose}`);
  for (const cel of move.cels.filter(cel => cel.phase === 'active')) {
    assert.deepEqual(cel.hit, [{ left: 160, bottom: 117.9, right: 274.8, top: 241.1 }], 'both paws share one committed claw zone');
  }
  for (const cel of move.cels.filter(cel => cel.phase !== 'active')) assert.deepEqual(cel.hit, [], 'preparation and recovery have no strike');
  assert.deepEqual(deriveHurt('animatorClawPounce', 3), combatData.geometry.animatorClawPounce[3]);
  const raw = JSON.parse(JSON.stringify(combatData)) as { moves: Record<string, { pounce?: { distance: number; height: number } }> };
  delete raw.moves.animatorClawPounce!.pounce;
  assert.throws(() => validateCombatData(raw), CombatDataError, 'the pounce tuning is required');
  const badHeight = JSON.parse(JSON.stringify(combatData)) as typeof raw;
  badHeight.moves.animatorClawPounce!.pounce!.height = -1;
  assert.throws(() => validateCombatData(badHeight), CombatDataError, 'the pounce height is bounded');
  const stray = JSON.parse(JSON.stringify(combatData)) as typeof raw;
  stray.moves.jab!.pounce = { distance: 1, height: 1 };
  assert.throws(() => validateCombatData(stray), CombatDataError, 'only the Animator pounce carries arc tuning');
});

test('Up + Light starts the grounded standing pounce in both seats and preserves the existing controls', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const legacy = branch(seat, 300);
    step(legacy, light());
    for (let i = 0; i < 30; i++) step(legacy);
    const afterLight = legacy.me.action;
    assert.equal(afterLight, null, `${seat}: plain Light starts no claw swipe`);
    step(legacy, heavy());
    assert.equal(legacy.me.action?.kind, 'animatorLightLeft', `${seat}: plain Heavy keeps the claw swipe alternation`);
    legacy.round.dispose();

    const b = branch(seat, 520);
    const handBefore = seat === 'p1' ? b.s.lightHand : b.s.p2.lightHand;
    step(b, pounce());
    assert.equal(b.me.action?.kind, 'animatorClawPounce', `${seat}: held Up + Light starts the pounce`);
    assert.equal(b.me.action?.time, 0);
    assert.equal(b.me.action?.chain, 0);
    assert.equal(b.me.crouch, false, `${seat}: the route is the standing neutral route`);
    assert.equal(b.s.series.length, 0, `${seat}: the standalone pounce invents no series`);
    finish(b);
    assert.equal(seat === 'p1' ? b.s.lightHand : b.s.p2.lightHand, handBefore, `${seat}: the shared light hand is untouched`);
    b.round.dispose();

    // Refusals in the three legal-exclusion states leave no pounce or hidden start.
    const crouched = branch(seat, 520);
    step(crouched, frame({ down: true }));
    step(crouched, frame({ down: true, up: true }, [press('light')]));
    for (let i = 0; i < 30; i++) step(crouched, frame({ down: true }));
    assert.notEqual(crouched.me.action?.kind, 'animatorClawPounce', `${seat}: a crouched press never starts the pounce`);
    crouched.round.dispose();

    const guarded = branch(seat, 520);
    step(guarded, frame({ block: true, up: true }, [press('light')]));
    for (let i = 0; i < 20; i++) step(guarded, block());
    assert.equal(guarded.me.action, null, `${seat}: a guarded press is consumed without storing a pounce`);
    for (let i = 0; i < 30; i++) step(guarded);
    assert.equal(guarded.me.action, null, `${seat}: releasing guard starts no delayed pounce`);
    guarded.round.dispose();

    const air = branch(seat, 520);
    air.me.y = 120; air.me.vy = 0;
    step(air, pounce());
    for (let i = 0; i < 20; i++) step(air);
    assert.notEqual(air.me.action?.kind, 'animatorClawPounce', `${seat}: airborne input cannot start the pounce`);
    air.me.y = 0; air.me.vy = 0;
    for (let i = 0; i < 30; i++) step(air);
    assert.equal(air.me.action, null, `${seat}: the airborne press is not buffered into a landing pounce`);
    air.round.dispose();

    // After a pounce the plain Heavy hand still starts on the untouched left swipe.
    const after = branch(seat, 300);
    step(after, pounce());
    const events = finish(after);
    assert.equal(events.filter(event => event.type === 'hit').length, 1, `${seat}: the pounce contact resolves once`);
    for (let i = 0; i < 20; i++) step(after);
    step(after, heavy());
    assert.equal(after.me.action?.kind, 'animatorLightLeft', `${seat}: the next plain Heavy uses the untouched hand`);
    after.round.dispose();
  }
  const guide = versusGuideEntries('animator', FIGHTERS);
  assert.deepEqual(guide.find(entry => entry.move === 'animatorClawPounce')?.steps, [{ hold: ['up'], button: 'light' }]);
  assert.ok(fighterTouchInputs('animator').includes('up'), 'the shared touch panel exposes the held Up direction');
  assert.ok(fighterTouchInputs('animator').includes('light'), 'the shared touch panel keeps the Light button');
});

test('the actual root follows the parabolic arc with the larger v3 envelope in open space and both facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const animatorX = seat === 'p1' ? combatData.arena.minX : combatData.arena.maxX;
    const b = branch(seat, 1105, animatorX);
    const startX = b.me.x;
    step(b, pounce());
    assert.equal(b.me.action?.kind, 'animatorClawPounce');
    assert.deepEqual(drawn(b), { category: 'animatorClawPounce', index: 1 }, 'the brief existing low crouch opens the move');
    assert.equal(b.me.x, startX); assert.equal(b.me.y, 0);
    const samples: Array<{ time: number; x: number; y: number; pose: number }> = [];
    const events: FightEvent[] = [];
    for (let i = 0; i < 200 && b.me.action !== null; i++) {
      events.push(...step(b));
      if (b.me.action === null) break;
      const pose = drawn(b).index;
      samples.push({ time: b.me.action.time, x: b.me.x, y: b.me.y, pose });
      // Every airborne sample sits on the authored parabolic root curve, not a renderer offset.
      assert.ok(Math.abs(b.me.x - (startX + b.facing * pounceTravel(b.me.action.time, moves))) < 1e-6, `${seat}: root x is the travelled arc`);
      assert.ok(Math.abs(b.me.y - pounceHeight(b.me.action.time, moves)) < 1e-6, `${seat}: root y is the parabola`);
      assert.ok(b.me.x >= combatData.arena.minX && b.me.x <= combatData.arena.maxX, `${seat}: stays inside the arena`);
    }
    const maxY = Math.max(...samples.map(sample => sample.y));
    assert.ok(Math.abs(maxY - 420) < 1, `${seat}: the sampled apex reaches the 420 world-unit envelope (${maxY})`);
    assert.ok(maxY > 342, `${seat}: strictly above the v2 342 arc`);
    assert.equal(drawn(b).category, 'animator', 'the action ends in idle');
    assert.ok(Math.abs(b.me.x - (startX + b.facing * 560)) < 1e-6, `${seat}: lands 560 forward units away`);
    assert.equal(b.me.y, 0, `${seat}: returns to the floor`);
    assert.ok(events.some(event => event.type === 'jump'), `${seat}: takeoff emits one jump`);
    assert.ok(events.some(event => event.type === 'land'), `${seat}: touchdown emits one land`);
    assert.equal(events.filter(event => event.type === 'miss').length, 1, `${seat}: the open-space empty landing whiffs once`);
    assert.equal(events.filter(event => event.type === 'hit' || event.type === 'block').length, 0);
    const poses = new Set(samples.map(sample => sample.pose));
    assert.ok(poses.has(1) && poses.has(2) && poses.has(3), `${seat}: crouch, windup and slash drawings are all shown`);
    const flight = samples.filter(sample => sample.time > 0.15 && sample.time < 0.85 - 1e-6);
    assert.ok(flight.length > 60, `${seat}: windup is held through the flight`);
    assert.ok(flight.every(sample => sample.pose === 2), `${seat}: exact windup cel holds in flight until contact or landing`);
    assert.ok(samples.some(sample => sample.time <= 0.15 && sample.pose === 1), `${seat}: the low crouch precedes flight`);
    b.round.dispose();
  }
});

test('walls and body separation cap the pounce travel and never cross bodies or boundaries', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // Near the far wall with the opponent near the wall: the shared body gap stops the flight.
    const wallGap = 385;
    const animatorX = seat === 'p1' ? 1000 : 600;
    const b = branch(seat, wallGap, animatorX);
    const startX = b.me.x;
    step(b, pounce());
    for (let i = 0; i < 160 && b.me.action !== null; i++) {
      step(b);
      assert.ok(b.me.x >= combatData.arena.minX && b.me.x <= combatData.arena.maxX, `${seat}: wall clamp holds`);
      assert.ok(Math.abs(b.other.x - b.me.x) >= 140 - 1e-6, `${seat}: body separation holds`);
      assert.ok((b.other.x - b.me.x) * b.facing >= 140 - 1e-6, `${seat}: the pounce never crosses the opponent`);
    }
    const advanced = (b.me.x - startX) * b.facing;
    assert.ok(advanced > 0 && advanced < 300, `${seat}: the body gap caps the forward displacement (${advanced.toFixed(1)})`);
    assert.ok(Math.abs(Math.abs(b.other.x - b.me.x) - 140) < 1.5, `${seat}: rests at the ordinary body gap`);
    b.round.dispose();
  }
});

test('a body-clamped pounce stops its travel at touchdown and holds the landing point through grounded recovery', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 160);
    const animatorSlot = seat === 'p1' ? 'player' : 'worker';
    const lowGuard = () => frame({ block: true, down: true });
    step(b, pounce(), lowGuard());
    assert.equal(b.me.action?.kind, 'animatorClawPounce', `${seat}: the close pounce starts`);
    const flight: FightEvent[] = [];
    let landed = false;
    for (let i = 0; i < 200 && b.me.action !== null && !landed; i++) {
      const events = step(b, idleFightInput(), lowGuard());
      flight.push(...events);
      landed = events.some(event => event.type === 'land' && event.target === animatorSlot);
    }
    assert.equal(landed, true, `${seat}: the clamped pounce touches down`);
    assert.equal(b.me.y, 0, `${seat}: touchdown is on the floor`);
    assert.equal(b.me.action?.kind, 'animatorClawPounce', `${seat}: the grounded recovery is still running`);
    assert.equal(flight.filter(event => event.type === 'block').length, 1, `${seat}: the guarded contact resolves once and pushes only the defender`);
    const touchdownX = b.me.x, spent = b.me.action?.slide ?? 0;
    assert.ok(spent < 160, `${seat}: the body gap capped the arc, so most of its travel is unspent at touchdown (${spent.toFixed(1)})`);
    assert.ok(Math.abs(Math.abs(b.other.x - b.me.x) - 140) < 1.5, `${seat}: the flight ended at the ordinary body gap`);
    // The defender releases the guard and walks away while the Animator is still recovering.
    const retreat = () => frame(b.facing === 1 ? { right: true } : { left: true });
    let recoverySteps = 0;
    for (let i = 0; i < 200 && b.me.action !== null; i++) {
      step(b, idleFightInput(), retreat());
      assert.equal(b.me.x, touchdownX, `${seat}: grounded recovery step ${i} keeps the landing point`);
      recoverySteps++;
    }
    assert.ok(recoverySteps > 20, `${seat}: the whole grounded recovery was observed (${recoverySteps} steps)`);
    assert.equal(b.me.action, null, `${seat}: the pounce completes`);
    assert.ok(Math.abs(b.other.x - b.me.x) > 200, `${seat}: the defender really retreated`);
    b.round.dispose();
  }
});

test('ascent and descent hits switch to slash on the contact step, hold through hitstop and never land a second hit', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const [label, gap, expectEarly] of [['ascent', 520, true], ['descent', 740, false]] as const) {
      const b = branch(seat, gap);
      const maxHp = b.other.maxHp;
      step(b, pounce());
      const events: FightEvent[] = [];
      let contactStep = -1, contactY = 0, contactPose = 0, contactTime = 0;
      for (let i = 0; i < 220 && b.me.action !== null; i++) {
        const beforePose = b.me.action ? drawn(b).index : null;
        const stepEvents = step(b);
        events.push(...stepEvents);
        if (stepEvents.some(event => event.type === 'hit')) {
          contactStep = i;
          contactY = b.me.y;
          contactPose = drawn(b).index;
          contactTime = b.me.action!.time;
          assert.equal(beforePose, 2, `${seat} ${label}: windup is still drawn before the contact step`);
          assert.equal(contactPose, 3, `${seat} ${label}: slash draws on the same simulation step as the hit`);
          assert.equal(b.me.action?.result, 'hit');
          assert.equal(b.me.action?.connected, true);
          assert.ok(b.me.stop > 0, `${seat} ${label}: clean contact applies hitstop`);
          const frozenTime = b.me.action!.time, frozenX = b.me.x, frozenY = b.me.y;
          const frozenEvents = step(b);
          events.push(...frozenEvents);
          assert.equal(b.me.action!.time, frozenTime, `${seat} ${label}: hitstop freezes the pounce clock`);
          assert.equal(b.me.x, frozenX); assert.equal(b.me.y, frozenY);
          assert.equal(drawn(b).index, 3, `${seat} ${label}: the committed slash holds through hitstop`);
        }
      }
      assert.ok(contactStep >= 0 && contactTime > 0, `${seat} ${label}: the pounce connected`);
      assert.ok(contactY > 0, `${seat} ${label}: the contact lands in the air (${contactY})`);
      assert.equal(contactTime < 0.15 + 0.35, expectEarly, `${seat} ${label}: correct side of the apex`);
      assert.equal(events.filter(event => event.type === 'hit').length, 1, `${seat} ${label}: both paws resolve exactly one hit`);
      assert.equal(events.filter(event => event.type === 'block' || event.type === 'miss').length, 0);
      assert.equal(b.other.hp, maxHp - 20, `${seat} ${label}: one damage application, no landing event`);
      assert.equal(b.me.action, null);
      assert.equal(drawn(b).category, 'animator', `${seat} ${label}: recovery finishes in idle`);
      b.round.dispose();
    }
  }
});

test('a blocked pounce commits the one strike without damage and a landing-only contact still resolves once', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const guarded = branch(seat, 740);
    const guard = () => frame({ block: true });
    step(guarded, pounce(), guard());
    const events: FightEvent[] = [];
    let hitStepBlock = false;
    for (let i = 0; i < 220 && guarded.me.action !== null; i++) {
      const stepEvents = step(guarded, idleFightInput(), guard());
      events.push(...stepEvents);
      if (stepEvents.some(event => event.type === 'block')) {
        hitStepBlock = true;
        assert.equal(guarded.me.action?.result, 'block');
        assert.equal(guarded.me.action?.connected, true);
        assert.equal(drawn(guarded).index, 3, `${seat}: the blocked contact still commits the slash pose`);
      }
    }
    assert.equal(hitStepBlock, true, `${seat}: the facing guard blocks the pounce`);
    assert.equal(events.filter(event => event.type === 'block').length, 1, `${seat}: one guard result for both paws`);
    assert.equal(events.filter(event => event.type === 'hit').length, 0);
    assert.equal(guarded.other.hp, guarded.other.maxHp, `${seat}: block preserves HP`);
    assert.ok(guarded.other.guard < 100, `${seat}: the block spends the shared guard meter`);
    assert.equal(guarded.me.action, null);
    guarded.round.dispose();

    const touchdown = branch(seat, 899.5);
    step(touchdown, pounce());
    const touchdownEvents: FightEvent[] = [];
    let hitY: number | null = null;
    for (let i = 0; i < 240 && touchdown.me.action !== null; i++) {
      const stepEvents = step(touchdown);
      touchdownEvents.push(...stepEvents);
      if (stepEvents.some(event => event.type === 'hit')) {
        hitY = touchdown.me.y;
        assert.equal(touchdown.me.action?.time >= 0.15 + 0.7 - 1e-9, true, `${seat}: the hit is at touchdown`);
        assert.equal(drawn(touchdown).index, 3, `${seat}: touchdown plays the same slash once`);
      }
    }
    assert.ok(hitY !== null && Math.abs(hitY) < 1e-6, `${seat}: the only contact happens on the floor at touchdown`);
    assert.equal(touchdownEvents.filter(event => event.type === 'hit').length, 1, `${seat}: the landing contact resolves once`);
    assert.equal(touchdownEvents.filter(event => event.type === 'block' || event.type === 'miss').length, 0);
    assert.equal(touchdown.other.hp, touchdown.other.maxHp - 20);
    assert.equal(touchdown.me.action, null);
    touchdown.round.dispose();
  }
});

test('a response window allows a delayed block, an empty landing whiffs and leaves a punishable recovery', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // The defender reads the windup and raises guard before the descent contact.
    const respond = branch(seat, 740);
    step(respond, pounce());
    for (let i = 0; i < 24; i++) step(respond);
    assert.equal(respond.me.action?.kind, 'animatorClawPounce');
    assert.ok(respond.me.y > 0, `${seat}: the defender raises guard while the pounce is airborne`);
    const responseEvents: FightEvent[] = [];
    for (let i = 0; i < 220 && respond.me.action !== null; i++) responseEvents.push(...step(respond, idleFightInput(), block()));
    assert.equal(responseEvents.filter(event => event.type === 'block').length, 1, `${seat}: the delayed guard answers the readable pounce`);
    assert.equal(responseEvents.filter(event => event.type === 'hit').length, 0);
    assert.equal(respond.other.hp, respond.other.maxHp);
    respond.round.dispose();

    // Whiff at 901: the full 560 arc stops 1.2 px short and displays its miss.
    const whiff = branch(seat, 901, seat === 'p1' ? combatData.arena.minX : combatData.arena.maxX);
    step(whiff, pounce());
    const whiffLog = finish(whiff);
    assert.equal(whiffLog.filter(event => event.type === 'miss').length, 1, `${seat}: the empty landing displays its whiff`);
    assert.equal(whiffLog.filter(event => event.type === 'hit' || event.type === 'block').length, 0);
    assert.equal(whiff.other.hp, whiff.other.maxHp);
    whiff.round.dispose();

    // The same short whiff is punished by the Boxer's rear kick during recovery.
    const punish = branch(seat, 901, seat === 'p1' ? combatData.arena.minX : combatData.arena.maxX);
    step(punish, pounce());
    let touchdownSeen = false;
    let punishHit = false;
    const punishLog: FightEvent[] = [];
    const animatorSlot = seat === 'p1' ? 'player' : 'worker';
    for (let i = 0; i < 260 && punish.me.action !== null; i++) {
      const other = touchdownSeen ? frame({}, [press('rearKick')]) : idleFightInput();
      const stepEvents = step(punish, idleFightInput(), other);
      punishLog.push(...stepEvents);
      if (!touchdownSeen && punish.me.y === 0 && i > 30) touchdownSeen = true;
      if (stepEvents.some(event => event.type === 'hit' && event.target === animatorSlot && event.attack === 'rearKick')) {
        punishHit = true;
        break;
      }
    }
    assert.equal(touchdownSeen, true, `${seat}: the whiff lands on the floor`);
    assert.equal(punishLog.filter(event => event.type === 'hit' && event.attack === 'animatorClawPounce').length, 0, `${seat}: the short whiff deals no pounce damage`);
    assert.equal(punishHit, true, `${seat}: the Boxer's rear kick punishes the recovery`);
    assert.ok(punish.me.hp < punish.me.maxHp, `${seat}: the punish removes Animator HP`);
    assert.equal(punish.me.action, null, `${seat}: the punish interrupts the recovery`);
    punish.round.dispose();
  }
});

test('a live hit interrupts the pounce mid-flight and no pounce movement or elevation survives it', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 580);
    step(b, pounce());
    let interruptedAt: { x: number; y: number; time: number } | null = null;
    const animatorSlot = seat === 'p1' ? 'player' : 'worker';
    for (let i = 0; i < 70; i++) {
      const other = i === 26 ? frame({}, [press('rearKick')]) : idleFightInput();
      const events = step(b, idleFightInput(), other);
      if (events.some(event => event.type === 'hit' && event.target === animatorSlot && event.attack === 'rearKick')) {
        interruptedAt = { x: b.me.x, y: b.me.y, time: b.me.action?.time ?? 0 };
        assert.equal(b.me.action, null, `${seat}: ordinary hit reaction clears the pounce action`);
        assert.notEqual(b.me.reaction, null, `${seat}: the shared reaction carries the interruption`);
        break;
      }
    }
    assert.ok(interruptedAt, `${seat}: the live Boxer attack interrupts the pounce`);
    assert.ok(interruptedAt!.y > 50, `${seat}: the interruption lands mid-flight (y=${interruptedAt!.y})`);
    const yAtInterrupt = interruptedAt!.y;
    const xAtInterrupt = interruptedAt!.x;
    let maxYAfter = 0, forwardAfter = 0, landed = false;
    for (let i = 0; i < 160; i++) {
      step(b);
      if (b.me.action?.kind === 'animatorClawPounce') assert.fail(`${seat}: the interrupted pounce never resumes`);
      maxYAfter = Math.max(maxYAfter, b.me.y);
      forwardAfter = Math.max(forwardAfter, (b.me.x - xAtInterrupt) * b.facing);
      if (b.me.y === 0) landed = true;
    }
    assert.ok(maxYAfter < yAtInterrupt + 1e-6, `${seat}: elevation only follows the normal fall after interruption`);
    assert.ok(forwardAfter < 1e-6, `${seat}: no forward pounce travel survives the interruption`);
    assert.equal(landed, true, `${seat}: the interrupted body falls to the floor under the normal physics path`);
    b.round.dispose();
  }
});

test('pause, hitstop reset and a mid-flight snapshot or replay preserve the flight state and one landing', () => {
  // Pause freezes the root, clock and action mid-flight.
  const paused = branch('p1', 740);
  step(paused, pounce());
  for (let i = 0; i < 30; i++) step(paused);
  assert.ok(paused.me.y > 0);
  paused.round.pause();
  const frozen = { x: paused.me.x, y: paused.me.y, time: paused.me.action!.time, fight: paused.s.time };
  for (let i = 0; i < 20; i++) step(paused);
  assert.deepEqual({ x: paused.me.x, y: paused.me.y, time: paused.me.action!.time, fight: paused.s.time }, frozen);
  paused.round.resume();
  step(paused);
  assert.notEqual(paused.me.action?.time, frozen.time, 'resuming continues the same flight');
  paused.round.dispose();

  // A practice retry/reset clears the airborne pounce state back to the marks.
  const retryState = createFightState('street', true, { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  retryState.phase = 'fighting'; retryState.countdown = 0;
  const retry = new FightSession('street', true, retryState, undefined, undefined, FIGHTERS);
  retry.stepFrame(pounce());
  for (let i = 0; i < 30; i++) retry.stepFrame(idleFightInput());
  assert.ok(retryState.player.y > 0 && retryState.player.action?.kind === 'animatorClawPounce');
  retry.training.stageFreePractice(false);
  assert.equal(retryState.player.action, null, 'the retry boundary clears the pounce action');
  assert.equal(retryState.player.y, 0, 'the retry boundary returns the root to the floor');
  assert.deepEqual([retryState.player.x, retryState.worker.x], [600, 830]);
  retry.dispose();

  // Snapshot mid-flight: the same arc continues and lands the one contact once.
  const match: MatchConfig = { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', true, match, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1; state.worker.x = 1170; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(pounce());
  for (let i = 0; i < 48; i++) session.stepFrame(idleFightInput());
  assert.equal(state.player.action?.kind, 'animatorClawPounce');
  assert.ok(state.player.y > 200, 'the saved moment is airborne');
  assert.ok((state.player.action?.slide ?? 0) > 100, 'the saved moment records its spent flight distance');
  const savedText = serializeTrainingSnapshot(state, { speed: 1, hitboxes: false });
  const snapshot = parseTrainingSnapshot(savedText, { fighters: FIGHTERS });
  assert.equal(snapshot.state.player.action?.kind, 'animatorClawPounce');
  const restored = restoreTrainingSnapshot(snapshot);
  assert.equal(restored.player.action?.kind, 'animatorClawPounce');
  assert.deepEqual([restored.player.x, restored.player.y], [state.player.x, state.player.y]);
  assert.deepEqual(restored.player.action?.slide, state.player.action?.slide);
  const reference = sessionOf(restored);
  let hits = 0;
  for (let i = 0; i < 260 && (state.player.action !== null || restored.player.action !== null); i++) {
    if (state.player.action !== null) session.stepFrame(idleFightInput());
    if (restored.player.action !== null) reference.stepFrame(idleFightInput());
    if ((restored.events as FightEvent[]).some(event => event.type === 'hit' && event.attack === 'animatorClawPounce')) hits++;
    if (state.player.action !== null && restored.player.action !== null) {
      assert.ok(Math.abs(state.player.x - restored.player.x) < 1e-6, 'the restored root follows the same horizontal flight');
      assert.ok(Math.abs(state.player.y - restored.player.y) < 1e-6, 'the restored root follows the same elevation');
      assert.equal(state.player.action.time, restored.player.action.time);
    }
  }
  assert.equal(restored.player.action, null);
  assert.equal(restored.player.y, 0);
  assert.equal(hits, 1, 'the restored mid-flight moment lands exactly one pounce hit');
  assert.equal(restored.worker.hp, state.worker.hp, 'the restored contact matches the uninterrupted one');
  session.dispose();

  // A recording paused mid-flight replays the whole arc and the same single contact.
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
  record(pounce());
  let replayHit = false;
  for (let i = 0; i < 50; i++) {
    const events = record(idleFightInput());
    replayHit ||= events.some(event => event.type === 'hit' && event.attack === 'animatorClawPounce');
  }
  assert.ok(replayState.player.y > 0 && replayState.player.action?.kind === 'animatorClawPounce', 'the recording pauses mid-flight');
  replaySession.pause();
  recorder.transition('pause');
  const replay = parseFightReplay(serializeFightReplay(recorder.snapshot(replaySession.state, replaySession.profile())), { build });
  assert.equal(replay.final.player.action?.kind, 'animatorClawPounce');
  assert.ok(replay.final.player.y > 0);
  const check = checkFightReplay(replay, { build });
  assert.deepEqual(check.mismatches, []);
  assert.equal(check.ok, true);
  assert.equal(replayHit, replay.contacts.some(contact => contact.type === 'hit' && contact.attack === 'animatorClawPounce'));
  replaySession.dispose();
});
