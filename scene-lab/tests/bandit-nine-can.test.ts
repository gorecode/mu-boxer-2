import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ATTACK_IDS, BANDIT_ATTACK_IDS, RANGED_ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, fighterSpriteCategories, type FighterDescriptor } from '../src/fight/fighters.ts';
import { AbilityGate } from '../src/fight/abilities.ts';
import { celAt, moves, poseLimit, strikeStarts } from '../src/fight/moves.ts';
import { commandState, lightHandOf, meleeRoute, banditNineCanChord } from '../src/fight/commands.ts';
import { BANDIT_POSE_REGISTRATION, poseContactBoxes, registeredClipPose } from '../src/fight/pose-registration.ts';
import { reusedFrameSource, spriteSets, validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { fighterGeometry } from '../src/fight/geometry.ts';
import { fighterSprites, spriteDrawBounds } from '../src/fight/sprite.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput, seatRuntime } from '../src/fight/state.ts';
import type { FightInput } from '../src/fight/control-input.ts';
import { DummyRecorder } from '../src/fight/dummy-recorder.ts';
import { freePracticeBoundary, prepareFreePractice } from '../src/fight/free-practice.ts';
import { copyTraining } from '../src/fight/model.ts';
import { SnapshotError, parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { checkFightReplay, FightReplayRecorder, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { policyAbilities, policyPaths } from '../src/fight/cpu-policy.ts';
import { policyRouteAudit, PRODUCTION_HUMAN_ONLY } from '../src/fight/officer-routes.ts';
import {
  BANDIT_ATTACKS, BANDIT_CAN_MAX_GAP, BANDIT_CAN_MIN_GAP, BANDIT_HEADLONG_MAX_GAP, BANDIT_HEADLONG_MIN_GAP,
  BANDIT_SKY_MAX_GAP, banditPacing,
} from '../src/fight/bandit-brain.ts';
import { banditNineCanReady } from '../src/fight/bandit-nine-can.ts';
import { BANDIT_SCALE } from '../src/fight/fighter-scale.ts';
import { stepIsolatedScene } from '../src/fight/scene-preview.ts';
import { resolveScene } from '../src/animation-viewer/scenarios.ts';
import { versusGuideEntries, versusEntryName } from '../src/game/versus-guide.ts';
import { characterById } from '../src/animation-viewer/catalog.ts';
import { stageById, temporaryEncounter } from '../src/game/route.ts';
import { ARENAS } from '../src/fight/arenas.ts';
import { changeLocale } from '../src/i18n/index.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import type { DirectionFrame, Fight, Fighter, InputEvent, PressButton, Seat } from '../src/fight/types.ts';

/**
 * Bandit's Red '9' can and small recovery («Красная девятка», #1130): pinned
 * specials-v1 art at 8e40da65 (`can-draw`, `can-tear`, `can-heal` + supplied
 * left-facing `can-draw-left`, `can-tear-left`, `can-heal-left` with upright white
 * 9, and exact reuse of base `idle-a` recovery). One charge per round spent at
 * reveal; one 8% max-HP heal rounded to integer HP and capped at max HP at the
 * `can-heal` completion frame (0.58 s = clip windup); no defensive coverage;
 * hit before completion prevents heal without refunding the revealed charge;
 * max HP refuses without spending; KO/pause/hitstop/double input/round reset
 * rules; snapshot and `copyTraining` round-trips; named production `bandit` CPU
 * sub-half-HP interruptible-separation gamble in all declared seats.
 */

const DT = 1 / 120;
const SOURCE_REVISION = '8e40da6592e39c32f3042b4ac9146d1f765c2b79';
const NINE_NORMALS = [
  'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress',
  'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep',
] as const;
const ALL_ATTACKS = [...NINE_NORMALS, 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow'] as const;
const tuning = combatData.banditNineCan;
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

interface SlotRecord {
  key: string; index: number; pose: string; phase: string; ms: number; duration: number;
  source: string; source_revision: string; source_sha256: string;
  source_sheet?: string; source_sheet_sha256?: string;
  calibration: number; runtime: string; runtime_sha256: string;
  decoded_rgba_sha256: string; rgba_matches_source: boolean;
  reusedFrom: { category: string; index: number } | null;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
}
interface LeftSlotRecord extends SlotRecord {
  drawFaces: string; canvasScaleX: number; poseSlot: number; forPose: string;
  hurtImageSpace: Array<{ left: number; bottom: number; right: number; top: number }>;
}

const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/bandit-nine-can-v1/runtime-assets.json', import.meta.url), 'utf8')) as {
  key: string; leftKey: string; issue: number; source_revision: string; calibration: number;
  directionalOverrides: Record<string, { left: string }>;
  slots: SlotRecord[]; leftSlots: LeftSlotRecord[];
  reusedFrames: [string, number, string, number][];
  uniqueWebps: { slot: number; path: string; sha256: string }[];
  leftUniqueWebps: { slot: number; path: string; sha256: string }[];
  nineCanTuning: typeof tuning;
};
const manifest = validateSpriteManifest(manifestJson);
const pinnedSums = new Map(readFileSync(new URL('../../handoff/fighters/bandit/specials-v1/SHA256SUMS', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => {
    const [hash, path] = line.trim().split(/\s+/);
    return [path!.replace('./', ''), hash!] as const;
  }));

const dirFrame = (held: Partial<DirectionFrame> = {}): DirectionFrame => ({ ...directionFrame(idleInput()), ...held });
function input(held: Partial<DirectionFrame> = {}, events: InputEvent[] = [], extra: Partial<FightInput> = {}): FightInput {
  return {
    held: { left: false, right: false, down: false, up: false, block: false, ...held },
    events: [{ type: 'directions', frame: dirFrame(held) }, ...events],
    jump: false, dodge: false, ...extra,
  };
}
const idle = (): FightInput => input();
const press = (button: PressButton): InputEvent => ({ type: 'press', button });

/** Relative Forward → Back + Heavy sequence: 4 held frames each tap, 2 neutral frames between, Heavy at end of Back tap. */
function canSteps(facing: number, holdBack = true, stepHold = 4): FightInput[] {
  const forward = facing === 1 ? { right: true } : { left: true };
  const back = facing === 1 ? { left: true } : { right: true };
  const last = holdBack ? back : {};
  return [
    ...Array.from({ length: stepHold }, () => input(forward)),
    input(), input(),
    ...Array.from({ length: stepHold }, () => input(back)),
    input(last, [press('heavy')]),
  ];
}

interface Fixture {
  s: Fight; session: FightSession; seat: Seat; meSlot: 'player' | 'worker'; otherSlot: 'player' | 'worker';
  me: Fighter; other: Fighter;
  step: (canInput?: FightInput, otherInput?: FightInput) => void;
  steps: (count: number, canInput?: FightInput, otherInput?: FightInput) => void;
}

function stage(seat: Seat, gap: number, options: { onLeft?: boolean; difficulty?: Difficulty; training?: boolean } = {}): Fixture {
  const onLeft = options.onLeft ?? true, difficulty = options.difficulty ?? 'street', training = options.training ?? false;
  const match = seat === 'p1'
    ? { p1: 'bandit' as const, p2: 'boxer' as const, controllers: { p1: 'human' as const, p2: 'human' as const } }
    : { p1: 'boxer' as const, p2: 'bandit' as const, controllers: { p1: 'human' as const, p2: 'human' as const } };
  const s = createFightState(difficulty, training, match, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  const session = new FightSession(difficulty, training, s, undefined, undefined, FIGHTERS);
  const meSlot = seat === 'p1' ? 'player' : 'worker', otherSlot = seat === 'p1' ? 'worker' : 'player';
  if (onLeft) {
    s[meSlot].x = 400; s[meSlot].facing = 1; s[otherSlot].x = 400 + gap; s[otherSlot].facing = -1;
  } else {
    s[meSlot].x = 1200; s[meSlot].facing = -1; s[otherSlot].x = 1200 - gap; s[otherSlot].facing = 1;
  }
  const step = (canInput = idle(), otherInput = idle()) => {
    if (seat === 'p1') session.stepRound({ p1: canInput, p2: otherInput });
    else session.stepRound({ p1: otherInput, p2: canInput });
  };
  return {
    s, session, seat, meSlot, otherSlot, me: s[meSlot], other: s[otherSlot], step,
    steps: (count, canInput = idle(), otherInput = idle()) => { for (let i = 0; i < count; i++) step(canInput, otherInput); },
  };
}

function startCan(f: Fixture, holdBack = true): void {
  for (const sample of canSteps(f.me.facing, holdBack)) f.step(sample);
  assert.equal(f.me.action?.kind, 'banditNineCan', 'chord started Red 9 can');
}

const expectedHeal = (maxHp: number, hp: number): number =>
  Math.max(0, Math.min(maxHp - hp, Math.max(1, Math.round(maxHp * combatData.banditNineCan.healShare))));

function cpuStage(banditSeat: Seat, gap: number, options: { difficulty?: Difficulty; seed?: number; onLeft?: boolean; training?: boolean } = {}) {
  const difficulty = options.difficulty ?? 'street', onLeft = options.onLeft ?? true;
  const match = banditSeat === 'p1'
    ? { p1: 'bandit' as const, p2: 'boxer' as const, controllers: { p1: 'ai' as const, p2: 'human' as const } }
    : { p1: 'boxer' as const, p2: 'bandit' as const, controllers: { p1: 'human' as const, p2: 'ai' as const } };
  const s = createFightState(difficulty, options.training ?? false, match, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  if (options.training && banditSeat === 'p2') s.training.dummy = 'cpu';
  const seed = options.seed ?? 7;
  s.bandit[banditSeat].seed = seed; s.bandit[banditSeat].rngState = seed;
  const session = new FightSession(difficulty, options.training ?? false, s, undefined, undefined, FIGHTERS, { p1: seed, p2: seed });
  const meSlot: 'player' | 'worker' = banditSeat === 'p1' ? 'player' : 'worker', otherSlot: 'player' | 'worker' = banditSeat === 'p1' ? 'worker' : 'player';
  if (onLeft) { s[meSlot].x = 300; s[meSlot].facing = 1; s[otherSlot].x = 300 + gap; s[otherSlot].facing = -1; }
  else { s[meSlot].x = 1300; s[meSlot].facing = -1; s[otherSlot].x = 1300 - gap; s[otherSlot].facing = 1; }
  const me = s[meSlot], p = s[otherSlot];
  const step = (humanSample: FightInput = idle()) => {
    if (banditSeat === 'p1') session.stepRound({ p1: idle(), p2: humanSample });
    else session.stepFrame(humanSample);
  };
  return { s, session, seat: banditSeat, me, p, step, meSlot, otherSlot };
}

test('Red 9 can joins Bandit catalog with nine normals intact, exact phase/ledger art and rules 168', () => {
  assert.equal(RULES_IDENTITY_VERSION, 179);
  assert.ok(ATTACK_IDS.includes('banditNineCan'));
  assert.ok(BANDIT_ATTACK_IDS.includes('banditNineCan'));
  assert.ok(RANGED_ATTACK_IDS.includes('banditNineCan'), 'non-strike active cel like Umbrella Flight: no melee strike zones');
  assert.deepEqual(BANDIT_ATTACK_IDS, ALL_ATTACKS);
  assert.deepEqual([...fighterAttackGrants('bandit')], ALL_ATTACKS);
  assert.deepEqual([...BANDIT_ATTACKS], [...NINE_NORMALS], 'all nine normal slots unchanged');
  assert.deepEqual(FIGHTERS.descriptor('bandit').grants, ['walk', 'crouch', 'block', ...ALL_ATTACKS]);
  assert.deepEqual(meleeRoute('banditNineCan'), { stance: 'standing', entry: 'standalone', transition: 'hold' });
  assert.equal(lightHandOf('banditNineCan'), null, 'never spends a light hand slot');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('banditNineCan')), false, 'joins no finite combo recipe');
  assert.equal(poseLimit('banditNineCan'), spriteSets.banditNineCan.count - 1);
  assert.equal(spriteSets.banditNineCan.count, 5);
  assert.equal(spriteSets.banditNineCanLeft.count, 3);
  assert.ok(fighterSpriteCategories('bandit').includes('banditNineCan'));
  assert.ok(fighterSpriteCategories('bandit').includes('banditNineCanLeft'), 'hosts preload left unmirrored can set');

  assert.deepEqual(tuning, { healShare: 0.08, chargesPerRound: 1, completion: 0.58, cpuHpShare: 0.5 });
  assert.deepEqual(ledger.nineCanTuning, tuning);
  const m = moves.banditNineCan;
  assert.ok(m.cels.every(cel => cel.hit.length === 0), 'no cel of the sequence carries a melee strike zone');
  assert.equal(m.damage, 0);
  assert.ok(Math.abs(m.windup - tuning.completion) < 1e-9, 'completion frame is exact clip windup boundary');
  assert.ok(Math.abs(m.windup - 0.58) < 1e-9);
  assert.equal(m.active, 0.27);
  assert.ok(Math.abs(m.recovery - 0.43) < 1e-9, 'recovery totals preview 0.43 s');
  assert.equal(m.cels[0]!.phase, 'windup'); assert.equal(m.cels[0]!.duration, 0.26);
  assert.equal(m.cels[1]!.phase, 'windup'); assert.equal(m.cels[1]!.duration, 0.32);
  assert.equal(m.cels[2]!.phase, 'active'); assert.equal(m.cels[2]!.duration, 0.27);
  for (let t = 0; t <= m.windup + m.active + m.recovery; t += DT) assert.deepEqual(celAt('banditNineCan', t, moves).cel.hit, []);
  assert.deepEqual(strikeStarts('banditNineCan', m.cels), []);
  assert.equal(combatData.moves.banditNineCan.damage, 0);

  // Ledger pins source hashes, sheet hashes, calibration, lossless WebP bytes and exact reuse.
  assert.equal(ledger.key, 'banditNineCan'); assert.equal(ledger.leftKey, 'banditNineCanLeft');
  assert.equal(ledger.issue, 1130); assert.equal(ledger.source_revision, SOURCE_REVISION);
  assert.equal(ledger.calibration, 1);
  const projectRoot = new URL('../../', import.meta.url);
  for (const record of [...ledger.slots, ...ledger.leftSlots]) {
    const sourceBytes = readFileSync(new URL(record.source, projectRoot));
    assert.equal(sha256(sourceBytes), record.source_sha256, `${record.pose} source sha256`);
    assert.equal(record.source_revision, SOURCE_REVISION);
    assert.equal(record.calibration, 1);
    assert.equal(pinnedSums.get(record.source.replace('handoff/fighters/bandit/specials-v1/', '')), record.source_sha256);
    if (record.source_sheet) {
      assert.equal(sha256(readFileSync(new URL(record.source_sheet, projectRoot))), record.source_sheet_sha256, `${record.pose} sheet sha256`);
    }
    const runtimeBytes = readFileSync(new URL(record.runtime, projectRoot));
    assert.equal(sha256(runtimeBytes), record.runtime_sha256, `${record.pose} runtime WebP sha256`);
    assert.equal(runtimeBytes.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(runtimeBytes.subarray(8, 12).toString('ascii'), 'WEBP', 'hydrated runtime WebP, not LFS pointer');
    assert.equal(record.rgba_matches_source, true);
  }
  assert.deepEqual(ledger.directionalOverrides, {
    'can-draw': { left: 'can-draw-left' }, 'can-tear': { left: 'can-tear-left' }, 'can-heal': { left: 'can-heal-left' },
  });
  assert.deepEqual(ledger.reusedFrames, [['banditNineCan', 3, 'bandit', 0], ['banditNineCan', 4, 'bandit', 0]]);
  assert.deepEqual(manifest.banditNineCan, ledger.slots.map(record => record.registration));
  assert.deepEqual(manifest.banditNineCanLeft, ledger.leftSlots.map(record => record.registration));
  for (const [set, index, srcSet, srcIndex] of ledger.reusedFrames) {
    assert.deepEqual(reusedFrameSource(set as keyof typeof spriteSets, index), { category: srcSet, index: srcIndex });
  }
  for (let pose = 0; pose < 5; pose++) {
    const binding = registeredClipPose(BANDIT_POSE_REGISTRATION, 'banditNineCan', pose);
    assert.equal(binding.set, 'banditNineCan'); assert.equal(binding.frame, pose); assert.equal(binding.pose, pose);
    assert.ok(poseContactBoxes(binding.contact).length > 0);
  }
});

test('supplied left-facing drawings are genuine left art with upright 9: unflipped draw and exact matching hurt envelope', () => {
  const reg = JSON.parse(readFileSync(new URL('../../handoff/fighters/bandit/specials-v1/registration.json', import.meta.url), 'utf8')) as {
    frames: Record<string, { anchor: [number, number]; scale: number; drawFaces?: string; segments: Record<string, [[number, number], [number, number]]> }>;
  };
  for (const name of ['can-draw', 'can-tear', 'can-heal']) {
    const right = reg.frames[name]!, left = reg.frames[`${name}-left`]!;
    // eye-to-chin dx > 0 faces right in image; dx < 0 faces left in image.
    assert.ok(right.segments['eye-to-chin']![1][0] - right.segments['eye-to-chin']![0][0] > 0, `${name} faces right in image`);
    assert.ok(left.segments['eye-to-chin']![1][0] - left.segments['eye-to-chin']![0][0] < 0, `${name}-left faces left in image`);
    assert.equal(left.drawFaces, 'left');
  }

  for (const pose of [0, 1, 2]) {
    const rec = ledger.leftSlots[pose]!;
    for (const facing of [1, -1] as const) {
      const f = createFightState('street', false, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS).player;
      f.x = 800; f.facing = facing; f.action = { kind: 'banditNineCan', time: 0.02 + rec.poseSlot * 0.1, connected: false, exec: 1 };
      // Place at exact start of the target pose's slot in baseline clip.
      f.action.time = moves.banditNineCan.cels.slice(0, pose).reduce((sum, c) => sum + c.duration, 0) + 0.02;
      const draws = fighterSprites(f, true, manifest, 0, null, true, false, undefined, undefined, moves, 'bandit', FIGHTERS);
      assert.equal(draws.length, 1);
      const draw = draws[0]!, bounds = spriteDrawBounds(draw);
      const geom = fighterGeometry(f, true, moves, 'bandit', FIGHTERS);
      assert.equal(geom.hit.length, 0, 'no melee hit zone at any time');
      assert.ok(geom.hurt.length > 0);
      if (facing === -1) {
        assert.equal(draw.category, 'banditNineCanLeft', `left model facing draws banditNineCanLeft for pose ${pose}`);
        assert.equal(draw.index, pose);
        assert.equal(draw.facing, 1, 'canvas scaleX is 1: left drawing is NOT mirrored again, white 9 stays upright');
        assert.deepEqual(draw.frame, { ...manifest.banditNineCanLeft[pose]!, scale: manifest.banditNineCanLeft[pose]!.scale * BANDIT_SCALE });
        // Every hurt box maps back to the ledger's image-space measurement of the unflipped drawing at runtime scale.
        const expectedWorld = rec.hurtImageSpace.map(b => ({
          left: f.x + b.left * BANDIT_SCALE, right: f.x + b.right * BANDIT_SCALE,
          bottom: f.y + b.bottom * BANDIT_SCALE, top: f.y + b.top * BANDIT_SCALE,
        }));
        assert.equal(geom.hurt.length, expectedWorld.length);
        for (let i = 0; i < expectedWorld.length; i++) {
          const got = geom.hurt[i]!, exp = expectedWorld[i]!;
          assert.ok(Math.abs(got.left - exp.left) <= 0.11 && Math.abs(got.right - exp.right) <= 0.11, `pose ${pose} hurt[${i}] x exact`);
          assert.ok(Math.abs(got.bottom - exp.bottom) <= 0.11 && Math.abs(got.top - exp.top) <= 0.11, `pose ${pose} hurt[${i}] y exact`);
          // Drawn world silhouette bounds contain every hurt box (drawn anchor never shifted away from root here).
          const canvasTop = combatData.arena.ground - got.top, canvasBottom = combatData.arena.ground - got.bottom;
          assert.ok(got.left >= bounds.left - 1 && got.right <= bounds.right + 1, `pose ${pose} hurt inside drawn x silhouette`);
          assert.ok(canvasTop >= bounds.top - 1 && canvasBottom <= bounds.bottom + 1, `pose ${pose} hurt inside drawn y silhouette`);
        }
      } else {
        assert.equal(draw.category, 'banditNineCan');
        assert.equal(draw.index, pose);
        assert.equal(draw.facing, 1);
      }
    }
  }
  // Recovery idle-a slots keep ordinary mirrored base art in left facing.
  const f = createFightState('street', false, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS).player;
  f.x = 800; f.facing = -1; f.action = { kind: 'banditNineCan', time: tuning.completion + 0.3, connected: false, exec: 1 };
  const recoveryDraw = fighterSprites(f, true, manifest, 0, null, true, false, undefined, undefined, moves, 'bandit', FIGHTERS)[0]!;
  assert.equal(recoveryDraw.category, 'banditNineCan'); assert.equal(recoveryDraw.index, 3); assert.equal(recoveryDraw.facing, -1);
});

test('real human Forward → Back + Heavy starts once in both seats, both facings, Back held or released, consumes taps and charges heal once', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      for (const holdBack of [false, true]) {
        const f = stage(seat, 600, { onLeft });
        f.me.hp = 40; f.me.maxHp = 90;
        f.step(idle());
        const hand0 = seatRuntime(f.s, seat).lightHand;
        for (const sample of canSteps(f.me.facing, holdBack)) f.step(sample);
        assert.equal(f.me.action?.kind, 'banditNineCan', `${seat}/${onLeft}/holdBack=${holdBack} starts can`);
        assert.equal(seatRuntime(f.s, seat).lightHand, hand0, 'Light hand alternation untouched');
        const commands = seatRuntime(f.s, seat).commands;
        for (const key of ['backForward', 'forwardTap', 'forwardDouble', 'backTap', 'forwardBack'] as const) {
          assert.equal(commands[key], -Infinity, `${key} stamp consumed`);
        }
        assert.equal(f.s.banditNineCan.seats[f.meSlot].charge, 0, 'charge spent at reveal');
        assert.equal(f.s.banditNineCan.seats[f.meSlot].pendingExec, f.me.action!.exec, 'pending heal bound to live exec');

        // Step until the exact first step whose action.time reaches completion.
        let healedAtActionTime = -1;
        for (let i = 0; i < 120 && f.s.banditNineCan.seats[f.meSlot].pendingExec !== 0; i++) {
          f.step(idle(), idle());
          if (f.s.banditNineCan.seats[f.meSlot].pendingExec === 0) healedAtActionTime = f.me.action?.time ?? -1;
        }
        assert.ok(healedAtActionTime >= tuning.completion && healedAtActionTime < tuning.completion + DT + 1e-6,
          `heal paid at named completion frame (action.time ${healedAtActionTime})`);
        assert.equal(f.me.hp, 47, '8% of 90 max HP rounds to +7 HP (40 -> 47)');
        assert.equal(f.s.banditNineCan.seats[f.meSlot].lastHeal, 7);
        assert.ok(f.s.banditNineCan.seats[f.meSlot].healedExec > 0);

        // Run out the full recovery and far beyond: never heals a second time, never strikes opponent.
        const hpAfterHeal = f.me.hp, otherHp0 = f.other.hp;
        f.steps(400, idle(), idle());
        assert.equal(f.me.action, null, 'sequence finished cleanly to neutral');
        assert.equal(f.me.hp, hpAfterHeal, 'heals exactly once per can');
        assert.equal(f.other.hp, otherHp0, 'can sequence deals zero damage to opponent');
        assert.equal(f.s.banditNineCan.seats[f.meSlot].charge, 0);
        f.session.dispose();
      }
    }
  }
});

test('history edges, facing reversal, priority against sibling specials and all nine normal slots stay independent', () => {
  // Predicate refuses held Forward / Down / Up / block / both sides / air / stale window and consumes nothing on denial.
  const cs = commandState();
  cs.facing = 1; cs.forwardTap = 10; cs.forwardBack = 10.1; cs.backTap = 10.1;
  assert.equal(banditNineCanChord(cs, { ...idleInput(), right: true }, 1, 10.2, true), false, 'held Forward refuses');
  assert.equal(cs.forwardBack, 10.1, 'denied chord keeps forwardBack');
  assert.equal(banditNineCanChord(cs, { ...idleInput(), down: true }, 1, 10.2, true), false);
  assert.equal(cs.forwardBack, 10.1);
  assert.equal(banditNineCanChord(cs, { ...idleInput(), up: true }, 1, 10.2, true), false);
  assert.equal(banditNineCanChord(cs, { ...idleInput(), block: true }, 1, 10.2, true), false);
  assert.equal(banditNineCanChord(cs, { ...idleInput(), left: true, right: true }, 1, 10.2, true), false);
  assert.equal(banditNineCanChord(cs, idleInput(), 1, 10.2 + combatData.commands.specialWindow + 0.01, true), false, 'expired window refuses');
  assert.equal(banditNineCanChord(cs, idleInput(), 1, 10.2, false), false, 'airborne refuses');
  assert.equal(banditNineCanChord(cs, idleInput(), 1, 10.2, true), true);
  assert.equal(cs.forwardBack, -Infinity, 'legal chord consumes forwardBack');

  // Expired Forward → Back history falls through to plain Heavy when neutral (held Back cleared first).
  const expired = stage('p1', 600);
  expired.me.hp = 40;
  expired.steps(4, input({ right: true }));
  expired.step(input({ left: true }));
  expired.step(idle());
  expired.steps(80, idle());
  expired.step(input({}, [press('heavy')]));
  assert.equal(expired.me.action?.kind, 'banditHeavyDrop', 'expired chord falls through to ordinary neutral Heavy');
  expired.session.dispose();

  // Sibling special chords and ordinary nine normal slots all keep their own routes.
  const sibling = (dirSeq: Array<Partial<DirectionFrame>>, button: PressButton): string | undefined => {
    const f = stage('p1', 520);
    f.me.hp = 40;
    f.steps(80, idle());
    for (const h of dirSeq) f.step(input(h));
    f.step(input(dirSeq.at(-1) ?? {}, [press(button)]));
    const k = f.me.action?.kind;
    f.session.dispose();
    return k;
  };
  assert.equal(sibling([{ right: true }, { right: true }, {}, { left: true }], 'heavy'), 'banditNineCan');
  assert.equal(sibling([{ left: true }, { left: true }, {}, { right: true }], 'heavy'), 'banditGroundWave', 'Back → Forward + Heavy still Ground Wave');
  assert.equal(sibling([{ right: true }, { right: true }, {}, { left: true }], 'rearKick'), 'banditSkyBelly', 'Forward → Back + Rear Kick still Sky Belly');
  assert.equal(sibling([{ left: true }, { left: true }, {}, { right: true }], 'light'), 'banditBellyShove', 'Back → Forward + Light still Belly Shove');
  assert.equal(sibling([{ right: true }, { right: true }, {}, { right: true }], 'heavy'), 'banditHeadlong', 'Forward → Forward + Heavy still Headlong');
  assert.equal(sibling([{ right: true }, { right: true }, {}, { right: true }], 'leadKick'), 'banditTumble', 'Forward → Forward + Lead Kick still Tumble');
  assert.equal(sibling([{ left: true }, { left: true }, {}, { right: true }], 'rearKick'), 'banditFloorTile', 'Back → Forward + Rear Kick still Floor slab');

  // All nine normal slots answer their declared ordinary triggers.
  const normalExpect: Array<[Partial<DirectionFrame>, PressButton, string]> = [
    [{}, 'light', 'banditNearStraight'],
    [{}, 'heavy', 'banditHeavyDrop'],
    [{}, 'leadKick', 'banditShoeNudge'],
    [{}, 'rearKick', 'banditShoePress'],
    [{ down: true }, 'light', 'banditLowStraight'],
    [{ down: true }, 'heavy', 'banditLowRising'],
    [{ down: true }, 'leadKick', 'banditLowShoe'],
    [{ down: true }, 'rearKick', 'banditLowSweep'],
  ];
  for (const [held, button, expected] of normalExpect) {
    const f = stage('p1', 600);
    f.steps(60, idle());
    if (held.down) { f.steps(4, input(held)); f.step(input(held, [press(button)])); }
    else f.step(input(held, [press(button)]));
    assert.equal(f.me.action?.kind, expected, `${expected} keeps ordinary route`);
    f.session.dispose();
  }
  const far = stage('p1', 600);
  far.step(input({}, [press('light')]));
  assert.equal(far.me.action?.kind, 'banditNearStraight');
  far.steps(200, idle());
  far.step(input({}, [press('light')]));
  assert.equal(far.me.action?.kind, 'banditFarStraight', 'ninth normal far-hand alternation intact');
  far.session.dispose();

  // Facing reversal rebases stale pre-swap history so old absolute taps never combine.
  const rev = stage('p1', 600);
  rev.me.hp = 40;
  rev.steps(4, input({ right: true })); // relative Forward while facing right
  rev.step(idle());
  rev.other.x = rev.me.x - 300; rev.other.facing = 1; // opponent crosses behind -> facing flips to -1
  rev.steps(3, idle());
  assert.equal(rev.me.facing, -1);
  rev.step(input({ right: true }, [press('heavy')])); // old `right` is now Back relative, but history rebased
  assert.notEqual(rev.me.action?.kind, 'banditNineCan', 'pre-swap Forward tap rebased on side change never misfires');
  rev.session.dispose();
});

test('full HP, spent charge, crouch, air, guard, stun, non-fighting phase and missing grant refuse without spending charge', () => {
  // Full HP real chord: refused and charge stays 1 even after buffer window passes.
  const full = stage('p1', 600, { training: false });
  assert.equal(full.me.hp, full.me.maxHp);
  for (const sample of canSteps(1)) full.step(sample, idle());
  assert.notEqual(full.me.action?.kind, 'banditNineCan');
  assert.equal(full.s.banditNineCan.seats.player.charge, 1, 'full HP refusal does not spend charge');
  full.steps(40, idle(), idle());
  assert.equal(full.me.action, null, 'buffered refusal expires without later start');
  assert.equal(full.s.banditNineCan.seats.player.charge, 1);
  assert.equal(new AbilityGate().allows(full.s, 'p1', 'banditNineCan'), false);
  assert.equal(new AbilityGate().eligible(full.s, 'p1', 'banditNineCan'), false);

  // Damage by 1 HP below max makes gate ready immediately; dropping back to full refuses again.
  full.me.hp = full.me.maxHp - 1;
  assert.equal(new AbilityGate().allows(full.s, 'p1', 'banditNineCan'), true);
  assert.equal(banditNineCanReady(full.s, 'player'), true);
  full.me.hp = full.me.maxHp;

  // Gate refusals across live states while below max HP and charged.
  const gate = new AbilityGate();
  const below = stage('p1', 600);
  below.me.hp = 40;
  assert.equal(gate.allows(below.s, 'p1', 'banditNineCan'), true);
  below.me.crouch = true;
  assert.equal(gate.allows(below.s, 'p1', 'banditNineCan'), false, 'crouch refused');
  below.me.crouch = false; below.me.y = 10;
  assert.equal(gate.allows(below.s, 'p1', 'banditNineCan'), false, 'airborne refused');
  below.me.y = 0; below.me.blocking = true;
  assert.equal(gate.allows(below.s, 'p1', 'banditNineCan'), false, 'guard refused');
  below.me.blocking = false; below.me.stun = 0.2;
  assert.equal(gate.allows(below.s, 'p1', 'banditNineCan'), false, 'stun refused');
  below.me.stun = 0; below.s.phase = 'paused';
  assert.equal(gate.allows(below.s, 'p1', 'banditNineCan'), false, 'paused phase refused');
  below.s.phase = 'fighting';
  assert.equal(gate.allows(below.s, 'p1', 'banditNineCan'), true);
  assert.equal(below.s.banditNineCan.seats.player.charge, 1, 'all gate refusals left charge untouched');
  full.session.dispose(); below.session.dispose();

  // Ungranted Bandit never starts nine-can even below half HP.
  const desc = FIGHTERS.descriptor('bandit');
  const noCan: FighterDescriptor = { ...desc, id: 'bandit-no-can', grants: desc.grants.filter(g => g !== 'banditNineCan') };
  const reg = defineFighterRegistry([noCan, FIGHTERS.descriptor('boxer')]);
  const s = createFightState('street', false, { p1: noCan.id, p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, reg);
  s.phase = 'fighting'; s.countdown = 0; s.player.hp = 30;
  const session = new FightSession('street', false, s, undefined, undefined, reg);
  const customGate = new AbilityGate(() => moves, reg);
  assert.equal(customGate.allows(s, 'p1', 'banditNineCan'), false);
  for (const sample of canSteps(1)) session.stepRound({ p1: sample, p2: idle() });
  assert.notEqual(s.player.action?.kind, 'banditNineCan');
  assert.equal(s.banditNineCan.seats.player.charge, 1);
  session.dispose();
});

test('no defensive coverage and no melee strike throughout sequence; max HP cap heals only missing HP', () => {
  const f = stage('p1', 600, { onLeft: true });
  f.me.hp = 44;
  startCan(f);
  let sawBlockingFalse = true, sawHitZone = false;
  for (let i = 0; i < 180; i++) {
    f.step(input({ block: true }), idle()); // hold guard and mash buttons during sequence
    if (f.me.action?.kind === 'banditNineCan' && f.me.blocking) sawBlockingFalse = false;
    if (fighterGeometry(f.me, true, moves, 'bandit', FIGHTERS).hit.length > 0) sawHitZone = true;
  }
  assert.equal(sawBlockingFalse, true, 'holding Block never raises guard during nine-can');
  assert.equal(sawHitZone, false, 'never produces any melee hit zone');
  assert.equal(f.me.hp, 44 + expectedHeal(f.me.maxHp, 44));
  assert.equal(f.other.hp, f.other.maxHp, 'opponent untouched by nine-can');

  // Near-max HP heals only the missing HP (2 HP missing -> +2 to exactly maxHp).
  const cap = stage('p1', 600);
  cap.me.hp = cap.me.maxHp - 2;
  startCan(cap);
  cap.steps(120, idle(), idle());
  assert.equal(cap.me.hp, cap.me.maxHp, 'capped exactly at max HP without overheal');
  assert.equal(cap.s.banditNineCan.seats.player.lastHeal, 2, 'records actual HP restored (2)');
  cap.session.dispose(); f.session.dispose();
});

test('interruption before completion prevents healing but keeps revealed charge spent; intended defensive answer works in both facings', () => {
  for (const onLeft of [true, false]) {
    for (const interruptAt of ['can-draw', 'can-tear']) {
      const f = stage('p1', 180, { onLeft });
      f.me.hp = 40;
      startCan(f);
      // Advance into target phase before opponent's real strike lands.
      const targetTime = interruptAt === 'can-draw' ? 0.08 : 0.42;
      f.steps(Math.floor((targetTime - f.me.action!.time) / DT), idle(), idle());
      assert.ok(f.me.action && f.me.action.time < tuning.completion, `still before completion in ${interruptAt}`);
      // Opponent closes with real neutral Light jab (Boxer p2 neutral `light` -> jab) — strike lands before 0.58 s.
      f.step(idle(), input({}, [press('light')]));
      let interrupted = false;
      for (let i = 0; i < 30 && !interrupted; i++) {
        f.step(idle(), idle());
        if (f.me.action === null && f.me.hp < 40) interrupted = true;
      }
      assert.equal(interrupted, true, `opponent real jab interrupted ${interruptAt}`);
      assert.equal(f.me.hp, 40 - 9, 'Bandit took real jab damage');
      assert.equal(f.s.banditNineCan.seats[f.meSlot].pendingExec, 0, 'pending heal cleared by interruption');
      assert.equal(f.s.banditNineCan.seats[f.meSlot].charge, 0, 'revealed can charge stays spent after failed gamble');
      const hpAfterInterrupt = f.me.hp;
      f.steps(240, idle(), idle());
      assert.equal(f.me.hp, hpAfterInterrupt, 'zero heal arrives after interruption');

      // Trying chord again after recovery refuses with spent charge even while hurt.
      for (const sample of canSteps(f.me.facing)) f.step(sample, idle());
      assert.notEqual(f.me.action?.kind, 'banditNineCan', 'no second can in the same round');
      assert.equal(f.me.hp, hpAfterInterrupt);
      f.session.dispose();
    }
  }
});

test('a real strike landing on the exact completion boundary step interrupts before heal applies', () => {
  // Measure baseline completion-crossing step index from cast start (counting steps after cast started).
  const probe = stage('p1', 180);
  probe.me.hp = 40;
  startCan(probe);
  const exec = probe.me.action!.exec;
  let crossingStep = -1;
  for (let i = 1; i < 120; i++) {
    probe.step(idle(), idle());
    if (probe.s.banditNineCan.seats.player.healedExec === exec) { crossingStep = i; break; }
  }
  assert.ok(crossingStep > 0, 'baseline heal step found');
  probe.session.dispose();

  // Search real opponent press delays whose jab contact lands on that exact crossing step.
  let matched: { delay: number; f: Fixture } | null = null;
  for (let delay = crossingStep - 14; delay <= crossingStep; delay++) {
    if (delay < 0) continue;
    const f = stage('p1', 180);
    f.me.hp = 40;
    startCan(f);
    for (let i = 1; i < delay; i++) f.step(idle(), idle());
    f.step(idle(), input({}, [press('light')]));
    let hitAt = -1;
    for (let i = delay + 1; i < crossingStep + 20; i++) {
      f.step(idle(), idle());
      if (f.s.events.some(e => e.type === 'hit' && e.target === 'player')) { hitAt = i; break; }
    }
    if (hitAt === crossingStep) { matched = { delay, f }; break; }
    f.session.dispose();
  }
  assert.ok(matched !== null, `found a real strike landing exactly on completion step ${crossingStep}`);
  const f = matched!.f;
  assert.equal(f.me.action, null, 'cast interrupted on completion step');
  assert.equal(f.s.banditNineCan.seats.player.pendingExec, 0, 'no pending heal left');
  assert.equal(f.s.banditNineCan.seats.player.healedExec, 0, 'heal never paid');
  assert.equal(f.s.banditNineCan.seats.player.lastHeal, 0, 'lastHeal stays 0');
  assert.equal(f.me.hp, 40 - 9, 'HP reflects the strike damage only, no healing');
  f.steps(120, idle(), idle());
  assert.equal(f.me.hp, 40 - 9, 'no delayed heal arrives later');
  f.session.dispose();
});

test('interruption after heal event leaves healed HP minus later damage and never pays twice', () => {
  const f = stage('p1', 420);
  f.me.hp = 40;
  startCan(f);
  f.steps(80, idle(), idle());
  assert.equal(f.me.hp, 59, 'heal completed before later interruption');
  assert.equal(f.s.banditNineCan.seats.player.pendingExec, 0);
  // Move opponent close and land real jab during tail/recovery.
  f.other.x = f.me.x + 180 * f.me.facing; f.other.facing = (f.me.facing === 1 ? -1 : 1);
  f.step(idle(), input({}, [press('light')]));
  f.steps(30, idle(), idle());
  assert.ok(f.me.hp < 59, `later hit damages healed Bandit (hp=${f.me.hp})`);
  const afterHitHp = f.me.hp;
  f.steps(200, idle(), idle());
  assert.equal(f.me.hp, afterHitHp, 'no further heal after interruption post-heal');
  assert.equal(f.s.banditNineCan.seats.player.charge, 0);
  f.session.dispose();
});

test('pause, hitstop and fighter stop freeze sequence and pending heal; no heal during freeze', () => {
  // Pause before completion.
  const f = stage('p1', 600);
  f.me.hp = 40;
  startCan(f);
  f.steps(30, idle(), idle());
  f.session.pause();
  const timeAtPause = f.me.action!.time, hpAtPause = f.me.hp;
  for (let i = 0; i < 300; i++) f.session.stepFrame(idle());
  assert.equal(f.me.action?.time, timeAtPause, 'action.time frozen while paused');
  assert.equal(f.me.hp, hpAtPause, 'HP unchanged while paused');
  assert.equal(f.s.banditNineCan.seats.player.pendingExec, f.me.action!.exec);
  f.session.resume();
  f.steps(120, idle(), idle());
  assert.equal(f.me.hp, 59, 'after resume sequence completes and heals once');

  // Hitstop right before completion freezes pending heal until clocks unfreeze.
  const h = stage('p1', 600);
  h.me.hp = 40;
  startCan(h);
  while (h.me.action!.time < tuning.completion - 2 * DT) h.step(idle(), idle());
  const frozenActionTime = h.me.action!.time;
  h.s.hitstop = 0.2; h.s.player.stop = 0.2; h.s.worker.stop = 0.2;
  for (let i = 0; i < 10; i++) h.step(idle(), idle());
  assert.equal(h.me.action?.time, frozenActionTime, 'hitstop kept action.time frozen');
  assert.equal(h.me.hp, 40, 'hitstop paid no heal');
  assert.ok(h.s.banditNineCan.seats.player.pendingExec !== 0, 'pending heal survives freeze');
  for (let i = 0; i < 30 && h.s.banditNineCan.seats.player.pendingExec !== 0; i++) h.step(idle(), idle());
  assert.equal(h.me.hp, 59, 'once unfrozen sequence crosses completion and heals once');
  h.steps(100, idle(), idle());
  assert.equal(h.me.hp, 59);
  f.session.dispose(); h.session.dispose();
});

test('double input mid-cast never restarts execution or double-spends; KO and round end clear pending heal', () => {
  const f = stage('p1', 600);
  f.me.hp = 40;
  startCan(f);
  const exec0 = f.me.action!.exec;
  f.steps(15, idle(), idle());
  // Mash chord repeatedly mid-cast.
  for (const sample of canSteps(f.me.facing)) f.step(sample, idle());
  assert.equal(f.me.action?.exec, exec0, 'same execution id — cast never restarted');
  assert.ok(f.me.action && f.me.action.time >= 15 * DT - 1e-6, 'action.time never reset by double input');
  assert.equal(f.s.banditNineCan.seats.player.charge, 0);
  f.steps(200, idle(), idle());
  assert.equal(f.me.hp, 59, 'healed exactly once despite input mashing');

  // KO during cast: drop Bandit to lethal HP and land real opponent jab before completion.
  const ko = stage('p1', 180);
  ko.me.hp = 6;
  startCan(ko);
  ko.steps(10, idle(), idle());
  f.s.player.x = f.s.player.x; // no-op guard against lint unused patterns
  ko.step(idle(), input({}, [press('light')]));
  for (let i = 0; i < 30 && ko.me.hp > 0; i++) ko.step(idle(), idle());
  assert.equal(ko.me.hp, 0, 'Bandit KOed by real jab during can windup');
  assert.equal(ko.me.action, null);
  assert.equal(ko.s.banditNineCan.seats.player.pendingExec, 0, 'KO cleared pending heal');
  for (let i = 0; i < 400; i++) ko.session.stepFrame(idle()); // advances ending → result
  assert.equal(ko.me.hp, 0, 'KO Bandit never heals during ending or result');
  assert.equal(ko.s.banditNineCan.seats.player.lastHeal, 0);
  assert.ok(ko.s.phase === 'ending' || ko.s.phase === 'win' || ko.s.phase === 'loss' || ko.s.phase === 'draw');

  // Round timer expiry while Bandit is mid-cast before completion: pending heal cleared and never fires.
  const otherKo = stage('p1', 600);
  otherKo.me.hp = 40;
  startCan(otherKo);
  otherKo.s.remaining = 0.005; // round clock expires on next unfrozen step while Bandit is below completion
  otherKo.steps(3, idle(), idle());
  assert.equal(otherKo.s.phase, 'ending', 'round timer expiry enters ending phase');
  assert.equal(otherKo.s.banditNineCan.seats.player.pendingExec, 0, 'round finish cleared pending heal');
  const hpAtEnd = otherKo.me.hp;
  for (let i = 0; i < 200; i++) otherKo.session.stepFrame(idle());
  assert.equal(otherKo.me.hp, hpAtEnd, 'no heal after round ended');
  f.session.dispose(); ko.session.dispose(); otherKo.session.dispose();
});

test('one charge per round, round reset and Free Practice Retry give fresh charge; training marks reset restores readiness', () => {
  const f = stage('p1', 500, { training: true });
  f.me.hp = 40;
  assert.equal(f.s.banditNineCan.seats.player.charge, 1);
  startCan(f);
  assert.equal(f.s.banditNineCan.seats.player.charge, 0);
  f.steps(170, idle(), idle());
  assert.equal(f.me.action, null);

  // Free Practice safe-boundary restage (`session.training.stageFreePractice`) resets round state and marks:
  // it refills vitals (full HP) AND restores one fresh can charge.
  f.session.training.stageFreePractice(false);
  assert.equal(f.s.banditNineCan.seats.player.charge, 1, 'practice round reset grants fresh charge');
  assert.equal(f.s.banditNineCan.seats.player.pendingExec, 0);
  assert.equal(f.s.banditNineCan.seats.player.healedExec, 0);
  assert.equal(f.me.hp, f.me.maxHp, 'practice reset restores HP to max');
  assert.equal(banditNineCanReady(f.s, 'player'), false, 'still refused at full HP after reset');
  f.me.hp = 40;
  assert.equal(banditNineCanReady(f.s, 'player'), true, 'after damage below max HP fresh charge is ready');
  assert.equal(freePracticeBoundary(f.s) || !f.me.action, true);
  startCan(f);
  assert.equal(f.s.banditNineCan.seats.player.charge, 0, 'second round spends its new charge once');

  // A fresh round session (Retry / next round path) always starts with charge 1 and pending 0.
  const nextRound = new FightSession('street', false, undefined, undefined, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  assert.equal(nextRound.view().banditNineCan.seats.player.charge, 1);
  assert.equal(nextRound.view().banditNineCan.seats.player.pendingExec, 0);
  assert.equal(nextRound.view().banditNineCan.seats.worker.charge, 1);
  nextRound.dispose(); f.session.dispose();
});

test('snapshot codec and copyTraining round-trip charge and pending heal before, on and after heal with identical HP result', () => {
  const snapStage = () => {
    const s = createFightState('street', true, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0;
    s.player.hp = 40;
    s.player.x = 400; s.player.facing = 1; s.worker.x = 920; s.worker.facing = -1;
    const session = new FightSession('street', true, s, undefined, undefined, FIGHTERS, { p1: 7, p2: 7 });
    return { s, session, step: (sample: FightInput) => session.stepFrame(sample) };
  };

  for (const point of ['draw', 'tear', 'healBoundary', 'afterHeal', 'interrupted'] as const) {
    const f = snapStage();
    for (const sample of canSteps(1)) f.step(sample);
    assert.equal(f.s.player.action?.kind, 'banditNineCan');
    if (point === 'draw') f.session.stepFrame(idle());
    else if (point === 'tear') for (let i = 0; i < 38; i++) f.session.stepFrame(idle());
    else if (point === 'healBoundary') {
      for (let i = 0; i < 68; i++) f.session.stepFrame(idle());
      // Place exact boundary state with hitstop so pending is still unpaid at completion boundary.
      if (f.s.banditNineCan.seats.player.pendingExec !== 0) { f.s.hitstop = 0.1; f.s.player.stop = 0.1; }
    } else if (point === 'afterHeal') {
      for (let i = 0; i < 90; i++) f.session.stepFrame(idle());
      assert.equal(f.s.banditNineCan.seats.player.healedExec, 1);
    } else {
      // Interrupted before completion via training damage + real reaction clear, then clear pending via one settle step.
      f.s.player.stun = 0.2; f.s.player.reaction = 'light'; f.s.player.action = null; f.s.player.hp = 30;
      f.session.stepFrame(idle());
      assert.equal(f.s.banditNineCan.seats.player.pendingExec, 0);
      assert.equal(f.s.banditNineCan.seats.player.charge, 0);
    }

    const text = serializeTrainingSnapshot(f.s, { speed: 1, hitboxes: false });
    const parsed = parseTrainingSnapshot(text, { fighters: FIGHTERS });
    assert.deepEqual(parsed.state.banditNineCan, f.s.banditNineCan, `${point}: snapshot round-trips banditNineCan verbatim`);
    const restored = restoreTrainingSnapshot(parsed);
    const restoredSession = sessionOf(restored);

    const copy = copyTraining(f.s);
    assert.deepEqual(copy.banditNineCan, f.s.banditNineCan, `${point}: copyTraining preserves charge and pending heal`);
    assert.notEqual(copy.banditNineCan.seats.player, f.s.banditNineCan.seats.player, 'copyTraining deep-copies seat ledger');

    const liveLog: string[] = [], restoredLog: string[] = [], copyLog: string[] = [];
    for (let i = 0; i < 260; i++) {
      const sample = i % 40 === 0 ? input({}, [press('light')]) : idle();
      f.session.stepFrame(sample);
      restoredSession.stepFrame(sample);
      sessionOf(copy).stepFrame(sample);
      const fmt = (s: Fight) => `${s.player.hp}:${s.worker.hp}:${s.player.action?.time.toFixed(6) ?? -1}:${JSON.stringify(s.banditNineCan)}`;
      liveLog.push(fmt(f.s)); restoredLog.push(fmt(restored)); copyLog.push(fmt(copy));
    }
    assert.deepEqual(restoredLog, liveLog, `${point}: codec-restored session produces identical HP and can state every step`);
    assert.deepEqual(copyLog, liveLog, `${point}: copyTraining session produces identical HP and can state every step`);
    f.session.dispose(); restoredSession.dispose(); sessionOf(copy).dispose();
  }

  // Files omitting the new field or policy keys default cleanly; contradictory pending/charge values refused.
  const clean = snapStage();
  const text = serializeTrainingSnapshot(clean.s, { speed: 1, hitboxes: false });
  const rawOld = JSON.parse(text) as { state: Record<string, unknown> };
  delete rawOld.state.banditNineCan;
  const banditMem = rawOld.state.bandit as Record<string, Record<string, unknown>>;
  for (const key of ['p1', 'p2']) for (const field of ['canStandoff', 'canThink', 'canResponse']) delete banditMem[key]![field];
  const loadedOld = parseTrainingSnapshot(JSON.stringify(rawOld), { fighters: FIGHTERS });
  assert.deepEqual(loadedOld.state.banditNineCan, { seats: {
    player: { charge: 1, pendingExec: 0, healedExec: 0, lastHeal: 0, lastHealAt: -1 },
    worker: { charge: 1, pendingExec: 0, healedExec: 0, lastHeal: 0, lastHealAt: -1 },
  } });
  assert.equal(loadedOld.state.bandit.p1.canStandoff, 0);
  // (Versioned codec `STATE_FIELDS` requires the field in current-version files; raw missing field rejected by key check or loads default.)
  const rawBad = JSON.parse(text) as { state: { banditNineCan: { seats: { player: Record<string, number> } } } };
  rawBad.state.banditNineCan.seats.player.pendingExec = 999999; // no such live action
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(rawBad), { fighters: FIGHTERS }), SnapshotError);
  rawBad.state.banditNineCan.seats.player.pendingExec = 0;
  rawBad.state.banditNineCan.seats.player.charge = 5; // above chargesPerRound = 1
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(rawBad), { fighters: FIGHTERS }), SnapshotError);
  clean.session.dispose();
});

test('named policy paths, route audit and pacing include Red 9 can with interruptible band and team timing contracts', () => {
  for (const seat of ['p1', 'p2'] as const) {
    assert.ok(policyPaths('bandit', seat).some(path => path.length === 1 && path[0] === 'banditNineCan'));
    assert.ok(policyAbilities('bandit', seat).includes('banditNineCan'));
  }
  assert.deepEqual(policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths), []);
  const w = banditPacing('warmup'), s = banditPacing('street');
  assert.ok(w.canStandoffSeconds > s.canStandoffSeconds, 'Warmup waits longer separation read');
  assert.ok(w.canChance < s.canChance, 'Warmup commits less eagerly on sampled draws');
  assert.ok(w.canYield > s.canYield && w.canInterruptYield > s.canInterruptYield);
  assert.ok(w.canYield >= w.neutralGap && s.canYield >= s.neutralGap && s.canInterruptYield >= s.neutralGap);
  assert.ok(BANDIT_CAN_MIN_GAP > BANDIT_SKY_MAX_GAP, 'corridor starts disjoint above Sky Belly band');
  assert.ok(BANDIT_CAN_MIN_GAP <= BANDIT_HEADLONG_MIN_GAP && BANDIT_CAN_MAX_GAP <= BANDIT_HEADLONG_MAX_GAP, 'corridor overlaps Headlong only inside its retreat-only band (observed retreat still runs Headlong first)');
  assert.ok(BANDIT_CAN_MAX_GAP - BANDIT_CAN_MIN_GAP >= 40, 'corridor band has usable width');
  assert.ok(BANDIT_CAN_MAX_GAP <= BANDIT_HEADLONG_MIN_GAP + 120, 'corridor stays compact and interruptible');
});

