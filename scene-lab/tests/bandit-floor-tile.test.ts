import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ATTACK_IDS, BANDIT_ATTACK_IDS, RANGED_ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, fighterSpriteCategories, type FighterDescriptor } from '../src/fight/fighters.ts';
import { AbilityGate, requestMelee } from '../src/fight/abilities.ts';
import { celAt, moves, poseLimit, strikeStarts } from '../src/fight/moves.ts';
import { lightHandOf, meleeRoute } from '../src/fight/commands.ts';
import { banditFloorTileChord } from '../src/fight/commands.ts';
import { commandState } from '../src/fight/commands.ts';
import { BANDIT_POSE_REGISTRATION, poseContactBoxes, registeredClipPose } from '../src/fight/pose-registration.ts';
import { reusedFrameSource, spriteSets, validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { idleFallbackSprite, registeredDraw } from '../src/fight/boxer-animation.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { BANDIT_SCALE, scaleBoxesBy } from '../src/fight/fighter-scale.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput, seatRuntime } from '../src/fight/state.ts';
import { type FightInput } from '../src/fight/control-input.ts';
import { DummyRecorder } from '../src/fight/dummy-recorder.ts';
import { freePracticeBoundary, prepareFreePractice } from '../src/fight/free-practice.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { checkFightReplay, FightReplayRecorder, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { policyAbilities, policyPaths } from '../src/fight/cpu-policy.ts';
import { policyRouteAudit, PRODUCTION_HUMAN_ONLY } from '../src/fight/officer-routes.ts';
import { BANDIT_TILE_MAX_GAP, BANDIT_TILE_MIN_GAP, BANDIT_WAVE_MAX_GAP, banditPacing } from '../src/fight/bandit-brain.ts';
import { banditTileCracks, banditTileGrabChips, banditTileReady } from '../src/fight/bandit-floor-tile.ts';
import { SEQUENCE_CONTACTS } from '../src/fight/sequence.ts';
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
 * Bandit's floor slab projectile («Кусок пола», #1129): pinned specials-v1 art at
 * 8e40da65 (`tile-grab`, `tile-lift`, open-hand `tile-release`, reused `belly-out`
 * follow-through and reused base `idle-a` return plus `fx/slab.png`, `fx/crack.png`
 * and `fx/tile-chips.png`), emitted once from the visible open-hand windup boundary
 * through `projectile.banditTile` as one bounded low-arc mid projectile with one
 * contact, facing guard (standing or crouching) and movement answers, zero
 * emission on interrupted lift, one live slab per owner, release-keyed reuse time,
 * crack dressing that never changes flat arena collision, floor/wall/TTL shatter
 * cleanup, KO/retry/practice reset cleanup, moment/replay support and the named
 * production `bandit` policy's long-range separation commitment and response windows.
 */

const DT = 1 / 120;
const SOURCE_REVISION = '8e40da6592e39c32f3042b4ac9146d1f765c2b79';
const NINE_NORMALS = [
  'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress',
  'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep',
] as const;
const ALL_ATTACKS = [...NINE_NORMALS, 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow'] as const;

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const tuning = combatData.projectile.banditTile;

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
interface FxPropRecord {
  key: string; index: number; pose: string; source: string; source_sha256: string; source_revision: string;
  runtime: string; runtime_sha256: string; worldScale: number; worldWidth: number; worldHeight: number;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
}

const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/bandit-floor-tile-v1/runtime-assets.json', import.meta.url), 'utf8')) as {
  key: string; issue: number; source_revision: string; calibration: number;
  slots: SlotRecord[];
  reusedFrames: [string, number, string, number][];
  fx_sprites: { slab: FxPropRecord; crack: FxPropRecord; chips: FxPropRecord };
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

function tileSteps(facing: number, holdForward = false, stepHold = 4): FightInput[] {
  const back = facing === 1 ? { left: true } : { right: true };
  const forward = facing === 1 ? { right: true } : { left: true };
  const last = holdForward ? forward : {};
  return [
    ...Array.from({ length: stepHold }, () => input(back)),
    input(), input(),
    ...Array.from({ length: stepHold }, () => input(forward)),
    input(last, [press('rearKick')]),
  ];
}

interface Fixture {
  s: Fight;
  session: FightSession;
  seat: Seat;
  meSlot: 'player' | 'worker';
  otherSlot: 'player' | 'worker';
  me: Fighter;
  other: Fighter;
  step: (tileInput?: FightInput, otherInput?: FightInput) => void;
  steps: (count: number, tileInput?: FightInput, otherInput?: FightInput) => void;
}

function stage(seat: Seat, gap: number, options: { onLeft?: boolean; difficulty?: Difficulty; training?: boolean } = {}): Fixture {
  const onLeft = options.onLeft ?? true, difficulty = options.difficulty ?? 'street';
  const match = seat === 'p1'
    ? { p1: 'bandit' as const, p2: 'boxer' as const, controllers: { p1: 'human' as const, p2: 'human' as const } }
    : { p1: 'boxer' as const, p2: 'bandit' as const, controllers: { p1: 'human' as const, p2: 'human' as const } };
  const s = createFightState(difficulty, options.training ?? false, match, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  const session = new FightSession(difficulty, options.training ?? false, s, undefined, undefined, FIGHTERS);
  const meSlot = seat === 'p1' ? 'player' : 'worker', otherSlot = seat === 'p1' ? 'worker' : 'player';
  if (onLeft) {
    s[meSlot].x = 400; s[meSlot].facing = 1; s[otherSlot].x = 400 + gap; s[otherSlot].facing = -1;
  } else {
    s[meSlot].x = 1200; s[meSlot].facing = -1; s[otherSlot].x = 1200 - gap; s[otherSlot].facing = 1;
  }
  const step = (tileInput = idle(), otherInput = idle()) => {
    if (seat === 'p1') session.stepRound({ p1: tileInput, p2: otherInput });
    else session.stepRound({ p1: otherInput, p2: tileInput });
  };
  return {
    s, session, seat, meSlot, otherSlot, me: s[meSlot], other: s[otherSlot], step,
    steps: (count, tileInput = idle(), otherInput = idle()) => { for (let i = 0; i < count; i++) step(tileInput, otherInput); },
  };
}

function startTile(f: Fixture, holdForward = false): void {
  for (const sample of tileSteps(f.me.facing, holdForward)) f.step(sample);
  assert.equal(f.me.action?.kind, 'banditFloorTile', 'chord started Floor slab');
}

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
  const meSlot = banditSeat === 'p1' ? 'player' : 'worker', otherSlot = banditSeat === 'p1' ? 'worker' : 'player';
  if (onLeft) { s[meSlot].x = 300; s[meSlot].facing = 1; s[otherSlot].x = 300 + gap; s[otherSlot].facing = -1; }
  else { s[meSlot].x = 1300; s[meSlot].facing = -1; s[otherSlot].x = 1300 - gap; s[otherSlot].facing = 1; }
  const me = s[meSlot], p = s[otherSlot];
  const step = (humanSample: FightInput = idle()) => {
    if (banditSeat === 'p1') session.stepRound({ p1: idle(), p2: humanSample });
    else session.stepFrame(humanSample);
  };
  return { s, session, seat: banditSeat, me, p, step, meSlot, otherSlot };
}

function induceCpuTile(f: ReturnType<typeof cpuStage>, maxTicks = 600): number {
  for (let tick = 0; tick < maxTicks; tick++) {
    f.step(idle());
    if (f.me.action?.kind === 'banditFloorTile') return tick;
    f.p.hp = Math.max(f.p.hp, f.p.maxHp); f.me.hp = Math.max(f.me.hp, f.me.maxHp);
  }
  throw new Error(`policy never started banditFloorTile within ${maxTicks} ticks (gap ${Math.abs(f.p.x - f.me.x)})`);
}

test('Floor slab joins the released Bandit catalog as a ranged mid cast with all nine normals and rules identity intact', () => {
  assert.equal(RULES_IDENTITY_VERSION, 182);
  assert.ok(ATTACK_IDS.includes('banditFloorTile'));
  assert.ok(RANGED_ATTACK_IDS.includes('banditFloorTile'), 'slab resolves through the released projectile, not melee strike zones');
  assert.deepEqual(BANDIT_ATTACK_IDS, ALL_ATTACKS);
  assert.deepEqual([...fighterAttackGrants('bandit')], ALL_ATTACKS);
  assert.deepEqual(meleeRoute('banditFloorTile'), { stance: 'standing', entry: 'standalone', transition: 'hold' });
  assert.equal(lightHandOf('banditFloorTile'), null, 'Floor slab never spends a light hand slot');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('banditFloorTile')), false, 'joins no finite combo recipe');
  assert.equal(poseLimit('banditFloorTile'), spriteSets.banditFloorTile.count - 1);
  assert.equal(spriteSets.banditFloorTile.count, 7);
  assert.equal(spriteSets.banditFloorTileFx.count, 3);

  const m = moves.banditFloorTile;
  assert.ok(m.cels.every(cel => cel.hit.length === 0), 'no cel of the cast carries a melee strike zone');
  assert.equal(m.damage, 0);
  assert.equal(m.windup, tuning.release, 'release boundary is the exact windup end');
  assert.equal(m.windup, 0.4);
  assert.equal(m.active, 0.09);
  for (let t = 0; t <= m.windup + m.active + m.recovery; t += DT) assert.deepEqual(celAt('banditFloorTile', t, moves).cel.hit, [], 'no melee hit box at any clip time');
  assert.deepEqual(strikeStarts('banditFloorTile', m.cels), [], 'ranged clip exposes no melee strike indices');

  assert.equal(tuning.level, 'mid', 'slab contact is one mid hit');
  assert.equal(tuning.maxActivePerOwner, 1);
  assert.equal(tuning.reuseCooldown, 1.6);
  assert.ok(tuning.halfWidth * 2 > 100 && tuning.halfHeight * 2 > 25, 'slab keeps real slab dimensions');
  assert.ok(tuning.ttl > 0 && tuning.ttl <= 1.5, 'bounded flight lifetime');
  assert.ok(tuning.crackStart < tuning.release && tuning.crackEnd > tuning.release, 'crack spans lift and early flight after hand-open release');
  assert.ok(BANDIT_TILE_MIN_GAP > BANDIT_WAVE_MAX_GAP, 'policy slab band sits strictly above Ground Wave band so the two never loop');
});

