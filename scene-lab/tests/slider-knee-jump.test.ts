import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, lineupSpriteCategories, defineFighterRegistry, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { moves, kneeJumpPlan } from '../src/fight/moves.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { stepFight } from '../src/fight/model.ts';
import { FightSession } from '../src/fight/session.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { serializeTrainingSnapshot, parseTrainingSnapshot, restoreTrainingSnapshot } from '../src/fight/snapshot.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { actorSprite } from '../src/fight/boxer-animation.ts';
import { registeredClip, SLIDER_POSE_REGISTRATION, poseContactBoxes } from '../src/fight/pose-registration.ts';
import { spriteSets } from '../src/fight/sprite-sets.ts';
import { resolveScene, describeInfo } from '../src/animation-viewer/scenarios.ts';
import { stepIsolatedScene } from '../src/fight/scene-preview.ts';
import { SLIDER_POLICY_PATHS, SLIDER_POLICY_ABILITIES, SLIDER_JUMP_CONTACT_GAP } from '../src/fight/slider-brain.ts';
import { policyPaths, policyAbilities } from '../src/fight/cpu-policy.ts';
import { versusGuideEntries } from '../src/game/versus-guide.ts';

/**
 * The Slider's jumping knee normal (#982): the registered four-pose clip
 * answers the plain neutral grounded Rear Kick press through the shared
 * standing route and the ability gate. The shared dip preparation, the
 * takeoff, the one airborne knee contact near the arc peak and the distinct
 * grounded landing ride the model's own short forward arc — the ordinary
 * jump grant stays untouched, the standing knee's Lead Kick binding and the
 * reserved directional chords keep their commands, and a clean whiff lands
 * with a usable response interval.
 */
const JUMP_GAP = 250;
const FAR_GAP = 340;
const jump = (): FightInput => frame({}, [press('rearKick')]);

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

function branch(seat: 'p1' | 'p2', gap = JUMP_GAP): Branch {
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

test('the jumping knee registers the exact clip, the measured airborne contact and the arc tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 125, 'the jumping knee moves the rules identity');
  assert.equal(spriteSets.sliderJumpingKnee.count, 4, 'the registered set carries the dip copy, lift, contact and landing');
  const clip = registeredClip(SLIDER_POSE_REGISTRATION, 'sliderKneeJump');
  assert.equal(clip.set, 'sliderJumpingKnee');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2, 3], 'the clip binds dip, lift, contact and landing');
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length > 0, `cel ${binding.frame}: the measured envelope is present`);
    assert.deepEqual(boxes, combatData.geometry.sliderJumpingKnee[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  const move = moves.sliderKneeJump;
  assert.equal(move.cels.length, 6, 'the GIF rhythm: preparation, takeoff, contact, recoil, descent, landing');
  assert.deepEqual(move.cels.map(cel => cel.pose), [0, 1, 2, 2, 1, 3], 'the recoil and descent redraw the contact and lift drawings');
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'windup', 'active', 'settle', 'recovery', 'recovery']);
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'one active contact cel');
  assert.equal(move.cels[2]!.hit.length, 1, 'the sole contact cel carries one knee zone');
  for (const cel of move.cels) {
    if (cel.phase !== 'active') assert.deepEqual(cel.hit, [], `${cel.phase}: no active hit region off the contact`);
  }
  // The one zone covers the visible airborne kneecap of the pinned contact
  // drawing: the measured alpha window around the declared contact point
  // [439, 354] at the calibrated 0.858 scale.
  const zone = move.cels[2]!.hit[0]!;
  assert.equal(zone.left, 147.6, 'the measured knee keeps the measured back');
  assert.equal(zone.right, 178.5, 'the declared knee point is the zone front');
  assert.equal(zone.bottom, 246.2, 'the airborne knee bottoms its measured band');
  assert.equal(zone.top, 294.3, 'the airborne knee tops its measured band');
  assert.equal(move.damage, 14, 'the committed airborne normal sits above the standing knee');
  assert.equal(move.reaction, 'heavy', 'a knee staggers like the standing kick normals');
  assert.equal(move.level, 'mid', 'a standing guard holds the knee band and a crouch ducks under it');
  assert.equal('advance' in move, false, 'the arc carries no per-cel advance table');
  assert.equal('slide' in move, false, 'the arc carries no grounded slide');
  // The arc rides the shared combat-data envelope: the grounded dip holds the
  // body, the parabola lifts off at the dip's end and touches down where the
  // grounded landing cel begins.
  const plan = kneeJumpPlan(move);
  assert.deepEqual(plan, { start: 0.08, duration: 0.26, distance: 135, height: 135 }, 'the provisional arc plan');
  assert.ok(Math.abs(move.windup - 0.15) < 1e-9, 'the authored windup window');
  assert.ok(Math.abs(move.active - 0.06) < 1e-9, 'the authored contact window');
  assert.ok(Math.abs(move.recovery - 0.24) < 1e-9, 'the authored recovery window');
  assert.equal(move.kneeJump!.distance, combatData.moves.sliderKneeJump.kneeJump!.distance, 'the arc distance lives in the shared combat data');
});

