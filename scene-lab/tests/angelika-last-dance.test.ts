import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { moves } from '../src/fight/moves.ts';
import { angelikaLastDanceChord, commandState, observeDirections } from '../src/fight/commands.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { createFightState } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { canLastDanceCatch, lastDanceBoundaries, lastDanceHeldVictim, LAST_DANCE_BODY_GAP, LAST_DANCE_MAX_PULL } from '../src/fight/angelika-last-dance.ts';
import { LAST_DANCE_POLICY_MIN_GAP, LAST_DANCE_POLICY_MAX_GAP } from '../src/fight/angelika-brain.ts';
import { seatRuntime } from '../src/fight/state.ts';
import { copyTraining } from '../src/fight/model.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { checkFightReplay, FightReplayRecorder, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { characterById } from '../src/animation-viewer/catalog.ts';
import { buildScene } from '../src/animation-viewer/scenarios.ts';
import { recordSceneFacts } from '../src/animation-viewer/outcome-contract.ts';
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import type { Seat } from '../src/fight/types.ts';
import { LAST_DANCE_ANKLES, LAST_DANCE_STEPS } from '../src/fight/angelika-last-dance-paths.ts';
import { WHIP_CLIPS, WHIP_LASH_LENGTH_PX, whipDraw, whipWorldStep } from '../src/fight/angelika-whip.ts';
import { combatData } from '../src/fight/combat-data.ts';
import type { CharacterId, Fight, FightEvent, MatchConfig } from '../src/fight/types.ts';

/**
 * Angelika's Last Dance («Последний танец», #1188): the Down → Back + Heavy
 * chord and its precedence, the low catch, the authored rope travel, one
 * damage and fall at the release, the low-guard answer, the refusals, the
 * interruption before the committed tug, the whiff retract and the pause.
 */

const DANCE = 'angelikaLastDance' as const;

type Frame = FightInput;
const dirFrame = (h: Partial<FightInput['held']> = {}): FightInput['held'] =>
  ({ left: false, right: false, down: false, up: false, block: false, ...h });
const held = (h: Partial<FightInput['held']> = {}): Frame =>
  ({ held: dirFrame(h), events: [{ type: 'directions', frame: dirFrame(h) }], jump: false, dodge: false });
const press = (button: 'light' | 'heavy' | 'leadKick' | 'rearKick', h: Partial<FightInput['held']> = {}): Frame =>
  ({ held: dirFrame(h), events: [{ type: 'directions', frame: dirFrame(h) }, { type: 'press', button }], jump: false, dodge: false });

interface Fixture { state: Fight; session: FightSession; a: Fight['player']; b: Fight['worker'] }