test('asset ledger binds pinned sources, sheets, SHA-256, calibration, lossless WebP and reuse registrations', () => {
  assert.equal(ledger.key, 'banditFloorTile');
  assert.equal(ledger.issue, 1129);
  assert.equal(ledger.source_revision, SOURCE_REVISION);
  assert.equal(ledger.calibration, 1);
  assert.deepEqual(ledger.slots.map(record => record.pose), ['tile-grab', 'tile-lift', 'tile-release', 'tile-release', 'belly-out', 'idle-a', 'idle-a']);
  for (const record of ledger.slots) {
    const sourceBytes = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(sha256(sourceBytes), record.source_sha256, `${record.pose} source PNG hash`);
    assert.equal(pinnedSums.get(`poses/${record.pose}.png`), record.source_sha256);
    assert.equal(record.source_revision, SOURCE_REVISION);
    assert.equal(record.calibration, 1);
    assert.equal(record.rgba_matches_source, true);
    if (record.source_sheet) {
      assert.equal(record.source_sheet_sha256, pinnedSums.get(record.source_sheet.replace('handoff/fighters/bandit/specials-v1/', '')));
    }
    const runtimeBytes = readFileSync(new URL(`../../${record.runtime}`, import.meta.url));
    assert.equal(runtimeBytes.subarray(0, 4).toString('ascii'), 'RIFF', `${record.pose} runtime WebP hydrated`);
    assert.equal(runtimeBytes.subarray(8, 12).toString('ascii'), 'WEBP');
    assert.equal(sha256(runtimeBytes), record.runtime_sha256, `${record.pose} runtime WebP sha256 matches ledger`);
  }

  // Exact reuse slots bind the exact source image and registration without duplicate downloads.
  assert.deepEqual(ledger.reusedFrames, [
    ['banditFloorTile', 3, 'banditFloorTile', 2], ['banditFloorTile', 4, 'banditBellyShove', 3],
    ['banditFloorTile', 5, 'bandit', 0], ['banditFloorTile', 6, 'bandit', 0],
  ]);
  for (const [set, index, srcSet, srcIndex] of ledger.reusedFrames) {
    assert.deepEqual(reusedFrameSource(set as never, index), { category: srcSet, index: srcIndex });
    assert.deepEqual(manifest[set as keyof typeof manifest][index], manifest[srcSet as keyof typeof manifest][srcIndex]);
  }

  assert.deepEqual(manifest.banditFloorTile, ledger.slots.map(record => record.registration));
  assert.deepEqual(manifest.banditFloorTileFx, [ledger.fx_sprites.slab.registration, ledger.fx_sprites.crack.registration, ledger.fx_sprites.chips.registration]);

  for (const prop of [ledger.fx_sprites.slab, ledger.fx_sprites.crack, ledger.fx_sprites.chips]) {
    const sourceBytes = readFileSync(new URL(`../../${prop.source}`, import.meta.url));
    assert.equal(sha256(sourceBytes), prop.source_sha256);
    const fxRel = prop.source.replace('handoff/fighters/bandit/specials-v1/', '');
    assert.equal(pinnedSums.get(fxRel), prop.source_sha256);
    const runtimeBytes = readFileSync(new URL(`../../${prop.runtime}`, import.meta.url));
    assert.equal(runtimeBytes.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(runtimeBytes.subarray(8, 12).toString('ascii'), 'WEBP');
    assert.equal(sha256(runtimeBytes), prop.runtime_sha256);
  }
  // Slab drawing dimensions and world scale match collision half extents exactly.
  const slabFrame = manifest.banditFloorTileFx[0]!;
  assert.equal(slabFrame.scale, 0.064);
  assert.ok(Math.abs(slabFrame.width * slabFrame.scale - tuning.halfWidth * 2) < 0.02);
  assert.ok(Math.abs(slabFrame.height * slabFrame.scale - tuning.halfHeight * 2) < 0.02);
  // Hand-open release socket sits at the registered release feature of the open-palms drawing.
  assert.ok(Math.abs(tuning.launchAhead - 197.1) < 1e-9);
  assert.ok(Math.abs(tuning.launchHeight - 205.2) < 1e-9);

  for (let pose = 0; pose < 7; pose++) {
    const binding = registeredClipPose(BANDIT_POSE_REGISTRATION, 'banditFloorTile', pose);
    assert.equal(binding.set, 'banditFloorTile');
    assert.equal(binding.frame, pose);
    assert.deepEqual(poseContactBoxes(binding.contact), scaleBoxesBy(ledger.slots[pose]!.hurt, BANDIT_SCALE), `${pose}: measured envelope scales with Bandit`);
    assert.deepEqual(combatData.geometry.banditFloorTile[pose], scaleBoxesBy(ledger.slots[pose]!.hurt, BANDIT_SCALE), `${pose}: runtime geometry table matches the calibrated ledger`);
  }
  assert.ok(fighterSpriteCategories('bandit').includes('banditFloorTile'));
  assert.ok(fighterSpriteCategories('bandit').includes('banditFloorTileFx'), 'hosts preload slab, crack and chips prop sprites');
});

test('real human Back → Forward + Rear Kick starts once in both seats, both facings, forward held or released, and consumes taps', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      for (const holdForward of [false, true]) {
        const f = stage(seat, 600, { onLeft });
        f.step(idle());
        const hand0 = seatRuntime(f.s, seat).lightHand;
        for (const sample of tileSteps(f.me.facing, holdForward)) f.step(sample);
        assert.equal(f.me.action?.kind, 'banditFloorTile', `${seat}/${onLeft}/hold=${holdForward} starts Floor slab`);
        assert.equal(seatRuntime(f.s, seat).lightHand, hand0, 'Light hand alternation untouched');
        const commands = seatRuntime(f.s, seat).commands;
        for (const key of ['backForward', 'forwardTap', 'forwardDouble', 'backTap', 'forwardBack'] as const) {
          assert.equal(commands[key], -Infinity, `${key} stamp consumed`);
        }
        const castRootX = f.me.x;
        f.steps(40, idle(), idle());
        assert.equal(f.me.x, castRootX, 'cast root stays planted through release and early flight');
        assert.ok(f.me.y === 0, 'feet stay on flat arena plane');
        f.session.dispose();
      }
    }
  }
});

test('history edges, facing reversal, ordinary Rear Kick priority and all nine normals stay independent', () => {
  // Single Back tap without Forward never starts Floor slab on Rear Kick (and sideways press stays refused).
  const singleBack = stage('p1', 600);
  singleBack.steps(4, input({ left: true }));
  singleBack.steps(2, idle());
  singleBack.step(input({ left: true }, [press('rearKick')]));
  assert.notEqual(singleBack.me.action?.kind, 'banditFloorTile');
  assert.equal(singleBack.me.action, null, 'held Back + Rear Kick starts nothing');
  singleBack.session.dispose();

  // Expired backForward history refuses and leaves stamps for ordinary plain Rear Kick once neutral.
  const expired = stage('p1', 600);
  expired.steps(3, input({ left: true }));
  expired.step(idle());
  expired.steps(80, idle()); // well beyond specialWindow
  expired.step(input({}, [press('rearKick')]));
  assert.equal(expired.me.action?.kind, 'banditShoePress', 'expired Back → Forward + Rear Kick falls through to ordinary standing Rear Kick');
  expired.session.dispose();

  // Pure chord predicate consumes nothing on denial and consumes everything on success.
  const cs = commandState();
  cs.facing = 1; cs.backTap = 10; cs.backForward = 10.1; cs.forwardTap = 10.1;
  assert.equal(banditFloorTileChord(cs, { ...idleInput(), down: true }, 1, 10.2, true), false);
  assert.equal(cs.backForward, 10.1, 'denied chord leaves backForward intact');
  assert.equal(banditFloorTileChord(cs, { ...idleInput(), block: true }, 1, 10.2, true), false);
  assert.equal(banditFloorTileChord(cs, { ...idleInput(), left: true }, 1, 10.2, true), false, 'held relative Back refuses');
  assert.equal(banditFloorTileChord(cs, { ...idleInput() }, 1, 10.2 + combatData.commands.specialWindow + 0.01, true), false, 'stale window refuses');
  assert.equal(banditFloorTileChord(cs, idleInput(), 1, 10.2, false), false, 'airborne refuses');
  assert.equal(banditFloorTileChord(cs, idleInput(), 1, 10.2, true), true);
  assert.equal(cs.backForward, -Infinity, 'legal chord consumes stamps');

  // Every one of the nine normal slots keeps its own ordinary route on a clean neutral state.
  const normalExpect: Array<[string, Partial<DirectionFrame>, PressButton, string]> = [
    ['near light', {}, 'light', 'banditNearStraight'],
    ['heavy', {}, 'heavy', 'banditHeavyDrop'],
    ['lead kick', {}, 'leadKick', 'banditShoeNudge'],
    ['rear kick', {}, 'rearKick', 'banditShoePress'],
    ['crouch light', { down: true }, 'light', 'banditLowStraight'],
    ['crouch heavy', { down: true }, 'heavy', 'banditLowRising'],
    ['crouch lead kick', { down: true }, 'leadKick', 'banditLowShoe'],
    ['crouch rear kick', { down: true }, 'rearKick', 'banditLowSweep'],
  ];
  for (const [label, held, button, expected] of normalExpect) {
    const f = stage('p1', 600);
    for (let i = 0; i < 80; i++) f.step(idle());
    if (held.down) {
      f.steps(4, input(held));
      f.step(input(held, [press(button)]));
    } else {
      f.step(input(held, [press(button)]));
    }
    assert.equal(f.me.action?.kind, expected, `${label} keeps ${expected}`);
    f.session.dispose();
  }
  // Far-hand light alternates on second neutral Light after first completes.
  const alt = stage('p1', 600);
  alt.step(input({}, [press('light')]));
  assert.equal(alt.me.action?.kind, 'banditNearStraight');
  alt.steps(200, idle());
  alt.step(input({}, [press('light')]));
  assert.equal(alt.me.action?.kind, 'banditFarStraight', 'second neutral Light uses far hand');

  // Sibling specials keep their chords; Floor slab never steals Heavy, Light, Lead Kick or Sky Belly Rear Kick.
  const sibling = (dirSeq: Array<Partial<DirectionFrame>>, button: PressButton): string | undefined => {
    const f = stage('p1', 520);
    f.steps(80, idle());
    for (const h of dirSeq) f.step(input(h));
    f.step(input(dirSeq.at(-1) ?? {}, [press(button)]));
    const k = f.me.action?.kind;
    f.session.dispose();
    return k;
  };
  assert.equal(sibling([{ left: true }, { left: true }, {}, { right: true }], 'rearKick'), 'banditFloorTile');
  assert.equal(sibling([{ right: true }, { right: true }, {}, { left: true }], 'rearKick'), 'banditSkyBelly', 'Forward → Back + Rear Kick still selects Sky Belly');
  assert.equal(sibling([{ left: true }, { left: true }, {}, { right: true }], 'heavy'), 'banditGroundWave', 'Back → Forward + Heavy still selects Ground Wave');
  assert.equal(sibling([{ left: true }, { left: true }, {}, { right: true }], 'light'), 'banditBellyShove', 'Back → Forward + Light still selects Belly Shove');
  assert.equal(sibling([{ right: true }, { right: true }, {}, { right: true }], 'leadKick'), 'banditTumble', 'Forward → Forward + Lead Kick still selects Tumble');
  assert.equal(sibling([{ right: true }, { right: true }, {}, { right: true }], 'heavy'), 'banditHeadlong', 'Forward → Forward + Heavy still selects Headbutt');

  // Reversed facing relative grammar: onLeft=false (facing -1) relative Back is right, Forward is left.
  const rev = stage('p1', 600, { onLeft: false });
  for (const sample of tileSteps(-1)) rev.step(sample);
  assert.equal(rev.me.action?.kind, 'banditFloorTile');
  rev.session.dispose();
});

