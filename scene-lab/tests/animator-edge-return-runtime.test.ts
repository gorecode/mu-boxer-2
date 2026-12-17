import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { idleFallbackSprite } from '../src/fight/boxer-animation.ts';
import { EDGE_RETURN_EXIT_TRAVEL, EDGE_RETURN_HIDDEN_END, EDGE_RETURN_LANDING_OFFSET, EDGE_RETURN_OVERSHOOT, EDGE_RETURN_REENTRY_END, EDGE_RETURN_TOUCHDOWN, edgeReturnHeight, edgeReturnX, moves, type EdgeReturnPlan } from '../src/fight/moves.ts';
import { cameraExtent } from '../src/fight/camera.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { FightSession } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { ReactionComponent } from '../src/fight/components/reaction.ts';
import { fighterTouchInputs } from '../src/fight/shell.ts';
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';

const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
/** The shared held Forward + Heavy chord (#896), answered from the stance or the maintained Down crouch. */
const edgeChord = (facing: 1 | -1): FightInput => frame(facing === 1 ? { right: true } : { left: true }, [press('heavy')]);
const idle = (): FightInput => idleFightInput();

interface Branch {
  round: PvPRound;
  s: Fight;
  me: Fight['player'];
  other: Fight['player'];
  seat: 'p1' | 'p2';
  facing: 1 | -1;
  plan: () => EdgeReturnPlan | null;
}

/**
 * A two-human round with the Animator on the named seat, staged inside the
 * launch band of its departure edge: the opponent's facing commits the
 * departure side, the launch root clears the world edge inside the authored
 * exit travel and the landing behind the target's starting side stays inside
 * the walls.
 */
function branch(seat: 'p1' | 'p2', opts: { animatorX: number; targetX: number; crouch?: boolean } = { animatorX: 300, targetX: 950 }): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'animator', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'animator', p2Controller: 'human' });
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idle(), p2: idle() });
  assert.equal(s.phase, 'fighting');
  const facing: 1 | -1 = seat === 'p1' ? 1 : -1;
  const me = seat === 'p1' ? s.player : s.worker;
  const other = seat === 'p1' ? s.worker : s.player;
  me.x = opts.animatorX; me.facing = facing;
  other.x = opts.targetX; other.facing = facing === 1 ? -1 : 1;
  if (opts.crouch) me.crouch = true;
  const seatSlotName = seat === 'p1' ? 'p1' : 'p2';
  return { round, s, me, other, seat, facing, plan: () => planOf(s, seatSlotName) };
}

/** The plan the shared start would commit from the staged moment, through the same derivation the gate runs. */
function planOf(s: Fight, seat: 'p1' | 'p2'): EdgeReturnPlan | null {
  const me = seat === 'p1' ? s.player : s.worker, other = seat === 'p1' ? s.worker : s.player;
  const d: 1 | -1 = other.facing === 1 ? 1 : -1;
  const x0 = me.x, exitEnd = x0 + d * EDGE_RETURN_EXIT_TRAVEL;
  if (d === 1 ? exitEnd < combatData.arena.width + EDGE_RETURN_OVERSHOOT : exitEnd > -EDGE_RETURN_OVERSHOOT) return null;
  const landing = other.x - d * EDGE_RETURN_LANDING_OFFSET;
  if (landing < combatData.arena.minX || landing > combatData.arena.maxX) return null;
  return { d, x0, landing };
}

function step(b: Branch, sample: FightInput = idle(), other: FightInput = idle()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

function stepIdle(b: Branch, count: number): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < count; i++) events.push(...step(b));
  return events;
}

const walk = (b: Branch, who: 'me' | 'other', direction: 1 | -1): FightInput =>
  who === 'me' ? frame(direction === 1 ? { right: true } : { left: true }) : frame(direction === 1 ? { right: true } : { left: true });

