import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, lineupSpriteCategories } from '../src/fight/fighters.ts';
import { moves, slideTravel } from '../src/fight/moves.ts';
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
import { readFileSync } from 'node:fs';

/**
 * The Slider's Underfoot knee slide (#973): grounded standing Back → Forward +
 * Lead Kick. One low contact, one airborne transfer behind the moving Slider,
 * and a fresh mirrored chord after wake-up. Named-policy selection is #974.
 */
const CLOSE = 240;
const FAR = 900;
const DAMAGE = 20;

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

function branch(seat: 'p1' | 'p2', gap = CLOSE, sliderX?: number): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'slider', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'slider', p2Controller: 'human' });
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

function recover(b: Branch, other: FightInput = frame()): FightEvent[] {
  return runUntil(b, () => b.me.action === null && b.other.reaction !== 'down' && b.other.reaction !== 'getup' && b.s.transfer === null, 480, frame(), other);
}

function backHold(me: Fight['player']): Partial<DirectionFrame> {
  return me.facing === 1 ? { left: true } : { right: true };
}
function forwardHold(me: Fight['player']): Partial<DirectionFrame> {
  return me.facing === 1 ? { right: true } : { left: true };
}

function startSlide(b: Branch): FightEvent[] {
  const events: FightEvent[] = [];
  events.push(...step(b, frame(backHold(b.me))));
  events.push(...step(b, frame()));
  events.push(...step(b, frame(forwardHold(b.me))));
  events.push(...step(b, frame(forwardHold(b.me), [press('leadKick')])));
  return events;
}

function order(b: Branch): number {
  return Math.sign(b.other.x - b.me.x);
}

test('the knee slide registers the exact clip, two scrape pads and the low knockdown tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 154, 'the Underfoot slide and its CPU start move the rules identity');
  assert.equal(spriteSets.sliderKneeSlide.count, 4, 'the registered set carries the four approved cels');
  const clip = registeredClip(SLIDER_POSE_REGISTRATION, 'sliderKneeSlide');
  assert.equal(clip.set, 'sliderKneeSlide');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2, 3], 'the clip plays drive, slide, contact, recover');
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length > 0, `cel ${binding.frame}: the measured envelope is present`);
    assert.deepEqual(boxes, combatData.geometry.sliderKneeSlide[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  const move = moves.sliderKneeSlide;
  assert.equal(move.damage, DAMAGE);
  assert.equal(move.level, 'low');
  assert.equal(move.reaction, 'down');
  assert.deepEqual(move.slide, { distance: 362, cels: [0, 1, 2, 3, 4] });
  assert.equal(move.windup, 0.15, 'the drive keeps a 150 ms pre-contact lead-in');
  assert.equal(move.active, 0.252, 'the scrape and leading-knee contact keep a short single-hit window');
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 2, 'the scrape and the leading-knee contact are the active cels');
  assert.ok(move.cels[1]!.hit.length === 1 && move.cels[2]!.hit.length === 1, 'each active cel carries the leading pad');
  assert.equal(move.cels[0]!.hit.length + move.cels[3]!.hit.length + move.cels[4]!.hit.length + move.cels[5]!.hit.length, 0, 'drive, settle and recovery stay inactive');
  assert.deepEqual(move.cels.map(cel => cel.pose), [0, 1, 2, 1, 2, 3], 'the longer glide reuses the approved slide and contact drawings');
  assert.ok(slideTravel('sliderKneeSlide', 0.65) === 362, 'declared travel ends at 650 ms');
  assert.ok(slideTravel('sliderKneeSlide', move.windup + move.active + move.recovery) === 362);
  const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-knee-slide-v2/runtime-assets.json', import.meta.url), 'utf8')) as Array<{ key: string; index: number; pads: Array<{ x: number; y: number }> }>;
  const slide = ledger.find(entry => entry.key === 'sliderKneeSlide' && entry.index === 1)!;
  const contact = ledger.find(entry => entry.key === 'sliderKneeSlide' && entry.index === 2)!;
  const recoverCel = ledger.find(entry => entry.key === 'sliderKneeSlide' && entry.index === 3)!;
  assert.equal(slide.pads.length, 2, 'the two-kneepad slide registers two distinct scrape points');
  assert.equal(contact.pads.length, 2, 'the leading-knee contact keeps both grounded pads');
  assert.equal(recoverCel.pads.length, 1, 'the planted-boot recovery lifts the scrape');
  assert.notDeepEqual(slide.pads[0], slide.pads[1]);
});

