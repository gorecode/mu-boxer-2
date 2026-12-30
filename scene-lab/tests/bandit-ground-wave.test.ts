import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ATTACK_IDS, BANDIT_ATTACK_IDS, RANGED_ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, type FighterDescriptor } from '../src/fight/fighters.ts';
import { AbilityGate } from '../src/fight/abilities.ts';
import { celAt, moves, poseLimit, strikeStarts } from '../src/fight/moves.ts';
import { lightHandOf, meleeRoute } from '../src/fight/commands.ts';
import { BANDIT_POSE_REGISTRATION, poseContactBoxes, registeredClipPose } from '../src/fight/pose-registration.ts';
import { spriteSets, validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { idleFallbackSprite, registeredDraw } from '../src/fight/boxer-animation.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput, seatRuntime } from '../src/fight/state.ts';
import { resolveEventSound } from '../src/audio/synth.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { DummyRecorder } from '../src/fight/dummy-recorder.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { freePracticeBoundary } from '../src/fight/free-practice.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { checkFightReplay, FightReplayRecorder, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { policyAbilities, policyPaths } from '../src/fight/cpu-policy.ts';
import { policyRouteAudit, PRODUCTION_HUMAN_ONLY } from '../src/fight/officer-routes.ts';
import { BANDIT_WAVE_MAX_GAP, BANDIT_WAVE_MIN_GAP, banditPacing } from '../src/fight/bandit-brain.ts';
import { banditWaveBox } from '../src/fight/projectiles.ts';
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
 * Bandit's Two-fist floor shockwave («Взрывная волна», #1126): pinned specials-v1
 * art at 8e40da65 (idle-a, slam-load, slam-hit, reused crouch plus the separate
 * `fx/wave.png` layer sprite), emitted once at the knuckle-floor windup boundary
 * through `projectile.banditWave` as one bounded forward floor hazard with jump
 * and low block as answers, no melee strike at the fists, startup interruption
 * gate, post-emission independence from Bandit, wall/range/TTL despawn without
 * reflection, single contact, KO/retry cleanup, moment/replay support, and the
 * named production `bandit` policy's observed standoff commitment.
 */

const DT = 1 / 120;
const SOURCE_REVISION = '8e40da6592e39c32f3042b4ac9146d1f765c2b79';
const NINE_NORMALS = [
  'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress',
  'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep',
] as const;

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const tuning = combatData.projectile.banditWave;

interface CelRecord {
  key: string; index: number; pose: string;
  source: string; source_revision: string; source_sha256: string;
  source_sheet?: string; source_sheet_sha256?: string;
  calibration: number;
  runtime: string; runtime_sha256: string;
  decoded_rgba_sha256: string; rgba_matches_source: boolean;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  sole_above_anchor: number; crown: number;
  hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
  knuckles_scene?: { near: { x: number; height: number }; far: { x: number; height: number } };
}

interface WaveSpriteRecord {
  source: string; source_sha256: string; source_revision: string;
  runtime: string; runtime_sha256: string; worldScale: number;
  worldWidth: number; worldHeight: number;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
}

const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/bandit-ground-wave-v1/runtime-assets.json', import.meta.url), 'utf8')) as {
  cels: CelRecord[]; wave_sprite: WaveSpriteRecord; calibration: number; source_revision: string;
};
const manifest = validateSpriteManifest(manifestJson);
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

function waveSteps(facing: number, holdForward = false, stepHold = 2): FightInput[] {
  const back = facing === 1 ? { left: true } : { right: true };
  const forward = facing === 1 ? { right: true } : { left: true };
  const last = holdForward ? forward : {};
  return [
    ...Array.from({ length: stepHold }, () => input(back)),
    input(), input(),
    ...Array.from({ length: stepHold }, () => input(forward)),
    input(last), input(last, [press('heavy')]),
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
  /** Steps with `waveInput` for Bandit and `otherInput` for the opponent (both human controllers). */
  step: (waveInput?: FightInput, otherInput?: FightInput) => void;
  steps: (count: number, waveInput?: FightInput, otherInput?: FightInput) => void;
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
    s[meSlot].x = 700; s[meSlot].facing = 1; s[otherSlot].x = 700 + gap; s[otherSlot].facing = -1;
  } else {
    s[meSlot].x = 700 + gap; s[meSlot].facing = -1; s[otherSlot].x = 700; s[otherSlot].facing = 1;
  }
  const step = (waveInput = idle(), otherInput = idle()) => {
    if (seat === 'p1') session.stepRound({ p1: waveInput, p2: otherInput });
    else session.stepRound({ p1: otherInput, p2: waveInput });
  };
  return {
    s, session, seat, meSlot, otherSlot, me: s[meSlot], other: s[otherSlot], step,
    steps: (count, waveInput = idle(), otherInput = idle()) => { for (let i = 0; i < count; i++) step(waveInput, otherInput); },
  };
}

function startWave(f: Fixture, holdForward = false): number {
  const rootBefore = f.me.x;
  for (const sample of waveSteps(f.me.facing, holdForward)) f.step(sample);
  assert.equal(f.me.action?.kind, 'banditGroundWave', 'chord started Ground Wave');
  return rootBefore;
}

/** Steps a live CPU Bandit (`controllers` AI on `seat`) with human input on the other seat. */
function cpuStage(banditSeat: Seat, gap: number, options: { difficulty?: Difficulty; seed?: number; onLeft?: boolean; training?: boolean; matchId?: string } = {}) {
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
  if (onLeft) { s[meSlot].x = 500; s[meSlot].facing = 1; s[otherSlot].x = 500 + gap; s[otherSlot].facing = -1; }
  else { s[meSlot].x = 500 + gap; s[meSlot].facing = -1; s[otherSlot].x = 500; s[otherSlot].facing = 1; }
  const me = s[meSlot], p = s[otherSlot];
  const step = (humanSample: FightInput = idle()) => {
    if (banditSeat === 'p1') session.stepRound({ p1: idle(), p2: humanSample });
    else session.stepFrame(humanSample);
  };
  return { s, session, seat: banditSeat, me, p, step, meSlot, otherSlot };
}

/** Starts Ground Wave through the production policy by holding an idle mid/far standoff until it commits. */
function induceCpuWave(f: ReturnType<typeof cpuStage>, maxTicks = 600): number {
  for (let tick = 0; tick < maxTicks; tick++) {
    f.step(idle());
    if (f.me.action?.kind === 'banditGroundWave') return tick;
    f.p.hp = Math.max(f.p.hp, f.p.maxHp); f.me.hp = Math.max(f.me.hp, f.me.maxHp);
  }
  throw new Error(`policy never started banditGroundWave within ${maxTicks} ticks (gap ${Math.abs(f.p.x - f.me.x)})`);
}

