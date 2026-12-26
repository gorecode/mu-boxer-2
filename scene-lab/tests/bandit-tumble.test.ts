import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ATTACK_IDS, BANDIT_ATTACK_IDS, RANGED_ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { AbilityGate, requestMelee } from '../src/fight/abilities.ts';
import { celAt, moves, poseLimit, strikeAt, strikeStarts } from '../src/fight/moves.ts';
import { banditTumbleChord, lightHandOf, meleeRoute } from '../src/fight/commands.ts';
import { BANDIT_POSE_REGISTRATION, poseContactBoxes, registeredClipPose } from '../src/fight/pose-registration.ts';
import { reusedFrameSource, spriteSets, validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { registeredDraw } from '../src/fight/boxer-animation.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { fighterSprites, spriteDrawBounds } from '../src/fight/sprite.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput, seatRuntime, stepSeatGetup } from '../src/fight/state.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { type FightInput, idleFightInput } from '../src/fight/control-input.ts';
import { DummyRecorder } from '../src/fight/dummy-recorder.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot, SnapshotError } from '../src/fight/snapshot.ts';
import { checkFightReplay, FightReplayRecorder, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { policyAbilities, policyPaths } from '../src/fight/cpu-policy.ts';
import { policyRouteAudit, PRODUCTION_HUMAN_ONLY } from '../src/fight/officer-routes.ts';
import { BANDIT_TUMBLE_MAX_GAP, BANDIT_TUMBLE_MIN_GAP, banditPacing } from '../src/fight/bandit-brain.ts';
import {
  TUMBLE_ACTIVE_END, TUMBLE_ACTIVE_START, TUMBLE_CROUCH_START, TUMBLE_ROLL_END, TUMBLE_ROT_DEG, TUMBLE_TOTAL,
  TUMBLE_TRANSFER, TUMBLE_TUCK_END, tumbleAnchorDx, tumbleAnchorLift, tumbleCastSwapHasValue, tumbleCastSwapSlots,
  tumbleRotation, tumbleSwapHasValue, tumbleSwapSlots, tumbleTravel,
} from '../src/fight/bandit-tumble.ts';
import { stepIsolatedScene } from '../src/fight/scene-preview.ts';
import { resolveScene } from '../src/animation-viewer/scenarios.ts';
import { versusGuideEntries, versusEntryName } from '../src/game/versus-guide.ts';
import { characterById } from '../src/animation-viewer/catalog.ts';
import { stageById, temporaryEncounter } from '../src/game/route.ts';
import { ARENAS } from '../src/fight/arenas.ts';
import { changeLocale, i18n } from '../src/i18n/index.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import type { DirectionFrame, Fight, FightEvent, Fighter, InputEvent, PressButton, Seat } from '../src/fight/types.ts';
import { BANDIT_SCALE, scaleBoxesBy } from '../src/fight/fighter-scale.ts';

/**
 * Bandit's Rolling knockdown and side transfer («Кувырком», #1128): pinned
 * specials-v1 `tumble` art (`roll-load`, `roll-tuck` at fixed world scale and
 * rigid somersault rotation, planted base `crouch` recovery), one shared
 * travel/rotation phase, one mid body strike across two active roll frames,
 * bounded side transfer over Bandit into ordinary knockdown and natural wake-up
 * on clean hit, stop-in-front on guard, same-side ordinary knockdown when both
 * legal landing slots do not fit near a wall, interruptible startup, moment /
 * replay parity while the transport is pending, and the named production
 * `bandit` policy's observed swap-value decisions in every declared seat.
 */

const DT = 1 / 120;
const SOURCE_REVISION = '8e40da6592e39c32f3042b4ac9146d1f765c2b79';
const NINE_NORMALS = [
  'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress',
  'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep',
] as const;
const ALL_GRANTS = [...NINE_NORMALS, 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow'] as const;

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

interface SlotLedger {
  index: number; pose: string; rotDeg: number; canvasDeg: number; phase: string; duration: number; ms: number;
  source: string; source_sha256: string; source_sheet?: string; source_sheet_sha256?: string;
  runtime: string; runtime_sha256: string; decoded_rgba_sha256: string; rgba_matches_source: boolean;
  reusedFrom: { category: string; index: number } | null;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  provisional_scale: number; gifMatchDiff: number | null;
  anchorDxWorld: number; anchorLiftWorld: number;
  hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
  silhouette: { left: number; bottom: number; right: number; top: number };
  hit: Array<{ left: number; bottom: number; right: number; top: number }>;
}
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/bandit-tumble-v1/runtime-assets.json', import.meta.url), 'utf8')) as {
  key: string; issue: number; source_revision: string; calibration: number;
  preview_camera: { size: number[]; floor: number; worldToPreviewPx: number };
  preview_timeline: Array<{ pose: string; ms: number; angle: number; x: number }>;
  slots: SlotLedger[];
  reusedFrames: Array<[string, number, string, number]>;
  motion: { tuckEnd: number; activeStart: number; activeEnd: number; rollEnd: number; crouchStart: number; total: number; rotDeg: number[] };
  transfer: { duration: number; peak: number; clearance: number; low: number; high: number; bodyGap: number };
};
const manifest = validateSpriteManifest(manifestJson);
const pinnedSums = new Map(readFileSync(new URL('../../handoff/fighters/bandit/specials-v1/SHA256SUMS', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => {
    const [hash, path] = line.trim().split(/\s+/);
    return [path!.replace('./', ''), hash!] as const;
  }));

const dirFrame = (held: Partial<DirectionFrame> = {}): DirectionFrame => ({ ...directionFrame(idleInput()), ...held });
function input(held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput {
  return {
    held: { left: false, right: false, down: false, up: false, block: false, ...held },
    events: [{ type: 'directions', frame: dirFrame(held) }, ...events],
    jump: false, dodge: false,
  };
}
const idle = (): FightInput => input();
const press = (button: PressButton): InputEvent => ({ type: 'press', button });

/** Real relative Forward → Forward + Lead Kick samples (facing-relative). */
function tumbleChordSteps(facing: number, holdForward = false, stepHold = 2): FightInput[] {
  const forward = facing === 1 ? { right: true } : { left: true };
  const last = holdForward ? forward : {};
  const seq: FightInput[] = [];
  for (let i = 0; i < stepHold; i++) seq.push(input(forward));
  seq.push(input(), input());
  for (let i = 0; i < stepHold - 1; i++) seq.push(input(forward));
  seq.push(input(forward), input(last, [press('leadKick')]));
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

function branch(seat: Seat, options: {
  gap?: number; onLeft?: boolean; banditId?: string; registry?: FighterRegistry; startX?: number;
} = {}): Branch {
  const id = options.banditId ?? 'bandit';
  const registry = options.registry ?? FIGHTERS;
  const round = createPvPRound(seat === 'p1'
    ? { p1: id, p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: id, p2Controller: 'human' }, registry);
  const s = beginRound(round);
  const onLeft = options.onLeft ?? true, gap = options.gap ?? 350;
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
  return [...b.s.events];
}

interface TumbleRun {
  events: FightEvent[];
  hits: number;
  blocks: number;
  misses: number;
  sawTransfer: boolean;
  maxTransferTime: number;
  peakTransferHeight: number;
  everDown: boolean;
  swappedSides: boolean;
  orderKeptAtEnd: boolean;
  minGroundSeparation: number;
  minRootX: number;
  maxRootX: number;
  startX: number;
  targetStartX: number;
  maxBanditRootAfterBlock: number;
  crouchRecoveryCels: number;
}

function runHumanTumble(b: Branch, options: {
  holdForward?: boolean; guard?: 'stand' | 'low' | false; moveTarget?: (step: number, b: Branch) => FightInput | null;
  maxTicks?: number; chordSamples?: FightInput[];
} = {}): TumbleRun {
  const dir0 = Math.sign(b.other.x - b.me.x) || b.me.facing;
  const guardSample = (): FightInput => options.guard === 'stand' ? input({ block: true }) : options.guard === 'low' ? input({ block: true, down: true }) : idle();
  const trace: TumbleRun = {
    events: [], hits: 0, blocks: 0, misses: 0, sawTransfer: false, maxTransferTime: 0, peakTransferHeight: 0,
    everDown: false, swappedSides: false, orderKeptAtEnd: false, minGroundSeparation: Infinity,
    minRootX: Infinity, maxRootX: -Infinity, startX: 0, targetStartX: 0, maxBanditRootAfterBlock: -Infinity,
    crouchRecoveryCels: 0,
  };
  const absorb = (events: readonly FightEvent[]): void => {
    trace.events.push(...events);
    for (const e of events) {
      if (e.attack === 'banditTumble') {
        if (e.type === 'hit') trace.hits++;
        else if (e.type === 'block') trace.blocks++;
      }
      if (e.type === 'miss' && e.target === b.meSlot) trace.misses++;
    }
  };
  const chord = options.chordSamples ?? tumbleChordSteps(b.me.facing, options.holdForward);
  chord.forEach((sample, index) => {
    absorb(stepBranch(b, sample, guardSample()));
    if (index < chord.length - 1) assert.notEqual(b.me.action?.kind, 'banditTumble', 'Tumble never starts before its Lead Kick press');
  });
  assert.equal(b.me.action?.kind, 'banditTumble', 'the Forward → Forward + Lead Kick chord starts Tumble');
  assert.equal(b.me.action?.time, 0, 'Tumble starts on its clean first simulation frame');
  trace.startX = b.me.x; trace.targetStartX = b.other.x;

  const maxTicks = options.maxTicks ?? 300;
  for (let step = 0; step < maxTicks; step++) {
    const custom = options.moveTarget?.(step, b) ?? null;
    absorb(stepBranch(b, idle(), custom ?? guardSample()));
    if (b.s.transfer) {
      trace.sawTransfer = true;
      trace.maxTransferTime = Math.max(trace.maxTransferTime, b.s.transfer.time);
      trace.peakTransferHeight = Math.max(trace.peakTransferHeight, b.s[ b.s.transfer.victim ].y);
    } else if (b.other.y === 0) {
      trace.minGroundSeparation = Math.min(trace.minGroundSeparation, Math.abs(b.other.x - b.me.x));
    }
    if (b.other.reaction === 'down') trace.everDown = true;
    if (b.me.action?.kind === 'banditTumble' && b.me.action.time >= TUMBLE_CROUCH_START - 1e-6) {
      const { cel } = celAt('banditTumble', b.me.action.time, moves);
      if (cel.pose === 6 || cel.pose === 7) trace.crouchRecoveryCels++;
    }
    trace.minRootX = Math.min(trace.minRootX, b.me.x, b.other.x);
    trace.maxRootX = Math.max(trace.maxRootX, b.me.x, b.other.x);
    if (b.me.action === null && b.s.transfer === null && b.other.reaction === null && b.other.stun <= 0 && step > 30) break;
  }
  assert.ok(b.me.hp > 0);
  trace.swappedSides = (b.other.x - b.me.x) * dir0 < 0;
  trace.orderKeptAtEnd = (b.other.x - b.me.x) * dir0 > 0;
  return trace;
}

/** Live CPU Bandit under the named production `bandit` policy; human on the opposite seat. */
function cpuStage(banditSeat: Seat, meX: number, gap: number, options: { facing?: 1 | -1; difficulty?: Difficulty; seed?: number; training?: boolean } = {}) {
  const facing = options.facing ?? (meX <= 800 ? 1 : -1), difficulty = options.difficulty ?? 'street';
  const match = banditSeat === 'p1'
    ? { p1: 'bandit' as const, p2: 'boxer' as const, controllers: { p1: 'ai' as const, p2: 'human' as const } }
    : { p1: 'boxer' as const, p2: 'bandit' as const, controllers: { p1: 'human' as const, p2: 'ai' as const } };
  const s = createFightState(difficulty, options.training ?? false, match, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  if (options.training && banditSeat === 'p2') s.training.dummy = 'cpu';
  const seed = options.seed ?? 11;
  s.bandit[banditSeat].seed = seed; s.bandit[banditSeat].rngState = seed;
  const session = new FightSession(difficulty, options.training ?? false, s, undefined, undefined, FIGHTERS, { p1: seed, p2: seed });
  const meSlot = banditSeat === 'p1' ? 'player' : 'worker', otherSlot = banditSeat === 'p1' ? 'worker' : 'player';
  s[meSlot].x = meX; s[meSlot].facing = facing;
  s[otherSlot].x = meX + facing * gap; s[otherSlot].facing = (-facing) as 1 | -1;
  const me = s[meSlot], p = s[otherSlot];
  const step = (humanSample: FightInput = idle()) => {
    if (banditSeat === 'p1') session.stepRound({ p1: idle(), p2: humanSample });
    else session.stepFrame(humanSample);
  };
  return { s, session, seat: banditSeat, me, p, meSlot, otherSlot, step };
}

function inducePolicyTumble(f: ReturnType<typeof cpuStage>, humanSample: () => FightInput = idle, maxTicks = 900): number {
  for (let tick = 0; tick < maxTicks; tick++) {
    f.step(humanSample());
    if (f.me.action?.kind === 'banditTumble') return tick;
    if (f.p.hp < 120) f.p.hp = f.p.maxHp;
  }
  return -1;
}

test('Tumble joins the released Bandit catalog on Forward → Forward + Lead Kick with one mid strike and shared roll tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 177);
  assert.ok(ATTACK_IDS.includes('banditTumble'));
  assert.ok(BANDIT_ATTACK_IDS.includes('banditTumble'));
  assert.ok(!RANGED_ATTACK_IDS.includes('banditTumble'), 'roll contact is a melee strike, not a projectile');
  assert.deepEqual(fighterAttackGrants('bandit'), [...ALL_GRANTS]);
  assert.deepEqual(meleeRoute('banditTumble'), { stance: 'standing', entry: 'standalone', transition: 'hold' });
  assert.equal(lightHandOf('banditTumble'), null, 'Lead Kick special never moves the Light hand selector');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('banditTumble')), false, 'joins no finite combo recipe');
  assert.equal(poseLimit('banditTumble'), spriteSets.banditTumble.count - 1);
  assert.equal(spriteSets.banditTumble.count, 8);

  const m = moves.banditTumble;
  assert.equal(m.cels.length, 8);
  assert.ok(Math.abs(m.windup - TUMBLE_ACTIVE_START) < 1e-9);
  assert.ok(Math.abs(m.active - (TUMBLE_ACTIVE_END - TUMBLE_ACTIVE_START)) < 1e-9);
  assert.ok(Math.abs(m.recovery - (TUMBLE_TOTAL - TUMBLE_ACTIVE_END)) < 1e-9);
  assert.ok(Math.abs(m.windup + m.active + m.recovery - TUMBLE_TOTAL) < 1e-9);
  assert.equal(TUMBLE_TUCK_END, 0.19);
  assert.equal(TUMBLE_ROLL_END, TUMBLE_CROUCH_START);
  assert.equal(m.damage, 14);
  assert.equal(m.level, 'mid', 'one mid body hit per start');
  assert.equal(m.reaction, 'down', 'clean hit resolves into ordinary knockdown');
  assert.equal(m.guardPush !== undefined && m.guardPush < m.push, true, 'guard yields smaller pushback than clean hit');
  assert.ok(m.hitstun > TUMBLE_TRANSFER.duration, 'hitstun outlasts the transport so victim never wakes mid-flight');

  // One strike index 0 across BOTH active roll frames, and no strike outside.
  const starts = strikeStarts('banditTumble', m.cels);
  assert.equal(starts.length, 1);
  assert.ok(Math.abs(starts[0]! - TUMBLE_ACTIVE_START) < 1e-9);
  const activeCels = m.cels.filter(c => c.phase === 'active');
  assert.equal(activeCels.length, 2, 'two consecutive roll-tuck frames form the one active strike window');
  for (const cel of m.cels) {
    if (cel.phase === 'active') assert.equal(cel.hit.length, 1, 'each active roll frame carries the one shared strike zone');
    else assert.equal(cel.hit.length, 0, 'preload, early roll and recovery carry no hit zone');
  }
  for (let t = TUMBLE_ACTIVE_START; t < TUMBLE_ACTIVE_END - 1e-6; t += 1 / 240) {
    assert.equal(strikeAt('banditTumble', t, moves), 0, `strike 0 stays open across roll frames at t=${t.toFixed(3)}`);
  }
  for (const t of [0, 0.1, TUMBLE_TUCK_END, TUMBLE_ACTIVE_START - 1e-3, TUMBLE_ACTIVE_END + 1e-3, TUMBLE_ROLL_END, TUMBLE_TOTAL - 0.05]) {
    assert.equal(strikeAt('banditTumble', t, moves), -1, `no strike outside active window at t=${t}`);
  }
  assert.ok(TUMBLE_TRANSFER.duration === 0.62 && TUMBLE_TRANSFER.peak === 190 && TUMBLE_TRANSFER.clearance === 200);
  assert.deepEqual(TUMBLE_ROT_DEG, [0, -35, -120, -205, -280, -355, 0, 0]);
  assert.deepEqual(ledger.motion.rotDeg, [...TUMBLE_ROT_DEG]);
  for (let pose = 0; pose < 8; pose++) {
    assert.ok(Math.abs(tumbleRotation(pose) - (-TUMBLE_ROT_DEG[pose]! * Math.PI / 180)) < 1e-12);
    assert.equal(tumbleAnchorDx(pose), ledger.slots[pose]!.anchorDxWorld * BANDIT_SCALE);
    assert.equal(tumbleAnchorLift(pose), ledger.slots[pose]!.anchorLiftWorld * BANDIT_SCALE);
  }
  assert.equal(tumbleAnchorDx(99), tumbleAnchorDx(7), 'out-of-range pose clamps to last slot');
  assert.ok(TUMBLE_TRANSFER.clearance > 140, 'landing clearance exceeds shared BODY_GAP');
});

test('approved cels, source/sheet hashes, calibration, fixed world scales and lossless runtime ledger are certified', () => {
  assert.equal(ledger.key, 'banditTumble');
  assert.equal(ledger.issue, 1128);
  assert.equal(ledger.source_revision, SOURCE_REVISION);
  assert.equal(ledger.calibration, 1);
  assert.equal(ledger.preview_camera.worldToPreviewPx, 0.68);
  assert.equal(ledger.slots.length, 8);

  const handoffReg = JSON.parse(readFileSync(new URL('../../handoff/fighters/bandit/specials-v1/registration.json', import.meta.url), 'utf8')) as {
    frames: Record<string, { scale: number; anchor: [number, number] }>;
  };
  const uniqueRuntimePaths = new Set<string>();
  for (const slot of ledger.slots) {
    assert.equal(slot.index, slot.index);
    assert.equal(slot.registration.scale, slot.provisional_scale, `slot ${slot.index}: unchanged world scale (CALIBRATION = 1)`);
    assert.equal(slot.rgba_matches_source, true);
    const srcBytes = readFileSync(new URL(`../../${slot.source}`, import.meta.url));
    assert.equal(sha256(srcBytes), slot.source_sha256, `slot ${slot.index}: source PNG sha256 matches ledger`);
    assert.equal(slot.source_sha256, pinnedSums.get(slot.source.replace('handoff/fighters/bandit/specials-v1/', '')), `slot ${slot.index}: matches pinned SHA256SUMS`);
    assert.equal(handoffReg.frames[slot.pose]?.scale, slot.provisional_scale, `slot ${slot.index}: pinned scale`);

    const rtUrl = new URL(`../../${slot.runtime}`, import.meta.url);
    const rtBytes = readFileSync(rtUrl);
    assert.equal(rtBytes.subarray(0, 4).toString('ascii'), 'RIFF', `${slot.runtime} is a hydrated WebP, not an LFS pointer`);
    assert.equal(rtBytes.subarray(8, 12).toString('ascii'), 'WEBP');
    assert.equal(sha256(rtBytes), slot.runtime_sha256, `slot ${slot.index}: runtime sha256 matches ledger`);
    uniqueRuntimePaths.add(slot.runtime);

    assert.ok(Math.abs(slot.silhouette.bottom) < 1e-9, `slot ${slot.index}: lowest rotated pixel sits on floor plane`);
    assert.deepEqual(scaleBoxesBy(slot.hurt, BANDIT_SCALE), combatData.geometry.banditTumble[slot.index]);
    if (slot.gifMatchDiff !== null) assert.ok(slot.gifMatchDiff < 8, `slot ${slot.index} matches GIF pixels (diff ${slot.gifMatchDiff})`);
    if (slot.source_sheet && slot.source_sheet_sha256) {
      const sheetBytes = readFileSync(new URL(`../../${slot.source_sheet}`, import.meta.url));
      assert.equal(sha256(sheetBytes), slot.source_sheet_sha256, `slot ${slot.index}: source sheet hash certified`);
      assert.equal(slot.source_sheet_sha256, pinnedSums.get('source/roll.png'));
    }
    assert.deepEqual(manifest.banditTumble[slot.index], slot.registration);
  }
  // Only two new WebP drawings exist on disk; every other slot reuses an approved frame.
  assert.deepEqual([...uniqueRuntimePaths].filter(p => p.includes('bandit-tumble-')).sort(), ['scene-lab/public/art/fight/bandit-tumble-0.webp', 'scene-lab/public/art/fight/bandit-tumble-1.webp']);
  assert.ok(uniqueRuntimePaths.has('scene-lab/public/art/fight/bandit-6.webp'));
  for (const slot of [2, 3, 4, 5]) {
    const src = reusedFrameSource('banditTumble', slot);
    assert.deepEqual(src, { category: 'banditTumble', index: 1 }, `slot ${slot} reuses roll-tuck image of slot 1`);
  }
  for (const slot of [6, 7]) {
    assert.deepEqual(reusedFrameSource('banditTumble', slot), { category: 'bandit', index: 6 }, `slot ${slot} reuses base bandit crouch`);
    assert.deepEqual(manifest.banditTumble[slot], manifest.bandit[6]);
    assert.deepEqual(combatData.geometry.banditTumble[slot], combatData.geometry.banditStates[6]);
  }

  for (let pose = 0; pose < 8; pose++) {
    const binding = registeredClipPose(BANDIT_POSE_REGISTRATION, 'banditTumble', pose);
    assert.equal(binding.set, 'banditTumble');
    assert.equal(binding.frame, pose);
    assert.deepEqual(poseContactBoxes(binding.contact), combatData.geometry.banditTumble[pose]);
  }
});

test('drawn rotated cels, world scale, hurt envelopes and mid hit zone coincide at floor in both facings', () => {
  for (const facing of [1, -1] as const) {
    const s = createFightState('street', false, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
    s.phase = 'fighting';
    s.player.x = 800; s.player.facing = facing as 1 | -1; s.worker.x = 800 + facing * 360; s.worker.facing = -facing as 1 | -1;
    const f = s.player;
    for (let k = 0; k < 8; k++) {
      const cel = moves.banditTumble.cels[k]!;
      f.action = { kind: 'banditTumble', time: 0, connected: false };
      // place action time in the middle of cel k
      let t = 0;
      for (let j = 0; j < k; j++) t += moves.banditTumble.cels[j]!.duration;
      f.action.time = t + cel.duration / 2;

      const reg = registeredDraw('bandit', f, s.time, FIGHTERS, moves)!;
      assert.equal(reg.category, 'banditTumble');
      assert.equal(reg.index, cel.pose);
      assert.deepEqual(reg.hurt, cel.hurt);

      const sprites = fighterSprites(f, false, manifest, s.time, null, true, false, undefined, undefined, moves, 'bandit', FIGHTERS);
      assert.equal(sprites.length, 1);
      const draw = sprites[0]!;
      assert.equal(draw.category, 'banditTumble');
      assert.equal(draw.squash, 1, 'compactness comes from tucking, never squash/zoom');
      assert.equal(draw.frame.scale, handoffScale(draw.index) * BANDIT_SCALE, `slot ${draw.index}: world scale applies the calibrated multiplier`);
      assert.ok(Math.abs(draw.rotation - tumbleRotation(cel.pose)) < 1e-9, `slot ${k}: rigid rotation angle`);

      // Lowest transformed source point touches floor (ground - f.y with f.y = 0): verify via sprite draw transform math.
      const fY = 0;
      f.y = fY;
      const angle = draw.rotation;
      const anchorScreenY = draw.y + 220 * (Math.cos(angle) - 1);
      const expectedAnchorScreenY = combatData.arena.ground - (f.y + tumbleAnchorLift(k));
      assert.ok(Math.abs(anchorScreenY - expectedAnchorScreenY) < 1e-6, `slot ${k}: source anchor height matches lift table`);

      const geom = fighterGeometry(f, false, moves, 'bandit', FIGHTERS);
      const hurtLeft = Math.min(...geom.hurt.map(b => b.left)), hurtRight = Math.max(...geom.hurt.map(b => b.right));
      const hurtBottom = Math.min(...geom.hurt.map(b => b.bottom)), hurtTop = Math.max(...geom.hurt.map(b => b.top));
      assert.ok(hurtBottom >= f.y - 1e-6 && Math.abs(hurtBottom - f.y) < 0.5, `slot ${k}: hurt envelope tangent to f.y floor`);
      assert.ok(hurtTop > hurtBottom && hurtRight > hurtLeft);
      // Drawn rotated silhouette bounds (full frame AABB after rotation is wider than hurt; anchor sits inside bounds).
      const bounds = spriteDrawBounds(draw);
      assert.ok(bounds.left < hurtLeft && bounds.right > hurtRight, `slot ${k}: hurt envelope sits inside drawn frame bounds`);

      // Hit zone only in the active strike window, facing-relative in front of Bandit, overlapping hurt band height.
      if (cel.phase === 'active') {
        assert.ok(geom.hit.length > 0, `active slot ${k} exposes hit zone to geometry`);
        for (const hb of geom.hit) {
          assert.ok(hb.bottom < 175 && hb.top > 70, 'hit zone is at mid body height');
          if (facing === 1) assert.ok(hb.left >= f.x + 80, 'hit zone leads Bandit forward');
          else assert.ok(hb.right <= f.x - 80, 'facing-left hit zone leads Bandit left');
        }
      } else {
        assert.equal(geom.hit.length, 0, `non-active slot ${k} has zero world hit boxes`);
      }
    }
  }
});

function handoffScale(index: number): number {
  // Slot 0 is roll-load (0.426), slots 1..5 are roll-tuck (0.448), slots 6..7 are base crouch (0.451).
  return index === 0 ? 0.426 : index <= 5 ? 0.448 : 0.451;
}

test('shared AbilityGate and requestMelee enforce grant, standing grounded stance, guard and live action without side effects', () => {
  for (const mode of ['clean', 'crouch', 'air', 'block', 'action', 'stun', 'ungranted'] as const) {
    const base = FIGHTERS.descriptor('bandit');
    const without: FighterDescriptor = { ...base, id: `bandit-no-tumble-gate-${mode}`, grants: base.grants.filter(g => g !== 'banditTumble') };
    const registry = mode === 'ungranted' ? defineFighterRegistry([without, FIGHTERS.descriptor('boxer')]) : FIGHTERS;
    const gate = new AbilityGate(() => moves, registry);
    const character = mode === 'ungranted' ? without.id : 'bandit';
    const state = createFightState('street', false, { p1: character as 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, registry);
    state.phase = 'fighting';
    state.player.x = 600; state.worker.x = 950;
    const me = state.player;
    if (mode === 'crouch') me.crouch = true;
    if (mode === 'air') { me.y = 40; me.vy = 100; }
    if (mode === 'block') me.blocking = true;
    if (mode === 'action') me.action = { kind: 'banditShoeNudge', time: 0.02, connected: false };
    if (mode === 'stun') me.stun = 0.3;
    const allowed = gate.allows(state, 'p1', 'banditTumble');
    assert.equal(allowed, mode === 'clean', `${mode}: gate allows exactly clean standing granted state`);
    const x0 = me.x, actionSeq0 = state.actionSeq;
    let activated = false;
    assert.equal(gate.request(state, 'p1', 'banditTumble', () => { activated = true; }), mode === 'clean');
    if (mode !== 'clean') {
      assert.equal(activated, false, `${mode}: refused gate runs no activation`);
      assert.equal(me.x, x0, `${mode}: refused gate moves nothing`);
      assert.equal(state.actionSeq, actionSeq0, `${mode}: refused gate issues no execution id`);
      assert.equal(requestMelee({ state, moves, abilities: gate } as never, 'p1', 'banditTumble'), false);
      assert.equal(state.actionSeq, actionSeq0);
    }
  }
});

test('real human Forward → Forward + Lead Kick starts once in both seats and facings, held or released Forward, and consumes taps', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      for (const holdForward of [false, true]) {
        const b = branch(seat, { onLeft, gap: 350 });
        const chord = tumbleChordSteps(b.me.facing, holdForward);
        for (const sample of chord) {
          stepBranch(b, sample);
          if (sample !== chord.at(-1)) assert.notEqual(b.me.action?.kind, 'banditTumble', 'no early start before Lead Kick press');
        }
        assert.equal(b.me.action?.kind, 'banditTumble', `${seat} onLeft=${onLeft} hold=${holdForward}: chord starts Tumble`);
        assert.equal(b.me.action?.time, 0);
        assert.equal(b.me.crouch, false, 'starts from standing stance');
        assert.equal(b.me.y, 0);
        const cmd = seatRuntime(b.s, seat).commands;
        assert.equal(cmd.forwardDouble, -Infinity, 'forwardDouble stamp consumed');
        assert.equal(cmd.forwardTap, -Infinity, 'forwardTap stamp consumed');
        assert.equal(cmd.backForward, -Infinity, 'backForward stamp consumed');
        assert.equal(cmd.forwardBack, -Infinity, 'forwardBack stamp consumed');
        // Direct chord recognizer accepts fresh double-forward window and refuses non-grounded / held Back / Down / Up / block / both sides.
        const baseCmd = { ...cmd, forwardDouble: 0 };
        assert.equal(banditTumbleChord(baseCmd, { ...idleInput() }, b.me.facing, 0.01, true), true, 'clean double-forward window accepts');
        for (const bad of [{ left: true, right: true }, { down: true }, { up: true }, { block: true }] as const) {
          assert.equal(banditTumbleChord({ ...baseCmd, forwardDouble: 0 }, { ...idleInput(), ...bad }, b.me.facing, 0.01, true), false, `recognizer refuses ${JSON.stringify(bad)}`);
        }
        assert.equal(banditTumbleChord({ ...baseCmd, forwardDouble: 0 }, { ...idleInput() }, b.me.facing, 0.01, false), false, 'airborne chord refuses');
        const backHeld = b.me.facing === 1 ? { left: true } : { right: true };
        assert.equal(banditTumbleChord({ ...baseCmd, forwardDouble: 0 }, { ...idleInput(), ...backHeld }, b.me.facing, 0.01, true), false, 'held Back refuses');
        b.round.dispose();
      }
    }
  }
});

test('denied inputs, history edges, reverse facing and ordinary input priority preserve all nine normals and sibling specials', () => {
  // Ordinary Lead Kick neutral and Down + Lead Kick still resolve their own normal routes, before and after Tumble.
  for (const seat of ['p1', 'p2'] as const) {
    const plain = branch(seat, { gap: 170 });
    stepBranch(plain, input({}, [press('leadKick')]));
    assert.equal(plain.me.action?.kind, 'banditShoeNudge', `${seat}: plain neutral Lead Kick still starts banditShoeNudge`);
    plain.round.dispose();

    const low = branch(seat, { gap: 220 });
    stepBranch(low, input({ down: true }, [press('leadKick')]));
    assert.equal(low.me.action?.kind, 'banditLowShoe', `${seat}: Down + Lead Kick still starts banditLowShoe`);
    low.round.dispose();

    // Double forward + Heavy stays Running Headbutt; Forward → Back + Rear Kick stays Sky Belly; Back → Forward + Light stays Belly Shove.
    const hd = branch(seat, { onLeft: true, gap: 390 });
    const f = { right: true };
    for (const s of [input(f), input(f), input(), input(), input(f), input(f)]) stepBranch(hd, s);
    stepBranch(hd, input({}, [press('heavy')]));
    assert.equal(hd.me.action?.kind, 'banditHeadlong', `${seat}: Forward Forward + Heavy still Running Headbutt, never Tumble`);
    hd.round.dispose();

    const sb = branch(seat, { onLeft: true, gap: 330 });
    const back = { left: true };
    for (const s of [input(f), input(f), input(), input(), input(back), input(back)]) stepBranch(sb, s);
    stepBranch(sb, input({}, [press('rearKick')]));
    assert.equal(sb.me.action?.kind, 'banditSkyBelly', `${seat}: Forward Back + Rear Kick still Sky Belly`);
    sb.round.dispose();

    const bs = branch(seat, { onLeft: true, gap: 170 });
    for (const s of [input(back), input(back), input(), input(f), input(f)]) stepBranch(bs, s);
    stepBranch(bs, input({}, [press('light')]));
    assert.equal(bs.me.action?.kind, 'banditBellyShove', `${seat}: Back Forward + Light still Belly Shove`);
    bs.round.dispose();

    // Reverse facing: facing-left chord uses relative Forward (left), never screen-right Back taps.
    const rev = branch(seat, { onLeft: false, gap: 350 });
    assert.equal(rev.me.facing, -1);
    for (const s of tumbleChordSteps(-1)) stepBranch(rev, s);
    assert.equal(rev.me.action?.kind, 'banditTumble', `${seat}: relative Forward → Forward + Lead Kick works facing left`);
    rev.round.dispose();

    const wrongDir = branch(seat, { onLeft: false, gap: 350 });
    for (const s of [input({ right: true }), input({ right: true }), input(), input()]) stepBranch(wrongDir, s);
    stepBranch(wrongDir, input({}, [press('leadKick')]));
    assert.notEqual(wrongDir.me.action?.kind, 'banditTumble', `${seat}: screen-right (Back when facing left) taps never open Tumble`);
    wrongDir.round.dispose();
  }

  // Facing flip mid-sequence rebases history so old forward taps never open Tumble.
  {
    const b = branch('p1', { onLeft: true, gap: 350 });
    stepBranch(b, input({ right: true })); stepBranch(b, input({ right: true })); stepBranch(b, idle()); stepBranch(b, idle());
    b.me.x = b.other.x + 200; b.me.facing = -1; b.other.facing = 1;
    for (let i = 0; i < 3; i++) stepBranch(b, idle());
    stepBranch(b, input({ left: true })); stepBranch(b, input({}, [press('leadKick')]));
    assert.notEqual(b.me.action?.kind, 'banditTumble', 'stale pre-rebase forward taps cannot open Tumble after facing reversal');
    b.round.dispose();
  }

  // Denial matrix: every illegal edge refuses Tumble and never fires a delayed start from buffer after release.
  for (const mode of ['tapGap', 'pressGap', 'singleTap', 'heldBack', 'downAtPress', 'upAtPress', 'blockAtPress', 'bothSides', 'crouch', 'air', 'ungranted'] as const) {
    const base = FIGHTERS.descriptor('bandit');
    const without: FighterDescriptor = { ...base, id: `bandit-no-tumble-${mode}`, grants: base.grants.filter(g => g !== 'banditTumble') };
    const registry = mode === 'ungranted' ? defineFighterRegistry([without, FIGHTERS.descriptor('boxer')]) : FIGHTERS;
    const b = branch('p1', { onLeft: true, gap: 350, banditId: mode === 'ungranted' ? without.id : 'bandit', registry });
    const fwd = { right: true };
    const hold = (ms: number) => { const n = Math.round(ms / (DT * 1000)); for (let i = 0; i < n; i++) stepBranch(b, idle()); };
    stepBranch(b, input(fwd)); stepBranch(b, input(fwd));
    if (mode === 'tapGap') hold(320);
    else { stepBranch(b, idle()); hold(20); }
    if (mode !== 'singleTap') { stepBranch(b, input(fwd)); stepBranch(b, input(fwd)); }
    if (mode === 'pressGap') hold(320);
    if (mode === 'crouch') stepBranch(b, input({ down: true }));
    if (mode === 'air') b.me.y = 40;
    const heldAtPress: Partial<DirectionFrame> =
      mode === 'heldBack' ? { left: true }
        : mode === 'downAtPress' || mode === 'crouch' ? { down: true }
          : mode === 'upAtPress' ? { up: true }
            : mode === 'blockAtPress' ? { block: true }
              : mode === 'bothSides' ? { left: true, right: true } : {};
    const pressSample = heldAtPress.block
      // A guarded press is refused at input history (`observeDirections` also clears stamps on block).
      ? input(heldAtPress, [])
      : input(heldAtPress, [press('leadKick')]);
    stepBranch(b, pressSample);
    assert.notEqual(b.me.action?.kind, 'banditTumble', `${mode}: illegal chord edge never starts Tumble`);
    if (b.me.y > 0) { b.me.y = 0; b.me.vy = 0; }
    for (let i = 0; i < 24; i++) {
      stepBranch(b, idle());
      assert.notEqual(b.me.action?.kind, 'banditTumble', `${mode}: refused chord never fires delayed from buffer`);
    }
    b.round.dispose();
  }

  // All nine normal slots start on their own human routes and Light hand selector is untouched by Tumble.
  const cases: Array<{ kind: string; held: Partial<DirectionFrame>; button: PressButton; hand?: 'jab' | 'cross' }> = [
    { kind: 'banditNearStraight', held: {}, button: 'light', hand: 'jab' },
    { kind: 'banditFarStraight', held: {}, button: 'light', hand: 'cross' },
    { kind: 'banditLowStraight', held: { down: true }, button: 'light' },
    { kind: 'banditHeavyDrop', held: {}, button: 'heavy' },
    { kind: 'banditLowRising', held: { down: true }, button: 'heavy' },
    { kind: 'banditShoeNudge', held: {}, button: 'leadKick' },
    { kind: 'banditLowShoe', held: { down: true }, button: 'leadKick' },
    { kind: 'banditShoePress', held: {}, button: 'rearKick' },
    { kind: 'banditLowSweep', held: { down: true }, button: 'rearKick' },
  ];
  assert.equal(cases.length, 9);
  for (const seat of ['p1', 'p2'] as const) {
    for (const item of cases) {
      const b = branch(seat, { onLeft: true, gap: item.held.down ? 220 : 160 });
      if (item.hand) seatRuntime(b.s, seat).lightHand = item.hand;
      stepBranch(b, input(item.held, [press(item.button)]));
      assert.equal(b.me.action?.kind, item.kind, `${seat} ${item.kind} starts on its own human route`);
      b.round.dispose();
    }
    for (const hand of ['jab', 'cross'] as const) {
      const b = branch(seat, { onLeft: true, gap: 350 });
      seatRuntime(b.s, seat).lightHand = hand;
      for (const sample of tumbleChordSteps(b.me.facing)) stepBranch(b, sample);
      assert.equal(b.me.action?.kind, 'banditTumble');
      assert.equal(seatRuntime(b.s, seat).lightHand, hand, 'Tumble never spends Light hand alternation');
      for (let i = 0; i < 160 && b.me.action !== null; i++) stepBranch(b, idle());
      assert.equal(seatRuntime(b.s, seat).lightHand, hand);
      b.round.dispose();
    }
  }
});

test('one active contact despite multiple roll frames, non-active overlap deals nothing, and clean hit transfers into ordinary knockdown + natural wake-up', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      for (const gap of [230, 350, 420]) {
        const b = branch(seat, { onLeft, gap });
        const hp0 = b.other.hp;
        const trace = runHumanTumble(b, { maxTicks: 360 });
        assert.equal(trace.hits, 1, `${seat} onLeft=${onLeft} gap=${gap}: exactly one clean hit event per Tumble start`);
        assert.equal(b.other.hp, hp0 - 14, `${seat} onLeft=${onLeft} gap=${gap}: exactly one -14 HP damage`);
        assert.equal(trace.blocks, 0);
        assert.equal(trace.sawTransfer, true, `${seat} onLeft=${onLeft} gap=${gap}: clean hit starts bounded side transfer`);
        assert.ok(trace.peakTransferHeight > 120, 'victim visibly flies over Bandit along the transfer arc');
        assert.equal(trace.swappedSides, true, 'target lands on the other side of Bandit');
        assert.equal(trace.everDown, true, 'target enters ordinary down knockdown');
        assert.equal(b.other.reaction, null, 'target completes natural wake-up');
        assert.equal(b.s.p2.getup.state === null, true);
        assert.equal(b.s.transfer, null, 'transport cleared after landing');
        assert.equal(trace.misses, 0, 'connected execution never also emits whiff miss');
        assert.ok(trace.minRootX >= combatData.arena.minX - 1e-6 && trace.maxRootX <= combatData.arena.maxX + 1e-6);
        // Post-transfer fighters face each other and have separation >= BODY_GAP (140) with no overlap pop.
        assert.ok(Math.abs(b.other.x - b.me.x) >= 139, 'landed bodies stay separated');
        assert.equal(b.me.facing, b.other.x > b.me.x ? 1 : -1, 'Bandit faces target after recovery');
        assert.equal(b.other.facing, b.me.x > b.other.x ? 1 : -1, 'woken target faces Bandit');
        b.round.dispose();
      }
    }
  }

  // With a target held overlapping Bandit (invulnerability explicitly zero) during non-active cels,
  // zero hit boxes exist and neither contact nor side transfer ever fires.
  {
    for (const sampleTime of [0.05, 0.12, 0.19, 0.25, 0.33, 0.55, 0.62, 0.8, 1.05]) {
      const b = branch('p1', { onLeft: true, gap: 350 });
      for (const s of tumbleChordSteps(1)) stepBranch(b, s);
      assert.equal(b.me.action?.kind, 'banditTumble');
      b.other.invulnerable = 0;
      const hp0 = b.other.hp;
      for (let i = 0; i < 4; i++) {
        if (!b.me.action) b.me.action = { kind: 'banditTumble', time: sampleTime, connected: false };
        b.me.action.time = sampleTime; // pin inside this non-active phase (never crosses into [0.36, 0.53))
        b.other.invulnerable = 0;
        b.other.x = b.me.x + b.me.facing * 40;
        const ev = stepBranch(b, idle());
        assert.equal(b.s.transfer, null, `non-active t=${sampleTime}: overlap never transfers`);
        for (const e of ev) assert.equal(e.type === 'hit' && e.attack === 'banditTumble', false, `non-active t=${sampleTime}: zero Tumble hit events`);
      }
      assert.equal(b.other.hp, hp0, `non-active t=${sampleTime}: overlapping target takes zero HP damage`);
      b.round.dispose();
    }
  }
});

