import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  ATTACK_IDS, BANDIT_ATTACK_IDS, RANGED_ATTACK_IDS, combatData,
} from '../src/fight/combat-data.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, fighterSpriteCategories, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { AbilityGate } from '../src/fight/abilities.ts';
import { celAt, moves, poseLimit, strikeAt, strikeStarts } from '../src/fight/moves.ts';
import {
  banditBellyShoveChord, banditFloorTileChord, banditGroundWaveChord, banditHeadlongChord,
  banditSideThrowChord, banditSkyBellyChord, banditTumbleChord, lightHandOf, meleeRoute,
} from '../src/fight/commands.ts';
import { BANDIT_POSE_REGISTRATION, poseContactBoxes, registeredClipPose } from '../src/fight/pose-registration.ts';
import { reusedFrameSource, spriteSets, validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { registeredDraw, idleFallbackSprite } from '../src/fight/boxer-animation.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { FightSession } from '../src/fight/session.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { createFightState, directionFrame, idleInput, seatRuntime } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { checkFightReplay, FightReplayRecorder, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { policyAbilities, policyPaths } from '../src/fight/cpu-policy.ts';
import { policyRouteAudit, PRODUCTION_HUMAN_ONLY } from '../src/fight/officer-routes.ts';
import { BANDIT_POLICY_ABILITIES, BANDIT_POLICY_PATHS, BANDIT_THROW_MAX_GAP, banditPacing } from '../src/fight/bandit-brain.ts';
import {
  SIDE_THROW_ARC_PEAK, SIDE_THROW_BAND_HIGH, SIDE_THROW_BAND_LOW, SIDE_THROW_BODY_GAP,
  SIDE_THROW_CLEARANCE, SIDE_THROW_HOLD_BODY_CENTER, SIDE_THROW_SOCKETS, SIDE_THROW_SCALE,
  canSideThrowCatch, initialSideThrowState, sideThrowBoundaries, sideThrowHoldPosition,
  sideThrowLandingPlan, sideThrowSocket,
} from '../src/fight/bandit-side-throw.ts';
import { stepIsolatedScene } from '../src/fight/scene-preview.ts';
import { resolveScene } from '../src/animation-viewer/scenarios.ts';
import { characterById } from '../src/animation-viewer/catalog.ts';
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import { stageById } from '../src/game/route.ts';
import { changeLocale, i18n } from '../src/i18n/index.ts';
import { DummyRecorder } from '../src/fight/dummy-recorder.ts';
import { BANDIT_SCALE, scaleBoxesBy } from '../src/fight/fighter-scale.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import type { DirectionFrame, Fight, FightEvent, Fighter, InputEvent, MatchConfig, PressButton, Seat } from '../src/fight/types.ts';

/**
 * Bandit's Close grab and side throw («На другую сторону», #1124): pinned
 * specials-v1 art, six-cel clip, front-only catch, hand-socket hold, release
 * damage, side swap / bounded same-side knockdown, facing resolution after
 * release, human input and named CPU policy across both seats.
 */

const DT = 1 / 120;
const SOURCE_REVISION = '8e40da6592e39c32f3042b4ac9146d1f765c2b79';
const NINE_NORMALS = [
  'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress',
  'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep',
] as const;
const ALL_BANDIT_ACTIONS = [...NINE_NORMALS, 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditSideThrow'] as const;

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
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

interface LedgerSlot {
  index: number; pose: string; source: string; source_sha256: string;
  source_revision: string; source_sheet?: string; source_sheet_sha256?: string;
  runtime: string; runtime_sha256: string; decoded_rgba_sha256: string;
  rgba_matches_source: boolean; reusedFrom: { category: string; index: number } | null;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  provisional_scale: number; hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
  crown: number; sole_above_anchor: number; drawFaces: string;
  features: Record<string, { source: number[]; world_x: number; world_height: number; runtime_x: number; runtime_height: number }>;
}
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/bandit-side-throw-v1/runtime-assets.json', import.meta.url), 'utf8')) as {
  key: string; issue: number; source_revision: string; calibration: number; runtime_scale: number;
  preview_camera: { size: number[]; floor: number; worldToPreviewPx: number };
  preview_timeline: Array<{ pose: string; ms: number; x: number; facing: number }>;
  slots: LedgerSlot[];
  uniqueWebps: Record<string, { path: string; sha256: string }>;
  reusedFrames: Array<[string, number, string, number]>;
  sockets: {
    hold: { world_x: number; world_height: number; runtime_x: number; runtime_height: number };
    turn: { world_x: number; world_height: number; runtime_x: number; runtime_height: number };
    release: { world_x: number; world_height: number; runtime_x: number; runtime_height: number };
    target_body_center: number; clearance: number; arc_peak: number; body_gap: number; band: { low: number; high: number };
  };
  catch_zone: { left: number; bottom: number; right: number; top: number };
  move: { damage: number; level: string; push: number; hitstun: number; stop: number[]; reaction: string; lift: number };
  boundaries: { catchStart: number; catchEnd: number; release: number; landing: number; recoveryStart: number; total: number };
};
const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;
const pinnedSums = new Map(readFileSync(new URL('../../handoff/fighters/bandit/specials-v1/SHA256SUMS', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => {
    const [hash, path] = line.trim().split(/\s+/);
    return [path!.replace('./', ''), hash!] as const;
  }));
const baseSums = new Map(readFileSync(new URL('../../handoff/fighters/bandit/base-v1/checksums.sha256', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => {
    const [hash, path] = line.trim().split(/\s+/);
    return [path!.replace('./', ''), hash!] as const;
  }));

/** Relative Forward → Back + Light human samples (facing-relative). */
function sideThrowChordSteps(facing: number, holdBack = true): FightInput[] {
  const forward = facing === 1 ? { right: true } : { left: true };
  const back = facing === 1 ? { left: true } : { right: true };
  const last = holdBack ? back : {};
  const seq: FightInput[] = [];
  for (let i = 0; i < 2; i++) seq.push(input(forward));
  seq.push(input(), input());
  for (let i = 0; i < 2; i++) seq.push(input(back));
  seq.push(input(back), input(last, [press('light')]));
  return seq;
}

interface Branch {
  round: PvPRound;
  s: Fight;
  me: Fighter;
  other: Fighter;
  seat: Seat;
  meSlot: 'player' | 'worker';
  otherSlot: 'player' | 'worker';
}

function beginRound(round: PvPRound): Fight {
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idle(), p2: idle() });
  assert.equal(s.phase, 'fighting');
  return s;
}

function branch(seat: Seat, options: { gap?: number; onLeft?: boolean; startX?: number; banditId?: string; registry?: FighterRegistry } = {}): Branch {
  const id = options.banditId ?? 'bandit';
  const registry = options.registry ?? FIGHTERS;
  const round = createPvPRound(seat === 'p1'
    ? { p1: id, p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: id, p2Controller: 'human' }, registry);
  const s = beginRound(round);
  const onLeft = options.onLeft ?? true, gap = options.gap ?? 160;
  const meSlot = seat === 'p1' ? 'player' : 'worker';
  const otherSlot = seat === 'p1' ? 'worker' : 'player';
  const me = s[meSlot], other = s[otherSlot];
  me.x = options.startX ?? 700;
  other.x = onLeft ? me.x + gap : me.x - gap;
  me.facing = onLeft ? 1 : -1;
  other.facing = (-me.facing) as 1 | -1;
  round.stepFrame({ p1: idle(), p2: idle() });
  assert.equal(me.facing, onLeft ? 1 : -1);
  return { round, s, me, other, seat, meSlot, otherSlot };
}

function stepBranch(b: Branch, sample: FightInput, otherSample: FightInput = idle()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: otherSample } : { p1: otherSample, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

function startSideThrow(b: Branch, options: { holdBack?: boolean; otherSample?: FightInput } = {}): void {
  const chord = sideThrowChordSteps(b.me.facing, options.holdBack ?? true);
  chord.forEach((sample, index) => {
    stepBranch(b, sample, options.otherSample ?? idle());
    if (index < chord.length - 1) assert.notEqual(b.me.action?.kind, 'banditSideThrow', 'the throw never starts before its Light press');
  });
  assert.equal(b.me.action?.kind, 'banditSideThrow');
  assert.equal(b.me.action?.time, 0);
}

interface ThrowTrace {
  events: FightEvent[];
  holdSteps: number;
  releaseStep: number | null;
  landingStep: number | null;
  holdPose1: number;
  holdPose2: number;
  maxSocketError: number;
  liveAtCatch: { swap: boolean; landingX: number; facing: 1 | -1 } | null;
  catchX: number | null;
  facingDuringHold: Set<number>;
  facingDuringRelease: Set<number>;
  facingAtLanding: number | null;
  hpBefore: number;
  hpAtRelease: number;
  hpAfter: number;
  hitCount: number;
  transferSeen: boolean;
}

function runThrow(b: Branch, options: {
  otherSample?: (step: number) => FightInput;
  stopAfter?: (step: number, b: Branch) => boolean;
  maxTicks?: number;
  holdBack?: boolean;
} = {}): ThrowTrace {
  const trace: ThrowTrace = {
    events: [], holdSteps: 0, releaseStep: null, landingStep: null, holdPose1: 0, holdPose2: 0,
    maxSocketError: 0, liveAtCatch: null, catchX: null, facingDuringHold: new Set(), facingDuringRelease: new Set(),
    facingAtLanding: null, hpBefore: b.other.hp, hpAtRelease: b.other.hp, hpAfter: b.other.hp,
    hitCount: 0, transferSeen: false,
  };
  startSideThrow(b, { holdBack: options.holdBack, otherSample: options.otherSample?.(0) ?? idle() });
  const initialFacing = b.me.facing;
  for (let step = 0; step < (options.maxTicks ?? 260); step++) {
    if (options.stopAfter?.(step, b)) break;
    const events = stepBranch(b, idle(), options.otherSample?.(step + 1) ?? idle());
    trace.events.push(...events);
    for (const event of events) {
      if (event.type === 'hit' && event.attack === 'banditSideThrow') trace.hitCount++;
    }
    const live = b.s.sideThrow.live;
    if (live) {
      if (!trace.liveAtCatch) { trace.liveAtCatch = { swap: live.swap, landingX: live.landingX, facing: live.facing }; trace.catchX = b.me.x; }
      if (!live.released) {
        trace.holdSteps++;
        assert.equal(b.me.facing, initialFacing, 'facing stays unresolved during the hold');
        trace.facingDuringHold.add(b.me.facing);
        trace.hpAfter = b.other.hp;
        assert.equal(b.other.hp, trace.hpBefore, 'no damage lands before release');
        const action = b.me.action!;
        const pose = celAt('banditSideThrow', action.time, moves).cel.pose;
        if (pose === 1) trace.holdPose1++;
        if (pose === 2) trace.holdPose2++;
        assert.ok(pose === 1 || pose === 2, `hold pose is grab-hold or grab-turn, got ${pose}`);
        const expected = sideThrowHoldPosition(b.me.x, live.facing, pose);
        const error = Math.hypot(b.other.x - expected.x, b.other.y - expected.y);
        trace.maxSocketError = Math.max(trace.maxSocketError, error);
        assert.ok(error < 1e-6, `victim aligns to hand socket (error ${error})`);
        assert.equal(b.other.reaction, 'heavy');
        assert.equal(b.other.action, null);
      } else {
        if (trace.releaseStep === null) trace.releaseStep = step;
        trace.facingDuringRelease.add(b.me.facing);
        trace.hpAtRelease = b.other.hp;
        trace.transferSeen ||= b.s.transfer?.victim === b.otherSlot;
      }
    } else if (trace.liveAtCatch && trace.landingStep === null && b.s.transfer === null && b.other.reaction === 'down' && b.other.y === 0) {
      trace.landingStep = step;
      trace.facingAtLanding = b.me.facing;
      trace.hpAfter = b.other.hp;
      break;
    }
  }
  trace.events.push(...(b.s.events as FightEvent[]));
  return trace;
}

/* ---------------------------------------------------------------- art/data */

test('Close grab and side throw joins the released Bandit catalog with the measured six-cel clip and rules 167', () => {
  assert.equal(RULES_IDENTITY_VERSION, 167);
  assert.ok(ATTACK_IDS.includes('banditSideThrow'));
  assert.deepEqual(BANDIT_ATTACK_IDS, [...NINE_NORMALS, 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditSideThrow']);
  assert.deepEqual(fighterAttackGrants('bandit'), [...ALL_BANDIT_ACTIONS]);
  assert.deepEqual(meleeRoute('banditSideThrow'), { stance: 'standing', entry: 'standalone', transition: 'hold' });
  assert.equal(lightHandOf('banditSideThrow'), null, 'the throw never spends a light hand slot');
  assert.equal(RANGED_ATTACK_IDS.includes('banditSideThrow'), false, 'the catch uses the active front zone');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('banditSideThrow')), false, 'no finite combo recipe links the throw');
  assert.equal(spriteSets.banditSideThrow.count, 5);
  assert.equal(reusedFrameSource('banditSideThrow', 4)!.category, 'bandit');
  assert.equal(reusedFrameSource('banditSideThrow', 4)!.index, 0);
  const m = moves.banditSideThrow;
  assert.deepEqual(m.cels.map(c => [c.phase, Math.round(c.duration * 1000), c.pose]), [
    ['windup', 210, 0], ['active', 140, 1], ['settle', 100, 2],
    ['settle', 100, 3], ['settle', 90, 3], ['recovery', 460, 4],
  ]);
  assert.equal(m.damage, 16);
  assert.equal(m.level, 'mid');
  assert.equal(m.push, 0);
  assert.equal(m.reaction, 'down');
  assert.equal(m.lift, 300);
  assert.deepEqual(m.stop, [0.055, 0.085]);
  assert.equal(m.windup, 0.21);
  assert.equal(m.active, 0.14);
  assert.equal(m.recovery, 0.75);
  const bnd = sideThrowBoundaries();
  assert.deepEqual(bnd, { start: 0, catchStart: 0.21, catchEnd: 0.35, turn: 0.35, release: 0.45, landing: 0.64, recoveryStart: 0.64, total: 1.1 });
  assert.equal(m.cels[1].hit.length, 1);
  assert.deepEqual(m.cels[1].hit[0], scaleBoxesBy([ledger.catch_zone], BANDIT_SCALE)[0]);
  const catchZone = scaleBoxesBy([ledger.catch_zone], BANDIT_SCALE)[0]!;
  assert.ok(catchZone.left > 0, 'front-only catch zone');
  for (let index = 0; index < m.cels.length; index++) if (index !== 1) assert.deepEqual(m.cels[index].hit, [], 'only the active grab-hold cel catches');
  assert.deepEqual(strikeStarts('banditSideThrow', m.cels), [0.21]);
  assert.equal(strikeAt('banditSideThrow', 0.209, moves), -1);
  assert.equal(strikeAt('banditSideThrow', 0.21, moves), 0);
  assert.equal(strikeAt('banditSideThrow', 0.349, moves), 0);
  assert.equal(strikeAt('banditSideThrow', 0.35, moves), -1);
  assert.equal(poseLimit('banditSideThrow'), 4);
  assert.equal(BANDIT_POLICY_PATHS.some(path => path.at(-1) === 'banditSideThrow'), true);
  assert.deepEqual(policyPaths('bandit', 'p1'), BANDIT_POLICY_PATHS);
  assert.deepEqual(policyAbilities('bandit', 'p2'), BANDIT_POLICY_ABILITIES);
  assert.deepEqual(policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths), []);
  assert.ok(fighterSpriteCategories('bandit').includes('banditSideThrow'));
  assert.equal(stageById('bandit').next, 'epilogue', 'the real Story finale remains the epilogue route');
});

test('asset ledger binds pinned specials-v1 sources, lossless runtime WebPs, handoff registrations and measured envelopes', () => {
  assert.equal(ledger.key, 'banditSideThrow');
  assert.equal(ledger.issue, 1124);
  assert.equal(ledger.source_revision, SOURCE_REVISION);
  assert.equal(ledger.calibration, 1.0);
  assert.equal(ledger.runtime_scale, BANDIT_SCALE);
  assert.equal(ledger.slots.length, 5);
  assert.deepEqual(ledger.slots.map(slot => slot.pose), ['grab-open', 'grab-hold', 'grab-turn', 'grab-release', 'idle-a']);
  assert.deepEqual(manifest.banditSideThrow, ledger.slots.map(slot => slot.registration));
  assert.deepEqual(ledger.reusedFrames, [['banditSideThrow', 4, 'bandit', 0]]);
  assert.deepEqual(manifest.banditSideThrow[4], manifest.bandit[0]);
  assert.equal(ledger.slots[4].source_sha256, baseSums.get('poses/idle-a.png'));
  assert.equal(ledger.slots[4].source_sha256, pinnedSums.get('poses/idle-a.png'));
  const sourceRoot = new URL('../../handoff/fighters/bandit/specials-v1/', import.meta.url);
  for (const slot of ledger.slots.slice(0, 4)) {
    const file = slot.source.replace('handoff/fighters/bandit/specials-v1/', '');
    assert.equal(pinnedSums.get(file), slot.source_sha256, `${slot.pose}: pinned source hash`);
    assert.equal(sha256(readFileSync(new URL(file, sourceRoot))), slot.source_sha256, `${slot.pose}: source file matches SHA256SUMS`);
    const runtimeBytes = readFileSync(new URL(`../../${slot.runtime}`, import.meta.url));
    assert.equal(sha256(runtimeBytes), slot.runtime_sha256, `${slot.pose}: runtime WebP hash`);
    assert.equal(slot.rgba_matches_source, true, `${slot.pose}: lossless runtime pixels`);
    assert.equal(ledger.uniqueWebps[String(slot.index)]!.sha256, slot.runtime_sha256);
    assert.equal(slot.reusedFrom, null);
    if (slot.source_sheet) {
      const sheet = slot.source_sheet.replace('handoff/fighters/bandit/specials-v1/', '');
      assert.equal(sha256(readFileSync(new URL(sheet, sourceRoot))), slot.source_sheet_sha256, `${slot.pose}: source sheet hash`);
    }
  }
  assert.equal(ledger.slots[2].drawFaces, 'left');
  assert.equal(ledger.slots[3].drawFaces, 'left');
  assert.equal(ledger.slots[1].features.grip!.world_x, SIDE_THROW_SOCKETS.hold.x);
  assert.equal(ledger.slots[1].features.grip!.world_height, SIDE_THROW_SOCKETS.hold.height);
  assert.equal(ledger.slots[2].features.grip!.world_x, SIDE_THROW_SOCKETS.turn.x);
  assert.equal(ledger.slots[2].features.grip!.world_height, SIDE_THROW_SOCKETS.turn.height);
  assert.equal(ledger.slots[3].features.release!.world_x, SIDE_THROW_SOCKETS.release.x);
  assert.equal(ledger.slots[3].features.release!.world_height, SIDE_THROW_SOCKETS.release.height);
  assert.equal(sideThrowSocket(1).x, SIDE_THROW_SOCKETS.hold.x * BANDIT_SCALE);
  assert.equal(sideThrowSocket(2).height, SIDE_THROW_SOCKETS.turn.height * BANDIT_SCALE);
  assert.equal(SIDE_THROW_HOLD_BODY_CENTER, ledger.sockets.target_body_center);
  assert.equal(SIDE_THROW_CLEARANCE, ledger.sockets.clearance);
  assert.equal(SIDE_THROW_ARC_PEAK, ledger.sockets.arc_peak);
  assert.equal(SIDE_THROW_BODY_GAP, ledger.sockets.body_gap);
  assert.equal(SIDE_THROW_BAND_LOW, ledger.sockets.band.low);
  assert.equal(SIDE_THROW_BAND_HIGH, ledger.sockets.band.high);
  assert.equal(SIDE_THROW_SCALE, BANDIT_SCALE);
  assert.deepEqual(ledger.catch_zone, { left: 25, bottom: 0, right: 150, top: 365 });
  for (let pose = 0; pose < 5; pose++) {
    const binding = registeredClipPose(BANDIT_POSE_REGISTRATION, 'banditSideThrow', pose);
    assert.equal(binding.set, 'banditSideThrow');
    assert.equal(binding.frame, pose);
    assert.deepEqual(combatData.geometry.banditSideThrow[pose], scaleBoxesBy(ledger.slots[pose]!.hurt, BANDIT_SCALE), `${pose}: calibrated hurt geometry`);
    assert.deepEqual(poseContactBoxes(binding.contact), combatData.geometry.banditSideThrow[pose]);
  }
  assert.equal(ledger.slots[1].features.grip!.world_x > ledger.slots[0].hurt[0]!.left, true);
});

test('phase boundaries draw every mapped cel with its registered pose and zero hit zones outside the active catch', () => {
  const s = createFightState('street', true, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } });
  s.phase = 'fighting';
  const actor = s.player;
  actor.x = 700; actor.facing = 1;
  const samples: Array<[number, number]> = [[0, 0], [0.209, 0], [0.211, 1], [0.349, 1], [0.351, 2], [0.449, 2], [0.451, 3], [0.549, 3], [0.551, 3], [0.639, 3], [0.641, 4], [1.099, 4]];
  for (const [time, pose] of samples) {
    actor.action = { kind: 'banditSideThrow', time, connected: false, exec: 1 };
    const { cel } = celAt('banditSideThrow', time, moves);
    assert.equal(cel.pose, pose, `time ${time} pose`);
    const draw = registeredDraw('bandit', actor, 0, FIGHTERS, moves)!;
    assert.equal(draw.category, 'banditSideThrow');
    assert.equal(draw.index, pose);
    const sprite = idleFallbackSprite('bandit', actor, 0, FIGHTERS, moves);
    assert.equal(sprite.category, 'banditSideThrow');
    assert.equal(sprite.index, pose);
    const geom = fighterGeometry(actor, false, moves, 'bandit', FIGHTERS);
    assert.deepEqual(geom.hurt, combatData.geometry.banditSideThrow[pose].map(box => ({
      left: actor.x + box.left, right: actor.x + box.right, bottom: box.bottom, top: box.top,
    })));
    assert.equal(geom.hit.length, pose === 1 ? 1 : 0, `time ${time}: only grab-hold has the catch zone`);
  }
  actor.facing = -1;
  actor.action = { kind: 'banditSideThrow', time: 0.25, connected: false, exec: 1 };
  const geom = fighterGeometry(actor, false, moves, 'bandit', FIGHTERS);
  const zone = combatData.geometry.banditSideThrow[1] && moves.banditSideThrow.cels[1].hit[0]!;
  assert.deepEqual(geom.hit, [{ left: actor.x - zone.right, right: actor.x - zone.left, bottom: zone.bottom, top: zone.top }], 'mirrored catch zone');
  assert.equal(geom.hit[0]!.right < actor.x, true, 'front-only zone stays on the facing side');
});

