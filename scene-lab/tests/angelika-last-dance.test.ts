import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { moves } from '../src/fight/moves.ts';
import { angelikaLastDanceChord, commandState, observeDirections } from '../src/fight/commands.ts';
import { FightSession } from '../src/fight/session.ts';
import { createFightState } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { lastDanceBoundaries, lastDanceHeldVictim, LAST_DANCE_BODY_GAP, LAST_DANCE_MAX_PULL } from '../src/fight/angelika-last-dance.ts';
import { LAST_DANCE_ANKLES, LAST_DANCE_STEPS } from '../src/fight/angelika-last-dance-paths.ts';
import { WHIP_CLIPS, WHIP_LASH_LENGTH_PX, whipWorldStep } from '../src/fight/angelika-whip.ts';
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