interface KneeLedgerRecord {
  key: string; index?: number; pose?: string;
  source_revision?: string;
  runtime?: string; runtime_sha256?: string;
  calibration?: { factor: number; kneeContact: Record<string, unknown>; arc: Record<string, number>; dipReuse: Record<string, unknown>; idleReuse: Record<string, unknown> };
  clips?: { sliderKneeJump?: { indices: number[] }; clipCels?: number[] };
  registration?: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
}

test('the approved cels stay certified: pinned sources, lossless WebP and the rgba ledger', () => {
  const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-jumping-knee-v1/runtime-assets.json', import.meta.url), 'utf8')) as KneeLedgerRecord[];
  const manifest = JSON.parse(readFileSync(new URL('../public/art/fight/manifest.json', import.meta.url), 'utf8')) as Record<string, Array<{ width: number; height: number; anchorX: number; anchorY: number; scale: number }>>;
  for (const record of ledger.filter(entry => entry.key === 'sliderJumpingKnee')) {
    assert.equal(record.source_revision, '72dc21655237dff7399b5c96c7d8951f4c98e923', `${record.pose}: the pinned handoff revision`);
    const digest = createHash('sha256').update(readFileSync(new URL(`../${record.runtime!.slice('scene-lab/'.length)}`, import.meta.url))).digest('hex');
    assert.equal(digest, record.runtime_sha256, `${record.pose}: the shipped WebP is the certified encoding`);
    assert.deepEqual(manifest.sliderJumpingKnee[record.index!], record.registration, `${record.pose}: the manifest frame is the ledger registration`);
  }
  const staging = ledger.find(entry => entry.key === 'previewStaging')!;
  assert.equal(staging.calibration!.factor, 2.0, 'the kit x2 calibration is the only factor');
  assert.deepEqual(staging.clips!.sliderKneeJump!.indices, [0, 1, 2, 3], 'the four clip poses are ledgered');
  assert.deepEqual(staging.clips!.clipCels, [0, 1, 2, 2, 1, 3], 'the clip rhythm is ledgered');
  // The shared dip preparation binds as the byte-exact certified copy of the
  // standing knee's dip drawing, so one approved drawing serves both knees.
  const dip = ledger.find(entry => entry.pose === 'dip')!;
  const standing = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-standing-knee-v1/runtime-assets.json', import.meta.url), 'utf8')) as KneeLedgerRecord[];
  const standingDip = standing.find(entry => entry.pose === 'dip')!;
  assert.equal(dip.runtime_sha256, standingDip.runtime_sha256, 'the dip copy encodes the same bytes as the certified standing dip');
  assert.deepEqual(dip.registration, standingDip.registration, 'the dip copy keeps the certified standing-knee registration');
});

