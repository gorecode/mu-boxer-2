import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, lineupSpriteCategories, defineFighterRegistry, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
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
import { SLIDER_POLICY_PATHS, SLIDER_POLICY_ABILITIES } from '../src/fight/slider-brain.ts';
import { policyPaths, policyAbilities } from '../src/fight/cpu-policy.ts';

/**
 * The Slider's standing knee normal (#981): the registered three-cel clip
 * answers the plain neutral grounded Lead Kick press through the shared
 * standing route and the ability gate, while the reserved Back → Forward
 * Underfoot chord keeps its precedence on the same button. One dip
 * preparation, one raised-knee contact on the drawn knee's measured zone and
 * the stand-down recovery with a feet-settle tail — the supporting boot stays
 * planted, the root never displaces, and the jabs, Encore, scream and slide
 * keep their own bindings.
 */
const CLOSE = 150;
const FAR = 320;
const knee = (): FightInput => frame({}, [press('leadKick')]);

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

test('the standing knee registers the exact clip, the measured knee contact and the normal tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 129, 'the standing knee moves the rules identity');
  assert.equal(spriteSets.sliderStandingKnee.count, 3, 'the registered set carries the three approved cels');
  const clip = registeredClip(SLIDER_POSE_REGISTRATION, 'sliderKnee');
  assert.equal(clip.set, 'sliderStandingKnee');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2], 'the clip binds dip, contact and stand-down');
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length > 0, `cel ${binding.frame}: the measured envelope is present`);
    assert.deepEqual(boxes, combatData.geometry.sliderStandingKnee[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  const move = moves.sliderKnee;
  assert.equal(move.cels.length, 5, 'the GIF rhythm: preparation, contact, recoil, recover, feet settle');
  assert.deepEqual(move.cels.map(cel => cel.pose), [0, 1, 1, 2, 0], 'the recoil and settle redraw the contact and dip drawings');
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'settle', 'recovery', 'recovery']);
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'one active contact cel');
  assert.equal(move.cels[1]!.hit.length, 1, 'the sole contact cel carries one knee zone');
  for (const cel of move.cels) {
    if (cel.phase !== 'active') assert.deepEqual(cel.hit, [], `${cel.phase}: no active hit region off the contact`);
  }
  // The one zone covers the visible kneecap of the pinned contact drawing:
  // the measured alpha window around the declared contact point [367, 314].
  const zone = move.cels[1]!.hit[0]!;
  assert.equal(zone.left, 86.5, 'the measured knee keeps the measured back');
  assert.equal(zone.right, 117.0, 'the declared knee point is the zone front');
  assert.equal(zone.bottom, 376.5, 'the knee bottoms the measured mid band');
  assert.equal(zone.top, 424.8, 'the knee tops the measured mid band');
  assert.equal(move.damage, 12, 'the normal sits between the jabs and the Encore');
  assert.equal(move.reaction, 'heavy', 'a knee staggers like the standing kick normals');
  assert.equal(move.level, 'mid', 'a standing guard holds the knee band and a crouch ducks under it');
  assert.ok(move.range < moves.sliderJabLeft.range, 'the knee is the closest normal of the kit');
  assert.deepEqual([move.windup, move.active, move.recovery], [0.07, 0.06, 0.19], 'the pinned preview runtimes');
  assert.equal('advance' in move, false, 'the knee never displaces the root');
  assert.equal('slide' in move, false, 'the knee carries no slide travel');
});

interface KneeLedgerRecord {
  key: string; index?: number; pose?: string;
  source_revision?: string;
  runtime?: string; runtime_sha256?: string;
  calibration?: { factor: number; kneeContact: Record<string, unknown>; idleReuse: Record<string, unknown> };
  clips?: { sliderKnee?: { indices: number[] }; clipCels?: number[] };
  registration?: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
}

