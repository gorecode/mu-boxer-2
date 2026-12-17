import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CombatDataError, combatData, validateCombatData } from '../src/fight/combat-data.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { DEFAULT_KEYBOARD_BUTTONS, DEFAULT_PAD_BUTTONS } from '../src/fight/move-guide.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { idleFallbackSprite } from '../src/fight/boxer-animation.ts';
import { deriveHurt, hopHeight, hopPlan, hopTravel, moves, poseLimit, strikeAt } from '../src/fight/moves.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { fighterTouchInputs } from '../src/fight/shell.ts';
import { versusCommand, versusGuideEntries, versusGuideRow, rowTouchActions } from '../src/game/versus-guide.ts';
import { FightReplayRecorder, checkFightReplay, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { celAt } from '../src/fight/moves.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, MatchConfig, PressButton } from '../src/fight/types.ts';

const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const dir = (held: Partial<DirectionFrame> = {}): InputEvent => ({ type: 'directions', frame: { ...neutral(), ...held } });

interface Branch {
  round: PvPRound;
  s: Fight;
  me: Fight['player'];
  other: Fight['player'];
  seat: 'p1' | 'p2';
  facing: 1 | -1;
}

/** A two-human round with the Animator on the named seat and Boxer opposite at `gap`. */
function branch(seat: 'p1' | 'p2', gap = 300, animatorX?: number): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'animator', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'animator', p2Controller: 'human' });
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  const facing: 1 | -1 = seat === 'p1' ? 1 : -1;
  const ax = animatorX ?? (seat === 'p1' ? 430 : 1170);
  const bx = ax + facing * gap;
  assert.ok(bx >= combatData.arena.minX && bx <= combatData.arena.maxX, `legal staging gap ${gap} stays inside the arena`);
  const me = seat === 'p1' ? s.player : s.worker;
  const other = seat === 'p1' ? s.worker : s.player;
  me.x = ax; me.facing = facing;
  other.x = bx; other.facing = facing === 1 ? -1 : 1;
  return { round, s, me, other, seat, facing };
}

function step(b: Branch, sample: FightInput = idleFightInput(), other: FightInput = idleFightInput()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

/** The real directional-history taps: forward, release, forward, release + Lead Kick. */
function tapSequence(fwd: 'left' | 'right'): FightInput[] {
  return [
    frame({ [fwd]: true }, [dir({ [fwd]: true })]),
    frame({}, [dir({})]),
    frame({ [fwd]: true }, [dir({ [fwd]: true })]),
    frame({}, [dir({}), press('leadKick')]),
  ];
}

function airWheelInputs(b: Branch): FightInput[] {
  return tapSequence(b.facing === 1 ? 'right' : 'left');
}

function startAirWheel(b: Branch, other: FightInput = idleFightInput()): void {
  for (const input of airWheelInputs(b)) step(b, input, other);
}

function finish(b: Branch, other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 240 && b.me.action !== null; i++) events.push(...step(b, idleFightInput(), other));
  assert.equal(b.me.action, null, 'the Air Wheel completes');
  return events;
}

function drawn(b: Branch): { category: string; index: number } {
  return idleFallbackSprite('animator', b.me, b.s.time, FIGHTERS);
}

function actionKind(f: Fight['player']): string {
  return f.action?.kind ?? '';
}