test('the plain neutral Rear Kick starts the airborne knee on both seats and reserved chords keep their bindings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, JUMP_GAP);
    const started = runUntil(b, () => b.me.action !== null, 60, jump());
    assert.ok(started.length > 0 || b.me.action, `${seat}: the press reaches the buffer`);
    assert.equal(b.me.action?.kind, 'sliderKneeJump', `${seat}: the plain Rear Kick starts the jumping knee`);
    const events = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 200);
    assert.ok(events.some(event => event.type === 'hit'), `${seat}: the airborne contact resolves`);
    recover(b);
    assert.equal(b.me.y, 0, `${seat}: the body settles on the ground after the landing`);
    b.round.dispose();
  }
  // The standing knee keeps its Lead Kick binding on the same stance.
  const knee = branch('p1', 150);
  step(knee, frame({}, [press('leadKick')]));
  assert.equal(knee.me.action?.kind, 'sliderKnee', 'the plain Lead Kick still starts the standing knee');
  knee.round.dispose();
  // The reserved Underfoot chord keeps its precedence on the Lead Kick button.
  const slide = branch('p1', 150);
  const back = slide.me.facing === 1 ? { left: true } : { right: true };
  const forward = slide.me.facing === 1 ? { right: true } : { left: true };
  step(slide, frame(back));
  step(slide, frame({}));
  step(slide, frame(forward));
  step(slide, frame(forward, [press('leadKick')]));
  assert.equal(slide.me.action?.kind, 'sliderKneeSlide', 'Back → Forward + Lead Kick still starts Underfoot');
  slide.round.dispose();
  // A press under a held direction, the crouch, the guard or the air answers
  // nothing, so every reserved route keeps its own binding.
  for (const [label, sample] of [
    ['back-held', frame({ left: true }, [press('rearKick')])],
    ['forward-held', frame({ right: true }, [press('rearKick')])],
    ['down-held', frame({ down: true }, [press('rearKick')])],
    ['up-held', frame({ up: true }, [press('rearKick')])],
    ['guarded', frame({ block: true }, [press('rearKick')])],
  ] as const) {
    const b = branch('p1', JUMP_GAP);
    const events = runUntil(b, list => list.length > 0, 60, sample);
    assert.equal(b.me.action, null, `${label}: the reserved press answers nothing`);
    assert.equal(events.some(event => event.type === 'hit'), false, `${label}: nothing scores`);
    b.round.dispose();
  }
  // The crouched press answers nothing: the jump is a standing route only.
  const crouched = branch('p1', JUMP_GAP);
  for (let i = 0; i < 8; i++) step(crouched, frame({ down: true }));
  assert.equal(crouched.me.crouch, true, 'the held Down crouches the seat');
  step(crouched, frame({ down: true }, [press('rearKick')]));
  for (let i = 0; i < 20; i++) step(crouched, frame({ down: true }));
  assert.notEqual(crouched.me.action?.kind, 'sliderKneeJump', 'the crouched Rear Kick never starts the jump');
  crouched.round.dispose();
});

test('the arc lifts off at the dip end, contacts while airborne and lands before the recovery', () => {
  const b = branch('p1', FAR_GAP);
  step(b, jump());
  assert.equal(b.me.action?.kind, 'sliderKneeJump');
  const move = moves.sliderKneeJump;
  const plan = kneeJumpPlan(move)!;
  let airborneSteps = 0, groundedContact = 0;
  const start = b.me.x;
  for (let i = 0; i < 60 && b.me.action; i++) {
    const events = step(b, idleFightInput());
    assert.equal(events.some(event => event.type === 'hit' || event.type === 'block'), false,
      'the far start never contacts');
    const a = b.me.action;
    if (!a) break;
    const time = a.time;
    if (b.me.y > 0) airborneSteps++;
    // The body rides the authored parabola: pure in action time, never past
    // the plan, and no strike zone is ever live while the body is grounded.
    const u = Math.max(0, Math.min(1, (time - plan.start) / plan.duration));
    const expected = plan.height * 4 * u * (1 - u);
    assert.ok(Math.abs(b.me.y - expected) < 2.5, `the arc height follows the parabola at ${time.toFixed(2)}: ${b.me.y.toFixed(1)} vs ${expected.toFixed(1)}`);
    const live = time >= move.windup - 1e-9 && time < move.windup + move.active - 1e-9;
    if (live && b.me.y === 0) groundedContact++;
    assert.ok(b.me.x >= start, 'the arc never travels backward');
  }
  assert.ok(airborneSteps >= 10, `the airborne window spans simulation steps, got ${airborneSteps}`);
  assert.equal(groundedContact, 0, 'no strike zone is live while grounded');
  assert.equal(b.me.action, null, 'the whiffed clip ends');
  assert.equal(b.me.y, 0, 'the landing returns to the floor');
  assert.ok(b.me.x > start, 'the whiff still commits the forward arc');
  b.round.dispose();
});