test('named production policy starts Red 9 can below half HP in both seats, facings, difficulties and Versus PvPRound entry, never at/above half HP', () => {
  for (const difficulty of ['street', 'warmup'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        // Exactly half HP is NOT below threshold: refuses forever without spending charge.
        const atHalf = cpuStage(seat, 445, { difficulty, seed: 7, onLeft });
        atHalf.me.hp = Math.floor(atHalf.me.maxHp * tuning.cpuHpShare);
        for (let i = 0; i < 400; i++) { atHalf.step(idle()); atHalf.p.hp = atHalf.p.maxHp; }
        assert.notEqual(atHalf.me.action?.kind, 'banditNineCan', `${difficulty}/${seat}: never starts at half HP`);
        assert.equal(atHalf.s.banditNineCan.seats[atHalf.meSlot].charge, 1, 'unspent at half HP');
        atHalf.session.dispose();

        // Just below half HP and above half contrast.
        const aboveHalf = cpuStage(seat, 445, { difficulty, seed: 7, onLeft });
        aboveHalf.me.hp = aboveHalf.me.maxHp / 2 + 1;
        for (let i = 0; i < 200; i++) { aboveHalf.step(idle()); aboveHalf.p.hp = aboveHalf.p.maxHp; }
        assert.notEqual(aboveHalf.me.action?.kind, 'banditNineCan', 'never starts above half HP');
        aboveHalf.session.dispose();

        const f = cpuStage(seat, 445, { difficulty, seed: 7, onLeft });
        const before = f.me.hp = Math.floor(atHalfMaxHp()) - 1;
        function atHalfMaxHp() { return f.me.maxHp * tuning.cpuHpShare; }
        const minTicks = Math.floor(banditPacing(difficulty).canStandoffSeconds * 120) - 2;
        let startTick = -1;
        for (let i = 0; i < 900; i++) {
          f.step(idle());
          f.p.hp = f.p.maxHp;
          if (f.me.action?.kind === 'banditNineCan') { startTick = i; break; }
          assert.equal(f.s.banditNineCan.seats[f.meSlot].charge, 1, 'charge stays unspent before first start');
        }
        assert.ok(startTick >= minTicks, `${difficulty}/${seat}/${onLeft}: policy started after separation read (${startTick} >= ${minTicks})`);
        assert.equal(f.s.bandit[f.seat].liveExec, f.me.action!.exec, 'policy tracks live execution');
        assert.equal(f.s.banditNineCan.seats[f.meSlot].charge, 0, 'charge spent on policy reveal');
        // Passive opponent lets it finish and heal once; then never starts a second can in the round.
        for (let i = 0; i < 240; i++) { f.step(idle()); f.p.hp = f.p.maxHp; }
        assert.equal(f.me.hp, before + expectedHeal(f.me.maxHp, before), 'policy cast healed 8% max HP');
        f.me.hp = 40; // keep below half HP for a long observation window
        let secondStarts = 0;
        for (let i = 0; i < 1800; i++) {
          f.step(idle());
          f.p.hp = f.p.maxHp;
          if (f.me.action?.kind === 'banditNineCan' && f.me.action.time < DT + 1e-6) secondStarts++;
        }
        assert.equal(secondStarts, 0, 'one can charge per round: policy never loops a second heal');
        assert.equal(f.s.banditNineCan.seats[f.meSlot].charge, 0);
        f.session.dispose();
      }
    }
  }

  // Supported Versus PvPRound CPU p2 entry with real policy steps from countdown through legal start.
  const round = createPvPRound({ p1: 'boxer', p2: 'bandit', p2Controller: 'ai' }, FIGHTERS, { p1: 7, p2: 7 });
  round.start();
  for (let i = 0; i < 200 && round.state.phase !== 'fighting'; i++) round.stepCpuRound(idle());
  assert.equal(round.state.phase, 'fighting');
  const rs = round.state as Fight;
  rs.worker.hp = 38;
  rs.worker.x = 1200; rs.worker.facing = -1;
  rs.player.x = 1200 - 445; rs.player.facing = 1;
  let pvpStart = false;
  for (let i = 0; i < 600 && !pvpStart; i++) {
    // Keep player stationary at separation until policy commits (passive read of observed spacing).
    rs.player.x = rs.worker.x - 445;
    round.stepCpuRound(idle());
    pvpStart = round.state.worker.action?.kind === 'banditNineCan';
  }
  assert.equal(pvpStart, true, 'createPvPRound CPU seat starts Red 9 can via named policy');
  assert.equal(round.state.banditNineCan.seats.worker.charge, 0);
  round.dispose();
});

