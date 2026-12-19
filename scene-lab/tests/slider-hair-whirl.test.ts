import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, lineupSpriteCategories } from '../src/fight/fighters.ts';
import { moves } from '../src/fight/moves.ts';
import { directionFrame, idleInput } from '../src/fight/state.ts';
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
import { SLIDER_POLICY_ABILITIES } from '../src/fight/slider-brain.ts';
import { FightSession } from '../src/fight/session.ts';
import { createFightState } from '../src/fight/state.ts';
import { HAIR_WHIRL_BODY_GAP, HAIR_WHIRL_PULL, HAIR_WHIRL_SPIN, HAIR_WHIRL_WINDOW } from '../src/fight/hair-whirl.ts';
import { hairWhirlSprites, type SpriteManifest } from '../src/fight/sprite.ts';
import { readFileSync } from 'node:fs';

/**
 * The Slider's Hair Whirl (#975): grounded standing Forward → Back + Heavy.
 * One confirmed standing capture, a brief pull, then a finite defender spin
 * with no voluntary control. CPU selection stays #976.
 */
const CLOSE = 320;
const FAR = 900;
const DAMAGE = 15;

const neutral = (): DirectionFrame => directionFrame(idleInput());
function dir(held: Partial<DirectionFrame> = {}): InputEvent {
  return { type: 'directions', frame: { ...neutral(), ...held } };
}
function frame(held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput {
  return { held: { ...neutral(), ...held }, events: [dir(held), ...events], jump: false, dodge: false };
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

function branch(seat: 'p1' | 'p2', gap = CLOSE, defender: 'boxer' | 'worker' = 'boxer', sliderX?: number): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'slider', p2: defender, p2Controller: 'human' }
    : { p1: defender, p2: 'slider', p2Controller: 'human' });
  const s = begin(round);
  if (seat === 'p1') {
    const x = sliderX ?? 430;
    s.player.x = x; s.player.facing = 1;
    s.worker.x = x + gap; s.worker.facing = -1;
  } else {
    const x = sliderX ?? 830;
    s.worker.x = x; s.worker.facing = -1;
    s.player.x = x - gap; s.player.facing = 1;
  }
  return { round, s, me: seat === 'p1' ? s.player : s.worker, other: seat === 'p1' ? s.worker : s.player, seat };
}

function step(b: Branch, sample: FightInput, other: FightInput = frame()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

function runUntil(b: Branch, until: (events: FightEvent[]) => boolean, limit = 360, sample: FightInput = frame(), other: FightInput = frame()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < limit && !until(events); i++) events.push(...step(b, sample, other));
  return events;
}

function backHold(me: Fight['player']): Partial<DirectionFrame> {
  return me.facing === 1 ? { left: true } : { right: true };
}
function forwardHold(me: Fight['player']): Partial<DirectionFrame> {
  return me.facing === 1 ? { right: true } : { left: true };
}

function startWhirl(b: Branch): FightEvent[] {
  const events: FightEvent[] = [];
  events.push(...step(b, frame(forwardHold(b.me))));
  events.push(...step(b, frame()));
  events.push(...step(b, frame(backHold(b.me))));
  events.push(...step(b, frame(backHold(b.me), [press('heavy')])));
  return events;
}

function order(b: Branch): number {
  return Math.sign(b.other.x - b.me.x);
}

function waitGrab(b: Branch): FightEvent[] {
  return runUntil(b, () => b.s.hairWhirl.live !== null || b.me.action === null, 240);
}

function waitSpinEnd(b: Branch, other: FightInput = frame()): void {
  runUntil(b, () => b.s.hairWhirl.live === null && b.other.hairWhirlSpin === 0 && b.other.stun <= 0, 360, frame(), other);
}