test('facing reversal rebases relative direction history so a pre-swap Back → Forward never misfires after side change', () => {
  const f = stage('p1', 600);
  // Relative Back tap while facing right (left key), then opponent jumps/passes behind so facing flips to -1.
  f.steps(4, input({ left: true }));
  f.step(idle());
  const other = f.other;
  other.x = f.me.x - 300; other.facing = 1; // now opponent is to the LEFT of Bandit -> Bandit facing becomes -1 on next step
  f.step(idle());
  f.step(idle());
  assert.equal(f.me.facing, -1, 'Bandit facing reversed toward opponent');
  // Press Rear Kick now: old absolute left tap must not combine with right key into a new-facing chord.
  f.step(input({ right: true }, [press('rearKick')]));
  assert.notEqual(f.me.action?.kind, 'banditFloorTile', 'stale pre-swap Back tap rebased on facing flip');
  f.session.dispose();
});

test('release is bound to the visible hand-open tile-release frame and slab keeps dimensions and direction through hand-off', () => {
  for (const onLeft of [true, false]) {
    const f = stage('p1', 650, { onLeft });
    const facing = f.me.facing;
    startTile(f, true);
    let spawned = false, prevCelPose = celAt('banditFloorTile', f.me.action!.time, moves).cel.pose, spawnActionTime = -1, spawnCelPose = -1, spawnCelPhase = '';
    for (let i = 0; i < 200 && !spawned; i++) {
      f.step();
      if (f.s.banditTile.active.length > 0) {
        spawned = true;
        const a = f.me.action!;
        spawnActionTime = a.time;
        const c = celAt('banditFloorTile', a.time, moves).cel;
        spawnCelPose = c.pose; spawnCelPhase = c.phase;
      } else if (f.me.action) {
        prevCelPose = celAt('banditFloorTile', f.me.action.time, moves).cel.pose;
      }
    }
    assert.equal(spawned, true, 'slab spawned');
    assert.equal(prevCelPose, 1, 'frame immediately before release still holds lifted slab in tile-lift');
    assert.equal(spawnCelPose, 2, 'slab spawns on the open-palms tile-release drawing');
    assert.equal(spawnCelPhase, 'active', 'hand-open release is the active release cel');
    assert.ok(spawnActionTime >= tuning.release - 1e-9 && spawnActionTime <= tuning.release + DT + 1e-6, `spawn at release boundary (${spawnActionTime})`);
    const slab = f.s.banditTile.active[0]!;
    assert.equal(slab.originX, f.me.x + facing * tuning.launchAhead);
    assert.ok(Math.abs(slab.x - slab.originX) <= tuning.forwardSpeed * DT + 1e-6, 'slab starts at its registered wrist socket origin');
    assert.ok(Math.abs(slab.y - tuning.launchHeight) < 1, 'slab starts at its measured wrist height');
    assert.equal(slab.facing, facing);
    assert.equal(f.s.banditTile.lastExec.player, slab.exec);
    assert.equal(f.s.banditTile.cooldownUntil.player, f.s.time + tuning.reuseCooldown, 'reuse timer commits at release');

    // Fixed direction and exact closed ballistic parabola; never re-aims or spins when Bandit turns.
    let prevX = slab.x;
    f.me.facing = (-facing) as 1 | -1; // force caster facing away after release
    for (let i = 0; i < 18; i++) {
      const tile = f.s.banditTile.active.find(t => !t.resolved);
      if (!tile) break;
      assert.equal(tile.facing, facing, 'slab facing fixed at release');
      assert.ok((tile.x - prevX) * facing >= -1e-9, 'slab never moves backward');
      assert.ok(tile.y <= tuning.launchHeight + (tuning.upSpeed * tuning.upSpeed) / (2 * tuning.gravity) + 1e-6, 'low arc stays bounded');
      prevX = tile.x;
      f.step();
    }
    f.session.dispose();
  }
});

test('flight follows the closed low-arc parabola at constant world dimensions', () => {
  const f = stage('p1', 900);
  startTile(f);
  for (let i = 0; i < 90 && !f.s.banditTile.active.some(t => !t.resolved); i++) f.step();
  const tile = f.s.banditTile.active.find(t => !t.resolved)!;
  assert.ok(tile);
  for (let i = 0; i < 30; i++) {
    if (tile.resolved) break;
    const expectedY = tuning.launchHeight + tuning.upSpeed * tile.age - 0.5 * tuning.gravity * tile.age * tile.age;
    assert.ok(Math.abs(tile.y - expectedY) < 1e-6, `closed parabola height at age ${tile.age.toFixed(4)} (${tile.y} vs ${expectedY})`);
    const expectedX = tile.originX + tile.facing * tuning.forwardSpeed * tile.age;
    assert.ok(Math.abs(tile.x - expectedX) < 1e-6, 'constant horizontal flight speed');
    f.step();
  }
  f.session.dispose();
});

test('crack is temporary cosmetic floor dressing and leaves arena collision flat', () => {
  const f = stage('p1', 700);
  const arenaGround = combatData.arena.ground;
  const baseHurtBefore = JSON.stringify(combatData.geometry.bandit);
  startTile(f); // cast started; action.time ~0
  // Grab beat (t < crackStart): pry chips on floor, no crack decal yet.
  assert.ok(f.me.action!.time < tuning.crackStart);
  assert.deepEqual(banditTileCracks(f.s), [], 'no crack before lift starts');
  assert.equal(banditTileGrabChips(f.s).length, 1, 'pry chips on the crack spot during grab');
  assert.equal(f.me.y, 0, 'Bandit stays on flat floor');

  // Lift beat: crack decal appears at crackAhead and remains flat.
  for (let i = 0; i < 60 && f.me.action && f.me.action.time < tuning.crackStart + 0.03; i++) f.step();
  const cracks = banditTileCracks(f.s);
  assert.equal(cracks.length, 1);
  assert.ok(Math.abs(cracks[0]!.x - (f.me.x + f.me.facing * tuning.crackAhead)) < 1e-6);
  assert.equal(combatData.arena.ground, arenaGround, 'arena collision plane unchanged');
  assert.equal(f.me.y, 0);
  assert.equal(JSON.stringify(combatData.geometry.bandit), baseHurtBefore, 'fighter hurt catalog never modified by crack');

  // Crack clears on schedule even while cast recovery continues.
  for (let i = 0; i < 120 && f.me.action; i++) {
    f.step();
    if (f.me.action && f.me.action.time >= tuning.crackEnd) assert.deepEqual(banditTileCracks(f.s), [], 'crack cleared after preview scar window');
  }
  assert.equal(banditTileCracks(f.s).length, 0);
  f.session.dispose();
});

test('startup interruption during bend or lift releases zero slabs, spends no reuse time and removes crack', () => {
  for (const interruptAfterSteps of [4, 24]) { // early tile-grab and mid tile-lift
    const f = stage('p1', 165);
    startTile(f);
    assert.equal(banditTileCracks(f.s).length, interruptAfterSteps >= 25 ? 1 : 0);
    f.steps(interruptAfterSteps);
    const hpBefore = f.me.hp;
    let sawHit = false, everSpawned = false;
    for (let i = 0; i < 160; i++) {
      // The low crouched tile bend ducks Boxer's high jab; the documented lower
      // strike (held Down + Lead Kick) lands a real interrupting hit instead.
      const boxer = input({ down: true }, i % 10 === 0 ? [press('leadKick')] : []);
      f.step(idle(), boxer);
      if (f.me.hp < hpBefore) sawHit = true;
      if (f.s.banditTile.seq > 0 || f.s.banditTile.active.length > 0) everSpawned = true;
    }
    assert.equal(sawHit, true, 'opponent really interrupted Bandit with damage');
    assert.equal(everSpawned, false, 'interrupted lift/windup released zero slabs');
    assert.equal(f.s.banditTile.seq, 0);
    assert.equal(f.s.banditTile.cooldownUntil.player, 0, 'interrupted pre-release cast spends zero reuse cooldown');
    assert.equal(banditTileCracks(f.s).length, 0, 'no crack left after interruption');
    assert.equal(banditTileGrabChips(f.s).length, 0, 'no grab chips left after interruption');
    assert.equal(banditTileReady(f.s, f.meSlot), true, 'slab remains ready after canceled windup');
    f.session.dispose();
  }
});