test('Ground Wave joins the released Bandit catalog as a ranged floor-hazard cast with all nine normals intact', () => {
  assert.equal(RULES_IDENTITY_VERSION, 180);
  assert.ok(ATTACK_IDS.includes('banditGroundWave'));
  assert.ok(RANGED_ATTACK_IDS.includes('banditGroundWave'), 'wave resolves through the live floor hazard, not melee strike zones');
  assert.deepEqual(BANDIT_ATTACK_IDS, [...NINE_NORMALS, 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow']);
  assert.deepEqual([...fighterAttackGrants('bandit')], [...NINE_NORMALS, 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow']);
  assert.deepEqual(meleeRoute('banditGroundWave'), { stance: 'standing', entry: 'standalone', transition: 'hold' });
  assert.equal(lightHandOf('banditGroundWave'), null, 'the special never spends a light hand slot');
  assert.equal(poseLimit('banditGroundWave'), spriteSets.banditGroundWave.count - 1);

  const m = moves.banditGroundWave;
  assert.ok(m.cels.every(cel => cel.hit.length === 0), 'no cel of the cast carries a melee strike zone');
  assert.equal(m.damage, 0);
  assert.equal(m.level, 'low');
  assert.equal(m.windup, tuning.release, 'release boundary is the exact windup end');
  assert.equal(m.windup, 0.26);
  assert.equal(m.active, 0.12);
  for (let t = 0; t <= m.windup + m.active + m.recovery; t += DT) assert.deepEqual(celAt('banditGroundWave', t, moves).cel.hit, [], 'no melee hit box at any clip time');
  assert.deepEqual(strikeStarts('banditGroundWave', m.cels), [], 'ranged clip exposes no melee strike indices');

  // Wave tuning catalog bounds and cross-checks.
  assert.equal(tuning.level, 'low');
  assert.equal(tuning.maxActivePerOwner, 1);
  assert.ok(tuning.ttl > m.windup + m.active + m.recovery);
  assert.ok(tuning.ttl * tuning.forwardSpeed >= tuning.range);
  assert.ok(banditWaveBox(500, 1).bottom === 0 && banditWaveBox(500, -1).top === tuning.hitTop);
  const boxR = banditWaveBox(500, 1), boxL = banditWaveBox(500, -1);
  assert.ok(Math.abs(boxR.right - (500 + tuning.hitFar)) < 1e-9 && Math.abs(boxL.left - (500 - tuning.hitFar)) < 1e-9);
});

test('the asset ledger binds pinned sources, source sheets, SHA-256, calibration and lossless WebP runtime art', () => {
  assert.equal(ledger.source_revision, SOURCE_REVISION);
  assert.equal(ledger.calibration, 1);
  assert.deepEqual(ledger.cels.map(record => record.pose), ['idle-a', 'slam-load', 'slam-hit', 'crouch']);
  for (const record of ledger.cels) {
    const sourceBytes = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(sha256(sourceBytes), record.source_sha256, `${record.pose} source PNG hash`);
    assert.equal(pinnedSums.get(`poses/${record.pose}.png`), record.source_sha256);
    assert.equal(record.source_revision, SOURCE_REVISION);
    assert.equal(record.calibration, 1);
    assert.equal(record.rgba_matches_source, true);
    assert.ok(Math.abs(record.sole_above_anchor) <= 8, `${record.pose} sole sits on the floor line`);
    if (record.source_sheet) {
      assert.equal(record.source_sheet_sha256, pinnedSums.get(record.source_sheet.replace('handoff/fighters/bandit/specials-v1/', '')));
    }
    const runtimeBytes = readFileSync(new URL(`../../${record.runtime}`, import.meta.url));
    assert.equal(runtimeBytes.subarray(0, 4).toString('ascii'), 'RIFF', `${record.pose} runtime WebP hydrated`);
    assert.equal(runtimeBytes.subarray(8, 12).toString('ascii'), 'WEBP');
    assert.equal(sha256(runtimeBytes), record.runtime_sha256, `${record.pose} runtime WebP sha256 matches ledger`);
  }
  const ws = ledger.wave_sprite;
  const waveSource = readFileSync(new URL(`../../${ws.source}`, import.meta.url));
  assert.equal(sha256(waveSource), ws.source_sha256);
  assert.equal(pinnedSums.get('fx/wave.png'), ws.source_sha256);
  assert.equal(baseSums.get('poses/idle-a.png'), ledger.cels[0]!.source_sha256);
  assert.equal(baseSums.get('poses/crouch.png'), ledger.cels[3]!.source_sha256);
  const waveRuntime = readFileSync(new URL(`../../${ws.runtime}`, import.meta.url));
  assert.equal(sha256(waveRuntime), ws.runtime_sha256);
  assert.equal(ws.registration.anchorX, 347);
  assert.equal(ws.registration.anchorY, 133);
  assert.equal(ws.registration.scale, 0.333333);
  assert.ok(ws.worldHeight <= tuning.hitTop + 4, 'collision height sits on the drawn wave crest');

  assert.deepEqual(manifest.banditGroundWave, ledger.cels.map(record => record.registration));
  assert.deepEqual(manifest.banditGroundWave[0], manifest.bandit[0], 'idle-a binds base idle registration');
  assert.deepEqual(manifest.banditGroundWave[3], manifest.bandit[6], 'crouch binds base crouch registration');
  assert.deepEqual(manifest.banditWaveFx, [ws.registration]);

  // Measured per-cel hurt envelopes match pose registration and knuckle-floor geometry.
  for (let pose = 0; pose < 4; pose++) {
    const binding = registeredClipPose(BANDIT_POSE_REGISTRATION, 'banditGroundWave', pose);
    assert.equal(binding.set, 'banditGroundWave');
    assert.equal(binding.frame, pose);
    assert.deepEqual(poseContactBoxes(binding.contact), combatData.geometry.banditGroundWave[pose]);
  }
  const slamLoad = ledger.cels[1]!, slamHit = ledger.cels[2]!;
  assert.ok(slamLoad.crown > slamHit.crown + 60, 'raised fists load is visibly taller than knuckles-on-floor release');
  assert.ok(slamHit.knuckles_scene!.near.height >= 0 && slamHit.knuckles_scene!.near.height <= 12);
  assert.ok(slamHit.knuckles_scene!.far.height >= 0 && slamHit.knuckles_scene!.far.height <= 12);
  assert.ok(slamHit.crown < 260, 'knuckles-on-floor hurt silhouette is genuinely low');
});

test('real human Back → Forward + Heavy starts once in both seats, both facings, forward held or released, and consumes taps', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      for (const holdForward of [false, true]) {
        const f = stage(seat, 520, { onLeft });
        f.step(idle());
        for (const sample of waveSteps(f.me.facing, holdForward)) f.step(sample);
        assert.equal(f.me.action?.kind, 'banditGroundWave', `${seat}/${onLeft}/hold=${holdForward} starts Ground Wave`);
        const commands = seatRuntime(f.s, seat).commands;
        assert.equal(commands.backForward, -Infinity, 'backForward stamp consumed');
        assert.equal(commands.forwardTap, -Infinity, 'forwardTap stamp consumed');
        assert.equal(commands.forwardDouble, -Infinity, 'forwardDouble stamp consumed');
        assert.equal(commands.backTap, -Infinity, 'backTap stamp consumed');
        const castRootX = f.me.x;
        f.steps(80, idle(), idle());
        assert.equal(f.me.x, castRootX, 'both feet stay planted throughout the cast itself');
        f.session.dispose();
      }
    }
  }
});

test('release boundary is exact: no wave during raised-fist load, one wave at knuckle floor on committed origin and heading', () => {
  for (const onLeft of [true, false]) {
    const f = stage('p1', 600, { onLeft });
    for (const sample of waveSteps(f.me.facing)) {
      f.step(sample);
      assert.equal(f.s.banditWave.active.length, 0, 'no wave during chord frames');
    }
    assert.equal(f.me.action?.kind, 'banditGroundWave');
    // Advance strictly inside windup.
    let guard = 0;
    while (f.me.action && f.me.action.time < tuning.release - DT && guard++ < 60) {
      f.step(idle());
      assert.equal(f.s.banditWave.active.length, 0, `still in windup at t=${f.me.action?.time.toFixed(4)}`);
      if (f.me.action) assert.equal(celAt('banditGroundWave', f.me.action.time, moves).cel.pose, 1, 'load pose is slam-load');
    }
    const rootAtRelease = f.me.x, facingAtRelease = f.me.facing;
    // Step until release boundary is crossed.
    let releaseSteps = 0;
    while (f.s.banditWave.active.length === 0 && releaseSteps++ < 20) f.step(idle());
    assert.equal(f.s.banditWave.active.length, 1, 'exactly one wave emitted at knuckle release');
    const wave = f.s.banditWave.active[0]!;
    assert.equal(wave.owner, f.meSlot);
    assert.equal(wave.originX, rootAtRelease + facingAtRelease * tuning.launchAhead);
    assert.equal(wave.x, wave.originX, 'wave sits at its exact origin on the release step');
    assert.equal(wave.facing, facingAtRelease);
    assert.equal(wave.age, 0);
    assert.equal(wave.resolved, false);
    const events = f.s.events;
    // Keep stepping: fixed direction, fixed origin, constant catalog speed on the unfrozen clock.
    f.s.worker.action = null;
    f.me.facing = (facingAtRelease * -1) as 1 | -1; // Bandit turns after emission: wave never re-aims.
    let prevX = wave.x;
    for (let i = 0; i < 10; i++) {
      f.step(idle());
      if (!f.s.banditWave.active.includes(wave)) break;
      assert.ok(wave.facing === facingAtRelease && wave.originX === rootAtRelease + facingAtRelease * tuning.launchAhead);
      const dx = (wave.x - prevX) * facingAtRelease;
      assert.ok(Math.abs(dx - tuning.forwardSpeed * DT) < 1e-6, `step travel ${dx} matches speed * dt`);
      assert.ok(Math.abs(wave.x - wave.originX) <= tuning.range + 1e-6, 'wave never travels past declared range');
      prevX = wave.x;
    }
    void events;
    f.session.dispose();
  }
});

test('a released Ground Wave has one outcome sound and no melee whiff, even after its sprite has faded', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const outcome of ['body', 'blocked', 'expire'] as const) {
      const f = stage(seat, 560, { onLeft: seat === 'p1' });
      startWave(f);
      const results: string[] = [];
      for (let i = 0; i < 210; i++) {
        if (outcome === 'expire') { f.other.y = 140; f.other.vy = 0; }
        f.step(idle(), outcome === 'blocked' ? input({ block: true, down: true }) : idle());
        for (const event of f.s.events) {
          assert.ok(event.type !== 'miss' || event.target !== f.meSlot, 'cast recovery must stay silent');
          if (event.type !== 'projectile') continue;
          const phase = event.projectile.outcome ?? event.projectile.phase;
          results.push(`${phase}:${resolveEventSound(event)?.kind}`);
        }
      }
      assert.ok(!f.s[f.meSlot].action);
      assert.equal(f.s.banditWave.active.length, 0);
      assert.deepEqual(results, ['spawn:whiff', outcome === 'expire' ? 'expire:whiff' : `${outcome}:impact`]);

      // A previous release must not silence the next melee miss.
      f.step(input({}, [press('light')]));
      assert.equal(f.me.action?.kind, 'banditNearStraight');
      let misses = 0;
      for (let i = 0; i < 160; i++) {
        f.step();
        misses += f.s.events.filter(e => e.type === 'miss' && e.target === f.meSlot).length;
      }
      assert.equal(misses, 1);
      f.session.dispose();
    }
  }
});