test('standing and crouching guard block the mid body hit for 0 HP, stop the roll in front into planted crouch recovery', () => {
  for (const guard of ['stand', 'low'] as const) {
    for (const onLeft of [true, false]) {
      const b = branch('p1', { onLeft, gap: 350 });
      const hp0 = b.other.hp, guard0 = b.other.guard;
      const guardX0 = b.other.x;
      const trace = runHumanTumble(b, { guard, maxTicks: 220 });
      assert.equal(trace.blocks, 1, `${guard} onLeft=${onLeft}: one block contact`);
      assert.equal(trace.hits, 0);
      assert.equal(b.other.hp, hp0, `${guard}: guard holds mid hit for zero HP`);
      assert.ok(guard0 - b.other.guard > 0, `${guard}: guard meter spent`);
      assert.equal(trace.sawTransfer, false, 'block never starts side transfer');
      assert.equal(trace.swappedSides, false, 'Bandit never crosses a blocker');
      assert.equal(trace.crouchRecoveryCels > 20, true, `${guard}: block enters planted crouch recovery cels`);
      // Bandit stopped in front of the blocker on Bandit's entry side.
      const dir0 = onLeft ? 1 : -1;
      assert.ok((b.me.x - guardX0) * dir0 < 0, 'Bandit root stops in front of the guard, never passes the blocker');
      assert.equal(b.other.reaction === 'down', false, 'block never knocks the defender down');
      b.round.dispose();
    }
  }
});