test('the contact resolves once, a standing guard holds it and a crouched target ducks under the arc', () => {
  const hit = branch('p1', JUMP_GAP);
  const before = hit.other.hp;
  step(hit, jump());
  const events = runUntil(hit, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 200)
    .concat(recover(hit));
  const hits = events.filter(event => event.type === 'hit');
  assert.equal(hits.length, 1, 'one contact resolves');
  assert.equal(hits[0]!.attack, 'sliderKneeJump');
  assert.equal(before - hit.other.hp, 14, 'the one event carries the full knee damage');
  assert.equal(hit.me.action, null, 'the attacker recovers to the stance');
  hit.round.dispose();

  const guard = branch('p1', JUMP_GAP);
  const guardedHp = guard.other.hp;
  step(guard, jump());
  const guarded = runUntil(guard, list => list.some(event => event.type === 'block' || event.type === 'miss'), 200,
    idleFightInput(), frame({ block: true }));
  assert.equal(guarded.filter(event => event.type === 'block').length, 1, 'the facing standing guard blocks the airborne band');
  assert.equal(guard.me.action?.result, 'block', 'the attacker sees the guarded outcome');
  recover(guard);
  assert.equal(guard.other.hp, guardedHp, 'the block keeps the health');
  guard.round.dispose();

  const duck = branch('p1', JUMP_GAP);
  const duckHp = duck.other.hp;
  step(duck, jump());
  const ducked = runUntil(duck, () => duck.me.action === null, 200, idleFightInput(), frame({ down: true }));
  assert.equal(ducked.filter(event => event.type === 'hit' || event.type === 'block').length, 0,
    'the crouched target sits below the airborne knee line');
  assert.equal(duck.other.hp, duckHp);
  duck.round.dispose();

  const whiff = branch('p1', FAR_GAP);
  step(whiff, jump());
  const whiffed = runUntil(whiff, list => list.some(event => event.type === 'hit' || event.type === 'block' || event.type === 'miss'), 200)
    .concat(recover(whiff));
  assert.equal(whiffed.filter(event => event.type === 'miss').length, 1, 'the far knee whiffs once');
  assert.equal(whiff.me.action, null, 'the whiff lands and recovers');
  // The landing recovery leaves a usable response interval: the defender may
  // start an ordinary attack while the landed Slider is still recovering.
  const answer = runUntil(whiff, list => list.some(event => event.type === 'hit' || event.type === 'block' || event.type === 'miss'), 90,
    idleFightInput(), frame({}, [press('light')]));
  assert.equal(answer.some(event => event.type === 'hit' || event.type === 'block'), true,
    'the landed whiff leaves the player\'s response window open');
  // The settle and landing keep the no-contact tail: a defender closing during
  // the descent and landing never takes a second blow.
  const late = branch('p1', FAR_GAP);
  step(late, jump());
  const tail = runUntil(late, () => late.me.action === null, 200);
  assert.equal(tail.filter(event => event.type === 'hit' || event.type === 'block').length, 0, 'the far whiff scores nothing');
  late.other.x = late.me.x + 170;
  const closing = runUntil(late, list => list.some(event => event.type === 'hit' || event.type === 'block' || event.type === 'miss'), 40);
  assert.equal(closing.some(event => event.type === 'hit' || event.type === 'block'), false,
    'the descent and landing carry no active region');
  late.round.dispose();
});