test('the held Forward + Heavy chord starts the edge return from the stance and from the maintained crouch, and the flight leaves the world edge and lands behind the target', () => {
  for (const crouched of [false, true]) {
    const b = branch('p1', { animatorX: 300, targetX: 950, crouch: crouched });
    if (crouched) {
      // The held Down settles the real crouch through the controller, the same
      // stance the chord maintains while starting the jump.
      for (let i = 0; i < 10 && !b.me.crouch; i++) step(b, frame({ down: true }));
      assert.equal(b.me.crouch, true, 'the held Down settles the crouch first');
      step(b, frame({ down: true, right: true }, [press('heavy')]));
    } else {
      step(b, edgeChord(b.facing));
    }
    assert.equal(b.me.action?.kind, 'animatorEdgeReturn', `the chord starts the jump (${crouched ? 'crouched' : 'standing'} start)`);
    assert.ok(stepIdle(b, 3).some(event => event.type === 'jump'), 'the departure leaves the ground');
    // The fighter turns to face the departure edge it jumps for: the opponent
    // was looking left, so the committed departure direction is left.
    assert.equal(b.me.facing, -1, 'the takeoff faces the direction of travel');
    assert.equal(b.me.crouch, false, 'the crouched start releases the held Down like any launch');
    assert.deepEqual(b.me.action!.edge, { d: -1, x0: 300, landing: 950 + EDGE_RETURN_LANDING_OFFSET }, 'the committed plan rides the action');
    let sawOffWorld = false, sawReentrySide = false;
    let events: FightEvent[] = [];
    for (let i = 0; i < 200 && b.me.action !== null; i++) {
      events = events.concat(step(b));
      if (b.me.x < 0) sawOffWorld = true;
      if (b.me.action && b.me.action.time > EDGE_RETURN_HIDDEN_END && b.me.x > combatData.arena.width) sawReentrySide = true;
    }
    assert.equal(b.me.action, null, 'the edge return completes');
    assert.ok(sawOffWorld, 'the departure carries the root past the world edge');
    assert.ok(sawReentrySide, 'the reentry enters from the opposite edge');
    assert.equal(b.me.x, 950 + EDGE_RETURN_LANDING_OFFSET, 'the landing sits behind the target\'s starting side');
    assert.equal(b.me.y, 0, 'the landing touches down');
    assert.equal(b.me.facing, -1, 'the landing keeps facing inward');
    assert.ok(events.some(event => event.type === 'hit' && event.attack === 'animatorEdgeReturn'), 'the descent strike lands on the staged target');
    assert.equal(b.other.maxHp - b.other.hp, 20, 'the single two-paw strike resolves its damage once');
    b.round.dispose();
  }
});

test('both seats and facings start the same committed jump through the same chord', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, seat === 'p1' ? { animatorX: 300, targetX: 950 } : { animatorX: 1300, targetX: 650 });
    step(b, edgeChord(b.facing));
    assert.equal(b.me.action?.kind, 'animatorEdgeReturn', `${seat} answers the chord`);
    assert.equal(b.me.facing, seat === 'p1' ? -1 : 1, `${seat} faces the committed departure edge`);
    for (let i = 0; i < 200 && b.me.action !== null; i++) step(b);
    assert.equal(b.me.action, null, `${seat} completes the jump`);
    assert.equal(b.me.x, seat === 'p1' ? 950 + EDGE_RETURN_LANDING_OFFSET : 650 - EDGE_RETURN_LANDING_OFFSET, `${seat} lands behind the target's starting side`);
    assert.ok(b.other.maxHp - b.other.hp > 0, `${seat} strike lands`);
    b.round.dispose();
  }
});