test('policy prefers ordinary neutral tools when too close and never uses can outside corridor, without grant or above charge budget', () => {
  for (const nearGap of [230, 320, 370]) {
    const near = cpuStage('p2', nearGap, { seed: 5 });
    near.me.hp = 38;
    const startedKinds = new Set<string>();
    for (let t = 0; t < 600; t++) {
      near.step(idle());
      if (near.me.action) startedKinds.add(near.me.action.kind);
      near.p.hp = near.p.maxHp;
      near.me.hp = Math.min(40, near.me.hp + (near.me.hp <= 0 ? 100 : 0));
    }
    assert.equal(startedKinds.has('banditNineCan'), false, `gap ${nearGap} too close never selects can`);
    assert.ok(startedKinds.size > 0, `gap ${nearGap} policy still uses ordinary tools`);
    assert.equal(near.s.banditNineCan.seats.worker.charge, 1, 'near misses never spend can charge');
    near.session.dispose();
  }

  // Too far for attentive player to interrupt (> MAX_GAP): never selects can there either.
  const far = cpuStage('p2', 600, { seed: 5 });
  far.me.hp = 38; far.me.x = 1200; far.me.facing = -1; far.p.x = 1200 - 600; far.p.facing = 1;
  let sawCanFromOutside = false;
  for (let t = 0; t < 500; t++) {
    // Hold spacing outside the band so corridor never applies.
    far.p.x = far.me.x - 600;
    far.step(idle());
    if (far.me.action?.kind === 'banditNineCan') sawCanFromOutside = true;
    far.p.hp = far.p.maxHp;
  }
  assert.equal(sawCanFromOutside, false, 'outside separation corridor never starts can');
  far.session.dispose();

  // Ungranted CPU below half HP in corridor never starts can or spends charge.
  const desc = FIGHTERS.descriptor('bandit');
  const noCan: FighterDescriptor = { ...desc, id: 'bandit-no-can-cpu', grants: desc.grants.filter(g => g !== 'banditNineCan') };
  const reg = defineFighterRegistry([noCan, FIGHTERS.descriptor('boxer')]);
  const s = createFightState('street', false, { p1: 'boxer', p2: noCan.id, controllers: { p1: 'human', p2: 'ai' } }, reg);
  s.phase = 'fighting'; s.countdown = 0;
  s.worker.x = 1200; s.worker.facing = -1; s.worker.hp = 38; s.player.x = 1200 - 445; s.player.facing = 1;
  const session = new FightSession('street', false, s, undefined, undefined, reg, { p1: 7, p2: 7 });
  for (let i = 0; i < 400; i++) {
    s.player.x = s.worker.x - 445; s.player.facing = 1; s.worker.facing = -1;
    session.stepFrame(idle());
    assert.notEqual(s.worker.action?.kind, 'banditNineCan');
    s.player.hp = s.player.maxHp;
  }
  assert.equal(s.banditNineCan.seats.worker.charge, 1);
  session.dispose();
});