test('one resolution per execution and a held Rear Kick never repeats', () => {
  const repeat = branch('p1', JUMP_GAP);
  step(repeat, jump());
  assert.equal(repeat.me.action?.kind, 'sliderKneeJump');
  const hpBefore = repeat.other.hp;
  // The key stays held with no fresh press events: one execution, one score.
  for (let i = 0; i < 60 && repeat.me.action; i++) step(repeat, frame({}));
  for (let i = 0; i < 30; i++) step(repeat, frame({}));
  assert.equal(repeat.other.hp, hpBefore - 14, 'the held press scored exactly once');
  assert.equal(repeat.me.action, null, 'no second jump starts from the held key');
  repeat.round.dispose();
  // A second press after recovery starts a fresh legal execution.
  const fresh = branch('p1', JUMP_GAP);
  step(fresh, jump());
  assert.equal(fresh.me.action?.kind, 'sliderKneeJump', 'a fresh press starts the jump again');
  fresh.round.dispose();
});

test('mirrored starts commit the same forward arc on both seats', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, JUMP_GAP);
    const start = b.me.x;
    runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 200, jump());
    recover(b);
    assert.equal(b.me.action, null, `${seat}: the mirrored start recovers`);
    const travel = (b.me.x - start) * b.me.facing;
    assert.ok(travel > 100 && travel <= 135.5, `${seat}: the arc carries the root about one tuned travel, got ${travel.toFixed(1)}`);
    b.round.dispose();
  }
});