test('whiff deals zero, transfers nobody, spends bounded travel and ends cleanly; already-downed target is never re-transferred', () => {
  for (const onLeft of [true, false]) {
    const b = branch('p1', { onLeft, gap: 900, startX: onLeft ? 250 : 1350 });
    assert.ok(b.other.x >= combatData.arena.minX && b.other.x <= combatData.arena.maxX);
    const hp0 = b.other.hp;
    const trace = runHumanTumble(b, { maxTicks: 260 });
    assert.equal(trace.hits, 0);
    assert.equal(trace.blocks, 0);
    assert.equal(trace.misses, 1, `${onLeft}: one miss signal at end of whiffed clip`);
    assert.equal(b.other.hp, hp0);
    assert.equal(trace.sawTransfer, false);
    assert.equal(trace.orderKeptAtEnd, true, 'whiff never swaps sides');
    assert.ok(b.me.action === null, 'whiffed Tumble returns control at its deadline');
    assert.ok(Math.abs(b.me.x - trace.startX) <= tumbleTravel(TUMBLE_ROLL_END) + 1, `whiff travel from cast root ${trace.startX.toFixed(1)} to ${b.me.x.toFixed(1)} stays inside committed roll budget`);
    b.round.dispose();
  }

  // Rolling past an already-downed target produces no new contact and no side transfer.
  {
    const b = branch('p1', { onLeft: true, gap: 320 });
    b.other.reaction = 'down'; b.other.stun = 1.2;
    seatRuntime(b.s, 'p2').getup.state = { phase: 'down', armed: false, landing: b.s.time, deadline: null, progress: 0 };
    const hp0 = b.other.hp;
    for (const s of tumbleChordSteps(1)) stepBranch(b, s);
    let hits = 0;
    for (let i = 0; i < 140; i++) {
      for (const e of stepBranch(b, idle())) if (e.attack === 'banditTumble' && e.type === 'hit') hits++;
      assert.equal(b.s.transfer, null, 'never transfers an already-downed target');
    }
    assert.equal(hits, 0);
    assert.equal(b.other.hp, hp0);
    b.round.dispose();
  }
});