test('Back → Forward + Lead Kick starts the slide on both seats and plain Lead Kick answers the standing knee', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, CLOSE);
    startSlide(b);
    assert.equal(b.me.action?.kind, 'sliderKneeSlide', `${seat}: the mirrored chord starts Underfoot`);
    b.round.dispose();
  }
  const plain = branch('p1', CLOSE);
  step(plain, frame({}, [press('leadKick')]));
  assert.equal(plain.me.action?.kind, 'sliderKnee', 'plain Lead Kick starts the standing knee, never the Worker sweep');
  plain.round.dispose();
  const light = branch('p1', CLOSE);
  step(light, frame({}, [press('light')]));
  assert.equal(light.me.action?.kind, 'sliderJabLeft', 'plain Light keeps the standing jab');
  light.round.dispose();
  const heavy = branch('p1', CLOSE);
  step(heavy, frame({}, [press('heavy')]));
  assert.equal(heavy.me.action?.kind, 'sliderEncore', 'plain Heavy keeps the Encore');
  heavy.round.dispose();
  for (const [label, sample] of [
    ['guarded', frame({ block: true }, [press('leadKick')])],
    ['crouched', frame({ down: true }, [press('leadKick')])],
  ] as const) {
    const b = branch('p1', CLOSE);
    startSlide(b);
    // Restart a fresh branch for the refused samples: the chord itself is legal,
    // the refused press is the sample under test.
    b.round.dispose();
    const refused = branch('p1', CLOSE);
    step(refused, sample);
    assert.equal(refused.me.action, null, `${label}: the reserved press answers nothing`);
    refused.round.dispose();
  }
});

test('a clean grounded hit deals one knockdown and transfers the victim behind the Slider', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, CLOSE);
    const before = order(b);
    const hp = b.other.hp;
    startSlide(b);
    assert.equal(b.me.action?.kind, 'sliderKneeSlide');
    const events = runUntil(b, list => list.some(event => event.type === 'hit') || b.s.transfer !== null, 240);
    const hits = events.filter(event => event.type === 'hit');
    assert.equal(hits.length, 1, `${seat}: one contact resolves`);
    assert.equal(hits[0]!.attack, 'sliderKneeSlide');
    assert.equal(hp - b.other.hp, DAMAGE, `${seat}: the one event carries the full knockdown damage`);
    assert.ok(b.s.transfer, `${seat}: the clean hit starts the transfer`);
    const heading = b.me.facing;
    let crossed = false, apex = 0;
    while (b.s.transfer) {
      step(b, frame());
      apex = Math.max(apex, b.other.y);
      crossed ||= order(b) === -before;
      if (b.me.action?.kind === 'sliderKneeSlide') assert.equal(b.me.facing, heading, `${seat}: the committed slide keeps its heading`);
    }
    assert.ok(apex > 150, `${seat}: visible arc ${apex}`);
    assert.equal(crossed, true, `${seat}: the victim crosses over`);
    recover(b);
    assert.equal(order(b), -before, `${seat}: the sides stay swapped after landing`);
    assert.equal(b.me.facing, b.other.x >= b.me.x ? 1 : -1, `${seat}: the Slider faces the new side`);
    assert.equal(b.other.facing, b.me.x >= b.other.x ? 1 : -1, `${seat}: the victim faces the new side`);
    b.round.dispose();
  }
});