test('the wall and the body gap bound the arc', () => {
  const state = createFightState('street', true, { p1: 'slider', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = combatData.arena.maxX - 40; state.player.facing = 1;
  state.worker.x = state.player.x + 40; state.worker.facing = -1;
  session.stepFrame(frame({}, [press('rearKick')]));
  assert.equal(state.player.action?.kind, 'sliderKneeJump', 'the corner start commits the jump');
  let peak = 0;
  for (let i = 0; i < 140 && state.player.action; i++) {
    session.stepFrame(idleFightInput());
    peak = Math.max(peak, state.player.y);
    assert.ok(state.player.x <= combatData.arena.maxX, 'the wall clamps the airborne root');
  }
  assert.ok(peak > 100, 'the corner jump still lifts the body');
  assert.equal(state.player.action, null, 'the corner jump recovers');
  assert.equal(state.player.y, 0, 'the corner jump lands');
  session.dispose();
});

test('an interruption before contact drops the jump to ordinary gravity and scores nothing', () => {
  const b = branch('p1', JUMP_GAP);
  step(b, jump());
  assert.equal(b.me.action?.kind, 'sliderKneeJump');
  const opponent = frame({}, [press('light')]);
  let landed = false;
  for (let i = 0; i < 120 && (b.me.action || b.me.y > 0 || !landed); i++) {
    step(b, idleFightInput(), i < 6 ? opponent : idleFightInput());
    if (b.me.action?.kind !== 'sliderKneeJump' && b.me.y === 0) landed = true;
  }
  assert.equal(b.me.action?.kind, undefined, 'the interrupted jump leaves no action');
  assert.equal(b.me.y, 0, 'the body falls back to the floor');
  assert.equal(b.other.hp, b.other.maxHp, 'the interrupted knee scores nothing');
  b.round.dispose();
});

test('the live drawing resolves the registered clip and a mid-air moment restores the same arc', () => {
  const b = branch('p1', JUMP_GAP);
  step(b, jump());
  const windup = actorSprite(b.me, false, 'slider', b.s.time, FIGHTERS);
  assert.equal(windup.category, 'sliderJumpingKnee', 'the windup draws the registered jumping-knee set');
  const seen = new Set<number>();
  let airborne = false;
  for (let i = 0; i < 90 && b.me.action; i++) {
    step(b, idleFightInput());
    if (!b.me.action) break;
    const draw = actorSprite(b.me, false, 'slider', b.s.time, FIGHTERS);
    assert.equal(draw.category, 'sliderJumpingKnee', 'the live clip stays on the jumping-knee set');
    if (b.me.y > 0) airborne = true;
    seen.add(draw.index);
  }
  assert.ok(airborne, 'the live body leaves the ground');
  assert.deepEqual([...seen].sort((a, c) => a - c), [0, 1, 2, 3], 'the live clip plays dip, lift, contact and landing');
  assert.equal(actorSprite(b.me, false, 'slider', b.s.time, FIGHTERS).index, 0, 'the idle stance returns after recovery');
  b.round.dispose();
  // A mid-air checkpoint restores the in-flight action and replays the same
  // continuation step by step against the reference fight.
  const state = createFightState('street', true, { p1: 'slider', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 430 + JUMP_GAP; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(jump());
  for (let i = 0; i < 12; i++) session.stepFrame(idleFightInput());
  assert.ok(state.player.y > 0, 'the checkpoint sits mid-air');
  const text = serializeTrainingSnapshot(state, { speed: 1, hitboxes: false });
  const reference = restoreTrainingSnapshot(parseTrainingSnapshot(text, { fighters: FIGHTERS }));
  const restored = restoreTrainingSnapshot(parseTrainingSnapshot(text, { fighters: FIGHTERS }));
  assert.ok(reference.player.y > 0, 'the restored checkpoint sits mid-air');
  for (let i = 0; i < 60; i++) {
    const sample = { ...idleInput() };
    stepFight(reference, sample, 1 / 120);
    stepFight(restored, sample, 1 / 120);
    assert.equal(restored.player.action?.kind ?? null, reference.player.action?.kind ?? null, 'the restored arc follows the reference');
    assert.ok(Math.abs(restored.player.y - reference.player.y) < 1e-9, 'the restored body rides the same height');
    assert.ok(Math.abs(restored.player.x - reference.player.x) < 1e-9, 'the restored root rides the same travel');
  }
  assert.equal(restored.player.action, null, 'the restored jump completes');
  session.dispose();
});

test('the scoped lineup chart, the grants and the guide carry the jumping knee', () => {
  const categories = lineupSpriteCategories({ p1: 'slider', p2: 'boxer' }, FIGHTERS);
  assert.ok(categories.includes('sliderJumpingKnee'), 'the scoped chart loads the jumping-knee set');
  assert.deepEqual(FIGHTERS.descriptor('slider').grants.filter(grant => grant.startsWith('slider')),
    ['sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide', 'sliderHairWhirl', 'sliderKnee', 'sliderKneeJump', 'sliderDoublePlunge', 'sliderManeWindmill'], 'the grants scope the kit attacks plus both knees');
  const guide = versusGuideEntries('slider', FIGHTERS).map(entry => entry.move ?? entry.id);
  assert.ok(guide.includes('sliderKneeJump'), 'the versus guide names the jumping knee');
});

test('the Animation Viewer plays the approved cels and returns to the kit idle', () => {
  const scene = resolveScene('slider', 'sliderKneeJump', 'hit', FIGHTERS);
  const fight = scene.setup();
  const actor = () => scene.actorSeat === 'p1' ? fight.player : fight.worker;
  const drawn = new Set<string>();
  for (let step = 0; step < scene.steps; step++) {
    stepIsolatedScene(fight, scene, step);
    const info = describeInfo(scene, fight);
    if (actor().action?.kind === 'sliderKneeJump') drawn.add(info.sprite);
  }
  assert.deepEqual([...drawn].sort(), ['sliderJumpingKnee-0', 'sliderJumpingKnee-1', 'sliderJumpingKnee-2', 'sliderJumpingKnee-3'],
    'the viewer plays the dip, lift, contact and landing cels');
  assert.equal(describeInfo(scene, fight).sprite, 'slider-0', 'the settled viewer drawing is the kit idle');
});

test('the named Slider policy declares the jump path and its measured corridor', () => {
  assert.ok(SLIDER_POLICY_PATHS.some(path => path.join('>') === 'sliderKneeJump'), 'the declared path list carries the jump');
  assert.ok(SLIDER_POLICY_ABILITIES.includes('sliderKneeJump'), 'the ability list carries the jump');
  assert.deepEqual(policyPaths('slider', 'p2').some(path => path.join('>') === 'sliderKneeJump'), true, 'both seats declare the jump');
  assert.deepEqual(policyAbilities('slider', 'p2').includes('sliderKneeJump'), true);
  assert.equal(SLIDER_JUMP_CONTACT_GAP, 310, 'the measured corridor keeps the probed contact boundary');
});

test('the policy starts the jump on the armed cadence inside the corridor, the jab answer otherwise', () => {
  const fixture = (confirmedHits: number, gap: number, encorePause = 5): { state: Fight; session: FightSession } => {
    const state = createFightState('street', false, { p1: 'slider', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }, FIGHTERS);
    state.phase = 'fighting'; state.countdown = 0;
    state.player.x = 800; state.player.facing = 1;
    state.worker.x = 800 + gap; state.worker.facing = -1;
    state.slider.p1.lastKind = 'sliderJabLeft';
    state.slider.p1.confirmedHits = confirmedHits;
    state.slider.p1.attackPause = 0;
    state.slider.p1.liveExec = 0;
    state.slider.p1.encorePause = encorePause;
    // The priority gives the shared corridor to Underfoot while it is ready,
    // so the corridor witnesses run on a spent slide (#1006).
    state.slider.p1.slidePause = 99;
    const session = new FightSession('street', false, state, undefined, undefined, FIGHTERS);
    return { state, session };
  };
  const idleSample = idleFightInput();
  // The armed cadence (street pairEvery 3) inside the measured corridor past
  // the jab band: the registered jump is the answer while the Encore recharges.
  const armed = fixture(3, 285);
  for (let i = 0; i < 90 && !armed.state.player.action; i++) armed.session.stepRound({ p1: idleSample, p2: idleFightInput() });
  assert.equal(armed.state.player.action?.kind, 'sliderKneeJump', 'the armed pair cadence starts the jumping knee in its corridor');
  armed.session.dispose();
  // The unarmed cadence keeps the authored answers: the corridor stays closed.
  const unarmed = fixture(1, 285);
  for (let i = 0; i < 90; i++) unarmed.session.stepRound({ p1: idleSample, p2: idleFightInput() });
  assert.notEqual(unarmed.state.player.action?.kind, 'sliderKneeJump', 'the unarmed cadence never starts the jump');
  unarmed.session.dispose();
  // The Encore's own ready turn inside the corridor keeps its authored priority.
  const encore = fixture(3, 285, 0);
  for (let i = 0; i < 90 && !encore.state.player.action; i++) encore.session.stepRound({ p1: idleSample, p2: idleFightInput() });
  assert.notEqual(encore.state.player.action?.kind, 'sliderKneeJump', 'the ready Encore keeps the corridor turn');
  assert.equal(encore.state.player.action?.kind, 'sliderEncore', 'the ready Encore commits from its own band');
  encore.session.dispose();
});

test('a spent grant or a gap past the measured corridor never starts the clip from the policy', () => {
  const withoutJump = (id: string): FighterRegistry => {
    const base = FIGHTERS.descriptor('slider');
    const descriptor: FighterDescriptor = { ...base, id, grants: base.grants.filter(entry => entry !== 'sliderKneeJump') };
    return defineFighterRegistry([FIGHTERS.descriptor('boxer'), descriptor]);
  };
  const fixture = (source: FighterRegistry, sliderId: string, gap: number): { state: Fight; session: FightSession } => {
    const state = createFightState('street', false, { p1: sliderId, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }, source);
    state.phase = 'fighting'; state.countdown = 0;
    state.player.x = 800; state.player.facing = 1;
    state.worker.x = 800 + gap; state.worker.facing = -1;
    state.slider.p1.lastKind = 'sliderJabLeft';
    state.slider.p1.confirmedHits = 3;
    state.slider.p1.attackPause = 0;
    state.slider.p1.encorePause = 5;
    const session = new FightSession('street', false, state, undefined, undefined, source);
    return { state, session };
  };
  const idleSample = idleFightInput();
  const state = fixture(withoutJump('slider-no-jump'), 'slider-no-jump', 285);
  for (let i = 0; i < 90; i++) state.session.stepRound({ p1: idleSample, p2: idleFightInput() });
  assert.notEqual(state.state.player.action?.kind, 'sliderKneeJump', 'a missing grant never invents the jump');
  state.session.dispose();
  const far = fixture(FIGHTERS, 'slider', 320);
  for (let i = 0; i < 90; i++) far.session.stepRound({ p1: idleSample, p2: idleFightInput() });
  assert.notEqual(far.state.player.action?.kind, 'sliderKneeJump', 'a gap past the measured corridor never starts the jump');
  far.session.dispose();
});
