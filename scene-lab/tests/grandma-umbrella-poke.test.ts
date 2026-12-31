import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { combatData, ATTACK_IDS, GRANDMA_ATTACK_IDS, RANGED_ATTACK_IDS } from '../src/fight/combat-data.ts';
import {
  GRANDMA_ATTACKS, GRANDMA_POKE_MAX_GAP, GRANDMA_POKE_MIN_GAP, GRANDMA_POLICY_PATHS, grandmaPacing,
  grandmaReaches,
} from '../src/fight/grandma-brain.ts';
import { GRANDMA_POSE_REGISTRATION, registeredClipPose } from '../src/fight/pose-registration.ts';
import {
  FIGHTERS, defineFighterRegistry, fighterAttackGrants, fighterSpriteCategories, fighterVitals,
  type FighterDescriptor, type FighterRegistry,
} from '../src/fight/fighters.ts';
import { STEP_SECONDS } from '../src/fight/time.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { moves, poseLimit, strikeAt, type Box } from '../src/fight/moves.ts';
import { meleeRoute } from '../src/fight/commands.ts';
import { GRANDMA_SCALE, scaleBoxes } from '../src/fight/grandma-scale.ts';
import { AbilityGate } from '../src/fight/abilities.ts';
import { fighterGeometry, overlaps } from '../src/fight/geometry.ts';
import { apply, fighterSprites, spriteMatrix, type SpriteManifest } from '../src/fight/sprite.ts';
import { validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { FightReplayRecorder, checkFightReplay, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { copyTraining } from '../src/fight/model.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import {
  UMBRELLA_POKE_POSE_GRIPS, UMBRELLA_POKE_TRACK, UMBRELLA_PROPS, UMBRELLA_ACTION_IDS, isUmbrellaAction,
  resetUmbrellaState, setUmbrellaAvailability, umbrellaPropForFighter, umbrellaReady,
} from '../src/fight/umbrella.ts';
import { readContact } from '../src/fight/cpu-tactics.ts';
import { policyPaths } from '../src/fight/cpu-policy.ts';
import { stageById } from '../src/game/route.ts';
import { rowTouchActions, versusCommand, versusEntryName, versusGuideEntries } from '../src/game/versus-guide.ts';
import { characterById, copyFor, viewerCharacters } from '../src/animation-viewer/catalog.ts';
import { buildScene, sceneMarks } from '../src/animation-viewer/scenarios.ts';
import { stepIsolatedScene } from '../src/fight/scene-preview.ts';
import { changeLocale } from '../src/i18n/index.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import type { Fight, Fighter, FightEvent, InputEvent, MatchConfig, PressButton, Seat } from '../src/fight/types.ts';

/**
 * Grandma's Umbrella Poke special (#1140): the pinned specials-v2 closed
 * umbrella frames at 0fd8cedb with the shared closed prop and one-umbrella
 * availability contract from #1139, #1134 calibrated geometry, the relative
 * Back → Forward + Lead Kick chord on both seats and facings, the tip-only mid
 * contact at medium range, the shared named `grandma` policy's tip-band
 * step/whiff answer, replay/snapshot continuation and preserved priorities.
 */
const SOURCE_REVISION = '0fd8cedbf271488e547cea79854be5ff28363e0c';
const MANIFEST = manifestJson as Record<string, Array<{ width: number; height: number; anchorX: number; anchorY: number; scale: number }>>;

interface LedgerRecord {
  key: string; index: number; id: string; pose: string;
  source: string; source_revision: string; source_sha256: string;
  source_sheet_sha256?: string;
  calibration: number;
  runtime: string; runtime_sha256: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  provisional_scale?: number;
  rgba_matches_source?: boolean; bbox: number[];
  transparent?: number; sole_above_anchor?: number; crown?: number;
  hurt?: Array<{ left: number; bottom: number; right: number; top: number }>;
  sockets?: Record<string, number[]>;
  reuse?: string;
}
interface StagingRecord {
  key: string; id: string; source_revision: string;
  calibration: { factor: number; previewCamera: number };
  gif: Record<string, string>;
  clips: Record<string, { poses: string[]; set: string; indices: number[] }>;
  propTrack: Array<{ prop: string; rotation: number; bloom: number }>;
  tip: { tipRaw: [number, number]; gripRaw: [number, number]; closedLengthRaw: number };
  hit: { zone: { left: number; bottom: number; right: number; top: number } };
  advance: { raw: number[]; calibrated: number[] };
  timing: { windup: number; active: number; recovery: number; total: number };
}
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-umbrella-poke-v1/runtime-assets.json', import.meta.url), 'utf8')) as Array<LedgerRecord | StagingRecord>;
const characterRecords = ledger.filter((entry): entry is LedgerRecord => entry.key === 'grandmaUmbrellaPoke');
const staging = ledger.find((entry): entry is StagingRecord => entry.key === 'previewStaging')!;
const pinnedSums = new Map(readFileSync(new URL('../../handoff/fighters/grandma/specials-v2/SHA256SUMS', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => {
    const [hash, path] = line.trim().split(/\s+/);
    return [path!.replace('./', ''), hash!] as const;
  }));
const registration = JSON.parse(readFileSync(new URL('../../handoff/fighters/grandma/specials-v2/registration.json', import.meta.url), 'utf8')) as {
  frames: Record<string, { anchor: number[]; scale: number; sockets: Record<string, number[]> }>;
  props: Record<string, { previewWidth: number; sockets: Record<string, number[]> }>;
};
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const neutral = (): ReturnType<typeof directionFrame> => directionFrame(idleInput());
const frame = (held: Partial<ReturnType<typeof directionFrame>> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const idle = (): FightInput => frame();
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const dirEvent = (held: Partial<ReturnType<typeof directionFrame>>): InputEvent =>
  ({ type: 'directions', frame: { ...neutral(), ...held } });
const chordSteps = (facing: 1 | -1, options: { forwardHeldAtPress?: boolean } = {}): FightInput[] => {
  const forward = facing === 1 ? 'right' : 'left', back = facing === 1 ? 'left' : 'right';
  return [
    frame({}, [dirEvent({ [back]: true })]),
    frame({}, [dirEvent({})]),
    frame({}, [dirEvent({ [forward]: true })]),
    frame({}, [dirEvent({})]),
    options.forwardHeldAtPress ? frame({ [forward]: true }, [press('leadKick')]) : frame({}, [press('leadKick')]),
  ];
};

interface Round { round: PvPRound; s: Fight; me: Fighter; other: Fighter; seat: Seat; meSlot: 'player' | 'worker'; otherSlot: 'player' | 'worker' }
function begin(round: PvPRound): Fight {
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  return s;
}
function branch(seat: Seat, gap = 520, options: { onLeft?: boolean; registry?: FighterRegistry; grandmaId?: string; guard?: boolean; crouch?: boolean } = {}): Round {
  const id = options.grandmaId ?? 'grandma';
  const registry = options.registry ?? FIGHTERS;
  const round = createPvPRound(seat === 'p1'
    ? { p1: id, p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: id, p2Controller: 'human' }, registry);
  const s = begin(round);
  const onLeft = options.onLeft ?? true;
  const meSlot = seat === 'p1' ? 'player' : 'worker', otherSlot = seat === 'p1' ? 'worker' : 'player';
  const me = s[meSlot], other = s[otherSlot];
  me.x = onLeft ? 800 - gap / 2 : 800 + gap / 2;
  other.x = me.x + (onLeft ? gap : -gap);
  me.facing = onLeft ? 1 : -1; other.facing = -me.facing as 1 | -1;
  other.blocking = options.guard === true;
  other.crouch = options.crouch === true;
  round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  return { round, s, me, other, seat, meSlot, otherSlot };
}
function stepRound(b: Round, sample: FightInput, other: FightInput = idleFightInput()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}
function playChord(b: Round, options: { forwardHeldAtPress?: boolean; other?: FightInput } = {}): FightEvent[] {
  const events: FightEvent[] = [];
  for (const sample of chordSteps(b.me.facing, options)) events.push(...stepRound(b, sample, options.other ?? idleFightInput()));
  return events;
}
function waitActionClear(b: Round): void {
  for (let i = 0; i < 240 && b.me.action; i++) stepRound(b, idle());
  assert.equal(b.me.action, null);
}

function withoutGrant(id: string, drops: readonly string[]): FighterRegistry {
  const base = FIGHTERS.descriptor('grandma');
  const descriptor: FighterDescriptor = { ...base, id, grants: base.grants.filter(grant => !drops.includes(grant)) };
  return defineFighterRegistry([FIGHTERS.descriptor('boxer'), descriptor]);
}

interface AiFixture { state: Fight; session: FightSession; grandma: Fighter; target: Fighter; seat: Seat }
function grandmaFight(seat: Seat, gap: number, options: { difficulty?: Difficulty; registry?: FighterRegistry; id?: string; onLeft?: boolean; casterX?: number; training?: boolean } = {}): AiFixture {
  const difficulty = options.difficulty ?? 'street';
  const registry = options.registry ?? FIGHTERS;
  const id = options.id ?? 'grandma';
  const match: MatchConfig = seat === 'p1'
    ? { p1: id, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
    : { p1: 'boxer', p2: id, controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState(difficulty, options.training === true, match, registry);
  if (options.training) state.training.dummy = 'cpu';
  state.phase = 'fighting'; state.countdown = 0;
  const grandma = state[seat === 'p1' ? 'player' : 'worker'];
  const target = state[seat === 'p1' ? 'worker' : 'player'];
  const onLeft = options.onLeft ?? true;
  grandma.x = options.casterX ?? (onLeft ? 400 : 1000);
  target.x = grandma.x + (onLeft ? gap : -gap);
  grandma.facing = onLeft ? 1 : -1; target.facing = -grandma.facing as 1 | -1;
  const session = new FightSession(difficulty, options.training === true, state, undefined, undefined, registry);
  return { state, session, grandma, target, seat };
}
function targetInputToward(grandma: Fighter, target: Fighter): FightInput {
  const towardRight = grandma.x > target.x;
  return frame({ right: towardRight, left: !towardRight });
}
function targetInputAway(grandma: Fighter, target: Fighter): FightInput {
  const awayRight = target.x > grandma.x;
  return frame({ right: awayRight, left: !awayRight });
}
function aiStep(f: AiFixture, targetInput: FightInput): FightEvent[] {
  if (f.seat === 'p2') f.session.stepFrame(targetInput);
  else f.session.stepRound({ p1: idleFightInput(), p2: targetInput });
  return [...(f.state.events as FightEvent[])];
}
/** One real walking step with Grandma stunned establishes the observed advancing read for the next policy step. */
function primeAdvancing(f: AiFixture, targetInput: FightInput): void {
  f.grandma.stun = 0.2;
  aiStep(f, targetInput);
  f.grandma.stun = 0;
}
/** Starts a real Boxer whiff at range and runs Grandma stunned until the target is genuinely in recovery. */
function primeWhiff(f: AiFixture, gap: number): void {
  f.grandma.stun = 1;
  f.target.x = f.grandma.x + f.grandma.facing * gap;
  f.target.facing = -f.grandma.facing as 1 | -1;
  aiStep(f, frame({}, [press('heavy')]));
  let guard = 0;
  while (guard++ < 160 && f.target.action
    && f.target.action.time <= moves[f.target.action.kind].windup + moves[f.target.action.kind].active + 1e-9) {
    f.grandma.stun = 1;
    aiStep(f, idle());
  }
  assert.ok(f.target.action, 'the staged whiff is live in recovery');
  assert.ok(f.target.action!.time > moves[f.target.action!.kind].windup + moves[f.target.action!.kind].active + 1e-9);
  f.grandma.stun = 0;
}
function cpuKinds(seat: Seat, options: { gap: number; difficulty?: Difficulty; registry?: FighterRegistry; id?: string; away?: boolean; guard?: boolean; crouch?: boolean; walking?: 'toward' | 'away' | 'idle'; specialPause?: number }): Set<string> {
  const f = grandmaFight(seat, options.gap, { difficulty: options.difficulty ?? 'street', registry: options.registry, id: options.id });
  const kinds = new Set<string>();
  if (options.away) setUmbrellaAvailability(f.state, seat, 'away');
  if (options.specialPause !== undefined) f.state.grandma[seat].specialPause = options.specialPause;
  const baseInput = options.walking === 'away' ? targetInputAway(f.grandma, f.target) : options.walking === 'idle' ? idle() : targetInputToward(f.grandma, f.target);
  const targetInput = options.guard ? frame({ ...baseInput.held, block: true }) : options.crouch ? frame({ ...baseInput.held, down: true }) : baseInput;
  if (options.walking === 'idle') f.target.walk = null;
  f.state.grandma[seat].seed = 0; f.state.grandma[seat].rngState = 0;
  for (let i = 0; i < 60; i++) {
    if (!f.grandma.action) {
      f.target.x = f.grandma.x + f.grandma.facing * options.gap;
      f.target.facing = -f.grandma.facing as 1 | -1;
    }
    aiStep(f, targetInput);
    if (f.grandma.action) kinds.add(f.grandma.action.kind);
    f.grandma.hp = f.grandma.maxHp; f.target.hp = f.target.maxHp;
  }
  f.session.dispose();
  return kinds;
}

test('Umbrella Poke joins the catalog, Grandma grant and policy with the shared umbrella contract and calibrated tip geometry', () => {
  assert.equal((ATTACK_IDS as readonly string[]).includes('grandmaUmbrellaPoke'), true);
  assert.deepEqual(GRANDMA_ATTACK_IDS, ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaLowTumble', 'grandmaTrolleyWrap', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang']);
  assert.deepEqual(fighterAttackGrants('grandma'), ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang']);
  assert.equal(FIGHTERS.descriptor('grandma').art.poses, GRANDMA_POSE_REGISTRATION);
  assert.equal(RULES_IDENTITY_VERSION, 183);
  assert.deepEqual(meleeRoute('grandmaUmbrellaPoke'), { stance: 'standing', entry: 'standalone', transition: 'hold' });
  assert.equal(RANGED_ATTACK_IDS.includes('grandmaUmbrellaPoke'), false, 'tip strike is melee, not a projectile');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('grandmaUmbrellaPoke')), false);
  assert.ok((GRANDMA_ATTACKS as readonly string[]).includes('grandmaUmbrellaPoke'));
  assert.deepEqual(policyPaths('grandma', 'p1'), GRANDMA_POLICY_PATHS);
  assert.ok(GRANDMA_POLICY_PATHS.some(path => path.length === 1 && path[0] === 'grandmaUmbrellaPoke'));
  assert.ok(UMBRELLA_ACTION_IDS.includes('grandmaUmbrellaPoke'));
  assert.equal(isUmbrellaAction('grandmaUmbrellaPoke'), true);
  assert.ok(fighterSpriteCategories('grandma').includes('grandmaUmbrellaPoke'));
  assert.ok(fighterSpriteCategories('grandma').includes('umbrellaClosed'));
  assert.equal(UMBRELLA_PROPS.closed.set, 'umbrellaClosed');
  assert.equal(UMBRELLA_PROPS.open.set, 'umbrellaOpen');
  assert.equal(poseLimit('grandmaUmbrellaPoke'), 2);
  const move = moves.grandmaUmbrellaPoke;
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'windup', 'active', 'settle', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.pose), [0, 1, 2, 1, 0]);
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.16, 0.08, 0.09, 0.10, 0.13]);
  assert.ok(Math.abs(move.windup - 0.24) < 1e-9 && Math.abs(move.active - 0.09) < 1e-9 && Math.abs(move.recovery - 0.23) < 1e-9);
  assert.equal(move.damage, 15); assert.equal(move.level, 'mid'); assert.equal(move.push, 60); assert.equal(move.guardPush, 28);
  assert.equal(move.hitstun, 0.46); assert.deepEqual(move.stop, [0.055, 0.085]); assert.equal(move.reaction, 'heavy'); assert.equal(move.lift, 0);
  assert.deepEqual(move.advance, [0, 34.483, 43.103, 43.103, 43.103].map(value => value * GRANDMA_SCALE));
  assert.ok(move.windup < moves.grandmaUmbrellaPop.windup && move.active < moves.grandmaUmbrellaPop.active, 'distinct faster timing from opening the canopy');
  assert.equal(strikeAt('grandmaUmbrellaPoke', move.windup - 0.001), -1);
  assert.equal(strikeAt('grandmaUmbrellaPoke', move.windup), 0);
  assert.equal(strikeAt('grandmaUmbrellaPoke', move.windup + move.active + 0.001), -1);
  const active = move.cels.find(cel => cel.phase === 'active')!;
  assert.equal(active.hit.length, 1, 'one tip-only contact zone');
  const zone = active.hit[0]!;
  assert.ok(zone.left > 0 && zone.left < zone.right && zone.top > zone.bottom);
  const popZone = moves.grandmaUmbrellaPop.cels.find(cel => cel.phase === 'active')!.hit[0]!;
  assert.ok(zone.right > popZone.right, 'tip reaches beyond the short canopy pulse');
  assert.ok(zone.right - zone.left < popZone.right - popZone.left, 'the tip-only zone is narrower than the canopy pulse');
  const reach = grandmaReaches({ moves } as unknown as Parameters<typeof grandmaReaches>[0]);
  assert.ok(reach.umbrellaPoke > reach.umbrellaPop && reach.umbrellaPoke > GRANDMA_POKE_MAX_GAP, 'tip reach covers the CPU corridor');
  assert.ok(GRANDMA_POKE_MIN_GAP < GRANDMA_POKE_MAX_GAP);
  for (const kind of GRANDMA_ATTACK_IDS.filter(id => id !== 'grandmaUmbrellaPoke')) {
    assert.ok(GRANDMA_ATTACK_IDS.includes(kind) && fighterAttackGrants('grandma').includes(kind), `${kind} stays granted`);
  }
  const gate = new AbilityGate();
  const s = createFightState('street', false, { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  assert.equal(umbrellaReady(s, 'p1'), true);
  assert.equal(gate.allows(s, 'p1', 'grandmaUmbrellaPoke'), true);
  setUmbrellaAvailability(s, 'p1', 'away');
  assert.equal(gate.allows(s, 'p1', 'grandmaUmbrellaPoke'), false, 'the shared umbrella slot refuses Poke while away');
  assert.equal(gate.request(s, 'p1', 'grandmaUmbrellaPoke', () => { throw new Error('must not activate'); }), false);
  assert.equal(s.umbrella.slots.player.availability, 'away', 'a refused request leaves the slot untouched');
  resetUmbrellaState(s);
  assert.equal(gate.allows(s, 'p1', 'grandmaUmbrellaPoke'), true);
  assert.deepEqual(UMBRELLA_POKE_TRACK.map(entry => [entry.prop, entry.rotation, entry.bloom]), [
    ['closed', 17, 1], ['closed', 7, 1], ['closed', 0, 1], ['closed', 4, 1], ['closed', 30, 1],
  ]);
  assert.equal(UMBRELLA_POKE_TRACK.length, move.cels.length);
  assert.deepEqual(UMBRELLA_POKE_POSE_GRIPS, [[398, 335], [553, 214], [748, 202]]);
});

test('the three pinned drawings, shared closed prop and ledger exact-check the runtime art and #1134 calibrated envelopes', () => {
  assert.deepEqual(characterRecords.map(entry => entry.index), [0, 1, 2]);
  assert.deepEqual(characterRecords.map(entry => entry.pose), ['umb-ready', 'umb-press', 'umb-thrust']);
  for (const entry of characterRecords) {
    const pinned = registration.frames[entry.pose]!;
    assert.equal(entry.source_revision, SOURCE_REVISION);
    assert.equal(entry.rgba_matches_source, true);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(sha256(source), entry.source_sha256, `${entry.pose}: source hash`);
    assert.equal(entry.source_sha256, pinnedSums.get(`poses/${entry.pose}.png`), `${entry.pose}: SHA256SUMS`);
    assert.deepEqual(entry.registration, { width: entry.registration.width, height: entry.registration.height, anchorX: pinned.anchor[0], anchorY: pinned.anchor[1], scale: pinned.scale });
    assert.deepEqual(entry.sockets?.grip, pinned.sockets.grip);
    assert.deepEqual(entry.sockets?.leadSole, pinned.sockets.leadSole);
    assert.ok(Math.abs(entry.sole_above_anchor ?? 99) <= 8.0, `${entry.pose}: planted boots on the ground line`);
    const bytes = readFileSync(new URL(`../../${entry.runtime}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP');
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L');
    assert.equal(sha256(bytes), entry.runtime_sha256);
    assert.deepEqual(MANIFEST.grandmaUmbrellaPoke![entry.index], entry.registration);
    assert.deepEqual(combatData.geometry.grandmaUmbrellaPoke[entry.index], scaleBoxes(entry.hurt!), `${entry.pose}: calibrated hurt`);
    assert.equal(registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaUmbrellaPoke', entry.index).frame, entry.index);
  }
  // Reused ready and press drawings equal the shipped Umbrella Pop registration; the thrust drawing is its own.
  assert.deepEqual(MANIFEST.grandmaUmbrellaPoke![0], MANIFEST.grandmaUmbrellaPop![0]);
  assert.deepEqual(MANIFEST.grandmaUmbrellaPoke![1], MANIFEST.grandmaUmbrellaPop![1]);
  assert.notDeepEqual(MANIFEST.grandmaUmbrellaPoke![2], MANIFEST.grandmaUmbrellaPop![1]);
  assert.equal('umbrellaClosed' in GRANDMA_POSE_REGISTRATION.clips, false);
  assert.equal(staging.source_revision, SOURCE_REVISION);
  assert.equal(staging.calibration.factor, 1.35);
  assert.equal(staging.calibration.previewCamera, 0.58);
  assert.equal(staging.gif.game_speed_sha256, pinnedSums.get('gifs/umbrella-poke.gif'));
  assert.equal(staging.gif.left_sha256, pinnedSums.get('gifs/umbrella-poke-left.gif'));
  assert.equal(staging.gif.frame_review_sha256, pinnedSums.get('audit/umbrella-poke.jpg'));
  assert.deepEqual(staging.propTrack, UMBRELLA_POKE_TRACK);
  assert.deepEqual(staging.clips.grandmaUmbrellaPoke.poses, ['umb-ready', 'umb-press', 'umb-thrust']);
  // The hit zone is the measured tip of the shared calibrated closed umbrella; the shaft stays outside.
  const tip = staging.tip;
  assert.ok(Math.abs(tip.tipRaw[0] - 374.725) < 1e-3 && Math.abs(tip.tipRaw[1] - 218.557) < 1e-3);
  assert.ok(tip.tipRaw[0] > tip.gripRaw[0] + 150 && tip.closedLengthRaw > 180, 'closed umbrella keeps its calibrated length');
  assert.ok(staging.hit.zone.left < tip.tipRaw[0] && tip.tipRaw[0] < staging.hit.zone.right);
  assert.ok(staging.hit.zone.bottom < tip.tipRaw[1] && tip.tipRaw[1] < staging.hit.zone.top);
  assert.ok(staging.hit.zone.left > tip.gripRaw[0] + 100, 'the shaft is excluded from the tip-only strike');
  assert.deepEqual(staging.advance.raw, [0, 34.483, 43.103, 43.103, 43.103]);
  assert.deepEqual(staging.timing, { windup: 0.24, active: 0.09, recovery: 0.23, total: 0.56 });
  // Shared closed prop registration stays the single #1139 prop frame.
  assert.equal(MANIFEST.umbrellaClosed!.length, 1);
  const prop = registration.props['umb-closed']!;
  assert.equal(MANIFEST.umbrellaClosed![0]!.anchorX, prop.sockets.grip[0]);
  assert.equal(MANIFEST.umbrellaClosed![0]!.anchorY, prop.sockets.grip[1]);
});

test('the shared closed prop follows the five Poke cels around the fixed pose grip and resets on interruption', () => {
  const start = branch('p1', 520);
  assert.equal(umbrellaPropForFighter(start.me, moves), null);
  playChord(start);
  assert.equal(start.me.action?.kind, 'grandmaUmbrellaPoke');
  const seen: Array<{ prop: string; rotation: number; bloom: number; pose: number; clip: string }> = [];
  let lastPose = -1, lastRotation = NaN;
  while (start.me.action) {
    const view = umbrellaPropForFighter(start.me, moves);
    assert.ok(view, 'closed umbrella draws during every live cel');
    if (view.pose !== lastPose || view.rotation !== lastRotation) {
      seen.push({ prop: view.prop, rotation: view.rotation, bloom: view.bloom, pose: view.pose, clip: view.clip });
      lastPose = view.pose; lastRotation = view.rotation;
    }
    stepRound(start, idle());
  }
  assert.ok(seen.every(entry => entry.prop === 'closed' && entry.bloom === 1 && entry.clip === 'grandmaUmbrellaPoke'));
  assert.deepEqual(seen.map(entry => entry.rotation), UMBRELLA_POKE_TRACK.map(entry => entry.rotation));
  assert.deepEqual([...new Set(seen.map(entry => entry.pose))], [0, 1, 2]);
  assert.equal(umbrellaPropForFighter(start.me, moves), null);
  assert.equal(start.s.umbrella.slots.player.availability, 'held', 'Poke keeps the owned umbrella in hand');
  assert.equal(start.other.hp, start.other.maxHp - 15);
  start.round.dispose();

  // Fixed grip socket and mirrored planted lead boot in both facings on the active thrust cel.
  const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;
  for (const onLeft of [true, false]) {
    const b = branch('p1', 520, { onLeft });
    playChord(b);
    assert.equal(b.me.action?.kind, 'grandmaUmbrellaPoke');
    while (b.me.action && b.me.action.time < moves.grandmaUmbrellaPoke.windup) stepRound(b, idle());
    assert.equal(b.me.action?.kind, 'grandmaUmbrellaPoke');
    const view = umbrellaPropForFighter(b.me, moves)!;
    assert.equal(view.pose, 2);
    const draw = fighterSprites(b.me, false, manifest, b.s.time, b.s.ending, false, false, undefined, undefined, moves, 'grandma', FIGHTERS)[0]!;
    const ground = combatData.arena.ground - b.me.y;
    const anchored = apply(spriteMatrix(draw), draw.frame.anchorX, draw.frame.anchorY);
    assert.ok(Math.abs(anchored[1] - ground) <= 1e-6, `${onLeft ? 'right' : 'left'}: registered thrust anchor stays on the floor`);
    const thrustHurt = combatData.geometry.grandmaUmbrellaPoke[2]!;
    assert.equal(Math.min(...thrustHurt.map(box => box.bottom)), 0, 'planted boot bottom stays on the ground line in both facings');
    // Wrist stays on the handle: the shared prop frame's grip socket equals the registered prop anchor.
    const propGrip = manifest[UMBRELLA_PROPS[view.prop].set][0]!;
    assert.deepEqual([propGrip.anchorX, propGrip.anchorY], UMBRELLA_PROPS[view.prop].sockets.grip ?? [propGrip.anchorX, propGrip.anchorY]);
    while (b.me.action) stepRound(b, idle());
    assert.equal(b.me.action, null);
    b.round.dispose();
  }

  // Interruption in startup clears action and prop, leaves slot held, and a fresh chord works.
  const interrupted = branch('p1', 160);
  playChord(interrupted);
  assert.equal(interrupted.me.action?.kind, 'grandmaUmbrellaPoke');
  assert.ok(umbrellaPropForFighter(interrupted.me, moves));
  const hp0 = interrupted.me.hp;
  let interruptedByHit = false;
  for (let i = 0; i < 20 && !interruptedByHit; i++) {
    const events = stepRound(interrupted, idle(), frame({}, [press('light')]));
    interruptedByHit = events.some(event => event.type === 'hit' && event.attack === 'jab' && event.target === 'player');
  }
  assert.equal(interruptedByHit, true, 'Boxer jab interrupts the Poke startup');
  assert.equal(interrupted.me.action, null);
  assert.equal(umbrellaPropForFighter(interrupted.me, moves), null);
  assert.equal(interrupted.s.umbrella.slots.player.availability, 'held');
  assert.ok(interrupted.me.hp < hp0);
  assert.equal(interrupted.other.hp, interrupted.other.maxHp, 'interrupted Poke never lands');
  for (let i = 0; i < 240 && (interrupted.me.reaction || interrupted.me.stun > 0); i++) stepRound(interrupted, idle());
  interrupted.other.x = interrupted.me.x + 520;
  playChord(interrupted);
  assert.equal(interrupted.me.action?.kind, 'grandmaUmbrellaPoke', 'fresh chord starts after interruption');
  interrupted.round.dispose();
});

test('the Back → Forward + Lead Kick chord starts once on both seats and facings while plain and existing special routes keep priority', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      for (const forwardHeldAtPress of [false, true]) {
        const b = branch(seat, 520, { onLeft });
        playChord(b, { forwardHeldAtPress });
        assert.equal(b.me.action?.kind, 'grandmaUmbrellaPoke', `${seat} ${onLeft ? 'right' : 'left'} held=${forwardHeldAtPress}: Back → Forward + Lead Kick starts`);
        assert.equal(b.me.action?.exec, 1);
        assert.equal(b.me.crouch, false);
        b.round.dispose();
      }
    }
  }
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 520);
    const facing = b.me.facing;
    const forward = facing === 1 ? 'right' : 'left', back = facing === 1 ? 'left' : 'right';
    // Plain Lead Kick keeps the standing scuff.
    stepRound(b, frame({}, [press('leadKick')]));
    assert.equal(b.me.action?.kind, 'grandmaScuff', `${seat}: plain Lead Kick keeps the scuff`);
    waitActionClear(b);
    // Down + Lead Kick keeps the crouching low nudge priority.
    stepRound(b, frame({ down: true }, [dirEvent({ [forward]: true })]));
    stepRound(b, frame({ down: true }, [dirEvent({})]));
    stepRound(b, frame({ down: true }, [dirEvent({ [back]: true })]));
    stepRound(b, frame({ down: true }, [dirEvent({})]));
    stepRound(b, frame({ down: true }, [press('leadKick')]));
    assert.equal(b.me.action?.kind, 'grandmaLowNudge', `${seat}: Down + Lead Kick keeps low nudge`);
    waitActionClear(b);
    // Forward → Forward + Lead Kick keeps Trolley Ride.
    stepRound(b, frame({}, [dirEvent({ [forward]: true })]));
    stepRound(b, frame({}, [dirEvent({})]));
    stepRound(b, frame({}, [dirEvent({ [forward]: true })]));
    stepRound(b, frame({}, [dirEvent({})]));
    stepRound(b, frame({}, [press('leadKick')]));
    assert.equal(b.me.action?.kind, 'grandmaTrolleyRide', `${seat}: Forward → Forward + Lead Kick keeps Trolley Ride`);
    waitActionClear(b);
    // Plain Light keeps the palms.
    stepRound(b, frame({}, [press('light')]));
    assert.ok(['grandmaNearPalm', 'grandmaFarPalm'].includes(b.me.action?.kind ?? ''), `${seat}: plain Light keeps the palms`);
    waitActionClear(b);
    const check = (steps: Array<Partial<ReturnType<typeof directionFrame>>>, button: PressButton, expected: string): void => {
      const c = branch(seat, 520);
      for (const held of steps) {
        stepRound(c, frame({}, [dirEvent(held)]));
        stepRound(c, frame({}, [dirEvent({})]));
      }
      stepRound(c, frame({}, [press(button)]));
      assert.equal(c.me.action?.kind, expected, `${seat}: expected ${expected}`);
      c.round.dispose();
    };
    check([{ [forward]: true }, { [back]: true }], 'light', 'grandmaUmbrellaPop');
    check([{ [forward]: true }, { [back]: true }], 'heavy', 'grandmaStoolBackflip');
    check([{ [forward]: true }, { [back]: true }], 'rearKick', 'grandmaUmbrellaFlight');
    check([{ [back]: true }, { [forward]: true }], 'light', 'grandmaTicket');
    check([{ [back]: true }, { [forward]: true }], 'heavy', 'grandmaTrolleyWrap');
    check([{ [forward]: true }, { [forward]: true }], 'heavy', 'grandmaQueue');
    check([{ [forward]: true }, { [forward]: true }], 'light', 'grandmaLowTumble');
    check([{ [back]: true }, { [forward]: true }], 'leadKick', 'grandmaUmbrellaPoke');
    b.round.dispose();
  }
  // Denied chord states refuse without spending stamps or starting the special.
  for (const seat of ['p1', 'p2'] as const) {
    const facing = seat === 'p1' ? 1 : -1, back = facing === 1 ? 'left' : 'right', forward = facing === 1 ? 'right' : 'left';
    const withHeld = (held: Partial<ReturnType<typeof directionFrame>>, events: InputEvent[] = [press('leadKick')]): void => {
      const d = branch(seat, 520);
      for (const sample of [
        frame({}, [dirEvent({ [back]: true })]), frame({}, [dirEvent({})]),
        frame({}, [dirEvent({ [forward]: true })]), frame({}, [dirEvent({})]),
        frame(held, events),
      ]) stepRound(d, sample);
      assert.notEqual(d.me.action?.kind, 'grandmaUmbrellaPoke', `${seat}: held state refuses Poke`);
      d.round.dispose();
    };
    withHeld({ block: true });
    withHeld({ down: true });
    withHeld({ up: true });
    withHeld({ [back]: true });
    withHeld({ [forward]: true, [back]: true });
    const stale = branch(seat, 520);
    stepRound(stale, frame({}, [dirEvent({ [back]: true })]));
    stepRound(stale, frame({}, [dirEvent({})]));
    for (let i = 0; i < 45; i++) stepRound(stale, idle());
    stepRound(stale, frame({}, [dirEvent({ [forward]: true })]));
    stepRound(stale, frame({}, [dirEvent({})]));
    stepRound(stale, frame({}, [press('leadKick')]));
    assert.notEqual(stale.me.action?.kind, 'grandmaUmbrellaPoke', `${seat}: stale history refuses Poke`);
    stale.round.dispose();
    const air = branch(seat, 520);
    air.me.y = 120;
    assert.equal(new AbilityGate().allows(air.s, seat, 'grandmaUmbrellaPoke'), false, `${seat}: airborne refuses Poke`);
    air.round.dispose();
    const missing = branch(seat, 520, { registry: withoutGrant('grandma-no-poke', ['grandmaUmbrellaPoke']), grandmaId: 'grandma-no-poke' });
    playChord(missing);
    assert.notEqual(missing.me.action?.kind, 'grandmaUmbrellaPoke', `${seat}: missing grant refuses Poke`);
    missing.round.dispose();
    const away = branch(seat, 520);
    setUmbrellaAvailability(away.s, seat, 'away');
    playChord(away);
    assert.notEqual(away.me.action?.kind, 'grandmaUmbrellaPoke', `${seat}: away umbrella refuses Poke`);
    resetUmbrellaState(away.s);
    playChord(away);
    assert.equal(away.me.action?.kind, 'grandmaUmbrellaPoke', `${seat}: reset umbrella slot allows the chord`);
    away.round.dispose();
  }
});

test('the tip-only mid thrust hits once at medium range, misses shaft-only overlap and far whiffs, and guards pay less push', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      for (const gap of [480, 560, 600]) {
        const clean = branch(seat, gap, { onLeft });
        const facing = clean.me.facing;
        playChord(clean);
        assert.equal(clean.me.action?.kind, 'grandmaUmbrellaPoke');
        const hp0 = clean.other.hp, x0 = clean.other.x, startX = clean.me.x;
        let hits = 0, blocks = 0, maxContacts = 0, maxAdvance = 0;
        const strikeIds = new Set<number>();
        for (let i = 0; i < 120 && clean.me.action; i++) {
          maxAdvance = Math.max(maxAdvance, (clean.me.x - startX) * facing);
          for (const event of stepRound(clean, idle())) {
            if (event.type === 'hit' && event.attack === 'grandmaUmbrellaPoke') { hits++; strikeIds.add(event.strike ?? 0); }
            if (event.type === 'block' && event.attack === 'grandmaUmbrellaPoke') blocks++;
          }
          maxContacts = Math.max(maxContacts, clean.me.action?.contacts?.length ?? 0);
        }
        assert.equal(hits, 1, `${seat} ${onLeft} gap ${gap}: clean tip lands once`);
        assert.equal(blocks, 0);
        assert.equal(maxContacts, 1);
        assert.deepEqual([...strikeIds], [0]);
        assert.equal(clean.other.hp, hp0 - 15);
        assert.equal(clean.other.reaction, 'heavy');
        assert.equal(clean.other.y, 0);
        assert.ok(Math.abs(maxAdvance - moves.grandmaUmbrellaPoke.advance![2]!) < 4, `root steps in by the declared advance (${maxAdvance.toFixed(1)})`);
        const push = (clean.other.x - x0) * facing;
        assert.ok(push > 20, `clean push visible (${push.toFixed(1)})`);
        for (let i = 0; i < 180 && (clean.other.reaction || clean.other.stun > 0); i++) stepRound(clean, idle());
        assert.equal(clean.other.reaction, null, 'ordinary finite recovery returns control');
        clean.round.dispose();
      }
      const guarded = branch(seat, 520, { onLeft, guard: true });
      const facing = guarded.me.facing;
      playChord(guarded);
      const gx0 = guarded.other.x, gh0 = guarded.other.hp;
      let blockEvents = 0;
      for (let i = 0; i < 120 && guarded.me.action; i++) {
        const events = stepRound(guarded, idle(), frame({ block: true }));
        blockEvents += events.filter(event => event.type === 'block' && event.attack === 'grandmaUmbrellaPoke').length;
      }
      assert.equal(blockEvents, 1, `${seat} ${onLeft}: guard blocks the mid tip once`);
      assert.equal(guarded.other.hp, gh0, 'blocked tip deals no health damage');
      assert.ok(guarded.other.guard < 100, 'block pays the ordinary guard cost');
      const guardPush = (guarded.other.x - gx0) * facing;
      assert.ok(guardPush > 5, `guard push visible (${guardPush.toFixed(1)})`);
      assert.ok(guardPush < 60, 'guard push stays smaller than clean push');
      guarded.round.dispose();
    }
  }
  // Close shaft-only overlap: the target sits on the drawn shaft but outside the tip-only box.
  for (const gap of [320, 360, 400, 420]) {
    const b = branch('p1', gap);
    const hp0 = b.other.hp, x0 = b.other.x;
    playChord(b);
    assert.equal(b.me.action?.kind, 'grandmaUmbrellaPoke');
    let hits = 0;
    for (let i = 0; i < 120 && b.me.action; i++) hits += stepRound(b, idle()).filter(event => event.type === 'hit' && event.attack === 'grandmaUmbrellaPoke').length;
    assert.equal(hits, 0, `shaft-only overlap at gap ${gap} misses`);
    assert.equal(b.other.hp, hp0);
    assert.equal(b.other.x, x0);
    b.round.dispose();
  }
  // Far whiff and airborne target outside the tip band.
  for (const gap of [680, 760, 900]) {
    const far = branch('p1', gap);
    const hp0 = far.other.hp, x0 = far.other.x;
    playChord(far);
    let hits = 0, frames = 0;
    for (let i = 0; i < 120 && far.me.action; i++) {
      frames++;
      hits += stepRound(far, idle()).filter(event => event.type === 'hit' && event.attack === 'grandmaUmbrellaPoke').length;
    }
    assert.equal(hits, 0, `far whiff at gap ${gap}`);
    assert.equal(far.other.hp, hp0);
    assert.equal(far.other.x, x0);
    assert.ok(frames >= 55, 'whiff still plays the full finite thrust and retract recovery');
    far.round.dispose();
  }
  // Pre-contact interruption by the opponent.
  const interrupt = branch('p1', 160);
  const hpOther = interrupt.other.hp, hpMe = interrupt.me.hp;
  playChord(interrupt);
  assert.equal(interrupt.me.action?.kind, 'grandmaUmbrellaPoke');
  assert.equal(interrupt.me.action?.contacts, undefined, 'no contact before the active cel');
  let hitByFoe = false;
  for (let i = 0; i < 30 && !hitByFoe; i++) {
    hitByFoe = stepRound(interrupt, idle(), frame({}, [press('light')])).some(event => event.type === 'hit' && event.target === 'player');
  }
  assert.equal(hitByFoe, true, 'pre-contact interruption lands on Grandma startup');
  assert.equal(interrupt.me.action, null);
  assert.equal(interrupt.other.hp, hpOther);
  assert.equal(interrupt.me.hp < hpMe, true);
  interrupt.round.dispose();

  // The calibrated tip box does not overlap a close shaft-only body, does overlap a medium target, and misses far.
  const tipZone = moves.grandmaUmbrellaPoke.cels.find(cel => cel.phase === 'active')!.hit[0]!;
  const ctx = branch('p1', 520);
  const activeRootOffset = moves.grandmaUmbrellaPoke.advance![2]!;
  const tipAtActive: Box = { left: ctx.me.x + activeRootOffset + tipZone.left, right: ctx.me.x + activeRootOffset + tipZone.right, bottom: tipZone.bottom, top: tipZone.top };
  const overlapsAt = (gap: number): boolean => {
    ctx.other.x = ctx.me.x + gap;
    return fighterGeometry(ctx.other, false, moves, 'boxer', FIGHTERS).hurt.some(box => overlaps(tipAtActive, box));
  };
  assert.equal(overlapsAt(320), false, 'shaft-only close target is outside the tip zone');
  assert.equal(overlapsAt(520), true, 'medium-range target meets the tip zone');
  assert.equal(overlapsAt(760), false, 'far target stays outside the tip zone');
  ctx.round.dispose();
});

function blockedKicks(f: AiFixture, count = 2): void {
  for (let exec = 1; exec <= count; exec++) readContact(f.state, f.seat, 'rearKick', exec, false, true);
  f.state.actionSeq = count;
  f.target.action = { kind: 'rearKick', time: .23, connected: true, result: 'block', exec: count, contacts: [0] };
}

test('Street Grandma punishes a repeated blocked rear kick with the normal tip, startup and cooldown', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const gap of [GRANDMA_POKE_MIN_GAP - 1, GRANDMA_POKE_MIN_GAP, 500, GRANDMA_POKE_MAX_GAP, GRANDMA_POKE_MAX_GAP + 1]) {
      const f = grandmaFight(seat, gap, { onLeft: seat === 'p1' });
      blockedKicks(f);
      aiStep(f, idle());
      const inBand = gap >= GRANDMA_POKE_MIN_GAP && gap <= GRANDMA_POKE_MAX_GAP;
      assert.equal(f.grandma.action?.kind === 'grandmaUmbrellaPoke', inBand, seat + ' at ' + gap);
      if (gap === 500) {
        assert.equal(f.grandma.action?.time, 0);
        const events: FightEvent[] = [];
        for (let tick = 0; tick < 100; tick++) events.push(...aiStep(f, idle()));
        const hits = events.filter(e => e.attack === 'grandmaUmbrellaPoke' && e.type === 'hit');
        assert.equal(hits.length, 1);
        assert.equal(hits[0]!.timing, 'punish');
        assert.ok(f.state.grandma[seat].specialPause > 0);
      }
      f.session.dispose();
    }
  }
});

test('the tip reply needs a fresh matching block in recovery and an available umbrella', () => {
  const cases: Record<string, (f: AiFixture) => void> = {
    active: f => { f.target.action!.time = .12; },
    hit: f => { f.target.action!.result = 'hit'; },
    stale: f => { f.target.action!.exec = ++f.state.actionSeq; },
    other: f => { f.target.action!.kind = 'leadKick'; },
    expired: f => { f.state.tactics[f.seat].expires = f.state.time; },
    closed: f => { f.state.tactics[f.seat].replyUntil = f.state.time; },
    blind: f => { f.grandma.blind = .3; },
    away: f => { setUmbrellaAvailability(f.state, f.seat, 'away'); },
    cooldown: f => { f.state.grandma[f.seat].specialPause = 1; },
  };
  for (const seat of ['p1', 'p2'] as const) {
    for (const [label, change] of Object.entries(cases)) {
      const f = grandmaFight(seat, 500);
      blockedKicks(f);
      change(f);
      const x = f.grandma.x;
      aiStep(f, idle());
      assert.notEqual(f.grandma.action?.kind, 'grandmaUmbrellaPoke', seat + ': ' + label);
      if (label === 'cooldown') assert.ok(f.grandma.x < x, 'step back for the next tip');
      f.session.dispose();
    }
    const denied = { registry: withoutGrant('grandma-no-poke', ['grandmaUmbrellaPoke']), id: 'grandma-no-poke' };
    for (const [f, count] of [
      [grandmaFight(seat, 500), 1], [grandmaFight(seat, 500, denied), 2],
      [grandmaFight(seat, 500, { difficulty: 'warmup' }), 4],
    ] as const) {
      blockedKicks(f, count);
      aiStep(f, idle());
      assert.notEqual(f.grandma.action?.kind, 'grandmaUmbrellaPoke');
      f.session.dispose();
    }
  }
});

test('the named production grandma policy starts Poke in its tip band for a step or whiff, keeps readable recovery, and preserves priorities and alternatives', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        // Advancing step inside the tip band.
        const f = grandmaFight(seat, 500, { difficulty, onLeft });
        f.state.grandma[seat].seed = 0; f.state.grandma[seat].rngState = 0;
        const startX = f.grandma.x;
        primeAdvancing(f, targetInputToward(f.grandma, f.target));
        aiStep(f, targetInputToward(f.grandma, f.target));
        assert.equal(f.grandma.action?.kind, 'grandmaUmbrellaPoke', `${difficulty} ${seat} ${onLeft ? 'right' : 'left'}: advancing tip-band step starts Poke`);
        assert.equal(f.grandma.action?.exec, 1);
        assert.equal(f.grandma.action?.time, 0);
        assert.equal(f.grandma.x, startX, 'the action starts at windup before the advance cel');
        assert.ok(moves.grandmaUmbrellaPoke.windup >= 0.2, 'readable tell');
        assert.ok(moves.grandmaUmbrellaPoke.recovery >= 0.2, 'readable miss/recovery window');
        f.session.dispose();

        // Whiff recovery inside the tip band is punished.
        const w = grandmaFight(seat, 500, { difficulty, onLeft });
        w.state.grandma[seat].seed = 0; w.state.grandma[seat].rngState = 0;
        primeWhiff(w, 500);
        aiStep(w, idle());
        assert.equal(w.grandma.action?.kind, 'grandmaUmbrellaPoke', `${difficulty} ${seat} ${onLeft ? 'right' : 'left'}: recovering whiff starts Poke`);
        w.session.dispose();
      }
    }
  }
  // Band boundaries, unavailable umbrella/missing grant/guard/range fall through to legal alternatives.
  const approach = fighterVitals('boxer', FIGHTERS).walkSpeed * STEP_SECONDS;
  for (const seat of ['p1', 'p2'] as const) {
    // Seat p1's CPU acts before the human p2 walk in the same step; seat p2's CPU acts after p1's walk.
    const approachSteps = seat === 'p1' ? 1 : 2;
    for (const [gap, expected] of [[GRANDMA_POKE_MIN_GAP - 0.02, false], [GRANDMA_POKE_MIN_GAP + 0.02, true], [GRANDMA_POKE_MAX_GAP - 0.02, true], [GRANDMA_POKE_MAX_GAP + 0.02, false]] as const) {
      const f = grandmaFight(seat, gap + approach * approachSteps, { difficulty: 'street' });
      f.state.grandma[seat].seed = 0; f.state.grandma[seat].rngState = 0;
      primeAdvancing(f, targetInputToward(f.grandma, f.target));
      aiStep(f, targetInputToward(f.grandma, f.target));
      assert.equal(f.grandma.action?.kind === 'grandmaUmbrellaPoke', expected, `${seat}: tip band boundary at gap ${gap}`);
      f.session.dispose();
    }
    for (const registry of [withoutGrant('grandma-no-poke', ['grandmaUmbrellaPoke'])]) {
      const denied = grandmaFight(seat, 500, { registry, id: 'grandma-no-poke' });
      denied.state.grandma[seat].seed = 0; denied.state.grandma[seat].rngState = 0;
      primeAdvancing(denied, targetInputToward(denied.grandma, denied.target));
      const kinds = new Set<string>();
      for (let i = 0; i < 90; i++) {
        aiStep(denied, targetInputToward(denied.grandma, denied.target));
        if (denied.grandma.action) kinds.add(denied.grandma.action.kind);
        denied.grandma.hp = denied.grandma.maxHp; denied.target.hp = denied.target.maxHp;
      }
      assert.equal(kinds.has('grandmaUmbrellaPoke'), false, `${seat}: missing grant never starts Poke`);
      assert.ok([...kinds].some(kind => (GRANDMA_ATTACKS as readonly string[]).includes(kind)), `${seat}: legal alternatives remain`);
      denied.session.dispose();
    }
    const away = grandmaFight(seat, 500);
    away.state.grandma[seat].seed = 0; away.state.grandma[seat].rngState = 0;
    setUmbrellaAvailability(away.state, seat, 'away');
    primeAdvancing(away, targetInputToward(away.grandma, away.target));
    const awayKinds = new Set<string>();
    for (let i = 0; i < 90; i++) {
      aiStep(away, targetInputToward(away.grandma, away.target));
      if (away.grandma.action) awayKinds.add(away.grandma.action.kind);
      away.grandma.hp = away.grandma.maxHp; away.target.hp = away.target.maxHp;
    }
    assert.equal(awayKinds.has('grandmaUmbrellaPoke'), false, `${seat}: away umbrella refuses Poke`);
    assert.ok([...awayKinds].some(kind => (GRANDMA_ATTACKS as readonly string[]).includes(kind)), `${seat}: alternatives remain while umbrella away`);
    away.session.dispose();
  }
  assert.equal(cpuKinds('p2', { gap: 520, walking: 'idle' }).has('grandmaUmbrellaPoke'), false, 'a stationary idle target is not checked with Poke');
  assert.equal(cpuKinds('p2', { gap: 520, guard: true }).has('grandmaUmbrellaPoke'), false, 'a held guard is not fed Poke');
  assert.equal(cpuKinds('p2', { gap: 900, walking: 'toward' }).has('grandmaUmbrellaPoke'), false, 'out of range advancing target does not trigger Poke');
  assert.equal(cpuKinds('p2', { gap: 520, walking: 'idle', specialPause: 30 }).has('grandmaUmbrellaPoke'), false, 'shared special reuse pause refuses Poke');
  assert.ok(GRANDMA_POKE_MIN_GAP >= 440 && GRANDMA_POKE_MAX_GAP <= 580, 'tip band sits above the short Pop corridor and below the mid Flight band');
  // Clean-contact interval measured through the real human route contains the policy band.
  const cleanGaps: number[] = [];
  for (let gap = 380; gap <= 720; gap += 20) {
    const h = branch('p1', gap);
    playChord(h);
    let landed = false;
    for (let i = 0; i < 100 && h.me.action; i++) landed ||= stepRound(h, idle()).some(event => event.type === 'hit' && event.attack === 'grandmaUmbrellaPoke');
    if (landed) cleanGaps.push(gap);
    h.round.dispose();
  }
  assert.ok(Math.min(...cleanGaps) <= GRANDMA_POKE_MIN_GAP + 1 && GRANDMA_POKE_MAX_GAP <= Math.max(...cleanGaps) + 1, `CPU band [${GRANDMA_POKE_MIN_GAP}, ${GRANDMA_POKE_MAX_GAP}] inside measured clean interval [${Math.min(...cleanGaps)}, ${Math.max(...cleanGaps)}]`);
  // Existing corridor priorities remain: Pop at advancing close, Trolley Wrap stationary, Trolley Ride on exposed whiff at 600.
  const popPriority = grandmaFight('p2', 385, { difficulty: 'street' });
  primeAdvancing(popPriority, targetInputToward(popPriority.grandma, popPriority.target));
  aiStep(popPriority, targetInputToward(popPriority.grandma, popPriority.target));
  assert.equal(popPriority.grandma.action?.kind, 'grandmaUmbrellaPop', 'short Pop keeps its advancing priority');
  popPriority.session.dispose();
  const wrapPriority = grandmaFight('p2', 600, { difficulty: 'street' });
  wrapPriority.state.grandma.p2.seed = 1; wrapPriority.state.grandma.p2.rngState = 1;
  aiStep(wrapPriority, idle());
  assert.equal(wrapPriority.grandma.action?.kind, 'grandmaTrolleyWrap', 'stationary Wrap corridor keeps its priority');
  wrapPriority.session.dispose();
  const ridePriority = grandmaFight('p2', 600, { difficulty: 'street' });
  primeWhiff(ridePriority, 600);
  aiStep(ridePriority, idle());
  assert.equal(ridePriority.grandma.action?.kind, 'grandmaTrolleyRide', 'exposed whiff at 600 keeps Trolley Ride priority');
  ridePriority.session.dispose();
  // A recruited CPU blocks a guarded target once and leaves a usable answer window.
  for (const difficulty of ['warmup', 'street'] as const) {
    const f = grandmaFight('p2', 500, { difficulty });
    f.state.grandma.p2.seed = 0; f.state.grandma.p2.rngState = 0;
    primeAdvancing(f, targetInputToward(f.grandma, f.target));
    aiStep(f, targetInputToward(f.grandma, f.target));
    assert.equal(f.grandma.action?.kind, 'grandmaUmbrellaPoke');
    let blocked = false, answered = false, answerDuringRecovery = false;
    for (let i = 0; i < 110 && !answered; i++) {
      const recovering = f.grandma.action?.kind === 'grandmaUmbrellaPoke' && f.grandma.action.time > moves.grandmaUmbrellaPoke.windup + moves.grandmaUmbrellaPoke.active;
      const sample = !blocked ? frame({ block: true }) : (f.target.stun <= 0 && !f.target.reaction && !f.target.action ? frame({}, [press('rearKick')]) : idle());
      const events = aiStep(f, sample);
      blocked ||= events.some(event => event.type === 'block' && event.attack === 'grandmaUmbrellaPoke');
      const hit = events.some(event => event.type === 'hit' && event.target === 'worker');
      if (hit) { answered = true; answerDuringRecovery = recovering; }
    }
    assert.equal(blocked, true, `${difficulty}: deliberate guard blocks Poke`);
    assert.equal(answered, true, `${difficulty}: player lands a normal answer`);
    assert.ok(answerDuringRecovery || f.state.grandma.p2.specialPause > 0, `${difficulty}: readable recovery/pause interval`);
    assert.ok(grandmaPacing('warmup').specialYield > grandmaPacing('street').specialYield);
    f.session.dispose();
  }
});

test('a live Queue Story player on both difficulties sees the CPU tip answer with a plain answer or legal alternatives when denied', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const stage = stageById('queue');
    assert.deepEqual(stage.encounter, { kind: 'fight', opponent: 'Бабка', character: 'grandma', arena: 'mfc-queue' });
    for (const withPoke of [true, false]) {
      const match: MatchConfig = { p1: 'boxer', p2: 'grandma', controllers: { p1: 'human', p2: 'ai' } };
      const registry = withPoke ? FIGHTERS : withoutGrant('grandma', ['grandmaUmbrellaPoke']);
      const state = createFightState(difficulty, false, match, registry);
      const session = new FightSession(difficulty, false, state, undefined, undefined, registry);
      session.start();
      for (let i = 0; i < 2000 && state.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
      assert.equal(state.match.p2, 'grandma');
      state.player.x = 600; state.player.facing = 1;
      state.worker.x = 1120; state.worker.facing = -1;
      state.grandma.p2.seed = 0; state.grandma.p2.rngState = 0;
      state.grandma.p2.attackPause = 0.03; state.grandma.p2.specialPause = 0.03;
      const kinds = new Set<string>();
      let pokeStarted = false, blocked = false, answered = false;
      for (let tick = 0; tick < 260 && state.phase === 'fighting' && !answered; tick++) {
        const toward = state.worker.x > state.player.x;
        let sample: FightInput;
        if (!withPoke) sample = idle();
        else if (!pokeStarted) sample = frame({ right: toward, left: !toward });
        else if (!blocked) sample = frame({ block: true });
        else if (state.player.stun <= 0 && !state.player.reaction && !state.player.action) sample = frame({}, [press('rearKick')]);
        else sample = idle();
        session.stepFrame(sample);
        const events = state.events as FightEvent[];
        if (state.worker.action) kinds.add(state.worker.action.kind);
        if (state.worker.action?.kind === 'grandmaUmbrellaPoke') pokeStarted = true;
        if (events.some(event => event.type === 'block' && event.attack === 'grandmaUmbrellaPoke')) blocked = true;
        if (events.some(event => event.type === 'hit' && event.target === 'worker')) answered = true;
      }
      if (withPoke) {
        assert.equal(pokeStarted, true, `${difficulty}: live Queue Story CPU starts Poke as the player steps in`);
        assert.equal(blocked, true, `${difficulty}: live player guard blocks the tip`);
        assert.equal(answered, true, `${difficulty}: live player answers in the readable window`);
        assert.ok(moves.grandmaUmbrellaPoke.windup >= 0.2 && moves.grandmaUmbrellaPoke.recovery >= 0.2);
      } else {
        assert.equal(kinds.has('grandmaUmbrellaPoke'), false, `${difficulty}: denied Poke never starts in Story`);
        assert.ok([...kinds].some(kind => (GRANDMA_ATTACKS as readonly string[]).includes(kind)), `${difficulty}: CPU keeps legal alternatives`);
      }
      session.dispose();
    }
  }
});

test('Free Practice, moment snapshots and real replays continue the Poke thrust and keep umbrella availability', () => {
  // Snapshot midway through the startup and active tip contact.
  const match: MatchConfig = { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', true, match, FIGHTERS);
  state.phase = 'fighting'; state.resume = 'fighting'; state.countdown = 0;
  state.player.x = 600; state.player.facing = 1; state.worker.x = 1120; state.worker.facing = -1;
  state.training.dummy = 'idle';
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  for (const sample of chordSteps(1)) session.stepFrame(sample);
  assert.equal(state.player.action?.kind, 'grandmaUmbrellaPoke');
  for (let i = 0; i < 30; i++) session.stepFrame(idleFightInput());
  assert.equal(state.player.action?.kind, 'grandmaUmbrellaPoke');
  assert.ok(umbrellaPropForFighter(state.player, moves));
  const file = serializeTrainingSnapshot(state, { speed: 1, hitboxes: false });
  const parsed = parseTrainingSnapshot(file, { fighters: FIGHTERS });
  assert.deepEqual(parsed.state.umbrella, { slots: { player: { availability: 'held' }, worker: { availability: 'held' } } });
  const restored = restoreTrainingSnapshot(parsed);
  const reference = copyTraining(state);
  for (let i = 0; i < 120; i++) {
    sessionOf(reference).stepFrame(idleFightInput());
    sessionOf(restored).stepFrame(idleFightInput());
    assert.deepEqual(umbrellaPropForFighter(restored.player, moves), umbrellaPropForFighter(reference.player, moves), `prop restore ${i}`);
    assert.deepEqual(restored, reference, `snapshot restore ${i}`);
  }
  assert.equal(restored.worker.hp, reference.worker.hp);
  assert.ok(restored.player.action === null);
  // Availability survives the snapshot codec, and legacy files default held.
  setUmbrellaAvailability(state, 'p1', 'away');
  state.player.action = null; state.player.reaction = null; state.player.stun = 0;
  const awayFile = serializeTrainingSnapshot(state, { speed: 1, hitboxes: false });
  const awayParsed = parseTrainingSnapshot(awayFile, { fighters: FIGHTERS });
  assert.equal(awayParsed.state.umbrella!.slots.player.availability, 'away');
  const json = JSON.parse(file) as { state: { umbrella?: unknown } };
  delete json.state.umbrella;
  const legacy = parseTrainingSnapshot(JSON.stringify(json), { fighters: FIGHTERS });
  assert.deepEqual(legacy.state.umbrella, { slots: { player: { availability: 'held' }, worker: { availability: 'held' } } });
  session.dispose();

  // Free Practice moment copy round-trips mid-thrust.
  const practice = prepareFreePractice({ player: 'grandma', dummy: 'boxer' }, 'idle');
  const practiceSession = sessionOf(practice);
  practice.player.x = 600; practice.player.facing = 1; practice.worker.x = 1120; practice.worker.facing = -1;
  practiceSession.stepFrame(frame());
  for (const sample of chordSteps(1)) practiceSession.stepFrame(sample);
  assert.equal(practice.player.action?.kind, 'grandmaUmbrellaPoke');
  for (let i = 0; i < 15; i++) practiceSession.stepFrame(idleFightInput());
  const moment = copyTraining(practice);
  const momentFile = serializeTrainingSnapshot(practice, { speed: 1, hitboxes: false });
  const restoredPractice = restoreTrainingSnapshot(parseTrainingSnapshot(momentFile, { fighters: FIGHTERS }));
  const hp0 = practice.worker.hp;
  for (let i = 0; i < 120; i++) {
    sessionOf(moment).stepFrame(idleFightInput());
    sessionOf(restoredPractice).stepFrame(idleFightInput());
    assert.deepEqual(restoredPractice, moment, `practice copy step ${i}`);
  }
  assert.ok(restoredPractice.worker.hp < hp0, 'copied moment lands the same tip contact');
  practiceSession.dispose();

  // Active Free Practice CPU dummy chooses Poke on a live human step into the tip band.
  const fpCpu = prepareFreePractice({ player: 'boxer', dummy: 'grandma' }, 'cpu');
  const fpSession = sessionOf(fpCpu);
  fpCpu.player.x = 600; fpCpu.player.facing = 1;
  fpCpu.worker.x = 1120; fpCpu.worker.facing = -1;
  fpCpu.grandma.p2.seed = 0; fpCpu.grandma.p2.rngState = 0;
  let fpStarted = false;
  // One real walking step while the CPU is stunned establishes the advancing read.
  fpCpu.worker.stun = 0.2;
  fpSession.stepFrame(frame({ right: true }));
  fpCpu.worker.stun = 0;
  for (let i = 0; i < 40 && !fpStarted; i++) {
    fpSession.stepFrame(frame({ right: true }));
    fpStarted = fpCpu.worker.action?.kind === 'grandmaUmbrellaPoke';
    fpCpu.worker.hp = fpCpu.worker.maxHp; fpCpu.player.hp = fpCpu.player.maxHp;
  }
  assert.equal(fpStarted, true, 'active Free Practice CPU dummy starts the production Poke policy');
  fpSession.dispose();

  // Real serialized replay records the chord and contact.
  const replayMatch: MatchConfig = { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const live = new FightSession('street', false, undefined, undefined, replayMatch, FIGHTERS);
  const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: live.state.training.dummy, match: replayMatch, build: 'umbrella-poke-test' }, live.profile());
  live.start();
  recorder.transition('start');
  let pokeSeen = false, hitSeen = false;
  const record = (input: FightInput): void => {
    live.stepFrame(input);
    recorder.record(live.state, input);
    const stateNow = live.state as unknown as Fight;
    pokeSeen ||= stateNow.player.action?.kind === 'grandmaUmbrellaPoke';
    hitSeen ||= (stateNow.events as FightEvent[]).some(event => event.type === 'hit' && event.attack === 'grandmaUmbrellaPoke');
  };
  for (let i = 0; i < 210; i++) record(idle());
  const liveState = live.state as unknown as Fight;
  for (let i = 0; i < 120 && Math.abs(liveState.worker.x - liveState.player.x) > 540; i++) record(frame({ right: true }));
  for (const sample of chordSteps(1)) record(sample);
  for (let i = 0; i < 160; i++) record(idle());
  live.pause();
  recorder.transition('pause');
  const text = serializeFightReplay(recorder.snapshot(live.state, live.profile()));
  live.dispose();
  assert.equal(pokeSeen, true, 'replay includes Poke');
  assert.equal(hitSeen, true, 'replay includes the tip hit');
  const replay = parseFightReplay(text, { build: 'umbrella-poke-test' });
  assert.ok(replay.commands.some(command => command.kind === 'grandmaUmbrellaPoke'), 'replay records the Poke command');
  const verdict = checkFightReplay(replay, { build: 'umbrella-poke-test' });
  assert.equal(verdict.ok, true, verdict.mismatches.join('; '));
});

test('the guide, animation viewer and HUD labels describe Umbrella Poke with honest hit, block and whiff staging', async () => {
  const entries = versusGuideEntries('grandma', FIGHTERS);
  const entry = entries.find(candidate => candidate.id === 'grandmaUmbrellaPoke');
  assert.ok(entry, 'grandma pause guide lists Umbrella Poke');
  assert.deepEqual(entry!.steps, [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'leadKick' }]);
  assert.equal(versusEntryName(entry!, 'ru'), 'УКОЛ ЗОНТОМ');
  assert.equal(versusCommand(entry!, { kind: 'keys', group: 'keys-p1' }, 'p1', 1, 'grandma', FIGHTERS), '← › → + N');
  assert.deepEqual(rowTouchActions(entry!, 'grandma', FIGHTERS), ['left', 'right', 'leadKick']);
  await changeLocale('en');
  assert.equal(versusEntryName(entry!, 'en'), 'UMBRELLA POKE');
  await changeLocale('ru');
  const catalog = characterById('grandma', FIGHTERS);
  const scene = catalog.scenes.find(candidate => candidate.move === 'grandmaUmbrellaPoke');
  assert.ok(scene, 'viewer catalog lists Umbrella Poke');
  assert.deepEqual(scene!.outcomes, ['hit', 'block', 'whiff']);
  const copy = copyFor(catalog, scene!);
  assert.equal(copy?.label, 'Укол зонтом');
  const hit = buildScene('grandma', scene!, 'hit', FIGHTERS);
  const block = buildScene('grandma', scene!, 'block', FIGHTERS);
  const whiff = buildScene('grandma', scene!, 'whiff', FIGHTERS);
  for (const [kind, staged] of [['hit', hit], ['block', block], ['whiff', whiff]] as const) {
    const fight = staged.setup();
    let sawPoke = false;
    for (let step = 0; step <= staged.steps; step++) {
      stepIsolatedScene(fight, staged, step);
      sawPoke ||= fight.worker.action?.kind === 'grandmaUmbrellaPoke';
    }
    assert.equal(sawPoke, true, `${kind}: viewer stages the Poke action`);
    assert.ok(sceneMarks(staged).some(mark => mark.label === 'grandmaUmbrellaPoke-2'), `${kind}: viewer draws the thrust pose`);
  }
  const hitFight = hit.setup();
  let hitEvents = 0;
  for (let step = 0; step <= hit.steps; step++) { stepIsolatedScene(hitFight, hit, step); hitEvents += (hitFight.events as FightEvent[]).filter(event => event.type === 'hit' && event.attack === 'grandmaUmbrellaPoke').length; }
  assert.equal(hitEvents, 1, 'viewer hit scene lands one tip hit');
  const whiffFight = whiff.setup();
  let whiffHits = 0;
  for (let step = 0; step <= whiff.steps; step++) { stepIsolatedScene(whiffFight, whiff, step); whiffHits += (whiffFight.events as FightEvent[]).filter(event => event.type === 'hit' && event.attack === 'grandmaUmbrellaPoke').length; }
  assert.equal(whiffHits, 0, 'viewer whiff scene deals no hit');
  assert.ok(viewerCharacters(FIGHTERS).some(character => character.id === 'grandma'));
});