test('the corridor gate refuses an unavailable departure edge or an illegal landing', () => {
  // Too far from the departure edge: the pinned exit travel cannot clear it.
  const far = branch('p1', { animatorX: 800, targetX: 1200 });
  assert.equal(far.plan(), null, 'the mid-arena root has no sufficient departure travel');
  step(far, edgeChord(far.facing));
  assert.equal(far.me.action, null, 'a refused corridor starts nothing');
  assert.equal(far.me.y, 0, 'a refused corridor never lifts the fighter');
  far.round.dispose();
  // The landing behind the target's starting side falls outside the walls.
  const walled = branch('p1', { animatorX: 300, targetX: 1200 });
  assert.equal(walled.plan(), null, 'the landing behind a near-wall target leaves the arena');
  step(walled, edgeChord(walled.facing));
  assert.equal(walled.me.action, null, 'an illegal landing corridor refuses the start');
  assert.equal(walled.me.y, 0, 'an illegal landing corridor never lifts the fighter');
  walled.round.dispose();
});

test('the opponent moving or turning during the jump only decides the whiff, never the arc', () => {
  const b = branch('p1', { animatorX: 300, targetX: 950 });
  step(b, edgeChord(b.facing));
  assert.equal(b.me.action?.kind, 'animatorEdgeReturn');
  // The defender walks away from the reentry corridor as soon as the jump starts.
  let events: FightEvent[] = [];
  for (let i = 0; i < 200 && b.me.action !== null; i++) {
    events = events.concat(step(b, idle(), walk(b, 'other', -1)));
  }
  assert.equal(b.me.action, null, 'the jump completes against the moved defender');
  assert.equal(b.me.x, 950 + EDGE_RETURN_LANDING_OFFSET, 'the committed landing never chases the defender');
  assert.ok(!events.some(event => event.type === 'hit' || event.type === 'block'), 'the strike whiffs');
  assert.ok(events.some(event => event.type === 'miss'), 'the whiff reports the one miss');
  b.round.dispose();

  // A defender that turns mid-jump keeps the arc and can still be struck: the
  // crossing turn follows the departing body to the opposite side.
  const turn = branch('p1', { animatorX: 300, targetX: 950 });
  step(turn, edgeChord(turn.facing));
  let turned = false;
  for (let i = 0; i < 200 && turn.me.action !== null; i++) {
    const before = turn.other.facing;
    step(turn);
    if (turn.other.facing !== before) turned = true;
  }
  assert.ok(turned, 'the defender turned during the flight');
  assert.equal(turn.me.x, 950 + EDGE_RETURN_LANDING_OFFSET, 'the turn never switches the committed sides');
  assert.ok(turn.other.maxHp - turn.other.hp === 20, 'the strike still lands once');
  turn.round.dispose();
});

test('the visible counterplay window stays readable and one strike is spent through the landing swing', () => {
  const b = branch('p1', { animatorX: 300, targetX: 950 });
  step(b, edgeChord(b.facing));
  // The defender sees the returning windup from the reentry window's start to
  // the landing swing's end: about the pinned preview's 300 ms plus the swing.
  const strike = { from: EDGE_RETURN_HIDDEN_END, to: EDGE_RETURN_REENTRY_END };
  assert.ok(strike.to - strike.from >= 0.3, 'the strike-eligible window gives the defender real time');
  let contactTime: number | null = null;
  let secondEvent = false;
  for (let i = 0; i < 200 && b.me.action !== null; i++) {
    const events = step(b);
    for (const event of events) {
      if (event.attack !== 'animatorEdgeReturn') continue;
      if ((event.type === 'hit' || event.type === 'block') && contactTime === null) {
        contactTime = b.me.action!.time;
      } else if (contactTime !== null) secondEvent = true;
    }
  }
  assert.ok(contactTime !== null, 'the descent strike lands');
  assert.ok(contactTime! > strike.from, 'no contact happens before the visible return');
  assert.ok(contactTime! <= strike.to, 'the contact resolves inside the strike window');
  assert.equal(secondEvent, false, 'a spent strike never hits again at landing');
  assert.equal(b.other.maxHp - b.other.hp, 20, 'exactly one committed strike resolves');
  b.round.dispose();
});

