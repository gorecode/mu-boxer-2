import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { idleFallbackPose, idleFallbackStatePose, idleFallbackWalkPosition } from '../src/fight/boxer-animation.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { FIGHTERS, fighterIds, fighterPubliclyPickable, fighterRoster, fighterVitals } from '../src/fight/fighters.ts';
import { humanProfile } from '../src/fight/character.ts';
import { SLIDER_POSE_REGISTRATION, registeredPose } from '../src/fight/pose-registration.ts';
import { validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot, type TrainingSnapshot } from '../src/fight/snapshot.ts';
import { fighterSprites } from '../src/fight/sprite.ts';
import { FightSession } from '../src/fight/session.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { VERSUS_ROSTER } from '../src/game/versus-select.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, MatchConfig, PressButton } from '../src/fight/types.ts';

const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;

interface Bounds { left: number; right: number; top: number }
interface LedgerRegistration { anchorX: number; anchorY: number; scale: number }
interface LedgerRecord { index: number; bbox: number[]; registration: LedgerRegistration }

interface Fixture {
  session: FightSession;
  s: Fight;
  /** The human Boxer (seat p1). */
  boxer: Fight['player'];
  /** The staged Slider (seat p2). Contact cases keep this seat human so the named CPU policy does not walk or jab. */
  slider: Fight['player'];
}

/**
 * A fresh fighting fixture with the staged Slider as a human seat p2 and the
 * Boxer driven by real samples. Contact coverage stays independent of the
 * named CPU policy (#949), which has its own production-policy witnesses.
 */