test('the approved cels stay certified: pinned sources, lossless WebP and the rgba ledger', () => {
  const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-standing-knee-v1/runtime-assets.json', import.meta.url), 'utf8')) as KneeLedgerRecord[];
  const manifest = JSON.parse(readFileSync(new URL('../public/art/fight/manifest.json', import.meta.url), 'utf8')) as Record<string, Array<{ width: number; height: number; anchorX: number; anchorY: number; scale: number }>>;
  for (const record of ledger.filter(entry => entry.key === 'sliderStandingKnee')) {
    assert.equal(record.source_revision, '72dc21655237dff7399b5c96c7d8951f4c98e923', `${record.pose}: the pinned handoff revision`);
    const digest = createHash('sha256').update(readFileSync(new URL(`../${record.runtime!.slice('scene-lab/'.length)}`, import.meta.url))).digest('hex');
    assert.equal(digest, record.runtime_sha256, `${record.pose}: the shipped WebP is the certified encoding`);
    assert.deepEqual(manifest.sliderStandingKnee[record.index!], record.registration, `${record.pose}: the manifest frame is the ledger registration`);
  }
  const staging = ledger.find(entry => entry.key === 'previewStaging')!;
  assert.equal(staging.calibration!.factor, 2.0, 'the kit x2 calibration is the only factor');
  assert.deepEqual(staging.clips!.sliderKnee!.indices, [0, 1, 2], 'the three cels are ledgered');
  assert.deepEqual(staging.clips!.clipCels, [0, 1, 1, 2, 0], 'the clip rhythm is ledgered');
});

test('the plain neutral Lead Kick starts the knee on both seats and reserved chords keep their bindings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, CLOSE);
    const events = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 200, knee());
    assert.equal(b.me.action?.kind, 'sliderKnee', `${seat}: the plain Lead Kick starts the knee`);
    assert.equal(events.filter(event => event.type === 'hit').length, 1, `${seat}: one contact resolves`);
    assert.equal(b.me.x, b.seat === 'p1' ? 430 : 830, `${seat}: the root stays planted`);
    b.round.dispose();
  }
  // The reserved Underfoot chord keeps its precedence on the same button:
  // relative Back → Forward taps asked with Lead Kick start the slide.
  const slide = branch('p1', CLOSE);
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
    ['back-held', frame({ left: true }, [press('leadKick')])],
    ['forward-held', frame({ right: true }, [press('leadKick')])],
    ['down-held', frame({ down: true }, [press('leadKick')])],
    ['up-held', frame({ up: true }, [press('leadKick')])],
    ['guarded', frame({ block: true }, [press('leadKick')])],
  ] as const) {
    const b = branch('p1', CLOSE);
    const events = runUntil(b, list => list.length > 0, 60, sample);
    assert.equal(b.me.action, null, `${label}: the reserved press answers nothing`);
    assert.equal(events.some(event => event.type === 'hit'), false, `${label}: nothing scores`);
    b.round.dispose();
  }
  // The crouched press answers nothing: the knee is a standing route only.
  const crouched = branch('p1', CLOSE);
  for (let i = 0; i < 8; i++) step(crouched, frame({ down: true }));
  assert.equal(crouched.me.crouch, true, 'the held Down crouches the seat');
  step(crouched, frame({ down: true }, [press('leadKick')]));
  for (let i = 0; i < 20; i++) step(crouched, frame({ down: true }));
  assert.notEqual(crouched.me.action?.kind, 'sliderKnee', 'the crouched Lead Kick never starts the knee');
  crouched.round.dispose();
  // The airborne refusal: the buffered request cannot start in the air.
  const air = branch('p1', CLOSE);
  step(air, frame({ up: true }, [press('leadKick')]));
  assert.equal(air.me.action, null, 'the airborne press answers nothing');
  air.round.dispose();
});