test('the Hair Whirl registers the exact clip, lock hit and standing capture tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 109, 'Hair Whirl moves the rules identity');
  assert.equal(spriteSets.sliderHairWhirl.count, 4, 'the registered set carries the four approved cels');
  assert.equal(spriteSets.sliderHairWhirlHair.count, 2, 'the distal lock and closing curl stay separate layers');
  assert.equal(spriteSets.sliderHairWhirlSpin.count, 2, 'the Boxer spin keeps the approved front and back cels');
  const clip = registeredClip(SLIDER_POSE_REGISTRATION, 'sliderHairWhirl');
  assert.equal(clip.set, 'sliderHairWhirl');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2, 3], 'the clip plays idle, reach, pull, recover');
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length > 0, `cel ${binding.frame}: the measured envelope is present`);
    assert.deepEqual(boxes, combatData.geometry.sliderHairWhirl[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  const move = moves.sliderHairWhirl;
  assert.equal(move.damage, DAMAGE);
  assert.equal(move.level, 'mid');
  assert.equal(move.reaction, 'heavy');
  assert.equal(move.push, 0);
  assert.equal(move.hitstun, HAIR_WHIRL_WINDOW);
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'one active cel carries the lock');
  assert.equal(move.cels[2]!.hit.length, 1, 'the active cel carries the one lock box');
  assert.equal(move.cels[0]!.hit.length + move.cels[1]!.hit.length + move.cels[3]!.hit.length + move.cels[4]!.hit.length, 0,
    'windup and recovery stay inactive');
  const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-hair-whirl-v1/runtime-assets.json', import.meta.url), 'utf8')) as Array<{ key: string; index: number }>;
  assert.equal(ledger.filter(entry => entry.key === 'sliderHairWhirl').length, 4);
  assert.equal(ledger.filter(entry => entry.key === 'sliderHairWhirlHair').length, 2);
  assert.equal(ledger.filter(entry => entry.key === 'sliderHairWhirlSpin').length, 2);
});

test('Forward → Back + Heavy starts Hair Whirl on both seats and plain Heavy keeps the Encore', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, CLOSE);
    startWhirl(b);
    assert.equal(b.me.action?.kind, 'sliderHairWhirl', `${seat}: the mirrored chord starts Hair Whirl`);
    b.round.dispose();
  }
  const plain = branch('p1', CLOSE);
  step(plain, frame({}, [press('heavy')]));
  assert.equal(plain.me.action?.kind, 'sliderEncore', 'plain Heavy keeps the Encore');
  plain.round.dispose();
  const light = branch('p1', CLOSE);
  step(light, frame({}, [press('light')]));
  assert.equal(light.me.action?.kind, 'sliderJabLeft', 'plain Light keeps the standing jab');
  light.round.dispose();
  for (const [label, sample] of [
    ['guarded', frame({ block: true }, [press('heavy')])],
    ['crouched', frame({ down: true }, [press('heavy')])],
  ] as const) {
    const refused = branch('p1', CLOSE);
    step(refused, sample);
    assert.equal(refused.me.action, null, `${label}: the reserved press answers nothing`);
    refused.round.dispose();
  }
});

test('an expired Forward → Back chord does not start Hair Whirl', () => {
  const b = branch('p1', CLOSE);
  step(b, frame(forwardHold(b.me)));
  step(b, frame());
  step(b, frame(backHold(b.me)));
  for (let i = 0; i < 40; i++) step(b, frame(backHold(b.me)));
  step(b, frame(backHold(b.me), [press('heavy')]));
  assert.notEqual(b.me.action?.kind, 'sliderHairWhirl', 'the expired chord never starts the grab');
  b.round.dispose();
});

test('a clean standing hit deals one damage, pulls, then spins without extra hits', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, CLOSE);
    const before = order(b);
    const hp = b.other.hp;
    const startGap = Math.abs(b.other.x - b.me.x);
    startWhirl(b);
    assert.equal(b.me.action?.kind, 'sliderHairWhirl');
    const events = waitGrab(b);
    const hits = events.filter(event => event.type === 'hit');
    assert.equal(hits.length, 1, `${seat}: one contact resolves`);
    assert.equal(hits[0]!.attack, 'sliderHairWhirl');
    assert.equal(hp - b.other.hp, DAMAGE, `${seat}: the one event carries the grab damage`);
    assert.ok(b.s.hairWhirl.live, `${seat}: the clean hit starts the grab`);
    assert.equal(b.s.hairWhirl.live?.phase, 'pull');
    const pulledFrom = b.other.x;
    runUntil(b, () => b.s.hairWhirl.live?.phase === 'spin', 80);
    assert.equal(b.s.hairWhirl.live?.phase, 'spin', `${seat}: the pull yields to the spin`);
    assert.ok(Math.abs(b.other.x - b.me.x) < startGap, `${seat}: the yank closes the gap`);
    assert.ok(Math.abs(b.other.x - pulledFrom) <= 42 + 1, `${seat}: the pull stays bounded`);
    assert.ok(Math.abs(b.other.x - b.me.x) + 1e-6 >= HAIR_WHIRL_BODY_GAP, `${seat}: the bodies keep a legal gap`);
    const spinHp = b.other.hp;
    const extra = runUntil(b, () => b.s.hairWhirl.live === null, 240);
    assert.equal(extra.filter(event => event.type === 'hit').length, 0, `${seat}: the spin causes no extra hits`);
    assert.equal(b.other.hp, spinHp, `${seat}: spin HP stays at the one grab result`);
    waitSpinEnd(b);
    assert.equal(b.other.reaction, null, `${seat}: control returns as the spin ends`);
    assert.equal(b.other.stun, 0);
    assert.equal(order(b), before, `${seat}: the two fighters keep their sides`);
    b.round.dispose();
  }
});