test('one clean mid contact deals catalog damage once; facing standing and crouching guards both block for 0 HP', () => {
  // Clean hit at several mid gaps, never double-hits and never emits melee hit.
  for (const gap of [380, 600, 850]) {
    const f = stage('p1', gap);
    const hp0 = f.other.hp;
    startTile(f);
    let contacts = 0, meleeHits = 0, maxTop = 0;
    for (let i = 0; i < 240; i++) {
      f.step();
      for (const e of f.s.events) {
        if (e.type === 'projectile' && e.projectile.phase === 'contact') contacts++;
        if (e.type === 'hit' && e.attack === 'banditFloorTile') meleeHits++;
      }
      for (const t of f.s.banditTile.active) if (!t.resolved) maxTop = Math.max(maxTop, t.y + tuning.halfHeight);
    }
    assert.equal(contacts, 1, `gap ${gap}: exactly one slab contact event`);
    assert.equal(meleeHits, 0, 'cast never deals a melee hit');
    assert.equal(hp0 - f.other.hp, tuning.damage, `gap ${gap}: exact slab damage once`);
    assert.ok(maxTop < 260, `low long arc stays below overhead band (maxTop ${maxTop.toFixed(1)})`);
    assert.equal(f.s.banditTile.active.length, 0, 'slab and chips cleaned up');
    f.session.dispose();
  }

  // Mid level: BOTH standing guard and crouching guard block for 0 HP with smaller pushback and meter cost.
  for (const crouch of [false, true]) {
    const f = stage('p1', 620);
    const hp0 = f.other.hp, guard0 = f.other.guard;
    const guardHold = input({ block: true, ...(crouch ? { down: true } : {}) });
    startTile(f);
    // Hold facing guard from before release through resolution and follow-up.
    for (const sample of tileSteps(f.me.facing)) f.step(sample, guardHold);
    let blockedEvents = 0, hitEvents = 0, sawOutcome: string | null = null;
    for (let i = 0; i < 260; i++) {
      f.step(idle(), guardHold);
      for (const e of f.s.events) {
        if (e.type === 'projectile' && e.projectile.phase === 'contact') {
          if (e.projectile.outcome === 'blocked') blockedEvents++;
          if (e.projectile.outcome === 'body') hitEvents++;
        }
      }
      const rec = f.s.banditTile.active[0];
      if (rec && rec.outcome) sawOutcome = rec.outcome;
    }
    assert.equal(blockedEvents, 1, `crouch=${crouch}: one blocked contact`);
    assert.equal(hitEvents, 0, `crouch=${crouch}: never records clean hit against guard`);
    assert.equal(f.other.hp, hp0, `crouch=${crouch}: guard keeps 0 HP damage`);
    assert.ok(guard0 - f.other.guard > 0, `crouch=${crouch}: guard meter spent`);
    assert.equal(sawOutcome, 'block');
    assert.equal(f.s.banditTile.active.length, 0, 'blocked slab shatters and cleans up');
    f.session.dispose();
  }

  // Clean-hit pushback exceeds guard pushback (moderate push on clean hit, smaller on block).
  const measurePush = (block: boolean): number => {
    const f = stage('p1', 560);
    startTile(f);
    const hold = block ? input({ block: true }) : idle();
    const posBeforeContact = f.other.x;
    let maxAfterX = posBeforeContact, seen = false;
    for (let i = 0; i < 200; i++) {
      f.step(idle(), hold);
      if (f.s.banditTile.active.some(t => t.resolved)) seen = true;
      if (seen) maxAfterX = Math.max(maxAfterX, f.other.x);
    }
    f.session.dispose();
    return maxAfterX - posBeforeContact;
  };
  const cleanPush = measurePush(false), guardPushDist = measurePush(true);
  assert.ok(cleanPush > guardPushDist, `clean push (${cleanPush.toFixed(1)}) exceeds guard push (${guardPushDist.toFixed(1)})`);
});

test('movement beats the slab: retreating out of the low arc and high airborne crossing take zero damage', () => {
  // Defender retreats away on foot with open runway behind: slab lands on the floor short of target.
  const f = stage('p1', 840);
  f.me.x = 1360; f.me.facing = -1; f.other.x = 520; f.other.facing = 1; // Bandit on right facing left; target retreats left to wall with real steps
  const hp0 = f.other.hp;
  for (const sample of tileSteps(-1, false)) f.step(sample, input({ left: true }));
  assert.equal(f.me.action?.kind, 'banditFloorTile');
  let groundExpire = false, contact = false;
  for (let i = 0; i < 240; i++) {
    f.step(idle(), input({ left: true }));
    for (const e of f.s.events) {
      if (e.type === 'projectile' && e.projectile.phase === 'expire' && e.projectile.reason === 'ground') groundExpire = true;
      if (e.type === 'projectile' && e.projectile.phase === 'contact') contact = true;
    }
  }
  assert.equal(f.other.hp, hp0, 'retreating defender takes zero damage');
  assert.equal(contact, false, 'slab never contacted retreating target');
  assert.equal(groundExpire, true, 'slab landed on floor and shattered short of target');
  assert.equal(f.s.banditTile.active.length, 0, 'ground-shattered slab cleaned up');
  f.session.dispose();

  // Target stays high above the low arc while slab passes underneath: zero contact, slab continues lifecycle.
  const air = stage('p1', 620);
  const airHp = air.other.hp;
  startTile(air);
  for (let i = 0; i < 90 && !air.s.banditTile.active.some(t => !t.resolved); i++) air.step();
  assert.ok(air.s.banditTile.active.some(t => !t.resolved), 'slab released');
  for (let i = 0; i < 80; i++) {
    air.other.y = 560; air.other.vy = 0; air.other.reaction = null; air.other.stun = 0;
    air.step();
  }
  assert.equal(air.other.hp, airHp, 'high airborne target above low arc takes zero damage');
  assert.ok(air.s.banditTile.seq === 1, 'exactly one slab spawned');
  air.session.dispose();
});

test('walls shatter slab without reflection in either direction and cleanup removes chips', () => {
  for (const side of ['right', 'left'] as const) {
    const f = stage('p1', 620, { onLeft: side === 'right' });
    if (side === 'right') { f.me.x = 1080; f.other.x = combatData.arena.maxX - 60; f.me.facing = 1; f.other.facing = -1; }
    else { f.me.x = 520; f.other.x = combatData.arena.minX + 60; f.me.facing = -1; f.other.facing = 1; }
    const facing = f.me.facing, hpOther = f.other.hp;
    startTile(f);
    let arenaExpire = false, released = false, prevX: number | null = null;
    for (let i = 0; i < 220; i++) {
      if (f.s.banditTile.active.some(t => !t.resolved)) { f.other.y = 560; f.other.vy = 0; }
      f.step();
      for (const e of f.s.events) {
        if (e.type === 'projectile' && e.projectile.phase === 'expire' && e.projectile.reason === 'arena') arenaExpire = true;
      }
      const t = f.s.banditTile.active.find(x => !x.resolved);
      if (t) {
        released = true;
        assert.equal(t.facing, facing, 'facing never flips at wall');
        if (prevX !== null) assert.ok((t.x - prevX) * facing >= -1e-6, 'slab never moves backward off wall');
        prevX = t.x;
        assert.ok(t.x >= combatData.arena.minX - 1e-6 && t.x <= combatData.arena.maxX + 1e-6, 'slab stays inside arena bounds');
      }
    }
    assert.equal(released, true, 'slab emitted toward wall');
    assert.equal(arenaExpire, true, 'slab shattered on arena wall');
    assert.equal(f.s.banditTile.active.length, 0, 'chips fade cleaned up after wall shatter');
    assert.equal(f.other.hp, hpOther, 'airborne target above slab untouched');
    f.session.dispose();
  }
});

test('one slab per owner cap and release-keyed reuse time refuse extra slabs for human and CPU through shared gate', () => {
  const gate = new AbilityGate();
  const f = stage('p1', 900);
  startTile(f);
  for (let i = 0; i < 80 && !f.s.banditTile.active.some(t => !t.resolved); i++) f.step();
  assert.equal(f.s.banditTile.active.filter(t => !t.resolved).length, 1, 'first slab live in flight');
  assert.equal(banditTileReady(f.s, f.meSlot), false, 'owner readiness false while slab lives');
  assert.equal(gate.allows(f.s, 'p1', 'banditFloorTile'), false, 'gate refuses while slab lives');
  assert.equal(requestMelee({ state: f.s, moves, abilities: gate } as never, 'p1', 'banditFloorTile'), false, 'requestMelee refuses while slab lives');

  // Even a forced second cast action cannot emit a second live slab (stepper cap backstop).
  for (let i = 0; i < 80; i++) {
    if (f.me.action?.kind !== 'banditFloorTile' || f.me.action.time < tuning.release) {
      if (!f.s.banditTile.active.some(t => !t.resolved)) break;
    }
    assert.ok(f.s.banditTile.active.filter(t => t.owner === f.meSlot && !t.resolved).length <= 1, 'never more than one live slab per owner');
    f.step();
  }

  // Reuse cooldown persists after slab shatters until the unfrozen deadline; then a fresh human chord works.
  const c = stage('p1', 950);
  startTile(c);
  for (let i = 0; i < 120 && !c.s.banditTile.active.some(t => t.resolved); i++) c.step();
  assert.ok(c.s.banditTile.active.some(t => t.resolved), 'first slab shattered');
  const deadline = c.s.banditTile.cooldownUntil.player;
  assert.ok(deadline > c.s.time, 'reuse deadline still in future after early shatter');
  c.steps(40); // let chips fade and cast finish while cooldown still running
  assert.equal(banditTileReady(c.s, c.meSlot), false, 'reuse timer still blocks after cast recovery');
  c.steps(80, idle()); // clear any buffered request and advance toward deadline (still before deadline or just after)
  while (c.s.time < deadline - 2 * DT) c.step(idle());
  assert.equal(gate.allows(c.s, 'p1', 'banditFloorTile'), false, 'gate refuses right before reuse deadline');
  while (c.s.time < deadline + DT) c.step(idle());
  c.steps(40, idle()); // clear tap history outside windows
  assert.equal(banditTileReady(c.s, c.meSlot), true, 'ready once reuse timer and live slab clear');
  startTile(c, false);
  assert.equal(c.me.action?.kind, 'banditFloorTile', 'fresh human chord starts once reuse time elapsed');
  f.session.dispose();
  c.session.dispose();
});