test('two fresh mirrored commands after wake-up exchange sides again', () => {
  const b = branch('p1', CLOSE);
  const startOrder = order(b);
  startSlide(b);
  runUntil(b, () => b.s.transfer !== null, 240);
  recover(b);
  assert.equal(order(b), -startOrder, 'the first slide swaps the sides');
  const hp = b.other.hp;
  startSlide(b);
  assert.equal(b.me.action?.kind, 'sliderKneeSlide', 'the mirrored return chord starts');
  runUntil(b, () => b.s.transfer !== null, 240);
  recover(b);
  assert.equal(order(b), startOrder, 'the return slide restores the original sides');
  assert.equal(hp - b.other.hp, DAMAGE, 'the return hit is a second single knockdown');
  b.round.dispose();
});

test('held direction rebases after the side change so a stale forward press cannot restart the slide', () => {
  const b = branch('p1', CLOSE);
  startSlide(b);
  runUntil(b, () => b.s.transfer !== null, 240);
  const heldForward = frame({ right: true });
  recover(b, frame());
  for (let i = 0; i < 8; i++) step(b, heldForward);
  step(b, frame({ right: true }, [press('leadKick')]));
  assert.notEqual(b.me.action?.kind, 'sliderKneeSlide', 'the held old-forward is now Back after the rebase');
  b.round.dispose();
});

test('low block, whiff and a pre-contact interrupt leave the sides intact', () => {
  const guard = branch('p1', CLOSE);
  const before = order(guard);
  const hp = guard.other.hp;
  startSlide(guard);
  const guarded = runUntil(guard, list => list.some(event => event.type === 'block' || event.type === 'miss'), 240,
    frame(), frame({ down: true, block: true }));
  assert.equal(guarded.filter(event => event.type === 'block').length, 1, 'the crouching guard holds the low slide');
  recover(guard, frame({ down: true, block: true }));
  assert.equal(guard.other.hp, hp);
  assert.equal(guard.s.transfer, null);
  assert.equal(order(guard), before, 'a low block keeps the sides');
  guard.round.dispose();

  const standing = branch('p1', CLOSE);
  startSlide(standing);
  const high = runUntil(standing, list => list.some(event => event.type === 'hit' || event.type === 'block' || event.type === 'miss'), 240,
    frame(), frame({ block: true }));
  assert.equal(high.some(event => event.type === 'hit'), true, 'a standing guard does not hold the low pad');
  standing.round.dispose();

  const whiff = branch('p1', FAR);
  const farOrder = order(whiff);
  startSlide(whiff);
  const missed = runUntil(whiff, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 240);
  recover(whiff);
  assert.equal(missed.some(event => event.type === 'hit'), false, 'the far slide whiffs');
  assert.equal(whiff.s.transfer, null);
  assert.equal(order(whiff), farOrder, 'a whiff keeps the sides');
  assert.ok(whiff.me.x > 430, 'the whiff still travels');
  whiff.round.dispose();

  const interrupt = branch('p1', 180);
  const interruptOrder = order(interrupt);
  startSlide(interrupt);
  assert.equal(interrupt.me.action?.kind, 'sliderKneeSlide');
  const interrupted = runUntil(interrupt, () => interrupt.me.action?.kind !== 'sliderKneeSlide' || interrupt.s.transfer !== null, 80,
    frame(), frame({}, [press('light')]));
  recover(interrupt);
  if (!interrupted.some(event => event.type === 'hit' && event.attack === 'sliderKneeSlide')) {
    assert.equal(interrupt.s.transfer, null, 'an interrupt before contact never starts the transfer');
    assert.equal(order(interrupt), interruptOrder, 'an interrupt before contact keeps the sides');
  }
  interrupt.round.dispose();
});