function fixture(difficulty: 'warmup' | 'street', gap: number): Fixture {
  const match: MatchConfig = { p1: 'boxer', p2: 'slider', controllers: { p1: 'human', p2: 'human' } };
  const s = createFightState(difficulty, false, match);
  s.player.x = 430;
  s.worker.x = 430 + gap;
  s.player.facing = 1;
  s.worker.facing = -1;
  const session = new FightSession(difficulty, false, s, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  assert.equal(s.phase, 'fighting');
  return { session, s, boxer: s.player, slider: s.worker };
}

/**
 * A fixture with the staged Slider on the human first seat and the Boxer as
 * the neutral CPU second seat, like the stand stages the mirrored identity.
 */
function humanSliderFixture(difficulty: 'warmup' | 'street', gap: number): Fixture {
  const match: MatchConfig = { p1: 'slider', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const s = createFightState(difficulty, false, match);
  s.player.x = 430;
  s.worker.x = 430 + gap;
  s.player.facing = 1;
  s.worker.facing = -1;
  const session = new FightSession(difficulty, false, s, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  assert.equal(s.phase, 'fighting');
  return { session, s, boxer: s.worker, slider: s.player };
}

/** One production step: the sample reaches seat p1 only, the CPU seat runs its policy. */
function step(f: Fixture, boxer: FightInput = idleFightInput()): FightEvent[] {
  f.session.stepFrame(boxer);
  return [...(f.s.events as FightEvent[])];
}

/**
 * Stages a short stun — the one state where a committed body cannot guard — and
 * presses the attack into that window, so the ordinary hit resolves
 * deterministically against the CPU without a hand-staged hit.
 */
function strike(f: Fixture, button: PressButton, held: Partial<DirectionFrame> = {}): FightEvent[] {
  const events = step(f, frame(held, [press(button)]));
  for (let i = 0; i < 240 && f.boxer.action !== null; i++) events.push(...step(f, frame(held)));
  return events;
}

function strikeAtOpening(f: Fixture, button: PressButton, held: Partial<DirectionFrame> = {}): FightEvent[] {
  f.slider.stun = 0.5;
  return strike(f, button, held);
}

/** Steps until the Slider's reaction, hurt flash and stun clear, or the round leaves the fight. */
function settle(f: Fixture): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 400 && f.s.phase === 'fighting' && (f.slider.reaction !== null || f.slider.hurt > 0 || f.slider.stun > 0); i++) {
    events.push(...step(f));
  }
  return events;
}

test('the staged Slider registers once with its promotion issue and the base controls only', () => {
  assert.deepEqual([...fighterIds()].slice(-1), ['slider'], 'the Slider registers once, after the shipped fighters');
  assert.deepEqual(fighterRoster().filter(id => id === 'slider'), [], 'the staged identity stays out of the player-facing rosters');
  assert.equal(VERSUS_ROSTER.includes('slider' as never), false, 'the public versus roster keeps its released choices');
  assert.equal(fighterPubliclyPickable('slider'), false, 'a staged declaration can never opt itself into the pickers (#876)');
  assert.equal(RULES_IDENTITY_VERSION, 114, 'the staged identity moves the rules identity');
  const d = FIGHTERS.descriptor('slider');
  assert.deepEqual(d.publication, { state: 'staged', issue: 943 }, 'the declaration names the #943 promotion issue');
  assert.deepEqual(d.commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the standing jabs answer Light, the double-palm Encore answers Heavy (#962), the standing knee answers Lead Kick (#981) and the jumping knee answers Rear Kick (#982)');
  assert.deepEqual(d.grants, ['walk', 'crouch', 'block', 'sliderJabLeft', 'sliderJabRight', 'sliderEncore', 'sliderCrouchJab', 'sliderScream', 'sliderKneeSlide', 'sliderHairWhirl', 'sliderKnee', 'sliderKneeJump', 'sliderDoublePlunge', 'sliderManeWindmill'], 'the base controls, both standing jabs, the standing heavy, the crouch jab, the wave, the knee slide, Hair Whirl, the standing knee and the jumping knee are granted');
  assert.equal(d.policy, 'slider', 'the staged identity names its own CPU policy');
  assert.equal(d.getup, 'natural', 'a downed Slider takes the shared natural rise');
  assert.equal(d.roster, false);
  assert.deepEqual(fighterVitals('slider'), { hp: combatData.fighters.dummy.hp, walkSpeed: combatData.fighters.dummy.walk },
    'health and speed live in the existing catalog dummy slot like the staged Animator');
  assert.equal(d.control, 'worker');
  assert.equal(d.geometry, 'slider');
  assert.equal(d.art.spriteSet, 'slider');
  assert.deepEqual(d.art.idle, { poses: [0], durationsMs: [1] }, 'the approved stance-A idle holds one cel');
  assert.deepEqual(d.art.walk, { set: 'slider', poses: [1, 2, 3, 4], stride: 150 }, 'the four ordered walking cels play one 150 px stride');
  assert.deepEqual(d.art.states, { crouch: 5, blockHigh: 6, blockLow: 7, hurt: 8, falling: 9, down: 10 },
    'the crouch, both rock-horns guards, the hurt and the fall/grounded pair ride the shared states');
  assert.equal(d.art.reactions, 'idle');
  assert.equal(d.name.key, 'slider');
  assert.equal(d.portrait, 'art/fight/slider-0.webp');
  const profile = humanProfile('slider');
  assert.equal(profile.block, true, 'the mandatory defense answers');
  assert.deepEqual(profile.buttons, ['light', 'heavy', 'leadKick', 'rearKick'], 'Light answers the jabs, Heavy answers the Encore, Lead Kick answers Underfoot and the standing knee, and Rear Kick answers the jumping knee');
  assert.equal(profile.jump, false, 'jump stays unavailable');
  assert.equal(profile.dodge, false, 'dodge stays unavailable');
  assert.ok(profile.walkSpeed > 0, 'ground movement is declared');
});

test('the pose registration binds every approved drawing to its measured envelope', () => {
  const idle = registeredPose(SLIDER_POSE_REGISTRATION, 0);
  assert.deepEqual(idle.contact, { table: 'slider' }, 'the stance-A idle keeps the flat standing envelope');
  for (let index = 0; index < 4; index++) {
    const binding = registeredPose(SLIDER_POSE_REGISTRATION, 1 + index);
    assert.deepEqual(binding.contact, { table: 'sliderWalk', entry: index }, `walk cel ${index + 1} keeps its own measured envelope`);
    assert.equal(binding.set, 'slider');
    assert.equal(binding.frame, 1 + index);
  }
  for (const pose of [5, 6, 7, 8, 9, 10]) {
    const binding = registeredPose(SLIDER_POSE_REGISTRATION, pose);
    assert.deepEqual(binding.contact, { table: 'sliderStates', entry: pose }, `state pose ${pose} keeps its own measured envelope`);
    assert.equal(binding.set, 'slider');
    assert.equal(binding.frame, pose, 'the state cels draw their own base-set frames');
  }
});

test('the runtime manifest carries the approved cels at the handoff registration', () => {
  const reg = JSON.parse(readFileSync(new URL('../../handoff/fighters/slider/base-kit-v2/registration.json', import.meta.url), 'utf8')) as {
    frames: Record<string, { file: string; anchor: number[]; scale: number }>;
  };
  // The #947 one-time calibration doubles the staged kit's world scale; the
  // factor and its face-containment control live in the jab ledger.
  const jabLedger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-rock-jabs-v2/runtime-assets.json', import.meta.url), 'utf8')) as
    Array<{ key: string; calibration?: { factor: number } }>;
  const calibration = jabLedger.find(entry => entry.key === 'previewStaging')!.calibration!.factor;
  assert.equal(calibration, 2, 'the staged kit rides one common world-scale factor');
  const names = ['idle-a', 'walk-1', 'walk-2', 'walk-3', 'walk-4', 'crouch', 'guard-standing', 'guard-low', 'hurt', 'falling', 'grounded'];
  for (const [index, name] of names.entries()) {
    const frame = manifest.slider[index]!;
    const source = reg.frames[name]!;
    assert.deepEqual(
      { width: frame.width, height: frame.height, anchorX: frame.anchorX, anchorY: frame.anchorY, scale: frame.scale },
      { width: frame.width, height: frame.height, anchorX: source.anchor[0], anchorY: source.anchor[1], scale: source.scale * calibration },
      `${name} registers the pinned handoff anchor and the calibrated scale`,
    );
  }
  const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-base-kit-v2/runtime-assets.json', import.meta.url), 'utf8')) as
    Array<{ index: number; bbox: number[] }>;
  assert.deepEqual(manifest.slider[9]!.visibleBounds, ledger[9]!.bbox, 'the airborne fall cel registers its measured visible bounds');
  assert.deepEqual(manifest.slider[10]!.visibleBounds, ledger[10]!.bbox, 'the grounded cel registers its measured visible bounds');
  for (const index of [0, 1, 2, 3, 4, 5, 6, 7, 8]) {
    assert.equal(manifest.slider[index]!.visibleBounds, undefined, `the upright cel ${index} keeps its exact anchor placement`);
  }
});

test('the approved cels are certified: pinned sources, lossless WebP, SHA-256 and the rgba ledger', () => {
  type Record = {
    key: string; index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
    rgba_matches_source: boolean; bbox: number[]; sole_above_anchor: number;
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-base-kit-v2/runtime-assets.json', import.meta.url), 'utf8')) as Record[];
  assert.deepEqual(records.map(record => record.index), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(records.map(record => record.id),
    ['slider-idle-a', 'slider-walk-1', 'slider-walk-2', 'slider-walk-3', 'slider-walk-4', 'slider-crouch',
      'slider-guard-standing', 'slider-guard-low', 'slider-hurt', 'slider-falling', 'slider-grounded']);
  const sums = new Map(readFileSync(new URL('../../handoff/fighters/slider/base-kit-v2/checksums.sha256', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path, hash];
    }));
  for (const record of records) {
    assert.equal(record.key, 'slider');
    assert.equal(record.source_revision, '65dff3218e3ff4936a3348ec2f954a4c5c10cb28', record.id);
    assert.equal(record.rgba_matches_source, true, `${record.id}: the decoded runtime pixels match the approved source`);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, record.source);
    assert.equal(record.source_sha256, sums.get(record.source.replace('handoff/fighters/slider/base-kit-v2/', '')),
      `${record.source} must match the pinned sums`);
    const bytes = readFileSync(new URL(`../${record.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L', `${record.runtime} must stay lossless`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, record.runtime);
    assert.deepEqual(
      { width: record.registration.width, height: record.registration.height, anchorX: record.registration.anchorX, anchorY: record.registration.anchorY, scale: record.registration.scale },
      { width: manifest.slider[record.index]!.width, height: manifest.slider[record.index]!.height, anchorX: manifest.slider[record.index]!.anchorX, anchorY: manifest.slider[record.index]!.anchorY, scale: manifest.slider[record.index]!.scale },
      `${record.id} matches the runtime manifest frame`,
    );
    assert.equal(record.sole_above_anchor, 0, `${record.id}: the approved anchor keeps the feet on the ground line`);
  }
});

test('the measured envelopes follow the silhouettes of their own drawings', () => {
  const geometry = combatData.geometry;
  const topOf = (boxes: readonly { top: number }[]): number => Math.max(...boxes.map(box => box.top));
  const flat = geometry.slider;
  assert.equal(topOf(flat), 646.6, 'the stance-A idle envelope reaches the drawn silhouette at the calibrated scale');
  assert.equal(flat[0]!.bottom, 0, 'the envelope starts at the ground line');
  for (let i = 1; i < flat.length; i++) {
    assert.equal(flat[i]!.bottom, flat[i - 1]!.top, `band ${i} continues the envelope`);
  }
  const standingTop = topOf(flat);
  assert.ok(topOf(geometry.sliderStates[5]!) < standingTop * 0.8, 'the crouch envelope stays clearly low');
  assert.equal(geometry.sliderStates[5]![0]!.bottom, 0, 'the crouch envelope starts at the ground line');
  assert.ok(topOf(geometry.sliderStates[6]!) > standingTop * 0.9, 'the standing guard keeps the full standing height');
  assert.ok(topOf(geometry.sliderStates[7]!) < standingTop * 0.8, 'the low guard stays clearly low');
  assert.ok(topOf(geometry.sliderStates[8]!) > standingTop * 0.85, 'the hurt pose keeps a standing reach');
  assert.ok(topOf(geometry.sliderStates[10]!) < 260, 'the grounded silhouette lies low');
  const groundedWidth = geometry.sliderStates[10]!.reduce((width, box) => Math.max(width, box.right - box.left), 0);
  assert.ok(groundedWidth > 700, 'the grounded body spans its drawn width');
  for (let index = 0; index < 4; index++) {
    const boxes = geometry.sliderWalk[index]!;
    assert.equal(boxes[0]!.bottom, 0, `walk cel ${index + 1} keeps the ground line`);
    assert.ok(topOf(boxes) > 640, `walk cel ${index + 1} keeps the standing height`);
  }
  // Every envelope stays inside its drawing's measured world silhouette.
  const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-base-kit-v2/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
  const world = (record: LedgerRecord): Bounds => ({
    left: (record.bbox[0]! - record.registration.anchorX) * record.registration.scale,
    right: (record.bbox[2]! - record.registration.anchorX) * record.registration.scale,
    top: (record.registration.anchorY - record.bbox[1]!) * record.registration.scale,
  });
  const allTables: ReadonlyArray<ReadonlyArray<{ left: number; right: number; top: number }>> =
    [flat, ...Object.values(geometry.sliderStates).map(entry => entry!), ...geometry.sliderWalk];
  const poseRecord = (boxes: ReadonlyArray<{ left: number; right: number; top: number }>): LedgerRecord => {
    const key = boxes === flat ? 0
      : boxes === geometry.sliderStates[5] ? 5
      : boxes === geometry.sliderStates[6] ? 6
      : boxes === geometry.sliderStates[7] ? 7
      : boxes === geometry.sliderStates[8] ? 8
      : boxes === geometry.sliderStates[9] ? 9
      : boxes === geometry.sliderStates[10] ? 10
      : 1 + geometry.sliderWalk.indexOf(boxes as never);
    return ledger[key]!;
  };
  for (const boxes of allTables) {
    const bounds = world(poseRecord(boxes));
    for (const box of boxes) {
      assert.ok(box.left >= bounds.left - 0.2 && box.right <= bounds.right + 0.2 && box.top <= bounds.top + 0.2,
        'the measured envelope stays inside its own drawing');
    }
  }
});

test('the staged Slider holds its six base states through the shared controls', () => {
  const f = humanSliderFixture('street', 500);
  // The stance-A idle holds on the human seat; a static single-pose clip is a stance.
  assert.equal(idleFallbackPose('slider', f.slider, f.s.time, FIGHTERS), 0, 'the idle draws the stance-A cel');
  assert.equal(idleFallbackStatePose('slider', f.slider, FIGHTERS), null, 'no declared state pose while standing free');

  // Sustained advance plays all four distinct walking cels through the live cycle.
  const forwardCels: number[] = [];
  for (let i = 0; i < 90 && forwardCels.length < 4; i++) {
    step(f, frame({ right: true }));
    const cel = idleFallbackWalkPosition('slider', f.slider, FIGHTERS);
    if (cel !== null && !forwardCels.includes(cel)) forwardCels.push(cel);
  }
  assert.deepEqual(forwardCels, [0, 1, 2, 3], 'the sustained advance walks through all four ordered cels');
  assert.equal(idleFallbackStatePose('slider', f.slider, FIGHTERS), null, 'the walk keeps its own clip, not a state pose');
  step(f, idleFightInput());
  assert.equal(idleFallbackWalkPosition('slider', f.slider, FIGHTERS), null, 'stopping keeps the idle stance');

  // Retreat rewinds the same cels: the walk phase replays backward.
  const rewindCels: number[] = [];
  let last = 3;
  for (let i = 0; i < 60 && rewindCels.length < 2; i++) {
    step(f, frame({ left: true }));
    const cel = idleFallbackWalkPosition('slider', f.slider, FIGHTERS);
    if (cel !== null && cel < last) { rewindCels.push(cel); last = cel; }
  }
  assert.ok(rewindCels.length >= 2 && rewindCels[0]! > rewindCels[1]!, 'the retreat rewinds through the same cels in reverse order');
  step(f, idleFightInput());

  // The held crouch takes the four-point pose; release returns to the idle.
  for (let i = 0; i < 12; i++) step(f, frame({ down: true }));
  assert.equal(f.slider.crouch, true, 'the declared crouch grant enters the held stance');
  assert.equal(idleFallbackStatePose('slider', f.slider, FIGHTERS), 5, 'the crouch is the live state pose');
  const low = fighterGeometry(f.slider, false, undefined, 'slider');
  const standingTop = Math.max(...combatData.geometry.slider.map(box => box.top));
  assert.ok(Math.max(...low.hurt.map(box => box.top)) < standingTop * 0.8, 'the live low envelope hugs the crouched silhouette');
  for (let i = 0; i < 12; i++) step(f, idleFightInput());
  assert.equal(f.slider.crouch, false, 'the crouch releases with the held direction');
  assert.equal(idleFallbackStatePose('slider', f.slider, FIGHTERS), null, 'the release returns to the idle stance');

  // The guards: held block takes the standing rock-horns guard, block under
  // held down takes the low guard, release returns to the idle.
  for (let i = 0; i < 12; i++) step(f, frame({ block: true }));
  assert.equal(f.slider.blocking, true, 'the declared block grant guards');
  assert.equal(idleFallbackStatePose('slider', f.slider, FIGHTERS), 6, 'the standing guard pose is live');
  for (let i = 0; i < 12; i++) step(f, frame({ block: true, down: true }));
  assert.equal(idleFallbackStatePose('slider', f.slider, FIGHTERS), 7, 'the low guard pose is live under held down');
  for (let i = 0; i < 12; i++) step(f, idleFightInput());
  assert.equal(f.slider.blocking, false, 'the guard releases');
  assert.equal(idleFallbackStatePose('slider', f.slider, FIGHTERS), null, 'the release returns to the idle stance');
  f.session.dispose();
});

test('buttons outside the staged kit stay refused on the human seat', () => {
  const f = humanSliderFixture('street', 300);
  // The declared Heavy press (#962) starts the approved double-palm Encore from
  // its own reach; the undeclared kick buttons stay refused with no buffered
  // request, exactly like the pre-#962 seat's heavy.
  step(f, frame({}, [press('heavy')]));
  assert.equal(f.slider.action?.kind, 'sliderEncore', 'the declared Heavy starts the standing Encore');
  for (let i = 0; i < 120 && f.slider.action; i++) step(f, idleFightInput());
  assert.equal(f.slider.action, null, 'the Encore recovers to idle');
  assert.ok(f.boxer.hp < f.boxer.maxHp, 'the double palm scores on the real Boxer');
  f.session.dispose();
  const refused = humanSliderFixture('street', 300);
  const boxerHp = refused.boxer.hp;
  // The plain neutral Lead Kick now starts the standing knee (#981); at this
  // staged distance its drawn contact cannot reach the Boxer, so it whiffs.
  // The plain neutral Rear Kick now starts the jumping knee (#982); its
  // airborne contact reaches the Boxer from this gap and lands once.
  step(refused, frame({}, [press('leadKick')]));
  assert.equal(refused.slider.action?.kind, 'sliderKnee', 'the plain Lead Kick starts the standing knee');
  for (let i = 0; i < 90 && refused.slider.action; i++) step(refused, frame({}, []));
  assert.equal(refused.slider.action, null, 'the knee recovers to idle');
  assert.equal(refused.boxer.hp, boxerHp, 'the out-of-reach knee scores nothing');
  const jumpStart = refused.slider.x;
  step(refused, frame({}, [press('rearKick')]));
  const jumpAction = refused.slider.action as { kind?: string } | null;
  assert.equal(jumpAction?.kind, 'sliderKneeJump', 'the plain Rear Kick starts the jumping knee');
  for (let i = 0; i < 90 && refused.slider.action; i++) step(refused, frame({}, []));
  assert.equal(refused.slider.action, null, 'the jumping knee recovers to idle');
  assert.equal(refused.boxer.hp, boxerHp - 14, 'the airborne knee scores the provisional normal damage');
  assert.ok(refused.slider.x > jumpStart, 'the arc carries the root forward');
  // The held Rear Kick never repeats: the settled stance stays idle.
  for (let i = 0; i < 60; i++) step(refused, frame({}, []));
  assert.equal(refused.slider.action, null, 'the held Rear Kick starts no second jump');
  assert.equal(refused.boxer.hp, boxerHp - 14, 'the held Rear Kick scored exactly once');
  // Jump and dodge stay unavailable: the held requests answer nothing.
  step(refused, { ...frame(), jump: true });
  step(refused, { ...frame(), dodge: true });
  for (let i = 0; i < 60; i++) step(refused, idleFightInput());
  assert.equal(refused.slider.y, 0, 'no airborne state appears');
  assert.equal(refused.slider.action, null, 'no action appears');
  refused.session.dispose();
});

test('a human Slider seat starts nothing on either difficulty while contacts still process', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const f = fixture(difficulty, 420);
    const startX = f.slider.x, boxerHp = f.boxer.hp;
    for (let i = 0; i < 600; i++) step(f);
    assert.equal(f.slider.x, startX, `${difficulty}: the idle human Slider never advances`);
    assert.equal(f.slider.action, null, `${difficulty}: the idle human Slider starts no action`);
    assert.equal(f.boxer.hp, boxerHp, `${difficulty}: the idle human Slider scores nothing`);
    f.session.dispose();
  }
});

test('the ordinary hit takes the dedicated hurt pose and clears back to the idle', () => {
  const f = fixture('street', 170);
  // The calibrated scale (#947) keeps the staged silhouette at its approved
  // standing height against the real Boxer, so both the head-height punch and
  // the held-down body strike are ordinary standing contacts.
  const events = strikeAtOpening(f, 'light', { down: true });
  assert.ok(events.some(event => event.type === 'hit' && event.target === 'worker'), 'the low strike lands');
  assert.equal(idleFallbackStatePose('slider', f.slider, FIGHTERS), 8, 'the dedicated hurt pose answers the standing hit');
  settle(f);
  assert.equal(idleFallbackStatePose('slider', f.slider, FIGHTERS), null, 'the hurt clears back to the idle stance');
  assert.ok(f.slider.hp > 0, 'the staged fighter survives the light contact');
  f.session.dispose();
});

test('the ordinary knockdown settles the grounded pose and rises naturally', () => {
  const f = fixture('street', 240);
  // ↓ + back + the front-kick button: the grounded sweep knocks down.
  const { events } = (() => {
    f.slider.stun = 0.5;
    return { events: strike(f, 'leadKick', { down: true, left: true }) };
  })();
  assert.ok(events.some(event => event.type === 'hit' && event.target === 'worker'), 'the sweep lands');
  assert.equal(f.slider.reaction, 'down', 'the shared knockdown reaction applies');
  let grounded = false;
  for (let i = 0; i < 400 && f.s.phase === 'fighting'; i++) {
    const pose = idleFallbackStatePose('slider', f.slider, FIGHTERS);
    if (f.slider.y === 0 && pose === 10) grounded = true;
    step(f);
    if (grounded && f.slider.reaction !== 'down' && f.slider.hurt <= 0 && f.slider.stun <= 0) break;
  }
  assert.ok(grounded, 'the grounded pose settles exactly on the floor');
  assert.equal(idleFallbackStatePose('slider', f.slider, FIGHTERS), null, 'the natural rise returns to the idle stance');
  assert.ok(f.slider.hp > 0, 'the staged fighter gets up');
  f.session.dispose();
});

test('the KO rides the fall and holds the grounded pose through the ending', () => {
  const f = fixture('street', 200);
  f.slider.hp = 8;
  const events = strikeAtOpening(f, 'light', { down: true });
  assert.ok(events.some(event => event.type === 'hit' && event.target === 'worker'), 'the finishing jab lands');
  assert.equal(f.slider.hp, 0, 'the short catalog path reaches zero');
  let airborne = false, grounded = false;
  for (let i = 0; i < 900 && f.s.phase !== 'win'; i++) {
    const pose = idleFallbackStatePose('slider', f.slider, FIGHTERS);
    if (f.slider.y > 0 && pose === 9) airborne = true;
    if (f.slider.y === 0 && pose === 10) grounded = true;
    step(f);
  }
  assert.ok(airborne, 'the KO launch leaves the ground with the falling cel');
  assert.ok(grounded, 'the grounded KO pose settles on the floor');
  assert.equal(f.s.phase, 'win', 'the usual result follows fall → ko → fade');
  f.session.dispose();
});

test('the same registered artwork mirrors across both seats and facings', () => {
  // Seat p2 (facing left): the right-facing kit mirrors to face its opponent.
  const p2 = fixture('street', 500);
  const [rightSeat] = fighterSprites(p2.slider, true, manifest, p2.s.time, null, false, false, undefined, undefined, undefined, 'slider', FIGHTERS);
  assert.equal(rightSeat!.facing, -1, 'the p2 seat mirrors the right-facing kit to face the opponent');
  assert.equal(rightSeat!.category, 'slider');
  assert.equal(rightSeat!.index, 0, 'the stance-A idle draws in either seat');
  const worldIdle = fighterGeometry(p2.slider, true, undefined, 'slider');
  assert.ok(Math.abs(worldIdle.hurt[0]!.bottom - p2.slider.y) < 1e-9, 'the envelope maps to the ground line');
  const width = Math.abs(worldIdle.hurt[0]!.right - worldIdle.hurt[0]!.left);
  assert.ok(Math.abs(width - (combatData.geometry.slider[0]!.right - combatData.geometry.slider[0]!.left)) < 0.2, 'the measured width survives the world mapping');
  p2.session.dispose();
  // Seat p1 (facing right): the same artwork mirrors.
  const p1 = humanSliderFixture('street', 500);
  const [leftSeat] = fighterSprites(p1.slider, false, manifest, p1.s.time, null, false, false, undefined, undefined, undefined, 'slider', FIGHTERS);
  assert.equal(leftSeat!.facing, 1, 'the p1 seat draws the right-facing kit unmirrored');
  const worldMirrored = fighterGeometry(p1.slider, false, undefined, 'slider');
  assert.ok(Math.abs(Math.abs(worldMirrored.hurt[0]!.right - worldMirrored.hurt[0]!.left) - width) < 0.2,
    'the mirrored facing keeps the same measured width');
  // The Encore clip resolves through the same registration in both seats: the
  // contact cel keeps its merged palm zone and the world mapping mirrors it.
  p1.slider.action = { kind: 'sliderEncore', time: 0.35 + 0.07 / 2, connected: false, contacts: [], exec: 1 };
  const encoreDraw = fighterSprites(p1.slider, false, manifest, p1.s.time, null, false, false, undefined, undefined, undefined, 'slider', FIGHTERS);
  assert.equal(encoreDraw[0]!.category, 'sliderEncore', 'the p1 seat draws the encore contact cel');
  assert.equal(encoreDraw[0]!.index, 2, 'the double-hit cel draws at the active window');
  const encoreWorld = fighterGeometry(p1.slider, false, undefined, 'slider');
  assert.ok(Math.abs((encoreWorld.hit[0]!.right - p1.slider.x) - 282.8) < 0.2, 'the palm zone maps to the world front');
  p2.slider.action = { kind: 'sliderEncore', time: 0.35 + 0.07 / 2, connected: false, contacts: [], exec: 2 };
  const encoreMirrored = fighterSprites(p2.slider, true, manifest, p2.s.time, null, false, false, undefined, undefined, undefined, 'slider', FIGHTERS);
  assert.equal(encoreMirrored[0]!.facing, -1, 'the p2 seat mirrors the encore contact cel');
  const encoreMirroredWorld = fighterGeometry(p2.slider, true, undefined, 'slider');
  assert.ok(Math.abs(Math.abs(encoreMirroredWorld.hit[0]!.right - encoreMirroredWorld.hit[0]!.left)
    - (encoreWorld.hit[0]!.right - encoreWorld.hit[0]!.left)) < 0.2, 'the mirrored palm zone keeps its width');
  p1.session.dispose();
  p2.session.dispose();
});

test('the registered identity round-trips through the training-moment codec', () => {
  // The training-moment coverage runs the same pair under the practice flag the
  // codec requires, so the staged seat is captured exactly like a saved moment.
  const match: MatchConfig = { p1: 'boxer', p2: 'slider', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', true, match);
  state.training.dummy = 'idle';
  state.player.x = 430;
  state.worker.x = 600;
  state.player.facing = 1;
  state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && state.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  const f: Fixture = { session, s: state, boxer: state.player, slider: state.worker };
  strikeAtOpening(f, 'light', { down: true });
  // The combo-series memory must clear before the capture: the codec refuses a
  // series without its live action, so the moment stages a settled exchange.
  for (let i = 0; i < 200; i++) step(f);
  assert.equal(state.player.action, null, 'the Boxer action clears before the capture');
  assert.equal(state.series.length, 0, 'the combo series clears before the capture');
  assert.equal(idleFallbackStatePose('slider', f.slider, FIGHTERS), null, 'the exchange settles before the capture');
  const snapshot: TrainingSnapshot = parseTrainingSnapshot(serializeTrainingSnapshot(f.s, { speed: 1, hitboxes: false }));
  const restored = restoreTrainingSnapshot(snapshot);
  assert.equal(restored.match.p2, 'slider', 'the restored moment keeps the staged seat');
  assert.equal(restored.worker.hp, f.slider.hp);
  assert.equal(idleFallbackStatePose('slider', restored.worker, FIGHTERS), null, 'the restored body resolves the same registered idle stance');
  // The restored fight steps under the same rules identity: no rejection, same drift.
  const restoredSession = new FightSession(restored.difficulty, restored.training.enabled, restored, undefined, undefined, FIGHTERS);
  for (let i = 0; i < 30; i++) f.session.stepFrame(idleFightInput());
  for (let i = 0; i < 30; i++) restoredSession.stepFrame(idleFightInput());
  assert.equal(restored.worker.hp, f.slider.hp, 'the restored moment keeps the contacted health');
  assert.ok(Math.abs(restored.worker.x - f.slider.x) < 30, 'the restored body keeps the shared knockback drift');
  f.session.dispose();
  restoredSession.dispose();
});
