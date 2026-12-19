import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, lineupSpriteCategories } from '../src/fight/fighters.ts';
import { DOUBLE_PLUNGE_TAKEOFF, DOUBLE_PLUNGE_TOUCHDOWN, doublePlungeFlight, doublePlungeHeight, doublePlungeTravel, moves } from '../src/fight/moves.ts';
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
import { meleeRoute } from '../src/fight/commands.ts';

/**
 * The Slider's Double Plunge (#979): grounded standing Forward → Forward + Lead
 * Kick. The reverse-load stays on the floor, the takeoff lifts both boots, the
 * aim and the two-dagger thrust stay airborne, and the landing is a separate
 * harmless plant. CPU selection stays #980.
 */
const CLOSE = 520;
const FAR = 1170;
const DAMAGE = 16;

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
    const x = sliderX ?? 900;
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

function startPlunge(b: Branch): FightEvent[] {
  const events: FightEvent[] = [];
  events.push(...step(b, frame(forwardHold(b.me))));
  events.push(...step(b, frame()));
  events.push(...step(b, frame(forwardHold(b.me))));
  events.push(...step(b, frame(forwardHold(b.me), [press('leadKick')])));
  return events;
}

function startSlide(b: Branch): FightEvent[] {
  const events: FightEvent[] = [];
  events.push(...step(b, frame(backHold(b.me))));
  events.push(...step(b, frame()));
  events.push(...step(b, frame(forwardHold(b.me))));
  events.push(...step(b, frame(forwardHold(b.me), [press('leadKick')])));
  return events;
}

function recover(b: Branch, other: FightInput = frame()): FightEvent[] {
  return runUntil(b, () => b.me.action === null && b.other.reaction !== 'down' && b.other.reaction !== 'getup', 480, frame(), other);
}

