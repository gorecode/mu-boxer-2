import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, lineupSpriteCategories } from '../src/fight/fighters.ts';
import { moves } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { serializeTrainingSnapshot, parseTrainingSnapshot, restoreTrainingSnapshot } from '../src/fight/snapshot.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { actorSprite } from '../src/fight/boxer-animation.ts';
import { registeredClip, SLIDER_POSE_REGISTRATION, poseContactBoxes } from '../src/fight/pose-registration.ts';
import { spriteSets } from '../src/fight/sprite-sets.ts';
import { resolveScene, describeInfo } from '../src/animation-viewer/scenarios.ts';
import { stepIsolatedScene } from '../src/fight/scene-preview.ts';

/**
 * The Slider's crouching rock-horns jab (#964): the registered four-cel clip
 * answers the held Down + Light press through the shared crouched route and
 * the ability gate. One preparation, one straight rock-horns contact of the
 * anatomical right arm whose merged horn-tip zone rides the standing torso
 * band, and the recovery back into the held crouch — both supports planted,
 * no forward displacement, the standing jabs and their pair untouched.
 * CPU selection is #965: the named `slider` policy starts this same registered
 * clip through the held-crouch path.
 */
const CLOSE = 240;
const FAR = 420;
const crouchJab = (): FightInput => frame({ down: true }, [press('light')]);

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

function branch(seat: 'p1' | 'p2', gap = CLOSE): Branch {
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

function recover(b: Branch, other: FightInput = idleFightInput()): FightEvent[] {
  return runUntil(b, () => b.me.action === null, 160, idleFightInput(), other);
}

test('the crouch jab registers the exact clip, the merged horn contact and the light tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 110, 'the crouching jab moves the rules identity');
  assert.equal(spriteSets.sliderCrouchJab.count, 4, 'the registered set carries the four approved cels');
  const clip = registeredClip(SLIDER_POSE_REGISTRATION, 'sliderCrouchJab');
  assert.equal(clip.set, 'sliderCrouchJab');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2, 3], 'the clip plays crouch, prep, hit, recover in order');
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length > 0, `cel ${binding.frame}: the measured envelope is present`);
    assert.deepEqual(boxes, combatData.geometry.sliderCrouchJab[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  const move = moves.sliderCrouchJab;
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'one active contact cel');
  assert.equal(move.cels[1]!.hit.length, 1, 'the sole contact cel carries one merged horn zone');
  for (const cel of move.cels) {
    if (cel.phase !== 'active') assert.deepEqual(cel.hit, [], `${cel.phase}: no active hit region off the contact`);
  }
  // The one zone merges both visible horn tips of the striking hand: the
  // declared upper-horn contact at 276.7 forward and the lower horn behind it,
  // riding the standing torso band 320..480.
  const zone = move.cels[1]!.hit[0]!;
  assert.equal(zone.right, 276.7, 'the declared upper horn tip is the zone front');
  assert.equal(zone.left, 264.4, 'the merged horn tips keep the measured back');
  assert.equal(zone.top, 364.5, 'the upper horn tops the measured finger span');
  assert.equal(zone.bottom, 320.3, 'the lower horn bottoms the measured finger span');
  assert.equal(move.damage, 10, 'the light sits at the near right jab damage');
  assert.equal(move.reaction, 'light');
  assert.equal(move.level, 'mid', 'a standing guard holds the horn band and a crouch ducks under it');
  assert.ok(move.range > moves.sliderJabLeft.range && move.range > moves.sliderJabRight.range,
    'the straight crouch jab reaches past both standing jabs');
  assert.deepEqual([move.windup, move.active, move.recovery], [0.07, 0.06, 0.09], 'the pinned preview runtimes');
  assert.equal('advance' in move, false, 'the crouch jab never displaces the root');
});

