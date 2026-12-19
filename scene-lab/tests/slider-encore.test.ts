import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, lineupSpriteCategories } from '../src/fight/fighters.ts';
import { moves } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { actorSprite } from '../src/fight/boxer-animation.ts';
import { registeredClip, SLIDER_POSE_REGISTRATION, poseContactBoxes } from '../src/fight/pose-registration.ts';
import { spriteSets } from '../src/fight/sprite-sets.ts';

/**
 * The Slider's standing Heavy Punch — «На бис» (#962): the registered
 * five-cel double-palm heavy answers the plain neutral standing Heavy through
 * the shared command and ability gates. One listening windup, one committed
 * step whose runtime root travel matches the drawn 54.7 px advance, one
 * palm-merged contact zone both visible palms share, and a readable recovery
 * with no active hit region. Both existing jab chains stay untouched.
 */
const CLOSE = 230;
const BAND = 310;
const encore = (): FightInput => frame({}, [press('heavy')]);

const neutral = (): DirectionFrame => directionFrame(idleInput());
function frame(held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput {
  return { held: { ...neutral(), ...held }, events, jump: false, dodge: false };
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
}

function branch(seat: 'p1' | 'p2', gap = BAND): Branch {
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
  return { round, s, me: seat === 'p1' ? s.player : s.worker, other: seat === 'p1' ? s.worker : s.player, seat };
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

test('the Encore registers the exact clip, the sole palm-merged contact and the drawn-step advance', () => {
  assert.equal(RULES_IDENTITY_VERSION, 110, 'the standing heavy moves the rules identity');
  assert.equal(spriteSets.sliderEncore.count, 5, 'the registered set carries the five approved cels');
  const clip = registeredClip(SLIDER_POSE_REGISTRATION, 'sliderEncore');
  assert.equal(clip.set, 'sliderEncore');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2, 3, 4], 'the clip plays listen2, drive, hit, release, recover in order');
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length > 0, `cel ${binding.frame}: the measured envelope is present`);
    assert.deepEqual(boxes, combatData.geometry.sliderEncore[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  const move = moves.sliderEncore;
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'one active contact cel');
  assert.equal(move.cels[2]!.hit.length, 1, 'the sole contact cel carries one merged palm zone');
  for (const cel of move.cels) {
    if (cel.phase !== 'active') assert.deepEqual(cel.hit, [], `${cel.phase}: no active hit region off the contact`);
  }
  // The one zone covers both hand contact points of the pinned registration:
  // the high palm at 282.08 and the low palm at 268.4 forward of the root.
  const zone = move.cels[2]!.hit[0]!;
  assert.equal(zone.right, 282.8, 'the calibrated palm front');
  assert.equal(zone.left, 268.4, 'the calibrated low palm back');
  assert.equal(zone.top, 520.6, 'the high palm rides the registered face band');
  assert.equal(zone.bottom, 434.9, 'the low palm keeps the chest band below the face');
  assert.deepEqual(move.advance, [0, 27.4, 54.7, 54.7, 54.7], 'the advance carries the measured drawn step');
  assert.equal(move.damage, 16, 'the heavy sits above both jabs');
  assert.equal(move.reaction, 'heavy');
  assert.equal(move.level, 'mid', 'the standing guard holds it and the crouch ducks under the band');
  assert.ok(move.range > moves.sliderJabLeft.range && move.range > moves.sliderJabRight.range,
    'the real reach reads above both jabs');
  assert.ok(move.windup > move.active && move.recovery > move.windup, 'the listening windup and the readable recovery');
});

test('the standing Heavy route starts the Encore and the reserved chords stay refused', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, BAND);
    const events = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 200, encore());
    assert.equal(b.me.action?.kind, 'sliderEncore', `${seat}: the plain Heavy starts the Encore`);
    const contacts = events.filter(event => event.type === 'hit');
    assert.equal(contacts.length, 1, `${seat}: one contact resolves`);
    b.round.dispose();
  }
  // A crouched, guarded, airborne or direction-held press answers nothing.
  for (const [label, sample] of [
    ['crouched', frame({ down: true }, [press('heavy')])],
    ['guarded', frame({ block: true }, [press('heavy')])],
    ['held-back', frame({ left: true }, [press('heavy')])],
    ['held-forward', frame({ right: true }, [press('heavy')])],
    ['held-up', frame({ up: true }, [press('heavy')])],
  ] as const) {
    const b = branch('p1', BAND);
    const events = runUntil(b, list => list.length > 0, 60, sample);
    assert.equal(b.me.action, null, `${label}: the reserved chord answers nothing`);
    assert.equal(events.some(event => event.type === 'hit'), false, `${label}: nothing scores`);
    b.round.dispose();
  }
});