test('startup interruption before knuckle release prevents emission completely', () => {
  // Real opponent kick interrupting inside the load phase.
  const f = stage('p1', 250);
  for (const sample of waveSteps(1)) f.step(sample);
  assert.equal(f.me.action?.kind, 'banditGroundWave');
  let interrupted = false;
  for (let i = 0; i < 260; i++) {
    const otherSample = i === 0 ? input({}, [press('leadKick')]) : idle();
    f.step(idle(), otherSample);
    assert.ok(!f.s.events.some(e => e.type === 'miss' && e.target === f.meSlot), 'interrupted windup stays silent');
    if (f.me.hp < f.me.maxHp) interrupted = true;
    if (interrupted) {
      assert.equal(f.s.banditWave.active.length, 0, `no wave after pre-release interrupt (step ${i})`);
    }
  }
  assert.equal(interrupted, true, 'opponent kick landed during the startup window');
  assert.equal(f.s.banditWave.lastExec[f.meSlot], 0, 'interrupted execution never emitted');
  f.session.dispose();

  // Caster stunned/dropped directly mid-load also spawns nothing.
  const g = stage('p2', 300, { onLeft: false });
  startWave(g);
  g.step(idle());
  assert.equal(g.s.banditWave.active.length, 0);
  g.me.action = null; g.me.stun = 0.3; g.me.reaction = 'light';
  g.steps(200);
  assert.equal(g.s.banditWave.active.length, 0, 'cancelled windup never emits a wave later');
  g.session.dispose();
});

test('after emission the wave finishes its one lifecycle even if Bandit is subsequently hit', () => {
  const f = stage('p1', 700);
  startWave(f);
  for (let i = 0; i < 60 && f.s.banditWave.active.length === 0; i++) f.step(idle());
  const wave = f.s.banditWave.active[0]!;
  assert.ok(wave && !wave.resolved, 'wave live after emission');
  const origin = wave.originX, facing = wave.facing;

  // Opponent stays strictly BEHIND Bandit and behind the forward wave lane, lands a real punch on Bandit
  // after emission, then backs off: the emitted wave flies on unimpeded along its committed heading.
  let hitBandit = false, maxForwardAfterHit = 0, xAtHit = 0, sawInterruptOfCast = false;
  for (let i = 0; i < 200; i++) {
    const standOff = hitBandit ? 420 : 150;
    f.other.x = f.me.x - facing * standOff; f.other.facing = facing; f.other.knockback = 0;
    const otherSample = !hitBandit && i < 4 ? input({}, [press('leadKick')]) : idle();
    f.step(idle(), otherSample);
    if (f.me.stun > 0 || f.me.reaction !== null) {
      if (!hitBandit) { xAtHit = wave.x; sawInterruptOfCast = f.me.action?.kind !== 'banditGroundWave'; }
      hitBandit = true;
    }
    if (hitBandit && f.s.banditWave.active.includes(wave)) {
      maxForwardAfterHit = Math.max(maxForwardAfterHit, (wave.x - xAtHit) * facing);
      assert.equal(wave.facing, facing);
      assert.equal(wave.originX, origin);
    }
  }
  assert.equal(hitBandit, true, 'Bandit genuinely got hit after wave emission');
  assert.equal(sawInterruptOfCast, true, 'the real hit interrupted Bandit while his wave kept living independently');
  assert.ok(maxForwardAfterHit > 150, `wave kept travelling after Bandit was hit (+${maxForwardAfterHit.toFixed(1)} px)`);
  assert.equal(f.s.banditWave.active.length, 0, 'wave completed and despawned its full lifecycle without Bandit');
  f.session.dispose();
});

test('distinct mid/low guard results: standing guard fails against low wave, crouching low guard blocks for 0 HP and smaller push', () => {
  // Unguarded clean contact.
  const clean = stage('p1', 460);
  const hpClean = clean.other.hp;
  startWave(clean);
  clean.steps(160, idle(), idle());
  assert.equal(hpClean - clean.other.hp, tuning.damage, 'clean unguarded wave deals catalog damage once');
  clean.session.dispose();

  // Standing guard (mid/high block): does NOT hold the low wave.
  const high = stage('p1', 460);
  const hpHigh = high.other.hp, guardHigh = high.other.guard;
  startWave(high);
  for (let i = 0; i < 160; i++) high.step(idle(), input({ block: true, down: false }));
  assert.equal(high.other.crouch, false, 'defender stayed in standing guard');
  assert.equal(hpHigh - high.other.hp, tuning.damage, 'standing guard does not block the low wave');
  assert.equal(high.other.guard, guardHigh, 'standing non-block does not spend guard meter as a block');
  high.session.dispose();

  // Low guard (crouching block): blocks for 0 HP with meter cost and smaller push.
  const low = stage('p1', 460);
  const hpLow = low.other.hp, guardLow = low.other.guard;
  for (let i = 0; i < 10; i++) low.step(idle(), input({ block: true, down: true }));
  assert.equal(low.other.blocking, true);
  assert.equal(low.other.crouch, true, 'defender established crouching low guard before release');
  const blockedBefore = seatRuntime(low.s, low.otherSlot === 'player' ? 'p1' : 'p2').blocked;
  startWave(low);
  const lowX0 = low.other.x;
  for (let i = 0; i < 180; i++) low.step(idle(), input({ block: true, down: true }));
  const maxPushTravel = Math.abs(low.other.x - lowX0);
  assert.equal(low.other.hp, hpLow, 'low guard takes zero HP damage from the low wave');
  assert.equal(guardLow - low.other.guard, tuning.damage + 13, 'low guard pays the shared guard meter cost');
  assert.equal(seatRuntime(low.s, low.otherSlot === 'player' ? 'p1' : 'p2').blocked, blockedBefore + 1, 'one blocked outcome recorded');
  assert.notEqual(low.other.reaction, 'down', 'blocked wave never knocks down');
  assert.ok(maxPushTravel < tuning.push + 5, `guard push travel (${maxPushTravel.toFixed(1)}) is smaller than clean push (${tuning.push})`);
  low.session.dispose();

  // Clean push exceeds guard push distance.
  const pushClean = stage('p1', 460);
  startWave(pushClean);
  let cleanTravel = 0;
  const cleanX0 = pushClean.other.x;
  pushClean.steps(160);
  cleanTravel = Math.abs(pushClean.other.x - cleanX0);
  assert.ok(cleanTravel > maxPushTravel + 10, `clean push travel (${cleanTravel.toFixed(1)}) exceeds low-block push travel (${maxPushTravel.toFixed(1)})`);
  pushClean.session.dispose();
});

test('airborne crossing, downed and invulnerable/wake-up targets are never damaged by the floor hazard', () => {
  // Real jump input crossing over the wave.
  const air = stage('p1', 560);
  const hp0 = air.other.hp;
  startWave(air);
  let jumped = false, sawAirborneOverWave = false;
  for (let i = 0; i < 220; i++) {
    const w = air.s.banditWave.active.find(item => !item.resolved);
    let jumpNow = false;
    if (w && !jumped && Math.abs(w.x - air.other.x) < 230) {
      jumpNow = true;
    }
    air.step(idle(), input({}, [], { jump: jumpNow }));
    if (jumpNow) jumped = true;
    if (w && air.other.y > 0 && Math.abs(w.x - air.other.x) < 140) {
      sawAirborneOverWave = true;
      assert.ok(air.other.y > 0);
    }
  }
  assert.equal(jumped, true, 'defender really jumped');
  assert.equal(air.other.y, 0, 'defender landed back on floor');
  assert.equal(sawAirborneOverWave, true, 'wave passed underneath the airborne defender');
  assert.equal(air.other.hp, hp0, 'airborne crossing takes zero damage');
  air.session.dispose();

  // Low-altitude airborne frames (y just above floor) are still airborne and immune by contract.
  const lowHop = stage('p1', 460);
  startWave(lowHop);
  for (let i = 0; i < 180; i++) {
    if (lowHop.s.banditWave.active.some(w => !w.resolved)) { lowHop.other.y = 12; lowHop.other.vy = 0; }
    lowHop.step();
  }
  assert.equal(lowHop.other.hp, lowHop.other.maxHp, 'any airborne (y > 0) target is immune to the floor wave');
  lowHop.session.dispose();

  // Downed, invulnerable and wake-up sequence targets are not touched; wave keeps travelling past them.
  for (const mode of ['down', 'invulnerable'] as const) {
    const f = stage('p1', 460);
    startWave(f);
    let crossed = false, prevWaveX: number | null = null;
    for (let i = 0; i < 200; i++) {
      if (mode === 'down') { f.other.reaction = 'down'; f.other.stun = 5; }
      if (mode === 'invulnerable') f.other.invulnerable = 5;
      const w = f.s.banditWave.active[0];
      if (w) {
        if (prevWaveX !== null && (w.x - prevWaveX) * f.me.facing > 0 && Math.abs(w.x - f.other.x) < 120) crossed = true;
        prevWaveX = w.x;
      }
      f.step();
    }
    assert.equal(f.other.hp, f.other.maxHp, `${mode} target takes zero damage`);
    assert.equal(crossed, true, `${mode}: unhit wave continued past the protected target instead of disappearing on them`);
    f.session.dispose();
  }
});