test('the catalog Air Wheel requires a bounded hop and both strike windows end before the landing cel', () => {
  const m = moves.animatorAirWheel;
  assert.deepEqual(m.hop, { distance: 420, height: 245 });
  const plan = hopPlan(m)!;
  assert.ok(Math.abs(plan.start - 0.15) < 1e-9, 'the hop starts after the grounded spring compression');
  assert.ok(Math.abs(plan.duration - 0.5) < 1e-9, 'the hop spans the two kicks through the folded descent');
  assert.deepEqual({ distance: plan.distance, height: plan.height }, { distance: 420, height: 245 });
  assert.equal(hopHeight(0, moves), 0);
  assert.equal(hopHeight(plan.start, moves), 0);
  assert.ok(Math.abs(hopHeight(plan.start + plan.duration / 2, moves) - 245) < 1e-9);
  assert.equal(hopHeight(plan.start + plan.duration, moves), 0);
  assert.ok(Math.abs(hopTravel(plan.start + plan.duration / 2, moves) - 210) < 1e-9);
  assert.equal(hopTravel(plan.start + plan.duration, moves), 420);
  assert.equal(poseLimit('animatorAirWheel'), 5);
  assert.equal(strikeAt('animatorAirWheel', 0.14), -1, 'windup has no strike');
  assert.equal(strikeAt('animatorAirWheel', 0.15), 0, 'the near-boot window opens at the takeoff boundary');
  assert.equal(strikeAt('animatorAirWheel', 0.299), 0);
  assert.equal(strikeAt('animatorAirWheel', 0.3), -1, 'the exchange warns before the far boot');
  assert.equal(strikeAt('animatorAirWheel', 0.34), -1);
  assert.equal(strikeAt('animatorAirWheel', 0.38), 1, 'the second active cel is the far boot');
  assert.equal(strikeAt('animatorAirWheel', 0.499), 1);
  assert.equal(strikeAt('animatorAirWheel', 0.5), -1, 'both strike windows close before the landing');
  assert.equal(strikeAt('animatorAirWheel', 0.65), -1, 'the four-point landing has no strike');
  assert.equal(hopHeight(0.65, moves), 0, 'the grounded landing begins on the floor');
  assert.equal(celAt('animatorAirWheel', 0.65, moves).cel.pose, 5);
  for (const cel of m.cels) assert.deepEqual(cel.hurt, combatData.geometry.animatorAirWheel[cel.pose]);
  assert.deepEqual(deriveHurt('animatorAirWheel', 5), combatData.geometry.animatorAirWheel[5]);
  const raw = JSON.parse(JSON.stringify(combatData)) as { moves: Record<string, { hop?: { distance: number; height: number } }> };
  delete raw.moves.animatorAirWheel!.hop;
  assert.throws(() => validateCombatData(raw), CombatDataError, 'the hop tuning is required');
  const badHeight = JSON.parse(JSON.stringify(combatData)) as typeof raw;
  badHeight.moves.animatorAirWheel!.hop!.height = -1;
  assert.throws(() => validateCombatData(badHeight), CombatDataError, 'the hop height is bounded');
  const stray = JSON.parse(JSON.stringify(combatData)) as typeof raw;
  stray.moves.jab!.hop = { distance: 1, height: 1 };
  assert.throws(() => validateCombatData(stray), CombatDataError, 'only the Air Wheel carries hop tuning');
});

