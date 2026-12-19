import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, lineupSpriteCategories } from '../src/fight/fighters.ts';
import { moves } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { SCREAM_WAVE_SECONDS } from '../src/fight/scream-wave.ts';
import { screamWavesOf } from '../src/fight/scream.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { actorSprite } from '../src/fight/boxer-animation.ts';
import { registeredClip, SLIDER_POSE_REGISTRATION, poseContactBoxes } from '../src/fight/pose-registration.ts';
import { spriteSets } from '../src/fight/sprite-sets.ts';

/**
 * The Slider's standing Normie Nightmare scream (#970): the registered
 * three-cel special answers the shared back → forward + Heavy chord through
 * the normal command and ability gates. One finite forward wave — the sole
 * strike zone from the measured mouth to the final visible reach — resolves
 * one outcome per target per execution: a short grounded stagger on a clean
 * hit with room for one nearby light follow-up, an ordinary standing guard on
 * a block, a crouch under the band, an interruptible windup and a punishable
 * recovery, and a second scream cannot loop the same stagger. Both jabs, the
 * pair chain and the plain Heavy Encore stay untouched.
 */
const NEAR = 210;
const FAR = 722;
const scream = (facing: 1 | -1 = 1): FightInput => frame(facing === 1 ? { left: true, right: false } : { left: false, right: true }, taps(facing));

function neutral(): DirectionFrame { return directionFrame(idleInput()); }
function frame(held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput {
  return { held: { ...neutral(), ...held }, events, jump: false, dodge: false };
}
/** One relative back → forward tap sequence for `facing`: release back, then tap and hold forward. */
function taps(facing: 1 | -1 = 1): InputEvent[] {
  const frameOf = (backHeld: boolean, forwardHeld: boolean): DirectionFrame =>
    ({ left: facing === 1 ? backHeld : forwardHeld, right: facing === 1 ? forwardHeld : backHeld, down: false, up: false, block: false });
  return [
    { type: 'directions', frame: frameOf(true, false) },
    { type: 'directions', frame: frameOf(false, false) },
    { type: 'directions', frame: frameOf(false, true) },
    { type: 'press', button: 'heavy' },
  ];
}
function press(button: PressButton): InputEvent {
  return { type: 'press', button };
}

function begin(round: PvPRound): Fight {
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  return s;
}

interface Branch {
  round: PvPRound;
  s: Fight;
  me: Fight['player'];
  other: Fight['player'];
  seat: 'p1' | 'p2';
  /** The facing the staged slider holds: p1 faces right, p2 faces left. */
  facing: 1 | -1;
}

function branch(seat: 'p1' | 'p2', gap = NEAR): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'slider', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'slider', p2Controller: 'human' });
  const s = begin(round);
  if (seat === 'p1') {
    s.player.x = 430; s.player.facing = 1;
    s.worker.x = 430 + gap; s.worker.facing = -1;
  } else {
    s.worker.x = 830; s.worker.facing = -1;
    s.player.x = 830 - gap; s.player.facing = 1;
  }
  return { round, s, me: seat === 'p1' ? s.player : s.worker, other: seat === 'p1' ? s.worker : s.player, seat, facing: seat === 'p1' ? 1 : -1 };
}

function step(b: Branch, sample: FightInput, other: FightInput = idleFightInput()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

function runUntil(b: Branch, until: (events: FightEvent[]) => boolean, limit = 240, sample: FightInput = idleFightInput(), other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < limit && !until(events); i++) events.push(...step(b, sample, other));
  return events;
}