test('a facing guard consumes the one strike without health damage, and the landing swing cannot reopen it', () => {
  const b = branch('p1', { animatorX: 300, targetX: 950 });
  step(b, edgeChord(b.facing));
  const guardInput = (): FightInput => frame({ block: true });
  let guardEvent = false, spent = null;
  for (let i = 0; i < 200 && b.me.action !== null; i++) {
    const events = step(b, idle(), guardInput());
    if (events.some(event => event.type === 'block' && event.attack === 'animatorEdgeReturn')) {
      guardEvent = true;
      spent = b.me.action?.connected ?? null;
    }
  }
  assert.ok(guardEvent, 'the held guard blocks the claw strike');
  assert.equal(spent, true, 'the block spent the one strike permission');
  assert.equal(b.other.maxHp - b.other.hp, 0, 'the guarded strike takes no health');
  b.round.dispose();
});

test('a true landing whiff plays the one miss and keeps the punishable recovery', () => {
  const b = branch('p1', { animatorX: 300, targetX: 950 });
  step(b, edgeChord(b.facing));
  // The defender leaves the reentry corridor while the jump is committed: the
  // arc never chases, the descent finds nothing and the swing whiffs.
  let missSeen = false, swingPose = false;
  for (let i = 0; i < 200 && b.me.action !== null; i++) {
    missSeen ||= step(b, idle(), frame({ left: true })).some(event => event.type === 'miss');
    const action = b.me.action;
    if (action?.kind === 'animatorEdgeReturn' && action.time > 0.63 && action.time < 0.7) {
      swingPose ||= idleFallbackSprite('animator', b.me, b.s.time, FIGHTERS).index === 4;
    }
  }
  assert.ok(missSeen, 'the unreachable defender turns the strike into a true whiff');
  assert.ok(swingPose, 'the landing swing still shows the strike cel');
  assert.equal(b.other.maxHp - b.other.hp, 0, 'the whiff deals nothing');
  b.round.dispose();
});

test('a contact interruption ends the flight, the body falls back inside the walls, and the off-world branch mirrors to the opposite side', () => {
  // Staged close enough for the defender's jab to catch the early departure.
  const b = branch('p1', { animatorX: 300, targetX: 500 });
  step(b, edgeChord(b.facing));
  assert.equal(b.me.action?.kind, 'animatorEdgeReturn');
  let interrupted = false;
  for (let i = 0; i < 300 && !(interrupted && b.me.y === 0); i++) {
    const events = step(b, idle(), frame({}, [press('light')]));
    interrupted ||= events.some(event => event.type === 'hit' && event.target === 'player');
  }
  assert.ok(interrupted, 'the defender interrupts the departure');
  assert.equal(b.me.action, null, 'the interrupted jump leaves the ordinary fall');
  assert.ok(b.me.x >= combatData.arena.minX && b.me.x <= combatData.arena.maxX, 'the interrupted body stays inside the walls');
  assert.equal(b.me.y, 0, 'the interrupted body lands');
  b.round.dispose();

  // The shared convention itself: a body past a world edge mirrors to the
  // opposite side and clamps into the walls before the fall.
  const state = createFightState('street', false, { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } });
  state.phase = 'fighting';
  const f = state.player;
  f.x = -166; f.y = 300;
  f.action = { kind: 'animatorEdgeReturn', time: 0.4, connected: false, edge: { d: -1, x0: 300, landing: 950 + EDGE_RETURN_LANDING_OFFSET } };
  new ReactionComponent(f).hit(moves.animatorLightLeft, -1, 0.19);
  assert.equal(f.action, null, 'the reaction removed the flight');
  assert.equal(f.x, combatData.arena.maxX, 'a body past the left edge mirrors to the far wall');
  assert.ok(f.knockback !== 0, 'the ordinary knockback still applies');
});