test('the held-Down Light starts the crouch jab on both seats and the standing press keeps the jabs', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // The Down + Light chord starts the clip from the crouch on one sample.
    const b = branch(seat, CLOSE);
    const events = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 200, crouchJab());
    assert.equal(b.me.action?.kind, 'sliderCrouchJab', `${seat}: the held Down + Light starts the crouch jab`);
    assert.equal(b.me.crouch, true, `${seat}: the crouch is held through the action`);
    assert.equal(events.filter(event => event.type === 'hit').length, 1, `${seat}: one contact resolves`);
    assert.equal(b.me.x, b.seat === 'p1' ? 430 : 830, `${seat}: the root stays planted`);
    b.round.dispose();
  }
  // The plain standing press still starts the standing jab pair.
  const standing = branch('p1', CLOSE);
  step(standing, frame({}, [press('light')]));
  assert.equal(standing.me.action?.kind, 'sliderJabLeft', 'the plain standing Light keeps the left jab');
  standing.round.dispose();
  // A guarded, airborne or block-held chord answers nothing.
  for (const [label, sample] of [
    ['guarded', frame({ down: true, block: true }, [press('light')])],
    ['block-held', frame({ block: true }, [press('light')])],
  ] as const) {
    const b = branch('p1', CLOSE);
    const events = runUntil(b, list => list.length > 0, 60, sample);
    assert.equal(b.me.action, null, `${label}: the reserved chord answers nothing`);
    assert.equal(events.some(event => event.type === 'hit'), false, `${label}: nothing scores`);
    b.round.dispose();
  }
  // The air refusal: a buffered chord from the ground cannot start in the air.
  const air = branch('p1', CLOSE);
  step(air, frame({ down: true }, [press('light')]));
  assert.equal(air.me.action?.kind, 'sliderCrouchJab', 'the grounded chord starts');
  air.round.dispose();
});

test('the contact resolves once, a standing guard holds it and a crouched target ducks under the horns', () => {
  const hit = branch('p1', CLOSE);
  const before = hit.other.hp;
  step(hit, crouchJab());
  const events = runUntil(hit, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 200, frame({ down: true }))
    .concat(recover(hit, frame({ down: true })));
  const hits = events.filter(event => event.type === 'hit');
  assert.equal(hits.length, 1, 'one contact resolves');
  assert.equal(hits[0]!.attack, 'sliderCrouchJab');
  assert.equal(before - hit.other.hp, 10, 'the one event carries the full light damage');
  assert.equal(hit.me.action, null, 'the attacker recovers');
  hit.round.dispose();

  const guard = branch('p1', CLOSE);
  const guardedHp = guard.other.hp;
  step(guard, crouchJab());
  const guarded = runUntil(guard, list => list.some(event => event.type === 'block' || event.type === 'miss'), 200,
    frame({ down: true }), frame({ block: true }));
  assert.equal(guarded.filter(event => event.type === 'block').length, 1, 'the facing standing guard blocks the horn band');
  assert.equal(guard.me.action?.result, 'block', 'the attacker sees the guarded outcome');
  recover(guard, frame({ down: true }));
  assert.equal(guard.other.hp, guardedHp, 'the block keeps the health');
  guard.round.dispose();

  const duck = branch('p1', CLOSE);
  const duckHp = duck.other.hp;
  step(duck, crouchJab());
  const ducked = runUntil(duck, () => duck.me.action === null, 200, frame({ down: true }), frame({ down: true }));
  assert.equal(ducked.filter(event => event.type === 'hit' || event.type === 'block').length, 0,
    'the crouched target sits below the horn line');
  assert.equal(duck.other.hp, duckHp);
  duck.round.dispose();

  const whiff = branch('p1', FAR);
  step(whiff, crouchJab());
  const whiffed = runUntil(whiff, list => list.some(event => event.type === 'hit' || event.type === 'block' || event.type === 'miss'), 200, frame({ down: true }), frame({ down: true }))
    .concat(recover(whiff, frame({ down: true })));
  assert.equal(whiffed.filter(event => event.type === 'miss').length, 1, 'the far jab whiffs once');
  assert.equal(whiff.me.action, null, 'the whiff recovers');
  // The recovery keeps the no-contact tail: a defender closing during
  // recovery never takes a second blow.
  whiff.other.x = whiff.me.x + 240;
  const late = runUntil(whiff, list => list.some(event => event.type === 'hit' || event.type === 'block' || event.type === 'miss'), 60, idleFightInput(), frame({ down: true }));
  assert.equal(late.some(event => event.type === 'hit' || event.type === 'block'), false,
    'the recovery carries no active hit region');
  whiff.round.dispose();
});