test('wall despawn never reflects off walls in either direction; bounded range despawn holds origin and distance', () => {
  for (const onLeft of [true, false]) {
    const f = stage('p1', 600, { onLeft });
    // Bandit faces the opponent near the far wall so facing stays toward the wall throughout the chord;
    // the target is airborne as the wave passes and the wave despawns at the wall without reflecting.
    const facing = onLeft ? 1 : -1;
    if (onLeft) { f.me.x = 700; f.other.x = combatData.arena.maxX - 70; }
    else { f.me.x = 900; f.other.x = combatData.arena.minX + 70; }
    f.me.facing = facing; f.other.facing = (-facing) as 1 | -1;
    const hpOther = f.other.hp;
    startWave(f);
    let sawExpire = false, prevX = f.me.x;
    let released = false;
    for (let i = 0; i < 260; i++) {
      if (f.s.banditWave.active.some(w => !w.resolved)) { f.other.y = 100; f.other.vy = 0; }
      f.step(idle(), idle());
      for (const e of f.s.events) {
        if (e.type === 'projectile' && e.projectile.phase === 'expire' && e.projectile.reason === 'arena') sawExpire = true;
      }
      const w = f.s.banditWave.active[0];
      if (w) {
        released = true;
        assert.equal(w.facing, facing, 'facing never flips at wall');
        assert.ok((w.x - prevX) * facing >= -1e-6, 'wave never moves backward (no reflection)');
        prevX = w.x;
      }
    }
    assert.equal(released, true, 'wave emitted toward wall');
    assert.equal(sawExpire, true, 'wave despawned on arena wall');
    assert.equal(f.s.banditWave.active.length, 0);
    assert.equal(f.other.hp, hpOther, 'target behind Bandit untouched');
    f.session.dispose();
  }

  // Range bound in open floor: target behind the committed heading so wave never contacts and travels its range.
  const r = stage('p1', 700);
  r.me.x = 300; r.other.x = 1000; r.me.facing = 1; r.other.facing = -1; // clear runway to wall for 780 px range
  const hp0 = r.other.hp;
  startWave(r);
  let maxTravel = 0, wallExpire = false;
  for (let i = 0; i < 260; i++) {
    if (r.s.banditWave.active.some(w => !w.resolved)) { r.other.y = 100; r.other.vy = 0; } // jump-over so no contact ends range flight
    r.step();
    for (const e of r.s.events) if (e.type === 'projectile' && e.projectile.phase === 'expire' && e.projectile.reason === 'arena') wallExpire = true;
    const w = r.s.banditWave.active[0];
    if (w) maxTravel = Math.max(maxTravel, Math.abs(w.x - w.originX));
  }
  assert.equal(wallExpire, false, 'range-bounded flight ended on range before touching wall');
  assert.ok(maxTravel >= tuning.range - tuning.forwardSpeed * DT - 1, `wave travelled its full declared range (${maxTravel})`);
  assert.ok(maxTravel <= tuning.range + 1e-6, `wave never exceeded declared range (${maxTravel})`);
  assert.equal(r.s.banditWave.active.length, 0, 'range-despawned wave cleaned up');
  assert.equal(r.other.hp, hp0, 'defender behind wave never hit');
  r.session.dispose();
});

test('single contact per wave and no double-hit at the fists even on close release overlap', () => {
  for (const gap of [210, 240, 460]) {
    const f = stage('p1', gap);
    const hp0 = f.other.hp;
    startWave(f);
    let contactEvents = 0, meleeWaveHits = 0, firstDamageStep = -1;
    for (let i = 0; i < 260; i++) {
      f.step();
      for (const e of f.s.events) {
        if (e.type === 'projectile' && e.projectile.phase === 'contact') {
          contactEvents++;
          if (firstDamageStep < 0) firstDamageStep = i;
        }
        if (e.type === 'hit' && e.attack === 'banditGroundWave') meleeWaveHits++;
      }
    }
    assert.equal(contactEvents, 1, `gap ${gap}: exactly one wave contact event across whole lifecycle`);
    assert.equal(meleeWaveHits, 0, `gap ${gap}: cast never emits a melee hit at the fists`);
    assert.equal(hp0 - f.other.hp, tuning.damage, `gap ${gap}: HP drops by exactly one wave damage and never double-hits`);
    assert.ok(firstDamageStep >= 0);
    f.session.dispose();
  }
});

test('KO, retry and training reset clear floor hazards immediately and never deal post-round damage', () => {
  // Wave KOs target: clearForRound removes waves as phase enters ending.
  const f = stage('p1', 460);
  startWave(f);
  for (let i = 0; i < 60 && f.s.banditWave.active.length === 0; i++) f.step();
  assert.equal(f.s.banditWave.active.length, 1);
  f.other.hp = 5;
  let sawEnding = false;
  for (let i = 0; i < 120; i++) {
    f.step();
    if (f.s.phase !== 'fighting') { sawEnding = true; assert.equal(f.s.banditWave.active.length, 0, 'no wave survives KO round end'); }
  }
  assert.equal(sawEnding, true);
  assert.equal(f.s.banditWave.active.length, 0);

  // Fresh session (Story/Versus retry rebuild) starts with an empty hazard list.
  const retry = stage('p1', 460, { training: true });
  assert.equal(retry.s.banditWave.active.length, 0);
  startWave(retry);
  retry.steps(35);
  assert.ok(retry.s.banditWave.active.length > 0, 'wave in flight before practice reset');
  retry.session.training.restoreVitals();
  assert.equal(retry.s.banditWave.active.length, 0, 'training vitals/retry reset clears waves');
  startWave(retry);
  retry.steps(35);
  retry.session.training.stageFreePractice(false);
  assert.equal(retry.s.banditWave.active.length, 0, 'stageFreePractice clears waves');
  assert.equal(freePracticeBoundary(retry.s) || retry.s.banditWave.active.length === 0, true);
  retry.session.dispose();
  f.session.dispose();

  // Bandit KO while his wave is flying wipes the hazard on round finish.
  const ko = stage('p2', 700);
  startWave(ko);
  for (let i = 0; i < 60 && ko.s.banditWave.active.length === 0; i++) ko.step();
  assert.equal(ko.s.banditWave.active.length, 1);
  ko.me.hp = 0;
  ko.step();
  assert.notEqual(ko.s.phase, 'fighting');
  assert.equal(ko.s.banditWave.active.length, 0, 'KO clears the hazard without it finishing in ending phase');
});

test('pause and hitstop freeze the live wave clock and position', () => {
  const f = stage('p1', 800);
  startWave(f);
  f.steps(45);
  const wave = f.s.banditWave.active[0]!;
  assert.ok(wave && wave.x !== wave.originX, 'wave moving before freeze');
  // Pause freezes everything.
  f.s.phase = 'paused';
  const px0 = wave.x, page0 = wave.age;
  f.steps(20);
  assert.equal(wave.x, px0);
  assert.equal(wave.age, page0);
  f.s.phase = 'fighting';
  // Hitstop on fighter stop fields drives session hitstop: one step syncs s.hitstop, then wave stays frozen.
  f.me.stop = 0.3; f.other.stop = 0.3;
  f.step();
  const x0 = wave.x, age0 = wave.age;
  for (let i = 0; i < 15; i++) {
    f.step();
    assert.equal(wave.x, x0, 'hitstop holds wave position');
    assert.equal(wave.age, age0, 'hitstop holds wave age');
  }
  // Resume on unfrozen clock continues cleanly with no duplicate emission.
  f.steps(60);
  assert.ok(wave.x !== x0 || wave.resolved, 'wave resumes after hitstop thaw');
  const countSpawned = f.s.banditWave.seq;
  f.steps(40);
  assert.equal(f.s.banditWave.seq, countSpawned, 'one execution never emits a second wave after hitstop');
  f.session.dispose();
});