test('early interrupt during deep tuck or early roll clears the action and stops roll travel before any contact or transfer', () => {
  for (const scenario of [
    { name: 'deep-tuck', gap: 190, kickDelay: 3, lo: 0, hi: TUMBLE_TUCK_END },
    { name: 'early-roll', gap: 330, kickDelay: 17, lo: TUMBLE_TUCK_END, hi: TUMBLE_ACTIVE_START },
  ] as const) {
    const b = branch('p1', { onLeft: true, gap: scenario.gap });
    for (const s of tumbleChordSteps(1)) stepBranch(b, s);
    assert.equal(b.me.action?.kind, 'banditTumble');
    const hpBandit0 = b.me.hp, hpOther0 = b.other.hp;
    let everActive = false, tumbleHit = false, hitTime = -1, xOnHit = 0, maxForwardAfterHit = 0;
    for (let i = 0; i < 180; i++) {
      const tBefore = b.me.action?.kind === 'banditTumble' ? b.me.action.time : -1;
      if (tBefore >= TUMBLE_ACTIVE_START) everActive = true;
      const otherSample = i === scenario.kickDelay ? input({}, [press('leadKick')]) : idle();
      const events = stepBranch(b, idle(), otherSample);
      let hitThisStep = false;
      for (const e of events) {
        if (e.type === 'hit' && e.attack === 'banditTumble') tumbleHit = true;
        if (e.type === 'hit' && e.target === b.meSlot && hitTime < 0) { hitTime = tBefore; hitThisStep = true; }
      }
      if (hitThisStep) {
        xOnHit = b.me.x;
        assert.notEqual(b.me.action?.kind, 'banditTumble', `${scenario.name}: real interrupt contact clears Tumble action`);
      } else if (hitTime >= 0) {
        maxForwardAfterHit = Math.max(maxForwardAfterHit, (b.me.x - xOnHit) * b.me.facing);
      }
      assert.equal(b.s.transfer, null, `${scenario.name}: interrupt never transfers either fighter`);
    }
    assert.ok(hitTime >= scenario.lo - 1e-6 && hitTime < scenario.hi - 1e-6, `${scenario.name}: interrupt landed at action time ${hitTime.toFixed(3)} inside [${scenario.lo}, ${scenario.hi})`);
    assert.equal(everActive, false, `${scenario.name}: interrupted startup never reached active window`);
    assert.equal(tumbleHit, false, `${scenario.name}: Tumble never hits after interrupt`);
    assert.equal(b.other.hp, hpOther0, `${scenario.name}: target HP untouched`);
    assert.ok(b.me.hp < hpBandit0, `${scenario.name}: Bandit took the real interrupt hit`);
    assert.ok(maxForwardAfterHit <= 2, `${scenario.name}: no leftover roll momentum after interrupt (max ${maxForwardAfterHit.toFixed(2)} px)`);
    b.round.dispose();
  }
});