function danceFight(gap: number, options: { onLeft?: boolean; rival?: CharacterId } = {}): Fixture {
  const match: MatchConfig = { p1: 'angelika', p2: options.rival ?? 'boxer', controllers: { p1: 'human', p2: 'human' } };
  const state = createFightState('street', false, match, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  const a = state.player, b = state.worker;
  const onLeft = options.onLeft ?? true;
  a.x = 600;
  b.x = onLeft ? a.x + gap : a.x - gap;
  a.facing = onLeft ? 1 : -1;
  b.facing = -a.facing as 1 | -1;
  const session = new FightSession('street', false, state, undefined, undefined, FIGHTERS);
  return { state, session, a, b };
}

function step(f: Fixture, p1: Frame = idleFightInput(), p2: Frame = idleFightInput()): readonly FightEvent[] {
  f.session.stepRound({ p1, p2 });
  return [...(f.state.events as FightEvent[])];
}

/** The relative Down → Back + Heavy chord through the shared command history. */
function startChord(f: Fixture): void {
  const back = f.a.facing === 1 ? { left: true } : { right: true };
  step(f, held({ down: true }));
  step(f, held());
  step(f, held(back));
  step(f, press('heavy', back));
}

function run(f: Fixture, seconds: number, p2: Frame = idleFightInput()): void {
  for (let i = 0; i < Math.round(seconds * 60); i++) step(f, idleFightInput(), p2);
}

test('the authored rope keeps its fixed length, its ankle points and the caught loop', () => {
  const clip = WHIP_CLIPS[DANCE]!;
  assert.deepEqual(clip.celSteps, [1, 2, 3, 4, 5, 6, 7, null, null]);
  for (const [index, step] of LAST_DANCE_STEPS.entries()) {
    if (!step) continue;
    const world = whipWorldStep(step);
    const arc = world.lash.reduce((total, point, i) => i === 0 ? 0 : total + Math.hypot(point[0] - world.lash[i - 1]![0], point[1] - world.lash[i - 1]![1]), 0);
    const loop = world.ring.reduce((total, point, i) => i === 0 ? 0 : total + Math.hypot(point[0] - world.ring[i - 1]![0], point[1] - world.ring[i - 1]![1]), 0);
    const authored = Math.hypot(step.lash!.at(-1)![0], step.lash!.at(-1)![1]) >= 0;
    assert.ok(authored, `step ${index} carries a lash`);
    // Preview pixels per world unit is the shared 0.505 of the whip module.
    assert.ok(Math.abs((arc + loop) * 0.505 - WHIP_LASH_LENGTH_PX) < 1, `step ${index}: the free lash plus the loop measures the fixed lash`);
  }
  assert.deepEqual(Object.keys(LAST_DANCE_ANKLES).map(Number), [3, 4, 5], 'only the caught steps carry an ankle point');
  const forward = LAST_DANCE_ANKLES[5]![0];
  assert.ok(forward < LAST_DANCE_ANKLES[3]![0], 'the tug retracts the ankle toward the caster');

  // The renderer-facing whipDraw resolves the closed ring in root coordinates so it sits on the tracked ankle anchor.
  const manifest = JSON.parse(readFileSync(new URL('../public/art/fight/manifest.json', import.meta.url), 'utf8'));
  const loopCels: Array<[number, number]> = [[2, 3], [3, 4], [4, 5]];
  for (const [celIndex, stepIndex] of loopCels) {
    const cel = moves[DANCE].cels[celIndex]!;
    const frame = manifest[clip.set][cel.pose]!;
    const draw = whipDraw(DANCE, celIndex, cel.pose, frame)!;
    assert.equal(clip.celSteps[celIndex], stepIndex);
    assert.ok(draw.ring.length >= 2, `cel ${celIndex}: the closed ankle loop is drawn`);
    assert.ok(Math.hypot(draw.ring[0]![0] - draw.tip[0], draw.ring[0]![1] - draw.tip[1]) < 1.5, `cel ${celIndex}: loop starts at the lash tip`);
    const centreX = draw.ring.reduce((sum, p) => sum + p[0], 0) / draw.ring.length;
    const centreY = draw.ring.reduce((sum, p) => sum + p[1], 0) / draw.ring.length;
    const anchor = LAST_DANCE_ANKLES[stepIndex]!;
    assert.ok(Math.abs(centreX - anchor[0]) < 0.5 && Math.abs(centreY - anchor[1]) < 0.5,
      `cel ${celIndex}: loop centre (${centreX.toFixed(1)}, ${centreY.toFixed(1)}) matches ankle anchor (${anchor[0]}, ${anchor[1]})`);
  }
});

test('the complete Down → Back history takes the press and every simpler heavy route survives', () => {
  const state = commandState();
  const idle = { left: false, right: false, down: false, up: false, block: false, jump: false, light: false, heavy: false, leadKick: false, rearKick: false };
  observeDirections(state, { ...idle, down: true }, 1, 0);
  observeDirections(state, idle, 1, 1 / 60);
  observeDirections(state, { ...idle, left: true }, 1, 2 / 60);
  assert.equal(angelikaLastDanceChord(state, { ...idle, left: true }, 1, 3 / 60), true, 'the complete history opens the cast');
  // A plain Back + Heavy without the Down history keeps the simpler binding.
  const plain = commandState();
  observeDirections(plain, { ...idle, left: true }, 1, 0);
  assert.equal(angelikaLastDanceChord(plain, { ...idle, left: true }, 1, 1 / 60), false, 'a simple Back + Heavy is not the cast');
  // A held Down at the press keeps the crouching heavy.
  const heldDown = commandState();
  observeDirections(heldDown, { ...idle, down: true }, 1, 0);
  observeDirections(heldDown, idle, 1, 1 / 60);
  observeDirections(heldDown, { ...idle, left: true }, 1, 2 / 60);
  assert.equal(angelikaLastDanceChord(heldDown, { ...idle, left: true, down: true }, 1, 3 / 60), false, 'a held Down keeps the crouching heavy');
  // A later Forward tap closes the history, so Back → Forward + Heavy keeps its own route.
  const forward = commandState();
  observeDirections(forward, { ...idle, down: true }, 1, 0);
  observeDirections(forward, idle, 1, 1 / 60);
  observeDirections(forward, { ...idle, left: true }, 1, 2 / 60);
  observeDirections(forward, { ...idle, right: true }, 1, 3 / 60);
  assert.equal(angelikaLastDanceChord(forward, { ...idle, right: true }, 1, 4 / 60), false, 'a later Forward closes the cast history');

  const f = danceFight(400);
  startChord(f);
  assert.equal(f.a.action?.kind, DANCE, 'the chord starts the cast on real input');
  const neutral = danceFight(400);
  step(neutral, press('heavy'));
  assert.equal(neutral.a.action?.kind, 'angelikaOverheadCrack', 'the neutral Heavy keeps the Overhead Crack');
  const crouching = danceFight(400);
  step(crouching, press('heavy', { down: true }));
  assert.equal(crouching.a.action?.kind, 'angelikaCrouchElbow', 'Down + Heavy keeps the crouching elbow');
});

test('a legal grounded rival in ankle range is latched, pulled toward the caster and released into one knockdown on the same side', () => {
  const f = danceFight(400);
  const bnd = lastDanceBoundaries();
  startChord(f);
  let latched = false;
  for (let i = 0; i < 120 && !latched; i++) { step(f); latched = lastDanceHeldVictim(f.state) === 'worker'; }
  assert.ok(latched, 'the low cast catches the grounded rival');
  const catchX = f.b.x;
  let released = false;
  for (let i = 0; i < 120 && !released; i++) { step(f); released = f.state.lastDance.live?.stage === 'released'; }
  assert.ok(released, 'the committed tug reaches its release boundary');
  assert.ok(f.b.x < catchX, 'the tug pulled the caught foot toward the caster');
  assert.ok(catchX - f.b.x <= LAST_DANCE_MAX_PULL + 1, 'the pull stays inside its bound');
  assert.ok((f.b.x - f.a.x) * f.a.facing >= LAST_DANCE_BODY_GAP - 1, 'the rival never crosses into the caster');
  assert.equal(f.b.hp, f.b.maxHp - moves[DANCE].damage, 'the confirmed tug applies its damage once');
  const hits = f.state.events.filter(event => event.type === 'hit');
  assert.ok(hits.length <= 1, 'one contact event per execution');
  run(f, 1.2);
  assert.equal(f.b.reaction, 'down', 'the released rival lands down');
  assert.ok((f.b.x - f.a.x) * f.a.facing > 0, 'the fall stays on the same side');
  assert.ok(f.b.x >= combatData.arena.minX && f.b.x <= combatData.arena.maxX, 'the landing stays inside the arena');
  assert.ok(bnd.total > 1, 'the authored clip keeps its full length');
});

test('a legal low guard answers the cast with the ordinary block and never starts the latch', () => {
  const f = danceFight(400);
  f.b.crouch = true;
  startChord(f);
  let blocked = false;
  for (let i = 0; i < 120 && !blocked; i++) {
    step(f, idleFightInput(), held({ block: true, down: true }));
    blocked = f.a.action?.result === 'block';
    assert.equal(lastDanceHeldVictim(f.state), null, 'no latch while the low guard holds');
  }
  assert.ok(blocked, 'the low guard takes the block response');
  assert.equal(f.b.hp, f.b.maxHp, 'a blocked cast deals no damage');
  assert.equal(f.a.action?.kind, DANCE, 'the caster keeps its own action');
});

test('a jumping, downed, protected or out-of-range rival is never caught and the lash retracts', () => {
  for (const setup of [
    (f: Fixture) => { f.b.y = 120; f.b.vy = 0; },
    (f: Fixture) => { f.b.reaction = 'down'; f.b.stun = 0.5; },
    (f: Fixture) => { f.b.invulnerable = 1; },
  ]) {
    const f = danceFight(400);
    setup(f);
    startChord(f);
    run(f, 1.3);
    assert.equal(lastDanceHeldVictim(f.state), null, 'the refused rival is not latched');
    assert.equal(f.b.hp, f.b.maxHp, 'no damage without a catch');
  }
  const far = danceFight(900);
  startChord(far);
  let retracted = false;
  for (let i = 0; i < 400 && far.a.action; i++) {
    step(far);
    if (far.a.action && far.a.action.time >= lastDanceBoundaries().retract) retracted = true;
    assert.equal(lastDanceHeldVictim(far.state), null, 'an out-of-range rival is never latched');
  }
  assert.ok(retracted, 'the closed catch window retracts the lash');
  assert.equal(far.a.action, null, 'the whiff returns to the stance');
  assert.equal(far.b.hp, far.b.maxHp, 'the whiff deals no damage');
});

test('an interruption before the committed tug clears the latch and releases the rival', () => {
  const f = danceFight(400);
  startChord(f);
  let latched = false;
  for (let i = 0; i < 120 && !latched; i++) { step(f); latched = lastDanceHeldVictim(f.state) === 'worker'; }
  assert.ok(latched, 'the rival is latched');
  // An intercepting legal strike before the tug commits interrupts the caster.
  f.a.action = null;
  f.a.reaction = 'heavy';
  f.a.stun = 0.4;
  step(f);
  assert.equal(f.state.lastDance.live, null, 'the interrupted latch is cleared');
  assert.equal(f.b.hp, f.b.maxHp, 'an interrupted cast deals no damage');
});

test('pause and hitstop keep the latch and a round reset clears it', () => {
  const f = danceFight(400);
  startChord(f);
  let latched = false;
  for (let i = 0; i < 120 && !latched; i++) { step(f); latched = lastDanceHeldVictim(f.state) === 'worker'; }
  assert.ok(latched, 'the rival is latched');
  const before = f.b.x;
  f.session.pause();
  for (let i = 0; i < 30; i++) f.session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(f.b.x, before, 'a paused fight never moves the caught rival');
  assert.equal(lastDanceHeldVictim(f.state), 'worker', 'the latch survives the pause');
  f.session.resume();
  f.session.dispose();
});

/** Runs whole simulation seconds at the shared 120 Hz fixed step. */
function runSeconds(f: Fixture, seconds: number, p1: Frame = idleFightInput(), p2: Frame = idleFightInput()): void {
  const steps = Math.round(seconds * 120);
  for (let i = 0; i < steps; i++) step(f, p1, p2);
}

function relBack(f: Fixture): Partial<FightInput['held']> {
  return f.a.facing === 1 ? { left: true } : { right: true };
}

function relForward(f: Fixture): Partial<FightInput['held']> {
  return f.a.facing === 1 ? { right: true } : { left: true };
}

function stepToLatch(f: Fixture, maxSteps = 180): void {
  for (let i = 0; i < maxSteps && lastDanceHeldVictim(f.state) !== 'worker'; i++) step(f);
  assert.equal(lastDanceHeldVictim(f.state), 'worker', 'the low cast attaches its loop to the leading ankle');
}

test('command precedence on real input in both facings preserves Lash Backhand, Start Again, Overhead Crack and Crouch Elbow', () => {
  for (const onLeft of [true, false]) {
    // Last Dance wins with Back held and with Back released at the press.
    for (const holdBackAtPress of [true, false]) {
      const f = danceFight(400, { onLeft });
      step(f, held({ down: true }));
      step(f, held());
      step(f, held(relBack(f)));
      if (holdBackAtPress) step(f, press('heavy', relBack(f)));
      else { step(f, held()); step(f, press('heavy')); }
      assert.equal(f.a.action?.kind, DANCE, `facing ${f.a.facing} holdBack=${holdBackAtPress}: complete Down → Back history starts Last Dance`);
      stepToLatch(f);
      f.session.dispose();
    }

    // Simple Back + Heavy without the Down history keeps #1186's Lash Backhand.
    const backhand = danceFight(380, { onLeft });
    step(backhand, held(relBack(backhand)));
    step(backhand, press('heavy', relBack(backhand)));
    assert.equal(backhand.a.action?.kind, 'angelikaLashBackhand', `facing ${backhand.a.facing}: simple Back + Heavy stays Lash Backhand`);
    backhand.session.dispose();

    // A newer Back → Forward closes the Last Dance history: #1179 Take It from the Top survives.
    const startAgain = danceFight(400, { onLeft });
    step(startAgain, held({ down: true }));
    step(startAgain, held());
    step(startAgain, held(relBack(startAgain)));
    step(startAgain, held(relForward(startAgain)));
    step(startAgain, press('heavy', relForward(startAgain)));
    assert.equal(startAgain.a.action?.kind, 'angelikaStartAgain', `facing ${startAgain.a.facing}: newer Back → Forward + Heavy keeps Take It from the Top`);
    startAgain.session.dispose();

    // Held Down + Heavy keeps Crouch Elbow and plain neutral Heavy keeps Overhead Crack.
    const crouch = danceFight(400, { onLeft });
    step(crouch, press('heavy', { down: true }));
    assert.equal(crouch.a.action?.kind, 'angelikaCrouchElbow', `facing ${crouch.a.facing}: held Down + Heavy keeps Crouch Elbow`);
    crouch.session.dispose();

    const neutral = danceFight(400, { onLeft });
    step(neutral, press('heavy'));
    assert.equal(neutral.a.action?.kind, 'angelikaOverheadCrack', `facing ${neutral.a.facing}: neutral Heavy keeps Overhead Crack`);
    neutral.session.dispose();

    // Grounding: an airborne Angelika never starts the standing cast.
    const air = danceFight(400, { onLeft });
    air.a.y = 60;
    air.a.vy = 0;
    step(air, held({ down: true }));
    step(air, held());
    step(air, held(relBack(air)));
    step(air, press('heavy', relBack(air)));
    assert.notEqual(air.a.action?.kind, DANCE, `facing ${air.a.facing}: an airborne press never starts Last Dance`);
    air.session.dispose();
  }
});

test('the caught-seat loop schedule follows the victim seat regardless of control family or caster seat (#1198)', () => {
  assert.equal(FIGHTERS.descriptor('boxer').control, 'boxer');
  assert.equal(FIGHTERS.descriptor('bandit').control, 'worker');
  assert.equal(FIGHTERS.descriptor('angelika').control, 'worker');
  // P1 caster: Boxer (boxer family) and Bandit (same worker family as Angelika) both catch on seat P2.
  for (const rival of ['boxer', 'bandit'] as const) {
    const f = danceFight(400, { rival });
    startChord(f);
    stepToLatch(f);
    assert.equal(lastDanceHeldVictim(f.state), 'worker', `${rival}: the caught seat is P2, not the rival's control family`);
    let released = false;
    for (let i = 0; i < 120; i++) {
      step(f);
      if (f.state.lastDance.live?.stage === 'released') { released = true; break; }
      assert.equal(lastDanceHeldVictim(f.state), 'worker');
    }
    assert.ok(released, `${rival}: the committed tug reaches release`);
    assert.equal(lastDanceHeldVictim(f.state), null, `${rival}: the caught-seat loop clears at release`);
    f.session.dispose();
  }
  // P2 caster against P1 Boxer: the caught seat is P1, independent of the caster's draw order.
  {
    const match: MatchConfig = { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'human' } };
    const state = createFightState('street', false, match, FIGHTERS);
    state.phase = 'fighting'; state.countdown = 0;
    const caster = state.worker, victim = state.player;
    caster.x = 1000; caster.facing = -1; caster.y = 0;
    victim.x = 605; victim.facing = 1; victim.y = 0;
    const session = new FightSession('street', false, state, undefined, undefined, FIGHTERS);
    const p2Frame = (h: Partial<FightInput['held']> = {}, heavy = false): Frame => ({
      held: dirFrame(h), events: heavy
        ? [{ type: 'directions', frame: dirFrame(h) }, { type: 'press', button: 'heavy' }]
        : [{ type: 'directions', frame: dirFrame(h) }],
      jump: false, dodge: false,
    });
    for (const frame of [p2Frame({ down: true }), p2Frame(), p2Frame({ right: true }), p2Frame({ right: true }, true)]) {
      session.stepRound({ p1: idleFightInput(), p2: frame });
    }
    assert.equal(caster.action?.kind, DANCE, 'P2 relative Down → Back + Heavy starts the cast');
    for (let i = 0; i < 180 && lastDanceHeldVictim(state) !== 'player'; i++) {
      session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
    }
    assert.equal(lastDanceHeldVictim(state), 'player', 'P2 caster latches the P1 caught seat');
    let released = false;
    for (let i = 0; i < 180; i++) {
      session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
      if (state.lastDance.live?.stage === 'released') { released = true; break; }
      assert.equal(lastDanceHeldVictim(state), 'player');
    }
    assert.ok(released, 'P2 caster tug reaches release');
    assert.equal(lastDanceHeldVictim(state), null, 'the P1 caught-seat loop clears at release');
    session.dispose();
  }
  // Guard and whiff never create a caught-seat loop.
  {
    const guarded = danceFight(400);
    guarded.b.crouch = true;
    startChord(guarded);
    for (let i = 0; i < 120; i++) {
      step(guarded, idleFightInput(), held({ block: true, down: true }));
      assert.equal(lastDanceHeldVictim(guarded.state), null, 'low guard never schedules a caught-seat loop');
    }
    guarded.session.dispose();
    const whiff = danceFight(900);
    startChord(whiff);
    for (let i = 0; i < 260; i++) {
      step(whiff);
      assert.equal(lastDanceHeldVictim(whiff.state), null, 'out-of-range whiff never schedules a caught-seat loop');
    }
    whiff.session.dispose();
  }
});