test('double Forward + Lead Kick follows facing in both seats, preserves existing buttons and shows the shared guide', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 400);
    const handBefore = seat === 'p1' ? b.s.lightHand : b.s.p2.lightHand;
    startAirWheel(b);
    assert.equal(b.me.action?.kind, 'animatorAirWheel', `${seat}: double forward + Lead Kick starts the Air Wheel`);
    assert.equal(b.me.action?.time, 0);
    assert.equal(b.me.action?.chain, 0);
    assert.equal(b.me.crouch, false, `${seat}: the route is the standing grounded route`);
    assert.equal(b.s.series.length, 0, `${seat}: the standalone Air Wheel invents no series`);
    assert.equal(b.me.facing, b.facing, `${seat}: the start commits to the current facing`);
    finish(b);
    assert.equal(seat === 'p1' ? b.s.lightHand : b.s.p2.lightHand, handBefore, `${seat}: the shared light hand is untouched`);
    b.round.dispose();

    // Down + Lead Kick keeps the crouch kick even when the double-forward history is fresh.
    const crouched = branch(seat, 400);
    const fwd = crouched.facing === 1 ? 'right' : 'left';
    step(crouched, frame({ [fwd]: true }, [dir({ [fwd]: true })]));
    step(crouched, frame({}, [dir({})]));
    step(crouched, frame({ [fwd]: true }, [dir({ [fwd]: true })]));
    step(crouched, frame({ [fwd]: true, down: true }, [dir({ [fwd]: true, down: true })]));
    step(crouched, frame({ down: true }, [dir({ down: true }), press('leadKick')]));
    assert.equal(crouched.me.action?.kind, 'animatorCrouchKick', `${seat}: Down + Lead Kick stays the crouching kick`);
    crouched.round.dispose();

    // Rear Kick keeps the standing high kick.
    const rear = branch(seat, 380);
    step(rear, frame({}, [press('rearKick')]));
    assert.equal(rear.me.action?.kind, 'animatorHighKick', `${seat}: Rear Kick still starts the high kick`);
    rear.round.dispose();

    // Up + Light keeps the two-paw claw pounce.
    const pounce = branch(seat, 520);
    step(pounce, frame({ up: true }, [press('light')]));
    assert.equal(pounce.me.action?.kind, 'animatorClawPounce', `${seat}: Up + Light still starts the claw pounce`);
    pounce.round.dispose();

    // A plain standing Lead Kick answers nothing without the double-forward chord.
    const plain = branch(seat, 400);
    step(plain, frame({}, [press('leadKick')]));
    for (let i = 0; i < 30; i++) step(plain);
    assert.equal(plain.me.action, null, `${seat}: plain standing Lead Kick stays an ungranted refusal`);
    plain.round.dispose();

    // The Heavy hand alternation remains left, right (#894); plain Light starts
    // the standing bite (#908) and never a claw.
    const lights = branch(seat, 300);
    step(lights, frame({}, [press('light')]));
    assert.equal(lights.me.action?.kind, 'animatorStandingBite', `${seat}: plain Light starts the standing bite, not a claw swipe`);
    finish(lights);
    step(lights, frame({}, [press('heavy')]));
    assert.equal(lights.me.action?.kind, 'animatorLightLeft', `${seat}: the Heavy alternation still starts left`);
    finish(lights);
    for (let i = 0; i < 12; i++) step(lights);
    step(lights, frame({}, [press('heavy')]));
    assert.equal(lights.me.action?.kind, 'animatorLightRight', `${seat}: the next Heavy press is the other hand`);
    lights.round.dispose();
  }

  // Airborne and guarded presses never start or store the Air Wheel.
  for (const seat of ['p1', 'p2'] as const) {
    const air = branch(seat, 400);
    air.me.y = 120; air.me.vy = 0;
    for (const input of airWheelInputs(air)) step(air, input);
    for (let i = 0; i < 20; i++) step(air);
    assert.notEqual(air.me.action?.kind, 'animatorAirWheel', `${seat}: airborne input cannot start the Air Wheel`);
    air.me.y = 0; air.me.vy = 0;
    for (let i = 0; i < 40; i++) step(air);
    assert.equal(air.me.action, null, `${seat}: the airborne press leaves no buffered Air Wheel after landing`);
    air.round.dispose();

    const guarded = branch(seat, 400);
    const block = frame({ block: true });
    const fwd = guarded.facing === 1 ? 'right' : 'left';
    step(guarded, frame({ block: true, [fwd]: true }, [dir({ block: true, [fwd]: true })]), block);
    step(guarded, frame({ block: true }, [dir({ block: true })]), block);
    step(guarded, frame({ block: true, [fwd]: true }, [dir({ block: true, [fwd]: true })]), block);
    step(guarded, frame({ block: true }, [dir({ block: true }), press('leadKick')]), block);
    for (let i = 0; i < 20; i++) {
      step(guarded, block, block);
      assert.notEqual(guarded.me.action?.kind, 'animatorAirWheel', `${seat}: a guarded press is consumed without storing an Air Wheel`);
    }
    assert.equal(guarded.me.action, null, `${seat}: a guarded press starts nothing while held`);
    for (let i = 0; i < 40; i++) step(guarded);
    assert.equal(guarded.me.action, null, `${seat}: releasing guard starts no delayed Air Wheel`);
    guarded.round.dispose();
  }

  const guide = versusGuideEntries('animator', FIGHTERS);
  const entry = guide.find(candidate => candidate.move === 'animatorAirWheel');
  assert.ok(entry, 'the shared move guide lists the Air Wheel');
  assert.deepEqual(entry!.steps, [{ seq: [{ dir: 'forward', taps: 2 }], button: 'leadKick' }]);
  assert.equal(DEFAULT_KEYBOARD_BUTTONS.leadKick, 'N', 'the default Lead Kick keycap stays N');
  assert.equal(versusCommand(entry!, null, 'p1', 1, 'animator', FIGHTERS), '→ ×2 + N');
  assert.equal(versusCommand(entry!, null, 'p1', -1, 'animator', FIGHTERS), '← ×2 + N');
  assert.equal(versusCommand(entry!, { kind: 'pad', uid: 0 }, 'p1', 1, 'animator', FIGHTERS), `→ ×2 + ${DEFAULT_PAD_BUTTONS.leadKick}`);
  const row = versusGuideRow(entry!, { seat: 'p1', device: { kind: 'touch' }, facing: 1, character: 'animator', registry: FIGHTERS, language: 'ru' });
  assert.match(row.command, /→ ×2 \+ /, 'the touch panel quotes the real forward double and Lead Kick button');
  assert.deepEqual([...rowTouchActions(entry!, 'animator', FIGHTERS)], ['left', 'right', 'leadKick']);
  for (const action of ['left', 'right', 'leadKick']) {
    assert.ok(fighterTouchInputs('animator').includes(action), `the Animator touch panel exposes ${action}`);
  }
  assert.ok(!fighterTouchInputs('animator').includes('dodge'), 'the Animator panel does not fall back to the Boxer kit');
});