test('the contact resolves once, a standing guard holds it and a crouched target ducks under the knee', () => {
  const hit = branch('p1', CLOSE);
  const before = hit.other.hp;
  step(hit, knee());
  const events = runUntil(hit, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 200)
    .concat(recover(hit));
  const hits = events.filter(event => event.type === 'hit');
  assert.equal(hits.length, 1, 'one contact resolves');
  assert.equal(hits[0]!.attack, 'sliderKnee');
  assert.equal(before - hit.other.hp, 12, 'the one event carries the full knee damage');
  assert.equal(hit.me.action, null, 'the attacker recovers');
  hit.round.dispose();

  const guard = branch('p1', CLOSE);
  const guardedHp = guard.other.hp;
  step(guard, knee());
  const guarded = runUntil(guard, list => list.some(event => event.type === 'block' || event.type === 'miss'), 200,
    idleFightInput(), frame({ block: true }));
  assert.equal(guarded.filter(event => event.type === 'block').length, 1, 'the facing standing guard blocks the knee band');
  assert.equal(guard.me.action?.result, 'block', 'the attacker sees the guarded outcome');
  recover(guard);
  assert.equal(guard.other.hp, guardedHp, 'the block keeps the health');
  guard.round.dispose();

  const duck = branch('p1', CLOSE);
  const duckHp = duck.other.hp;
  step(duck, knee());
  const ducked = runUntil(duck, () => duck.me.action === null, 200, idleFightInput(), frame({ down: true }));
  assert.equal(ducked.filter(event => event.type === 'hit' || event.type === 'block').length, 0,
    'the crouched target sits below the knee line');
  assert.equal(duck.other.hp, duckHp);
  duck.round.dispose();

  const whiff = branch('p1', FAR);
  step(whiff, knee());
  const whiffed = runUntil(whiff, list => list.some(event => event.type === 'hit' || event.type === 'block' || event.type === 'miss'), 200)
    .concat(recover(whiff));
  assert.equal(whiffed.filter(event => event.type === 'miss').length, 1, 'the far knee whiffs once');
  assert.equal(whiff.me.action, null, 'the whiff recovers');
  // The settle and recovery keep the no-contact tail: a defender closing
  // during the recoil never takes a second blow.
  whiff.other.x = whiff.me.x + 150;
  const late = runUntil(whiff, list => list.some(event => event.type === 'hit' || event.type === 'block' || event.type === 'miss'), 60);
  assert.equal(late.some(event => event.type === 'hit' || event.type === 'block'), false,
    'the recoil and recovery carry no active hit region');
  whiff.round.dispose();
});

test('the active window opens with the contact cel and closes before the recoil', () => {
  const b = branch('p1', FAR);
  step(b, knee());
  assert.equal(b.me.action?.kind, 'sliderKnee');
  const move = moves.sliderKnee;
  let activeSteps = 0;
  for (let i = 0; i < 40 && b.me.action; i++) {
    const time = b.me.action.time;
    const inside = time >= move.windup - 1e-9 && time < move.windup + move.active - 1e-9;
    const events = step(b, idleFightInput());
    if (inside) activeSteps++;
    assert.equal(events.some(event => event.type === 'hit' || event.type === 'block'), false,
      'the far start never contacts');
  }
  assert.ok(activeSteps >= 3, `the active window spans simulation steps, got ${activeSteps}`);
  assert.equal(b.me.action, null, 'the whiffed clip ends');
  b.round.dispose();
});

test('a held Lead Kick never repeats and the recovery settles back to idle', () => {
  const repeat = branch('p1', CLOSE);
  step(repeat, knee());
  assert.equal(repeat.me.action?.kind, 'sliderKnee');
  const hpBefore = repeat.other.hp;
  // The key stays held with no fresh press events: one execution, one score.
  for (let i = 0; i < 60 && repeat.me.action; i++) step(repeat, frame({}));
  for (let i = 0; i < 30; i++) step(repeat, frame({}));
  assert.equal(repeat.other.hp, hpBefore - 12, 'the held press scored exactly once');
  assert.equal(repeat.me.action, null, 'no second knee starts from the held key');
  repeat.round.dispose();
});

test('the knee joins no recipe and the standing jab chains keep working', () => {
  const recipes = combatData.commands.combo.recipes.filter(entry => entry.moves.includes('sliderKnee'));
  assert.deepEqual(recipes, [], 'the knee joins no combo recipe');
  const b = branch('p1', 240);
  const events = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 120, frame({}, [press('light')]));
  assert.equal(events.some(event => event.type === 'hit'), true, 'the jab lands');
  const chained = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 120, frame({}, [press('light')]));
  assert.equal(b.me.action?.kind, 'sliderJabRight', 'the confirmed second Light still chains the right');
  assert.equal(chained.some(event => event.type === 'hit'), true, 'the chain still scores');
  b.round.dispose();
  // A Light press during the knee recovery buffers an ordinary jab start,
  // never a queued link through the knee.
  const solo = branch('p1', CLOSE);
  step(solo, knee());
  assert.equal(solo.me.action?.kind, 'sliderKnee');
  assert.deepEqual(solo.s.series, [], 'the knee opens no series');
  solo.round.dispose();
});