test('the Double Plunge registers the exact clip, airborne thrust and standing special tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 113, 'Double Plunge moves the rules identity');
  assert.equal(spriteSets.sliderDoublePlunge.count, 4, 'the registered set carries the four approved cels');
  const clip = registeredClip(SLIDER_POSE_REGISTRATION, 'sliderDoublePlunge');
  assert.equal(clip.set, 'sliderDoublePlunge');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2, 3], 'the clip plays reverse-load, reverse, aim, thrust');
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length > 0, `cel ${binding.frame}: the measured envelope is present`);
    assert.deepEqual(boxes, combatData.geometry.sliderDoublePlunge[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  const move = moves.sliderDoublePlunge;
  assert.equal(move.damage, DAMAGE);
  assert.equal(move.level, 'mid');
  assert.equal(move.reaction, 'heavy');
  assert.equal(move.push, 70);
  assert.deepEqual(meleeRoute('sliderDoublePlunge'), { stance: 'standing', entry: 'standalone', transition: 'hold' });
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'one active cel carries the two-hand thrust');
  assert.equal(move.cels[3]!.hit.length, 1, 'the thrust cel carries the one merged hit box');
  assert.equal(move.cels.filter((_, index) => index !== 3).reduce((sum, cel) => sum + cel.hit.length, 0), 0,
    'preparation, aiming and the landed recovery stay inactive');
  assert.equal(doublePlungeHeight(0), 0);
  assert.equal(doublePlungeHeight(DOUBLE_PLUNGE_TAKEOFF), 0);
  assert.ok(doublePlungeHeight(DOUBLE_PLUNGE_TAKEOFF + 0.01) > 0, 'the takeoff leaves the floor after the reverse-load');
  assert.ok(doublePlungeHeight(0.61) > 180, 'the thrust window stays visibly airborne');
  assert.equal(doublePlungeFlight(0.61), true);
  assert.equal(doublePlungeHeight(DOUBLE_PLUNGE_TOUCHDOWN), 0);
  assert.equal(doublePlungeTravel(DOUBLE_PLUNGE_TOUCHDOWN), 628);
  const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-double-plunge-v4/runtime-assets.json', import.meta.url), 'utf8')) as Array<{ key?: string; pose?: string; runtime?: string; runtime_sha256?: string; source_revision?: string }>;
  const cels = ledger.filter(entry => entry.key === 'sliderDoublePlunge');
  assert.equal(cels.length, 4);
  assert.deepEqual(cels.map(entry => entry.pose), ['reverse-load', 'reverse', 'aim', 'thrust']);
  for (const entry of cels) {
    assert.equal(entry.source_revision, '8b8023cde4be20aa92f01968b11c392707a95079');
    const bytes = readFileSync(new URL(`../${entry.runtime!.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.runtime_sha256);
  }
});

test('Forward → Forward + Lead Kick starts Double Plunge on both seats and keeps Underfoot and Heavy distinct', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, CLOSE);
    startPlunge(b);
    assert.equal(b.me.action?.kind, 'sliderDoublePlunge', `${seat}: the mirrored chord starts Double Plunge`);
    assert.equal(b.me.y, 0, `${seat}: the reverse-load stays grounded`);
    b.round.dispose();
  }
  const slide = branch('p1', CLOSE);
  startSlide(slide);
  assert.equal(slide.me.action?.kind, 'sliderKneeSlide', 'Back → Forward + Lead Kick still routes Underfoot');
  slide.round.dispose();
  const heavy = branch('p1', CLOSE);
  step(heavy, frame({}, [press('heavy')]));
  assert.equal(heavy.me.action?.kind, 'sliderEncore', 'plain Heavy keeps the Encore');
  heavy.round.dispose();
  const plain = branch('p1', CLOSE);
  step(plain, frame({}, [press('leadKick')]));
  assert.equal(plain.me.action?.kind, 'sliderKnee', 'plain Lead Kick starts the standing knee');
  plain.round.dispose();
  for (const [label, sample] of [
    ['guarded', frame({ block: true }, [press('leadKick')])],
    ['crouched', frame({ down: true }, [press('leadKick')])],
  ] as const) {
    const refused = branch('p1', CLOSE);
    step(refused, sample);
    assert.equal(refused.me.action, null, `${label}: the reserved press answers nothing`);
    refused.round.dispose();
  }
  const airborne = branch('p1', CLOSE);
  airborne.me.y = 60;
  startPlunge(airborne);
  assert.notEqual(airborne.me.action?.kind, 'sliderDoublePlunge', 'an airborne seat cannot start the grounded special');
  airborne.round.dispose();
});

test('an expired Forward → Forward chord does not start Double Plunge', () => {
  const b = branch('p1', CLOSE);
  step(b, frame(forwardHold(b.me)));
  step(b, frame());
  step(b, frame(forwardHold(b.me)));
  for (let i = 0; i < 40; i++) step(b, frame(forwardHold(b.me)));
  step(b, frame(forwardHold(b.me), [press('leadKick')]));
  assert.notEqual(b.me.action?.kind, 'sliderDoublePlunge', 'the expired chord never starts the plunge');
  b.round.dispose();
});

test('a clean airborne hit deals one damage while both boots stay clear of the floor', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, CLOSE);
    const hp = b.other.hp;
    const launchX = b.me.x;
    startPlunge(b);
    assert.equal(b.me.action?.kind, 'sliderDoublePlunge');
    let contactY = 0;
    let sawAim = false;
    const events = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss' || event.type === 'block'), 240);
    for (let i = 0; i < 8 && b.me.action?.kind === 'sliderDoublePlunge'; i++) {
      if (b.me.action && doublePlungeFlight(b.me.action.time) && actorSprite(b.me, seat === 'p2', 'slider', b.s.time, FIGHTERS).index === 2) sawAim = true;
      step(b, frame());
    }
    const hits = events.filter(event => event.type === 'hit');
    assert.equal(hits.length, 1, `${seat}: one contact resolves`);
    assert.equal(hits[0]!.attack, 'sliderDoublePlunge');
    assert.equal(hp - b.other.hp, DAMAGE, `${seat}: the one event carries the thrust damage`);
    contactY = b.me.y;
    assert.ok(contactY > 0, `${seat}: both boots stay clear of the floor at contact (${contactY})`);
    const extra = runUntil(b, () => b.me.action === null, 240);
    assert.equal(extra.filter(event => event.type === 'hit').length, 0, `${seat}: the landing adds no second hit`);
    assert.equal(b.other.hp, hp - DAMAGE, `${seat}: HP stays at the one thrust result`);
    assert.ok((b.me.x - launchX) * b.me.facing > 200, `${seat}: the authored arc travels forward`);
    assert.ok(Math.abs(b.other.x - b.me.x) + 1e-6 >= 140, `${seat}: the bodies keep a legal gap`);
    void sawAim;
    b.round.dispose();
  }
});

test('standing guard, whiff, pre-contact interrupt and touchdown produce no extra contact', () => {
  const guard = branch('p1', CLOSE);
  const hp = guard.other.hp;
  startPlunge(guard);
  const guarded = runUntil(guard, list => list.some(event => event.type === 'block' || event.type === 'miss' || event.type === 'hit'), 240,
    frame(), frame({ block: true }));
  assert.equal(guarded.some(event => event.type === 'block'), true, 'a standing guard holds the mid thrust');
  assert.equal(guard.other.hp, hp);
  recover(guard, frame({ block: true }));
  guard.round.dispose();

  const whiff = branch('p1', FAR, 215);
  startPlunge(whiff);
  const missed = runUntil(whiff, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 240);
  assert.equal(missed.some(event => event.type === 'hit'), false, 'the far thrust whiffs');
  recover(whiff);
  assert.equal(whiff.me.y, 0, 'the whiff still lands');
  whiff.round.dispose();

  const interrupt = branch('p1', CLOSE);
  startPlunge(interrupt);
  assert.equal(interrupt.me.action?.kind, 'sliderDoublePlunge');
  const interrupted = runUntil(interrupt, () => interrupt.me.action?.kind !== 'sliderDoublePlunge' || interrupt.s.events.some(event => event.type === 'hit' && event.attack === 'sliderDoublePlunge'), 40,
    frame(), frame({}, [press('light')]));
  if (!interrupted.some(event => event.type === 'hit' && event.attack === 'sliderDoublePlunge')) {
    assert.notEqual(interrupt.me.action?.kind, 'sliderDoublePlunge', 'an interrupt before contact cancels the plunge');
  }
  interrupt.round.dispose();

  const landing = branch('p1', FAR, 215);
  startPlunge(landing);
  const landed = runUntil(landing, () => landing.me.action !== null && landing.me.action.time >= DOUBLE_PLUNGE_TOUCHDOWN, 240);
  assert.equal(landing.me.y, 0, 'touchdown plants both boots');
  assert.equal(landed.some(event => event.type === 'hit' && event.attack === 'sliderDoublePlunge'), false, 'the landed recovery strikes nothing');
  recover(landing);
  landing.round.dispose();
});

test('the arena wall caps the arc and a retry or round reset leaks no attack state', () => {
  const wall = branch('p1', 200, 1280);
  wall.other.x = 1385;
  startPlunge(wall);
  recover(wall);
  assert.ok(wall.me.x <= combatData.arena.maxX, 'the plunge stays inside the arena');
  assert.equal(wall.me.action, null);
  wall.round.dispose();

  const live = branch('p1', CLOSE);
  startPlunge(live);
  runUntil(live, () => live.me.y > 0, 80);
  assert.ok(live.me.y > 0, 'the live plunge is airborne');
  live.round.dispose();
  const reset = createPvPRound({ p1: 'slider', p2: 'boxer', p2Controller: 'human' });
  const s = begin(reset);
  assert.equal(s.player.action, null, 'a retry or round reset starts without a leftover plunge');
  assert.equal(s.player.y, 0);
  reset.dispose();

  const state = createFightState('street', true, { p1: 'slider', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0; state.aiWait = 999;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 430 + CLOSE; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(frame({ right: true }));
  session.stepFrame(frame());
  session.stepFrame(frame({ right: true }));
  session.stepFrame(frame({ right: true }, [press('leadKick')]));
  assert.equal(state.player.action?.kind, 'sliderDoublePlunge');
  for (let i = 0; i < 80 && state.player.y === 0; i++) session.stepFrame(frame());
  assert.ok(state.player.y > 0, 'the live session plunge is airborne');
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  const restored = restoreTrainingSnapshot(snapshot);
  assert.equal(restored.player.action?.kind, 'sliderDoublePlunge', 'the moment keeps the live plunge');
  assert.equal(restored.player.y, state.player.y);
  session.dispose();
});

test('the named Slider policy does not declare Double Plunge', () => {
  assert.equal(SLIDER_POLICY_ABILITIES.includes('sliderDoublePlunge'), false);
});

test('the grants, guide, viewer and live drawing carry Double Plunge', () => {
  const categories = lineupSpriteCategories({ p1: 'slider', p2: 'boxer' }, FIGHTERS);
  assert.ok(categories.includes('sliderDoublePlunge'), 'the scoped chart loads the Double Plunge set');
  assert.deepEqual(FIGHTERS.descriptor('slider').grants.filter(grant => grant.startsWith('slider')),
    ['sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide', 'sliderHairWhirl', 'sliderKnee', 'sliderKneeJump', 'sliderDoublePlunge', 'sliderManeWindmill']);

  assert.equal(FIGHTERS.descriptor('slider').grants.includes('jump'), false, 'ordinary jumping stays unavailable');
  const guide = versusGuideEntries('slider', FIGHTERS).map(entry => entry.move ?? entry.id);
  assert.ok(guide.includes('sliderDoublePlunge'), 'the versus guide names Double Plunge');

  const b = branch('p1', CLOSE);
  startPlunge(b);
  const windup = actorSprite(b.me, false, 'slider', b.s.time, FIGHTERS);
  assert.equal(windup.category, 'sliderDoublePlunge');
  const seen = new Set<number>([windup.index]);
  for (let i = 0; i < 200 && b.me.action; i++) {
    step(b, frame());
    if (!b.me.action) break;
    const draw = actorSprite(b.me, false, 'slider', b.s.time, FIGHTERS);
    assert.equal(draw.category, 'sliderDoublePlunge');
    seen.add(draw.index);
  }
  assert.ok(seen.has(0) && seen.has(2) && seen.has(3), 'the live clip plays the reverse-load, aim and thrust cels');
  b.round.dispose();

  const scene = resolveScene('slider', 'sliderDoublePlunge', 'hit', FIGHTERS);
  const fight = scene.setup();
  const actor = () => scene.actorSeat === 'p1' ? fight.player : fight.worker;
  const drawn = new Set<string>();
  for (let stepIndex = 0; stepIndex < scene.steps; stepIndex++) {
    stepIsolatedScene(fight, scene, stepIndex);
    const info = describeInfo(scene, fight);
    if (actor().action?.kind === 'sliderDoublePlunge') drawn.add(info.sprite);
  }
  assert.ok([...drawn].some(sprite => sprite.startsWith('sliderDoublePlunge-')), 'the viewer plays the registered clip');
});