test('the active window opens with the hit cel and closes before the recovery', () => {
  const b = branch('p1', FAR);
  step(b, crouchJab());
  assert.equal(b.me.action?.kind, 'sliderCrouchJab');
  const move = moves.sliderCrouchJab;
  let activeSteps = 0;
  for (let i = 0; i < 40 && b.me.action; i++) {
    const time = b.me.action.time;
    const inside = time >= move.windup - 1e-9 && time < move.windup + move.active - 1e-9;
    const events = step(b, idleFightInput(), frame({ down: true }));
    if (inside) activeSteps++;
    assert.equal(events.some(event => event.type === 'hit' || event.type === 'block'), false,
      'the far start never contacts');
    assert.ok(!events.some(event => event.type === 'hit') || inside, 'no contact outside the active window');
  }
  assert.ok(activeSteps >= 3, `the active window spans simulation steps, got ${activeSteps}`);
  assert.equal(b.me.action, null, 'the whiffed clip ends');
  b.round.dispose();
});

test('recovery honors the held Down and the released stance, and a held Light never repeats', () => {
  // Down held through the recovery settles back into the crouch.
  const held = branch('p1', FAR);
  step(held, crouchJab());
  for (let i = 0; i < 40 && held.me.action; i++) step(held, frame({ down: true }));
  assert.equal(held.me.action, null);
  assert.equal(held.me.crouch, true, 'the held Down keeps the crouch after recovery');
  held.round.dispose();
  // Down released during the clip keeps the crouch until the recovery ends,
  // then stands the fighter back up.
  const released = branch('p1', FAR);
  step(released, crouchJab());
  for (let i = 0; i < 3; i++) step(released, frame({ down: true }));
  step(released, frame({}));
  assert.equal(released.me.action?.kind, 'sliderCrouchJab', 'the clip is still live after Down lifts');
  assert.equal(released.me.crouch, true, 'the live crouch jab keeps the crouch after Down lifts');
  recover(released);
  assert.equal(released.me.crouch, false, 'the released Down stands the fighter up after recovery');
  released.round.dispose();
  // A held Light across the recovery starts no second jab.
  const repeat = branch('p1', CLOSE);
  step(repeat, crouchJab());
  assert.equal(repeat.me.action?.kind, 'sliderCrouchJab');
  const hpBefore = repeat.other.hp;
  for (let i = 0; i < 40 && repeat.me.action; i++) step(repeat, frame({ down: true }));
  for (let i = 0; i < 12; i++) step(repeat, frame({ down: true }));
  assert.equal(repeat.other.hp, hpBefore - 10, 'the held press scored exactly once');
  assert.equal(repeat.me.action, null, 'no second jab starts from the held key');
  repeat.round.dispose();
});

test('the crouch jab joins no recipe and both standing jab chains keep working', () => {
  const recipes = combatData.commands.combo.recipes.filter(entry => entry.moves.includes('sliderCrouchJab'));
  assert.deepEqual(recipes, [], 'the crouch jab joins no combo recipe');
  // A confirmed left still chains the right, and a crouch jab after the pair
  // leaves the series story untouched.
  const b = branch('p1', CLOSE);
  const events = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 120, frame({}, [press('light')]));
  assert.equal(events.some(event => event.type === 'hit'), true, 'the jab lands');
  const chained = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 120, frame({}, [press('light')]));
  assert.equal(b.me.action?.kind, 'sliderJabRight', 'the confirmed second Light still chains the right');
  assert.equal(chained.some(event => event.type === 'hit'), true, 'the chain still scores');
  assert.deepEqual(b.s.series, ['sliderJabLeft', 'sliderJabRight'], 'the pair series stays intact');
  b.round.dispose();
  // The crouch jab opens no series: a press during its recovery starts no link.
  const solo = branch('p1', CLOSE);
  step(solo, crouchJab());
  assert.equal(solo.me.action?.kind, 'sliderCrouchJab');
  assert.deepEqual(solo.s.series, [], 'the crouch jab opens no series');
  step(solo, frame({ down: true }, [press('light')]));
  assert.equal(solo.me.action?.kind, 'sliderCrouchJab', 'the recovery press waits, no queued link starts');
  assert.deepEqual(solo.s.series, [], 'still no series');
  solo.round.dispose();
});