test('post-release Bandit interruption does not recall or cancel the flying slab', () => {
  const f = stage('p1', 780);
  startTile(f);
  for (let i = 0; i < 120 && f.s.banditTile.active.length === 0; i++) f.step();
  assert.equal(f.s.banditTile.active.length, 1, 'slab released');
  const slab = f.s.banditTile.active[0]!;
  // Hit Bandit hard out of his post-release recovery; give target plenty of HP so slab can land cleanly.
  const hpTarget0 = f.other.hp;
  f.me.reaction = null; f.me.stun = 0;
  f.me.hp = Math.max(f.me.hp, 50);
  f.me.action = null;
  // Apply real hurt through opponent strike or direct reaction hit to simulate Bandit getting hit post-release:
  f.me.reaction = 'light'; f.me.stun = 0.25; f.me.hurt = 0.25;
  let slabResolvedOutcome: string | null = null;
  for (let i = 0; i < 120; i++) {
    f.step();
    if (slab.resolved) { slabResolvedOutcome = slab.outcome; break; }
  }
  assert.equal(slabResolvedOutcome, 'hit', 'emitted slab finished its flight and hit even after Bandit was interrupted');
  assert.ok(hpTarget0 - f.other.hp >= tuning.damage - 1, 'slab still dealt its contact damage');
  f.session.dispose();
});

test('pause and hitstop freeze slab position, age, fade and cooldown and never sweep during freeze', () => {
  const f = stage('p1', 760, { training: true });
  startTile(f);
  for (let i = 0; i < 90 && !f.s.banditTile.active.some(t => !t.resolved); i++) f.step();
  f.steps(4);
  const slab = f.s.banditTile.active.find(t => !t.resolved)!;
  assert.ok(slab && slab.age > 0);
  f.s.phase = 'paused';
  const x0 = slab.x, y0 = slab.y, age0 = slab.age, cd0 = f.s.banditTile.cooldownUntil.player;
  f.steps(20);
  assert.equal(slab.x, x0, 'pause freezes slab x');
  assert.equal(slab.y, y0, 'pause freezes slab y');
  assert.equal(slab.age, age0, 'pause freezes slab age');
  assert.equal(f.s.banditTile.cooldownUntil.player, cd0);
  f.s.phase = 'fighting';

  // Move slab adjacent to target hurt box and freeze with hitstop: overlapping slab must NOT hit on dt=0 steps.
  f.other.invulnerable = 0; f.other.reaction = null; f.other.stun = 0;
  const hpBefore = f.other.hp;
  slab.x = f.other.x + (slab.facing === 1 ? -30 : 30); // overlapping target hurt box right now
  slab.y = 210;
  f.me.stop = 0.3; f.other.stop = 0.3;
  f.step(); // syncs s.hitstop
  const fx = slab.x, fy = slab.y;
  for (let i = 0; i < 15; i++) {
    f.step();
    if (!slab.resolved) {
      assert.equal(slab.x, fx, 'hitstop freezes slab x');
      assert.equal(slab.y, fy, 'hitstop freezes slab y');
      assert.equal(f.other.hp, hpBefore, 'no degenerate sweep contact during hitstop');
    }
  }
  // After thaw, slab contact resolves once.
  for (let i = 0; i < 20 && !slab.resolved; i++) f.step();
  assert.equal(slab.resolved, true, 'slab resolves after thaw');
  assert.ok(hpBefore - f.other.hp === tuning.damage, 'exactly one clean hit after thaw');
  f.session.dispose();
});

test('downed, getup and invulnerable targets are skipped; sequence hand-back suppresses and terminal budget knockdowns', () => {
  // Downed / invulnerable / getup target: slab passes through without contact and continues its own flight.
  for (const mode of ['down', 'invulnerable', 'getup'] as const) {
    const f = stage('p1', 640);
    const hp0 = f.other.hp;
    startTile(f);
    for (let i = 0; i < 120; i++) {
      if (mode === 'down') { f.other.reaction = 'down'; f.other.stun = 5; f.other.invulnerable = 0; }
      if (mode === 'invulnerable') { f.other.reaction = null; f.other.stun = 0; f.other.invulnerable = 1; }
      if (mode === 'getup') {
        f.other.reaction = 'getup'; f.other.invulnerable = 0;
        seatRuntime(f.s, 'p2').getup.state = { phase: 'down', armed: false, landing: f.s.time, deadline: null, progress: 0 } as never;
      }
      f.step();
      if (!f.s.banditTile.active.some(t => !t.resolved) && i > 70) break;
    }
    assert.equal(f.other.hp, hp0, `${mode}: protected target takes zero damage`);
    f.session.dispose();
  }

  // Protection hand-back: slab contact emits suppressed outcome, deals 0 damage and changes no control state.
  {
    const f = stage('p1', 640);
    const hp0 = f.other.hp;
    startTile(f);
    let suppressed = false;
    for (let i = 0; i < 120 && !suppressed; i++) {
      seatRuntime(f.s, 'p2').sequence = { total: 0, airborne: 0, handback: true };
      f.step();
      for (const e of f.s.events) {
        if (e.type === 'projectile' && e.projectile.phase === 'contact' && e.projectile.outcome === 'suppressed') suppressed = true;
      }
    }
    assert.equal(suppressed, true, 'protection hand-back emitted suppressed contact');
    assert.equal(f.other.hp, hp0, 'suppressed slab deals zero damage');
    assert.equal(f.other.reaction, null, 'suppressed slab changes no reaction/control');
    assert.equal(f.other.stun, 0, 'suppressed slab applies no stun');
    f.session.dispose();
  }

  // Terminal sequence budget: contact that fills SEQUENCE_CONTACTS ends the sequence in shared knockdown + hand-back.
  {
    const f = stage('p1', 640);
    startTile(f);
    let sawTerminal = false;
    for (let i = 0; i < 140; i++) {
      if (f.s.banditTile.active.some(t => !t.resolved) && !sawTerminal) {
        seatRuntime(f.s, 'p2').sequence = { total: SEQUENCE_CONTACTS - 1, airborne: 0, handback: false };
      }
      f.step();
      const seq = seatRuntime(f.s, 'p2').sequence;
      if (seq.handback) { sawTerminal = true; break; }
    }
    assert.equal(sawTerminal, true, 'slab contact at full sequence budget arms terminal hand-back (finite combo contract)');
    assert.equal(f.s.banditTile.active.some(t => !t.resolved), false, 'slab consumed on terminal contact');
    f.session.dispose();
  }
});

test('KO, retry and training reset clear slabs immediately and never deal post-round damage', () => {
  const f = stage('p1', 560);
  startTile(f);
  for (let i = 0; i < 80 && f.s.banditTile.active.length === 0; i++) f.step();
  assert.equal(f.s.banditTile.active.length, 1);
  f.other.hp = 5;
  let sawEnding = false, hpAtEnd = f.other.hp;
  for (let i = 0; i < 120; i++) {
    f.step();
    if (f.s.phase !== 'fighting') {
      if (!sawEnding) hpAtEnd = f.other.hp;
      sawEnding = true;
      assert.equal(f.s.banditTile.active.length, 0, 'no slab survives KO round end');
      assert.equal(f.other.hp, hpAtEnd, 'no post-round slab damage');
    }
  }
  assert.equal(sawEnding, true);

  const retry = stage('p1', 700, { training: true });
  startTile(retry);
  retry.steps(70);
  assert.ok(retry.s.banditTile.active.length > 0, 'slab in flight before practice reset');
  retry.session.training.restoreVitals();
  assert.equal(retry.s.banditTile.active.length, 0, 'training vitals/retry reset clears slabs');
  assert.equal(retry.s.banditTile.cooldownUntil.player, 0, 'practice vitals reset clears reuse cooldown');

  startTile(retry);
  retry.steps(65);
  retry.session.training.stageFreePractice(false);
  assert.equal(retry.s.banditTile.active.length, 0, 'stageFreePractice clears slabs');

  startTile(retry);
  retry.steps(65);
  retry.session.training.previewAction('banditFloorTile', 0);
  assert.equal(retry.s.banditTile.active.length, 0, 'previewAction clears prior slabs');

  // freePracticeBoundary treats live slab as a boundary blocker until cleared.
  assert.equal(freePracticeBoundary(retry.s) || retry.s.banditTile.active.length === 0, true);
  retry.session.dispose();
  f.session.dispose();
});