test('mirrored corners and unavailable swap: clean hit resolves as same-side ordinary knockdown when both slots cannot fit', () => {
  // Left back wall with facing +1 and its exact mirror (x -> 1600 - x) on facing -1 near right back wall:
  // both have clean contact with 14 damage and natural wake-up, and swap availability mirrors exactly.
  for (const [x0, gap] of [[230, 280], [230, 300], [230, 340], [230, 400], [600, 350], [1020, 350]] as const) {
    const right = branch('p1', { startX: x0, onLeft: true, gap });
    const left = branch('p1', { startX: 1600 - x0, onLeft: false, gap });
    // Keep initial target root inside arena walls for both.
    assert.ok(right.other.x >= combatData.arena.minX && right.other.x <= combatData.arena.maxX);
    assert.ok(left.other.x >= combatData.arena.minX && left.other.x <= combatData.arena.maxX);
    const hpR0 = right.other.hp, hpL0 = left.other.hp;
    const trR = runHumanTumble(right, { maxTicks: 340 });
    const trL = runHumanTumble(left, { maxTicks: 340 });
    assert.equal(trR.hits, 1);
    assert.equal(trL.hits, 1);
    assert.equal(right.other.hp, hpR0 - 14);
    assert.equal(left.other.hp, hpL0 - 14);
    assert.equal(trR.sawTransfer, trL.sawTransfer, `x0=${x0} gap=${gap}: swap availability mirrors under x -> 1600 - x`);
    assert.ok(Math.abs((1600 - right.me.x) - left.me.x) < 1.0, 'mirrored Bandit landing X matches');
    assert.ok(Math.abs((1600 - right.other.x) - left.other.x) < 1.0, 'mirrored target landing X matches');
    assert.ok(trR.minRootX >= combatData.arena.minX - 1e-6 && trR.maxRootX <= combatData.arena.maxX + 1e-6);
    assert.ok(trL.minRootX >= combatData.arena.minX - 1e-6 && trL.maxRootX <= combatData.arena.maxX + 1e-6);
    assert.ok(trR.minGroundSeparation >= 139 && trL.minGroundSeparation >= 139, 'ground bodies never overlap outside transport');
    right.round.dispose();
    left.round.dispose();
  }

  // Explicit unavailable-swap corners (measured to lack a legal target landing slot): clean hit knocks down on the SAME side.
  for (const [x0, onLeft, gap] of [[230, true, 240], [1370, false, 240]] as const) {
    const b = branch('p1', { startX: x0, onLeft, gap });
    const trace = runHumanTumble(b, { maxTicks: 360 });
    assert.equal(trace.hits, 1, 'unavailable swap still lands the one clean hit');
    assert.equal(trace.sawTransfer, false, 'unavailable swap never starts side transfer');
    assert.equal(trace.orderKeptAtEnd, true, 'unavailable swap leaves target on the same side of Bandit');
    assert.equal(trace.everDown, true, 'clean hit still knocks target down');
    assert.equal(b.other.reaction, null, 'same-side knockdown still wakes naturally');
    assert.ok(Math.abs(b.other.x - b.me.x) >= 139);
    b.round.dispose();
  }

  // Pure slot helper agrees with boundary checks and refuses out-of-band walls.
  assert.equal(tumbleSwapSlots(215 + 10, TUMBLE_ACTIVE_START, 1), null, 'near left wall target landing behind Bandit cannot fit');
  const castSlots = tumbleCastSwapSlots(1180, 830, -1);
  assert.ok(castSlots !== null && Math.abs(castSlots.attackerEndX - castSlots.victimEndX) === TUMBLE_TRANSFER.clearance);
  assert.equal(tumbleSwapHasValue(1180, -1, castSlots), true, 'cast slots near right back wall carry position-swap value');
  assert.equal(tumbleSwapHasValue(800, -1, tumbleCastSwapSlots(800, 450, -1)!), false, 'open-field left roll landing near left wall has no swap value');
  const open = tumbleSwapSlots(700, TUMBLE_ACTIVE_START, 1);
  assert.ok(open !== null && open.attackerEndX > 700 && open.victimEndX === open.attackerEndX - TUMBLE_TRANSFER.clearance);
  assert.equal(tumbleTravel(TUMBLE_ROLL_END + 0.2), tumbleTravel(TUMBLE_ROLL_END), 'recovery curve travel stays flat');
});

test('finite combo sequence budget and protected hand-back suppress side transfer on terminal sequence contact', () => {
  const b = branch('p1', { onLeft: true, gap: 350 });
  const hp0 = b.other.hp;
  for (const s of tumbleChordSteps(1)) stepBranch(b, s);
  assert.equal(b.me.action?.kind, 'banditTumble');
  let hits = 0;
  // Keep an active prior sequence alive until Tumble's clean contact lands (#818 budget total 7 -> 8th is terminal).
  for (let i = 0; i < 200 && hits === 0; i++) {
    b.other.stun = Math.max(b.other.stun, 0.25);
    seatRuntime(b.s, 'p2').sequence = { total: 7, airborne: 3, handback: false };
    for (const e of stepBranch(b, idle())) {
      if (e.type === 'hit' && e.attack === 'banditTumble') hits++;
    }
  }
  assert.equal(hits, 1, 'terminal sequence contact lands damage once');
  assert.equal(b.other.hp, hp0 - 14);
  assert.equal(b.s.transfer, null, 'plan.terminal suppresses side transfer on the 8th sequence contact');
  // Protected hand-back is active while victim is still in forced sequence reaction, then releases after a full free step.
  assert.equal(seatRuntime(b.s, 'p2').sequence.handback, true, 'terminal contact armed protected hand-back');
  for (let i = 0; i < 360 && (b.other.reaction !== null || b.s.transfer !== null || seatRuntime(b.s, 'p2').sequence.handback); i++) {
    stepBranch(b, idle());
    assert.equal(b.s.transfer, null, 'never transfers during terminal release');
  }
  assert.equal(seatRuntime(b.s, 'p2').sequence.handback, false, 'hand-back releases after finite free step');
  assert.equal(seatRuntime(b.s, 'p2').sequence.total, 0);
  assert.equal(b.other.reaction, null, 'victim recovers normally');
  assert.ok((b.other.x - b.me.x) > 0, 'same-side order kept on terminal sequence contact');
  b.round.dispose();
});