test('the actual root follows the bounded forward hop in open space in both seats and facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const animatorX = seat === 'p1' ? combatData.arena.minX : combatData.arena.maxX;
    const b = branch(seat, combatData.arena.width - 2 * combatData.arena.minX, animatorX);
    startAirWheel(b);
    assert.equal(b.me.action?.kind, 'animatorAirWheel');
    const startX = b.me.x;
    assert.equal(b.me.action?.time, 0, 'the action starts from the staged position before its windup advances');
    assert.equal(b.me.y, 0);
    assert.deepEqual(drawn(b), { category: 'animatorAirWheel', index: 0 }, 'the compressed spring opens grounded');
    const samples: Array<{ time: number; x: number; y: number; pose: number; slide: number }> = [];
    const events: FightEvent[] = [];
    for (let i = 0; i < 220 && b.me.action !== null; i++) {
      events.push(...step(b));
      const action = b.me.action;
      if (action === null) break;
      const time: number = action.time;
      const pose = drawn(b).index;
      samples.push({ time, x: b.me.x, y: b.me.y, pose, slide: action.slide ?? 0 });
      assert.ok(Math.abs(b.me.x - (startX + b.facing * hopTravel(time, moves))) < 1e-6, `${seat}: root x follows the hop budget`);
      assert.ok(Math.abs(b.me.y - hopHeight(time, moves)) < 1e-6, `${seat}: root y follows the hop parabola`);
      assert.equal(drawn(b).category, 'animatorAirWheel');
      assert.equal(pose, celAt('animatorAirWheel', time, moves).cel.pose, `${seat}: the clip drives the drawn pose`);
      assert.ok(b.me.x >= combatData.arena.minX && b.me.x <= combatData.arena.maxX);
      assert.equal(b.me.facing, b.facing, `${seat}: the hop never changes facing`);
      assert.ok(Math.abs((action.slide ?? 0) - hopTravel(time, moves)) < 1e-6, `${seat}: the spent displacement rides the action`);
    }
    assert.equal(b.me.action, null, 'the Air Wheel completes');
    assert.equal(b.me.y, 0, 'the hop lands on the floor');
    assert.ok(Math.abs(b.me.x - (startX + b.facing * 420)) < 1e-6, `${seat}: lands its full 420-unit budget in open space`);
    assert.equal(drawn(b).category, 'animator');
    const maxY = Math.max(...samples.map(sample => sample.y));
    assert.ok(maxY > 240 && maxY <= 245 + 1e-6, `${seat}: the arc reaches the 245 peak (${maxY})`);
    const windup = samples.filter(sample => sample.time < 0.15 - 1e-9);
    assert.ok(windup.length > 0 && windup.every(sample => sample.x === startX && sample.y === 0 && sample.pose === 0),
      `${seat}: the grounded spring compression holds before takeoff`);
    const airborne = samples.filter(sample => sample.time > 0.15 + 1e-9 && sample.time < 0.65 - 1e-9);
    assert.ok(airborne.length > 50 && airborne.every(sample => sample.y > 0), `${seat}: the flight is actually airborne`);
    const poses = new Set(samples.map(sample => sample.pose));
    for (const pose of [0, 1, 2, 3, 4, 5]) assert.ok(poses.has(pose), `${seat}: approved cel pose ${pose} plays`);
    const landing = samples.filter(sample => sample.time >= 0.65 - 1e-9);
    assert.ok(landing.length > 0 && landing.every(sample => sample.y === 0 && sample.pose === 5), `${seat}: the four-point landing rests on the floor`);
    assert.ok(samples.every(sample => sample.time < 0.5 || strikeAt('animatorAirWheel', sample.time, moves) === -1),
      `${seat}: no strike window survives to the landing`);
    assert.equal(events.filter(event => event.type === 'jump').length, 1, `${seat}: takeoff emits one jump`);
    assert.equal(events.filter(event => event.type === 'land').length, 1, `${seat}: touchdown emits one land`);
    assert.equal(events.filter(event => event.type === 'hit' || event.type === 'block').length, 0);
    assert.equal(events.filter(event => event.type === 'miss').length, 1, `${seat}: the open-space empty landing whiffs once`);
    b.round.dispose();
  }
});