test('a Worker defender takes the same grab and keeps its own appearance fallback', () => {
  const b = branch('p1', CLOSE, 'worker');
  startWhirl(b);
  waitGrab(b);
  assert.ok(b.s.hairWhirl.live, 'the Worker is a legal standing capture');
  runUntil(b, () => b.other.hairWhirlSpin > 0, 80);
  assert.ok(b.other.hairWhirlSpin > 0, 'the Worker enters the grounded spin');
  const draw = actorSprite(b.other, true, 'worker', b.s.time, FIGHTERS);
  assert.notEqual(draw.category, 'sliderHairWhirlSpin', 'the Worker keeps its own art instead of the Boxer spin cels');
  waitSpinEnd(b);
  b.round.dispose();
});

test('standing guard, crouch, whiff and a pre-contact interrupt produce no grab or spin', () => {
  const guard = branch('p1', CLOSE);
  const hp = guard.other.hp;
  startWhirl(guard);
  const guarded = runUntil(guard, list => list.some(event => event.type === 'block' || event.type === 'miss' || event.type === 'hit'), 240,
    frame(), frame({ block: true }));
  assert.equal(guarded.some(event => event.type === 'block'), true, 'a standing guard holds the mid lock');
  assert.equal(guard.s.hairWhirl.live, null, 'a guarded lock never starts the grab');
  assert.equal(guard.other.hp, hp);
  guard.round.dispose();

  const crouch = branch('p1', CLOSE);
  startWhirl(crouch);
  const ducked = runUntil(crouch, list => list.some(event => event.type === 'hit' || event.type === 'miss' || event.type === 'block'), 240,
    frame(), frame({ down: true }));
  assert.equal(ducked.some(event => event.type === 'hit'), false, 'a crouching target stays under the lock');
  assert.equal(crouch.s.hairWhirl.live, null);
  crouch.round.dispose();

  const whiff = branch('p1', FAR);
  startWhirl(whiff);
  const missed = runUntil(whiff, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 240);
  assert.equal(missed.some(event => event.type === 'hit'), false, 'the far lock whiffs');
  assert.equal(whiff.s.hairWhirl.live, null);
  whiff.round.dispose();

  const interrupt = branch('p1', 180);
  startWhirl(interrupt);
  assert.equal(interrupt.me.action?.kind, 'sliderHairWhirl');
  const interrupted = runUntil(interrupt, () => interrupt.me.action?.kind !== 'sliderHairWhirl' || interrupt.s.hairWhirl.live !== null, 40,
    frame(), frame({}, [press('light')]));
  if (!interrupted.some(event => event.type === 'hit' && event.attack === 'sliderHairWhirl')) {
    assert.equal(interrupt.s.hairWhirl.live, null, 'an interrupt before contact never starts the grab');
  }
  interrupt.round.dispose();
});

test('the spinning defender cannot attack, move or guard, and stale buffers do not fire on release', () => {
  const b = branch('p1', CLOSE);
  startWhirl(b);
  waitGrab(b);
  runUntil(b, () => b.s.hairWhirl.live?.phase === 'spin', 80);
  assert.equal(b.s.hairWhirl.live?.phase, 'spin');
  const held = frame({ right: true, block: true }, [press('light')]);
  for (let i = 0; i < 20; i++) step(b, frame(), held);
  assert.equal(b.other.action, null, 'an attack request is refused while spinning');
  assert.equal(b.other.blocking, false, 'a guard request is refused while spinning');
  const spinX = b.other.x;
  step(b, frame(), frame({ right: true }));
  assert.equal(b.other.x, spinX, 'a walk request is refused while spinning');
  waitSpinEnd(b, held);
  step(b, frame());
  assert.equal(b.other.action, null, 'the stale buffered Light does not fire on release');
  step(b, frame(), frame({}, [press('light')]));
  const released = b.other.action as Fight['player']['action'];
  assert.equal(released?.kind, 'jab', 'a new Light after release starts the ordinary jab');
  b.round.dispose();
});