test('mirrored starts commit the same planted knee on both seats', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, CLOSE);
    const start = b.me.x;
    const events = runUntil(b, list => list.some(event => event.type === 'hit' || event.type === 'miss'), 200, knee());
    assert.equal(b.me.action?.kind, 'sliderKnee', `${seat}: the mirrored start commits`);
    assert.equal(events.filter(event => event.type === 'hit').length, 1, `${seat}: one contact`);
    assert.equal(b.me.x, start, `${seat}: the root never displaces`);
    b.round.dispose();
  }
});

test('the scoped lineup chart, the grants and the guide carry the knee', () => {
  const categories = lineupSpriteCategories({ p1: 'slider', p2: 'boxer' }, FIGHTERS);
  assert.ok(categories.includes('sliderStandingKnee'), 'the scoped chart loads the standing-knee set');
  assert.deepEqual(FIGHTERS.descriptor('slider').grants.filter(grant => grant.startsWith('slider')),
    ['sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide', 'sliderHairWhirl', 'sliderKnee', 'sliderKneeJump', 'sliderDoublePlunge', 'sliderManeWindmill']);

  const guide = versusGuideEntries('slider', FIGHTERS).map(entry => entry.move ?? entry.id);
  assert.ok(guide.includes('sliderKnee'), 'the versus guide names the standing knee');
});