/* ---------------------------------------------------------------- input/chord */

test('real human Forward -> Back + Light starts in both seats and facings, consumes stamps and preserves normal routes', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      for (const holdBack of [true, false]) {
        const b = branch(seat, { onLeft, gap: 160 });
        const steps = sideThrowChordSteps(b.me.facing, holdBack);
        steps.forEach((sample, index) => {
          stepBranch(b, sample);
          if (index < steps.length - 1) assert.equal(b.me.action, null, `${seat}/${onLeft}/${holdBack}: does not start early at step ${index}`);
        });
        assert.equal(b.me.action?.kind, 'banditSideThrow');
        assert.equal(b.me.action?.time, 0);
        assert.equal(b.me.action?.exec, 1);
        assert.equal(seatRuntime(b.s, b.seat).commands.forwardBack, -Infinity, 'a legal chord consumes its stamps');
      }
    }
  }
  // Denied chord leaves history untouched and never starts.
  const denied = branch('p1', { gap: 160 });
  const chord = sideThrowChordSteps(1);
  chord.slice(0, -1).forEach(sample => stepBranch(denied, sample));
  stepBranch(denied, input({ left: true, block: true }, [press('light')]));
  assert.equal(denied.me.action, null, 'guard refuses the chord');
  // Stale window and wrong button are refused; neutral Light still starts the straight.
  {
    const stale = branch('p1');
    const s = sideThrowChordSteps(1);
    s.slice(0, -1).forEach(x => stepBranch(stale, x));
    for (let i = 0; i < 70; i++) stepBranch(stale, idle());
    stepBranch(stale, input({}, [press('light')]));
    assert.notEqual(stale.me.action?.kind, 'banditSideThrow', 'stale window never starts the throw');
  }
  {
    const wrong = branch('p1');
    const s = sideThrowChordSteps(1);
    s.slice(0, -1).forEach(x => stepBranch(wrong, x));
    stepBranch(wrong, input({ left: true }, [press('heavy')]));
    assert.notEqual(wrong.me.action?.kind, 'banditSideThrow', 'wrong button never starts the throw');
  }
  // A plain neutral Light after a completed throw starts the ordinary near straight and alternates the hand.
  const straight = branch('p1', { gap: 160 });
  const st = sideThrowChordSteps(1);
  st.forEach(sample => stepBranch(straight, sample));
  for (let i = 0; i < 220 && straight.me.action !== null; i++) stepBranch(straight, idle());
  assert.equal(straight.me.action, null);
  stepBranch(straight, input({}, [press('light')]));
  assert.equal((straight.me.action as Fight['player']['action'])?.kind, 'banditNearStraight', 'neutral Light keeps the normal straight route');
  // Direction-history helpers: every sibling Bandit chord stays distinct and consumes its own window.
  const cs = () => ({
    forward: false, back: false, facing: 1, forwardTap: -Infinity, forwardDouble: -Infinity,
    backTap: -Infinity, backForward: -Infinity, forwardBack: 10, modifier: null, modifierUntil: -Infinity, heldModifier: null,
  });
  assert.equal(banditSideThrowChord(cs(), idleInput(), 1, 10.1, true), true);
  assert.equal(banditSideThrowChord(cs(), idleInput(), 1, 10.1, false), false, 'airborne refuses');
  assert.equal(banditSideThrowChord(cs(), { ...idleInput(), down: true }, 1, 10.1, true), false);
  assert.equal(banditSideThrowChord(cs(), { ...idleInput(), up: true }, 1, 10.1, true), false);
  assert.equal(banditSideThrowChord(cs(), { ...idleInput(), block: true }, 1, 10.1, true), false);
  assert.equal(banditSideThrowChord({ ...cs(), forwardBack: 10, backForward: 10.2 }, idleInput(), 1, 10.3, true), false, 'newer back-forward supercedes');
  assert.equal(banditSideThrowChord({ ...cs(), forwardBack: 10 }, idleInput(), 1, 13, true), false, 'stale window refuses');
  assert.equal(banditSideThrowChord({ ...cs(), forwardBack: 10 }, idleInput(), 1, 10.1, true), true);
  // Sibling chords recognise their own route at the shared grammar.
  assert.equal(banditBellyShoveChord({ ...cs(), forwardBack: -Infinity, backForward: 10 }, idleInput(), 1, 10.1, true), true);
  assert.equal(banditHeadlongChord({ ...cs(), forwardDouble: 10 }, idleInput(), 1, 10.1, true), true);
  assert.equal(banditGroundWaveChord({ ...cs(), backForward: 10 }, idleInput(), 1, 10.1, true), true);
  assert.equal(banditSkyBellyChord({ ...cs(), forwardBack: 10 }, idleInput(), 1, 10.1, true), true);
  assert.equal(banditTumbleChord({ ...cs(), forwardDouble: 10 }, idleInput(), 1, 10.1, true), true);
  assert.equal(banditFloorTileChord({ ...cs(), backForward: 10 }, idleInput(), 1, 10.1, true), true);
});