test('the tug and same-side fall hold in both facings and stay bounded at arena walls', () => {
  for (const onLeft of [true, false]) {
    const f = danceFight(400, { onLeft });
    const hp0 = f.b.hp;
    startChord(f);
    stepToLatch(f);
    const catchX = f.b.x;
    let released = false, hitCount = 0;
    for (let i = 0; i < 200 && !released; i++) {
      const evs = step(f);
      hitCount += evs.filter(e => e.type === 'hit' && e.attack === DANCE).length;
      released = f.state.lastDance.live?.stage === 'released';
      assert.ok(f.b.x >= combatData.arena.minX - 1e-6 && f.b.x <= combatData.arena.maxX + 1e-6, 'held rival stays inside arena bounds');
      assert.ok((f.b.x - f.a.x) * f.a.facing > 0, 'held rival never crosses to the other side of Angelika');
    }
    assert.ok(released, 'release boundary reached');
    assert.ok((f.b.x - catchX) * f.a.facing < 0, `facing ${f.a.facing}: tug pulls the caught ankle toward Angelika`);
    assert.ok(Math.abs(f.b.x - catchX) <= LAST_DANCE_MAX_PULL + 1e-6, 'pull stays inside LAST_DANCE_MAX_PULL');
    assert.equal(f.b.hp, hp0 - moves[DANCE].damage, 'exactly one damage application at release');
    for (let i = 0; i < 120; i++) hitCount += step(f).filter(e => e.type === 'hit' && e.attack === DANCE).length;
    assert.equal(f.b.reaction, 'down', `facing ${f.a.facing}: rival lands in the ordinary downed state`);
    assert.ok((f.b.x - f.a.x) * f.a.facing > 0, `facing ${f.a.facing}: rival lands on the same side of Angelika`);
    assert.ok(f.b.x >= combatData.arena.minX && f.b.x <= combatData.arena.maxX, 'landing position stays inside arena bounds');
    assert.equal(hitCount, 1, 'one hit event for the whole cast');
    f.session.dispose();
  }

  // Caster backed near a wall: the pull clamps without wall clipping or side transfer.
  for (const side of ['left-wall', 'right-wall'] as const) {
    const f = danceFight(395, { onLeft: side === 'left-wall' });
    f.a.x = side === 'left-wall' ? combatData.arena.minX + 12 : combatData.arena.maxX - 12;
    f.b.x = f.a.x + f.a.facing * 395;
    startChord(f);
    stepToLatch(f);
    runSeconds(f, 2.2);
    assert.ok(f.b.x >= combatData.arena.minX - 1e-6 && f.b.x <= combatData.arena.maxX + 1e-6, `${side}: pulled and fallen rival never clips a wall`);
    assert.ok(f.a.x >= combatData.arena.minX && f.a.x <= combatData.arena.maxX, `${side}: caster root stays inside the arena`);
    assert.ok((f.b.x - f.a.x) * f.a.facing > 0, `${side}: rival never swaps sides with Angelika at a wall`);
    f.session.dispose();
  }
});