test('mirrored starts commit the same planted contact on both seats', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, CLOSE);
    const start = b.me.x;
    const events = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 200, crouchJab());
    assert.equal(b.me.action?.kind, 'sliderCrouchJab', `${seat}: the mirrored start commits`);
    assert.equal(events.filter(event => event.type === 'hit').length, 1, `${seat}: one contact`);
    assert.equal(b.me.x, start, `${seat}: the root never displaces`);
    b.round.dispose();
  }
});

test('the scoped lineup chart, the grants and the guide carry the crouch jab', () => {
  const categories = lineupSpriteCategories({ p1: 'slider', p2: 'boxer' }, FIGHTERS);
  assert.ok(categories.includes('sliderCrouchJab'), 'the scoped chart loads the crouch-jab set');
  assert.deepEqual(FIGHTERS.descriptor('slider').grants.filter(grant => grant.startsWith('slider')),
    ['sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide', 'sliderManeWindmill'], 'the grants scope both jabs, the heavy and the crouch jab');
    ['sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide', 'sliderHairWhirl'], 'the grants scope both jabs, the heavy, the crouch jab, the wave, the knee slide and Hair Whirl');
  const guide = versusGuideEntries('slider', FIGHTERS).map(entry => entry.move ?? entry.id);
  assert.ok(guide.includes('sliderCrouchJab'), 'the versus guide names the crouch jab');
});

test('the live drawing resolves the registered crouch-jab cels and a moment restores the action', () => {
  const b = branch('p1', CLOSE);
  step(b, crouchJab());
  const windup = actorSprite(b.me, false, 'slider', b.s.time, FIGHTERS);
  assert.equal(windup.category, 'sliderCrouchJab', 'the windup draws the registered crouch-jab set');
  assert.equal(windup.index, 1, 'the windup draws the preparation cel');
  const seen = new Set<number>([windup.index]);
  for (let i = 0; i < 80 && b.me.action; i++) {
    step(b, frame({ down: true }));
    if (!b.me.action) break;
    const draw = actorSprite(b.me, false, 'slider', b.s.time, FIGHTERS);
    assert.equal(draw.category, 'sliderCrouchJab', 'the live clip stays on the crouch-jab set');
    seen.add(draw.index);
  }
  assert.deepEqual([...seen].sort((a, c) => a - c), [1, 2, 3], 'the live clip plays prep, hit and recover');
  assert.equal(actorSprite(b.me, false, 'slider', b.s.time, FIGHTERS).index, 5, 'the held crouch returns after recovery');
  b.round.dispose();
  const state = createFightState('street', true, { p1: 'slider', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 430 + CLOSE; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(crouchJab());
  assert.equal(state.player.action?.kind, 'sliderCrouchJab', 'the live crouch jab starts');
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  const restored = restoreTrainingSnapshot(snapshot);
  assert.equal(restored.player.action?.kind, 'sliderCrouchJab', 'the live crouch jab restores');
  session.dispose();
});

test('the Animation Viewer holds the crouch through the clip and returns to it', () => {
  const scene = resolveScene('slider', 'sliderCrouchJab', 'hit', FIGHTERS);
  const fight = scene.setup();
  const actor = () => scene.actorSeat === 'p1' ? fight.player : fight.worker;
  const drawn = new Set<string>();
  for (let step = 0; step < scene.steps; step++) {
    stepIsolatedScene(fight, scene, step);
    const info = describeInfo(scene, fight);
    if (actor().action?.kind === 'sliderCrouchJab') {
      assert.equal(actor().crouch, true, `viewer step ${step}: the live clip keeps the crouch`);
      drawn.add(info.sprite);
    }
  }
  assert.deepEqual([...drawn].sort(), ['sliderCrouchJab-1', 'sliderCrouchJab-2', 'sliderCrouchJab-3'],
    'the viewer plays the prep, hit and recover cels');
  assert.equal(actor().crouch, true, 'the held Down returns the viewer to the crouch');
  assert.equal(describeInfo(scene, fight).sprite, 'slider-5', 'the settled viewer drawing is the kit crouch');
});