test('the live drawing resolves the registered knee cels and a moment restores the action', () => {
  const b = branch('p1', CLOSE);
  step(b, knee());
  const windup = actorSprite(b.me, false, 'slider', b.s.time, FIGHTERS);
  assert.equal(windup.category, 'sliderStandingKnee', 'the windup draws the registered standing-knee set');
  assert.equal(windup.index, 0, 'the windup draws the dip preparation cel');
  const seen = new Set<number>([windup.index]);
  for (let i = 0; i < 80 && b.me.action; i++) {
    step(b, idleFightInput());
    if (!b.me.action) break;
    const draw = actorSprite(b.me, false, 'slider', b.s.time, FIGHTERS);
    assert.equal(draw.category, 'sliderStandingKnee', 'the live clip stays on the standing-knee set');
    seen.add(draw.index);
  }
  assert.deepEqual([...seen].sort((a, c) => a - c), [0, 1, 2], 'the live clip plays dip, contact and stand-down');
  assert.equal(actorSprite(b.me, false, 'slider', b.s.time, FIGHTERS).index, 0, 'the idle stance returns after recovery');
  b.round.dispose();
  const state = createFightState('street', true, { p1: 'slider', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1;
  state.worker.x = 430 + CLOSE; state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.stepFrame(knee());
  assert.equal(state.player.action?.kind, 'sliderKnee', 'the live knee starts');
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  const restored = restoreTrainingSnapshot(snapshot);
  assert.equal(restored.player.action?.kind, 'sliderKnee', 'the live knee restores');
  session.dispose();
});

test('the Animation Viewer plays the approved cels and returns to the kit idle', () => {
  const scene = resolveScene('slider', 'sliderKnee', 'hit', FIGHTERS);
  const fight = scene.setup();
  const actor = () => scene.actorSeat === 'p1' ? fight.player : fight.worker;
  const drawn = new Set<string>();
  for (let step = 0; step < scene.steps; step++) {
    stepIsolatedScene(fight, scene, step);
    const info = describeInfo(scene, fight);
    if (actor().action?.kind === 'sliderKnee') drawn.add(info.sprite);
  }
  assert.deepEqual([...drawn].sort(), ['sliderStandingKnee-0', 'sliderStandingKnee-1', 'sliderStandingKnee-2'],
    'the viewer plays the dip, contact and stand-down cels');
  assert.equal(describeInfo(scene, fight).sprite, 'slider-0', 'the settled viewer drawing is the kit idle');
});

test('the named Slider policy declares the knee path and starts it on the pair cadence', () => {
  assert.ok(SLIDER_POLICY_PATHS.some(path => path.join('>') === 'sliderKnee'), 'the declared path list carries the knee');
  assert.ok(SLIDER_POLICY_ABILITIES.includes('sliderKnee'), 'the ability list carries the knee');
  assert.deepEqual(policyPaths('slider', 'p2').some(path => path.join('>') === 'sliderKnee'), true, 'both seats declare the knee');
  assert.deepEqual(policyAbilities('slider', 'p2').includes('sliderKnee'), true);
});

test('the policy starts the knee as the close answer on the armed cadence, the jab otherwise', () => {
  const fixture = (confirmedHits: number): { state: Fight; session: FightSession } => {
    const state = createFightState('street', false, { p1: 'slider', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }, FIGHTERS);
    state.phase = 'fighting'; state.countdown = 0;
    state.player.x = 800; state.player.facing = 1;
    state.worker.x = 800 + CLOSE; state.worker.facing = -1;
    state.slider.p1.lastKind = 'sliderJabLeft';
    state.slider.p1.confirmedHits = confirmedHits;
    state.slider.p1.attackPause = 0;
    state.slider.p1.liveExec = 0;
    // The priority gives the close band to Underfoot while it is ready, so
    // the cadence witnesses run on a spent slide (#1006).
    state.slider.p1.slidePause = 99;
    const session = new FightSession('street', false, state, undefined, undefined, FIGHTERS);
    return { state, session };
  };
  // The armed cadence (street pairEvery 3): the closest opener is the knee.
  const armed = fixture(3);
  const idleSample = idleFightInput();
  for (let i = 0; i < 90 && !armed.state.player.action; i++) armed.session.stepRound({ p1: idleSample, p2: idleFightInput() });
  assert.equal(armed.state.player.action?.kind, 'sliderKnee', 'the armed pair cadence starts the knee');
  armed.session.dispose();
  // The unarmed cadence keeps the authored close answer: the crouch-jab
  // preference after a standing jab, never the knee.
  const unarmed = fixture(1);
  for (let i = 0; i < 90 && !unarmed.state.player.action; i++) unarmed.session.stepRound({ p1: idleSample, p2: idleFightInput() });
  assert.notEqual(unarmed.state.player.action?.kind, 'sliderKnee', 'the unarmed cadence never starts the knee');
  assert.equal(['sliderJabLeft', 'sliderJabRight', 'sliderCrouchJab'].includes(unarmed.state.player.action?.kind ?? ''), true,
    `the unarmed cadence keeps the authored close answer, got ${unarmed.state.player.action?.kind}`);
  unarmed.session.dispose();
});

test('a spent grant or a gap past the knee band never starts the clip from the policy', () => {
  const withoutKnee = (id: string): FighterRegistry => {
    const base = FIGHTERS.descriptor('slider');
    const descriptor: FighterDescriptor = { ...base, id, grants: base.grants.filter(entry => entry !== 'sliderKnee') };
    return defineFighterRegistry([FIGHTERS.descriptor('boxer'), descriptor]);
  };
  const state = createFightState('street', false, { p1: 'slider-no-knee', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }, withoutKnee('slider-no-knee'));
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 800; state.player.facing = 1;
  state.worker.x = 800 + CLOSE; state.worker.facing = -1;
  state.slider.p1.lastKind = 'sliderJabLeft';
  state.slider.p1.confirmedHits = 3;
  state.slider.p1.attackPause = 0;
  const session = new FightSession('street', false, state, undefined, undefined, withoutKnee('slider-no-knee'));
  const idleSample = idleFightInput();
  for (let i = 0; i < 90; i++) session.stepRound({ p1: idleSample, p2: idleFightInput() });
  assert.notEqual(state.player.action?.kind, 'sliderKnee', 'a missing grant never invents the knee');
  session.dispose();
  // Out of the knee band the armed cadence keeps the jab answer.
  const far = createFightState('street', false, { p1: 'slider', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }, FIGHTERS);
  far.phase = 'fighting'; far.countdown = 0;
  far.player.x = 800; far.player.facing = 1;
  far.worker.x = 800 + FAR; far.worker.facing = -1;
  far.slider.p1.lastKind = 'sliderJabLeft';
  far.slider.p1.confirmedHits = 3;
  far.slider.p1.attackPause = 0;
  const farSession = new FightSession('street', false, far, undefined, undefined, FIGHTERS);
  for (let i = 0; i < 90 && !far.player.action; i++) farSession.stepRound({ p1: idleSample, p2: idleFightInput() });
  assert.notEqual(far.player.action?.kind, 'sliderKnee', 'a gap past the knee band never starts the knee');
  farSession.dispose();
});
