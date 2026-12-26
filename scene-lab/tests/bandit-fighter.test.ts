import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { viewerCharacters } from '../src/animation-viewer/catalog.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { idleFallbackPose, idleFallbackStatePose, idleFallbackWalkPosition } from '../src/fight/boxer-animation.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { FIGHTERS, fighterIds, fighterPubliclyPickable, fighterRoster, fighterVitals } from '../src/fight/fighters.ts';
import { humanProfile } from '../src/fight/character.ts';
import { BANDIT_POSE_REGISTRATION, registeredClip, registeredPose } from '../src/fight/pose-registration.ts';
import { validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot, type TrainingSnapshot } from '../src/fight/snapshot.ts';
import { FightReplayRecorder, FightReplayRunner, LOCAL_BUILD, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { fighterSprites } from '../src/fight/sprite.ts';
import { FightSession } from '../src/fight/session.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { BANDIT_SCALE, scaleBoxesBy, scaleFighterDistance } from '../src/fight/fighter-scale.ts';
import { VERSUS_ROSTER } from '../src/game/versus-select.ts';
import { stageById } from '../src/game/route.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, MatchConfig, PressButton } from '../src/fight/types.ts';

const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;

interface Bounds { left: number; right: number; top: number }
interface EnvelopeBox extends Bounds { bottom: number }
interface LedgerRegistration { anchorX: number; anchorY: number; scale: number }
interface LedgerRecord { index: number; bbox: number[]; registration: LedgerRegistration; envelope: EnvelopeBox[] }

interface Fixture {
  session: FightSession;
  s: Fight;
  boxer: Fight['player'];
  bandit: Fight['player'];
}

function fixture(difficulty: 'warmup' | 'street', gap: number): Fixture {
  const match: MatchConfig = { p1: 'boxer', p2: 'bandit', controllers: { p1: 'human', p2: 'human' } };
  const s = createFightState(difficulty, false, match);
  s.player.x = 430;
  s.worker.x = 430 + gap;
  s.player.facing = 1;
  s.worker.facing = -1;
  const session = new FightSession(difficulty, false, s, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  assert.equal(s.phase, 'fighting');
  return { session, s, boxer: s.player, bandit: s.worker };
}

function humanBanditFixture(difficulty: 'warmup' | 'street', gap: number): Fixture {
  const match: MatchConfig = { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } };
  const s = createFightState(difficulty, false, match);
  s.player.x = 430;
  s.worker.x = 430 + gap;
  s.player.facing = 1;
  s.worker.facing = -1;
  const session = new FightSession(difficulty, false, s, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  assert.equal(s.phase, 'fighting');
  return { session, s, boxer: s.worker, bandit: s.player };
}

function cpuBanditFixture(difficulty: 'warmup' | 'street', gap: number): Fixture {
  const match: MatchConfig = { p1: 'boxer', p2: 'bandit', controllers: { p1: 'human', p2: 'ai' } };
  const s = createFightState(difficulty, false, match);
  s.player.x = 430;
  s.worker.x = 430 + gap;
  s.player.facing = 1;
  s.worker.facing = -1;
  const session = new FightSession(difficulty, false, s, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  assert.equal(s.phase, 'fighting');
  return { session, s, boxer: s.player, bandit: s.worker };
}

function step(f: Fixture, boxerInput: FightInput = idleFightInput()): FightEvent[] {
  f.session.stepFrame(boxerInput);
  return [...(f.s.events as FightEvent[])];
}

function stepBoth(f: Fixture, boxerInput: FightInput, banditInput: FightInput): FightEvent[] {
  f.session.stepRound({ p1: boxerInput, p2: banditInput });
  return [...(f.s.events as FightEvent[])];
}

function strike(f: Fixture, button: PressButton, held: Partial<DirectionFrame> = {}): FightEvent[] {
  const events = step(f, frame(held, [press(button)]));
  for (let i = 0; i < 240 && f.boxer.action !== null; i++) events.push(...step(f, frame(held)));
  return events;
}

function strikeAtOpening(f: Fixture, button: PressButton, held: Partial<DirectionFrame> = {}): FightEvent[] {
  f.bandit.stun = 0.5;
  return strike(f, button, held);
}

function settle(f: Fixture): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < 400 && f.s.phase === 'fighting' && (f.bandit.reaction !== null || f.bandit.hurt > 0 || f.bandit.stun > 0); i++) {
    events.push(...step(f));
  }
  return events;
}

test('the released Bandit registers once with the approved kit in the public pickers', () => {
  assert.deepEqual([...fighterIds()].slice(-1), ['angelika'], 'Angelika registers once, after the shipped fighters');
  assert.deepEqual(fighterRoster().filter(id => id === 'bandit'), ['bandit'], 'the released identity joins the player-facing rosters (#1042)');
  assert.equal(VERSUS_ROSTER.includes('bandit'), true, 'the public versus roster offers the released Bandit (#1042)');
  assert.equal(fighterPubliclyPickable('bandit'), true, 'the released declaration joins the pickers (#876, #1042)');
  assert.equal(RULES_IDENTITY_VERSION, 172, 'the staged identity moved the rules identity; the release changes no rule-bearing data');
  const d = FIGHTERS.descriptor('bandit');
  assert.deepEqual(d.publication, { state: 'released' }, 'the release publishes the identity (#1042)');
  assert.deepEqual(d.commands, ['light', 'heavy', 'leadKick', 'rearKick'], 'the declared Light, Heavy, Lead Kick and Rear Kick buttons answer the staged attacks');
  assert.deepEqual(d.grants, ['walk', 'crouch', 'block', 'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow'], 'the base controls and the staged attacks are granted');
  assert.equal(d.policy, 'bandit', 'the released identity names its own CPU policy (#1050)');
  assert.equal(d.getup, 'natural', 'a downed Bandit takes the shared natural rise');
  assert.equal(d.roster, true);
  assert.deepEqual(fighterVitals('bandit'), { hp: combatData.fighters.dummy.hp, walkSpeed: combatData.fighters.dummy.walk },
    'health and speed live in the existing catalog dummy slot');
  assert.equal(d.control, 'worker');
  assert.equal(d.geometry, 'bandit');
  assert.equal(d.art.spriteSet, 'bandit');
  assert.deepEqual(d.art.idle, { poses: [0, 1], durationsMs: [500, 360] }, 'the two idle cels breathe on the pinned timings');
  assert.deepEqual(d.art.walk, { set: 'bandit', poses: [2, 3, 4, 5], stride: scaleFighterDistance('bandit', 144) }, 'the four ordered walking cels play the calibrated stride');
  assert.deepEqual(d.art.states, { crouch: 6, blockHigh: 7, blockLow: 8, hurt: 9, falling: 10, down: 11 },
    'the crouch, both guards, the hurt and the fall/grounded pair ride the shared states');
  assert.equal(d.art.reactions, 'idle');
  assert.equal(d.art.facesLeft, false, 'the right-facing kit declares its facing');
  assert.equal(d.name.key, 'bandit');
  assert.equal(d.portrait, 'art/fight/bandit-0.webp');
  const profile = humanProfile('bandit');
  assert.equal(profile.block, true, 'the mandatory defense answers');
  assert.deepEqual(profile.buttons, ['light', 'heavy', 'leadKick', 'rearKick'], 'the declared Light, Heavy, Lead Kick and Rear Kick buttons answer the staged attacks');
  assert.equal(profile.jump, false, 'jump stays unavailable');
  assert.equal(profile.dodge, false, 'dodge stays unavailable');
  assert.ok(profile.walkSpeed > 0, 'ground movement is declared');
  const banditStory = stageById('bandit');
  assert.deepEqual(banditStory.encounter, { kind: 'fight', opponent: 'Бандит', character: 'bandit', arena: 'mfc-manager-office' },
    'the public Story bandit chapter stages the released Bandit in the manager\'s office (#1042)');
  assert.equal(banditStory.next, 'epilogue', 'the real Bandit victory advances directly to the epilogue');
  assert.equal(stageById('queue').encounter?.character, 'grandma', 'the Story queue chapter released Grandma in #1020');
  const viewer = viewerCharacters().find(character => character.id === 'bandit');
  assert.ok(viewer, 'the shared viewer catalog discovers the staged identity');
  assert.deepEqual(viewer!.scenes.map(scene => scene.id),
    ['banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress', 'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep', 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow', 'idle', 'walkFwd', 'walkBack', 'guard', 'lowGuard', 'crouch', 'hurtLight', 'hurtHeavy', 'down', 'ko'],
    'the viewer exposes the base states and the staged attacks');
});

test('the pose registration binds every approved drawing to its measured envelope', () => {
  for (const pose of [0, 1]) {
    const idle = registeredPose(BANDIT_POSE_REGISTRATION, pose);
    assert.deepEqual(idle.contact, { table: 'bandit' }, `idle cel ${pose} keeps the shared standing envelope`);
    assert.equal(idle.set, 'bandit');
    assert.equal(idle.frame, pose);
  }
  for (let index = 0; index < 4; index++) {
    const binding = registeredPose(BANDIT_POSE_REGISTRATION, 2 + index);
    assert.deepEqual(binding.contact, { table: 'banditWalk', entry: index }, `walk cel ${index + 1} keeps its own measured envelope`);
    assert.equal(binding.set, 'bandit');
    assert.equal(binding.frame, 2 + index);
  }
  for (const pose of [6, 7, 8, 9, 10, 11]) {
    const binding = registeredPose(BANDIT_POSE_REGISTRATION, pose);
    assert.deepEqual(binding.contact, { table: 'banditStates', entry: pose }, `state pose ${pose} keeps its own measured envelope`);
    assert.equal(binding.set, 'bandit');
    assert.equal(binding.frame, pose, 'the state cels draw their own base-set frames');
  }
  const clip = registeredClip(BANDIT_POSE_REGISTRATION, 'banditNearStraight');
  assert.equal(clip.set, 'banditNearStraight', 'the staged near-hand straight owns its registered three-cel clip');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2], 'the clip binds the reused idle, hand-load and near-straight');
  const farClip = registeredClip(BANDIT_POSE_REGISTRATION, 'banditFarStraight');
  assert.equal(farClip.set, 'banditFarStraight', 'the staged far-hand straight owns its registered three-cel clip');
  assert.deepEqual(farClip.poses.map(binding => binding.frame), [0, 1, 2], 'the far clip binds the reused idle, hand-load and far-straight');
  const heavyClip = registeredClip(BANDIT_POSE_REGISTRATION, 'banditHeavyDrop');
  assert.equal(heavyClip.set, 'banditHeavyDrop', 'the staged downward heavy owns its registered three-cel clip');
  assert.deepEqual(heavyClip.poses.map(binding => binding.frame), [0, 1, 2], 'the heavy clip binds the reused idle, hand-load and heavy-drop');
  const kickClip = registeredClip(BANDIT_POSE_REGISTRATION, 'banditShoeNudge');
  assert.equal(kickClip.set, 'banditShoeNudge', 'the staged standing Lead Kick owns its registered three-cel clip');
  assert.deepEqual(kickClip.poses.map(binding => binding.frame), [0, 1, 2], 'the kick clip binds the reused idle, kick-load and shoe-nudge');
  const rearKickClip = registeredClip(BANDIT_POSE_REGISTRATION, 'banditShoePress');
  assert.equal(rearKickClip.set, 'banditShoePress', 'the staged standing Rear Kick owns its registered three-cel clip');
  assert.deepEqual(rearKickClip.poses.map(binding => binding.frame), [0, 1, 2], 'the rear kick clip binds the reused idle, kick-load and shoe-press');
  const lowStraightClip = registeredClip(BANDIT_POSE_REGISTRATION, 'banditLowStraight');
  assert.equal(lowStraightClip.set, 'banditLowStraight', 'the staged crouching light straight owns its registered three-cel clip');
  assert.deepEqual(lowStraightClip.poses.map(binding => binding.frame), [0, 1, 2], 'the crouching clip binds the reused crouch, low-hand-load and low-straight');
  const lowRisingClip = registeredClip(BANDIT_POSE_REGISTRATION, 'banditLowRising');
  assert.equal(lowRisingClip.set, 'banditLowRising', 'the staged crouching rising heavy owns its registered three-cel clip');
  assert.deepEqual(lowRisingClip.poses.map(binding => binding.frame), [0, 1, 2], 'the rising clip binds the reused crouch, low-hand-load and low-rising');
  const lowShoeClip = registeredClip(BANDIT_POSE_REGISTRATION, 'banditLowShoe');
  assert.equal(lowShoeClip.set, 'banditLowShoe', 'the staged crouching Lead Kick owns its registered three-cel clip');
  assert.deepEqual(lowShoeClip.poses.map(binding => binding.frame), [0, 1, 2], 'the low kick clip binds the reused crouch, low-kick-load and low-shoe');
  const lowSweepClip = registeredClip(BANDIT_POSE_REGISTRATION, 'banditLowSweep');
  assert.equal(lowSweepClip.set, 'banditLowSweep', 'the staged crouching Rear Kick sweep owns its registered three-cel clip');
  assert.deepEqual(lowSweepClip.poses.map(binding => binding.frame), [0, 1, 2], 'the sweep clip binds the reused crouch, low-kick-load and low-sweep');
});