test('phase boundaries draw the selected registered cel and hurt envelope with zero melee hit boxes', () => {
  const m = moves.banditGroundWave;
  const times: Array<[number, number, number]> = [
    [0, 0, 1], [m.windup - DT, 0, 1],
    [m.windup, 1, 2], [m.windup + m.active - DT, 1, 2],
    [m.windup + m.active, 2, 2], [m.windup + m.active + 0.09, 2, 2],
    [m.windup + m.active + 0.10, 3, 3], [m.windup + m.active + 0.19, 3, 3],
    [m.windup + m.active + 0.20, 4, 3], [m.windup + m.active + 0.34, 5, 0],
  ];
  for (const [t, expectedIndex, expectedPose] of times) {
    const { cel, index } = celAt('banditGroundWave', t, moves);
    assert.equal(index, expectedIndex, `t=${t} cel index`);
    assert.equal(cel.pose, expectedPose, `t=${t} pose`);
    assert.deepEqual(cel.hit, [], 'active and non-active cels both carry empty melee hit');
    const state = createFightState('street', false, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
    const f = state.player;
    f.action = { kind: 'banditGroundWave', time: t, connected: false };
    const sprite = idleFallbackSprite('bandit', f, 0, FIGHTERS, moves);
    assert.equal(sprite.category, 'banditGroundWave');
    assert.equal(sprite.index, expectedPose);
    const draw = registeredDraw('bandit', f, 0, FIGHTERS, moves);
    assert.ok(draw);
    assert.deepEqual(draw!.hurt, combatData.geometry.banditGroundWave[expectedPose], `t=${t} collides with its own drawing envelope`);
  }
});

test('shared gate and requestMelee refuse crouched, airborne, blocked, second-live-wave and ungranted starts cleanly', () => {
  const gate = new AbilityGate();
  for (const mode of ['crouch', 'air', 'block', 'action', 'liveWave', 'ungranted'] as const) {
    const f = stage('p1', 600);
    if (mode === 'crouch') f.me.crouch = true;
    if (mode === 'air') f.me.y = 30;
    if (mode === 'block') f.me.blocking = true;
    if (mode === 'action') f.me.action = { kind: 'banditHeavyDrop', time: 0.05, connected: false };
    if (mode === 'liveWave') f.s.banditWave.active.push({ id: 999, owner: 'player', exec: 999, facing: 1, originX: 900, x: 900, age: 0.01, resolved: false, resolvedAt: null, outcome: null });
    if (mode === 'ungranted') {
      // Gate with descriptor lacking the grant
      const desc = FIGHTERS.descriptor('bandit');
      const ungranted: FighterDescriptor = { ...desc, id: `bandit-no-wave-${mode}`, grants: desc.grants.filter(g => g !== 'banditGroundWave') };
      const reg = defineFighterRegistry([ungranted, FIGHTERS.descriptor('boxer')]);
      f.s.match.p1 = ungranted.id;
      const customGate = new AbilityGate(undefined, reg);
      assert.equal(customGate.allows(f.s, 'p1', 'banditGroundWave'), false, 'ungranted refuses');
      assert.equal(customGate.request(f.s, 'p1', 'banditGroundWave', () => { f.me.action = { kind: 'banditGroundWave', time: 0, connected: false }; }), false);
      f.session.dispose();
      continue;
    }
    assert.equal(gate.eligible(f.s, 'p1', 'banditGroundWave'), false, `${mode}: gate refuses`);
    const before = f.me.action;
    assert.equal(gate.request(f.s, 'p1', 'banditGroundWave', () => { f.me.action = { kind: 'banditGroundWave', time: 0, connected: false }; }), false);
    assert.equal(f.me.action, before, `${mode}: refused request runs no activation`);
    f.session.dispose();
  }
});

test('guide, HUD labels, viewer isolated outcomes and dummy recorder carry Back → Forward + Heavy', async () => {
  const entries = versusGuideEntries('bandit', FIGHTERS).filter(entry => entry.move === 'banditGroundWave');
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0]!.steps, [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'heavy' }]);
  assert.equal(entries[0]!.copy?.ru.label, 'Взрывная волна');
  assert.equal(entries[0]!.copy?.en.label, 'Ground Wave');
  await changeLocale('ru');
  assert.equal(versusEntryName(entries[0]!, 'ru'), 'ВЗРЫВНАЯ ВОЛНА');
  await changeLocale('en');
  assert.equal(versusEntryName(entries[0]!, 'en'), 'GROUND WAVE');
  await changeLocale('ru');

  const scene = characterById('bandit').scenes.find(entry => entry.id === 'banditGroundWave');
  assert.ok(scene && scene.label === 'Взрывная волна' && scene.kind === 'attack');
  assert.deepEqual(scene!.outcomes, ['hit', 'block', 'whiff']);

  // Isolated viewer scenes produce the advertised hit, block and whiff outcomes.
  for (const outcome of ['hit', 'block', 'whiff'] as const) {
    const resolved = resolveScene('bandit', 'banditGroundWave', outcome);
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

  // Semantic dummy recording round-trips back to a real Ground Wave start in both facings.
  for (const facing of [1, -1] as const) {
    const recorder = new DummyRecorder();
    recorder.startRecording('bandit');
    recorder.record(input({}, [{ type: 'attack', kind: 'banditGroundWave' }]), facing);
    recorder.finishRecording();
    recorder.startPlayback('bandit');
    const sample = recorder.sample(facing);
    assert.equal(sample.events.some(event => event.type === 'attack'), false, 'recording stores semantic directions and press');
    assert.ok(sample.events.some(event => event.type === 'press' && event.button === 'heavy'));
    const b = stage('p1', 600, { onLeft: facing === 1 });
    // Feed one semantic event per frame in order so history observes the recorded direction edges.
    for (const event of sample.events) {
      b.step({ ...input(), events: [event] });
    }
    b.step(input({}, [press('heavy')]));
    assert.equal(b.me.action?.kind, 'banditGroundWave', `recorded semantic command resolves back to Ground Wave (facing ${facing})`);
    b.session.dispose();
  }
});

test('named policy paths, abilities and route audit include Ground Wave with Warmup-scarce pacing', () => {
  for (const seat of ['p1', 'p2'] as const) {
    assert.ok(policyPaths('bandit', seat).some(path => path.length === 1 && path[0] === 'banditGroundWave'));
    assert.ok(policyAbilities('bandit', seat).includes('banditGroundWave'));
  }
  assert.deepEqual(policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths), []);
  assert.ok(banditPacing('warmup').waveStandoffSeconds > banditPacing('street').waveStandoffSeconds);
  assert.ok(banditPacing('warmup').waveCooldown > banditPacing('street').waveCooldown);
  assert.ok(banditPacing('warmup').waveBlockYield > banditPacing('street').waveBlockYield);
  assert.ok(banditPacing('street').waveBlockYield >= banditPacing('street').neutralGap, 'post-block window never below neutral gap');
  assert.ok(BANDIT_WAVE_MIN_GAP > banditReachesMaxNormal(), 'wave band sits strictly above normal melee reach');
});

function banditReachesMaxNormal(): number {
  return Math.max(...NINE_NORMALS.map(kind => moves[kind].range));
}

test('Street Bandit backs out of repeated rear kicks and lands a released wave after making space', () => {
  for (const seed of [1, 2, 3, 4, 0x60000000]) {
    const session = new FightSession('street', false, undefined, undefined,
      { p1: 'boxer', p2: 'bandit', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS, { p1: seed, p2: seed });
    const s = session.view(), me = s.worker, read = s.tactics.p2;
    session.start();
    let tick = 0, retreat = false, paidOff = false, opening = false;
    let cast = 0, adaptedWave = 0;
    for (let i = 0; i < 5000 && s.player.hp && me.hp; i++) {
      const sample = idleFightInput();
      session.stepFrame({ ...sample, held: { ...sample.held, right: true }, events: tick % 30 === 0 ? [press('rearKick')] : [] });
      if (s.phase !== 'countdown') tick++;
      const repeated = read.family === 'rearKick' && read.streak >= 2 && s.time < read.expires;
      if (repeated && me.walk !== null && me.velocity * me.facing < 0) retreat = true;
      if (me.action?.kind === 'banditGroundWave' && me.action.exec !== cast) {
        cast = me.action.exec!;
        const gap = Math.abs(me.x - s.player.x);
        if (!repeated && gap > 600) opening = true;
        if (repeated) {
          assert.ok(gap > 563, `seed ${seed}: repeated kick can interrupt the slam at ${gap}`);
          if (retreat) adaptedWave = cast;
        }
        retreat = false;
      }
      for (const { projectile } of s.events) {
        if (projectile?.phase === 'contact' && projectile.outcome === 'body' && adaptedWave
          && s.banditWave.lastExec.worker === adaptedWave) paidOff = true;
      }
    }
    assert.ok(opening && paidOff, `seed ${seed}: opening and a successful wave after retreat`);
    session.dispose();
  }
});

test('Ground Wave spacing respects seat, observed reach, wall, difficulty and the memory deadline', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const scenario of ['repeat', 'lead', 'far', 'expired', 'single', 'warmup', 'wall'] as const) {
      const gap = scenario === 'far' ? 650 : scenario === 'lead' ? 431 : 535;
      const f = cpuStage(seat, gap, { seed: 11, onLeft: seat === 'p1', difficulty: scenario === 'warmup' ? 'warmup' : 'street' });
      const { s, me, p } = f, read = s.tactics[seat];
      if (scenario === 'wall') {
        me.x = me.facing === 1 ? combatData.arena.minX : combatData.arena.maxX;
        p.x = me.x + me.facing * gap;
      }
      read.family = scenario === 'lead' ? 'leadKick' : 'rearKick';
      read.streak = scenario === 'single' ? 1 : 2;
      read.expires = s.time + (scenario === 'expired' ? 0 : 1.65);
      s.bandit[seat].waveStandoff = 2;
      f.step();
      const direction = Math.sign(me.velocity * me.facing);
      const label = `${seat} ${scenario}`;
      if (scenario === 'repeat' || scenario === 'lead') {
        assert.equal(direction, -1, label);
        assert.equal(me.action, null, label);
      } else if (scenario === 'wall') {
        assert.equal(direction, 1, label);
        assert.equal(me.action, null, label);
      } else {
        assert.equal(me.action?.kind, 'banditGroundWave', label);
      }
      f.session.dispose();
    }
  }
});