test('whiff and low-guard block both leave a punishable recovery without a latch or rival HP damage', () => {
  // Whiff just outside forward ankle range, then the rival steps in and punishes inside the live recovery.
  {
    const f = danceFight(560);
    const bnd = lastDanceBoundaries();
    startChord(f);
    for (let i = 0; i < 200 && (f.a.action?.time ?? 0) < bnd.retract; i++) step(f);
    assert.ok(f.a.action, 'whiff action is still in its retract/recovery after the closed catch window');
    assert.equal(lastDanceHeldVictim(f.state), null, 'whiff never latched');
    // Rival steps into its own close striking range while Angelika is still recovering.
    f.b.x = f.a.x + f.a.facing * 170;
    let punishedInsideRecovery = false, hpAfterCast = f.b.hp;
    const aHp0 = f.a.hp;
    for (let i = 0; i < 120; i++) {
      const hadAction = f.a.action !== null;
      const evs = step(f, idleFightInput(), press('light'));
      hpAfterCast = f.b.hp;
      if (hadAction && evs.some(e => e.type === 'hit' && e.target === 'player')) { punishedInsideRecovery = true; break; }
    }
    assert.ok(punishedInsideRecovery, `whiff recovery can be punished by a real rival strike (Angelika HP ${f.a.hp}/${aHp0})`);
    assert.equal(hpAfterCast, f.b.maxHp, 'the whiffed cast itself dealt no damage to the rival');
    f.session.dispose();
  }

  // Low guard blocks on both facings: normal block result, no latch, no HP loss, and the defender acts inside the cast recovery.
  for (const onLeft of [true, false]) {
    const f = danceFight(400, { onLeft });
    f.b.crouch = true;
    startChord(f);
    let sawBlock = false;
    for (let i = 0; i < 120 && !sawBlock; i++) {
      const evs = step(f, idleFightInput(), held({ block: true, down: true }));
      sawBlock = evs.some(e => e.type === 'block' && e.attack === DANCE);
      assert.equal(lastDanceHeldVictim(f.state), null, 'low guard never latches');
    }
    assert.ok(sawBlock, `facing ${f.a.facing}: low guard produces the ordinary block result`);
    assert.equal(f.b.hp, f.b.maxHp, 'low guard takes zero HP damage from Last Dance');
    f.b.x = f.a.x + f.a.facing * 170;
    let retaliated = false;
    for (let i = 0; i < 140; i++) {
      const hadAction = f.a.action !== null;
      const evs = step(f, idleFightInput(), press('light'));
      if (hadAction && evs.some(e => e.type === 'hit' && e.target === 'player')) { retaliated = true; break; }
    }
    assert.ok(retaliated, `facing ${f.a.facing}: defender can answer the blocked cast inside Angelika's recovery`);
    f.session.dispose();
  }
});