test('attentive player with real inputs closes and interrupts policy can across whole corridor; passive player allows heal', () => {
  const reactionTicks = Math.round(0.15 / DT); // 0.15 s attentive reaction
  for (const startGap of [BANDIT_CAN_MIN_GAP, 435, 450, 465, BANDIT_CAN_MAX_GAP]) {
    const f = cpuStage('p2', startGap, { difficulty: 'street', seed: 7 });
    f.me.hp = 38;
    // Wait for policy to choose and start nine-can (player stays at separation passively during read).
    for (let t = 0; t < 600 && f.me.action?.kind !== 'banditNineCan'; t++) f.step(idle());
    assert.equal(f.me.action?.kind, 'banditNineCan', `policy started at gap ${startGap}`);
    assert.ok(Math.abs(f.p.x - f.me.x) >= BANDIT_CAN_MIN_GAP - 1 && Math.abs(f.p.x - f.me.x) <= BANDIT_CAN_MAX_GAP + 1, 'start gap inside corridor');
    // Attentive player reacts after 0.15 s, walks toward Bandit and jabs once in jab range.
    let interrupted = false, healed = false;
    for (let t = 0; t < 120; t++) {
      let held: Partial<DirectionFrame> = {};
      const evs: InputEvent[] = [];
      if (t >= reactionTicks) {
        const toward = f.p.x < f.me.x ? { right: true } : { left: true };
        const g = Math.abs(f.p.x - f.me.x);
        if (g > 355) held = toward;
        else if (!f.p.action) evs.push(press('light'));
      }
      f.step(input(held, evs));
      if (f.s.banditNineCan.seats[f.meSlot].healedExec !== 0 && f.s.banditNineCan.seats[f.meSlot].lastHeal > 0) { healed = true; break; }
      if (f.me.action === null && f.s.banditNineCan.seats[f.meSlot].pendingExec === 0) { interrupted = true; break; }
    }
    assert.equal(healed, false, `attentive player interrupts before heal from corridor gap ${startGap}`);
    assert.equal(interrupted, true, `Bandit cast interrupted at corridor gap ${startGap}`);
    assert.ok(f.me.hp < 38, 'Bandit took real interrupt damage');
    assert.equal(f.s.banditNineCan.seats[f.meSlot].charge, 0, 'revealed can charge spent despite interrupt');
    f.session.dispose();
  }

  // Passive player at corridor separation lets policy heal once (+19 HP) and Bandit never guards during cast.
  const passive = cpuStage('p2', 445, { difficulty: 'street', seed: 7 });
  passive.me.hp = 38;
  for (let t = 0; t < 600 && passive.me.action?.kind !== 'banditNineCan'; t++) passive.step(idle());
  assert.equal(passive.me.action?.kind, 'banditNineCan');
  let guardDuring = false, healedAtTime = -1;
  for (let i = 0; i < 180; i++) {
    passive.step(input({ block: true })); // even opponent holding block doesn't cause Bandit guard coverage
    if (passive.me.action?.kind === 'banditNineCan' && passive.me.blocking) guardDuring = true;
    if (passive.me.action && passive.me.action.time >= tuning.completion && passive.s.banditNineCan.seats.worker.healedExec !== 0 && healedAtTime < 0) {
      healedAtTime = passive.me.action.time;
    }
  }
  assert.equal(guardDuring, false, 'no defensive coverage during policy cast');
  assert.equal(passive.s.banditNineCan.seats.worker.lastHeal, 19);
  assert.ok(healedAtTime >= tuning.completion && healedAtTime < tuning.completion + 0.02);
  passive.session.dispose();
});