test('both visible palms resolve one hit even when the zones fully overlap the target', () => {
  const b = branch('p1', 300);
  const before = b.other.hp;
  const events = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 200, encore())
    .concat(runUntil(b, () => b.me.action === null, 160));
  const hits = events.filter(event => event.type === 'hit');
  assert.equal(hits.length, 1, 'the double palm deals one damage event');
  assert.equal(hits[0]!.attack, 'sliderEncore');
  assert.equal(before - b.other.hp, 16, 'the one event carries the full heavy damage');
  assert.equal(b.me.action, null, 'the attacker recovers');
  b.round.dispose();
});

test('one block holds the blow without health damage', () => {
  const b = branch('p1', 300);
  const before = b.other.hp;
  const events = runUntil(b, list => list.some(event => event.type === 'block' || event.type === 'miss'), 200,
    encore(), frame({ block: true }));
  assert.equal(events.filter(event => event.type === 'block').length, 1, 'the facing standing guard blocks once');
  assert.equal(b.other.hp, before, 'the block keeps the health');
  assert.equal(b.me.action?.result, 'block', 'the attacker sees the guarded outcome');
  b.round.dispose();
});

test('a crouched target ducks under the palm band and the whiff leaves the punishable recovery', () => {
  const b = branch('p1', 300);
  const before = b.other.hp;
  const events = runUntil(b, () => b.me.action === null, 200, encore(), frame({ down: true }));
  assert.equal(events.filter(event => event.type === 'hit' || event.type === 'block').length, 0,
    'the crouch slips under the band');
  assert.equal(b.other.hp, before);
  assert.equal(b.me.action, null, 'the whiff recovers');
  // The readable recovery keeps the no-contact tail: a defender closing during
  // recovery never takes the second blow.
  b.other.x = b.me.x + 260;
  const late = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'block' || event.type === 'miss'), 60);
  assert.equal(late.some(event => event.type === 'hit' || event.type === 'block'), false,
    'the recovery carries no active hit region');
  b.round.dispose();
});

test('held and repeated Heavy presses start one Encore and never queue a second', () => {
  const b = branch('p1', 300);
  const heldHeavy: FightInput = { ...frame(), events: [press('heavy')] };
  step(b, heldHeavy);
  assert.equal(b.me.action?.kind, 'sliderEncore', 'one press starts the heavy');
  for (let i = 0; i < 160; i++) step(b, { ...frame({}), events: i % 7 === 0 ? [press('heavy')] : [] });
  const kind = b.me.action?.kind ?? '';
  assert.ok(kind !== 'sliderEncore' || (b.me.action?.chain ?? 0) === 0, 'no chained second heavy ever starts');
  assert.deepEqual(b.s.series, [], 'the heavy joins no combo recipe');
  b.round.dispose();
  // After the recovery the next isolated press starts the heavy again.
  const again = branch('p1', 300);
  step(again, encore());
  runUntil(again, () => again.me.action === null, 200);
  step(again, encore());
  assert.equal(again.me.action?.kind, 'sliderEncore', 'the recovered next press starts the heavy again');
  again.round.dispose();
});

test('the committed step travels the drawn advance and stops at the wall and the body gap', () => {
  // Open space: the root covers the measured 54.7 px by the contact step.
  const open = branch('p1', BAND);
  const startX = open.me.x;
  runUntil(open, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 200, encore());
  const travel = open.me.x - startX;
  assert.ok(Math.abs(travel - 54.7) < 0.5, `the open-space travel matches the drawn step, got ${travel.toFixed(1)}`);
  open.round.dispose();
  // The wall: a committed step into the boundary stops there without overlap.
  const wall = branch('p1', BAND);
  wall.me.x = combatData.arena.maxX;
  wall.other.x = wall.me.x - BAND;
  runUntil(wall, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 200, encore());
  assert.equal(wall.me.x, combatData.arena.maxX, 'the step never crosses the arena wall');
  assert.equal(wall.me.action?.kind, 'sliderEncore', 'the wall-bound start still commits');
  wall.round.dispose();
  // The body gap: the step stops at the shared separation and the drawn palms
  // pass over the defender, so a too-close start whiffs instead of overlapping.
  const body = branch('p1', 160);
  const bodyX = body.me.x;
  const bodyEvents = runUntil(body, list => list.some(event => event.type === 'hit' || event.type === 'block' || event.type === 'miss'), 200, encore());
  assert.ok(Math.abs(body.other.x - body.me.x) >= 140 - 1e-6, 'the bodies stay separated');
  assert.equal(bodyEvents.some(event => event.type === 'hit' || event.type === 'block'), false,
    'the body-blocked step leaves the palms past the target');
  assert.ok(body.me.x > bodyX, 'the step still covered the allowed ground');
  body.round.dispose();
});