test('all nine normal slots and sibling specials keep their routes beside the side throw chord', () => {
  const b = branch('p1', { gap: 160 });
  const run = (samples: FightInput[]): string | null => {
    const fresh = branch('p1', { gap: 160 });
    samples.forEach(sample => stepBranch(fresh, sample));
    assert.ok(fresh.me.action);
    return fresh.me.action!.kind;
  };
  // Back -> Forward + Light, Down + Light, neutral Light.
  assert.equal(run([input({ left: true }), input({ left: true }), input(), input(), input({ right: true }), input({ right: true }), input({}, [press('light')])]), 'banditBellyShove');
  assert.equal(run([input({ down: true }), input({ down: true }, [press('light')])]), 'banditLowStraight');
  assert.equal(run([input(), input({}, [press('light')])]), 'banditNearStraight');
  assert.equal(run([input(), input({}, [press('light')])]), 'banditNearStraight', 'fresh branch repeats near hand');
  // Heavy: Forward -> Forward, Back -> Forward, Down + Heavy, neutral Heavy.
  assert.equal(run([input({ right: true }), input({ right: true }), input(), input(), input({ right: true }), input({ right: true }), input({ right: true }, [press('heavy')])]), 'banditHeadlong');
  assert.equal(run([input({ left: true }), input({ left: true }), input(), input(), input({ right: true }), input({ right: true }), input({ right: true }, [press('heavy')])]), 'banditGroundWave');
  assert.equal(run([input({ down: true }), input({ down: true }, [press('heavy')])]), 'banditLowRising');
  assert.equal(run([input(), input({}, [press('heavy')])]), 'banditHeavyDrop');
  // Kicks: double forward, Down + kick, neutral kick.
  assert.equal(run([input({ right: true }), input({ right: true }), input(), input(), input({ right: true }), input({ right: true }), input({ right: true }, [press('leadKick')])]), 'banditTumble');
  assert.equal(run([input({ down: true }), input({ down: true }, [press('leadKick')])]), 'banditLowShoe');
  assert.equal(run([input(), input({}, [press('leadKick')])]), 'banditShoeNudge');
  assert.equal(run([input({ left: true }), input({ left: true }), input(), input(), input({ right: true }), input({ right: true }), input({ right: true }, [press('rearKick')])]), 'banditFloorTile');
  assert.equal(run([input({ down: true }), input({ down: true }, [press('rearKick')])]), 'banditLowSweep');
  assert.equal(run([input(), input({}, [press('rearKick')])]), 'banditShoePress');
  assert.equal(run([input({ right: true }), input({ right: true }), input(), input(), input({ left: true }), input({ left: true }), input({ left: true }, [press('rearKick')])]), 'banditSkyBelly');
  assert.equal(b.me.action, null);
});