test('policy post-can response interval leaves readable player retaliation window and blocks immediate re-action', () => {
  for (const difficulty of ['street', 'warmup'] as const) {
    const f = cpuStage('p2', 445, { difficulty, seed: 7 });
    f.me.hp = 38;
    for (let t = 0; t < 600 && f.me.action?.kind !== 'banditNineCan'; t++) f.step(idle());
    assert.equal(f.me.action?.kind, 'banditNineCan');
    // Run until cast recovery finishes with passive player.
    for (let i = 0; i < 300 && f.me.action; i++) f.step(idle());
    assert.equal(f.me.action, null);
    const mem = f.s.bandit[f.seat];
    assert.ok(mem.canResponse > 0, `${difficulty}: policy response window open at recovery end`);
    assert.ok(mem.attackPause > 0, `${difficulty}: attackPause covers response window`);

    // Real player retaliation during response window lands inside the open window;
    // throughout every open-window step Bandit starts nothing and raises no guard.
    const towardBandit = f.p.x < f.me.x ? { right: true } : { left: true };
    const hp0 = f.me.hp;
    let punishTick = -1, punishInsideWindow = false;
    for (let i = 0; i < 300; i++) {
      const windowOpen = mem.canResponse > 1e-9;
      if (windowOpen) {
        assert.equal(f.me.action, null, `${difficulty}: Bandit starts no action while canResponse open (i=${i})`);
        assert.equal(f.me.blocking, false, `${difficulty}: Bandit raises no guard while canResponse open (i=${i})`);
      }
      const g = Math.abs(f.p.x - f.me.x);
      if (g > 340) f.step(input(towardBandit));
      else if (!f.p.action) f.step(input({}, [press('light')]));
      else f.step(idle());
      if (f.me.hp < hp0 && punishTick < 0) { punishTick = i; punishInsideWindow = windowOpen || mem.canResponse > 0; break; }
    }
    assert.ok(punishTick >= 0, `${difficulty}: player landed retaliation after can`);
    assert.equal(punishInsideWindow, true, `${difficulty}: retaliation landed inside open response window`);
    f.session.dispose();
  }
});