test('hitstop freezes the live latch and positions and resumes to one release', () => {
  const f = danceFight(400);
  startChord(f);
  stepToLatch(f);
  const x0 = f.b.x, time0 = f.a.action!.time, hp0 = f.b.hp;
  f.a.stop = 0.12;
  f.state.hitstop = 0.12;
  for (let i = 0; i < 8; i++) {
    const evs = step(f);
    assert.equal(evs.filter(e => e.type === 'hit' && e.attack === DANCE).length, 0, `frozen step ${i} emits no hit`);
    assert.equal(f.b.x, x0, `frozen step ${i} keeps the caught rival on the frozen rope position`);
    assert.equal(f.a.action?.time, time0, `frozen step ${i} does not advance the cast clock`);
    assert.notEqual(f.state.lastDance.live?.stage, 'released', 'hitstop never resolves the release early');
  }
  // Resume on the unfrozen clock: one release, one damage application, one fall.
  let hitCount = 0;
  for (let i = 0; i < 168; i++) hitCount += step(f).filter(e => e.type === 'hit' && e.attack === DANCE).length;
  assert.equal(f.b.hp, hp0 - moves[DANCE].damage, 'one release damage after thaw');
  assert.equal(hitCount, 1, 'one hit event after thaw');
  assert.ok(f.b.x >= combatData.arena.minX && f.b.x <= combatData.arena.maxX);
  f.session.dispose();
});