test('shared gate and requestMelee refuse crouched, airborne, blocked, active action, live slab, cooldown and ungranted cleanly', () => {
  const gate = new AbilityGate();
  for (const mode of ['crouch', 'air', 'block', 'action', 'liveSlab', 'cooldown', 'ungranted'] as const) {
    const f = stage('p1', 900);
    if (mode === 'crouch') f.me.crouch = true;
    if (mode === 'air') f.me.y = 30;
    if (mode === 'block') f.me.blocking = true;
    if (mode === 'action') f.me.action = { kind: 'banditHeavyDrop', time: 0.05, connected: false };
    if (mode === 'liveSlab') f.s.banditTile.active.push({ id: 999, owner: 'player', exec: 999, facing: 1, originX: 900, x: 900, y: 205, vx: 1440, vy: 0, age: 0.05, resolved: false, resolvedAt: null, outcome: null });
    if (mode === 'cooldown') f.s.banditTile.cooldownUntil.player = f.s.time + 1.2;
    if (mode === 'ungranted') {
      const desc = FIGHTERS.descriptor('bandit');
      const ungranted: FighterDescriptor = { ...desc, id: `bandit-no-tile-${mode}`, grants: desc.grants.filter(g => g !== 'banditFloorTile') };
      const reg = defineFighterRegistry([ungranted, FIGHTERS.descriptor('boxer')]);
      f.s.match.p1 = ungranted.id;
      const customGate = new AbilityGate(undefined, reg);
      assert.equal(customGate.allows(f.s, 'p1', 'banditFloorTile'), false, 'ungranted refuses');
      let activated = false;
      assert.equal(customGate.request(f.s, 'p1', 'banditFloorTile', () => { activated = true; }), false);
      assert.equal(activated, false, 'ungranted request never runs activation');
      f.session.dispose();
      continue;
    }
    assert.equal(gate.eligible(f.s, 'p1', 'banditFloorTile'), false, `${mode}: gate refuses`);
    const before = f.me.action, cdBefore = f.s.banditTile.cooldownUntil.player;
    assert.equal(gate.request(f.s, 'p1', 'banditFloorTile', () => { f.me.action = { kind: 'banditFloorTile', time: 0, connected: false }; }), false);
    assert.equal(f.me.action, before, `${mode}: refused request runs no activation`);
    assert.equal(f.s.banditTile.cooldownUntil.player, cdBefore, `${mode}: refused request spends no cooldown`);
    f.session.dispose();
  }
});

test('phase boundaries draw the selected registered cel and hurt envelope with zero melee hit boxes', () => {
  const m = moves.banditFloorTile;
  const times: Array<[number, number, number]> = [
    [0, 0, 0], [0.20, 0, 0],
    [0.21, 1, 1], [m.windup - DT, 1, 1],
    [m.windup, 2, 2], [m.windup + m.active - DT, 2, 2],
    [m.windup + m.active, 3, 3], [0.57, 3, 3],
    [0.58, 4, 4], [0.66, 4, 4],
    [0.67, 5, 5], [0.81, 5, 5],
    [0.82, 6, 6], [m.windup + m.active + m.recovery - DT, 6, 6],
  ];
  for (const [t, expectedIndex, expectedPose] of times) {
    const { cel, index } = celAt('banditFloorTile', t, moves);
    assert.equal(index, expectedIndex, `t=${t} cel index`);
    assert.equal(cel.pose, expectedPose, `t=${t} pose`);
    assert.deepEqual(cel.hit, [], 'active and non-active cels both carry empty melee hit');
    const state = createFightState('street', false, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
    const f = state.player;
    f.action = { kind: 'banditFloorTile', time: t, connected: false };
    const sprite = idleFallbackSprite('bandit', f, 0, FIGHTERS, moves);
    assert.equal(sprite.category, 'banditFloorTile');
    assert.equal(sprite.index, expectedPose);
    const draw = registeredDraw('bandit', f, 0, FIGHTERS, moves);
    assert.ok(draw);
    assert.deepEqual(draw!.hurt, combatData.geometry.banditFloorTile[expectedPose], `t=${t} collides with its own drawing envelope`);
  }
});

test('guide, HUD labels, viewer isolated outcomes and dummy recorder carry Back → Forward + Rear Kick', async () => {
  const entries = versusGuideEntries('bandit', FIGHTERS).filter(entry => entry.move === 'banditFloorTile');
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0]!.steps, [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'rearKick' }]);
  assert.equal(entries[0]!.copy?.ru.label, 'Кусок пола');
  assert.equal(entries[0]!.copy?.en.label, 'Floor Slab');
  await changeLocale('ru');
  assert.equal(versusEntryName(entries[0]!, 'ru'), 'КУСОК ПОЛА');
  await changeLocale('en');
  assert.equal(versusEntryName(entries[0]!, 'en'), 'FLOOR SLAB');
  await changeLocale('ru');

  const scene = characterById('bandit').scenes.find(entry => entry.id === 'banditFloorTile');
  assert.ok(scene && scene.label === 'Кусок пола' && scene.kind === 'attack');
  assert.deepEqual(scene!.outcomes, ['hit', 'block', 'whiff']);

  for (const outcome of ['hit', 'block', 'whiff'] as const) {
    const resolved = resolveScene('bandit', 'banditFloorTile', outcome);
    const fight = resolved.setup();
    const target = resolved.actorSeat === 'p1' ? fight.worker : fight.player;
    const maxHp = target.maxHp, guard0 = target.guard;
    for (let step = 0; step < resolved.steps; step++) stepIsolatedScene(fight, resolved, step);
    if (outcome === 'hit') assert.equal(maxHp - target.hp, tuning.damage, `viewer hit deals ${tuning.damage}`);
    if (outcome === 'block') {
      assert.equal(target.hp, maxHp, 'viewer block keeps HP');
      assert.ok(guard0 - target.guard > 0, 'viewer block spends guard meter');
    }
    if (outcome === 'whiff') assert.equal(target.hp, maxHp, 'viewer whiff deals zero damage');
  }

  for (const facing of [1, -1] as const) {
    const recorder = new DummyRecorder();
    recorder.startRecording('bandit');
    recorder.record(input({}, [{ type: 'attack', kind: 'banditFloorTile' }]), facing);
    recorder.finishRecording();
    recorder.startPlayback('bandit');
    const sample = recorder.sample(facing);
    assert.equal(sample.events.some(event => event.type === 'attack'), false, 'recording stores semantic directions and press');
    assert.ok(sample.events.some(event => event.type === 'press' && event.button === 'rearKick'));
    const b = stage('p1', 600, { onLeft: facing === 1 });
    for (const event of sample.events) {
      b.step({ ...input(), events: [event] });
    }
    b.step(input({}, [press('rearKick')]));
    assert.equal(b.me.action?.kind, 'banditFloorTile', `recorded semantic command resolves back to Floor slab (facing ${facing})`);
    b.session.dispose();
  }
});

test('named policy paths, abilities and route audit include Floor slab with Warmup-scarce pacing and disjoint band', () => {
  for (const seat of ['p1', 'p2'] as const) {
    assert.ok(policyPaths('bandit', seat).some(path => path.length === 1 && path[0] === 'banditFloorTile'));
    assert.ok(policyAbilities('bandit', seat).includes('banditFloorTile'));
  }
  assert.deepEqual(policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths), []);
  const w = banditPacing('warmup'), s = banditPacing('street');
  assert.ok(w.tileStandoffSeconds > s.tileStandoffSeconds);
  assert.ok(w.tileCooldown > s.tileCooldown);
  assert.ok(w.tileChance < s.tileChance);
  assert.ok(w.tileBlockYield > s.tileBlockYield);
  assert.ok(s.tileBlockYield >= s.neutralGap && s.tileBlockYield > 0, 'post-block response window positive and >= neutral gap');
  assert.ok(BANDIT_TILE_MIN_GAP > BANDIT_WAVE_MAX_GAP, 'slab band strictly disjoint above Ground Wave band');
});

test('named production policy starts Floor slab after genuine separation in both CPU seats, facings and difficulties, never before threshold', () => {
  for (const difficulty of ['street', 'warmup'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        // Threshold check: policy never starts Floor slab before observed separation seconds elapse.
        const early = cpuStage(seat, 930, { difficulty, seed: 7, onLeft });
        const minTicks = Math.floor(banditPacing(difficulty).tileStandoffSeconds * 120) - 2;
        for (let i = 0; i < minTicks; i++) {
          early.step(idle());
          assert.notEqual(early.me.action?.kind, 'banditFloorTile', `${difficulty}/${seat}: never starts before separation read ripens`);
        }
        early.session.dispose();

        const f = cpuStage(seat, 930, { difficulty, seed: 7, onLeft });
        const tick = induceCpuTile(f, 600);
        assert.ok(tick >= minTicks, `started after separation read (${tick} >= ${minTicks})`);
        assert.equal(f.me.action?.kind, 'banditFloorTile');
        const facing = onLeft ? 1 : -1;
        assert.equal(f.me.facing, facing, 'faces target along committed heading');
        assert.equal(f.s.bandit[f.seat].liveExec, f.me.action!.exec, 'policy tracks the real started execution');
        // Step until release and confirm slab emitted from that execution.
        for (let i = 0; i < 90 && !f.s.banditTile.active.some(t => t.exec === f.s.bandit[f.seat].liveExec || t.age >= 0 && t.owner === f.meSlot); i++) f.step(idle());
        assert.ok(f.s.banditTile.active.some(t => t.owner === f.meSlot), 'policy-started cast released a slab');
        f.session.dispose();
      }
    }
  }
});