test('the runtime manifest carries the approved cels at the handoff registration', () => {
  const reg = JSON.parse(readFileSync(new URL('../../handoff/fighters/bandit/base-v1/registration.json', import.meta.url), 'utf8')) as {
    frames: Record<string, { file: string; anchor: number[]; scale: number }>;
  };
  const names = ['idle-a', 'idle-b', 'walk-1', 'walk-2', 'walk-3', 'walk-4', 'crouch', 'guard-high', 'guard-low', 'hurt', 'fall', 'down'];
  for (const [index, name] of names.entries()) {
    const entry = manifest.bandit[index]!;
    const source = reg.frames[name]!;
    assert.deepEqual(
      { width: entry.width, height: entry.height, anchorX: entry.anchorX, anchorY: entry.anchorY, scale: entry.scale },
      { width: entry.width, height: entry.height, anchorX: source.anchor[0], anchorY: source.anchor[1], scale: source.scale },
      `${name} registers the pinned handoff anchor and scale`,
    );
  }
  const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/bandit-base-v1/runtime-assets.json', import.meta.url), 'utf8')) as
    Array<{ index: number; bbox: number[]; sole_above_anchor: number }>;
  assert.deepEqual(manifest.bandit[10]!.visibleBounds, ledger[10]!.bbox, 'the airborne fall cel registers its measured visible bounds');
  assert.deepEqual(manifest.bandit[11]!.visibleBounds, ledger[11]!.bbox, 'the grounded cel registers its measured visible bounds');
  for (const index of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) {
    assert.equal(manifest.bandit[index]!.visibleBounds, undefined, `the upright cel ${index} keeps its exact anchor placement`);
  }
  assert.equal(ledger[0]!.sole_above_anchor, ledger[1]!.sole_above_anchor, 'both idle cels share the same sole placement without a slide');
});