test('pause, fighter hitstop, training resets and round end / retry behave deterministically around pending transport', () => {
  // Pause freezes transport clock, victim position and Bandit action clock.
  {
    const b = branch('p1', { onLeft: true, gap: 350 });
    for (const s of tumbleChordSteps(1)) stepBranch(b, s);
    let guard = 0;
    while (!(b.s.transfer && b.s.transfer.time > 0.05) && guard++ < 200) stepBranch(b, idle());
    assert.ok(b.s.transfer, 'clean hit started transfer before pause');

    const trTime = b.s.transfer!.time, wx = b.other.x, wy = b.other.y, at = b.me.action?.time;
    b.round.pause();
    for (let i = 0; i < 40; i++) b.round.stepFrame({ p1: idle(), p2: idle() });
    assert.equal(b.s.transfer?.time, trTime, 'transport clock frozen during pause');
    assert.equal(b.other.x, wx);
    assert.equal(b.other.y, wy);
    assert.equal(b.me.action?.time, at);
    b.round.resume();
    for (let i = 0; i < 5; i++) stepBranch(b, idle());
    assert.ok(b.s.transfer && b.s.transfer.time > trTime, 'transport resumes after pause');
    b.round.dispose();
  }

  // Fighter hitstop (`stop`) freezes transport advancement and Bandit roll curve clock.
  {
    const b = branch('p1', { onLeft: true, gap: 350 });
    for (const s of tumbleChordSteps(1)) stepBranch(b, s);
    let guard = 0;
    while (!(b.s.transfer && b.s.transfer.time > 0.05) && guard++ < 200) stepBranch(b, idle());
    assert.ok(b.s.transfer);
    b.me.stop = 0.15; b.other.stop = 0.15;
    const trTime = b.s.transfer!.time, wx = b.other.x, wy = b.other.y, at = b.me.action?.time;
    for (let i = 0; i < 8; i++) {
      stepBranch(b, idle());
      assert.equal(b.s.transfer?.time, trTime, 'transport frozen during hitstop');
      assert.equal(b.other.x, wx);
      assert.equal(b.other.y, wy);
      assert.equal(b.me.action?.time, at);
    }
    for (let i = 0; i < 240; i++) stepBranch(b, idle());
    assert.equal(b.s.transfer, null, 'transport lands cleanly after hitstop ends');
    assert.equal(b.other.y, 0);
    b.round.dispose();
  }

  // Training setDummy / moment reset clears pending transport without wedging the victim.
  {
    const match = { p1: 'bandit' as const, p2: 'boxer' as const, controllers: { p1: 'human' as const, p2: 'ai' as const } };
    const s = createFightState('street', true, match, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0; s.training.dummy = 'idle';
    s.player.x = 600; s.player.facing = 1; s.worker.x = 950; s.worker.facing = -1;
    const session = new FightSession('street', true, s, undefined, undefined, FIGHTERS);
    for (const sample of tumbleChordSteps(1)) session.stepFrame(sample);
    for (let i = 0; i < 120 && !(s.transfer && s.transfer.time > 0.1); i++) session.stepFrame(idle());
    assert.ok(s.transfer !== null, 'pending transport in training');
    session.training.setDummy('idle');
    assert.equal(s.transfer, null, 'setDummy clears live transfer');
    session.training.setDummy('guard');
    assert.equal(s.transfer, null);
    session.dispose();
  }

  // Lethal clean hit (target at 10 HP) never starts transfer and follows ordinary KO fall → finish path.
  {
    const b = branch('p1', { onLeft: true, gap: 350 });
    b.other.hp = 10;
    for (const s of tumbleChordSteps(1)) stepBranch(b, s);
    let sawEnding = false;
    for (let i = 0; i < 600; i++) {
      stepBranch(b, idle());
      if (b.s.transfer) assert.fail('lethal clean hit must not start side transfer on a dead target');
      if (b.s.phase === 'ending' || b.s.phase === 'win' || b.s.phase === 'loss') sawEnding = true;
    }
    assert.equal(b.other.hp, 0);
    assert.equal(sawEnding, true, 'round enters ending phase cleanly');
    assert.ok(b.s.phase === 'win' || b.s.phase === 'loss' || b.s.phase === 'draw', `round reaches terminal result (${b.s.phase})`);
    b.round.dispose();
  }

  // Round end while transport is pending: victim still lands and ending stages never wedge.
  {
    const b = branch('p1', { onLeft: true, gap: 350 });
    for (const s of tumbleChordSteps(1)) stepBranch(b, s);
    let guard = 0;
    while (!(b.s.transfer && b.s.transfer.time > 0.05) && guard++ < 200) stepBranch(b, idle());
    assert.ok(b.s.transfer);
    b.other.hp = 0; // simulate round-ending KO during transport
    for (let i = 0; i < 600; i++) stepBranch(b, idle());
    assert.equal(b.s.transfer, null, 'pending transport completes to floor during ending');
    assert.equal(b.other.y, 0);
    assert.ok(['win', 'loss', 'draw'].includes(b.s.phase), `ending completes to result phase (${b.s.phase})`);
    b.round.dispose();
  }
});

test('saved moments round-trip while transport is pending at three flight points with identical continuation and codec guards', () => {
  const snapStage = () => {
    const match = { p1: 'bandit' as const, p2: 'boxer' as const, controllers: { p1: 'human' as const, p2: 'ai' as const } };
    const s = createFightState('street', true, match, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0; s.training.dummy = 'idle';
    s.player.x = 600; s.player.facing = 1; s.worker.x = 950; s.worker.facing = -1;
    const session = new FightSession('street', true, s, undefined, undefined, FIGHTERS);
    return { s, session, step: (sample: FightInput = idle()) => session.stepFrame(sample), me: s.player };
  };
  for (const targetTransferTime of [0.05, 0.24, 0.5] as const) {
    const f = snapStage();
    for (const sample of tumbleChordSteps(1)) f.step(sample);
    for (let i = 0; i < 300 && (!f.s.transfer || f.s.transfer.time < targetTransferTime); i++) f.step(idle());
    assert.ok(f.s.transfer && f.s.transfer.time >= targetTransferTime - 1e-6, `reached pending transport time ${targetTransferTime}`);
    assert.equal(f.s.worker.reaction, 'down');
    assert.equal(f.s.worker.action, null);
    const text = serializeTrainingSnapshot(f.s, { speed: 1, hitboxes: false });
    const parsed = parseTrainingSnapshot(text, { fighters: FIGHTERS });
    assert.deepEqual(parsed.state.transfer, f.s.transfer, 'transfer struct round-trips verbatim');
    const restored = restoreTrainingSnapshot(parsed);
    const rs = sessionOf(restored);
    assert.deepEqual(restored.transfer, f.s.transfer);

    const liveLog: string[] = [], restoredLog: string[] = [];
    for (let i = 0; i < 240; i++) {
      f.step(i >= 150 && i < 170 ? input({ down: true }) : idle());
      rs.stepFrame(i >= 150 && i < 170 ? input({ down: true }) : idle());
      const fmt = (s: Fight) => `${s.player.x.toFixed(4)}:${s.worker.x.toFixed(4)}:${s.worker.y.toFixed(4)}:${s.worker.stun.toFixed(4)}:${s.worker.reaction}:${s.worker.facing}:${s.player.action?.time.toFixed(5) ?? 'none'}:${s.transfer ? `${s.transfer.time.toFixed(4)}:${s.transfer.endX.toFixed(3)}` : 'landed'}:${s.p2.getup.state?.phase ?? 'none'}`;
      liveLog.push(fmt(f.s));
      restoredLog.push(fmt(restored));
    }
    assert.deepEqual(restoredLog, liveLog, `transport@${targetTransferTime}: restored moment reproduces landing, wake-up and positions identically`);
    assert.ok(f.s.transfer === null && f.s.worker.reaction === null, 'transport landed and victim woke naturally');
    assert.ok(f.s.worker.x < f.s.player.x, 'target landed on the other side of Bandit');
    f.session.dispose();
    rs.dispose();
  }

  // Codec refuses corrupted transfer geometry or contradictory victim state before touching live state.
  {
    const f = snapStage();
    for (const sample of tumbleChordSteps(1)) f.step(sample);
    for (let i = 0; i < 300 && !(f.s.transfer && f.s.transfer.time > 0.15); i++) f.step(idle());
    const text = serializeTrainingSnapshot(f.s, { speed: 1, hitboxes: false });
    const mut = (fn: (root: { state: { transfer: Record<string, unknown>; worker: Record<string, unknown> } }) => void) => {
      const raw = JSON.parse(text) as Parameters<typeof fn>[0];
      fn(raw);
      return () => parseTrainingSnapshot(JSON.stringify(raw), { fighters: FIGHTERS });
    };
    assert.throws(mut(r => { r.state.transfer.endX = 100; }), SnapshotError);
    assert.throws(mut(r => { r.state.transfer.time = r.state.transfer.duration as number + 1; }), SnapshotError);
    assert.throws(mut(r => { r.state.transfer.extra = 1; }), SnapshotError);
    assert.throws(mut(r => { r.state.worker.action = { kind: 'banditShoeNudge', time: 0.01, connected: false }; }), SnapshotError);
    assert.throws(mut(r => { r.state.worker.reaction = 'light'; }), SnapshotError);
    // Live moment unaffected by refused parses.
    assert.ok(f.s.transfer && f.s.transfer.time >= 0.15);
    f.session.dispose();
  }
});

test('live recorded human and policy rounds containing Tumble replay with zero mismatches, and semantic recorder maps chord', () => {
  // Human chord round with pending transport and landing (pure input, every step recorded once).
  const match = { p1: 'bandit' as const, p2: 'boxer' as const, controllers: { p1: 'human' as const, p2: 'ai' as const } };
  const fresh = new FightSession('street', false, undefined, undefined, match, FIGHTERS, { p1: 7, p2: 7 });
  fresh.start();
  const rec = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: fresh.state.training.dummy, match, build: 'bandit-tumble-replay' }, fresh.profile());
  rec.transition('start');
  const s = fresh.state;
  const chord = tumbleChordSteps(1);
  let chordIdx = -1, releaseLeft = 0, sawTumble = false, sawTransfer = false;
  for (let i = 0; i < 900; i++) {
    let sample: FightInput = idle();
    if (s.phase === 'fighting') {
      const gap = Math.abs(s.worker.x - s.player.x);
      if (chordIdx < 0) {
        if (releaseLeft > 0) {
          sample = idle();
          releaseLeft--;
          if (releaseLeft === 0) chordIdx = 0;
        } else if (gap > 350) sample = input({ right: true });
        else releaseLeft = 4;
      } else {
        sample = chordIdx < chord.length ? chord[chordIdx]! : idle();
        chordIdx++;
      }
    }
    fresh.stepFrame(sample);
    rec.record(fresh.state, sample);
    if (s.player.action?.kind === 'banditTumble') sawTumble = true;
    if (s.transfer?.victim === 'worker') sawTransfer = true;
  }
  assert.ok(sawTumble, 'live recording contains human Tumble start');
  assert.ok(sawTransfer, 'live recording contains Tumble side transfer');
  const replay = parseFightReplay(serializeFightReplay(rec.snapshot(fresh.state, fresh.profile())), { build: 'bandit-tumble-replay' });
  assert.ok(replay.commands.some(command => command.kind === 'banditTumble'), 'replay log carries banditTumble');
  const check = checkFightReplay(replay, { build: 'bandit-tumble-replay' });
  assert.equal(check.ok, true, `replay reproduces human Tumble (${check.mismatches.join('; ')})`);
  assert.deepEqual(check.mismatches, []);
  fresh.dispose();

  // Pure-input policy Tumble round replays deterministically: player steps toward Bandit at its wall, then stands to hold value read.
  const aiMatch = { p1: 'boxer' as const, p2: 'bandit' as const, controllers: { p1: 'human' as const, p2: 'ai' as const } };
  const pureSession = new FightSession('street', false, undefined, undefined, aiMatch, FIGHTERS, { p1: 5, p2: 13 });
  pureSession.start();
  const ps = pureSession.state;
  const rec3 = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: ps.training.dummy, match: aiMatch, build: 'bandit-tumble-cpu-pure' }, pureSession.profile());
  rec3.transition('start');
  let sawPureCpu = false;
  for (let i = 0; i < 1500; i++) {
    const toward = ps.player.x < ps.worker.x ? { right: true } : { left: true };
    const away = ps.player.x < ps.worker.x ? { left: true } : { right: true };
    const gap = Math.abs(ps.worker.x - ps.player.x);
    const sample = ps.phase !== 'fighting' ? idle() : gap > 350 ? input(toward) : gap < 300 ? input(away) : idle();
    pureSession.stepFrame(sample);
    rec3.record(ps, sample);
    if (ps.worker.action?.kind === 'banditTumble') sawPureCpu = true;
  }
  assert.equal(sawPureCpu, true, 'pure-input live recording contains policy Tumble');
  const replay3 = parseFightReplay(serializeFightReplay(rec3.snapshot(ps, pureSession.profile())), { build: 'bandit-tumble-cpu-pure' });
  const check3 = checkFightReplay(replay3, { build: 'bandit-tumble-cpu-pure' });
  assert.equal(check3.ok, true, `policy Tumble replay reproduces (${check3.mismatches.join('; ')})`);
  assert.deepEqual(check3.mismatches, []);
  pureSession.dispose();

  // Semantic dummy recorder maps Forward → Forward + Lead Kick back to Tumble in both facings.
  for (const facing of [1, -1] as const) {
    const recorder = new DummyRecorder();
    recorder.startRecording('bandit');
    recorder.record(input({}, [{ type: 'attack', kind: 'banditTumble' }]), facing);
    recorder.finishRecording();
    recorder.startPlayback('bandit');
    const sample = recorder.sample(facing);
    assert.equal(sample.events.some(event => event.type === 'attack'), false, 'recording stores semantic directions and press');
    assert.ok(sample.events.some(event => event.type === 'press' && event.button === 'leadKick'));
    const b = branch('p1', { onLeft: facing === 1, gap: 350 });
    for (const event of sample.events) stepBranch(b, { ...input(), events: [event] });
    stepBranch(b, input({}, [press('leadKick')]));
    assert.equal(b.me.action?.kind, 'banditTumble', `recorded semantic command resolves back to Tumble (facing ${facing})`);
    b.round.dispose();
  }
});