test('named production policy starts a real legal Ground Wave after sustained mid/far standoff in both CPU seats, facings and profiles', () => {
  for (const difficulty of ['street', 'warmup'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const f = cpuStage(seat, 560, { difficulty, seed: 11, onLeft });
        const startTick = induceCpuWave(f, 600);
        assert.ok(startTick >= 0);
        const gapAtStart = Math.abs(f.p.x - f.me.x);
        assert.ok(gapAtStart >= BANDIT_WAVE_MIN_GAP - 2 && gapAtStart <= BANDIT_WAVE_MAX_GAP + 2, `start gap ${gapAtStart} in mid/far band`);
        assert.equal(f.me.y, 0, 'start is grounded');
        assert.equal(f.me.crouch, false, 'start is from standing stance');
        assert.equal(f.me.stun, 0);
        assert.equal(f.me.reaction, null);
        assert.equal(f.s.banditWave.active.length, 0, 'wave only emits at knuckle release after start');
        // Wave releases and resolves or expires within its bounded lifecycle.
        let sawWave = false;
        for (let i = 0; i < 300; i++) {
          f.step(idle());
          if (f.s.banditWave.active.length > 0) sawWave = true;
        }
        assert.equal(sawWave, true, `${difficulty}/${seat}: emitted wave actually flew after legal start`);
        f.session.dispose();
      }
    }
  }
});

test('policy never selects Ground Wave into held low guard, outside its band, on protected targets or without grant', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // Held low guard at mid/far standoff: wave refused for the whole observation window.
    const guarded = cpuStage(seat, 560, { difficulty: 'street', seed: 3 });
    for (let i = 0; i < 600; i++) {
      guarded.step(input({ block: true, down: true }));
      assert.notEqual(guarded.me.action?.kind, 'banditGroundWave', `${seat}: never fires Ground Wave into held low guard`);
      guarded.p.hp = guarded.p.maxHp; guarded.me.hp = guarded.me.maxHp;
    }
    guarded.session.dispose();

    // Outside corridor bands (pinned positions so gap stays out of band): no wave start.
    for (const fixedGap of [320, 900]) {
      const pinned = cpuStage(seat, fixedGap, { difficulty: 'street', seed: 5 });
      const meX = 450, pX = 450 + fixedGap; // [450, 770] and [450, 1350] both inside [minX, maxX]
      for (let i = 0; i < 500; i++) {
        pinned.me.x = meX; pinned.me.facing = 1; pinned.me.knockback = 0;
        pinned.p.x = pX; pinned.p.facing = -1; pinned.p.knockback = 0; pinned.p.vy = 0; pinned.p.y = 0;
        pinned.step(input());
        assert.notEqual(pinned.me.action?.kind, 'banditGroundWave', `${seat}: gap ${fixedGap} never starts wave`);
      }
      pinned.session.dispose();
    }

    // Downed, airborne and invulnerable targets never draw Ground Wave (positions pinned in standoff band).
    for (const mode of ['down', 'air', 'invuln'] as const) {
      const f = cpuStage(seat, 560, { difficulty: 'street', seed: 9 });
      for (let i = 0; i < 360; i++) {
        const pOnLeft = f.p.x < f.me.x;
        f.me.x = 800; f.me.facing = pOnLeft ? -1 : 1; f.me.knockback = 0;
        f.p.x = 800 + (pOnLeft ? -560 : 560); f.p.knockback = 0; f.p.vy = 0;
        if (mode === 'down') { f.p.reaction = 'down'; f.p.stun = 5; f.p.y = 0; }
        if (mode === 'air') { f.p.y = 120; f.p.vy = 50; f.p.action = null; }
        if (mode === 'invuln') { f.p.invulnerable = 5; f.p.y = 0; }
        f.step(input());
        assert.notEqual(f.me.action?.kind, 'banditGroundWave', `${seat}/${mode}: protected target never draws wave`);
      }
      f.session.dispose();
    }

    // Missing grant: never selected even with standoff accumulated.
    const base = FIGHTERS.descriptor('bandit');
    const without: FighterDescriptor = { ...base, id: `bandit-no-wave-cpu-${seat}`, grants: base.grants.filter(g => g !== 'banditGroundWave') };
    const registry = defineFighterRegistry([without, FIGHTERS.descriptor('boxer')]);
    const match = seat === 'p1'
      ? { p1: without.id as never, p2: 'boxer' as const, controllers: { p1: 'ai' as const, p2: 'human' as const } }
      : { p1: 'boxer' as const, p2: without.id as never, controllers: { p1: 'human' as const, p2: 'ai' as const } };
    const s = createFightState('street', false, match, registry);
    s.phase = 'fighting'; s.countdown = 0;
    const session = new FightSession('street', false, s, undefined, undefined, registry);
    const me = seat === 'p1' ? s.player : s.worker, p = seat === 'p1' ? s.worker : s.player;
    me.x = 500; me.facing = 1; p.x = 1060; p.facing = -1;
    for (let i = 0; i < 500; i++) {
      session.stepFrame(seat === 'p1' ? input({ right: false }) : input());
      assert.notEqual(me.action?.kind, 'banditGroundWave');
      p.hp = p.maxHp; me.hp = me.maxHp;
    }
    session.dispose();
  }
});