/* ---------------------------------------------------------------- grab/release */

test('valid catch beats stand and low guard, holds at the hand socket, deals one -16 hit at release and swaps sides with facing after release', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      for (const guard of ['none', 'high', 'low'] as const) {
        const b = branch(seat, { onLeft, gap: 160, startX: 700 });
        const guardSample = (): FightInput => guard === 'high'
          ? input({ block: true })
          : guard === 'low' ? input({ block: true, down: true }) : idle();
        const startFacing = b.me.facing;
        const trace = runThrow(b, { otherSample: () => guardSample(), maxTicks: 260 });
        assert.equal(trace.hitCount, 1, `${seat}/${onLeft}/${guard}: one release hit event`);
        assert.equal(trace.hpBefore - trace.hpAtRelease, 16, `${seat}/${onLeft}/${guard}: damage lands once at release`);
        assert.equal(trace.hpAtRelease, trace.hpAfter, 'no extra damage during the arc or landing');
        assert.equal(trace.holdSteps > 0, true, `${seat}/${onLeft}/${guard}: attached hold happened`);
        assert.equal(trace.holdPose1 > 0 && trace.holdPose2 > 0, true, `${seat}/${onLeft}/${guard}: grab-hold and grab-turn both hold the victim`);
        assert.ok(trace.maxSocketError < 1e-6, 'victim stays aligned to the hand socket');
        assert.deepEqual([...trace.facingDuringHold], [startFacing], 'facing stays unresolved during hold');
        assert.deepEqual([...trace.facingDuringRelease], [startFacing], 'facing resolves only after release');
        assert.equal(trace.liveAtCatch!.swap, true, 'mid-arena throw commits to fair side swap');
        assert.equal(trace.liveAtCatch!.landingX, trace.catchX! - startFacing * SIDE_THROW_CLEARANCE);
        assert.equal(trace.facingAtLanding, -startFacing as 1 | -1, 'attacker faces the swapped landing after release');
        assert.equal(trace.transferSeen, true);
        assert.equal(b.other.x, trace.liveAtCatch!.landingX);
        assert.equal(b.other.reaction, 'down');
        assert.equal(Math.sign(b.other.x - b.me.x), -startFacing, 'victim lands on the opposite side');
        assert.ok(Math.abs(b.other.x - b.me.x) >= SIDE_THROW_BODY_GAP);
        // Wake-up is ordinary and returns control.
        for (let i = 0; i < 240 && (b.other.reaction !== null || b.other.stun > 0); i++) stepBranch(b, idle(), guardSample());
        assert.equal(b.other.reaction, null, `${seat}/${onLeft}/${guard}: victim wakes up`);
        assert.equal(b.other.stun, 0);
        assert.equal(b.s.player.action ?? b.s.worker.action, null);
      }
    }
  }
});