test('the approved cels are certified: pinned sources, lossless WebP, SHA-256 and the rgba ledger', () => {
  type Record = {
    key: string; index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
    rgba_matches_source: boolean; bbox: number[]; sole_above_anchor: number;
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/bandit-base-v1/runtime-assets.json', import.meta.url), 'utf8')) as Record[];
  assert.deepEqual(records.map(record => record.index), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(records.map(record => record.id),
    ['bandit-idle-a', 'bandit-idle-b', 'bandit-walk-1', 'bandit-walk-2', 'bandit-walk-3', 'bandit-walk-4',
      'bandit-crouch', 'bandit-guard-high', 'bandit-guard-low', 'bandit-hurt', 'bandit-fall', 'bandit-down']);
  const sums = new Map(readFileSync(new URL('../../handoff/fighters/bandit/base-v1/checksums.sha256', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path, hash];
    }));
  for (const record of records) {
    assert.equal(record.key, 'bandit');
    assert.equal(record.source_revision, 'ad48f3abfd6babd7fafeb2f7b5d93ec029cc6190', record.id);
    assert.equal(record.rgba_matches_source, true, `${record.id}: the decoded runtime pixels match the approved source`);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, record.source);
    assert.equal(record.source_sha256, sums.get(`./${record.source.replace('handoff/fighters/bandit/base-v1/', '')}`),
      `${record.source} must match the pinned sums`);
    const bytes = readFileSync(new URL(`../${record.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L', `${record.runtime} must stay lossless`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, record.runtime);
    assert.deepEqual(
      { width: record.registration.width, height: record.registration.height, anchorX: record.registration.anchorX, anchorY: record.registration.anchorY, scale: record.registration.scale },
      { width: manifest.bandit[record.index]!.width, height: manifest.bandit[record.index]!.height, anchorX: manifest.bandit[record.index]!.anchorX, anchorY: manifest.bandit[record.index]!.anchorY, scale: manifest.bandit[record.index]!.scale },
      `${record.id} matches the runtime manifest frame`,
    );
  }
});

test('the measured envelopes follow the silhouettes of their own drawings', () => {
  const geometry = combatData.geometry;
  const topOf = (boxes: readonly { top: number }[]): number => Math.max(...boxes.map(box => box.top));
  const flat = geometry.bandit;
  assert.equal(topOf(flat), 370.9 * BANDIT_SCALE, 'the calibrated idle envelope reaches the drawn silhouette');
  assert.equal(flat[0]!.bottom, 0, 'the envelope starts at the ground line');
  for (let i = 1; i < flat.length; i++) {
    assert.equal(flat[i]!.bottom, flat[i - 1]!.top, `band ${i} continues the envelope`);
  }
  const standingTop = topOf(flat);
  assert.ok(topOf(geometry.banditStates[6]!) < standingTop * 0.85, 'the crouch envelope stays clearly low');
  assert.equal(geometry.banditStates[6]![0]!.bottom, 0, 'the crouch envelope starts at the ground line');
  assert.ok(topOf(geometry.banditStates[7]!) > standingTop * 0.9, 'the standing guard keeps the full standing height');
  assert.ok(topOf(geometry.banditStates[8]!) < standingTop * 0.85, 'the low guard stays clearly low');
  assert.ok(topOf(geometry.banditStates[9]!) > standingTop * 0.9, 'the hurt pose keeps a standing reach');
  assert.ok(topOf(geometry.banditStates[11]!) < 160 * BANDIT_SCALE, 'the grounded silhouette lies low');
  const groundedWidth = geometry.banditStates[11]!.reduce((width, box) => Math.max(width, box.right - box.left), 0);
  assert.ok(groundedWidth > 300 * BANDIT_SCALE, 'the grounded body spans its drawn width');
  for (let index = 0; index < 4; index++) {
    const boxes = geometry.banditWalk[index]!;
    assert.equal(boxes[0]!.bottom, 0, `walk cel ${index + 1} keeps the ground line`);
    assert.ok(topOf(boxes) > 320 * BANDIT_SCALE, `walk cel ${index + 1} keeps the standing height`);
  }
  const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/bandit-base-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
  assert.deepEqual(flat, scaleBoxesBy(ledger[0]!.envelope, BANDIT_SCALE), 'the flat idle envelope is the calibrated idle-a measurement');
  for (let index = 0; index < 4; index++) {
    assert.deepEqual(geometry.banditWalk[index], scaleBoxesBy(ledger[2 + index]!.envelope, BANDIT_SCALE), `walk cel ${index + 1} matches its calibrated ledger bands`);
  }
  for (const pose of [6, 7, 8, 9, 10, 11]) {
    assert.deepEqual(geometry.banditStates[pose], scaleBoxesBy(ledger[pose]!.envelope, BANDIT_SCALE), `state pose ${pose} matches its calibrated ledger bands`);
  }
  const world = (record: LedgerRecord): Bounds => ({
    left: (record.bbox[0]! - record.registration.anchorX) * record.registration.scale * BANDIT_SCALE,
    right: (record.bbox[2]! - record.registration.anchorX) * record.registration.scale * BANDIT_SCALE,
    top: (record.registration.anchorY - record.bbox[1]!) * record.registration.scale * BANDIT_SCALE,
  });
  const allTables: ReadonlyArray<ReadonlyArray<{ left: number; right: number; top: number }>> =
    [flat, ...Object.values(geometry.banditStates).map(entry => entry!), ...geometry.banditWalk];
  const poseRecord = (boxes: ReadonlyArray<{ left: number; right: number; top: number }>): LedgerRecord => {
    const key = boxes === flat ? 0
      : boxes === geometry.banditStates[6] ? 6
      : boxes === geometry.banditStates[7] ? 7
      : boxes === geometry.banditStates[8] ? 8
      : boxes === geometry.banditStates[9] ? 9
      : boxes === geometry.banditStates[10] ? 10
      : boxes === geometry.banditStates[11] ? 11
      : 2 + geometry.banditWalk.indexOf(boxes as never);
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

test('the released Bandit holds its base states through the shared controls', () => {
  const f = humanBanditFixture('street', 500);
  const idle = idleFallbackPose('bandit', f.bandit, f.s.time, FIGHTERS);
  assert.ok(idle === 0 || idle === 1, 'the idle draws one of the two breathing cels');
  assert.equal(idleFallbackStatePose('bandit', f.bandit, FIGHTERS), null, 'no declared state pose while standing free');

  const forwardCels: number[] = [];
  for (let i = 0; i < 90 && forwardCels.length < 4; i++) {
    step(f, frame({ right: true }));
    const cel = idleFallbackWalkPosition('bandit', f.bandit, FIGHTERS);
    if (cel !== null && !forwardCels.includes(cel)) forwardCels.push(cel);
  }
  assert.deepEqual(forwardCels, [0, 1, 2, 3], 'the sustained advance walks through all four ordered cels');
  assert.equal(idleFallbackStatePose('bandit', f.bandit, FIGHTERS), null, 'the walk keeps its own clip, not a state pose');
  step(f, idleFightInput());
  assert.equal(idleFallbackWalkPosition('bandit', f.bandit, FIGHTERS), null, 'stopping keeps the idle stance');

  const rewindCels: number[] = [];
  let last = 3;
  for (let i = 0; i < 60 && rewindCels.length < 2; i++) {
    step(f, frame({ left: true }));
    const cel = idleFallbackWalkPosition('bandit', f.bandit, FIGHTERS);
    if (cel !== null && cel < last) { rewindCels.push(cel); last = cel; }
  }
  assert.ok(rewindCels.length >= 2 && rewindCels[0]! > rewindCels[1]!, 'the retreat rewinds through the same cels in reverse order');
  assert.equal(f.bandit.facing, 1, 'the retreat keeps facing the opponent');
  step(f, idleFightInput());

  for (let i = 0; i < 12; i++) step(f, frame({ down: true }));
  assert.equal(f.bandit.crouch, true, 'the declared crouch grant enters the held stance');
  assert.equal(idleFallbackStatePose('bandit', f.bandit, FIGHTERS), 6, 'the crouch is the live state pose');
  const low = fighterGeometry(f.bandit, false, undefined, 'bandit');
  const standingTop = Math.max(...combatData.geometry.bandit.map(box => box.top));
  assert.ok(Math.max(...low.hurt.map(box => box.top)) < standingTop * 0.85, 'the live low envelope hugs the crouched silhouette');
  for (let i = 0; i < 12; i++) step(f, idleFightInput());
  assert.equal(f.bandit.crouch, false, 'the crouch releases with the held direction');
  assert.equal(idleFallbackStatePose('bandit', f.bandit, FIGHTERS), null, 'the release returns to the idle stance');

  for (let i = 0; i < 12; i++) step(f, frame({ block: true }));
  assert.equal(f.bandit.blocking, true, 'the declared block grant guards');
  assert.equal(idleFallbackStatePose('bandit', f.bandit, FIGHTERS), 7, 'the standing guard pose is live');
  for (let i = 0; i < 12; i++) step(f, frame({ block: true, down: true }));
  assert.equal(idleFallbackStatePose('bandit', f.bandit, FIGHTERS), 8, 'the low guard pose is live under held down');
  for (let i = 0; i < 12; i++) step(f, idleFightInput());
  assert.equal(f.bandit.blocking, false, 'the guard releases');
  assert.equal(idleFallbackStatePose('bandit', f.bandit, FIGHTERS), null, 'the release returns to the idle stance');
  f.session.dispose();
});

test('buttons outside the released kit stay refused on the human seat', () => {
  const refused = humanBanditFixture('street', 500);
  const boxerHp = refused.boxer.hp;
  for (let i = 0; i < 12; i++) step(refused, { ...frame({ down: true }), jump: true });
  for (let i = 0; i < 12; i++) step(refused, { ...frame(), jump: true });
  step(refused, { ...frame(), dodge: true });
  for (let i = 0; i < 60; i++) step(refused, idleFightInput());
  assert.equal(refused.bandit.y, 0, 'no airborne state appears');
  assert.equal(refused.bandit.action, null, 'no action appears');
  assert.equal(refused.boxer.hp, boxerHp, 'the refused buttons score nothing');
  refused.session.dispose();
});

test('a CPU Bandit seat runs its named policy and closes the spawned distance', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const f = cpuBanditFixture(difficulty, 420);
    const startX = f.bandit.x;
    let started = false;
    for (let i = 0; i < 1200 && !started; i++) {
      step(f);
      started = f.bandit.action !== null;
    }
    assert.equal(started, true, `${difficulty}: the named CPU Bandit starts its kit`);
    assert.ok(f.bandit.x < startX, `${difficulty}: the named CPU Bandit closes the gap on foot`);
    f.session.dispose();
  }
});

test('the ordinary hit takes the dedicated hurt pose and clears back to the idle', () => {
  const f = fixture('street', 170);
  const events = strikeAtOpening(f, 'light', { down: true });
  assert.ok(events.some(event => event.type === 'hit' && event.target === 'worker'), 'the low strike lands');
  assert.equal(idleFallbackStatePose('bandit', f.bandit, FIGHTERS), 9, 'the dedicated hurt pose answers the standing hit');
  settle(f);
  assert.equal(idleFallbackStatePose('bandit', f.bandit, FIGHTERS), null, 'the hurt clears back to the idle stance');
  assert.ok(f.bandit.hp > 0, 'the released fighter survives the light contact');
  f.session.dispose();
});

test('holding a guard blocks ordinary contact in either stance and releases to idle', () => {
  const high = fixture('street', 150);
  const highHp = high.bandit.hp;
  const highEvents = stepBoth(high, frame({}, [press('leadKick')]), frame({ block: true }));
  for (let i = 0; i < 120 && high.boxer.action !== null; i++) highEvents.push(...stepBoth(high, frame({}), frame({ block: true })));
  assert.ok(highEvents.some(event => event.type === 'block' && event.target === 'worker'), 'the standing guard blocks the standing kick');
  assert.equal(high.bandit.hp, highHp, 'the blocked contact deals no ordinary damage');
  assert.equal(idleFallbackStatePose('bandit', high.bandit, FIGHTERS), 7, 'the standing guard pose stays live');
  for (let i = 0; i < 12; i++) stepBoth(high, idleFightInput(), frame({ block: true }));
  assert.equal(idleFallbackStatePose('bandit', high.bandit, FIGHTERS), 7, 'the high guard stays live while held');
  for (let i = 0; i < 12; i++) stepBoth(high, idleFightInput(), idleFightInput());
  assert.equal(idleFallbackStatePose('bandit', high.bandit, FIGHTERS), null, 'the guard release returns to idle');
  high.session.dispose();

  const unguarded = fixture('street', 170);
  const unguardedHp = unguarded.bandit.hp;
  const lowPress = frame({ down: true }, [press('light')]);
  const unguardedEvents = stepBoth(unguarded, lowPress, frame({ block: true }));
  for (let i = 0; i < 120 && unguarded.boxer.action !== null; i++) unguardedEvents.push(...stepBoth(unguarded, frame({ down: true }), frame({ block: true })));
  assert.ok(unguardedEvents.some(event => event.type === 'hit' && event.target === 'worker'), 'the standing guard does not cover the low strike');
  assert.ok(unguarded.bandit.hp < unguardedHp, 'the low strike lands on the unguarded low line');
  assert.equal(idleFallbackHurtClears(unguarded), true, 'the hit reaction clears back to idle');
  unguarded.session.dispose();

  const low = fixture('street', 170);
  const lowHp = low.bandit.hp;
  const lowEvents = stepBoth(low, lowPress, frame({ block: true, down: true }));
  for (let i = 0; i < 120 && low.boxer.action !== null; i++) lowEvents.push(...stepBoth(low, frame({ down: true }), frame({ block: true, down: true })));
  assert.equal(idleFallbackStatePose('bandit', low.bandit, FIGHTERS), 8, 'the low guard pose answers the held crouch guard');
  assert.ok(lowEvents.some(event => event.type === 'block' && event.target === 'worker'), 'the low guard blocks the low strike');
  assert.equal(low.bandit.hp, lowHp, 'the low guard keeps the health intact');
  for (let i = 0; i < 12; i++) stepBoth(low, idleFightInput(), idleFightInput());
  assert.equal(idleFallbackStatePose('bandit', low.bandit, FIGHTERS), null, 'the low guard release returns to idle');
  low.session.dispose();
});

function idleFallbackHurtClears(f: Fixture): boolean {
  for (let i = 0; i < 240 && f.s.phase === 'fighting'; i++) {
    if (idleFallbackStatePose('bandit', f.bandit, FIGHTERS) === null) return true;
    stepBoth(f, idleFightInput(), idleFightInput());
  }
  return idleFallbackStatePose('bandit', f.bandit, FIGHTERS) === null;
}

test('the ordinary knockdown settles the grounded pose and rises naturally', () => {
  const f = fixture('street', 240);
  f.bandit.stun = 0.5;
  const events = strike(f, 'leadKick', { down: true, left: true });
  assert.ok(events.some(event => event.type === 'hit' && event.target === 'worker'), 'the sweep lands');
  assert.equal(f.bandit.reaction, 'down', 'the shared knockdown reaction applies');
  let grounded = false;
  for (let i = 0; i < 400 && f.s.phase === 'fighting'; i++) {
    const pose = idleFallbackStatePose('bandit', f.bandit, FIGHTERS);
    if (f.bandit.y === 0 && pose === 11) grounded = true;
    step(f);
    if (grounded && f.bandit.reaction !== 'down' && f.bandit.hurt <= 0 && f.bandit.stun <= 0) break;
  }
  assert.ok(grounded, 'the grounded pose settles exactly on the floor');
  assert.equal(idleFallbackStatePose('bandit', f.bandit, FIGHTERS), null, 'the natural rise returns to the idle stance');
  assert.ok(f.bandit.hp > 0, 'the released fighter gets up');
  f.session.dispose();
});

test('the KO rides the fall and holds the grounded pose through the ending', () => {
  const f = fixture('street', 200);
  f.bandit.hp = 8;
  const events = strikeAtOpening(f, 'light', { down: true });
  assert.ok(events.some(event => event.type === 'hit' && event.target === 'worker'), 'the finishing jab lands');
  assert.equal(f.bandit.hp, 0, 'the short catalog path reaches zero');
  let airborne = false, grounded = false;
  for (let i = 0; i < 900 && f.s.phase !== 'win'; i++) {
    const pose = idleFallbackStatePose('bandit', f.bandit, FIGHTERS);
    if (f.bandit.y > 0 && pose === 10) airborne = true;
    if (f.bandit.y === 0 && pose === 11) grounded = true;
    step(f);
  }
  assert.ok(airborne, 'the KO launch leaves the ground with the falling cel');
  assert.ok(grounded, 'the grounded KO pose settles on the floor');
  assert.equal(f.s.phase, 'win', 'the usual result follows fall → ko → fade');
  f.session.dispose();
});

test('the same registered artwork mirrors across both seats and facings', () => {
  const p2 = fixture('street', 500);
  const [rightSeat] = fighterSprites(p2.bandit, true, manifest, p2.s.time, null, false, false, undefined, undefined, undefined, 'bandit', FIGHTERS);
  assert.equal(rightSeat!.facing, -1, 'the p2 seat mirrors the right-facing kit to face the opponent');
  assert.equal(rightSeat!.category, 'bandit');
  assert.ok(rightSeat!.index === 0 || rightSeat!.index === 1, 'an idle cel draws in either seat');
  const worldIdle = fighterGeometry(p2.bandit, true, undefined, 'bandit');
  assert.ok(Math.abs(worldIdle.hurt[0]!.bottom - p2.bandit.y) < 1e-9, 'the envelope maps to the ground line');
  const width = Math.abs(worldIdle.hurt[0]!.right - worldIdle.hurt[0]!.left);
  assert.ok(Math.abs(width - (combatData.geometry.bandit[0]!.right - combatData.geometry.bandit[0]!.left)) < 0.2, 'the measured width survives the world mapping');
  p2.session.dispose();
  const p1 = humanBanditFixture('street', 500);
  const [leftSeat] = fighterSprites(p1.bandit, false, manifest, p1.s.time, null, false, false, undefined, undefined, undefined, 'bandit', FIGHTERS);
  assert.equal(leftSeat!.facing, 1, 'the p1 seat draws the right-facing kit unmirrored');
  const worldMirrored = fighterGeometry(p1.bandit, false, undefined, 'bandit');
  assert.ok(Math.abs(Math.abs(worldMirrored.hurt[0]!.right - worldMirrored.hurt[0]!.left) - width) < 0.2,
    'the mirrored facing keeps the same measured width');
  p1.session.dispose();
});

test('the registered identity round-trips through the training-moment and replay codecs', () => {
  const match: MatchConfig = { p1: 'boxer', p2: 'bandit', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', true, match);
  state.training.dummy = 'idle';
  state.player.x = 430;
  state.worker.x = 600;
  state.player.facing = 1;
  state.worker.facing = -1;
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  session.start();
  for (let i = 0; i < 400 && state.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
  const f: Fixture = { session, s: state, boxer: state.player, bandit: state.worker };
  strikeAtOpening(f, 'light', { down: true });
  for (let i = 0; i < 200; i++) step(f);
  assert.equal(state.player.action, null, 'the Boxer action clears before the capture');
  assert.equal(state.series.length, 0, 'the combo series clears before the capture');
  assert.equal(idleFallbackStatePose('bandit', f.bandit, FIGHTERS), null, 'the exchange settles before the capture');
  const snapshot: TrainingSnapshot = parseTrainingSnapshot(serializeTrainingSnapshot(f.s, { speed: 1, hitboxes: false }));
  const restored = restoreTrainingSnapshot(snapshot);
  assert.equal(restored.match.p2, 'bandit', 'the restored moment keeps the released seat');
  assert.equal(restored.worker.hp, f.bandit.hp);
  assert.equal(idleFallbackStatePose('bandit', restored.worker, FIGHTERS), null, 'the restored body resolves the same registered idle stance');
  const restoredSession = new FightSession(restored.difficulty, restored.training.enabled, restored, undefined, undefined, FIGHTERS);
  for (let i = 0; i < 30; i++) f.session.stepFrame(idleFightInput());
  for (let i = 0; i < 30; i++) restoredSession.stepFrame(idleFightInput());
  assert.equal(restored.worker.hp, f.bandit.hp, 'the restored moment keeps the contacted health');
  assert.ok(Math.abs(restored.worker.x - f.bandit.x) < 30, 'the restored body keeps the shared knockback drift');
  f.session.dispose();
  restoredSession.dispose();

  const replaySession = new FightSession('street', false, createFightState('street', false, match), undefined, undefined, FIGHTERS);
  replaySession.start();
  const recorder = new FightReplayRecorder({
    difficulty: 'street', training: false, dummy: 'idle', match, build: LOCAL_BUILD, fighters: FIGHTERS,
  }, replaySession.profile());
  recorder.transition('start');
  for (let i = 0; i < 200; i++) {
    replaySession.stepFrame(idleFightInput());
    recorder.record(replaySession.state, idleFightInput());
  }
  const move = frame({ right: true });
  for (let i = 0; i < 90; i++) {
    replaySession.stepFrame(move);
    recorder.record(replaySession.state, move);
  }
  const file = serializeFightReplay(recorder.snapshot(replaySession.state, replaySession.profile()));
  const parsedReplay = parseFightReplay(file, { build: LOCAL_BUILD, fighters: FIGHTERS });
  assert.equal(parsedReplay.config.match?.p2, 'bandit', 'the replay keeps the released Bandit seat identity');
  const runner = new FightReplayRunner(parsedReplay, FIGHTERS);
  runner.run();
  assert.equal(runner.stepIndex, parsedReplay.steps);
  assert.equal(runner.fight.match.p2, 'bandit', 'the replay rebuilds the recorded identity');
  assert.ok(runner.fight.player.x > 430, 'the recorded walk input drove the Boxer seat');
  replaySession.dispose();
});