test('named policy starts Red 9 can in active Free Practice CPU and real Story finale at mfc-manager-office', () => {
  // Active Free Practice CPU (`training.dummy = 'cpu'`) below half HP at corridor separation.
  const practice = prepareFreePractice({ player: 'boxer', dummy: 'bandit' }, 'cpu') as unknown as Fight;
  practice.worker.x = 1200; practice.worker.facing = -1; practice.worker.hp = 38;
  practice.player.x = 1200 - 445; practice.player.facing = 1;
  const pSession = sessionOf(practice);
  let practiceStart = false;
  for (let tick = 0; tick < 900 && !practiceStart; tick++) {
    practice.player.x = practice.worker.x - 445; practice.player.facing = 1; practice.worker.facing = -1;
    pSession.stepFrame(idle());
    practice.player.hp = practice.player.maxHp;
    practiceStart = practice.worker.action?.kind === 'banditNineCan';
  }
  assert.equal(practiceStart, true, 'active Free Practice CPU Bandit policy starts Red 9 can');
  assert.equal(practice.banditNineCan.seats.worker.charge, 0);
  pSession.dispose();

  // Human Free Practice Bandit below max HP starts on real chord and heals once.
  const humanPractice = prepareFreePractice({ player: 'bandit', dummy: 'boxer' }, 'idle') as unknown as Fight;
  humanPractice.player.hp = 40;
  const hSession = sessionOf(humanPractice);
  for (const sample of canSteps(1)) hSession.stepFrame(sample);
  assert.equal(humanPractice.player.action?.kind, 'banditNineCan');
  for (let i = 0; i < 180; i++) hSession.stepFrame(idle());
  assert.equal(humanPractice.player.hp, 59);
  hSession.dispose();

  // Story finale route chapter + arena + epilogue contract preserved and real named CPU starts can there.
  const story = stageById('bandit');
  assert.deepEqual(story.encounter, { kind: 'fight', opponent: 'Бандит', character: 'bandit', arena: 'mfc-manager-office' });
  assert.equal(story.next, 'epilogue', 'existing round and epilogue path preserved');
  assert.equal(temporaryEncounter(story), false);
  assert.equal(ARENAS.resolveFor('story', 'mfc-manager-office').id, 'mfc-manager-office');

  const storyState = createFightState('street', false, { p1: 'boxer', p2: 'bandit', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  storyState.phase = 'fighting'; storyState.countdown = 0;
  storyState.bandit.p2.seed = 7; storyState.bandit.p2.rngState = 7;
  const storySession = new FightSession('street', false, storyState, undefined, undefined, FIGHTERS);
  storyState.worker.x = 1250; storyState.worker.facing = -1; storyState.worker.hp = 38;
  storyState.player.x = 1250 - 445; storyState.player.facing = 1;
  let storyStart = false;
  for (let tick = 0; tick < 900 && !storyStart; tick++) {
    storyState.player.x = storyState.worker.x - 445; storyState.player.facing = 1; storyState.worker.facing = -1;
    storySession.stepFrame(idle());
    storyState.player.hp = storyState.player.maxHp;
    storyStart = storyState.worker.action?.kind === 'banditNineCan';
  }
  assert.equal(storyStart, true, 'Story finale named bandit policy starts Red 9 can');
  storySession.dispose();
});

test('policy decision sampling is replayable and policy memory fields round-trip snapshots and replays', () => {
  const runTrace = (seed: number): string[] => {
    const f = cpuStage('p2', 445, { difficulty: 'street', seed });
    f.me.hp = 38;
    const trace: string[] = [];
    for (let i = 0; i < 320; i++) {
      f.step(idle());
      f.p.hp = f.p.maxHp;
      const seat = f.s.banditNineCan.seats.worker;
      trace.push(`${f.me.action?.kind ?? ''}:${(f.me.action?.time ?? 0).toFixed(4)}:${f.me.hp}:${seat.charge}:${seat.pendingExec}:${seat.healedExec}:${f.s.bandit.p2.canResponse.toFixed(4)}:${f.s.bandit.p2.rngState}`);
    }
    f.session.dispose();
    return trace;
  };
  const trace42 = runTrace(42);
  assert.ok(trace42.some(row => row.startsWith('banditNineCan:')), 'trace includes the policy can cast');
  assert.deepEqual(runTrace(42), trace42, 'identical seed reproduces identical policy decisions and can state');

  // Live recording and replay with real damage-induced HP and human chord -> replay checker reports zero mismatches.
  const match = { p1: 'bandit' as const, p2: 'worker' as const, controllers: { p1: 'human' as const, p2: 'ai' as const } };
  const fresh = new FightSession('street', false, undefined, undefined, match, FIGHTERS, { p1: 7, p2: 7 });
  fresh.start();
  const fs = fresh.state as unknown as Fight;
  const rec = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: fs.training.dummy, match, build: 'bandit-nine-can-replay' }, fresh.profile());
  rec.transition('start');
  const chord = canSteps(1);
  let sawCast = false, sawHeal = false, chordIdx = -1, afterCast = 0;
  for (let i = 0; i < 2400; i++) {
    let sample: FightInput = idle();
    if (fs.phase === 'fighting') {
      const me = fs.player;
      if (!sawCast && me.hp < me.maxHp && me.hp > 20 && !me.action && me.stun <= 0 && !me.reaction) {
        if (chordIdx < 0 || chordIdx >= chord.length) chordIdx = 0;
      }
      if (chordIdx >= 0 && chordIdx < chord.length) sample = chord[chordIdx++]!;
      else if (chordIdx >= chord.length) chordIdx = -1;
    }
    fresh.stepFrame(sample);
    rec.record(fs, sample);
    if (fs.player.action?.kind === 'banditNineCan') sawCast = true;
    if (fs.banditNineCan.seats.player.healedExec !== 0) sawHeal = true;
    if (sawCast) { afterCast++; if (afterCast > 90) break; }
  }
  assert.equal(sawCast, true, 'live round contains real human Red 9 can cast after taking real melee damage');
  assert.equal(sawHeal, true, 'live round completes the heal before recording ends');
  const replay = parseFightReplay(serializeFightReplay(rec.snapshot(fs, fresh.profile())), { build: 'bandit-nine-can-replay' });
  assert.ok(replay.commands.some(command => command.kind === 'banditNineCan'), 'replay command log carries banditNineCan');
  const check = checkFightReplay(replay, { build: 'bandit-nine-can-replay' });
  assert.equal(check.ok, true, `replay reproduces Red 9 can behavior (${check.mismatches.join('; ')})`);
  assert.deepEqual(check.mismatches, []);
  fresh.dispose();
});