test('out-of-range whiff and back-step defeat the catch, skip to recovery and report a clean miss', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      // Far whiff at 340 px: never catches, skips to the idle recovery at active end.
      const far = branch(seat, { gap: 340, onLeft });
      const farFacing = far.me.facing;
      const trace = runThrow(far, { maxTicks: 200 });
      assert.equal(trace.holdSteps, 0);
      assert.equal(trace.hitCount, 0);
      assert.equal(far.other.hp, far.other.maxHp, 'far whiff deals no damage');
      assert.equal(trace.liveAtCatch, null);
      assert.ok(trace.events.some(event => event.type === 'miss' && event.target === far.meSlot), `${seat}/${onLeft}: whiff emits miss`);
      assert.equal(far.me.action, null);
      assert.equal(far.me.facing, farFacing);
      // Back-step: target walks away from a close start during the windup, leaving the short catch
      // even while the trailing walk hurt drawing would otherwise overlap the hand zone.
      for (const gap of [160, 230]) {
        const backstep = branch(seat, { gap, onLeft, startX: 700 });
        const away = backstep.other.x > backstep.me.x ? { right: true } : { left: true };
        const trace2 = runThrow(backstep, { otherSample: () => input(away), maxTicks: 200 });
        assert.equal(trace2.holdSteps, 0, `${seat}/${onLeft}/${gap}: walking away defeats the catch`);
        assert.equal(trace2.hitCount, 0);
        assert.equal(backstep.other.hp, backstep.other.maxHp);
        assert.ok(trace2.events.some(event => event.type === 'miss' && event.target === backstep.meSlot));
      }
    }
  }
});

test('airborne, downed, stunned and invulnerable targets are rejected, and startup interruption defeats the throw', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // Airborne target high above the catch zone.
    const air = branch(seat, { gap: 160 });
    air.other.y = 320; air.other.vy = 0;
    assert.equal(canSideThrowCatch(air.s, air.meSlot, air.otherSlot), false);
    const airTrace = runThrow(air, { maxTicks: 220 });
    assert.equal(airTrace.holdSteps, 0);
    assert.equal(airTrace.hitCount, 0);
    assert.equal(air.other.hp, air.other.maxHp);
    // Downed target.
    const down = branch(seat, { gap: 160 });
    down.other.reaction = 'down'; down.other.stun = 1;
    const downTrace = runThrow(down, { maxTicks: 220 });
    assert.equal(downTrace.holdSteps, 0);
    assert.equal(downTrace.hitCount, 0);
    assert.equal(down.other.hp, down.other.maxHp);
    // Invulnerable target (e.g. back-step dodge / wake protection).
    const inv = branch(seat, { gap: 160 });
    inv.other.invulnerable = 1;
    const invTrace = runThrow(inv, { maxTicks: 220 });
    assert.equal(invTrace.holdSteps, 0);
    assert.equal(invTrace.hitCount, 0);
    const dodging = branch(seat, { gap: 160 });
    dodging.other.dodge = 0.5;
    assert.equal(canSideThrowCatch(dodging.s, dodging.meSlot, dodging.otherSlot), false, 'active dodge refuses the grab');
    const dodgingTrace = runThrow(dodging, { maxTicks: 220 });
    assert.equal(dodgingTrace.holdSteps, 0);
    assert.equal(dodgingTrace.hitCount, 0);
    // Real opponent jab interrupts Bandit during the open-arms startup before the catch window.
    const b = branch(seat, { gap: 160 });
    const chord = sideThrowChordSteps(b.me.facing);
    const targetPress = press('light');
    chord.forEach((sample, index) => {
      const last = index === chord.length - 1;
      stepBranch(b, sample, last ? input({}, [targetPress]) : idle());
    });
    assert.equal(b.me.action?.kind, 'banditSideThrow');
    let interrupted = false;
    for (let i = 0; i < 30; i++) {
      const events = stepBranch(b, idle());
      if (events.some(event => event.type === 'hit' && event.target === b.meSlot)) interrupted = true;
      if (b.me.action === null) break;
      assert.equal(b.s.sideThrow.live, null, `${seat}: interrupted startup never starts a hold`);
    }
    assert.equal(interrupted, true, `${seat}: the real opponent jab lands during startup`);
    assert.equal(b.other.hp, b.other.maxHp, `${seat}: interrupted throw deals zero damage`);
    assert.equal(b.me.action, null, `${seat}: interrupted action clears`);
    assert.equal(b.s.sideThrow.live, null);
  }
});

test('near either wall a fair side swap is replaced by the bounded same-side knockdown with damage once', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const wall of ['left', 'right'] as const) {
      const left = wall === 'left';
      const startX = left ? 275 : 1325;
      const onLeft = left; // facing right at the left wall, facing left at the right wall
      const b = branch(seat, { startX, onLeft, gap: 160 });
      const startFacing = b.me.facing;
      const trace = runThrow(b, { maxTicks: 230 });
      assert.equal(sideThrowLandingPlan(b.me.x, startFacing).swap, false);
      assert.equal(trace.holdSteps > 0, true);
      assert.equal(trace.hitCount, 1);
      assert.equal(trace.hpBefore - trace.hpAtRelease, 16);
      assert.equal(trace.hpAtRelease, trace.hpAfter);
      assert.equal(trace.liveAtCatch!.swap, false, `${seat}/${wall}: swap refused near wall`);
      assert.ok(trace.liveAtCatch!.landingX >= SIDE_THROW_BAND_LOW && trace.liveAtCatch!.landingX <= SIDE_THROW_BAND_HIGH, 'bounded inside composition band');
      assert.ok(trace.liveAtCatch!.landingX >= combatData.arena.minX && trace.liveAtCatch!.landingX <= combatData.arena.maxX);
      assert.ok((trace.liveAtCatch!.landingX - b.me.x) * startFacing >= 0, 'same-side landing');
      assert.equal(trace.facingAtLanding, startFacing, 'attacker keeps facing the same-side landing after release');
      assert.ok((b.other.x - b.me.x) * startFacing > 0, 'victim lands on the original side');
      assert.equal(b.other.reaction, 'down');
      assert.equal(b.other.x, trace.liveAtCatch!.landingX);
      assert.deepEqual(sideThrowLandingPlan(b.me.x, startFacing), { swap: false, landingX: trace.liveAtCatch!.landingX });
    }
  }
});

/* ---------------------------------------------------------------- snapshot/replay */