test('repeated low-block or jump defeats stop wave repetition and leave a readable post-block response interval', () => {
  for (const difficulty of ['street', 'warmup'] as const) {
    const pacing = banditPacing(difficulty);

    // Helper runs one fresh policy fixture to a real wave start, then lets the defender use a chosen counter.
    const runWaveWithCounter = (f: ReturnType<typeof cpuStage>, counter: 'lowBlock' | 'jump') => {
      for (let i = 0; i < 900 && f.me.action?.kind !== 'banditGroundWave'; i++) {
        // Pin mid/far standoff so standoff can ripen without melee collision.
        f.me.x = 800; f.me.facing = f.p.x < f.me.x ? -1 : 1;
        f.p.x = f.me.x + (f.p.x < f.me.x ? -560 : 560);
        f.step(idle());
        f.p.hp = f.p.maxHp; f.me.hp = f.me.maxHp;
      }
      assert.equal(f.me.action?.kind, 'banditGroundWave', `${difficulty}/${counter}: wave started`);
      const startGap = Math.abs(f.p.x - f.me.x);
      assert.ok(startGap >= BANDIT_WAVE_MIN_GAP - 5 && startGap <= BANDIT_WAVE_MAX_GAP + 5);

      let resolvedOutcome: string | null = null, resolveTick = -1, jumpedCleanly = false;
      for (let i = 0; i < 500; i++) {
        let sample = idle();
        const wave = f.s.banditWave.active.find(w => !w.resolved);
        if (counter === 'lowBlock') {
          sample = wave ? input({ block: true, down: true }) : idle();
          if (wave) f.p.facing = wave.x < f.p.x ? -1 : 1;
          f.p.y = 0; f.p.knockback = 0;
        } else if (wave && Math.abs(wave.x - f.p.x) < 250 && f.p.y === 0) {
          sample = input({}, [], { jump: true });
        }
        f.step(sample);
        if (counter === 'jump' && f.p.y > 0) jumpedCleanly = true;
        const rec = f.s.banditWave.active.find(w => w.resolved);
        if (rec && rec.resolved) {
          resolvedOutcome = rec.outcome;
          resolveTick = i;
          for (let k = 0; k < 150 && f.s.bandit[f.seat].liveExec !== 0; k++) f.step(input({ block: true, down: true }));
          break;
        }
        if (f.s.banditWave.active.length === 0 && i > 30) {
          resolvedOutcome = null;
          resolveTick = i;
          for (let k = 0; k < 150 && f.s.bandit[f.seat].liveExec !== 0; k++) f.step(idle());
          break;
        }
      }
      assert.ok(resolveTick >= 0, `${difficulty}/${counter}: wave resolved one way or another`);
      if (counter === 'jump') {
        assert.equal(resolvedOutcome, null, `${difficulty}: jumped-over wave resolved without contact outcome`);
        assert.equal(jumpedCleanly, true);
        assert.equal(f.p.hp, f.p.maxHp, `${difficulty}: jumper took zero damage`);
      } else {
        assert.equal(resolvedOutcome, 'block', `${difficulty}: low guard blocked the wave`);
        assert.equal(f.p.hp, f.p.maxHp, `${difficulty}: low-blocked wave dealt 0 HP`);
      }
      return { resolveTick, resolvedOutcome };
    };

    // 1) Readable recovery/response interval after a blocked wave: Bandit plants without fresh guard for >= waveBlockYield - clip overlap and can be punished.
    for (const diff of [difficulty] as const) {
      const f = cpuStage('p2', 560, { difficulty: diff, seed: 21 });
      runWaveWithCounter(f, 'lowBlock');
      const mem = f.s.bandit[ f.seat ];
      assert.equal(mem.lastResult, 'block');
      assert.equal(mem.waveDefeats, 1);
      assert.ok(mem.waveResponse > 0, `${diff}: response timer active right after wave outcome`);
      // Let Bandit finish its cast clip (wave already resolved): then measure the free recovery window before its next action/guard.
      const hpBanditBefore = f.me.hp;
      for (let i = 0; i < 90 && f.me.action !== null; i++) {
        f.p.x = f.me.x + (f.p.x < f.me.x ? -480 : 480);
        f.step(input({ block: true, down: true }));
      }
      assert.equal(f.me.action, null, `${diff}: cast clip finished after wave block`);
      let openSteps = 0;
      for (let i = 0; i < 200; i++) {
        if (f.me.action !== null || f.me.stun > 0 || f.me.reaction || f.me.blocking) break;
        openSteps++;
        f.p.x = f.me.x + (f.p.x < f.me.x ? -480 : 480);
        f.step(idle());
      }
      const openSeconds = openSteps * DT;
      assert.ok(openSeconds >= 0.25, `${diff}: open post-block punish window ${openSeconds.toFixed(3)}s is readable`);
      assert.ok(mem.waveResponse >= 0 || openSeconds > 0);
      void hpBanditBefore;
      assert.equal(mem.liveExec, 0, 'policy memory execution bookkeeping settled');
      f.session.dispose();
    }

    // 2) Repeated low-block defeats reach the defeat limit and stop further wave starts in continued standoff.
    {
      const f = cpuStage('p2', 560, { difficulty, seed: 21 });
      for (let defeat = 0; defeat < pacing.waveDefeatLimit; defeat++) {
        runWaveWithCounter(f, 'lowBlock');
        assert.equal(f.s.bandit[f.seat].waveDefeats, defeat + 1, `${difficulty}: defeat counter after block ${defeat + 1}`);
        // Spend recovery/cooldown until reuse pause and response window fully elapse, keeping waveStandoff at 0 so no new wave starts during setup.
        for (let i = 0; i < 3000 && (f.s.bandit[f.seat].wavePause > 0 || f.s.bandit[f.seat].waveResponse > 0 || f.me.action !== null); i++) {
          f.me.x = 800; f.me.facing = f.p.x < f.me.x ? -1 : 1;
          f.p.x = f.me.x + (f.p.x < f.me.x ? -560 : 560);
          f.s.bandit[f.seat].waveStandoff = 0;
          f.step(idle());
          f.p.hp = f.p.maxHp; f.me.hp = f.me.maxHp;
        }
        assert.equal(f.me.action, null, 'cooldown spent cleanly before next standoff');
      }
      assert.ok(f.s.bandit[f.seat].waveDefeats >= pacing.waveDefeatLimit);
      // Now stand passively unguarded in the mid/far standoff band: wave must NOT repeat despite full standoff credit.
      let waveAgain = false;
      for (let i = 0; i < 900; i++) {
        f.me.x = 800; f.me.facing = f.p.x < f.me.x ? -1 : 1;
        f.p.x = f.me.x + (f.p.x < f.me.x ? -560 : 560);
        f.step(idle());
        f.p.hp = f.p.maxHp; f.me.hp = f.me.maxHp;
        if (f.me.action?.kind === 'banditGroundWave') waveAgain = true;
      }
      assert.equal(waveAgain, false, `${difficulty}: repeated low-block defeats suppress repeated Ground Wave`);
      f.session.dispose();
    }

    // 3) Visibly early jump defeats a wave (missed over airborne target) and counts as a non-hit defeat for avoidance.
    {
      const f = cpuStage('p2', 560, { difficulty, seed: 33 });
      runWaveWithCounter(f, 'jump');

      assert.equal(f.s.bandit[f.seat].waveDefeats, 1, `${difficulty}: jumped-over wave counts as a defeated wave for avoidance`);
      f.session.dispose();
    }
  }
});


test('a blocked Ground Wave leaves Bandit open to a real player retaliation during its policy response window', () => {
  for (const difficulty of ['street', 'warmup'] as const) {
    const f = cpuStage('p2', 560, { difficulty, seed: 21 });
    // Induce wave on standoff, then low-block it.
    for (let i = 0; i < 900 && f.me.action?.kind !== 'banditGroundWave'; i++) {
      f.me.x = 800; f.p.x = 1360; f.me.facing = 1; f.p.facing = -1;
      f.step(idle());
      f.p.hp = f.p.maxHp; f.me.hp = f.me.maxHp;
    }
    assert.equal(f.me.action?.kind, 'banditGroundWave');
    for (let i = 0; i < 400 && f.s.bandit[f.seat].liveExec !== 0; i++) {
      f.p.x = f.me.x + 520; f.p.facing = -1; f.p.y = 0; f.p.knockback = 0;
      f.step(input({ block: true, down: true }));
      f.p.hp = f.p.maxHp; f.me.hp = f.me.maxHp;
    }
    // Finish Bandit's cast clip while still inside waveResponse.
    for (let i = 0; i < 90 && f.me.action !== null; i++) f.step(input({ block: true, down: true }));
    const hpBeforePunish = f.me.hp;
    // Player steps in and lands a real jab during the response window while Bandit plants recovering.
    let punishLanded = false;
    for (let i = 0; i < 30; i++) {
      f.p.x = f.me.x + f.me.facing * 150; f.p.facing = (-f.me.facing) as 1 | -1; f.p.knockback = 0;
      const sample = i === 0 ? input({}, [press('light')]) : input();
      f.step(sample);
      if (f.me.hp < hpBeforePunish) { punishLanded = true; break; }
    }
    assert.equal(punishLanded, true, `${difficulty}: player jab punishes blocked Ground Wave during response window`);
    assert.ok(f.s.bandit[f.seat].waveResponse > 0 || f.s.bandit[f.seat].wavePause > 0, `${difficulty}: special still inside its response/reuse budget after punish`);
    f.session.dispose();
  }
});