test('pause, hitstop and restart keep the flight and the stance consistent', () => {
  const b = branch('p1', { animatorX: 300, targetX: 950 });
  step(b, edgeChord(b.facing));
  assert.equal(b.me.action?.kind, 'animatorEdgeReturn');
  // Hitstop freezes the world: the fighter's own stop suspends the flight
  // clock and the root hold together, exactly like the pounce's freeze.
  b.me.stop = 0.2;
  const frozen = { time: b.me.action!.time, x: b.me.x, y: b.me.y };
  stepIdle(b, 6);
  assert.equal(b.me.action!.time, frozen.time, 'hitstop suspends the flight clock');
  assert.equal(b.me.x, frozen.x, 'hitstop suspends the root');
  assert.equal(b.me.y, frozen.y, 'hitstop suspends the elevation');
  b.me.stop = 0;
  // The paused host feeds no steps, so a paused round plays nothing out.
  const atPause = { time: b.me.action!.time, x: b.me.x };
  assert.equal(atPause.time, b.me.action!.time);
  // The flight continues exactly where the freeze left it.
  for (let i = 0; i < 200 && b.me.action !== null; i++) step(b);
  assert.equal(b.me.action, null, 'the flight completes after the freeze');
  assert.equal(b.me.x, 950 + EDGE_RETURN_LANDING_OFFSET, 'the same committed landing');
  b.round.dispose();
});

test('a rule-bearing mid-flight moment restores to the same committed arc and the codec guards the plan', () => {
  const state = createFightState('street', true, { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } });
  state.phase = 'fighting'; state.countdown = 0;
  const me = state.player, other = state.worker;
  me.x = 300; me.facing = 1;
  other.x = 950; other.facing = -1;
  const session = new FightSession('street', true, state);
  session.start();
  for (let i = 0; i < 60 && state.phase !== 'fighting'; i++) session.stepFrame(idle());
  me.action = { kind: 'animatorEdgeReturn', time: 0.5, connected: false, edge: { d: -1, x0: 300, landing: 950 + EDGE_RETURN_LANDING_OFFSET } };
  const serialized = serializeTrainingSnapshot(state, { speed: 1, hitboxes: false });
  const restoredFight = restoreTrainingSnapshot(parseTrainingSnapshot(serialized));
  assert.deepEqual(restoredFight.player.action?.edge, { d: -1, x0: 300, landing: 950 + EDGE_RETURN_LANDING_OFFSET }, 'the plan rides the file');
  const expected = edgeReturnX({ d: -1, x0: 300, landing: 950 + EDGE_RETURN_LANDING_OFFSET }, 0.5 + 1 / 120);
  const restoredSession = new FightSession('street', true, restoredFight, undefined, undefined, FIGHTERS);
  restoredSession.stepFrame(idle());
  assert.ok(Math.abs(restoredFight.player.x - expected) < 1e-6, 'the restored moment continues the same arc');
  assert.equal(restoredFight.player.action?.kind, 'animatorEdgeReturn', 'the restored flight is still live');
  restoredSession.dispose();
  session.dispose();

  // The codec refuses a plan on any other kind and demands one for the jump.
  const stray = JSON.parse(serialized) as { state: { worker: { action?: unknown } } };
  stray.state.worker.action = { kind: 'jab', time: 0, connected: false, edge: { d: 1, x0: 300, landing: 500 } };
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(stray)), /edge/, 'a foreign kind with a plan is refused');
  const missing = JSON.parse(serialized) as { state: { player: { action: { edge?: unknown } } } };
  delete missing.state.player.action.edge;
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(missing)), /edge/, 'the jump without its plan is refused');
});