test('restore during the hold and replay reproduce release, facing and contact on the same steps', () => {
  const state = createFightState('street', true, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 700; state.worker.x = 860; state.player.facing = 1; state.worker.facing = -1;
  const live = new FightSession('street', true, state);
  const chord = sideThrowChordSteps(1);
  for (const sample of chord) live.stepFrame(sample);
  assert.equal(state.player.action?.kind, 'banditSideThrow');
  for (let i = 0; i < 80 && !(state.sideThrow.live && !state.sideThrow.live.released && state.player.action!.time >= 0.36); i++) live.stepFrame(idle());
  assert.ok(state.sideThrow.live && !state.sideThrow.live.released, 'moment saved during attached hold');
  const snapshot = serializeTrainingSnapshot(state, { speed: 1, hitboxes: false });
  const parsed = parseTrainingSnapshot(snapshot, { fighters: FIGHTERS });
  assert.deepEqual(parsed.state.sideThrow, state.sideThrow);
  const restored = restoreTrainingSnapshot(parsed);
  const replayed = new FightSession('street', true, restored, undefined, undefined, FIGHTERS);
  const compare: Array<{ step: number; original: unknown; restored: unknown }> = [];
  for (let step = 0; step < 140; step++) {
    live.stepFrame(idle());
    replayed.stepFrame(idle());
    const o = state, r = restored;
    const sig = (s: Fight) => ({
      hpPlayer: s.player.hp, hpWorker: s.worker.hp,
      px: s.player.x.toFixed(4), py: s.player.y.toFixed(4), pf: s.player.facing,
      wx: s.worker.x.toFixed(4), wy: s.worker.y.toFixed(4), wf: s.worker.facing,
      action: s.player.action ? `${s.player.action.kind}:${s.player.action.time.toFixed(4)}:${s.player.action.result ?? ''}:${s.player.action.contacts?.join(',') ?? ''}` : '',
      wr: `${s.worker.reaction ?? ''}:${s.worker.stun.toFixed(4)}`,
      live: JSON.stringify(s.sideThrow.live), transfer: JSON.stringify(s.transfer),
      getup: JSON.stringify(s.getup.state), wgetup: JSON.stringify(s.p2.getup.state),
      events: s.events.map(e => `${e.type}:${e.attack ?? ''}:${e.target}:${e.power}`).join('|'),
    });
    const a = sig(o), b = sig(r);
    if (step === 0) assert.deepEqual(r.sideThrow, o.sideThrow, 'restored hold matches');
    assert.deepEqual(b, a, `step ${step}: restored session diverges`);
    if (o.events.some(e => e.type === 'hit' && e.attack === 'banditSideThrow')) compare.push({ step, original: a, restored: b });
  }
  assert.equal(compare.length, 1, 'one release step');
  assert.equal(state.worker.hp, state.worker.maxHp - 16);
  assert.equal(restored.worker.hp, state.worker.maxHp - 16);
  assert.equal(state.player.facing, -1);
  assert.equal(restored.player.facing, -1);
  live.dispose(); replayed.dispose();

  // Replay a live pure-input side throw recording with zero mismatches.
  const match = { p1: 'bandit' as const, p2: 'boxer' as const, controllers: { p1: 'human' as const, p2: 'ai' as const } };
  const session = new FightSession('street', true, undefined, undefined, match, FIGHTERS, { p1: 7, p2: 7 });
  session.training.setDummy('idle');
  const recorder = new FightReplayRecorder({ difficulty: 'street', training: true, dummy: 'idle', match, build: 'side-throw-replay' }, session.profile());
  session.start();
  recorder.transition('start');
  let chordIndex = -1, sawThrow = false;
  for (let tick = 0; tick < 700; tick++) {
    const s = session.state;
    let sample = idle();
    if (s.phase === 'fighting' && chordIndex < 0) {
      if (s.worker.x - s.player.x > 185) sample = input({ right: true });
      else chordIndex = 0;
    } else if (chordIndex >= 0 && chordIndex < chord.length) sample = chord[chordIndex++]!;
    session.stepFrame(sample);
    recorder.record(session.state, sample);
    if (s.player.action?.kind === 'banditSideThrow') sawThrow = true;
  }
  assert.equal(sawThrow, true, 'live recording contains the human side throw');
  const text = serializeFightReplay(recorder.snapshot(session.state, session.profile()));
  const replay = parseFightReplay(text, { build: 'side-throw-replay' });
  assert.ok(replay.commands.some(command => command.actor === 'player' && command.kind === 'banditSideThrow'));
  assert.ok(replay.contacts.some(contact => contact.type === 'hit' && contact.attack === 'banditSideThrow' && contact.power === 16));
  const check = checkFightReplay(replay, { build: 'side-throw-replay' });
  assert.equal(check.ok, true, check.mismatches.join('; '));
  assert.deepEqual(check.mismatches, []);
  session.dispose();
});

test('pause preserves the hold, and retry/training reset clear the live hold cleanly', () => {
  const state = createFightState('street', true, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 700; state.worker.x = 860; state.player.facing = 1; state.worker.facing = -1;
  const session = new FightSession('street', true, state);
  for (const sample of sideThrowChordSteps(1)) session.stepFrame(sample);
  for (let i = 0; i < 80 && !(state.sideThrow.live && state.player.action!.time >= 0.36); i++) session.stepFrame(idle());
  const before = { px: state.player.x, wx: state.worker.x, wy: state.worker.y, time: state.player.action!.time, live: { ...state.sideThrow.live! } };
  session.pause();
  for (let i = 0; i < 30; i++) session.stepFrame(idle());
  assert.deepEqual({ px: state.player.x, wx: state.worker.x, wy: state.worker.y, time: state.player.action!.time, live: state.sideThrow.live }, before);
  session.resume();
  for (let i = 0; i < 120; i++) session.stepFrame(idle());
  assert.equal(state.worker.hp, state.worker.maxHp - 16);

  const second = createFightState('street', true, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  second.phase = 'fighting'; second.countdown = 0;
  second.player.x = 700; second.worker.x = 860; second.player.facing = 1; second.worker.facing = -1;
  const s2 = new FightSession('street', true, second);
  for (const sample of sideThrowChordSteps(1)) s2.stepFrame(sample);
  for (let i = 0; i < 80 && !(second.sideThrow.live && !second.sideThrow.live.released); i++) s2.stepFrame(idle());
  assert.ok(second.sideThrow.live);
  s2.training.setDummy('idle');
  assert.equal(second.sideThrow.live, null);
  assert.equal(second.worker.hp, second.worker.maxHp);
});

/* ---------------------------------------------------------------- named policy */

interface CpuFixture {
  state: Fight; session: FightSession; seat: Seat; bandit: Fighter; target: Fighter; targetSlot: 'player' | 'worker';
}

function cpuFight(seat: Seat, gap: number, options: { difficulty?: Difficulty; onLeft?: boolean; training?: boolean; registry?: FighterRegistry; id?: string } = {}): CpuFixture {
  const difficulty = options.difficulty ?? 'street';
  const registry = options.registry ?? FIGHTERS;
  const id = options.id ?? 'bandit';
  const match: MatchConfig = seat === 'p1'
    ? { p1: id, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
    : { p1: 'boxer', p2: id, controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState(difficulty, options.training === true, match, registry);
  if (options.training) state.training.dummy = 'cpu';
  state.phase = 'fighting'; state.countdown = 0;
  const slot = seat === 'p1' ? 'player' : 'worker', targetSlot = seat === 'p1' ? 'worker' : 'player';
  const bandit = state[slot], target = state[targetSlot];
  const onLeft = options.onLeft ?? true;
  bandit.x = 600; target.x = onLeft ? 600 + gap : 600 - gap;
  bandit.facing = onLeft ? 1 : -1; target.facing = onLeft ? -1 : 1;
  const session = new FightSession(difficulty, options.training === true, state, undefined, undefined, registry);
  seedBandit({ state, session, seat, bandit, target, targetSlot }, 7);
  return { state, session, seat, bandit, target, targetSlot };
}

function seedBandit(f: CpuFixture, seed: number): void {
  const memory = f.state.bandit[f.seat];
  memory.seed = seed; memory.rngState = seed;
}

function stepCpu(f: CpuFixture, targetSample: FightInput = idle(), pinGap?: number): FightEvent[] {
  if (pinGap !== undefined && f.target.action === null && f.target.reaction === null && f.bandit.action === null) {
    f.target.x = f.bandit.x + f.bandit.facing * pinGap;
    f.target.facing = -f.bandit.facing as 1 | -1;
  }
  if (f.seat === 'p2') f.session.stepFrame(targetSample);
  else f.session.stepRound({ p1: idleFightInput(), p2: targetSample });
  return [...(f.state.events as FightEvent[])];
}

function withoutGrants(id: string, dropped: readonly string[]): FighterRegistry {
  const base = FIGHTERS.descriptor('bandit');
  const descriptor: FighterDescriptor = { ...base, id, grants: base.grants.filter(grant => !dropped.includes(grant)) };
  return defineFighterRegistry([FIGHTERS.descriptor('boxer'), descriptor]);
}

function firstPolicyThrow(seat: Seat, difficulty: Difficulty, onLeft: boolean, options: { guard?: 'high' | 'low' | 'none'; gap?: number; seed?: number; registry?: FighterRegistry; id?: string; maxTicks?: number; pin?: boolean } = {}): { tick: number | null; gap: number; fixture: CpuFixture } {
  const f = cpuFight(seat, options.gap ?? 160, { difficulty, onLeft, registry: options.registry, id: options.id });
  seedBandit(f, options.seed ?? 6);
  const guard = options.guard ?? 'high';
  const sample = guard === 'high' ? input({ block: true }) : guard === 'low' ? input({ block: true, down: true }) : idle();
  const pin = (options.pin ?? true) ? options.gap ?? 160 : undefined;
  for (let tick = 0; tick < (options.maxTicks ?? 1800); tick++) {
    f.target.hp = f.target.maxHp;
    stepCpu(f, sample, pin);
    if (f.bandit.action?.kind === 'banditSideThrow') return { tick, gap: Math.abs(f.target.x - f.bandit.x), fixture: f };
  }
  return { tick: null, gap: Math.abs(f.target.x - f.bandit.x), fixture: f };
}

test('named bandit policy starts the throw only close, after observed guard or pause, in both AI seats and facings, later in Warmup', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const { tick, gap, fixture } = firstPolicyThrow(seat, difficulty, onLeft, { guard: 'high' });
        assert.ok(tick !== null, `${difficulty}/${seat}/${onLeft}: named policy starts side throw on held guard`);
        assert.ok(gap <= BANDIT_THROW_MAX_GAP + 1, `${difficulty}/${seat}/${onLeft}: only starts inside the close policy band (${gap})`);
        assert.equal(fixture.bandit.action!.kind, 'banditSideThrow');
        assert.equal(fixture.bandit.action!.time, 0, 'starts with the same first-step clip as human');
        const moved = Math.abs(fixture.bandit.x - 600);
        assert.ok(moved >= 0);
        fixture.session.dispose();
        const low = firstPolicyThrow(seat, difficulty, onLeft, { guard: 'low' });
        assert.ok(low.tick !== null, `${difficulty}/${seat}/${onLeft}: low guard is also caught`);
        low.fixture.session.dispose();
      }
    }
  }
  // Warmup gives more approach time before attempting the grab for the same setup.
  const street = firstPolicyThrow('p2', 'street', true, { guard: 'high', seed: 6 });
  const warmup = firstPolicyThrow('p2', 'warmup', true, { guard: 'high', seed: 6 });
  assert.ok(street.tick !== null && warmup.tick !== null);
  assert.ok(warmup.tick! > street.tick!, `Warmup waits longer before trying the grab (${street.tick} vs ${warmup.tick})`);
  const sp = banditPacing('street'), wp = banditPacing('warmup');
  assert.ok(wp.throwObserveSeconds > sp.throwObserveSeconds);
  assert.ok(wp.throwChance < sp.throwChance);
  assert.ok(wp.throwCooldown > sp.throwCooldown);
  assert.ok(wp.throwYield >= wp.neutralGap && sp.throwYield >= sp.neutralGap);
  assert.ok(wp.throwBlockYield >= wp.neutralGap && sp.throwBlockYield >= sp.neutralGap);
  assert.ok(wp.throwWhiffYield >= wp.neutralGap && sp.throwWhiffYield >= sp.neutralGap);
  street.fixture.session.dispose(); warmup.fixture.session.dispose();
});

test('policy selects the throw from an observed pause after an action, never fresh neutral or out of range or when unavailable', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // Fresh idle target: no observed action or guard, so the normal kit keeps opening.
    const fresh = firstPolicyThrow(seat, 'street', true, { guard: 'none', seed: 6 });
    assert.equal(fresh.tick, null, `${seat}: fresh neutral target does not open with the throw`);
    assert.ok(fresh.fixture.bandit.action === null || fresh.fixture.bandit.action.kind !== 'banditSideThrow');
    fresh.fixture.session.dispose();
    // Observed target action then pause at close range opens the throw.
    const paused = cpuFight(seat, 160, { difficulty: 'street', onLeft: true });
    let tick: number | null = null;
    for (let i = 0; i < 1200 && tick === null; i++) {
      paused.target.hp = paused.target.maxHp;
      // One real target start, then a quiet pause.
      const sample = i === 0 ? input({}, [press('light')]) : idle();
      stepCpu(paused, sample, 160);
      if (paused.bandit.action?.kind === 'banditSideThrow') tick = i;
    }
    assert.ok(tick !== null, `${seat}: pause after observed action opens the throw`);
    paused.session.dispose();
    // Far target with guard: outside the close band never starts the throw.
    const far = firstPolicyThrow(seat, 'street', true, { guard: 'high', gap: 360, maxTicks: 1200, pin: false });
    if (far.tick !== null) assert.ok(far.gap <= BANDIT_THROW_MAX_GAP + 1, `${seat}: never selects the throw as a far approach (gap ${far.gap})`);
    far.fixture.session.dispose();
    // Missing grant never invents the throw.
    const noGrant = withoutGrants('bandit-no-throw', ['banditSideThrow']);
    const missing = firstPolicyThrow(seat, 'street', true, { guard: 'high', registry: noGrant, id: 'bandit-no-throw' });
    assert.equal(missing.tick, null, `${seat}: missing grant refuses`);
    missing.fixture.session.dispose();
  }
});