test('named policy starts Ground Wave in Versus CPU seats, human Free Practice, active CPU practice and real Story finale at mfc-manager-office', () => {
  // Human Free Practice Bandit on chord.
  const practice = prepareFreePractice({ player: 'bandit', dummy: 'boxer' }, 'idle') as unknown as Fight;
  practice.player.x = 600; practice.player.facing = 1; practice.worker.x = 600 + 520; practice.worker.facing = -1;
  const practiceSession = sessionOf(practice);
  practiceSession.stepFrame(idle());
  for (const sample of waveSteps(1)) practiceSession.stepFrame(sample);
  assert.equal(practice.player.action?.kind, 'banditGroundWave', 'human Free Practice Bandit starts Ground Wave on chord');
  const hp0 = practice.worker.hp;
  for (let i = 0; i < 160; i++) practiceSession.stepFrame(idle());
  assert.equal(hp0 - practice.worker.hp, tuning.damage, 'human Free Practice wave lands catalog clean damage');
  practiceSession.dispose();

  // Active Free Practice CPU dummy starts Ground Wave on sustained mid/far standoff.
  const cpuPractice = prepareFreePractice({ player: 'boxer', dummy: 'bandit' }, 'cpu') as unknown as Fight;
  cpuPractice.worker.x = 800; cpuPractice.worker.facing = -1; cpuPractice.player.x = 800 - 560; cpuPractice.player.facing = 1;
  const cpuPracticeSession = sessionOf(cpuPractice);
  cpuPracticeSession.stepFrame(idle());
  let practiceStart = false;
  for (let tick = 0; tick < 900 && !practiceStart; tick++) {
    cpuPractice.player.x = cpuPractice.worker.x - 560; cpuPractice.player.facing = 1; cpuPractice.worker.facing = -1;
    cpuPracticeSession.stepFrame(idle());
    cpuPractice.player.hp = cpuPractice.player.maxHp;
    practiceStart = cpuPractice.worker.action?.kind === 'banditGroundWave';
  }
  assert.equal(practiceStart, true, 'active Free Practice CPU Bandit starts Ground Wave');
  cpuPracticeSession.dispose();

  // Real Story finale chapter route and encounter preserved.
  const story = stageById('bandit');
  assert.deepEqual(story.encounter, { kind: 'fight', opponent: 'Бандит', character: 'bandit', arena: 'mfc-manager-office' });
  assert.equal(story.next, 'epilogue', 'round and epilogue path preserved');
  assert.equal(temporaryEncounter(story), false);
  assert.equal(ARENAS.resolveFor('story', 'mfc-manager-office').id, 'mfc-manager-office');

  const storyState = createFightState('street', false, { p1: 'boxer', p2: 'bandit', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  storyState.phase = 'fighting'; storyState.countdown = 0;
  storyState.bandit.p2.seed = 7; storyState.bandit.p2.rngState = 7;
  const storySession = new FightSession('street', false, storyState, undefined, undefined, FIGHTERS);
  storyState.worker.x = 800; storyState.worker.facing = -1; storyState.player.x = 800 - 560; storyState.player.facing = 1;
  let storyStart = false;
  for (let tick = 0; tick < 900 && !storyStart; tick++) {
    storyState.player.x = storyState.worker.x - 560; storyState.player.facing = 1;
    storySession.stepFrame(idle());
    storyState.player.hp = storyState.player.maxHp;
    storyStart = storyState.worker.action?.kind === 'banditGroundWave';
  }
  assert.equal(storyStart, true, 'Story finale named bandit policy starts Ground Wave on sustained standoff');
  storySession.dispose();
});

test('policy decision sampling is replayable for identical seeds and snapshots carry wave and policy state', () => {
  const runTrace = (seed: number): string[] => {
    const f = cpuStage('p2', 560, { difficulty: 'street', seed });
    const trace: string[] = [];
    for (let i = 0; i < 400; i++) {
      f.step(idle());
      const w = f.s.banditWave.active[0];
      trace.push(`${f.me.action?.kind ?? ''}:${w ? `${w.x.toFixed(3)}:${w.resolved}` : ''}:${f.s.bandit.p2.rngState}`);
    }
    f.session.dispose();
    return trace;
  };
  assert.deepEqual(runTrace(42), runTrace(42), 'identical seed reproduces exact policy draws and wave states');

  // Moment snapshots mid-flight, during fade and during response round-trip and continue identically.
  for (const point of ['flight', 'response'] as const) {
    const f = cpuStage('p2', 560, { difficulty: 'street', seed: 17, training: true });
    induceCpuWave(f, 600);
    const target = (): boolean => point === 'flight'
      ? f.s.banditWave.active.some(w => !w.resolved)
      : f.s.bandit.p2.waveResponse > 0.05;
    for (let i = 0; i < 300 && !target(); i++) f.step(idle());
    assert.ok(target(), `reached ${point} snapshot point`);

    const text = serializeTrainingSnapshot(f.s, { speed: 1, hitboxes: false });
    const parsed = parseTrainingSnapshot(text, { fighters: FIGHTERS });
    assert.deepEqual(parsed.state.banditWave, f.s.banditWave, 'snapshot codec round-trips banditWave verbatim');
    assert.deepEqual(parsed.state.bandit, f.s.bandit, 'snapshot codec round-trips wave policy memory verbatim');
    const restored = restoreTrainingSnapshot(parsed);
    const restoredSession = new FightSession(restored.difficulty, true, restored, undefined, undefined, FIGHTERS);

    const liveLog: string[] = [], restoredLog: string[] = [];
    for (let i = 0; i < 360; i++) {
      const sample = i % 40 < 20 ? idle() : input({ block: true, down: true });
      f.step(sample);
      restoredSession.stepFrame(sample);
      const fmt = (s: Fight) => JSON.stringify(s.banditWave) + JSON.stringify(s.bandit.p2)
        + JSON.stringify(s.events.filter(e => e.type === 'miss' || e.type === 'projectile')) + `${s.player.hp}:${s.worker.hp}`;
      liveLog.push(fmt(f.s));
      restoredLog.push(fmt(restored));
    }
    assert.deepEqual(restoredLog, liveLog, `${point}: restored moment continues wave and policy identically`);
    f.session.dispose();
    restoredSession.dispose();
  }

  // Older snapshot without banditWave or wave memory loads cleanly idle; malformed waves are refused.
  const cleanCpu = cpuStage('p2', 560, { training: true, seed: 3 });
  const clean = { s: cleanCpu.s, session: cleanCpu.session };
  const text = serializeTrainingSnapshot(clean.s, { speed: 1, hitboxes: false });
  const rawOld = JSON.parse(text) as Record<string, unknown>;
  const stOld = (rawOld.state ?? rawOld) as Record<string, unknown>;
  delete stOld.banditWave;
  const banditState = stOld.bandit as Record<string, Record<string, unknown>> | undefined;
  if (banditState) {
    for (const seatKey of ['p1', 'p2'] as const) {
      const seatMem = banditState[seatKey];
      if (seatMem) for (const k of ['wavePause', 'waveResponse', 'waveStandoff', 'waveDefeats', 'waveThink']) delete seatMem[k];
    }
  }
  const loadedOld = parseTrainingSnapshot(JSON.stringify(rawOld), { fighters: FIGHTERS });
  assert.deepEqual(loadedOld.state.banditWave, { active: [], seq: 0, lastExec: { player: 0, worker: 0 } }, 'pre-wave snapshot loads empty wave state');
  assert.equal(loadedOld.state.bandit.p1.waveDefeats, 0, 'pre-wave snapshot defaults wave memory');

  // Refuse malformed live wave records (resolved flag without resolvedAt stamp).
  const rawBad = JSON.parse(text) as Record<string, unknown>;
  const stBad = (rawBad.state ?? rawBad) as Record<string, unknown>;
  stBad.banditWave = { seq: 5, lastExec: { player: 1, worker: 0 }, active: [{ id: 5, owner: 'player', exec: 1, facing: 1, originX: 900, x: 910, age: 0.1, resolved: true, resolvedAt: null, outcome: 'hit' }] };
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(rawBad), { fighters: FIGHTERS }), /resolvedAt|волна/);
  clean.session.dispose();
});

test('a live recorded round containing Ground Wave chords and policy waves replays with zero mismatches', () => {
  const match = { p1: 'bandit' as const, p2: 'boxer' as const, controllers: { p1: 'human' as const, p2: 'ai' as const } };
  const fresh = new FightSession('street', false, undefined, undefined, match, FIGHTERS, { p1: 7, p2: 7 });
  const st = fresh.state;
  fresh.start();
  const rec = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: st.training.dummy, match, build: 'bandit-ground-wave-replay' }, fresh.profile());
  rec.transition('start');
  const chord = waveSteps(1, false);
  let fightingTicks = 0, sawWaveFresh = false, sawChordFresh = false;
  for (let i = 0; i < 700; i++) {
    let sample: FightInput = idle();
    if (st.phase === 'fighting') {
      sample = fightingTicks < chord.length ? chord[fightingTicks]! : idle();
      fightingTicks++;
    }
    fresh.stepFrame(sample);
    rec.record(fresh.state, sample);
    if (st.banditWave.active.length > 0) sawWaveFresh = true;
    if (st.player.action?.kind === 'banditGroundWave') sawChordFresh = true;
  }
  assert.equal(sawChordFresh && sawWaveFresh, true, 'live recording contains human Ground Wave chord and emitted wave');
  const replay = parseFightReplay(serializeFightReplay(rec.snapshot(fresh.state, fresh.profile())), { build: 'bandit-ground-wave-replay' });
  assert.ok(replay.commands.some(command => command.kind === 'banditGroundWave'), 'replay command log carries banditGroundWave');
  const check = checkFightReplay(replay, { build: 'bandit-ground-wave-replay' });
  assert.equal(check.ok, true, `replay reproduces wave behavior (${check.mismatches.join('; ')})`);
  assert.deepEqual(check.mismatches, []);
  fresh.dispose();

  // CPU policy wave in a recorded human-vs-AI round also replays deterministically through checkFightReplay.
  const aiMatch = { p1: 'boxer' as const, p2: 'bandit' as const, controllers: { p1: 'human' as const, p2: 'ai' as const } };
  const aiSession = new FightSession('street', false, undefined, undefined, aiMatch, FIGHTERS, { p1: 5, p2: 19 });
  aiSession.start();
  const s2 = aiSession.state;
  const rec2 = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: s2.training.dummy, match: aiMatch, build: 'bandit-ground-wave-cpu-replay' }, aiSession.profile());
  rec2.transition('start');
  let sawCpuWave = false;
  for (let i = 0; i < 900; i++) {
    const sample = idle();
    aiSession.stepFrame(sample);
    rec2.record(aiSession.state, sample);
    if (s2.worker.action?.kind === 'banditGroundWave' || s2.banditWave.active.length > 0) sawCpuWave = true;
  }
  assert.equal(sawCpuWave, true, 'recorded AI round contains policy Ground Wave');
  const replay2 = parseFightReplay(serializeFightReplay(rec2.snapshot(aiSession.state, aiSession.profile())), { build: 'bandit-ground-wave-cpu-replay' });
  const check2 = checkFightReplay(replay2, { build: 'bandit-ground-wave-cpu-replay' });
  assert.equal(check2.ok, true, `CPU wave replay reproduces (${check2.mismatches.join('; ')})`);
  assert.deepEqual(check2.mismatches, []);
  aiSession.dispose();
});