test('walls and body separation cap the hop and never cross bodies or arena bounds', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const wallGap = 385;
    const animatorX = seat === 'p1' ? 1000 : 600;
    const b = branch(seat, wallGap, animatorX);
    const startX = b.me.x;
    startAirWheel(b);
    for (let i = 0; i < 220 && b.me.action !== null; i++) {
      step(b);
      assert.ok(b.me.x >= combatData.arena.minX && b.me.x <= combatData.arena.maxX, `${seat}: the wall clamp holds`);
      assert.ok(Math.abs(b.other.x - b.me.x) >= 140 - 1e-6, `${seat}: body separation holds`);
      assert.ok((b.other.x - b.me.x) * b.facing >= 140 - 1e-6, `${seat}: the hop never crosses the opponent`);
    }
    const advanced = (b.me.x - startX) * b.facing;
    assert.ok(advanced > 0 && advanced < wallGap - 140 + 1e-6, `${seat}: the body gap caps the forward displacement (${advanced.toFixed(1)})`);
    assert.ok(Math.abs(Math.abs(b.other.x - b.me.x) - 140) < 1.5, `${seat}: it rests at the ordinary body gap`);
    b.round.dispose();
  }
});

test('each boot resolves at most once with independent guard and whiff rules, and the landing is punishable', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // Close range: both boots connect for their own damage values.
    const both = branch(seat, 300);
    startAirWheel(both);
    const bothEvents: FightEvent[] = [];
    for (let i = 0; i < 220 && both.me.action !== null; i++) {
      const events = step(both);
      bothEvents.push(...events);
      if (both.me.action?.contacts) assert.ok(new Set(both.me.action.contacts).size === both.me.action.contacts.length, `${seat}: no strike resolves twice`);
    }
    assert.deepEqual(bothEvents.filter(event => event.type === 'hit').map(event => event.strike), [0, 1], `${seat}: both boots land in order`);
    assert.equal(bothEvents.filter(event => event.type === 'block' || event.type === 'miss').length, 0);
    assert.equal(both.other.hp, both.other.maxHp - 12 - 14, `${seat}: 12 near + 14 far damage`);
    assert.equal(both.me.action, null);
    both.round.dispose();

    // Held guard blocks both contacts independently, spending the shared meter without HP loss.
    const guarded = branch(seat, 300);
    const block = frame({ block: true });
    startAirWheel(guarded, block);
    const guardedEvents: FightEvent[] = [];
    for (let i = 0; i < 220 && guarded.me.action !== null; i++) guardedEvents.push(...step(guarded, idleFightInput(), block));
    assert.deepEqual(guardedEvents.filter(event => event.type === 'block').map(event => event.strike), [0, 1], `${seat}: both guards answer`);
    assert.equal(guardedEvents.filter(event => event.type === 'hit').length, 0);
    assert.equal(guarded.other.hp, guarded.other.maxHp, `${seat}: blocked boots cost no HP`);
    assert.ok(guarded.other.guard < 100, `${seat}: the guard meter pays for both blocks`);
    guarded.round.dispose();

    // The guard is reevaluated for the far boot: block the near kick, release, and the far boot hits.
    const independent = branch(seat, 300);
    startAirWheel(independent, block);
    const independentEvents: FightEvent[] = [];
    let released = false;
    for (let i = 0; i < 220 && independent.me.action !== null; i++) {
      const other = released ? idleFightInput() : block;
      const events = step(independent, idleFightInput(), other);
      independentEvents.push(...events);
      if (!released && events.some(event => event.type === 'block' && event.strike === 0)) released = true;
    }
    assert.deepEqual(independentEvents.filter(event => event.type === 'block').map(event => event.strike), [0], `${seat}: the first boot is blocked`);
    assert.deepEqual(independentEvents.filter(event => event.type === 'hit').map(event => event.strike), [1], `${seat}: the second boot hits when the guard drops`);
    assert.equal(independent.other.hp, independent.other.maxHp - 14, `${seat}: only the far boot deals damage`);
    independent.round.dispose();

    // Far-window-only hit: the near boot passes above/before the target, the far boot lands once.
    const farOnly = branch(seat, 500);
    startAirWheel(farOnly);
    const farEvents: FightEvent[] = [];
    for (let i = 0; i < 220 && farOnly.me.action !== null; i++) farEvents.push(...step(farOnly));
    assert.deepEqual(farEvents.filter(event => event.type === 'hit').map(event => event.strike), [1], `${seat}: only the far boot connects`);
    assert.equal(farEvents.filter(event => event.type === 'block').length, 0);
    assert.equal(farOnly.other.hp, farOnly.other.maxHp - 14);
    farOnly.round.dispose();

    // The readable windup allows a late guard: the far boot is blocked after the first 0.1 s.
    const response = branch(seat, 500);
    startAirWheel(response);
    for (let i = 0; i < 12; i++) step(response);
    const responseEvents: FightEvent[] = [];
    for (let i = 0; i < 220 && response.me.action !== null; i++) responseEvents.push(...step(response, idleFightInput(), block));
    assert.deepEqual(responseEvents.filter(event => event.type === 'block').map(event => event.strike), [1], `${seat}: the late guard answers the readable hop`);
    assert.equal(responseEvents.filter(event => event.type === 'hit').length, 0);
    assert.equal(response.other.hp, response.other.maxHp);
    response.round.dispose();

    // Full whiff: no contact during exchange or landing, one miss, and a real punish on the landing recovery.
    const whiff = branch(seat, 640);
    startAirWheel(whiff);
    const whiffEvents = finish(whiff);
    assert.equal(whiffEvents.filter(event => event.type === 'miss').length, 1, `${seat}: the empty landing whiffs once`);
    assert.equal(whiffEvents.filter(event => event.type === 'hit' || event.type === 'block').length, 0);
    assert.equal(whiff.other.hp, whiff.other.maxHp);
    whiff.round.dispose();

    const punish = branch(seat, 640);
    startAirWheel(punish);
    let punishHit: { beforeAction: string | null; beforeY: number; beforeTime: number } | null = null;
    for (let i = 0; i < 260 && punish.me.action !== null; i++) {
      const beforeAction = punish.me.action?.kind ?? null;
      const beforeY = punish.me.y;
      const beforeTime = punish.me.action?.time ?? 0;
      const other = !punishHit && (punish.me.action?.time ?? 0) >= 0.655
        ? frame({}, [press('leadKick')]) : idleFightInput();
      const events = step(punish, idleFightInput(), other);
      if (!punishHit && events.some(event => event.type === 'hit' && event.attack === 'leadKick')) {
        punishHit = { beforeAction, beforeY, beforeTime };
        assert.equal(punish.me.action, null, `${seat}: the landing punish interrupts the Air Wheel recovery`);
        assert.notEqual(punish.me.reaction, null, `${seat}: the ordinary hit reaction answers the whiff`);
      }
    }
    assert.ok(punishHit, `${seat}: the Boxer punishes the whiff landing`);
    assert.equal(punishHit!.beforeAction, 'animatorAirWheel', `${seat}: the punish lands during the Air Wheel recovery/landing`);
    assert.ok(punishHit!.beforeTime >= 0.655 - 1e-9, `${seat}: the punish lands after the four-point landing begins`);
    assert.equal(punish.me.hp, punish.me.maxHp - moves.leadKick.damage, `${seat}: the whiff cost real health`);
    assert.equal(punish.other.hp, punish.other.maxHp, `${seat}: no Air Wheel damage was dealt`);
    punish.round.dispose();
  }
});