test('both arena edges keep the exchange inside the walls with legal separation', () => {
  for (const [sliderX, facingSeat] of [[215, 'p2'], [1385, 'p1']] as const) {
    const b = facingSeat === 'p1' ? branch('p1', 220, 1165) : branch('p2', 220, 435);
    if (facingSeat === 'p1') {
      b.me.x = 1165; b.other.x = 1385; b.me.facing = 1; b.other.facing = -1;
    } else {
      b.me.x = 435; b.other.x = 215; b.me.facing = -1; b.other.facing = 1;
    }
    const before = order(b);
    startSlide(b);
    runUntil(b, () => b.s.transfer !== null || b.me.action === null, 240);
    for (let i = 0; i < 360 && (b.s.transfer || b.me.action || b.other.reaction === 'down' || b.other.y > 0); i++) {
      step(b, frame());
      assert.ok(b.me.x >= combatData.arena.minX && b.me.x <= combatData.arena.maxX, `slider wall ${b.me.x}`);
      assert.ok(b.other.x >= combatData.arena.minX && b.other.x <= combatData.arena.maxX, `victim wall ${b.other.x}`);
    }
    recover(b);
    assert.equal(b.other.hp, b.other.maxHp - DAMAGE, `${sliderX}: the wall slide still connects`);
    assert.equal(order(b), -before, `${sliderX}: the wall exchange still swaps`);
    assert.ok(Math.abs(b.other.x - b.me.x) >= 140, `${sliderX}: landing keeps a legal gap`);
    b.round.dispose();
  }
});