test('resolved side throw charges a readable response window and reuse cooldown, and a whiff counts toward the defeat limit', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const pacing = banditPacing('street');
    const { tick, fixture } = firstPolicyThrow(seat, 'street', true, { guard: 'high', seed: 6 });
    assert.ok(tick !== null);
    const f = fixture;
    // Let the started throw finish; keep the target alive and measure the next start.
    let endTick: number | null = null, nextTick: number | null = null;
    for (let i = 0; i < 500; i++) {
      f.target.hp = f.target.maxHp;
      stepCpu(f, input({ block: true }), 160);
      if (endTick === null && f.bandit.action === null) {
        endTick = i;
        assert.ok(f.state.bandit[seat].throwResponse >= pacing.throwYield - 1e-6, 'hit response window');
        assert.ok(f.state.bandit[seat].attackPause >= pacing.throwYield - 1e-6, 'attack pause charged');
        assert.ok(f.state.bandit[seat].throwPause >= pacing.throwCooldown - 1e-6, 'reuse cooldown charged');
        assert.equal(f.state.bandit[seat].throwDefeats, 0, 'clean hit resets defeat count');
      } else if (endTick !== null && f.bandit.action) {
        nextTick = i; break;
      }
    }
    assert.ok(endTick !== null && nextTick !== null);
    const idleSeconds = (nextTick! - endTick!) * DT;
    assert.ok(idleSeconds >= pacing.throwYield - 2 * DT, `next start waits the response window (${idleSeconds.toFixed(3)}s)`);
    f.session.dispose();

    // A whiffed throw increments defeats and gets the whiff response window.
    const miss = firstPolicyThrow(seat, 'street', true, { guard: 'high', seed: 6 });
    assert.ok(miss.tick !== null);
    const mf = miss.fixture;
    // Target leaves the catch range once the tell starts.
    let sawWhiff = false;
    for (let i = 0; i < 300; i++) {
      if (i === 0) mf.target.x = mf.bandit.x + mf.bandit.facing * 420;
      mf.target.hp = mf.target.maxHp;
      stepCpu(mf, idle());
      if (mf.bandit.action === null) {
        const memory = mf.state.bandit[seat];
        assert.equal(memory.throwDefeats, 1);
        assert.ok(memory.throwResponse >= pacing.throwWhiffYield - 1e-6);
        assert.ok(memory.throwPause >= pacing.throwCooldown - 1e-6);
        sawWhiff = true;
        break;
      }
    }
    assert.equal(sawWhiff, true, `${seat}: whiff resolves and charges response/defeat memory`);
    mf.session.dispose();
  }
});