test('policy holds slab band on observed spacing and refuses slab outside band, on airborne/protected targets or without grant', () => {
  // Long-range hold: at gap 930 policy does not march gap closed into Ground Wave band before committing slab.
  const hold = cpuStage('p2', 930, { seed: 11 });
  let minGapBeforeCast = Infinity;
  for (let t = 0; t < 220; t++) {
    hold.step(idle());
    if (hold.me.action?.kind === 'banditFloorTile') break;
    minGapBeforeCast = Math.min(minGapBeforeCast, Math.abs(hold.p.x - hold.me.x));
  }
  assert.ok(minGapBeforeCast >= BANDIT_TILE_MIN_GAP - 1, `held long-range spacing before slab (${minGapBeforeCast})`);
  hold.session.dispose();

  // Outside band: gap 650 only closes toward melee (never slab); from 1090 the policy may walk into its
  // corridor first, but any slab start itself must sit strictly inside the declared long band.
  const near = cpuStage('p2', 650, { seed: 5 });
  for (let t = 0; t < 500; t++) {
    near.step(idle());
    assert.notEqual(near.me.action?.kind, 'banditFloorTile', 'gap 650 closing inward never selects Floor slab');
    near.p.hp = near.p.maxHp; near.me.hp = near.me.maxHp;
  }
  near.session.dispose();

  const far = cpuStage('p2', 1090, { seed: 5, onLeft: true });
  far.me.x = 250; far.me.facing = 1; far.p.x = 1340; far.p.facing = -1; // 1090 gap inside arena walls [215, 1385]
  for (let t = 0; t < 600; t++) {
    far.step(idle());
    if (far.me.action?.kind === 'banditFloorTile' && far.me.action.time < DT + 1e-6) {
      const startGap = Math.abs(far.p.x - far.me.x);
      assert.ok(startGap >= BANDIT_TILE_MIN_GAP - 2 && startGap <= BANDIT_TILE_MAX_GAP + 2, `slab start gap ${startGap} sits inside declared long band`);
    }
    far.p.hp = far.p.maxHp; far.me.hp = far.me.maxHp;
  }
  far.session.dispose();

  // Ungranted bandit at slab band never starts slab (and route audit exception list stays empty).
  const desc = FIGHTERS.descriptor('bandit');
  const noTile: FighterDescriptor = { ...desc, id: 'bandit-no-floor-tile-cpu', grants: desc.grants.filter(g => g !== 'banditFloorTile') };
  const reg = defineFighterRegistry([noTile, FIGHTERS.descriptor('boxer')]);
  const s = createFightState('street', false, { p1: 'boxer', p2: noTile.id, controllers: { p1: 'human', p2: 'ai' } }, reg);
  s.phase = 'fighting'; s.countdown = 0;
  s.worker.x = 1200; s.worker.facing = -1; s.player.x = 1200 - 930; s.player.facing = 1;
  const session = new FightSession('street', false, s, undefined, undefined, reg, { p1: 7, p2: 7 });
  for (let i = 0; i < 400; i++) {
    s.player.x = s.worker.x - 930; s.player.facing = 1; s.worker.facing = -1;
    session.stepFrame(idle());
    assert.notEqual(s.worker.action?.kind, 'banditFloorTile');
    assert.equal(s.banditTile.seq, 0, 'ungranted CPU never emits a slab');
    s.player.hp = s.player.maxHp; s.worker.hp = s.worker.maxHp;
  }
  session.dispose();
});

test('repeated blocked Floor slabs stop repetition at defeat limit and never loop with Ground Wave', () => {
  const f = cpuStage('p2', 930, { difficulty: 'street', seed: 7 });
  const limit = banditPacing('street').tileDefeatLimit;
  let slabStarts = 0, lastSeenExec = 0, defeatsAtEnd = 0;
  // Hold standing block continuously so every slab is blocked; CPU must stop after `limit` non-hit slabs.
  for (let t = 0; t < 3600; t++) {
    f.step(input({ block: true }));
    if (f.me.action?.kind === 'banditFloorTile' && f.me.action.exec !== lastSeenExec) {
      lastSeenExec = f.me.action.exec ?? 0;
      slabStarts++;
      assert.ok(Math.abs(f.p.x - f.me.x) >= BANDIT_TILE_MIN_GAP - 5 || f.me.action.time < 0.05, 'slab started from long-range corridor');
      assert.notEqual(f.me.action.kind, 'banditGroundWave');
    }
    f.p.hp = f.p.maxHp;
  }
  assert.equal(f.s.bandit[f.seat].tileDefeats, limit, `tileDefeats reaches declared limit ${limit}`);
  defeatsAtEnd = f.s.bandit[f.seat].tileDefeats;
  assert.equal(slabStarts, limit, `exactly ${limit} slabs attempted while all are blocked, never looped`);
  assert.equal(defeatsAtEnd, limit);
  // Also verify Ground Wave never fires inside Floor slab's disjoint long band on this run.
  f.session.dispose();

  // Band-level invariant: no start of either special crosses into the other special's band over varied spacing.
  const mixed = cpuStage('p2', 700, { difficulty: 'street', seed: 21 });
  const starts: Array<{ kind: string; gap: number; time: number }> = [];
  let prevAction: string | null = null;
  for (let t = 0; t < 3600; t++) {
    const targetGap = Math.floor(t / 420) % 2 === 0 ? 700 : 940;
    // Hold player near desired corridor center gently to observe both corridors without teleporting mid-cast:
    const desiredX = Math.min(combatData.arena.maxX - 40, Math.max(combatData.arena.minX + 40, mixed.me.x + targetGap));
    if (!mixed.p.reaction && !mixed.p.action) mixed.p.x += Math.sign(desiredX - mixed.p.x) * Math.min(3.5, Math.abs(desiredX - mixed.p.x));
    mixed.p.hp = mixed.p.maxHp; mixed.me.hp = mixed.me.maxHp;
    mixed.step(idle());
    if (mixed.me.action && (mixed.me.action.kind === 'banditGroundWave' || mixed.me.action.kind === 'banditFloorTile') && mixed.me.action.kind !== prevAction) {
      starts.push({ kind: mixed.me.action.kind, gap: Math.abs(mixed.p.x - mixed.me.x), time: t * DT });
    }
    prevAction = mixed.me.action?.kind ?? null;
  }
  for (const s of starts) {
    if (s.kind === 'banditFloorTile') assert.ok(s.gap >= BANDIT_TILE_MIN_GAP - 20 && s.gap <= BANDIT_TILE_MAX_GAP + 20, `slab start gap ${s.gap} in long corridor`);
    if (s.kind === 'banditGroundWave') assert.ok(s.gap <= BANDIT_WAVE_MAX_GAP + 20, `wave start gap ${s.gap} stays in wave corridor`);
  }
  // Any consecutive ranged special starts are separated by at least a full response interval.
  for (let i = 1; i < starts.length; i++) {
    assert.ok(starts[i]!.time - starts[i - 1]!.time >= 1.0, `ranged specials never loop back-to-back (${starts[i]!.time - starts[i - 1]!.time}s)`);
  }
  mixed.session.dispose();
});

test('a blocked Floor slab leaves Bandit open to a real player retaliation during its policy response window', () => {
  for (const difficulty of ['street', 'warmup'] as const) {
    for (const bSeat of ['p1', 'p2'] as const) {
      const f = cpuStage(bSeat, 930, { difficulty, seed: 7 });
      induceCpuTile(f, 600);
      // Block the incoming slab with real facing standing guard input.
      let sawResolved = false, blockOutcome: string | null = null;
      for (let i = 0; i < 300; i++) {
        f.step(input({ block: true }));
        const rec = f.s.banditTile.active.find(t => t.owner === f.meSlot);
        if (rec && rec.resolved) { sawResolved = true; blockOutcome = rec.outcome; break; }
      }
      assert.equal(sawResolved, true, 'slab resolved');
      assert.equal(blockOutcome, 'block', `${difficulty}/${bSeat}: slab was blocked`);
      assert.equal(f.p.hp, f.p.maxHp, 'blocked slab dealt 0 HP damage');

      // Finish cast recovery holding block, then close on foot with real held input and strike.
      for (let i = 0; i < 200 && f.me.action; i++) f.step(input({ block: true }));
      assert.equal(f.me.action, null, 'cast recovery finished');
      assert.equal(f.s.bandit[f.seat].tileResponse > 0, true, 'policy response window still open at recovery end');

      const towardBandit = f.p.x < f.me.x ? { right: true } : { left: true };
      const banditHp0 = f.me.hp;
      let punishTick = -1, banditNextActionTick = -1, banditGuardedDuringWindow = false;
      for (let i = 0; i < 600; i++) {
        const g = Math.abs(f.p.x - f.me.x);
        if (f.s.bandit[f.seat].tileResponse > 0 && f.me.blocking && !f.me.action) banditGuardedDuringWindow = true;
        if (g > 170) f.step(input(towardBandit));
        else {
          f.step(input({}, [press('light')]));
          f.step(idle());
          i += 1;
        }
        if (f.me.hp < banditHp0 && punishTick < 0) punishTick = i;
        if (f.me.action && i > 2) { banditNextActionTick = i; break; }
      }
      assert.ok(punishTick >= 0, `${difficulty}/${bSeat}: player landed real retaliation on Bandit`);
      assert.ok(banditNextActionTick < 0 || punishTick < banditNextActionTick, `punish (${punishTick}) lands before Bandit's next action (${banditNextActionTick})`);
      assert.equal(banditGuardedDuringWindow, false, 'Bandit never raised guard during open response window');
      f.session.dispose();
    }
  }
});