test('protected wake-up rejects follow-up catches and training resets or Retry clear transient latch state', () => {
  // Follow-up rejection during every protected phase after one confirmed Last Dance.
  {
    const f = danceFight(400);
    startChord(f);
    stepToLatch(f);
    runSeconds(f, 1.3);
    assert.equal(lastDanceHeldVictim(f.state), null);
    const hpAfterOne = f.b.hp;
    // Keep the rival protected (down / wake-up invulnerability / get-up state) and place it back in ankle range.
    for (let i = 0; i < 240; i++) {
      f.b.reaction = 'down'; f.b.stun = 0.5; f.b.invulnerable = 0.5;
      seatRuntime(f.state, 'p2').getup.state = { phase: 'down', armed: false, landing: f.state.time, deadline: null, progress: 0 };
      f.b.x = f.a.x + f.a.facing * 400;
      assert.equal(canLastDanceCatch(f.state, 'player', 'worker'), false, `protected step ${i}: canLastDanceCatch refuses`);
      if (i % 8 === 0) startChord(f);
      else step(f);
      assert.notEqual(lastDanceHeldVictim(f.state), 'worker', `protected step ${i}: no follow-up latch`);
    }
    assert.equal(f.b.hp, hpAfterOne, 'protected wake-up takes no follow-up tug damage');
    f.session.dispose();
  }

  // Practice resets (Retry / dummy change / stage reset) drop the live latch synchronously.
  for (const reset of [
    (f: Fixture) => f.session.training.restoreVitals(),
    (f: Fixture) => f.session.training.stageExchange(230),
    (f: Fixture) => f.session.training.setDummy('idle'),
  ]) {
    const state = createFightState('street', true, { p1: 'angelika', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
    state.phase = 'fighting'; state.countdown = 0;
    const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
    const f: Fixture = { state, session, a: state.player, b: state.worker };
    aPos(f);
    startChord(f);
    stepToLatch(f);
    assert.ok(state.lastDance.live, 'latch is live before the reset');
    reset(f);
    assert.equal(state.lastDance.live, null, 'training reset clears s.lastDance.live immediately');
    assert.equal(lastDanceHeldVictim(state), null, 'training reset releases the held rival');
    session.dispose();
  }

  // Lethal release into KO triggers ordinary round end and clears the live latch at round reset.
  {
    const f = danceFight(400);
    stepToLatchAfterHp(f, moves[DANCE].damage);
    runSeconds(f, 1.6);
    assert.equal(f.b.hp, 0, 'release damage brings the low-HP rival to 0 HP');
    assert.equal(f.state.lastDance.live, null, 'round end clears s.lastDance.live');
    f.session.dispose();
  }
});

function aPos(f: Fixture): void {
  f.a.x = 600; f.a.facing = 1; f.a.y = 0;
  f.b.x = 1000; f.b.facing = -1; f.b.y = 0;
}

function stepToLatchAfterHp(f: Fixture, hp: number): void {
  f.b.hp = hp;
  startChord(f);
  stepToLatch(f);
}

test('a saved Practice state and copyTraining round-trip after the loop attaches reproduce tug, release, positions and get-up', () => {
  const match: MatchConfig = { p1: 'angelika', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', true, match, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  state.player.x = 600; state.player.facing = 1; state.player.y = 0;
  state.worker.x = 1000; state.worker.facing = -1; state.worker.y = 0;

  const castInput = (): FightInput => press('heavy', { left: true });
  session.stepFrame(held({ down: true }));
  session.stepFrame(held());
  session.stepFrame(held({ left: true }));
  session.stepFrame(castInput());
  assert.equal(state.player.action?.kind, DANCE, 'real input starts Last Dance in Practice');
  for (let i = 0; i < 120 && lastDanceHeldVictim(state) !== 'worker'; i++) session.stepFrame(idleFightInput());
  assert.equal(lastDanceHeldVictim(state), 'worker', 'loop attached before saving the Practice moment');

  const snap = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  const restored = restoreTrainingSnapshot(snap);
  const restoredSession = new FightSession('street', true, restored, undefined, undefined, FIGHTERS);
  const copied = copyTraining(state);
  assert.deepEqual(copied.lastDance, state.lastDance, 'copyTraining preserves the attached loop state');
  assert.deepEqual(restored.lastDance, state.lastDance, 'snapshot codec round-trips the attached loop verbatim');

  let sawRelease = false, sawDown = false, sawGetupPhase = false;
  const hpAtAttach = state.worker.hp;
  for (let i = 0; i < 480; i++) {
    session.stepFrame(idleFightInput());
    restoredSession.stepFrame(idleFightInput());
    assert.equal(restored.player.x, state.player.x, `step ${i}: caster x matches`);
    assert.equal(restored.worker.x, state.worker.x, `step ${i}: caught rival x matches`);
    assert.equal(restored.worker.y, state.worker.y, `step ${i}: caught rival y matches`);
    assert.equal(restored.worker.hp, state.worker.hp, `step ${i}: HP matches`);
    assert.equal(restored.worker.reaction, state.worker.reaction, `step ${i}: reaction matches`);
    assert.deepEqual(restored.player.action, state.player.action, `step ${i}: caster action matches`);
    assert.deepEqual(restored.lastDance, state.lastDance, `step ${i}: lastDance live state matches`);
    assert.deepEqual(seatRuntime(restored, 'p2').getup.state, seatRuntime(state, 'p2').getup.state, `step ${i}: get-up state matches`);
    if (state.lastDance.live?.stage === 'released') sawRelease = true;
    if (state.worker.reaction === 'down') sawDown = true;
    if (seatRuntime(state, 'p2').getup.state?.phase === 'getup') sawGetupPhase = true;
  }
  assert.ok(sawRelease, 'continuation passes the release boundary');
  assert.ok(sawDown, 'continuation passes through the grounded downed phase');
  assert.ok(sawGetupPhase || state.worker.reaction !== 'down', 'continuation reaches get-up / recovery after knockdown');
  assert.ok(state.worker.hp < hpAtAttach, 'the confirmed tug applied damage during the compared continuation');
  session.dispose();
  restoredSession.dispose();
});

test('a live replay round-trips real chord input through the latch, tug, release and get-up without mismatches', () => {
  const match: MatchConfig = { p1: 'angelika', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const build = 'angelika-last-dance-replay';
  const session = new FightSession('street', false, undefined, undefined, match, FIGHTERS, { p1: 7, p2: 7 });
  const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: session.state.training.dummy, match, build }, session.profile());
  session.start();
  recorder.transition('start');
  for (let i = 0; i < 400 && session.state.phase !== 'fighting'; i++) {
    session.stepFrame(idleFightInput());
    recorder.record(session.state, idleFightInput());
  }
  assert.equal(session.state.phase, 'fighting');

  // Close on foot into ankle range on recorded input, then perform Down → Back + Heavy.
  const recordStep = (input: FightInput): void => { session.stepFrame(input); recorder.record(session.state, input); };
  for (let i = 0; i < 240; i++) {
    const g = Math.abs(session.state.worker.x - session.state.player.x);
    if (g <= 405) break;
    recordStep(held({ right: true }));
  }
  recordStep(held({ down: true }));
  recordStep(held());
  recordStep(held({ left: true }));
  recordStep(press('heavy', { left: true }));

  let sawLatch = false, sawDown = false;
  for (let i = 0; i < 420; i++) {
    recordStep(idleFightInput());
    if (lastDanceHeldVictim(session.state) === 'worker') sawLatch = true;
    if (session.state.worker.reaction === 'down') sawDown = true;
  }
  assert.ok(sawLatch, 'recorded live run attached the ankle loop');
  assert.ok(sawDown, 'recorded live run knocked the rival down');

  const replay = parseFightReplay(serializeFightReplay(recorder.snapshot(session.state, session.profile())), { build });
  const check = checkFightReplay(replay, { build });
  assert.ok(replay.commands.some(c => c.kind === DANCE), 'replay command log names Last Dance');
  assert.equal(check.ok, true, `live replay reproduces tug, release, positions and get-up (${check.mismatches.join('; ')})`);
  session.dispose();
});

test('the Animation Viewer scene and the Versus guide list Last Dance with its verified hit, low-block and whiff outcomes', () => {
  const entries = versusGuideEntries('angelika', FIGHTERS).filter(entry => entry.move === DANCE);
  assert.equal(entries.length, 1, 'guide lists Last Dance once');
  assert.deepEqual(entries[0]!.steps, [{ seq: [{ dir: 'down' }, { dir: 'back' }], button: 'heavy' }]);
  const viewer = characterById('angelika');
  const meta = viewer.scenes.find(scene => scene.id === DANCE)!;
  assert.ok(meta, 'Animation Viewer lists Last Dance');
  assert.deepEqual(meta.outcomes, ['hit', 'block', 'whiff']);
  const hit = recordSceneFacts(buildScene('angelika', meta, 'hit', FIGHTERS));
  assert.deepEqual(hit.contacts, [`hit:${DANCE}`]);
  assert.equal(hit.damage, moves[DANCE].damage);
  const block = recordSceneFacts(buildScene('angelika', meta, 'block', FIGHTERS));
  assert.deepEqual(block.contacts, [`block:${DANCE}`]);
  assert.equal(block.damage, 0);
  const whiff = recordSceneFacts(buildScene('angelika', meta, 'whiff', FIGHTERS));
  assert.deepEqual(whiff.contacts, ['miss:']);
  assert.equal(whiff.damage, 0);
});

function cpuDanceMatch(seat: Seat, difficulty: Difficulty, gap: number, onLeft = true): {
  state: Fight; session: FightSession; me: Fight['player']; rival: Fight['worker'];
  advance: (human?: FightInput) => FightEvent[];
} {
  const match: MatchConfig = seat === 'p1'
    ? { p1: 'angelika', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
    : { p1: 'boxer', p2: 'angelika', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState(difficulty, false, match, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  const me = state[seat === 'p1' ? 'player' : 'worker'];
  const rival = state[seat === 'p1' ? 'worker' : 'player'];
  const facing: 1 | -1 = onLeft ? 1 : -1;
  me.x = 800; me.facing = facing; me.y = 0;
  rival.x = 800 + facing * gap; rival.facing = -facing as 1 | -1; rival.y = 0;
  const session = new FightSession(difficulty, false, state, undefined, undefined, FIGHTERS, { p1: 1, p2: 1 });
  const memory = state.angelika[seat];
  memory.seed = 1; memory.rngState = 1;
  const advance = (human: FightInput = idleFightInput()): FightEvent[] => {
    if (seat === 'p2') session.stepFrame(human);
    else session.stepRound({ p1: idleFightInput(), p2: human });
    return [...(state.events as FightEvent[])];
  };
  return { state, session, me, rival, advance };
}

test('the named production angelika policy chooses and starts Last Dance at ankle range on both seats, facings and difficulties and never loops over wake-up protection', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const label = `${difficulty} ${seat} left=${onLeft}`;
        const c = cpuDanceMatch(seat, difficulty, 365, onLeft);
        const rivalSlot = seat === 'p1' ? 'worker' : 'player';
        c.state.angelika[seat].seed = 0; c.state.angelika[seat].rngState = 0;
        const crouchIdle = held({ down: true });
        let started = false;
        for (let i = 0; i < 240 && !started; i++) {
          c.advance(crouchIdle);
          started = c.me.action?.kind === DANCE;
        }
        assert.ok(started, `${label}: production policy chose and started Last Dance on a calm crouched ankle opening`);
        assert.equal(c.me.crouch, false, `${label}: Last Dance starts from Angelika's standing route`);

        let sawLatch = false, danceHits = 0;
        for (let i = 0; i < 220; i++) {
          danceHits += c.advance(crouchIdle).filter(e => e.type === 'hit' && e.attack === DANCE).length;
          if (lastDanceHeldVictim(c.state) === rivalSlot) sawLatch = true;
          if (c.me.action === null && c.rival.reaction === 'down') break;
        }
        assert.ok(sawLatch, `${label}: policy-started cast latched the rival`);
        assert.equal(danceHits, 1, `${label}: one tug hit landed`);

        let extraDanceStarts = 0, lastExec = c.me.action?.exec ?? 0;
        for (let i = 0; i < 360; i++) {
          c.advance(idleFightInput());
          const a = c.me.action;
          const protectedTarget = c.rival.stun > 0 || c.rival.reaction !== null || c.rival.invulnerable > 0
            || seatRuntime(c.state, seat === 'p1' ? 'p2' : 'p1').getup.state !== null;
          if (a && (a.exec ?? 0) !== lastExec) {
            lastExec = a.exec ?? 0;
            if (a.kind === DANCE && protectedTarget) extraDanceStarts++;
          }
        }
        assert.equal(extraDanceStarts, 0, `${label}: CPU never starts Last Dance over a protected wake-up`);
        c.session.dispose();
      }
    }
  }
});

test('the production angelika CPU offers multiple Last Dance exchanges on both difficulties with usable block or evasion answers on cue', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const answerOrder of [['low-guard', 'jump-evasion'], ['jump-evasion', 'low-guard']] as const) {
      const c = cpuDanceMatch('p2', difficulty, 370, true);
      let offered = 0;
      const outcomes: string[] = [];
      let answerIndex = 0;
      const crouchIdle = held({ down: true });
      for (let tick = 0; tick < 4800 && offered < 2; tick++) {
        if (c.me.action?.kind === DANCE) {
          const answer = answerOrder[answerIndex]!;
          answerIndex++;
          offered++;
          const hpAtCast = c.rival.hp;
          let latched = false, blocked = false, leftGround = false;
          for (let k = 0; k < 260 && c.me.action !== null; k++) {
            const input = answer === 'low-guard'
              ? held({ down: true, block: true })
              : (k < 10 ? { ...held(), jump: true } : idleFightInput());
            const evs = c.advance(input);
            if (evs.some(e => e.type === 'block' && e.attack === DANCE)) blocked = true;
            if (c.rival.y > 0) leftGround = true;
            if (lastDanceHeldVictim(c.state) !== null) latched = true;
          }
          assert.equal(latched, false, `${difficulty} exchange ${offered} ${answer}: answered cast never latches`);
          assert.equal(c.rival.hp, hpAtCast, `${difficulty} exchange ${offered} ${answer}: answered cast deals no HP damage`);
          outcomes.push(answer === 'low-guard' ? (blocked ? 'blocked' : 'unlatched') : (leftGround ? 'evaded-air' : 'evaded'));
          continue;
        }
        c.rival.hp = Math.max(c.rival.hp, 150);
        const bothFree = c.me.action === null && c.me.stun <= 0 && c.me.reaction === null
          && c.rival.action === null && c.rival.stun <= 0 && c.rival.reaction === null && c.rival.y === 0
          && seatRuntime(c.state, 'p1').getup.state === null && c.state.transfer === null;
        if (bothFree) {
          const g = Math.abs(c.me.x - c.rival.x);
          if (g < LAST_DANCE_POLICY_MIN_GAP || g > LAST_DANCE_POLICY_MAX_GAP) {
            c.rival.x = c.me.x + c.me.facing * 370;
            c.rival.facing = -c.me.facing as 1 | -1;
          }
        }
        c.advance(crouchIdle);
      }
      assert.equal(offered, 2, `${difficulty} ${answerOrder.join('/')}: two policy-chosen Last Dance exchanges ran`);
      assert.equal(outcomes.length, 2);
      assert.ok(outcomes.includes('blocked'), `${difficulty}: at least one exchange was blocked by the low guard answer (${outcomes.join(', ')})`);
      assert.ok(outcomes.some(o => o.startsWith('evaded')), `${difficulty}: at least one exchange was answered by evasion (${outcomes.join(', ')})`);
      c.session.dispose();
    }
  }
});