test('guide, labels, HUD technique callout and animation viewer outcomes/drawings carry Tumble in both facings', async () => {
  const entries = versusGuideEntries('bandit', FIGHTERS).filter(entry => entry.move === 'banditTumble');
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0]!.steps, [{ seq: [{ dir: 'forward', taps: 2 }], button: 'leadKick' }]);
  assert.equal(entries[0]!.copy?.ru.label, 'Кувырком');
  assert.equal(entries[0]!.copy?.en.label, 'Tumble');
  await changeLocale('ru');
  assert.equal(versusEntryName(entries[0]!, 'ru'), 'КУВЫРКОМ');
  assert.equal(i18n.t('hud:moves.banditTumble'), 'КУВЫРКОМ');
  await changeLocale('en');
  assert.equal(versusEntryName(entries[0]!, 'en'), 'TUMBLE');
  assert.equal(i18n.t('hud:moves.banditTumble'), 'TUMBLE');
  await changeLocale('ru');

  const scene = characterById('bandit').scenes.find(entry => entry.id === 'banditTumble');
  assert.ok(scene && scene.label === 'Кувырком' && scene.kind === 'attack');
  assert.deepEqual(scene!.outcomes, ['hit', 'block', 'whiff']);

  for (const outcome of ['hit', 'block', 'whiff'] as const) {
    const resolved = resolveScene('bandit', 'banditTumble', outcome);
    const fight = resolved.setup();
    const target = fight.player, attacker = fight.worker;
    assert.equal(target.action, null);
    const maxHp = target.hp, guard0 = target.guard;
    const seenPoses = new Set<number>(), seenCategories = new Set<string>();
    let sawTransfer = false;
    for (let i = 0; i < resolved.steps; i++) {
      stepIsolatedScene(fight, resolved, i);
      if (fight.transfer) sawTransfer = true;
      const act = attacker.action;
      if (act) {
        const { cel } = celAt('banditTumble', act.time, moves);
        seenPoses.add(cel.pose);
        seenCategories.add(registeredDraw('bandit', attacker, fight.time, FIGHTERS, moves)!.category);
      }
    }
    assert.ok(seenCategories.has('banditTumble'), 'viewer draws registered banditTumble set');
    assert.ok(seenPoses.size >= 5, `viewer shows tuck, roll angles and crouch recovery poses (${[...seenPoses].join(',')})`);
    if (outcome === 'hit') {
      assert.equal(maxHp - target.hp, 14, 'viewer clean hit deals catalog 14 once');
      assert.equal(sawTransfer, true, 'viewer hit demonstrates side transfer');
    }
    if (outcome === 'block') {
      assert.equal(target.hp, maxHp, 'viewer block keeps HP');
      assert.ok(guard0 - target.guard > 0, 'viewer block spends guard meter');
      assert.equal(sawTransfer, false, 'viewer block never transfers');
    }
    if (outcome === 'whiff') {
      assert.equal(target.hp, maxHp, 'viewer whiff deals zero damage');
      assert.equal(sawTransfer, false);
    }
  }
});

test('named policy paths, abilities and route audit include Tumble with readable post-block window and Warmup-scarce pacing', () => {
  for (const seat of ['p1', 'p2'] as const) {
    assert.ok(policyPaths('bandit', seat).some(path => path.length === 1 && path[0] === 'banditTumble'));
    assert.ok(policyAbilities('bandit', seat).includes('banditTumble'));
  }
  assert.deepEqual(policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths), []);
  assert.ok(BANDIT_TUMBLE_MIN_GAP >= 200 && BANDIT_TUMBLE_MAX_GAP <= 600 && BANDIT_TUMBLE_MIN_GAP < BANDIT_TUMBLE_MAX_GAP);
  for (const difficulty of ['warmup', 'street'] as const) {
    const pacing = banditPacing(difficulty);
    assert.ok(pacing.tumbleBlockYield >= pacing.neutralGap);
    assert.ok(pacing.tumbleBlockYield >= 1.2, `${difficulty}: post-block response window is genuinely open`);
    assert.ok(pacing.tumbleWhiffYield >= pacing.neutralGap && pacing.tumbleYield >= pacing.neutralGap);
    assert.ok(pacing.approachRepeatPause <= pacing.headlongCooldown, `${difficulty}: shared approach repeat pause fits existing headlong cadence`);
    assert.ok(pacing.approachBudget >= 2 && pacing.approachYield >= pacing.approachRepeatPause);
  }
  assert.ok(banditPacing('warmup').tumbleCooldown > banditPacing('street').tumbleCooldown);
  assert.ok(banditPacing('warmup').tumbleValueSeconds > banditPacing('street').tumbleValueSeconds);
  assert.ok(banditPacing('warmup').tumbleChance < banditPacing('street').tumbleChance);
});

test('named production policy starts Tumble from observed position-swap value at legal fixed-step starts in both seats, facings and profiles', () => {
  for (const difficulty of ['street', 'warmup'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const facing of [1, -1] as const) {
        const candidates = facing === 1 ? [430, 450, 420] : [1180, 1170, 1150];
        const meX = candidates.find(x => tumbleCastSwapHasValue(x, x + facing * 350, facing))!;
        assert.ok(meX !== undefined, `${difficulty} facing ${facing}: fixture position has position-swap value`);
        const f = cpuStage(seat, meX!, 350, { facing, difficulty, seed: 11 });
        const startTick = inducePolicyTumble(f, idle, 1200);
        assert.ok(startTick >= 0, `${difficulty} ${seat} facing=${facing} meX=${meX}: named bandit policy starts Tumble`);
        assert.ok((startTick + 1) * DT >= banditPacing(difficulty).tumbleValueSeconds - DT, `${difficulty} ${seat}: starts only after observed value seconds`);
        assert.equal(f.me.crouch, false, 'starts standing');
        assert.equal(f.me.y, 0, 'starts grounded');
        assert.ok(FIGHTERS.descriptor('bandit').grants.includes('banditTumble'));
        for (let i = 0; i < 300; i++) f.step(idle());
        assert.equal(f.s.bandit[seat].lastResult, 'hit', `${difficulty} ${seat} facing=${facing} stationary target takes clean Tumble hit from policy`);
        f.session.dispose();
      }
    }
  }

  // Negative gates: no position-swap value, observed player retreat, or missing grant never produce a policy Tumble start.
  for (const mode of ['noSwapValue', 'retreat', 'noGrant'] as const) {
    const base = FIGHTERS.descriptor('bandit');
    const without: FighterDescriptor = { ...base, id: `bandit-no-tumble-cpu-${mode}`, grants: base.grants.filter(g => g !== 'banditTumble') };
    const registry = mode === 'noGrant' ? defineFighterRegistry([without, FIGHTERS.descriptor('boxer')]) : FIGHTERS;
    const banditChar = mode === 'noGrant' ? without.id : 'bandit';
    const match = { p1: 'boxer' as const, p2: banditChar as 'bandit', controllers: { p1: 'human' as const, p2: 'ai' as const } };
    const s = createFightState('street', false, match, registry);
    s.phase = 'fighting'; s.countdown = 0; s.bandit.p2.seed = 11; s.bandit.p2.rngState = 11;
    const session = new FightSession('street', false, s, undefined, undefined, registry);
    s.worker.x = mode === 'noSwapValue' ? 600 : 1180; s.worker.facing = -1;
    s.player.x = s.worker.x - 350; s.player.facing = 1;
    let started = false;
    for (let tick = 0; tick < 900; tick++) {
      const sample: FightInput = mode === 'retreat' ? input({ left: true }) : idle();
      session.stepFrame(sample);
      if (s.worker.action?.kind === 'banditTumble') started = true;
      s.player.hp = Math.max(s.player.hp, 150);
    }
    assert.equal(started, false, `${mode}: policy never starts Tumble outside its observed contract`);
    session.dispose();
  }
});

test('policy Tumble witnesses a clean hit and a player guard with time to answer, open response window and punish', () => {
  for (const difficulty of ['street', 'warmup'] as const) {
    // Clean hit witness from policy choice.
    {
      const f = cpuStage('p2', 1180, 350, { facing: -1, difficulty, seed: 11 });
      assert.ok(inducePolicyTumble(f, idle) >= 0, `${difficulty}: clean-hit policy setup starts`);
      const dir0 = f.me.facing, hpBeforeContact = f.p.hp;
      let sawTransfer = false, hits = 0;
      for (let i = 0; i < 360 && (f.me.action !== null || f.s.transfer !== null); i++) {
        f.step(idle());
        if (f.s.transfer) sawTransfer = true;
        for (const e of f.s.events) if (e.type === 'hit' && e.attack === 'banditTumble') hits++;
      }
      assert.equal(hits, 1, `${difficulty}: policy clean hit contacts once`);
      assert.equal(hpBeforeContact - f.p.hp, Math.ceil(14 * (difficulty === 'warmup' ? 0.65 : 1)));
      assert.equal(sawTransfer, true);
      assert.ok((f.p.x - f.me.x) * dir0 < 0, 'target landed on other side of Bandit from clean hit');
      f.session.dispose();
    }

    // Player guard witness: human reacts to observed Tumble start by raising standing guard; Bandit stops and leaves open window.
    {
      const f = cpuStage('p2', 1180, 350, { facing: -1, difficulty, seed: 11 });
      assert.ok(inducePolicyTumble(f, idle) >= 0, `${difficulty}: guard witness policy setup starts Tumble`);
      const hp0 = f.p.hp, guard0 = f.p.guard, blockerStartX = f.p.x;
      let blocks = 0, sawTransfer = false;
      // Reactive human guard from the next observed step onward.
      for (let i = 0; i < 260 && f.me.action !== null; i++) {
        f.step(input({ block: true }));
        for (const e of f.s.events) if (e.type === 'block' && e.attack === 'banditTumble') blocks++;
        if (f.s.transfer) sawTransfer = true;
      }
      assert.equal(blocks, 1, `${difficulty}: player guard blocks policy Tumble once`);
      assert.equal(f.p.hp, hp0, `${difficulty}: player guard takes 0 HP damage`);
      assert.ok(guard0 - f.p.guard > 0, 'guard meter spent');
      assert.equal(sawTransfer, false, 'guard never transfers player or Bandit');
      assert.ok(f.me.x > blockerStartX - 40, 'Bandit stops in front on its entry side (right of blocker for p2 facing left)');
      assert.equal(f.me.action, null, 'Bandit clip finished before response-window measurement');

      const response0 = f.s.bandit[f.seat].tumbleResponse;
      assert.ok(response0 >= 1.0, `${difficulty}: post-block open response window is readable (${response0}s)`);
      const steps = Math.floor((response0 - 0.05) * 120);
      for (let i = 0; i < steps; i++) {
        f.step(idle()); // player does not hold guard to verify Bandit also stays open rather than re-guarding
        assert.equal(f.me.action, null, `${difficulty}: no fresh attack starts inside tumbleResponse window`);
        assert.equal(f.me.blocking, false, `${difficulty}: Bandit does not hide behind fresh guard inside tumbleResponse`);
      }
      assert.ok(f.s.bandit[f.seat].tumbleResponse <= 0.06, 'response timer expires after its declared window');

      // Player punishes the open post-block interval with a real approach + strike before next special.
      const cpuHp0 = f.me.hp;
      let punished = false;
      for (let i = 0; i < 320 && !punished; i++) {
        const toward = f.p.x < f.me.x ? 1 : -1;
        const close = Math.abs(f.p.x - f.me.x) <= 150;
        const sample = close ? input({}, [press('light')]) : input(toward === 1 ? { right: true } : { left: true });
        f.step(sample);
        if (f.me.hp < cpuHp0) punished = true;
      }
      assert.equal(punished, true, `${difficulty}: player punishes Bandit after guarding Tumble`);
      f.session.dispose();
    }
  }
});