test('the scream registers the approved clip, the reused kit drawings and the sole wave zone', () => {
  assert.equal(RULES_IDENTITY_VERSION, 110, 'the standing scream moves the rules identity');
  assert.equal(spriteSets.sliderScream.count, 3, 'the registered set carries the three approved cels');
  const clip = registeredClip(SLIDER_POSE_REGISTRATION, 'sliderScream');
  assert.equal(clip.set, 'sliderScream');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2], 'the clip plays the inhale, the release and the reused idle in order');
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length > 0, `cel ${binding.frame}: the measured envelope is present`);
    assert.deepEqual(boxes, combatData.geometry.sliderScream[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  // The windup re-uses the approved rock-horns coda drawing and the recovery
  // re-uses the kit idle: both keep the kit's registered envelopes verbatim.
  assert.deepEqual(combatData.geometry.sliderScream[0], combatData.geometry.sliderJabs[4],
    'the inhale keeps the approved rock-horns coda envelope');
  assert.deepEqual(combatData.geometry.sliderScream[2], combatData.geometry.slider,
    'the recovery keeps the kit idle standing envelope');
  const move = moves.sliderScream;
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'one active release cel');
  assert.equal(move.cels[1]!.hit.length, 1, 'the release carries the one wave strike zone');
  for (const cel of move.cels) {
    if (cel.phase !== 'active') assert.deepEqual(cel.hit, [], `${cel.phase}: no active hit region off the release`);
  }
  const zone = move.cels[1]!.hit[0]!;
  assert.equal(zone.left, 178.9, 'the earliest valid contact sits at the measured mouth');
  assert.equal(zone.right, 470, 'the final reach reads the wave front');
  assert.equal(zone.bottom, 380, 'the band keeps the crouch below it');
  assert.equal(zone.top, 660, 'the band covers the standing head and torso');
  assert.equal(move.damage, 12, 'modest damage above both jabs and below the Encore');
  assert.equal(move.reaction, 'heavy');
  assert.equal(move.level, 'mid', 'a standing guard holds it and a crouch ducks under the band');
  assert.equal(move.push, 45);
  assert.equal(move.hitstun, 0.7, 'the stagger leaves room for one nearby light follow-up');
  assert.ok(move.range > moves.sliderJabLeft.range, 'the wave reads longer than the jabs');
  assert.ok(move.windup > move.active && move.recovery > move.active, 'the readable inhale and the punishable recovery');
});

test('the back → forward + Heavy chord starts the scream and the plain Heavy keeps the Encore', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, NEAR);
    const events = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 200, scream(b.facing));
    assert.equal(b.me.action?.kind, 'sliderScream', `${seat}: the chord starts the scream`);
    assert.equal(events.filter(event => event.type === 'hit').length, 1, `${seat}: one contact resolves`);
    b.round.dispose();
    // The plain neutral Heavy press still starts the Encore.
    const encore = branch(seat, NEAR);
    runUntil(encore, list => list.length > 0, 40, frame({}, [press('heavy')]));
    assert.equal(encore.me.action?.kind, 'sliderEncore', `${seat}: the plain Heavy keeps the Encore`);
    encore.round.dispose();
  }
  // A press under a held Back, Down, Up, the guard or the air answers nothing.
  for (const [label, held] of [
    ['held-back', { left: true, right: false, down: false, up: false, block: false }],
    ['held-down', { left: false, right: false, down: true, up: false, block: false }],
    ['held-up', { left: false, right: false, down: false, up: true, block: false }],
    ['guarded', { left: false, right: false, down: false, up: false, block: true }],
  ] as const) {
    const b = branch('p1', NEAR);
    const events = runUntil(b, list => list.length > 0, 60, frame({ ...held }, [press('heavy')]));
    assert.equal(b.me.action, null, `${label}: the reserved chord answers nothing`);
    assert.equal(events.some(event => event.type === 'hit'), false, `${label}: nothing scores`);
    b.round.dispose();
  }
  // An expired chord window answers no scream: the taps die with the shared window.
  const expired = branch('p1', NEAR);
  const lapsed: FightInput = {
    held: neutral(),
    events: [
      { type: 'directions', frame: { left: true, right: false, down: false, up: false, block: false } },
      { type: 'directions', frame: { left: false, right: false, down: false, up: false, block: false } },
    ],
    jump: false, dodge: false,
  };
  for (let i = 0; i < 40; i++) step(expired, lapsed);
  runUntil(expired, list => list.length > 0, 40, frame({}, [press('heavy')]));
  assert.notEqual(expired.me.action?.kind, 'sliderScream', 'the expired taps never start the scream');
  expired.round.dispose();
});