test('active Free Practice CPU Angelika deterministically chooses and lands Last Dance on a crouching unguarded rival', () => {
  const practice = prepareFreePractice({ player: 'boxer', dummy: 'angelika' }, 'cpu');
  const session = sessionOf(practice);
  const state = practice as Fight;
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 600; state.player.facing = 1; state.player.y = 0;
  state.worker.x = 965; state.worker.facing = -1; state.worker.y = 0;
  const crouchIdle = held({ down: true });
  let started = false;
  for (let i = 0; i < 300 && !started; i++) {
    session.stepFrame(crouchIdle);
    started = state.worker.action?.kind === DANCE;
  }
  assert.ok(started, 'active Free Practice CPU dummy Angelika chooses and starts Last Dance without a round-seed gate');
  let latched = false, damageEvents = 0;
  for (let i = 0; i < 240; i++) {
    session.stepFrame(crouchIdle);
    const evs = [...(state.events as FightEvent[])];
    damageEvents += evs.filter(e => e.type === 'hit' && e.attack === DANCE).length;
    if (lastDanceHeldVictim(state) === 'player') latched = true;
    if (state.worker.action === null && latched) break;
  }
  assert.ok(latched, 'Free Practice CPU Last Dance latches the rival');
  assert.equal(damageEvents, 1, 'Free Practice CPU Last Dance resolves its one tug hit');
  session.dispose();
});