test('a re-grab waits for a genuine defender turn, and both seats honor the same window', () => {
  const b = branch('p1', CLOSE);
  startWhirl(b);
  waitGrab(b);
  const hp = b.other.hp;
  runUntil(b, () => b.me.action === null, 240);
  startWhirl(b);
  if (b.me.action?.kind === 'sliderHairWhirl') {
    runUntil(b, () => b.me.action === null, 240);
  }
  assert.equal(b.other.hp, hp, 'a repeat grab before the defender turn does not land a second capture');
  waitSpinEnd(b);
  runUntil(b, () => b.me.action === null && b.other.reaction === null && b.other.stun <= 0, 240);
  step(b, frame());
  b.me.x = 430; b.other.x = 430 + CLOSE; b.me.facing = 1; b.other.facing = -1;
  const after = b.other.hp;
  startWhirl(b);
  waitGrab(b);
  assert.ok(b.s.hairWhirl.live, 'a fresh chord after the defender turn can grab again');
  assert.equal(after - b.other.hp, DAMAGE);
  b.round.dispose();

  const mirrored = branch('p2', CLOSE);
  startWhirl(mirrored);
  waitGrab(mirrored);
  assert.ok(mirrored.s.hairWhirl.live, 'the p2 Slider starts the same grab');
  waitSpinEnd(mirrored);
  mirrored.round.dispose();
});