test('a clean hit staggers the standing defender with room for one nearby light follow-up', () => {
  const b = branch('p1', 150);
  const before = b.other.hp;
  const events = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 200, scream(b.facing));
  const hit = events.find(event => event.type === 'hit');
  assert.ok(hit, 'the wave lands');
  assert.equal(hit!.attack, 'sliderScream');
  assert.equal(before - b.other.hp, 12, 'the stagger carries the modest damage');
  assert.ok(b.other.stun > 0 && b.other.reaction === 'heavy', 'the defender reels in the grounded standing stagger');
  const defenderRuntime = b.seat === 'p1' ? b.s.p2 : b.s;
  assert.ok(!defenderRuntime.getup.state, 'the stagger is no knockdown');
  // The follow-up: the first legal Light press after the recovery lands while
  // the defender is still staggering.
  runUntil(b, () => b.me.action === null, 160);
  const stunBeforeJab = b.other.stun;
  assert.ok(stunBeforeJab > 0, 'the defender is still staggering when the attacker recovers');
  const jabEvents = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 60, frame({}, [press('light')]));
  assert.equal(b.me.action?.kind, 'sliderJabLeft', 'the follow-up is the ordinary standing jab route');
  assert.equal(jabEvents.some(event => event.type === 'hit' && event.attack === 'sliderJabLeft'), true,
    'the jab lands inside the stagger window');
  b.round.dispose();
});

test('a second scream cannot loop the same stagger: the defender blocks it after regaining control', () => {
  const b = branch('p1', NEAR);
  runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 200, scream(b.facing));
  const afterFirst = b.other.hp;
  assert.ok(afterFirst < 200, 'the first scream staggers with its damage');
  // The defender holds guard from the contact on: the stagger runs out, the
  // defender controls again while blocking, and only then may the next scream
  // start — its earliest contact stays past the regained control.
  const blocking = frame({ block: true });
  runUntil(b, () => b.me.action === null, 160, idleFightInput(), blocking);
  for (let i = 0; i < 120 && (b.other.stun > 0 || b.other.reaction); i++) step(b, idleFightInput(), blocking);
  const regained = b.other.stun <= 0 && b.other.reaction === null;
  assert.ok(regained, 'the defender controls again before the next scream can land');
  const regainTime = b.s.time;
  const next = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'block' || event.type === 'miss'), 200,
    scream(b.facing), blocking);
  assert.ok(b.s.time > regainTime, 'the second scream started after the regained control');
  assert.equal(next.filter(event => event.type === 'block').length, 1, 'the facing guard holds the second scream');
  assert.equal(b.other.hp, afterFirst, 'the loop is broken with no further health damage');
  b.round.dispose();
});

test('one block holds the wave without health damage and one resolution covers the whole burst', () => {
  const b = branch('p1', 300);
  const before = b.other.hp;
  const events = runUntil(b, list => list.some(event => event.type === 'block' || event.type === 'miss'), 200,
    scream(b.facing), frame({ block: true }));
  assert.equal(events.filter(event => event.type === 'block').length, 1, 'the facing standing guard blocks once');
  assert.equal(b.other.hp, before, 'the block keeps the health');
  assert.equal(b.me.action?.result, 'block', 'the screamer sees the guarded outcome');
  // One resolution per execution across all three arcs: no later second contact.
  const late = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'block' || event.type === 'miss'), 60);
  assert.equal(late.some(event => event.type === 'hit' || event.type === 'block'), false, 'the burst never resolves twice');
  b.round.dispose();
});

test('a crouched target ducks under the band and the whiff leaves the punishable recovery', () => {
  const b = branch('p1', 300);
  const before = b.other.hp;
  const events = runUntil(b, () => b.me.action === null, 200, scream(b.facing), frame({ down: true }));
  assert.equal(events.filter(event => event.type === 'hit' || event.type === 'block').length, 0,
    'the crouch slips under the band');
  assert.equal(b.other.hp, before);
  assert.equal(b.me.action, null, 'the whiff recovers');
  // The recovery carries no active hit region: a defender closing during it
  // never takes the second blow.
  b.other.x = b.me.x + 260;
  const late = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'block' || event.type === 'miss'), 60);
  assert.equal(late.some(event => event.type === 'hit' || event.type === 'block'), false,
    'the recovery is punishable, not dangerous');
  b.round.dispose();
});

test('a defender entering the zone inside the active window resolves once', () => {
  const b = branch('p1', FAR);
  // Walk in during the windup so the front edge crosses the wave inside its
  // short active window; the shared contact path resolves the one outcome.
  // The staged boxer faces left from the far side, so screen-left closes.
  const walk: FightInput = { held: { ...neutral(), left: true, right: false }, events: [], jump: false, dodge: false };
  const events = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'block' || event.type === 'miss'),
    200, scream(b.facing), walk);
  const contacts = events.filter(event => event.type === 'hit' || event.type === 'block');
  assert.equal(contacts.length, 1, 'the active window resolves exactly one outcome');
  b.round.dispose();
});