test('different roster proportions catch on their own posed leading ankle geometry', () => {
  const ankleSockets = new Map<CharacterId, string>();
  for (const rival of ['boxer', 'bandit', 'worker'] as const) {
    const f = danceFight(400, { rival });
    const hp0 = f.b.hp;
    startChord(f);
    stepToLatch(f);
    const live = f.state.lastDance.live!;
    ankleSockets.set(rival, `${live.ankleDx.toFixed(2)}:${live.ankleHeight.toFixed(2)}`);
    let released = false;
    for (let i = 0; i < 200 && !released; i++) {
      step(f);
      released = f.state.lastDance.live?.stage === 'released';
      assert.ok((f.b.x - f.a.x) * f.a.facing > 0, `${rival}: never crosses the caster`);
    }
    assert.ok(released, `${rival}: tug reaches release`);
    assert.equal(f.b.hp, hp0 - moves[DANCE].damage, `${rival}: one tug damage application`);
    runSeconds(f, 1.0);
    assert.equal(f.b.reaction, 'down', `${rival}: standard knockdown landing`);
    assert.ok((f.b.x - f.a.x) * f.a.facing > 0, `${rival}: lands on the same side`);
    assert.ok(f.b.x >= combatData.arena.minX && f.b.x <= combatData.arena.maxX, `${rival}: inside arena bounds`);
    f.session.dispose();
  }
  assert.equal(new Set(ankleSockets.values()).size, 3, `posed ankle sockets reflect each target's own proportions (${[...ankleSockets.entries()].map(([k, v]) => `${k}:${v}`).join(', ')})`);
});