test('a retry or restored moment clears or continues the transfer with the live action', () => {
  const state = createFightState('street', true, { p1: 'slider', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0; state.aiWait = 999;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 430 + CLOSE; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(frame({ left: true }));
  session.stepFrame(frame());
  session.stepFrame(frame({ right: true }));
  session.stepFrame(frame({ right: true }, [press('leadKick')]));
  assert.equal(state.player.action?.kind, 'sliderKneeSlide');
  for (let i = 0; i < 240 && !state.transfer; i++) session.stepFrame(frame());
  assert.ok(state.transfer, 'the live hit owns a transfer');
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  const restored = restoreTrainingSnapshot(snapshot);
  assert.ok(restored.transfer, 'the moment keeps the live transfer');
  assert.equal(restored.player.action?.kind, 'sliderKneeSlide');
  session.dispose();

  const live = branch('p1', CLOSE);
  startSlide(live);
  runUntil(live, () => live.s.transfer !== null, 240);
  assert.ok(live.s.transfer, 'the live PvP hit owns a transfer');
  live.round.dispose();
  const reset = createPvPRound({ p1: 'slider', p2: 'boxer', p2Controller: 'human' });
  const s = begin(reset);
  assert.equal(s.transfer, null, 'a retry or round reset starts without a leftover transfer');
  assert.equal(s.player.action, null);
  reset.dispose();
});

test('the named Slider policy declares Underfoot', () => {
  assert.equal(SLIDER_POLICY_ABILITIES.includes('sliderKneeSlide'), true);
});

test('the grants, guide, viewer and live drawing carry the knee slide', () => {
  const categories = lineupSpriteCategories({ p1: 'slider', p2: 'boxer' }, FIGHTERS);
  assert.ok(categories.includes('sliderKneeSlide'), 'the scoped chart loads the knee-slide set');
  assert.deepEqual(FIGHTERS.descriptor('slider').grants.filter(grant => grant.startsWith('slider')),
    ['sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide', 'sliderHairWhirl', 'sliderKnee', 'sliderKneeJump', 'sliderDoublePlunge', 'sliderManeWindmill']);

  const guide = versusGuideEntries('slider', FIGHTERS).map(entry => entry.move ?? entry.id);
  assert.ok(guide.includes('sliderKneeSlide'), 'the versus guide names Underfoot');

  const b = branch('p1', CLOSE);
  startSlide(b);
  const windup = actorSprite(b.me, false, 'slider', b.s.time, FIGHTERS);
  assert.equal(windup.category, 'sliderKneeSlide');
  assert.equal(windup.index, 0, 'the drive cel opens the clip');
  const seen = new Set<number>([windup.index]);
  for (let i = 0; i < 160 && b.me.action; i++) {
    step(b, frame());
    if (!b.me.action) break;
    const draw = actorSprite(b.me, false, 'slider', b.s.time, FIGHTERS);
    assert.equal(draw.category, 'sliderKneeSlide');
    seen.add(draw.index);
  }
  assert.deepEqual([...seen].sort((a, c) => a - c), [0, 1, 2, 3], 'the live clip plays drive, slide, contact and recover');
  b.round.dispose();

  const scene = resolveScene('slider', 'sliderKneeSlide', 'hit', FIGHTERS);
  const fight = scene.setup();
  const actor = () => scene.actorSeat === 'p1' ? fight.player : fight.worker;
  const drawn = new Set<string>();
  for (let stepIndex = 0; stepIndex < scene.steps; stepIndex++) {
    stepIsolatedScene(fight, scene, stepIndex);
    const info = describeInfo(scene, fight);
    if (actor().action?.kind === 'sliderKneeSlide') drawn.add(info.sprite);
  }
  assert.ok([...drawn].some(sprite => sprite.startsWith('sliderKneeSlide-')), 'the viewer plays the registered clip');
});

test('the longer lead-in and glide keep one contact, mirrored timing and the previous reach', () => {
  const dt = 1 / 120;
  const before = { startup: 0.08, firstHit: 0.08333333333333333, travelEnd: 0.53, recover: 0.83, reach: 527 };
  assert.ok(moves.sliderKneeSlide.windup > before.startup, 'the readable lead-in is longer than the 80 ms baseline');
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, CLOSE);
    const startX = b.me.x;
    startSlide(b);
    assert.equal(b.me.action?.kind, 'sliderKneeSlide');
    let firstActive: number | null = null, firstHit: number | null = null, lastTravel: number | null = null;
    let hits = 0, movedInWindup = false;
    for (let i = 0; i < 180; i++) {
      const events = step(b, frame());
      const action = b.me.action;
      if (action?.kind === 'sliderKneeSlide') {
        if (action.time < moves.sliderKneeSlide.windup && (action.slide ?? 0) > 1) movedInWindup = true;
        if (action.time + 1e-9 >= moves.sliderKneeSlide.windup && firstActive === null) firstActive = action.time;
        if ((action.slide ?? 0) >= 361.9 && lastTravel === null) lastTravel = action.time;
      }
      hits += events.filter(event => event.type === 'hit' && event.attack === 'sliderKneeSlide').length;
      if (hits && firstHit === null) firstHit = action?.time ?? firstActive;
      if (!b.me.action && i > 20) break;
    }
    recover(b);
    assert.equal(movedInWindup, true, `${seat}: the drive already travels during the lead-in`);
    assert.ok(firstActive !== null && firstActive + 1e-9 >= 0.15, `${seat}: first possible contact waits for the 150 ms lead-in`);
    assert.ok(firstHit !== null && firstHit > before.firstHit, `${seat}: the close hit lands later than the 80 ms baseline`);
    assert.equal(hits, 1, `${seat}: the longer glide still deals one contact`);
    assert.ok(lastTravel !== null && lastTravel + dt >= 0.65 && lastTravel < 0.67, `${seat}: travel ends near 650 ms`);
    assert.ok(Math.abs(b.me.x - startX) <= 362 + 1e-6, `${seat}: unconstrained travel stays inside the 362-unit budget`);
    b.round.dispose();
  }

  const reachHits = (gap: number) => {
    const b = branch('p1', gap);
    startSlide(b);
    const events = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss') || b.me.action === null, 240);
    const hit = events.some(event => event.type === 'hit' && event.attack === 'sliderKneeSlide');
    b.round.dispose();
    return hit;
  };
  assert.equal(reachHits(528), true, 'the recalibrated slide still connects at 528 px');
  assert.equal(reachHits(529), false, '529 px is just beyond the recalibrated reach');
  assert.equal(reachHits(before.reach), true, 'the previous 527 px contact still lands');
});

test('the Boxer heel-slide transfer contract stays covered', () => {
  assert.equal(moves.heelSlide.reaction, 'down');
  assert.equal('slide' in moves.heelSlide, false, 'the heel slide keeps its own travel, not the catalog slide field');
});