test('Tumble and Running Headbutt share the repeat-pressure budget and stay distinct observed choices', () => {
  // Shared budget fields move on both specials' starts and resolutions.
  const f = cpuStage('p2', 1180, 350, { facing: -1, difficulty: 'street', seed: 11 });
  assert.ok(inducePolicyTumble(f, idle) >= 0);
  assert.equal(f.s.bandit.p2.approachUses, 1, 'Tumble start spends one unit of shared approach budget');
  for (let i = 0; i < 300; i++) f.step(idle());
  assert.ok(f.s.bandit.p2.approachPause > 0 || f.s.bandit.p2.tumblePause > 0, 'resolution armed shared approach repeat cooldown');
  const sharedPause = f.s.bandit.p2.approachPause;
  assert.ok(sharedPause > 0.5, `shared approachPause charged on Tumble resolution (${sharedPause})`);
  f.session.dispose();

  // While shared approachPause is live from Tumble, policy refuses Running Headbutt even on an otherwise valid retreat.
  // Use fresh CPU state whose memory carries only an armed approachPause to isolate shared budget from headlong's own pause.
  const stageHeadlongEligible = (approachPause: number) => {
    const s = createFightState('street', false, { p1: 'boxer', p2: 'bandit', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0;
    const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS, { p1: 7, p2: 7 });
    s.worker.x = 1000; s.worker.facing = -1; s.player.x = 530; s.player.facing = 1;
    s.bandit.p2.approachPause = approachPause;
    return { s, session };
  };
  // Verify direct policy decisions via fixed steps with human retreat input (`input({ right: true })` away from Bandit on left? Player at 612 is left of Bandit 1000 -> away from Bandit is left `-1` = left: true).
  {
    const armed = stageHeadlongEligible(2.5);
    // Pre-load observed retreat credit and gap right at headlong band, hold approachPause from Tumble active.
    armed.s.bandit.p2.retreatTime = 1.0;
    armed.s.bandit.p2.headlongPause = 0; armed.s.bandit.p2.attackPause = 0;
    let headlongStarted = false;
    for (let i = 0; i < 24; i++) {
      armed.session.stepFrame(input({ left: true }));
      armed.s.bandit.p2.approachPause = Math.max(armed.s.bandit.p2.approachPause, 1.0); // keep shared budget armed like Tumble repeat window
      if (armed.s.worker.action?.kind === 'banditHeadlong') headlongStarted = true;
    }
    assert.equal(headlongStarted, false, 'shared approachPause from Tumble suppresses Running Headbutt repeat');
    armed.session.dispose();
  }
  {
    const open = stageHeadlongEligible(0);
    open.s.bandit.p2.retreatTime = 1.0;
    open.s.bandit.p2.headlongPause = 0; open.s.bandit.p2.attackPause = 0;
    let headlongStarted = false;
    for (let i = 0; i < 60; i++) {
      open.session.stepFrame(input({ left: true }));
      if (open.s.worker.action?.kind === 'banditHeadlong') { headlongStarted = true; break; }
    }
    assert.equal(headlongStarted, true, 'same retreat setup starts Running Headbutt once shared budget is open');
    assert.equal(open.s.bandit.p2.approachUses >= 1, true, 'Headlong start also spends shared approach budget');
    open.session.dispose();
  }

  // Distinct choices on observed retreat: headlong setup never produces Tumble.
  {
    const s = createFightState('street', false, { p1: 'boxer', p2: 'bandit', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0;
    const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS, { p1: 5, p2: 41 });
    s.worker.x = 1000; s.worker.facing = -1; s.player.x = 530; s.player.facing = 1;
    let sawHeadlong = false, sawTumble = false;
    for (let i = 0; i < 420; i++) {
      session.stepFrame(input({ left: true }));
      if (s.worker.action?.kind === 'banditHeadlong') sawHeadlong = true;
      if (s.worker.action?.kind === 'banditTumble') sawTumble = true;
      s.player.hp = Math.max(s.player.hp, 150);
    }
    assert.equal(sawHeadlong, true, 'observed retreat still selects Running Headbutt');
    assert.equal(sawTumble, false, 'observed retreat never selects Tumble');
    session.dispose();
  }

  // Distinct on Tumble's swap-value setup: Tumble selected, Headlong never selected on stationary non-retreating read.
  {
    const f = cpuStage('p2', 1180, 350, { facing: -1, difficulty: 'street', seed: 11 });
    assert.ok(inducePolicyTumble(f, idle) >= 0);
    let sawHeadlong = false;
    for (let i = 0; i < 120; i++) {
      f.step(idle());
      if (f.me.action?.kind === 'banditHeadlong') sawHeadlong = true;
    }
    assert.equal(sawHeadlong, false, 'Tumble swap-value start never doubles as Running Headbutt');
    f.session.dispose();
  }
});

test('named policy in Versus CPU seats, human Free Practice, active Free Practice CPU and Story finale at mfc-manager-office', () => {
  // Human Free Practice Bandit starts on real chord and lands clean swap.
  {
    const practice = prepareFreePractice({ player: 'bandit', dummy: 'boxer' }, 'idle') as unknown as Fight;
    practice.player.x = 600; practice.player.facing = 1; practice.worker.x = 950; practice.worker.facing = -1;
    const ps = sessionOf(practice);
    for (const sample of tumbleChordSteps(1)) ps.stepFrame(sample);
    assert.equal(practice.player.action?.kind, 'banditTumble', 'human Free Practice Bandit starts Tumble on real chord');
    const hp0 = practice.worker.hp;
    for (let i = 0; i < 340; i++) ps.stepFrame(idle());
    assert.equal(hp0 - practice.worker.hp, 14, 'human Free Practice Tumble deals 14 once');
    assert.ok(practice.worker.x < practice.player.x, 'Free Practice clean hit swaps sides');
    ps.dispose();
  }

  // Versus CPU Bandit on p2 via createPvPRound/stepCpuRound.
  {
    const round = createPvPRound({ p1: 'boxer', p2: 'bandit', p2Controller: 'ai' }, FIGHTERS, { p1: 7, p2: 11 });
    round.start();
    const rs = round.state as unknown as Fight;
    for (let i = 0; i < 300 && rs.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
    rs.worker.x = 1180; rs.worker.facing = -1; rs.player.x = 830; rs.player.facing = 1;
    let started = false;
    for (let tick = 0; tick < 900 && !started; tick++) {
      round.stepCpuRound(idleFightInput());
      rs.player.hp = Math.max(rs.player.hp, 180);
      started = rs.worker.action?.kind === 'banditTumble';
    }
    assert.equal(started, true, 'Versus CPU Bandit on p2 starts Tumble via named policy');
    round.dispose();
  }

  // Versus CPU Bandit on p1 (ai controller on seat p1).
  {
    const s = createFightState('street', false, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0; s.bandit.p1.seed = 11; s.bandit.p1.rngState = 11;
    const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
    s.player.x = 420; s.player.facing = 1; s.worker.x = 770; s.worker.facing = -1;
    let started = false;
    for (let tick = 0; tick < 900 && !started; tick++) {
      session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
      s.worker.hp = Math.max(s.worker.hp, 180);
      started = s.player.action?.kind === 'banditTumble';
    }
    assert.equal(started, true, 'Versus CPU Bandit on p1 starts Tumble');
    session.dispose();
  }

  // Active Free Practice CPU Bandit.
  {
    const cpuPractice = prepareFreePractice({ player: 'boxer', dummy: 'bandit' }, 'cpu') as unknown as Fight;
    cpuPractice.worker.x = 1180; cpuPractice.worker.facing = -1; cpuPractice.player.x = 830; cpuPractice.player.facing = 1;
    const cs = sessionOf(cpuPractice);
    let started = false;
    for (let tick = 0; tick < 900 && !started; tick++) {
      cs.stepFrame(idle());
      cpuPractice.player.hp = cpuPractice.player.maxHp;
      started = cpuPractice.worker.action?.kind === 'banditTumble';
    }
    assert.equal(started, true, 'active Free Practice CPU Bandit starts Tumble');
    cs.dispose();
  }

  // Real Story finale chapter at mfc-manager-office and preserved epilogue route.
  const story = stageById('bandit');
  assert.deepEqual(story.encounter, { kind: 'fight', opponent: 'Бандит', character: 'bandit', arena: 'mfc-manager-office' });
  assert.equal(story.next, 'epilogue', 'round and epilogue path preserved');
  assert.equal(temporaryEncounter(story), false);
  assert.equal(ARENAS.resolveFor('story', 'mfc-manager-office').id, 'mfc-manager-office');

  {
    const storyState = createFightState('street', false, { p1: 'boxer', p2: 'bandit', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
    storyState.phase = 'fighting'; storyState.countdown = 0; storyState.bandit.p2.seed = 11; storyState.bandit.p2.rngState = 11;
    const storySession = new FightSession('street', false, storyState, undefined, undefined, FIGHTERS);
    storyState.worker.x = 1180; storyState.worker.facing = -1; storyState.player.x = 830; storyState.player.facing = 1;
    let storyStart = false;
    for (let tick = 0; tick < 900 && !storyStart; tick++) {
      storySession.stepFrame(idle());
      storyState.player.hp = Math.max(storyState.player.maxHp, storyState.player.hp);
      storyStart = storyState.worker.action?.kind === 'banditTumble';
    }
    assert.equal(storyStart, true, 'Story finale named bandit policy starts Tumble');
    storySession.dispose();
  }
});

test('policy decision sampling is replayable for identical seeds and snapshots carry Tumble policy memory verbatim', () => {
  const runSeq = () => {
    const f = cpuStage('p2', 1180, 350, { difficulty: 'street', seed: 77 });
    const trace: string[] = [];
    for (let i = 0; i < 500; i++) {
      f.step(i < 40 ? idle() : input({ block: true }));
      const m = f.s.bandit.p2;
      trace.push(`${m.tumbleValue.toFixed(5)}:${m.tumbleThink.toFixed(4)}:${m.tumblePause.toFixed(4)}:${m.tumbleResponse.toFixed(4)}:${m.tumbleDefeats}:${m.approachUses}:${m.rngState}:${f.me.action?.kind ?? ''}`);
    }
    const result = f.s.bandit.p2;
    f.session.dispose();
    return { trace, result };
  };
  const a = runSeq(), b = runSeq();
  assert.deepEqual(a.trace, b.trace, 'identical seeds and inputs produce identical sampled Tumble decisions');
  assert.equal(a.result.tumbleDefeats, b.result.tumbleDefeats);

  // Snapshot codec round-trips every Tumble and shared-budget policy memory field verbatim.
  {
    const match = { p1: 'boxer' as const, p2: 'bandit' as const, controllers: { p1: 'human' as const, p2: 'ai' as const } };
    const s = createFightState('street', true, match, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0; s.training.dummy = 'idle';
    s.bandit.p2.tumblePause = 2.25; s.bandit.p2.tumbleResponse = 1.4; s.bandit.p2.tumbleValue = 0.42;
    s.bandit.p2.tumbleThink = 0.18; s.bandit.p2.tumbleDefeats = 1; s.bandit.p2.approachPause = 1.1; s.bandit.p2.approachUses = 2;
    s.bandit.p2.lastKind = 'banditTumble';
    const text = serializeTrainingSnapshot(s, { speed: 1, hitboxes: false });
    const restored = restoreTrainingSnapshot(parseTrainingSnapshot(text, { fighters: FIGHTERS }));
    assert.deepEqual(restored.bandit.p2, s.bandit.p2, 'all Tumble policy memory fields round-trip verbatim');
  }
});

test('stepSeatGetup wake-up and AbilityGate victim protection work for Tumble victim while transport is pending', () => {
  const match = { p1: 'bandit' as const, p2: 'boxer' as const, controllers: { p1: 'human' as const, p2: 'human' as const } };
  const s = createFightState('street', false, match, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  s.player.x = 600; s.player.facing = 1; s.worker.x = 950; s.worker.facing = -1;
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  for (const sample of tumbleChordSteps(1)) session.stepRound({ p1: sample, p2: idle() });
  for (let i = 0; i < 120 && !(s.transfer && s.transfer.time > 0.2); i++) session.stepRound({ p1: idle(), p2: idle() });
  assert.ok(s.transfer);
  const victim = s.worker;
  assert.equal(stepSeatGetup(s, 'p2', false, DT), true, 'downed/transported victim cannot act through getup during transport');
  assert.equal(new AbilityGate(() => moves, FIGHTERS).eligible(s, 'p2', 'jab'), false, 'victim in transfer is refused voluntary ability gate');
  assert.equal(victim.action, null);
  session.dispose();
});