test('hitstop, pause, mid-flight interruption, retry, snapshot and replay preserve the hop state', () => {
  // Hitstop freezes the first contact and the far window still resolves once after it.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 300);
    startAirWheel(b);
    const events: FightEvent[] = [];
    let froze: { time: number; x: number; y: number } | null = null;
    for (let i = 0; i < 220 && b.me.action !== null; i++) {
      const stepEvents = step(b);
      events.push(...stepEvents);
      if (stepEvents.some(event => event.type === 'hit' && event.strike === 0)) {
        assert.ok(b.me.stop > 0, `${seat}: the first boot applies hitstop`);
        froze = { time: b.me.action!.time, x: b.me.x, y: b.me.y };
        const fightTime = b.s.time;
        const frozenEvents = step(b);
        events.push(...frozenEvents);
        assert.equal(b.me.action!.time, froze.time, `${seat}: hitstop freezes the Air Wheel clock`);
        assert.equal(b.me.x, froze.x); assert.equal(b.me.y, froze.y);
        assert.equal(b.s.time, fightTime, `${seat}: hitstop freezes the fight clock`);
      }
    }
    assert.ok(froze, `${seat}: the near boot landed before the far boot`);
    assert.deepEqual(events.filter(event => event.type === 'hit').map(event => event.strike), [0, 1]);
    assert.equal(b.other.hp, b.other.maxHp - 26);
    b.round.dispose();
  }

  // Pause freezes root, clock and action mid-flight; resuming continues the same hop.
  const paused = branch('p1', 640);
  startAirWheel(paused);
  for (let i = 0; i < 30; i++) step(paused);
  assert.ok(paused.me.y > 0, 'the paused hop is airborne');
  paused.round.pause();
  const frozen = { x: paused.me.x, y: paused.me.y, time: paused.me.action!.time, fight: paused.s.time };
  for (let i = 0; i < 20; i++) step(paused);
  assert.deepEqual({ x: paused.me.x, y: paused.me.y, time: paused.me.action!.time, fight: paused.s.time }, frozen);
  paused.round.resume();
  step(paused);
  assert.notEqual(paused.me.action?.time, frozen.time, 'resuming continues the same Air Wheel');
  paused.round.dispose();

  // Mid-flight interruption clears the action; only the ordinary fall remains.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 500);
    startAirWheel(b);
    for (let i = 0; i < 18; i++) step(b);
    let interruptedAt: { x: number; y: number } | null = null;
    const animatorSlot = seat === 'p1' ? 'player' : 'worker';
    for (let i = 0; i < 80; i++) {
      const other = i === 0 ? frame({}, [press('rearKick')]) : idleFightInput();
      const events = step(b, idleFightInput(), other);
      if (events.some(event => event.type === 'hit' && event.target === animatorSlot && event.attack === 'rearKick')) {
        assert.equal(b.me.action, null, `${seat}: ordinary interruption clears the Air Wheel`);
        assert.notEqual(b.me.reaction, null, `${seat}: the shared reaction carries the interruption`);
        interruptedAt = { x: b.me.x, y: b.me.y };
        break;
      }
    }
    assert.ok(interruptedAt, `${seat}: the Boxer interrupts the airborne hop`);
    assert.ok(interruptedAt!.y > 20, `${seat}: the interruption lands mid-flight (y=${interruptedAt!.y})`);
    const yAtInterrupt = interruptedAt!.y, xAtInterrupt = interruptedAt!.x;
    let maxYAfter = 0, forwardAfter = 0, landed = false;
    for (let i = 0; i < 180; i++) {
      step(b);
      if (b.me.action?.kind === 'animatorAirWheel') assert.fail(`${seat}: the interrupted Air Wheel never resumes`);
      maxYAfter = Math.max(maxYAfter, b.me.y);
      forwardAfter = Math.max(forwardAfter, (b.me.x - xAtInterrupt) * b.facing);
      if (b.me.y === 0) landed = true;
    }
    assert.ok(maxYAfter < yAtInterrupt + 1e-6, `${seat}: elevation only follows the normal fall after interruption`);
    assert.ok(forwardAfter < 1e-6, `${seat}: no forward hop expense survives the interruption`);
    assert.equal(landed, true, `${seat}: the interrupted body falls to the floor under the normal physics path`);
    b.round.dispose();
  }

  // Practice retry clears the airborne hop state back to the marks and can start again.
  const retryState = createFightState('street', true, { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  retryState.phase = 'fighting'; retryState.countdown = 0;
  const retry = new FightSession('street', true, retryState, undefined, undefined, FIGHTERS);
  for (const input of tapSequence('right')) retry.stepFrame(input);
  for (let i = 0; i < 30; i++) retry.stepFrame(idleFightInput());
  assert.ok(retryState.player.y > 0 && retryState.player.action?.kind === 'animatorAirWheel');
  retry.training.stageFreePractice(false);
  assert.equal(retryState.player.action, null, 'the retry boundary clears the Air Wheel action');
  assert.equal(retryState.player.y, 0, 'the retry boundary returns the root to the floor');
  assert.deepEqual([retryState.player.x, retryState.worker.x], [600, 830]);
  for (const input of tapSequence('right')) retry.stepFrame(input);
  assert.equal(actionKind(retryState.player), 'animatorAirWheel', 'the retry can start a fresh Air Wheel');
  retry.dispose();

  // Snapshot mid-flight after the near boot: the same arc continues and the far boot resolves once.
  const match: MatchConfig = { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', true, match, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1; state.worker.x = 730; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  for (const input of tapSequence('right')) session.stepFrame(input);
  for (let i = 0; i < 30; i++) session.stepFrame(idleFightInput());
  assert.equal(state.player.action?.kind, 'animatorAirWheel', 'the saved moment is mid-flight');
  assert.ok(state.player.y > 0, 'the saved moment is airborne');
  assert.deepEqual(state.player.action?.contacts, [0], 'the saved moment records the resolved near boot');
  assert.ok((state.player.action?.slide ?? 0) > 0, 'the saved moment records its spent hop distance');
  const savedText = serializeTrainingSnapshot(state, { speed: 1, hitboxes: false });
  const snapshot = parseTrainingSnapshot(savedText, { fighters: FIGHTERS });
  assert.equal(snapshot.state.player.action?.kind, 'animatorAirWheel');
  const restored = restoreTrainingSnapshot(snapshot);
  assert.equal(restored.player.action?.kind, 'animatorAirWheel');
  assert.deepEqual([restored.player.x, restored.player.y], [state.player.x, state.player.y]);
  assert.deepEqual(restored.player.action?.contacts, state.player.action?.contacts);
  assert.deepEqual(restored.player.action?.slide, state.player.action?.slide);
  const reference = sessionOf(restored);
  let hits = 0;
  for (let i = 0; i < 260 && (state.player.action !== null || restored.player.action !== null); i++) {
    if (state.player.action !== null) session.stepFrame(idleFightInput());
    if (restored.player.action !== null) reference.stepFrame(idleFightInput());
    if ((restored.events as FightEvent[]).some(event => event.type === 'hit' && event.attack === 'animatorAirWheel')) hits++;
    if (state.player.action !== null && restored.player.action !== null) {
      assert.ok(Math.abs(state.player.x - restored.player.x) < 1e-6, 'the restored root follows the same horizontal hop');
      assert.ok(Math.abs(state.player.y - restored.player.y) < 1e-6, 'the restored root follows the same elevation');
      assert.equal(state.player.action.time, restored.player.action.time);
    }
  }
  assert.equal(restored.player.action, null);
  assert.equal(restored.player.y, 0);
  assert.equal(hits, 1, 'the restored mid-flight moment resolves exactly the remaining far boot once');
  assert.equal(restored.worker.hp, state.worker.hp, 'the restored contacts match the uninterrupted total');
  assert.equal(restored.worker.hp, 200 - 26);
  session.dispose();

  // A recording paused mid-flight replays the whole hop and both contacts from the stock opening.
  const replayState = createFightState('street', false, match, FIGHTERS);
  const replaySession = new FightSession('street', false, replayState, undefined, undefined, FIGHTERS);
  const build = 'test-build';
  const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: 'idle', match, build }, replaySession.profile());
  replaySession.start();
  recorder.transition('start');
  const record = (input: FightInput): FightEvent[] => {
    replaySession.stepFrame(input);
    recorder.record(replaySession.state, input);
    return [...replayState.events];
  };
  for (let i = 0; i < 200 && replayState.phase !== 'fighting'; i++) record(idleFightInput());
  assert.equal(replayState.phase, 'fighting');
  const walk = frame({ right: true }, [dir({ right: true })]);
  for (let i = 0; i < 400 && Math.abs(replayState.worker.x - replayState.player.x) > 320; i++) record(walk);
  assert.ok(Math.abs(replayState.worker.x - replayState.player.x) <= 320, 'the recorded walk closes to the Air Wheel range');
  record(frame({}, [dir({})]));
  for (const input of tapSequence('right')) record(input);
  for (let i = 0; i < 200; i++) {
    record(idleFightInput());
    if (replayState.player.action?.kind === 'animatorAirWheel' && replayState.player.action.time >= 0.55 && replayState.player.y > 0) break;
  }
  assert.ok(replayState.player.action?.kind === 'animatorAirWheel' && replayState.player.y > 0, 'the recording pauses mid-flight');
  replaySession.pause();
  recorder.transition('pause');
  const replay = parseFightReplay(serializeFightReplay(recorder.snapshot(replaySession.state, replaySession.profile())), { build });
  assert.equal(replay.final.player.action?.kind, 'animatorAirWheel');
  assert.ok(replay.final.player.y > 0);
  const check = checkFightReplay(replay, { build });
  assert.deepEqual(check.mismatches, []);
  assert.equal(check.ok, true);
  assert.deepEqual(replay.contacts.filter(contact => contact.type === 'hit' && contact.attack === 'animatorAirWheel').map(contact => contact.strike), [0, 1]);
  replaySession.dispose();
});