test('the windup is interruptible: damage before the release spawns no wave and voices no cue', () => {
  const b = branch('p1', NEAR);
  step(b, scream(b.facing));
  assert.equal(b.me.action?.kind, 'sliderScream', 'the chord commits the scream');
  // The defender answers during the inhale: the jab clears the action.
  const events = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 60,
    idleFightInput(), frame({}, [press('light')]));
  assert.equal(events.some(event => event.type === 'hit' && event.attack === 'jab'), true, 'the counter jab lands in the windup');
  assert.equal(b.me.action, null, 'the interrupted windup clears the scream');
  assert.equal(events.some(event => event.type === 'scream'), false, 'the interrupted release voices nothing');
  assert.deepEqual(screamWavesOf(b.s, 'p1'), [], 'no wave is born from the interrupted windup');
  b.round.dispose();
});

test('the release spawns one wave per execution, voices one cue and the wave ages out', () => {
  const b = branch('p1', NEAR);
  const released = runUntil(b, list => list.some(event => event.type === 'scream'), 200, scream(b.facing));
  assert.equal(released.filter(event => event.type === 'scream').length, 1, 'one release cue per execution');
  const waves = screamWavesOf(b.s, 'p1');
  assert.equal(waves.length, 1, 'one wave record per release');
  assert.equal(waves[0]!.facing, 1, 'the wave commits the release facing');
  assert.equal(waves[0]!.x, b.me.x, 'the wave anchors at the release root');
  assert.equal(waves[0]!.exec, b.me.action!.exec, 'the wave keys the execution that released it');
  // The wave outlives the action and ages out on the unfrozen clock.
  runUntil(b, () => b.me.action === null, 160);
  assert.equal(screamWavesOf(b.s, 'p1').length, 1, 'the wave survives the recovery');
  const survived = screamWavesOf(b.s, 'p1')[0]!;
  const ageAtRecovery = survived.age;
  assert.ok(ageAtRecovery > 0, 'the wave ages while the screamer recovers');
  for (let i = 0; i < 200 && screamWavesOf(b.s, 'p1').length > 0; i++) step(b, idleFightInput());
  assert.deepEqual(screamWavesOf(b.s, 'p1'), [], 'the wave fades after its recorded life');
  assert.ok(ageAtRecovery < SCREAM_WAVE_SECONDS, 'the wave life exceeds the recovery');
  b.round.dispose();
});

test('a hitstop holds the wave and pause freezes it with the world', () => {
  const b = branch('p1', NEAR);
  runUntil(b, list => list.some(event => event.type === 'scream'), 200, scream(b.facing));
  runUntil(b, () => b.me.action === null, 160);
  const before = screamWavesOf(b.s, 'p1')[0]!.age;
  // A stop on the attacker arms the hitstop at the step's end; the next step
  // runs frozen and the wave waits with the world.
  b.me.stop = 0.2;
  step(b, idleFightInput());
  const armed = screamWavesOf(b.s, 'p1')[0]!.age;
  step(b, idleFightInput());
  assert.equal(screamWavesOf(b.s, 'p1')[0]!.age, armed, 'hitstop freezes the wave with the fight clock');
  assert.ok(armed >= before, 'the wave aged before the freeze');
  b.round.dispose();
});

test('restarting the round clears the wave and the match-specific state', () => {
  const round = createPvPRound({ p1: 'slider', p2: 'boxer', p2Controller: 'human' });
  const s = begin(round);
  s.player.x = 430; s.player.facing = 1;
  s.worker.x = 430 + NEAR; s.worker.facing = -1;
  s.worker.hp = 1;
  const sample = scream(1);
  let voiced = false;
  for (let i = 0; i < 240 && s.phase === 'fighting'; i++) {
    round.stepFrame({ p1: sample, p2: idleFightInput() });
    voiced ||= s.events.some(event => event.type === 'scream');
  }
  assert.notEqual(s.phase, 'fighting', 'the stagger finishes the round');
  assert.ok(voiced, 'the round carried the release');
  assert.deepEqual(s.scream.waves, [], 'the round end clears the wave');
  // The round end clears the wave; the new round starts without it.
  const next = createPvPRound({ p1: 'slider', p2: 'boxer', p2Controller: 'human' });
  next.start();
  const fresh = next.state as unknown as Fight;
  for (let i = 0; i < 200 && fresh.phase !== 'fighting'; i++) next.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.deepEqual(fresh.scream.waves, [], 'the new round starts without the previous wave');
  round.dispose(); next.dispose();
});