test('mirrored starts commit the same step and the same single contact on both seats', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 300);
    const startX = b.me.x;
    const events = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 200, encore());
    assert.equal(b.me.action?.kind, 'sliderEncore', `${seat}: the mirrored start commits`);
    assert.equal(events.filter(event => event.type === 'hit').length, 1, `${seat}: one contact`);
    const travel = Math.abs(b.me.x - startX);
    assert.ok(Math.abs(travel - 54.7) < 0.5, `${seat}: the travel matches the drawn step, got ${travel.toFixed(1)}`);
    b.round.dispose();
  }
});

test('the encore stays out of the jab recipes and both existing jab chains keep working', () => {
  const recipes = combatData.commands.combo.recipes.filter(entry => entry.moves.includes('sliderEncore'));
  assert.deepEqual(recipes, [], 'the heavy joins no combo recipe');
  // A confirmed left still chains the right, and an Encore before the pair
  // leaves the Light chain untouched.
  const b = branch('p1', CLOSE);
  const events = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 120, frame({}, [press('light')]));
  assert.equal(events.some(event => event.type === 'hit'), true, 'the jab lands');
  const chained = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 120, frame({}, [press('light')]));
  assert.equal(b.me.action?.kind, 'sliderJabRight', 'the confirmed second Light still chains the right');
  assert.equal(chained.some(event => event.type === 'hit'), true, 'the chain still scores');
  assert.deepEqual(b.s.series, ['sliderJabLeft', 'sliderJabRight'], 'the pair series stays intact');
  b.round.dispose();
  // The heavy is a standalone after a jab: it never chains into or out of the pair.
  const solo = branch('p1', CLOSE);
  step(solo, encore());
  assert.equal(solo.me.action?.kind, 'sliderEncore');
  assert.deepEqual(solo.s.series, [], 'the heavy opens no series');
  solo.round.dispose();
});

test('the scoped lineup chart and the descriptor grants carry the encore', () => {
  const categories = lineupSpriteCategories({ p1: 'slider', p2: 'boxer' }, FIGHTERS);
  assert.ok(categories.includes('sliderEncore'), 'the scoped chart loads the encore set');
  assert.deepEqual(FIGHTERS.descriptor('slider').grants.filter(grant => grant.startsWith('slider')),
    ['sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide', 'sliderManeWindmill'], 'the grants scope the jabs, the heavy, the crouch jab, the wave and the knee slide');
    ['sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide', 'sliderHairWhirl'], 'the grants scope the jabs, the heavy, the crouch jab, the wave, the knee slide and Hair Whirl');
});

test('the live drawing resolves the registered encore cels and a moment restores the memory', () => {
  const b = branch('p1', 300);
  step(b, encore());
  const windup = actorSprite(b.me, false, 'slider', b.s.time, FIGHTERS);
  assert.equal(windup.category, 'sliderEncore', 'the windup draws the registered encore set');
  runUntil(b, () => b.me.action === null, 200);
  b.round.dispose();
  const state = createFightState('street', true, { p1: 'slider', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 430 + 300; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(encore());
  assert.equal(state.player.action?.kind, 'sliderEncore', 'the live heavy starts');
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  assert.equal(snapshot.state.slider.p1.encorePause !== undefined, true, 'the memory rides the file');
  const restored = restoreTrainingSnapshot(snapshot);
  assert.equal(restored.player.action?.kind, 'sliderEncore', 'the live heavy restores');
  assert.equal(restored.slider.p1.encorePause, 0, 'a fresh reuse pause restores');
  session.dispose();
});