test('guide, HUD labels, viewer whiff-only staging and dummy recorder carry Forward → Back + Heavy', async () => {
  const entries = versusGuideEntries('bandit', FIGHTERS).filter(entry => entry.move === 'banditNineCan');
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0]!.steps, [{ seq: [{ dir: 'forward' }, { dir: 'back' }], button: 'heavy' }]);
  assert.equal(entries[0]!.copy?.ru.label, 'Красная девятка');
  assert.equal(entries[0]!.copy?.en.label, 'Red 9 Can');
  assert.ok(entries[0]!.copy!.en.use.includes('8%') && entries[0]!.copy!.en.limit.includes('full HP'));
  await changeLocale('ru');
  assert.equal(versusEntryName(entries[0]!, 'ru'), 'КРАСНАЯ ДЕВЯТКА');
  await changeLocale('en');
  assert.equal(versusEntryName(entries[0]!, 'en'), 'RED 9 CAN');
  await changeLocale('ru');

  const scene = characterById('bandit').scenes.find(entry => entry.id === 'banditNineCan');
  assert.ok(scene && scene.label === 'Красная девятка' && scene.kind === 'attack');
  assert.deepEqual(scene!.outcomes, ['whiff'], 'self-heal has no opponent hit/block outcomes in viewer');

  const resolved = resolveScene('bandit', 'banditNineCan', 'whiff');
  const fight = resolved.setup();
  const target = resolved.actorSeat === 'p1' ? fight.worker : fight.player;
  const actor = resolved.actorSeat === 'p1' ? fight.player : fight.worker;
  const targetHp0 = target.hp, actorHp0 = actor.hp;
  let sawCanAction = false;
  for (let step = 0; step < resolved.steps; step++) {
    stepIsolatedScene(fight, resolved, step);
    if (actor.action?.kind === 'banditNineCan') sawCanAction = true;
  }
  assert.equal(sawCanAction, true, 'viewer stages Red 9 can action');
  assert.equal(target.hp, targetHp0, 'viewer target takes zero damage');
  assert.equal(actor.hp, actorHp0, 'viewer idle far dummy deals zero damage to actor');

  for (const facing of [1, -1] as const) {
    const recorder = new DummyRecorder();
    recorder.startRecording('bandit');
    recorder.record(input({}, [{ type: 'attack', kind: 'banditNineCan' }]), facing);
    recorder.finishRecording();
    recorder.startPlayback('bandit');
    const sample = recorder.sample(facing);
    assert.equal(sample.events.some(event => event.type === 'attack'), false, 'recording stores semantic directions and press');
    assert.ok(sample.events.some(event => event.type === 'press' && event.button === 'heavy'));
    const b = stage('p1', 600, { onLeft: facing === 1 });
    b.me.hp = 40;
    for (const event of sample.events) b.step({ ...input(), events: [event] });
    b.step(input({}, [press('heavy')]));
    assert.equal(b.me.action?.kind, 'banditNineCan', `recorded semantic command resolves back to Red 9 can (facing ${facing})`);
    b.session.dispose();
  }
});