test('KO, retry and a restored moment clear or continue the grab with the live clocks', () => {
  const ko = branch('p1', CLOSE);
  ko.other.hp = 10;
  startWhirl(ko);
  runUntil(ko, () => ko.other.hp <= 0 || ko.s.phase !== 'fighting', 240);
  assert.ok(ko.other.hp <= 0, 'the grab damage can finish a low-HP defender');
  assert.equal(ko.s.hairWhirl.live, null, 'KO clears the live grab');
  ko.round.dispose();

  const state = createFightState('street', true, { p1: 'slider', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0; state.aiWait = 999;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 430 + CLOSE; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(frame({ right: true }));
  session.stepFrame(frame());
  session.stepFrame(frame({ left: true }));
  session.stepFrame(frame({ left: true }, [press('heavy')]));
  assert.equal(state.player.action?.kind, 'sliderHairWhirl');
  for (let i = 0; i < 240 && !state.hairWhirl.live; i++) session.stepFrame(frame());
  assert.ok(state.hairWhirl.live, 'the live hit owns a grab');
  const remaining = state.worker.stun;
  session.pause();
  const pausedTime = state.hairWhirl.live!.time;
  session.stepFrame(frame());
  assert.equal(state.hairWhirl.live!.time, pausedTime, 'pause freezes the grab clock');
  session.resume();
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  const restored = restoreTrainingSnapshot(snapshot);
  assert.ok(restored.hairWhirl.live, 'the moment keeps the live grab');
  assert.equal(restored.hairWhirl.live?.phase, state.hairWhirl.live?.phase);
  assert.equal(restored.worker.stun, remaining);
  const restoredSession = new FightSession('street', true, restored, undefined, undefined, FIGHTERS);
  const restoredTime = restored.hairWhirl.live!.time;
  for (let i = 0; i < 24 && restored.hitstop > 0; i++) restoredSession.stepFrame(frame());
  restoredSession.stepFrame(frame());
  assert.ok((restored.hairWhirl.live?.time ?? 0) > restoredTime || restored.hairWhirl.live === null,
    'the restored grab resumes its remaining window');
  session.dispose();
  restoredSession.dispose();

  const live = branch('p1', CLOSE);
  startWhirl(live);
  waitGrab(live);
  assert.ok(live.s.hairWhirl.live, 'the live PvP hit owns a grab');
  live.round.dispose();
  const reset = createPvPRound({ p1: 'slider', p2: 'boxer', p2Controller: 'human' });
  const s = begin(reset);
  assert.equal(s.hairWhirl.live, null, 'a retry or round reset starts without a leftover grab');
  assert.equal(s.player.hairWhirlSpin, 0);
  reset.dispose();
});

test('the named Slider policy does not select Hair Whirl', () => {
  assert.equal(SLIDER_POLICY_ABILITIES.includes('sliderHairWhirl'), false);
  const round = createPvPRound({ p1: 'boxer', p2: 'slider', p2Controller: 'ai' });
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
  assert.equal(s.phase, 'fighting');
  s.player.x = 430; s.player.facing = 1;
  s.worker.x = 430 + CLOSE; s.worker.facing = -1;
  let started = false;
  for (let i = 0; i < 480; i++) {
    round.stepCpuRound(idleFightInput());
    started ||= s.worker.action?.kind === 'sliderHairWhirl';
    s.player.hp = s.player.maxHp;
  }
  assert.equal(started, false, 'the production Slider policy never starts Hair Whirl');
  round.dispose();
});

test('the grants, guide, viewer and live drawing carry Hair Whirl', () => {
  const categories = lineupSpriteCategories({ p1: 'slider', p2: 'boxer' }, FIGHTERS);
  assert.ok(categories.includes('sliderHairWhirl'), 'the scoped chart loads the Hair Whirl set');
  assert.ok(categories.includes('sliderHairWhirlHair'), 'the scoped chart loads the distal lock layers');
  assert.ok(categories.includes('sliderHairWhirlSpin'), 'the Boxer lineup loads the approved spin cels');
  assert.deepEqual(FIGHTERS.descriptor('slider').grants.filter(grant => grant.startsWith('slider')),
    ['sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide', 'sliderHairWhirl', 'sliderKnee']);
  const guide = versusGuideEntries('slider', FIGHTERS).map(entry => entry.move ?? entry.id);
  assert.ok(guide.includes('sliderHairWhirl'), 'the versus guide names Hair Whirl');

  const b = branch('p1', CLOSE);
  startWhirl(b);
  const windup = actorSprite(b.me, false, 'slider', b.s.time, FIGHTERS);
  assert.equal(windup.category, 'sliderHairWhirl');
  const seen = new Set<number>([windup.index]);
  waitGrab(b);
  const hairManifest = JSON.parse(readFileSync(new URL('../public/art/fight/manifest.json', import.meta.url), 'utf8')) as SpriteManifest;
  assert.ok(b.s.hairWhirl.live, 'the grab is live for the lock drawing');
  const hair = hairWhirlSprites(b.s, hairManifest);
  assert.ok(hair.length >= 1, 'the distal lock draws while the grab is live');
  for (let i = 0; i < 160 && b.me.action; i++) {
    step(b, frame());
    if (!b.me.action) break;
    const draw = actorSprite(b.me, false, 'slider', b.s.time, FIGHTERS);
    assert.equal(draw.category, 'sliderHairWhirl');
    seen.add(draw.index);
  }
  assert.ok(seen.has(0) && seen.has(1), 'the live clip plays the idle and reach cels');
  if (b.s.hairWhirl.live) {
    runUntil(b, () => b.other.hairWhirlSpin > 0, 80);
    const spin = actorSprite(b.other, false, 'boxer', b.s.time, FIGHTERS);
    assert.equal(spin.category, 'sliderHairWhirlSpin', 'the Boxer defender draws the approved spin cels');
  }
  b.round.dispose();

  const scene = resolveScene('slider', 'sliderHairWhirl', 'hit', FIGHTERS);
  const fight = scene.setup();
  const actor = () => scene.actorSeat === 'p1' ? fight.player : fight.worker;
  const drawn = new Set<string>();
  for (let stepIndex = 0; stepIndex < scene.steps; stepIndex++) {
    stepIsolatedScene(fight, scene, stepIndex);
    const info = describeInfo(scene, fight);
    if (actor().action?.kind === 'sliderHairWhirl') drawn.add(info.sprite);
  }
  assert.ok([...drawn].some(sprite => sprite.startsWith('sliderHairWhirl-')), 'the viewer plays the registered clip');
});

test('the Hair Whirl pull and spin clocks stay the authored window', () => {
  assert.equal(HAIR_WHIRL_PULL, 0.18);
  assert.equal(HAIR_WHIRL_SPIN, 0.92);
  assert.equal(HAIR_WHIRL_WINDOW, 1.1);
});