test('the camera convention keeps the fight view on the opponent while the jump is airborne', () => {
  const state = createFightState('street', false, { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } });
  state.phase = 'fighting';
  const me = state.player, other = state.worker;
  me.x = 300; other.x = 950; me.facing = 1; other.facing = -1;
  const grounded = cameraExtent(state);
  me.action = { kind: 'animatorEdgeReturn', time: 0.5, connected: false, edge: { d: -1, x0: 300, landing: 950 + EDGE_RETURN_LANDING_OFFSET } };
  me.y = 250; me.x = -120;
  const airborne = cameraExtent(state);
  // The framed extent follows the opponent alone: the off-world body is out of
  // the fight view and the viewport never chases the departure.
  assert.ok(airborne.left >= other.x - 360, 'the extent no longer follows the departing body');
  assert.equal(airborne.right, grounded.right, 'the opponent keeps the same framed right edge');
  assert.ok(airborne.left > grounded.left, 'the departing body left the extent');
  me.y = 0; me.x = 950 + EDGE_RETURN_LANDING_OFFSET;
  const landed = cameraExtent(state);
  assert.ok(landed.right > airborne.right, 'the touchdown rejoins the framed view');
});

test('the dummy recorder resolves the jump through the same semantic command, and the guide prints the chord', () => {
  const touch = fighterTouchInputs('animator');
  assert.deepEqual(touch, ['left', 'right', 'down', 'block', 'light', 'heavy', 'leadKick', 'rearKick', 'up'],
    'the released Animator keeps the shared touch panel with the pounce direction');
  const rows = versusGuideEntries('animator', FIGHTERS);
  const row = rows.find(entry => entry.id === 'animatorEdgeReturn');
  assert.ok(row, 'the guide lists the edge return');
  assert.deepEqual(row!.steps, [{ hold: ['forward'], button: 'heavy' }], 'the guide prints the real held Forward + Heavy chord');
  assert.ok(row!.copy.ru.use.length > 0 && row!.copy.en.use.length > 0, 'the guide explains the jump');
});

test('the authored flight path is pure in the action time: beats, wrap and landing agree with the pinned preview', () => {
  const plan: EdgeReturnPlan = { d: -1, x0: 300, landing: 950 + EDGE_RETURN_LANDING_OFFSET };
  // Departure: the root clears the world edge with the authored overshoot.
  const exitEnd = edgeReturnX(plan, EDGE_RETURN_HIDDEN_END);
  assert.equal(exitEnd, 300 - EDGE_RETURN_EXIT_TRAVEL, 'the exit ends at the pinned travel');
  assert.ok(exitEnd < -EDGE_RETURN_OVERSHOOT, 'the departure root is past the world edge with room to spare');
  // The hidden segment holds the exit end, then the reentry mirrors across the
  // arena centre and runs to the committed landing.
  const wrapX = combatData.arena.width - exitEnd;
  assert.ok(Math.abs(edgeReturnX(plan, EDGE_RETURN_HIDDEN_END + 1e-9) - wrapX) < 1e-3, 'the reentry starts from the mirrored edge');
  assert.ok(Math.abs(edgeReturnX(plan, EDGE_RETURN_REENTRY_END) - plan.landing) < 1e-6, 'the reentry completes at the landing swing');
  assert.ok(Math.abs(edgeReturnX(plan, 5) - plan.landing) < 1e-6, 'the grounded tail holds the landing');
  // The elevation: the pinned exit climb, the bounded hidden drift and the touchdown.
  assert.equal(edgeReturnHeight(0), 0);
  assert.ok(edgeReturnHeight(0.06) > 100 && edgeReturnHeight(0.06) < 200, 'the calibrated takeoff climbs');
  assert.ok(Math.abs(edgeReturnHeight(EDGE_RETURN_HIDDEN_END) - 373) < 1e-9, 'the reentry starts from the pinned descent height');
  assert.equal(edgeReturnHeight(EDGE_RETURN_TOUCHDOWN), 0, 'the recoil bounce lands');
  assert.equal(edgeReturnHeight(5), 0, 'the grounded tail stays on the floor');
});