test('a saved moment carries the wave and restores without a second cue', () => {
  const state = createFightState('street', true, { p1: 'slider', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 430 + 300; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  const sample: FightInput = { held: { left: true, right: false, down: false, up: false, block: false },
    events: taps(1), jump: false, dodge: false };
  const events: FightEvent[] = [];
  for (let i = 0; i < 90 && !events.some(event => event.type === 'scream'); i++) {
    session.stepFrame(sample);
    events.push(...(state.events as FightEvent[]));
  }
  assert.equal(events.filter(event => event.type === 'scream').length, 1, 'the live release voices once');
  assert.equal(state.scream.waves.length, 1, 'the live release carries the wave');
  // A moment saved after the release restores the wave and never re-voices.
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  const restored = restoreTrainingSnapshot(snapshot);
  assert.equal(restored.scream.waves.length, 1, 'the wave rides the file');
  assert.deepEqual(restored.scream.waves[0]!.exec, state.scream.waves[0]!.exec, 'the wave keys its execution');
  const restoredSession = new FightSession('street', true, restored, undefined, undefined, FIGHTERS);
  const after: FightEvent[] = [];
  for (let i = 0; i < 30; i++) { restoredSession.stepFrame(idleFightInput()); after.push(...(restored.events as FightEvent[])); }
  assert.equal(after.filter(event => event.type === 'scream').length, 0, 'the restored moment voices no second cue');
  assert.equal(restored.scream.waves.length, 1, 'the restored wave keeps aging, not respawning');
  session.dispose(); restoredSession.dispose();
});

test('the live drawing resolves the registered scream cels on both seats', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 300);
    step(b, scream(b.facing));
    const windup = actorSprite(b.me, seat === 'p2', 'slider', b.s.time, FIGHTERS);
    assert.equal(windup.category, 'sliderScream', `${seat}: the windup draws the registered scream set`);
    runUntil(b, () => b.me.action === null, 200);
    b.round.dispose();
  }
});

test('the scream stays out of the recipes and both existing jab chains keep working', () => {
  const recipes = combatData.commands.combo.recipes.filter(entry => entry.moves.includes('sliderScream'));
  assert.deepEqual(recipes, [], 'the wave joins no combo recipe');
  const b = branch('p1', 230);
  const events = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 120, frame({}, [press('light')]));
  assert.equal(events.some(event => event.type === 'hit'), true, 'the jab lands');
  const chained = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 120, frame({}, [press('light')]));
  assert.equal(b.me.action?.kind, 'sliderJabRight', 'the confirmed second Light still chains the right');
  assert.equal(chained.some(event => event.type === 'hit'), true, 'the chain still scores');
  b.round.dispose();
  // The scream is a standalone after a jab: it never chains into or out of the pair.
  const solo = branch('p1', 230);
  step(solo, frame({}, [press('light')]));
  runUntil(solo, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 60);
  runUntil(solo, () => solo.me.action === null, 120);
  step(solo, scream(solo.facing));
  assert.equal(solo.me.action?.kind, 'sliderScream', 'the chord starts the wave after a jab');
  assert.ok(!solo.s.series.includes('sliderScream'), 'the wave opens no series');
  solo.round.dispose();
});

test('the scoped lineup chart, the grants and the effect set carry the wave', () => {
  const categories = lineupSpriteCategories({ p1: 'slider', p2: 'boxer' }, FIGHTERS);
  assert.ok(categories.includes('sliderScream'), 'the scoped chart loads the scream set');
  assert.ok(categories.includes('sliderScreamCross'), 'the scoped chart loads the cross sprite');
  const grants = FIGHTERS.descriptor('slider').grants.filter(grant => grant.startsWith('slider'));
  assert.deepEqual(grants, ['sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide', 'sliderManeWindmill'],
    'the grants scope both jabs, the heavy, the crouch jab, the wave and the knee slide');
  assert.deepEqual(grants, ['sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide', 'sliderHairWhirl'],
    'the grants scope both jabs, the heavy, the crouch jab, the wave, the knee slide and Hair Whirl');
});