test('named policy memory round-trips through snapshot/replay and active Free Practice CPU runs the route', () => {
  const f = cpuFight('p2', 160, { difficulty: 'street', onLeft: true, training: true });
  // Stage a live run in a training CPU fixture and save after a throw resolves.
  for (let i = 0; i < 1500; i++) {
    f.target.hp = f.target.maxHp;
    stepCpu(f, input({ block: true }), 160);
    if (f.state.bandit.p2.throwPause > 0) break;
  }
  assert.ok(f.state.bandit.p2.throwPause > 0);
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(f.state, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  assert.deepEqual(snapshot.state.bandit, f.state.bandit);
  const restored = restoreTrainingSnapshot(snapshot);
  const restoredSession = new FightSession(restored.difficulty, true, restored, undefined, undefined, FIGHTERS);
  const liveKinds: string[] = [], restoredKinds: string[] = [];
  for (let i = 0; i < 420; i++) {
    f.target.hp = f.target.maxHp; restored.player.hp = restored.player.maxHp; restored.worker.hp = restored.worker.maxHp;
    f.bandit.hp = f.bandit.maxHp;
    stepCpu(f, input({ block: true }));
    restoredSession.stepFrame(input({ block: true }));
    liveKinds.push(`${f.bandit.action?.kind ?? ''}:${f.bandit.action?.exec ?? ''}:${f.bandit.x.toFixed(3)}:${f.state.bandit.p2.throwPause.toFixed(3)}:${f.state.bandit.p2.throwResponse.toFixed(3)}:${f.state.bandit.p2.throwRead.toFixed(3)}:${f.state.bandit.p2.rngState}`);
    restoredKinds.push(`${restored.worker.action?.kind ?? ''}:${restored.worker.action?.exec ?? ''}:${restored.worker.x.toFixed(3)}:${restored.bandit.p2.throwPause.toFixed(3)}:${restored.bandit.p2.throwResponse.toFixed(3)}:${restored.bandit.p2.throwRead.toFixed(3)}:${restored.bandit.p2.rngState}`);
    assert.equal(restored.worker.action?.kind === 'banditSideThrow', f.bandit.action?.kind === 'banditSideThrow');
  }
  assert.deepEqual(restoredKinds, liveKinds);
  f.session.dispose(); restoredSession.dispose();
  // Active Free Practice CPU: the named policy starts the throw on a guarded close player.
  const fight = prepareFreePractice({ player: 'boxer', dummy: 'bandit' }, 'cpu');
  const session = new FightSession('street', true, fight, undefined, undefined, FIGHTERS);
  fight.bandit.p2.seed = 6; fight.bandit.p2.rngState = 6;
  let began: string | null = null;
  for (let i = 0; i < 1200 && began === null; i++) {
    fight.player.hp = fight.player.maxHp;
    session.stepFrame(input({ block: true, down: true }));
    if (fight.worker.action?.kind === 'banditSideThrow') began = fight.worker.action.kind;
  }
  assert.equal(began, 'banditSideThrow', 'active Free Practice CPU runs the side throw');
  session.dispose();
  // Live replay of a CPU policy round with side throw decisions.
  const match = { p1: 'boxer', p2: 'bandit', controllers: { p1: 'human', p2: 'ai' } } as const;
  const live = new FightSession('street', false, undefined, undefined, match, FIGHTERS, { p1: 7, p2: 14 });
  const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: live.state.training.dummy, match, build: 'side-throw-policy' }, live.profile());
  live.start(); recorder.transition('start');
  for (let i = 0; i < 1400; i++) { const s = input({ block: true }); live.stepFrame(s); recorder.record(live.state, s); }
  const text = serializeFightReplay(recorder.snapshot(live.state, live.profile()));
  const replay = parseFightReplay(text, { build: 'side-throw-policy' });
  const check = checkFightReplay(replay, { build: 'side-throw-policy' });
  assert.equal(check.ok, true, check.mismatches.join('; '));
  live.dispose();
});

/* ---------------------------------------------------------------- viewer/guide */

test('guide, HUD label, viewer scenes and dummy recorder carry Forward -> Back + Light with hit/whiff outcomes', () => {
  const entries = versusGuideEntries('bandit', FIGHTERS);
  const entry = entries.find(item => item.id === 'banditSideThrow');
  assert.ok(entry);
  assert.equal(entry!.move, 'banditSideThrow');
  assert.deepEqual(entry!.steps, [{ seq: [{ dir: 'forward' }, { dir: 'back' }], button: 'light' }]);
  assert.equal(entry!.copy.ru.label, 'На другую сторону');
  assert.equal(entry!.copy.en.label, 'Side Throw');
  changeLocale('ru');
  assert.equal(i18n.t('hud:moves.banditSideThrow'), 'НА ДРУГУЮ СТОРОНУ');
  changeLocale('en');
  assert.equal(i18n.t('hud:moves.banditSideThrow'), 'SIDE THROW');
  changeLocale('ru');
  const viewer = characterById('bandit');
  const scene = viewer.scenes.find(item => item.id === 'banditSideThrow');
  assert.ok(scene);
  assert.deepEqual(scene!.outcomes, ['hit', 'whiff'], 'the command throw offers hit and whiff, never a block outcome');
  assert.ok(viewer.scenes.some(item => item.id === 'banditSideThrow'));
  // Isolated viewer hit and whiff outcomes run through the real model.
  for (const outcome of ['hit', 'whiff'] as const) {
    const resolved = resolveScene('bandit', 'banditSideThrow', outcome);
    assert.equal(resolved.actorSeat, 'p2');
    const fight = resolved.setup();
    for (let step = 0; step < resolved.steps; step++) stepIsolatedScene(fight, resolved, step);
    if (outcome === 'hit') {
      assert.equal(fight.player.hp, fight.player.maxHp - 16, 'viewer hit shows the one release wound');
    } else {
      assert.equal(fight.player.hp, fight.player.maxHp, 'viewer whiff deals no damage');
    }
  }
  // Dummy recorder stores the semantic chord and replays it through the recognizer.
  const recorder = new DummyRecorder();
  recorder.startRecording('bandit');
  recorder.record(input({}, [{ type: 'attack', kind: 'banditSideThrow' }]), 1);
  recorder.finishRecording();
  recorder.startPlayback('bandit');
  const events = recorder.sample(1).events;
  assert.equal(events.some(event => event.type === 'attack'), false);
  assert.equal(events.filter(event => event.type === 'press').length, 1);
  assert.equal(events.find(event => event.type === 'press')!.type === 'press' ? events.find(event => event.type === 'press')!.button : '', 'light');
  // The ability gate treats the move as a standing grounded standalone route.
  const gate = new AbilityGate();
  assert.equal(gate.declares('bandit', 'banditSideThrow'), true);
  const state = createFightState('street', false, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  state.phase = 'fighting'; state.player.crouch = true;
  assert.equal(gate.eligible(state, 'p1', 'banditSideThrow'), false, 'crouched route refuses');
  state.player.crouch = false;
  assert.equal(gate.eligible(state, 'p1', 'banditSideThrow'), true);
  state.sideThrow = { live: { owner: 'player', target: 'worker', exec: 1, released: false, facing: 1, swap: true, landingX: 500 } };
  assert.equal(gate.eligible(state, 'p1', 'banditSideThrow'), false, 'live hold/transfer refuses a second start');
});

test('policy gate and helper math cover both walls, bounds, facing and non-held states', () => {
  const state = createFightState('street', false, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  state.phase = 'fighting';
  const me = state.player, target = state.worker;
  me.x = 700; target.x = 860; me.facing = 1; target.facing = -1;
  assert.equal(canSideThrowCatch(state, 'player', 'worker'), true);
  target.blocking = true;
  assert.equal(canSideThrowCatch(state, 'player', 'worker'), true, 'held guard is catchable');
  target.crouch = true;
  assert.equal(canSideThrowCatch(state, 'player', 'worker'), true, 'held low guard is catchable');
  target.crouch = false; target.blocking = false;
  target.x = 620; // behind the attacker
  assert.equal(canSideThrowCatch(state, 'player', 'worker'), false, 'front-only');
  target.x = 860;
  state.transfer = { victim: 'worker', time: 0, duration: 0.2, startX: 860, startY: 0, endX: 900, peak: 50, shift: 0 };
  assert.equal(canSideThrowCatch(state, 'player', 'worker'), false);
  state.transfer = null;
  state.sideThrow = initialSideThrowState();
  assert.deepEqual(sideThrowLandingPlan(700, 1), { swap: true, landingX: 500 });
  assert.deepEqual(sideThrowLandingPlan(700, -1), { swap: true, landingX: 900 });
  assert.equal(sideThrowLandingPlan(250, 1).swap, false);
  assert.equal(sideThrowLandingPlan(250, 1).landingX, 450);
  assert.equal(sideThrowLandingPlan(1350, -1).swap, false);
  assert.equal(sideThrowLandingPlan(1350, -1).landingX, 1150);
  assert.ok(BANDIT_THROW_MAX_GAP < 263, 'policy stays inside the measured catch reach');
  assert.equal(sideThrowHoldPosition(600, 1, 1).x, 600 + SIDE_THROW_SOCKETS.hold.x * BANDIT_SCALE);
  assert.equal(sideThrowHoldPosition(600, -1, 2).x, 600 - SIDE_THROW_SOCKETS.turn.x * BANDIT_SCALE);
  assert.equal(sideThrowHoldPosition(600, 1, 1).y, sideThrowSocket(1).height - SIDE_THROW_HOLD_BODY_CENTER);
});