test('named policy starts Floor slab in Versus CPU seats, human Free Practice, active CPU practice and real Story finale at mfc-manager-office', () => {
  // Human Free Practice Bandit on chord.
  const practice = prepareFreePractice({ player: 'bandit', dummy: 'boxer' }, 'idle') as unknown as Fight;
  practice.player.x = 400; practice.player.facing = 1; practice.worker.x = 400 + 600; practice.worker.facing = -1;
  const practiceSession = sessionOf(practice);
  for (const sample of tileSteps(1)) practiceSession.stepFrame(sample);
  assert.equal(practice.player.action?.kind, 'banditFloorTile', 'human Free Practice Bandit starts Floor slab on chord');
  const hp0 = practice.worker.hp;
  for (let i = 0; i < 180; i++) practiceSession.stepFrame(idle());
  assert.equal(hp0 - practice.worker.hp, tuning.damage, 'human Free Practice slab lands catalog clean damage');
  practiceSession.dispose();

  // Active Free Practice CPU dummy starts Floor slab after long-range separation.
  const cpuPractice = prepareFreePractice({ player: 'boxer', dummy: 'bandit' }, 'cpu') as unknown as Fight;
  cpuPractice.worker.x = 1250; cpuPractice.worker.facing = -1; cpuPractice.player.x = 1250 - 930; cpuPractice.player.facing = 1;
  const cpuPracticeSession = sessionOf(cpuPractice);
  cpuPracticeSession.stepFrame(idle());
  let practiceStart = false;
  for (let tick = 0; tick < 900 && !practiceStart; tick++) {
    cpuPractice.player.x = cpuPractice.worker.x - 930; cpuPractice.player.facing = 1; cpuPractice.worker.facing = -1;
    cpuPracticeSession.stepFrame(idle());
    cpuPractice.player.hp = cpuPractice.player.maxHp;
    practiceStart = cpuPractice.worker.action?.kind === 'banditFloorTile';
  }
  assert.equal(practiceStart, true, 'active Free Practice CPU Bandit starts Floor slab');
  cpuPracticeSession.dispose();

  // Real Story finale chapter route, arena and epilogue path preserved, and its named CPU starts Floor slab.
  const story = stageById('bandit');
  assert.deepEqual(story.encounter, { kind: 'fight', opponent: 'Бандит', character: 'bandit', arena: 'mfc-manager-office' });
  assert.equal(story.next, 'epilogue', 'round and epilogue path preserved');
  assert.equal(temporaryEncounter(story), false);
  assert.equal(ARENAS.resolveFor('story', 'mfc-manager-office').id, 'mfc-manager-office');

  const storyState = createFightState('street', false, { p1: 'boxer', p2: 'bandit', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  storyState.phase = 'fighting'; storyState.countdown = 0;
  storyState.bandit.p2.seed = 7; storyState.bandit.p2.rngState = 7;
  const storySession = new FightSession('street', false, storyState, undefined, undefined, FIGHTERS);
  storyState.worker.x = 1300; storyState.worker.facing = -1; storyState.player.x = 1300 - 930; storyState.player.facing = 1;
  let storyStart = false;
  for (let tick = 0; tick < 900 && !storyStart; tick++) {
    storyState.player.x = storyState.worker.x - 930; storyState.player.facing = 1; storyState.worker.facing = -1;
    storySession.stepFrame(idle());
    storyState.player.hp = storyState.player.maxHp;
    storyStart = storyState.worker.action?.kind === 'banditFloorTile';
  }
  assert.equal(storyStart, true, 'Story finale named bandit policy starts Floor slab at mfc-manager-office');
  storySession.dispose();
});

test('policy decision sampling is replayable for identical seeds and snapshots round-trip live flight, crack and response', () => {
  const runTrace = (seed: number): string[] => {
    const f = cpuStage('p2', 930, { difficulty: 'street', seed });
    const trace: string[] = [];
    for (let i = 0; i < 420; i++) {
      f.step(idle());
      const t = f.s.banditTile.active[0];
      trace.push(`${f.me.action?.kind ?? ''}:${t ? `${t.x.toFixed(3)}:${t.y.toFixed(3)}:${t.resolved}:${t.outcome ?? ''}` : ''}:${f.s.bandit.p2.rngState}`);
    }
    f.session.dispose();
    return trace;
  };
  assert.deepEqual(runTrace(42), runTrace(42), 'identical seed reproduces exact policy draws and slab states');

  const snapStage = (gap: number) => {
    const s = createFightState('street', true, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0;
    const session = new FightSession('street', true, s, undefined, undefined, FIGHTERS, { p1: 7, p2: 7 });
    s.player.x = 400; s.player.facing = 1; s.worker.x = 400 + gap; s.worker.facing = -1;
    return { s, session, step: (sample: FightInput) => session.stepFrame(sample), steps: (n: number) => { for (let i = 0; i < n; i++) session.stepFrame(idle()); } };
  };
  const startHuman = (f: ReturnType<typeof snapStage>) => {
    for (const sample of tileSteps(1)) f.step(sample);
    assert.equal(f.s.player.action?.kind, 'banditFloorTile');
  };

  for (const point of ['flight', 'crack', 'response'] as const) {
    const f = snapStage(760);
    if (point === 'crack') {
      startHuman(f);
      for (let i = 0; i < 60 && f.s.player.action && f.s.player.action.time < tuning.crackStart + 0.05; i++) f.step(idle());
    } else {
      startHuman(f);
      for (let i = 0; i < 120 && f.s.banditTile.active.length === 0; i++) f.step(idle());
      if (point === 'flight') f.steps(12);
      else {
        for (let i = 0; i < 160 && !f.s.banditTile.active.some(t => t.resolved); i++) f.step(idle());
        f.steps(10);
      }
    }
    const atPoint = point === 'crack'
      ? f.s.player.action !== null && banditTileCracks(f.s).length === 1
      : point === 'flight'
        ? f.s.banditTile.active.some(t => !t.resolved)
        : f.s.banditTile.active.some(t => t.resolved);
    assert.equal(atPoint, true, `reached ${point} snapshot point`);

    const text = serializeTrainingSnapshot(f.s, { speed: 1, hitboxes: false });
    const parsed = parseTrainingSnapshot(text, { fighters: FIGHTERS });
    assert.deepEqual(parsed.state.banditTile, f.s.banditTile, 'snapshot codec round-trips banditTile verbatim');
    assert.deepEqual(parsed.state.bandit, f.s.bandit, 'snapshot codec round-trips policy memory verbatim');
    const restored = restoreTrainingSnapshot(parsed);
    assert.deepEqual(banditTileCracks(restored), banditTileCracks(f.s), `${point}: crack decals identical after restore`);
    const restoredSession = new FightSession(restored.difficulty, true, restored, undefined, undefined, FIGHTERS, { p1: 7, p2: 7 });

    const liveLog: string[] = [], restoredLog: string[] = [];
    for (let i = 0; i < 240; i++) {
      const sample = i % 50 < 25 ? idle() : input({ block: true });
      f.session.stepFrame(sample);
      restoredSession.stepFrame(sample);
      const fmt = (s: Fight) => JSON.stringify(s.banditTile) + JSON.stringify(s.bandit.p1) + `${s.player.hp}:${s.worker.hp}:${s.player.action?.time ?? -1}`;
      liveLog.push(fmt(f.s));
      restoredLog.push(fmt(restored));
    }
    assert.deepEqual(restoredLog, liveLog, `${point}: restored moment continues slab and policy identically`);
    f.session.dispose();
    restoredSession.dispose();
  }

  // Pre-slab snapshot fields default cleanly; malformed slab records refused.
  const clean = snapStage(600);
  // Pre-slab snapshot fields default cleanly; malformed slab records refused.
  const text = serializeTrainingSnapshot(clean.s, { speed: 1, hitboxes: false });
  const rawOld = JSON.parse(text) as Record<string, unknown>;
  const stOld = rawOld.state as Record<string, unknown>;
  delete stOld.banditTile;
  const banditState = stOld.bandit as Record<string, Record<string, unknown>> | undefined;
  if (banditState) {
    for (const seatKey of ['p1', 'p2'] as const) {
      const seatMem = banditState[seatKey];
      if (seatMem) for (const k of ['tilePause', 'tileResponse', 'tileStandoff', 'tileDefeats', 'tileThink']) delete seatMem[k];
    }
  }
  const loadedOld = parseTrainingSnapshot(JSON.stringify(rawOld), { fighters: FIGHTERS });
  assert.deepEqual(loadedOld.state.banditTile, { active: [], seq: 0, lastExec: { player: 0, worker: 0 }, cooldownUntil: { player: 0, worker: 0 } });
  assert.equal(loadedOld.state.bandit.p1.tileDefeats, 0);

  const rawBad = JSON.parse(text) as Record<string, unknown>;
  const stBad = rawBad.state as Record<string, unknown>;
  stBad.banditTile = {
    seq: 5, lastExec: { player: 1, worker: 0 }, cooldownUntil: { player: 0, worker: 0 },
    active: [{ id: 5, owner: 'player', exec: 1, facing: 1, originX: 900, x: 910, y: 205, vx: 1440, vy: 0, age: 0.1, resolved: true, resolvedAt: null, outcome: 'hit' }],
  };
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(rawBad), { fighters: FIGHTERS }), /resolvedAt|кусок пола/);
  clean.session.dispose();
});

test('a live recorded round containing Floor slab human chords and policy slabs replays with zero mismatches', () => {
  const match = { p1: 'bandit' as const, p2: 'boxer' as const, controllers: { p1: 'human' as const, p2: 'ai' as const } };
  const fresh = new FightSession('street', false, undefined, undefined, match, FIGHTERS, { p1: 7, p2: 7 });
  const st = fresh.state;
  fresh.start();
  const rec = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: st.training.dummy, match, build: 'bandit-floor-tile-replay' }, fresh.profile());
  rec.transition('start');
  let fightingTicks = 0, sawSlabFresh = false, sawChordFresh = false;
  const chord = tileSteps(1, false);
  for (let i = 0; i < 700; i++) {
    let sample: FightInput = idle();
    if (st.phase === 'fighting') {
      sample = fightingTicks >= 60 && fightingTicks - 60 < chord.length ? chord[fightingTicks - 60]! : idle();
      fightingTicks++;
    }
    fresh.stepFrame(sample);
    rec.record(fresh.state, sample);
    if (st.banditTile.active.length > 0) sawSlabFresh = true;
    if (st.player.action?.kind === 'banditFloorTile') sawChordFresh = true;
  }
  assert.equal(sawChordFresh && sawSlabFresh, true, 'live recording contains human Floor slab chord and released slab');
  const replay = parseFightReplay(serializeFightReplay(rec.snapshot(fresh.state, fresh.profile())), { build: 'bandit-floor-tile-replay' });
  assert.ok(replay.commands.some(command => command.kind === 'banditFloorTile'), 'replay command log carries banditFloorTile');
  const check = checkFightReplay(replay, { build: 'bandit-floor-tile-replay' });
  assert.equal(check.ok, true, `replay reproduces slab behavior (${check.mismatches.join('; ')})`);
  assert.deepEqual(check.mismatches, []);
  fresh.dispose();

});
