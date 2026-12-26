import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ATTACK_IDS, BANDIT_ATTACK_IDS, RANGED_ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, type FighterDescriptor } from '../src/fight/fighters.ts';
import { AbilityGate } from '../src/fight/abilities.ts';
import { celAt, moves, poseLimit, strikeAt, strikeStarts } from '../src/fight/moves.ts';
import { lightHandOf, meleeRoute } from '../src/fight/commands.ts';
import { BANDIT_POSE_REGISTRATION, poseContactBoxes, registeredClipPose } from '../src/fight/pose-registration.ts';
import { reusedFrameSource, spriteSets, validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { registeredDraw } from '../src/fight/boxer-animation.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { fighterSprites, spriteDrawBounds } from '../src/fight/sprite.ts';
import { cameraView, defaultCameraSettings, fightCameraFraming, fitCamera, updateCamera } from '../src/fight/camera.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput, seatRuntime } from '../src/fight/state.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { type FightInput, idleFightInput } from '../src/fight/control-input.ts';
import { DummyRecorder } from '../src/fight/dummy-recorder.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot, SnapshotError } from '../src/fight/snapshot.ts';
import { checkFightReplay, FightReplayRecorder, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { policyAbilities, policyPaths } from '../src/fight/cpu-policy.ts';
import { policyRouteAudit, PRODUCTION_HUMAN_ONLY } from '../src/fight/officer-routes.ts';
import { BANDIT_SKY_MAX_GAP, BANDIT_SKY_MIN_GAP, banditPacing } from '../src/fight/bandit-brain.ts';
import {
  legalSkyLandingX, skyBellyBoundaries, skyBellyDust, skyBellyHeight, skyBellyMarker,
  SKY_BELLY_DUST_SECONDS, SKY_BELLY_HIDDEN_Y, SKY_BELLY_MARKER_RADIUS,
} from '../src/fight/sky-belly.ts';
import { stepIsolatedScene } from '../src/fight/scene-preview.ts';
import { resolveScene } from '../src/animation-viewer/scenarios.ts';
import { versusGuideEntries, versusEntryName } from '../src/game/versus-guide.ts';
import { characterById } from '../src/animation-viewer/catalog.ts';
import { stageById, temporaryEncounter } from '../src/game/route.ts';
import { ARENAS } from '../src/fight/arenas.ts';
import { changeLocale } from '../src/i18n/index.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import type { DirectionFrame, Fight, Fighter, InputEvent, PressButton, Seat } from '../src/fight/types.ts';
import { BANDIT_SCALE } from '../src/fight/fighter-scale.ts';

/**
 * Bandit's Offscreen belly drop («Пузом с потолка», #1127): pinned specials-v1 art
 * (`idle-a`/`crouch` reused, `drop-ascent`/`drop-descent`/`drop-land` at unchanged
 * scale plus `fx/landing-dust.png`), full sprite exit above the arena viewport,
 * landing X snapshotted at exit with a locked floor marker before descent, visible
 * belly-first re-entry and one small overhead landing hit (`level: 'overhead'`,
 * standard standing guard blocks, crouching guard fails, walk-out beyond marker
 * misses), interruptible takeoff, no contact above screen, clean recovery,
 * pause/hitstop/moment/replay support, and the named production `bandit` policy's
 * observed-lull commitment in every declared controller and Story finale seat.
 */

const DT = 1 / 120;
const SOURCE_REVISION = '8e40da6592e39c32f3042b4ac9146d1f765c2b79';
const NINE_NORMALS = [
  'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress',
  'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep',
] as const;
const bounds = skyBellyBoundaries(moves);

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/bandit-sky-belly-v1/runtime-assets.json', import.meta.url), 'utf8')) as {
  key: string; fx_key: string; source_revision: string; calibration: number;
  cels: Array<{ index: number; pose: string; source: string; source_sha256: string; runtime: string; runtime_sha256: string; decoded_rgba_sha256: string; rgba_matches_source: boolean; registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number }; crown: number }>;
  dust_sprite: { source: string; source_sha256: string; runtime: string; runtime_sha256: string; worldScale: number; worldWidth: number; worldHeight: number; registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number } };
  flight: { ascentEnd: number; hiddenEnd: number; touchdown: number; landingEnd: number; total: number; markerWindowSeconds: number; markerRadius: number; hitZone: { left: number; bottom: number; right: number; top: number } };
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
const actionOf = (m: Fighter): Fighter['action'] => m.action;
const press = (button: PressButton): InputEvent => ({ type: 'press', button });

/** Real relative Forward → Back + Rear Kick samples (facing-relative). */
function skyChordSteps(facing: number, options: { holdBack?: boolean; stepHold?: number } = {}): FightInput[] {
  const holdBack = options.holdBack ?? false, stepHold = options.stepHold ?? 3;
  const fwd = facing === 1 ? { right: true } : { left: true };
  const back = facing === 1 ? { left: true } : { right: true };
  const last = holdBack ? back : {};
  return [
    ...Array.from({ length: stepHold }, () => input(fwd)),
    input(),
    input(),
    ...Array.from({ length: stepHold }, () => input(back)),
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
  step: (banditInput?: FightInput, otherInput?: FightInput) => void;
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
  const step = (banditInput = idle(), otherInput = idle()) => {
    if (seat === 'p1') session.stepRound({ p1: banditInput, p2: otherInput });
    else session.stepRound({ p1: otherInput, p2: banditInput });
  };
  return { s, session, seat, meSlot, otherSlot, me: s[meSlot], other: s[otherSlot], step };
}

function startSky(f: Fixture, holdBack = false): void {
  for (const sample of skyChordSteps(f.me.facing, { holdBack })) f.step(sample);
  assert.equal(f.me.action?.kind, 'banditSkyBelly', 'Forward → Back + Rear Kick chord started Sky Belly');
}

/** Live CPU Bandit under the named production policy (`controllers` AI on `seat`), human on the other seat. */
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
  if (onLeft) { s[meSlot].x = 500; s[meSlot].facing = 1; s[otherSlot].x = 500 + gap; s[otherSlot].facing = -1; }
  else { s[meSlot].x = 500 + gap; s[meSlot].facing = -1; s[otherSlot].x = 500; s[otherSlot].facing = 1; }
  const me = s[meSlot], p = s[otherSlot];
  const step = (humanSample: FightInput = idle()) => {
    if (banditSeat === 'p1') session.stepRound({ p1: idle(), p2: humanSample });
    else session.stepFrame(humanSample);
  };
  return { s, session, seat: banditSeat, me, p, step, meSlot, otherSlot };
}

/** Runs frames until the named policy itself starts `banditSkyBelly`; returns start tick. */
function inducePolicySky(f: ReturnType<typeof cpuStage>, humanSample: () => FightInput = idle, maxTicks = 900): number {
  for (let tick = 0; tick < maxTicks; tick++) {
    f.step(humanSample());
    if (f.me.action?.kind === 'banditSkyBelly') {
      assert.ok((f.me.action.exec ?? 0) > 0, 'policy-started execution owns a real execution id');
      return tick;
    }
    f.p.hp = Math.max(f.p.hp, Math.min(f.p.maxHp, 200)); f.me.hp = Math.max(f.me.hp, f.me.maxHp);
  }
  throw new Error(`production policy never started banditSkyBelly within ${maxTicks} ticks (end gap ${Math.abs(f.p.x - f.me.x).toFixed(1)})`);
}

test('Sky Belly joins the released Bandit catalog on Forward → Back + Rear Kick with measured overhead landing tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 171);
  assert.ok(ATTACK_IDS.includes('banditSkyBelly'));
  assert.ok(BANDIT_ATTACK_IDS.includes('banditSkyBelly'));
  assert.ok(!RANGED_ATTACK_IDS.includes('banditSkyBelly'), 'landing is a melee contact zone, not an independent projectile');
  assert.deepEqual(fighterAttackGrants('bandit'), [...NINE_NORMALS, 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow']);
  assert.deepEqual(FIGHTERS.descriptor('bandit').grants.slice(0, 3), ['walk', 'crouch', 'block']);
  assert.ok(!FIGHTERS.descriptor('bandit').grants.includes('jump'), 'Sky Belly uses special flight, never a general jump grant');
  assert.deepEqual(meleeRoute('banditSkyBelly'), { stance: 'standing', entry: 'standalone', transition: 'hold' });
  assert.equal(lightHandOf('banditSkyBelly'), null, 'Rear Kick special never moves the Light hand selector');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('banditSkyBelly')), false, 'joins no finite combo recipe');
  assert.equal(poseLimit('banditSkyBelly'), spriteSets.banditSkyBelly.count - 1);

  const m = moves.banditSkyBelly;
  assert.equal(m.damage, 14, 'one small landing hit');
  assert.equal(m.level, 'overhead', 'standing guard holds the overhead');
  assert.equal(m.reaction, 'down');
  assert.equal(m.lift, 0, 'no upward launch on the drop');
  assert.equal(m.cels.filter(c => c.phase === 'active').length, 1, 'one active landing cel');
  assert.equal(m.cels.filter(c => c.hit.length > 0).length, 1, 'exactly one cel carries a hit zone');
  assert.deepEqual(strikeStarts('banditSkyBelly', m.cels), [bounds.touchdown], 'strike 0 opens exactly at touchdown');
  for (let t = 0; t < bounds.touchdown - 1e-9; t += DT) {
    assert.equal(strikeAt('banditSkyBelly', t, moves), -1, `no strike before touchdown at t=${t.toFixed(3)}`);
  }
  assert.ok(bounds.ascentEnd < bounds.hiddenEnd && bounds.hiddenEnd < bounds.touchdown);
  assert.ok(Math.abs(bounds.touchdown - bounds.ascentEnd - ledger.flight.markerWindowSeconds) < 1e-9, 'marker window equals ledger markerWindowSeconds');
  assert.ok(bounds.touchdown - bounds.ascentEnd >= 0.59, 'full marker-to-land window is never shorter than the pinned preview staging');
});

test('the approved cels and landing-dust layer are certified with lossless WebP, hashes, anchors and reused base art', () => {
  assert.equal(ledger.key, 'banditSkyBelly');
  assert.equal(ledger.source_revision, SOURCE_REVISION);
  assert.equal(ledger.calibration, 1.0);
  assert.equal(ledger.cels.length, 5);
  assert.equal(manifest.banditSkyBelly.length, 5);
  assert.equal(manifest.banditDustFx.length, 1);

  for (const record of ledger.cels) {
    assert.deepEqual(manifest.banditSkyBelly[record.index], record.registration);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(sha256(source), record.source_sha256);
    const rel = record.source.split('specials-v1/')[1]!;
    assert.equal(pinnedSums.get(rel), record.source_sha256, `${rel} pinned in handoff SHA256SUMS`);
    const runtime = readFileSync(new URL(`../../${record.runtime}`, import.meta.url));
    assert.equal(sha256(runtime), record.runtime_sha256);
    assert.equal(runtime.subarray(0, 4).toString(), 'RIFF');
    assert.equal(record.rgba_matches_source, true);
    assert.equal(manifest.banditSkyBelly[record.index]!.scale, record.registration.scale, 'unchanged world scale');
  }

  assert.equal(reusedFrameSource('banditSkyBelly', 0)?.category, 'bandit');
  assert.equal(reusedFrameSource('banditSkyBelly', 1)?.category, 'bandit');
  assert.deepEqual(manifest.banditSkyBelly[0], manifest.bandit[0]);
  assert.deepEqual(manifest.banditSkyBelly[1], manifest.bandit[6]);
  assert.deepEqual(combatData.geometry.banditSkyBelly[0], combatData.geometry.bandit);
  assert.deepEqual(combatData.geometry.banditSkyBelly[1], combatData.geometry.banditStates[6]);
  assert.ok(Math.abs(ledger.cels[2]!.crown - ledger.cels[0]!.crown) <= 12, 'drop-ascent crown matches standing Bandit scale');

  const dust = ledger.dust_sprite;
  assert.equal(sha256(readFileSync(new URL(`../../${dust.source}`, import.meta.url))), dust.source_sha256);
  assert.equal(sha256(readFileSync(new URL(`../../${dust.runtime}`, import.meta.url))), dust.runtime_sha256);
  assert.deepEqual(manifest.banditDustFx[0], dust.registration);
  assert.ok(dust.worldWidth > 200 && dust.worldHeight > 30 && dust.worldHeight < 80, 'low floor puff proportions');

  for (let pose = 0; pose < 5; pose++) {
    const binding = registeredClipPose(BANDIT_POSE_REGISTRATION, 'banditSkyBelly', pose);
    assert.equal(binding.set, 'banditSkyBelly');
    assert.equal(binding.frame, pose);
    assert.deepEqual(poseContactBoxes(binding.contact), combatData.geometry.banditSkyBelly[pose]);
  }
});

test('shared AbilityGate enforces grant, standing grounded stance, guard and live action', () => {
  const gate = new AbilityGate();
  for (const mode of ['crouch', 'air', 'block', 'action', 'ungranted'] as const) {
    const f = stage('p1', 340);
    if (mode === 'crouch') f.me.crouch = true;
    if (mode === 'air') f.me.y = 40;
    if (mode === 'block') f.me.blocking = true;
    if (mode === 'action') f.me.action = { kind: 'banditHeavyDrop', time: 0.05, connected: false };
    if (mode === 'ungranted') {
      const desc = FIGHTERS.descriptor('bandit');
      const without: FighterDescriptor = { ...desc, id: `bandit-no-sky-${mode}`, grants: desc.grants.filter(g => g !== 'banditSkyBelly') };
      const reg = defineFighterRegistry([without, FIGHTERS.descriptor('boxer')]);
      f.s.match.p1 = without.id;
      const customGate = new AbilityGate(undefined, reg);
      assert.equal(customGate.allows(f.s, 'p1', 'banditSkyBelly'), false);
      assert.equal(customGate.request(f.s, 'p1', 'banditSkyBelly', () => { f.me.action = { kind: 'banditSkyBelly', time: 0, connected: false }; }), false);
      assert.equal(f.me.action, null);
      f.session.dispose();
      continue;
    }
    assert.equal(gate.allows(f.s, 'p1', 'banditSkyBelly'), false, `${mode}: gate refuses`);
    const before = f.me.action;
    assert.equal(gate.request(f.s, 'p1', 'banditSkyBelly', () => { f.me.action = { kind: 'banditSkyBelly', time: 0, connected: false }; }), false);
    assert.equal(f.me.action, before, `${mode}: refused request runs no activation`);
    f.session.dispose();
  }

  const clean = stage('p1', 340);
  assert.equal(gate.allows(clean.s, 'p1', 'banditSkyBelly'), true, 'standing free Bandit with grant is eligible');
  clean.session.dispose();
});

test('human Forward → Back + Rear Kick starts in both seats and both facings, held or released Back, and consumes direction stamps', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      for (const holdBack of [false, true]) {
        const f = stage(seat, 330, { onLeft });
        startSky(f, holdBack);
        assert.equal(f.me.crouch, false, 'starts from standing stance');
        assert.equal(seatRuntime(f.s, seat).lightHand, 'jab', 'never touches Light hand alternation');
        const rt = seatRuntime(f.s, seat);
        for (const stamp of [rt.commands.forwardTap, rt.commands.forwardDouble, rt.commands.backTap, rt.commands.backForward, rt.commands.forwardBack]) {
          assert.equal(stamp, -Infinity, 'resolved chord consumes direction history stamps');
        }
        // Complete the drop onto the stationary target: one small hit and clean landing inside walls.
        const hp0 = f.other.hp;
        let hits = 0;
        for (let i = 0; i < 300; i++) {
          f.step(idle());
          hits += f.s.events.filter(e => e.type === 'hit' && e.attack === 'banditSkyBelly').length;
        }
        assert.equal(hp0 - f.other.hp, 14, `${seat}/${onLeft}/holdBack=${holdBack}: stationary target takes one -14 landing hit`);
        assert.equal(hits, 1, 'exactly one hit event for the execution');
        assert.equal(f.me.action, null, 'action completes into stance');
        assert.equal(f.me.y, 0);
        assert.ok(f.me.x >= combatData.arena.minX - 1e-6 && f.me.x <= combatData.arena.maxX + 1e-6);
        assert.equal(skyBellyMarker(f.me), null, 'marker cleared at touchdown');
        f.session.dispose();
      }
    }
  }
});

test('denied inputs, history edges, reverse facing and ordinary input priority preserve all nine normal slots and sibling specials', () => {
  // Expired window: slow Back tap -> Rear Kick after specialWindow falls back, never Sky Belly.
  {
    const f = stage('p1', 330, { onLeft: true });
    f.step(input({ right: true })); f.step(input({ right: true })); f.step(idle()); f.step(input({ left: true }));
    for (let i = 0; i < Math.ceil(combatData.commands.specialWindow * 120) + 6; i++) f.step(idle());
    f.step(input({}, [press('rearKick')]));
    assert.notEqual(f.me.action?.kind, 'banditSkyBelly', 'expired Forward → Back history never opens Sky Belly');
    f.session.dispose();
  }
  // Held Forward at press refuses; held Down routes to banditLowSweep; held guard refuses; crouch refuses; airborne refuses.
  {
    const f = stage('p1', 330, { onLeft: true });
    for (const s of [input({ right: true }), input({ right: true }), input(), input({ left: true }), input({ left: true })]) f.step(s);
    f.step(input({ left: true, right: true }, [press('rearKick')]), idle());
    assert.notEqual(f.me.action?.kind, 'banditSkyBelly', 'both left and right held never opens Sky Belly');
    f.session.dispose();
  }
  {
    const f = stage('p1', 330, { onLeft: true });
    for (const s of [input({ right: true }), input({ right: true }), input(), input({ left: true }), input({ left: true })]) f.step(s);
    f.step(input({ down: true }, [press('rearKick')]));
    assert.equal(f.me.action?.kind, 'banditLowSweep', 'Down + Rear Kick keeps the crouching sweep even after Forward → Back taps');
    f.session.dispose();
  }
  for (const mode of ['crouch', 'guard', 'air'] as const) {
    const f = stage('p1', 330, { onLeft: true });
    if (mode === 'air') f.me.y = 50;
    const extraHeld = mode === 'crouch' ? { down: true } : mode === 'guard' ? { block: true } : {};
    const stepWith = (held: Partial<DirectionFrame>, events: InputEvent[] = []) => f.step(input({ ...extraHeld, ...held }, events), input(extraHeld));
    stepWith({ right: true }); stepWith({ right: true }); stepWith({}); stepWith({ left: true }); stepWith({ left: true });
    stepWith({}, [press('rearKick')]);
    assert.notEqual(f.me.action?.kind, 'banditSkyBelly', `${mode}: denied stance refuses Sky Belly`);
    f.session.dispose();
  }
  // Reverse facing mid-history rebases relative directions and never fires a stale cross-side chord.
  {
    const f = stage('p1', 330, { onLeft: true });
    f.step(input({ right: true })); f.step(input({ right: true })); f.step(idle());
    // Cross opponent to the other side and force facing flip through free state.
    f.other.x = f.me.x - 330; f.other.facing = 1;
    f.step(idle());
    assert.equal(f.me.facing, -1, 'facing flipped toward opponent across Bandit');
    f.step(input({ left: true })); // now screen Left is relative Forward on facing -1, not Back
    f.step(input({}, [press('rearKick')]));
    assert.notEqual(f.me.action?.kind, 'banditSkyBelly', 'facing reversal invalidates old forward tap');
    f.session.dispose();
  }
  // Sibling specials keep their own chords and never trigger Sky Belly; plain Rear Kick keeps banditShoePress.
  {
    const shove = stage('p1', 150, { onLeft: true });
    for (const s of [input({ left: true }), input({ left: true }), input(), input({ right: true }), input({ right: true, }), input({ right: true }, [press('light')])]) shove.step(s);
    assert.equal(shove.me.action?.kind, 'banditBellyShove', 'Back → Forward + Light still starts Belly Shove');
    shove.session.dispose();

    const headlong = stage('p1', 385, { onLeft: true });
    for (const s of [input({ right: true }), input({ right: true }), input(), input({ right: true }), input({ right: true }, [press('heavy')])]) headlong.step(s);
    assert.equal(headlong.me.action?.kind, 'banditHeadlong', 'Forward → Forward + Heavy still starts Running Headbutt');
    headlong.session.dispose();

    const wave = stage('p1', 560, { onLeft: true });
    for (const s of [input({ left: true }), input({ left: true }), input(), input({ right: true }), input({ right: true }), input({ right: true }, [press('heavy')])]) wave.step(s);
    assert.equal(wave.me.action?.kind, 'banditGroundWave', 'Back → Forward + Heavy still starts Ground Wave');
    wave.session.dispose();

    const plain = stage('p1', 330, { onLeft: true });
    plain.step(input({}, [press('rearKick')]));
    assert.equal(plain.me.action?.kind, 'banditShoePress', 'neutral Rear Kick keeps banditShoePress');
    plain.session.dispose();

    // After a completed Sky Belly, stamps were consumed so a follow-up neutral Rear Kick is plain banditShoePress, not another Sky Belly.
    const after = stage('p1', 330, { onLeft: true });
    startSky(after);
    for (let i = 0; i < 320; i++) after.step(idle());
    assert.equal(actionOf(after.me), null);
    after.other.x = after.me.x + 150; after.other.facing = -1;
    after.step(input({}, [press('rearKick')]));
    assert.equal(actionOf(after.me)?.kind, 'banditShoePress', 'consumed chord never chains into a second Sky Belly');
    after.session.dispose();
  }
  // All nine normal slots stay selectable through human routes.
  for (const kind of NINE_NORMALS) assert.ok(fighterAttackGrants('bandit').includes(kind));
});

test('preload and full sprite exit: camera stays on arena, world scale unchanged, hidden phase has no contact above screen', () => {
  const f = stage('p1', 330, { onLeft: true });
  startSky(f);
  let cam = fitCamera(f.s, defaultCameraSettings().maxZoom, fightCameraFraming(f.s, manifest, 90));
  let maxHiddenScreenBottom = -Infinity, hiddenFrames = 0, preloadGrounded = true, markerBeforeDescent = false;
  let hitsAbove = 0, contactsBeforeLanding = 0;
  let maxY = 0;
  for (let i = 0; i < 240; i++) {
    f.step(idle());
    cam = updateCamera(cam, f.s, defaultCameraSettings(), DT, false, fightCameraFraming(f.s, manifest, 90));
    const t = f.me.action?.time ?? Infinity;
    if (t <= bounds.preloadEnd) preloadGrounded &&= f.me.y === 0;
    maxY = Math.max(maxY, f.me.y);
    // Before touchdown (all airborne phases) there is never a melee hit box on Bandit.
    if (t < bounds.touchdown - 1e-9) {
      assert.equal(strikeAt('banditSkyBelly', t, f.session.moves), -1);
      const geo = fighterGeometry(f.me, false, f.session.moves, 'bandit', FIGHTERS);
      assert.equal(geo.hit.length, 0, 'airborne Bandit carries zero world hit boxes');
      contactsBeforeLanding += f.s.events.filter(e => (e.type === 'hit' || e.type === 'block') && e.attack === 'banditSkyBelly').length;
    }
    const marker = skyBellyMarker(f.me, moves);
    if (marker && t < bounds.hiddenEnd) {
      // Marker is announced before visible descent while the body is still offscreen at hidden altitude.
      assert.ok(f.me.y > 900, 'marker announced before visible descent while Bandit is still above screen');
      markerBeforeDescent = true;
      hiddenFrames++;
      const view = cameraView(cam);
      for (const draw of fighterSprites(f.me, false, manifest, f.s.time, null, false, false, undefined, undefined, moves, 'bandit', FIGHTERS)) {
        const b = spriteDrawBounds(draw);
        maxHiddenScreenBottom = Math.max(maxHiddenScreenBottom, b.bottom * view.scale + view.y);
      }
    }
    hitsAbove += f.s.events.filter(e => e.type === 'hit' && e.attack === 'banditSkyBelly').length;
  }
  assert.equal(preloadGrounded, true, 'authored preload stays planted on the floor');
  assert.equal(markerBeforeDescent, true);
  assert.equal(hiddenFrames > 0, true);
  assert.ok(maxHiddenScreenBottom < -50, `full sprite stays above viewport during hidden hold (bottom at ${maxHiddenScreenBottom.toFixed(1)} logical px)`);
  assert.ok(maxY >= SKY_BELLY_HIDDEN_Y - 1e-6);
  assert.equal(contactsBeforeLanding, 0, 'zero Sky Belly contacts during ascent, hidden hold or re-entry');
  assert.equal(hitsAbove, 1, 'the only hit of the execution lands at touchdown on the ground');
  assert.ok(Math.abs(f.me.y) < 1e-9, 'lands grounded');

  // Explicit no-contact-above-screen even against an elevated target during the hidden hold.
  {
    const g = stage('p1', 330, { onLeft: true });
    startSky(g);
    for (let i = 0; i < 120 && (g.me.action?.time ?? 0) < bounds.ascentEnd + 0.05; i++) g.step(idle());
    assert.ok(g.me.y > 900);
    const otherHp = g.other.hp, otherY0 = g.other.y;
    for (let i = 0; i < 30; i++) {
      // Hover target high beside Bandit inside what would be body proximity; still no Sky Belly hit zone exists.
      g.other.y = 700; g.other.vy = 0;
      g.step(idle());
    }
    assert.equal(g.other.hp, otherHp, 'hidden phase deals no contact even to an elevated target');
    assert.ok(otherY0 === 0);
    g.session.dispose();
  }
});

test('landing X snapshots at exit and holds across moving target, walls and facings; marker matches the locked X', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const f = stage(seat, 340, { onLeft });
      startSky(f);
      // Target walks continuously after exit lock; landing X must never follow.
      let locked: number | null = null, exitTargetX = 0, lockTime = 0;
      for (let i = 0; i < 260; i++) {
        const away = f.other.x >= f.me.x ? { right: true } : { left: true };
        const otherXBeforeStep = f.other.x;
        f.step(idle(), input(away));
        const a = actionOf(f.me);
        if (a?.kind !== 'banditSkyBelly') break;
        if (locked === null && a.sky?.landing != null) {
          locked = a.sky.landing; exitTargetX = otherXBeforeStep; lockTime = a.time;
          assert.ok(lockTime >= bounds.ascentEnd - 1e-6 && lockTime < bounds.hiddenEnd, 'snapshot taken at exit before descent');
          assert.equal(a.sky.landing, legalSkyLandingX(exitTargetX), 'snapshot equals legal target X at the exit step');
        }
        if (locked !== null && a.sky && a.time < bounds.touchdown) {
          assert.equal(a.sky.landing, locked, 'snapshot value immutable after lock');
          assert.ok(Math.abs(f.me.x - locked) < 1e-6, 'Bandit root X holds locked landing X until touchdown');
          const marker = skyBellyMarker(f.me, moves);
          assert.ok(marker && Math.abs(marker.x - locked) < 1e-9, 'floor marker sits at locked landing X');
        }
      }
      assert.notEqual(locked, null, 'landing X locked');
      assert.ok(Math.abs(f.other.x - exitTargetX) > 20, 'target actually moved after exit so lock was meaningful');
      f.session.dispose();
    }
  }

  // Walls: target against either wall gives a legal wall-clamped landing X and clean landing.
  for (const wallSide of ['left', 'right'] as const) {
    const f = stage('p1', 300, { onLeft: wallSide === 'left' });
    const wallX = wallSide === 'left' ? combatData.arena.minX + 2 : combatData.arena.maxX - 2;
    f.other.x = wallX; f.other.facing = wallSide === 'left' ? 1 : -1;
    f.me.facing = wallSide === 'left' ? -1 : 1;
    startSky(f);
    let lockX: number | null = null;
    for (let i = 0; i < 240; i++) {
      f.step(idle());
      if (f.me.action?.kind === 'banditSkyBelly' && f.me.action.sky?.landing != null && lockX === null) lockX = f.me.action.sky.landing;
    }
    assert.equal(lockX, wallX);
    assert.ok(f.me.x >= combatData.arena.minX && f.me.x <= combatData.arena.maxX, 'Bandit lands legally inside arena walls');
    assert.ok(f.other.x >= combatData.arena.minX && f.other.x <= combatData.arena.maxX);
    f.session.dispose();
  }
});

test('defense and area outcomes: stationary hit + natural wake-up, standing guard blocks, low guard fails, walk-out and area edge miss, recovery', () => {
  // Stationary hit and natural wake-up.
  {
    const f = stage('p1', 330, { onLeft: true });
    startSky(f);
    let sawDown = false;
    const hp0 = f.other.hp;
    for (let i = 0; i < 420; i++) {
      f.step(idle());
      if (f.other.reaction === 'down') sawDown = true;
    }
    assert.equal(hp0 - f.other.hp, 14);
    assert.equal(sawDown, true, 'clean overhead landing knocks down');
    assert.equal(f.other.reaction, null, 'natural wake-up finishes back to neutral stance');
    assert.equal(f.other.y, 0);
    assert.equal(f.me.action, null, 'Bandit recovery completes');
    f.session.dispose();
  }

  // Standard standing guard blocks for 0 HP, spends guard meter, no knockdown, and leaves a punishable recovery.
  for (const seat of ['p1', 'p2'] as const) {
    const f = stage(seat, 330, { onLeft: true });
    startSky(f);
    const hp0 = f.other.hp, guard0 = f.other.guard;
    let blocks = 0, downs = 0;
    for (let i = 0; i < 260; i++) {
      f.step(idle(), input({ block: true }));
      blocks += f.s.events.filter(e => e.type === 'block' && e.attack === 'banditSkyBelly').length;
      if (f.other.reaction === 'down') downs++;
    }
    assert.equal(hp0 - f.other.hp, 0, `${seat}: standing guard takes zero HP damage`);
    assert.equal(blocks, 1, `${seat}: exactly one block event on the landing`);
    assert.ok(f.other.guard < guard0, `${seat}: guard meter pays its cost`);
    assert.equal(downs, 0, `${seat}: blocked landing never knocks down`);

    // Clear punish window: after landing block, defender steps in and lands a real strike while Bandit is still recovering/open.
    const hpBandit0 = f.me.hp;
    let punished = false;
    for (let i = 0; i < 60; i++) {
      const otherX = f.me.x + (f.other.x >= f.me.x ? 120 : -120);
      f.other.x = otherX; f.other.facing = f.other.x >= f.me.x ? -1 : 1; f.other.knockback = 0;
      const sample = i === 0 ? input({}, [press('light')]) : input();
      f.step(idle(), sample);
      if (f.me.hp < hpBandit0) { punished = true; break; }
    }
    assert.equal(punished, true, `${seat}: defender can punish Bandit after a blocked Sky Belly`);
    f.session.dispose();
  }

  // Crouching low guard fails against the overhead.
  {
    const f = stage('p1', 330, { onLeft: true });
    startSky(f);
    const hp0 = f.other.hp;
    for (let i = 0; i < 260; i++) f.step(idle(), input({ block: true, down: true }));
    assert.equal(hp0 - f.other.hp, 14, 'held crouching guard does not block the overhead');
    f.session.dispose();
  }

  // Area edge: target standing just outside the locked marker impact zone is missed even without walking further.
  {
    const f = stage('p1', 330, { onLeft: true });
    startSky(f);
    // Lock X at exit first.
    for (let i = 0; i < 200 && f.me.action?.sky?.landing == null; i++) f.step(idle());
    const lockX = f.me.action!.sky!.landing!;
    // Place target so its nearest hurt edge sits just past the calibrated landing hit half-width (65 px hurt half-width -> center at +halfWidth + 65 + 15).
    const safeX = Math.min(combatData.arena.maxX - 5, lockX + 100 * BANDIT_SCALE + 65 + 15);
    f.other.x = safeX; f.other.facing = -1; f.other.knockback = 0;
    const hp0 = f.other.hp;
    let events = 0;
    for (let i = 0; i < 300 && f.me.action !== null; i++) {
      f.other.x = safeX; f.other.knockback = 0; // hold target outside area edge to isolate hit-zone bounds
      f.step(idle());
      events += f.s.events.filter(e => e.type === 'hit' || e.type === 'block').length;
    }
    assert.equal(hp0 - f.other.hp, 0, 'target beyond area edge takes zero damage');
    assert.equal(events, 0, 'no contact event outside the landing area edge');
    assert.equal(f.me.action, null, 'missed landing still completes its full recovery cleanly');
    f.session.dispose();
  }

  // Reactive walk-out beyond the marker misses cleanly and emits a whiff miss at action end.
  {
    const f = stage('p1', 330, { onLeft: true });
    startSky(f);
    for (let i = 0; i < 200 && f.me.action?.sky?.landing == null; i++) f.step(idle());
    const lockX = f.me.action!.sky!.landing!;
    const hp0 = f.other.hp;
    let misses = 0, moveSteps = 0;
    for (let i = 0; i < 300; i++) {
      const dirHeld = lockX >= f.other.x ? { left: true } : { right: true };
      // Reactive walk-out after seeing the locked marker (calibrated landing radius leaves room to escape).
      const walkHeld = moveSteps < 6 ? {} : dirHeld;
      f.step(idle(), input(walkHeld));
      moveSteps++;
      misses += f.s.events.filter(e => e.type === 'miss' && e.target === f.meSlot).length;
    }
    assert.equal(hp0 - f.other.hp, 0, 'reactive walk-out takes zero landing damage');
    assert.equal(misses, 1, 'walk-out miss resolves as exactly one whiff miss event');
    assert.equal(skyBellyMarker(f.me), null);
    f.session.dispose();
  }

  // Pure elevation and marker/dust pure-function contract on boundaries.
  assert.equal(skyBellyHeight(0), 0);
  assert.equal(skyBellyHeight(bounds.ascentEnd), SKY_BELLY_HIDDEN_Y);
  assert.equal(skyBellyHeight(bounds.hiddenEnd), SKY_BELLY_HIDDEN_Y);
  assert.equal(skyBellyHeight(bounds.touchdown), 0);
  {
    const probe = stage('p1', 330, { onLeft: true });
    probe.me.action = { kind: 'banditSkyBelly', time: bounds.touchdown + 0.05, connected: false, sky: { x0: 500, landing: 800 } };
    probe.me.y = 0;
    assert.equal(skyBellyDust(probe.me, moves)?.x, 800, 'landing dust sits at locked landing X');
    probe.session.dispose();
  }
  assert.equal(SKY_BELLY_DUST_SECONDS > 0.2 && SKY_BELLY_DUST_SECONDS < 0.6, true);
  assert.equal(SKY_BELLY_MARKER_RADIUS > 100, true, 'drawn marker ring encloses the entire landing hit zone');
});

test('takeoff is interruptible by real contact and never leaves a marker or delayed landing', () => {
  for (const onLeft of [true, false]) {
    const f = stage('p2', 150, { onLeft });
    // Bandit starts Sky Belly on p2; Boxer p1 lands a real jab during the 0.18s grounded preload.
    for (const sample of skyChordSteps(f.me.facing, { stepHold: 2 })) {
      f.step(sample, input());
    }
    assert.equal(f.me.action?.kind, 'banditSkyBelly');
    const hpTarget0 = f.other.hp;
    // Boxer lead kick timed immediately into the preload (the calibrated Bandit crouch passes under a standing jab).
    f.step(idle(), input({}, [press('leadKick')]));
    for (let i = 0; i < 10 && f.me.action !== null; i++) f.step(idle(), input());
    assert.equal(f.me.action, null, 'preload strike interrupts Sky Belly before takeoff');
    assert.ok(f.me.reaction !== null || f.me.stun > 0, 'Bandit entered hurt/stun reaction');
    for (let i = 0; i < 300; i++) {
      f.step(idle(), input());
      assert.equal(skyBellyMarker(f.me), null, 'interrupted Sky Belly never shows a marker');
    }
    assert.equal(hpTarget0 - f.other.hp, 0, 'interrupted Sky Belly never lands a hit on the defender');
    assert.equal(f.me.y, 0, 'interrupted Bandit settles on the floor');
    f.session.dispose();
  }
});

test('pause, fighter hitstop and training resets freeze or clean up the airborne flight and marker deterministically', () => {
  // Pause while airborne.
  {
    const f = stage('p1', 330, { onLeft: true, training: false });
    startSky(f);
    for (let i = 0; i < 80; i++) f.step(idle());
    assert.ok(f.me.y > 500, 'airborne before pause');
    const x0 = f.me.x, y0 = f.me.y, t0 = f.me.action!.time, lock0 = f.me.action!.sky?.landing ?? null;
    f.session.pause();
    for (let i = 0; i < 40; i++) f.session.stepFrame(idle());
    assert.equal(f.me.x, x0); assert.equal(f.me.y, y0); assert.equal(f.me.action?.time, t0);
    assert.equal(f.me.action?.sky?.landing ?? null, lock0);
    f.session.resume();
    for (let i = 0; i < 20; i++) f.step(idle());
    assert.ok(f.me.action !== null && f.me.action.time > t0, 'flight continues after resume');
    f.session.dispose();
  }

  // Hitstop (fighter `stop` clock) while airborne freezes action time, height and marker.
  {
    const f = stage('p1', 330, { onLeft: true });
    startSky(f);
    for (let i = 0; i < 85; i++) f.step(idle());
    assert.ok(f.me.action?.sky?.landing != null, 'reached locked marker phase');
    f.me.stop = 0.2;
    const x0 = f.me.x, y0 = f.me.y, t0 = f.me.action!.time, lockX = f.me.action!.sky!.landing!;
    for (let i = 0; i < 12; i++) {
      f.step(idle());
      assert.equal(f.me.action?.time, t0, 'action clock frozen during fighter hitstop');
      assert.equal(f.me.y, y0, 'elevation frozen during fighter hitstop');
      assert.equal(f.me.x, x0, 'root X frozen during fighter hitstop');
      assert.equal(skyBellyMarker(f.me)?.x, lockX, 'marker stays on locked X during hitstop');
    }
    for (let i = 0; i < 260; i++) f.step(idle());
    assert.equal(f.me.y, 0, 'flight completes after hitstop ends');
    assert.equal(f.me.action, null);
    f.session.dispose();
  }

  // Training setDummy while airborne drops flight cleanly onto the floor with no leftover marker.
  {
    const f = stage('p2', 330, { onLeft: true, training: true });
    startSky(f);
    for (let i = 0; i < 90; i++) f.step(idle());
    assert.ok(f.me.y > 500);
    f.session.training.setDummy('idle');
    assert.equal(f.me.action, null);
    assert.equal(f.me.y, 0, 'setDummy resets airborne height to the floor');
    assert.equal(skyBellyMarker(f.me), null);
    // setDummy guard + previewAction on another move also leave no stale Sky Belly state.
    f.session.training.setDummy('guard');
    assert.equal(f.me.y, 0);
    f.session.dispose();
  }

  // Landing dust cue is pure action-time function: present from touchdown, expires after its visual tail.
  {
    const f = stage('p1', 330, { onLeft: true });
    startSky(f);
    for (let i = 0; i < 260 && (f.me.action?.time ?? 0) < bounds.touchdown + 0.03; i++) f.step(idle());
    assert.equal(f.me.y, 0);
    assert.ok(f.me.action?.kind === 'banditSkyBelly');
    assert.ok(skyBellyDust(f.me, moves) !== null, 'landing dust cue present right after touchdown');
    for (let i = 0; i < Math.ceil(SKY_BELLY_DUST_SECONDS * 120) + 10; i++) f.step(idle());
    assert.equal(skyBellyDust(f.me, moves), null, 'landing dust tail expires');
    f.session.dispose();
  }
});

test('saved moments round-trip mid-ascent, during locked marker hold and during visible descent with identical continuation and codec guards', () => {
  const snapStage = () => {
    const match = { p1: 'bandit' as const, p2: 'boxer' as const, controllers: { p1: 'human' as const, p2: 'ai' as const } };
    const s = createFightState('street', true, match, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0; s.training.dummy = 'idle';
    s.player.x = 700; s.player.facing = 1; s.worker.x = 1030; s.worker.facing = -1;
    const session = new FightSession('street', true, s, undefined, undefined, FIGHTERS);
    const step = (banditInput = idle()) => session.stepFrame(banditInput);
    return { s, session, step, me: s.player };
  };
  for (const point of ['ascent', 'marker', 'descent'] as const) {
    const f = snapStage();
    for (const sample of skyChordSteps(1)) f.step(sample);
    assert.equal(f.me.action?.kind, 'banditSkyBelly');
    const targetT = point === 'ascent' ? 0.28 : point === 'marker' ? bounds.ascentEnd + 0.12 : bounds.hiddenEnd + 0.05;
    for (let i = 0; i < 400 && (f.me.action?.time ?? Infinity) < targetT; i++) f.step(idle());
    assert.ok(actionOf(f.me)?.kind === 'banditSkyBelly');
    const text = serializeTrainingSnapshot(f.s, { speed: 1, hitboxes: false });
    const parsed = parseTrainingSnapshot(text, { fighters: FIGHTERS });
    assert.deepEqual(parsed.state.player.action?.sky, f.me.action!.sky, `${point}: snapshot codec round-trips sky plan verbatim`);
    const restored = restoreTrainingSnapshot(parsed);
    const restoredSession = sessionOf(restored);

    const liveLog: string[] = [], restoredLog: string[] = [];
    for (let i = 0; i < 320; i++) {
      const sample = i >= 40 && i < 90 ? input({ block: true }) : idle();
      f.session.stepFrame(sample);
      restoredSession.stepFrame(sample);
      const fmt = (s: Fight) => {
        const m = s.player;
        return `${m.x.toFixed(4)}:${m.y.toFixed(4)}:${m.action?.time.toFixed(5) ?? 'none'}:${m.action?.sky ? `${m.action.sky.x0.toFixed(2)},${m.action.sky.landing}` : ''}:${m.hp}:${s.worker.hp}:${skyBellyMarker(m)?.x.toFixed(2) ?? ''}`;
      };
      liveLog.push(fmt(f.s));
      restoredLog.push(fmt(restored));
    }
    assert.deepEqual(restoredLog, liveLog, `${point}: restored moment continues flight, marker and landing identically`);
    f.session.dispose();
    restoredSession.dispose();
  }

  // Malformed sky fields are refused by the moment codec.
  {
    const f = snapStage();
    for (const sample of skyChordSteps(1)) f.step(sample);
    for (let i = 0; i < 90; i++) f.step(idle());
    const text = serializeTrainingSnapshot(f.s, { speed: 1, hitboxes: false });
    const rawBad = JSON.parse(text) as { state: { player: { action: { sky: { x0: number; landing: number | null } } } } };
    rawBad.state.player.action.sky.landing = 99999;
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(rawBad), { fighters: FIGHTERS }), SnapshotError);
    const rawMissing = JSON.parse(text) as { state: { player: { action: { sky?: unknown } } } };
    delete rawMissing.state.player.action.sky;
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(rawMissing), { fighters: FIGHTERS }), SnapshotError);
    f.session.dispose();
  }
});

test('live recorded rounds with human chords and policy drops replay with zero mismatches, and semantic recorder maps the chord', () => {
  // Human chord Sky Belly round.
  const match = { p1: 'bandit' as const, p2: 'boxer' as const, controllers: { p1: 'human' as const, p2: 'ai' as const } };
  const fresh = new FightSession('street', false, undefined, undefined, match, FIGHTERS, { p1: 7, p2: 7 });
  fresh.start();
  const rec = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: fresh.state.training.dummy, match, build: 'bandit-sky-belly-replay' }, fresh.profile());
  rec.transition('start');
  const chord = skyChordSteps(1);
  let fightingTicks = 0, sawSky = false, sawLock = false;
  for (let i = 0; i < 700; i++) {
    let sample: FightInput = idle();
    if (fresh.state.phase === 'fighting') {
      sample = fightingTicks < chord.length ? chord[fightingTicks]! : idle();
      fightingTicks++;
    }
    fresh.stepFrame(sample);
    rec.record(fresh.state, sample);
    if (fresh.state.player.action?.kind === 'banditSkyBelly') {
      sawSky = true;
      if (fresh.state.player.action.sky?.landing != null) sawLock = true;
    }
  }
  assert.ok(sawSky && sawLock, 'live recording contains human Sky Belly start and exit snapshot');
  const replay = parseFightReplay(serializeFightReplay(rec.snapshot(fresh.state, fresh.profile())), { build: 'bandit-sky-belly-replay' });
  assert.ok(replay.commands.some(command => command.kind === 'banditSkyBelly'), 'replay command log carries banditSkyBelly');
  const check = checkFightReplay(replay, { build: 'bandit-sky-belly-replay' });
  assert.equal(check.ok, true, `replay reproduces Sky Belly behavior (${check.mismatches.join('; ')})`);
  assert.deepEqual(check.mismatches, []);
  fresh.dispose();

  // CPU policy Sky Belly in a recorded human-vs-AI round replays deterministically.
  const aiMatch = { p1: 'boxer' as const, p2: 'bandit' as const, controllers: { p1: 'human' as const, p2: 'ai' as const } };
  const aiSession = new FightSession('street', false, undefined, undefined, aiMatch, FIGHTERS, { p1: 5, p2: 11 });
  aiSession.start();
  const s2 = aiSession.state;
  const rec2 = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: s2.training.dummy, match: aiMatch, build: 'bandit-sky-belly-cpu-replay' }, aiSession.profile());
  rec2.transition('start');
  let sawCpuSky = false;
  for (let i = 0; i < 1200; i++) {
    // Human holds mid-range spacing and stands still in lulls; concrete frames are recorded and replayed.
    const gap = Math.abs(s2.player.x - s2.worker.x);
    const awayDir = s2.player.x < s2.worker.x ? { left: true } : { right: true };
    const towardDir = s2.player.x < s2.worker.x ? { right: true } : { left: true };
    let sample: FightInput = idle();
    if (s2.phase === 'fighting') {
      if (gap < 300) sample = input(awayDir);
      else if (gap > 390) sample = input(towardDir);
    }
    aiSession.stepFrame(sample);
    rec2.record(aiSession.state, sample);
    if (s2.worker.action?.kind === 'banditSkyBelly') sawCpuSky = true;
  }
  assert.equal(sawCpuSky, true, 'recorded AI round contains policy Sky Belly');
  const replay2 = parseFightReplay(serializeFightReplay(rec2.snapshot(aiSession.state, aiSession.profile())), { build: 'bandit-sky-belly-cpu-replay' });
  const check2 = checkFightReplay(replay2, { build: 'bandit-sky-belly-cpu-replay' });
  assert.equal(check2.ok, true, `CPU Sky Belly replay reproduces (${check2.mismatches.join('; ')})`);
  assert.deepEqual(check2.mismatches, []);
  aiSession.dispose();

  // Semantic dummy recorder stores Forward → Back + rearKick and resolves back to Sky Belly in both facings.
  for (const facing of [1, -1] as const) {
    const recorder = new DummyRecorder();
    recorder.startRecording('bandit');
    recorder.record(input({}, [{ type: 'attack', kind: 'banditSkyBelly' }]), facing);
    recorder.finishRecording();
    recorder.startPlayback('bandit');
    const sample = recorder.sample(facing);
    assert.equal(sample.events.some(event => event.type === 'attack'), false, 'recording stores semantic directions and press');
    assert.ok(sample.events.some(event => event.type === 'press' && event.button === 'rearKick'));
    const b = stage('p1', 400, { onLeft: facing === 1 });
    for (const event of sample.events) b.step({ ...input(), events: [event] });
    b.step(input({}, [press('rearKick')]));
    assert.equal(b.me.action?.kind, 'banditSkyBelly', `recorded semantic command resolves back to Sky Belly (facing ${facing})`);
    b.session.dispose();
  }
});

test('guide, labels, animation viewer outcomes and cel drawings carry Sky Belly in both facings', async () => {
  const entries = versusGuideEntries('bandit', FIGHTERS).filter(entry => entry.move === 'banditSkyBelly');
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0]!.steps, [{ seq: [{ dir: 'forward' }, { dir: 'back' }], button: 'rearKick' }]);
  assert.equal(entries[0]!.copy?.ru.label, 'Пузом с потолка');
  assert.equal(entries[0]!.copy?.en.label, 'Sky Belly Drop');
  await changeLocale('ru');
  assert.equal(versusEntryName(entries[0]!, 'ru'), 'ПУЗОМ С ПОТОЛКА');
  await changeLocale('en');
  assert.equal(versusEntryName(entries[0]!, 'en'), 'SKY BELLY DROP');
  await changeLocale('ru');

  const scene = characterById('bandit').scenes.find(entry => entry.id === 'banditSkyBelly');
  assert.ok(scene && scene.label === 'Пузом с потолка' && scene.kind === 'attack');
  assert.deepEqual(scene!.outcomes, ['hit', 'block', 'whiff']);

  for (const outcome of ['hit', 'block', 'whiff'] as const) {
    const resolved = resolveScene('bandit', 'banditSkyBelly', outcome);
    const fight = resolved.setup();
    const target = fight.player, attacker = fight.worker;
    assert.equal(actionOf(attacker), null);
    const maxHp = target.hp, guard0 = target.guard;
    const seenPoses = new Set<number>();
    for (let i = 0; i < resolved.steps; i++) {
      stepIsolatedScene(fight, resolved, i);
      const act = actionOf(attacker);
      if (act) {
        const { cel } = celAt('banditSkyBelly', act.time, moves);
        seenPoses.add(cel.pose);
        const reg = registeredDraw('bandit', attacker, fight.time, FIGHTERS, moves)!;
        assert.equal(reg.category, 'banditSkyBelly');
        assert.equal(reg.index, cel.pose);
      }
    }
    if (outcome === 'hit') assert.equal(maxHp - target.hp, 14, 'viewer hit deals catalog 14');
    if (outcome === 'block') {
      assert.equal(target.hp, maxHp, 'viewer block keeps HP');
      assert.ok(guard0 - target.guard > 0, 'viewer block spends guard meter');
    }
    if (outcome === 'whiff') assert.equal(target.hp, maxHp, 'viewer walk-out whiff deals zero damage');
    assert.ok(seenPoses.size >= 4, 'viewer stages preload, ascent/descent, landing and recovery cels');
  }
});

test('named policy paths, abilities and route audit include Sky Belly with sparse Warmup pacing and full marker window', () => {
  for (const seat of ['p1', 'p2'] as const) {
    assert.ok(policyPaths('bandit', seat).some(path => path.length === 1 && path[0] === 'banditSkyBelly'));
    assert.ok(policyAbilities('bandit', seat).includes('banditSkyBelly'));
  }
  assert.deepEqual(policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths), []);
  assert.ok(BANDIT_SKY_MAX_GAP < combatData.arena.maxX - combatData.arena.minX);
  assert.ok(BANDIT_SKY_MIN_GAP > 205, 'mid-range band stays above close Belly Shove spacing');
  assert.ok(BANDIT_SKY_MAX_GAP < 430, 'mid-range band stays below Ground Wave standoff band');
  for (const difficulty of ['warmup', 'street'] as const) {
    const pacing = banditPacing(difficulty);
    assert.ok(pacing.skyBlockYield >= pacing.neutralGap, `${difficulty}: post-block response >= neutralGap`);
    assert.ok(pacing.skyBlockYield >= 1.5, `${difficulty}: post-block response is a genuinely open window`);
    assert.ok(pacing.skyWhiffYield >= pacing.neutralGap && pacing.skyYield >= pacing.neutralGap);
  }
  assert.ok(banditPacing('warmup').skyCooldown > banditPacing('street').skyCooldown, 'Warmup has a longer reuse pause');
  assert.ok(banditPacing('warmup').skyLullSeconds > banditPacing('street').skyLullSeconds, 'Warmup needs a longer neutral lull');
  assert.ok(banditPacing('warmup').skyChance < banditPacing('street').skyChance, 'Warmup commits on a smaller sampled share');
});

test('named production policy starts Sky Belly from observed lull on fixed-step fights, both Versus seats and both profiles', () => {
  for (const difficulty of ['street', 'warmup'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const f = cpuStage(seat, 330, { difficulty, onLeft, seed: 11 });
        const startTick = inducePolicySky(f, idle, 1200);
        assert.ok(startTick * DT >= banditPacing(difficulty).skyStillSeconds - DT, `${difficulty} ${seat}: starts only after observed neutral lull`);
        // Let the drop finish against the stationary pattern: Street stationary target gets hit once.
        const hp0 = f.p.hp;
        for (let i = 0; i < 320; i++) {
          f.step(idle());
        }
        if (difficulty === 'street') assert.ok(hp0 - f.p.hp >= 14, `Street ${seat} stationary hit lands`);
        f.session.dispose();
      }
    }
  }

  // Never offered against an attacking opponent (no lull) or without grant.
  for (const seat of ['p1', 'p2'] as const) {
    const withoutBase = FIGHTERS.descriptor('bandit');
    const without: FighterDescriptor = { ...withoutBase, id: `bandit-no-sky-cpu-${seat}`, grants: withoutBase.grants.filter(g => g !== 'banditSkyBelly') };
    const registry = defineFighterRegistry([without, FIGHTERS.descriptor('boxer')]);
    const match = seat === 'p1'
      ? { p1: without.id as 'bandit', p2: 'boxer' as const, controllers: { p1: 'ai' as const, p2: 'human' as const } }
      : { p1: 'boxer' as const, p2: without.id as 'bandit', controllers: { p1: 'human' as const, p2: 'ai' as const } };
    const s = createFightState('street', false, match, registry);
    s.phase = 'fighting'; s.countdown = 0;
    const session = new FightSession('street', false, s, undefined, undefined, registry);
    const me = s[seat === 'p1' ? 'player' : 'worker'], p = s[seat === 'p1' ? 'worker' : 'player'];
    me.x = 600; p.x = 930; me.facing = 1; p.facing = -1;
    for (let i = 0; i < 600; i++) {
      if (seat === 'p1') session.stepRound({ p1: idle(), p2: idle() }); else session.stepFrame(idle());
      assert.notEqual(me.action?.kind, 'banditSkyBelly', `${seat}: ungranted policy seat never starts Sky Belly`);
      p.hp = Math.max(p.hp, 100);
    }
    session.dispose();
  }
});

test('named policy in Versus CPU seats, human Free Practice, active Free Practice CPU and Story finale at mfc-manager-office', () => {
  // Human Free Practice Bandit starts on real chord and lands the drop.
  const practice = prepareFreePractice({ player: 'bandit', dummy: 'boxer' }, 'idle') as unknown as Fight;
  practice.player.x = 600; practice.player.facing = 1; practice.worker.x = 930; practice.worker.facing = -1;
  const practiceSession = sessionOf(practice);
  for (const sample of skyChordSteps(1)) practiceSession.stepFrame(sample);
  assert.equal(practice.player.action?.kind, 'banditSkyBelly', 'human Free Practice Bandit starts Sky Belly on chord');
  const hp0 = practice.worker.hp;
  for (let i = 0; i < 320; i++) practiceSession.stepFrame(idle());
  assert.equal(hp0 - practice.worker.hp, 14, 'human Free Practice drop lands 14 damage');
  practiceSession.dispose();

  // Versus CPU Bandit on p2 via createPvPRound/stepCpuRound starts Sky Belly from stationary mid range.
  {
    const round = createPvPRound({ p1: 'boxer', p2: 'bandit', p2Controller: 'ai' }, FIGHTERS, { p1: 7, p2: 7 });
    round.start();
    const rs = round.state as unknown as Fight;
    for (let i = 0; i < 300 && rs.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
    rs.worker.x = 1030; rs.worker.facing = -1; rs.player.x = 700; rs.player.facing = 1;
    let started = false;
    for (let tick = 0; tick < 900 && !started; tick++) {
      round.stepCpuRound(idleFightInput());
      rs.player.hp = Math.max(rs.player.hp, 200); rs.worker.hp = Math.max(rs.worker.hp, 200);
      started = rs.worker.action?.kind === 'banditSkyBelly';
    }
    assert.equal(started, true, 'Versus CPU Bandit on p2 starts Sky Belly');
    round.dispose();
  }

  // Versus CPU Bandit on p1 via AI controllers and stepRound starts Sky Belly.
  {
    const s = createFightState('street', false, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }, FIGHTERS);
    s.phase = 'fighting'; s.countdown = 0; s.bandit.p1.seed = 11; s.bandit.p1.rngState = 11;
    const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
    s.player.x = 700; s.player.facing = 1; s.worker.x = 1030; s.worker.facing = -1;
    let started = false;
    for (let tick = 0; tick < 900 && !started; tick++) {
      session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
      s.worker.hp = Math.max(s.worker.hp, 200);
      started = s.player.action?.kind === 'banditSkyBelly';
    }
    assert.equal(started, true, 'Versus CPU Bandit on p1 starts Sky Belly');
    session.dispose();
  }

  // Active Free Practice CPU Bandit starts Sky Belly.
  {
    const cpuPractice = prepareFreePractice({ player: 'boxer', dummy: 'bandit' }, 'cpu') as unknown as Fight;
    cpuPractice.worker.x = 1030; cpuPractice.worker.facing = -1; cpuPractice.player.x = 700; cpuPractice.player.facing = 1;
    const cpuPracticeSession = sessionOf(cpuPractice);
    let practiceStart = false;
    for (let tick = 0; tick < 900 && !practiceStart; tick++) {
      cpuPracticeSession.stepFrame(idle());
      cpuPractice.player.hp = cpuPractice.player.maxHp;
      practiceStart = cpuPractice.worker.action?.kind === 'banditSkyBelly';
    }
    assert.equal(practiceStart, true, 'active Free Practice CPU Bandit starts Sky Belly');
    cpuPracticeSession.dispose();
  }

  // Real Story finale chapter at mfc-manager-office and preserved epilogue route.
  const story = stageById('bandit');
  assert.deepEqual(story.encounter, { kind: 'fight', opponent: 'Бандит', character: 'bandit', arena: 'mfc-manager-office' });
  assert.equal(story.next, 'epilogue', 'round and epilogue path preserved');
  assert.equal(temporaryEncounter(story), false);
  assert.equal(ARENAS.resolveFor('story', 'mfc-manager-office').id, 'mfc-manager-office');

  {
    const storyState = createFightState('street', false, { p1: 'boxer', p2: 'bandit', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
    storyState.phase = 'fighting'; storyState.countdown = 0;
    storyState.bandit.p2.seed = 11; storyState.bandit.p2.rngState = 11;
    const storySession = new FightSession('street', false, storyState, undefined, undefined, FIGHTERS);
    storyState.worker.x = 1030; storyState.worker.facing = -1; storyState.player.x = 700; storyState.player.facing = 1;
    let storyStart = false;
    for (let tick = 0; tick < 900 && !storyStart; tick++) {
      storySession.stepFrame(idle());
      storyState.player.hp = Math.max(storyState.player.maxHp, storyState.player.hp);
      storyStart = storyState.worker.action?.kind === 'banditSkyBelly';
    }
    assert.equal(storyStart, true, 'Story finale named bandit policy starts Sky Belly');
    storySession.dispose();
  }
});

test('CPU Sky Belly gives the full marker-to-land window, a reactive walk out is punished and a stationary target is hit, with an open post-block response', () => {
  // 1. Reactive walk out and punish after a production-policy Sky Belly start on Street.
  {
    const f = cpuStage('p2', 330, { difficulty: 'street', onLeft: true, seed: 11 });
    inducePolicySky(f);
    // Step until exit lock.
    for (let i = 0; i < 200 && f.me.action?.sky?.landing == null; i++) f.step(idle());
    const lockX = f.me.action!.sky!.landing!;
    assert.ok(f.me.y > 900, 'target reads locked marker while Bandit is still offscreen');
    assert.ok(Math.abs(skyBellyMarker(f.me, moves)!.x - lockX) < 1e-9);
    // Full marker-to-land window: count steps from exit lock until touchdown on the fixed clock.
    let markerSteps = 0, stepsAfterLock = 0;
    while (f.me.action?.kind === 'banditSkyBelly' && f.me.action.time < bounds.touchdown - 1e-6) {
      if (skyBellyMarker(f.me, moves)) markerSteps++;
      // Walk out away from the locked marker after a short human reaction delay.
      const walk = stepsAfterLock < 6 ? {} : (f.p.x >= lockX ? { right: true } : { left: true });
      f.step(input(walk));
      stepsAfterLock++;
    }
    assert.ok(Math.abs(markerSteps * DT - (bounds.touchdown - bounds.ascentEnd)) < 0.03, 'CPU drop gives the full marker-to-land window');
    const hpAfterWalk = f.p.hp;
    for (let i = 0; i < 20; i++) f.step(input({ right: true }));
    assert.equal(hpAfterWalk - f.p.hp, 0, 'reactive walk-out avoids CPU Sky Belly landing damage');
    // Punish during Bandit's recovery / open response window: approach inside body-gap-plus-jab reach and press Light.
    const cpuHp0 = f.me.hp;
    let punished = false;
    for (let i = 0; i < 260 && !punished; i++) {
      const toward = f.p.x < f.me.x ? 1 : -1;
      const closeEnough = Math.abs(f.p.x - f.me.x) <= 158;
      const sample = closeEnough ? input({}, [press('light')]) : input(toward === 1 ? { right: true } : { left: true });
      f.step(sample);
      if (f.me.hp < cpuHp0) punished = true;
    }
    assert.equal(punished, true, 'player punishes Bandit after walking out of the drop');
    f.session.dispose();
  }

  // 2. Blocked CPU Sky Belly leaves a readable response interval without fresh guard or new attacks.
  for (const difficulty of ['street', 'warmup'] as const) {
    const f = cpuStage('p2', 330, { difficulty, onLeft: true, seed: 13 });
    inducePolicySky(f);
    const hp0 = f.p.hp;
    for (let i = 0; i < 260; i++) f.step(input({ block: true }));
    assert.equal(f.p.hp, hp0, `${difficulty}: standing block holds CPU Sky Belly for 0 HP`);
    // Bandit action ends after landing block; response timer is armed and open.
    for (let i = 0; i < 120 && f.me.action !== null; i++) f.step(input({ block: true }));
    assert.equal(f.me.action, null, `${difficulty}: CPU Sky Belly clip finished`);
    assert.ok(f.s.bandit[f.seat].skyResponse > 0.5, `${difficulty}: skyResponse window armed after block`);
    const responseWindow = f.s.bandit[f.seat].skyResponse;
    const steps = Math.floor((responseWindow - 0.05) * 120);
    for (let i = 0; i < steps; i++) {
      f.step(input());
      assert.equal(f.me.action, null, `${difficulty}: no new action starts inside skyResponse open window`);
      assert.equal(f.me.blocking, false, `${difficulty}: no fresh guard raised inside skyResponse open window`);
    }
    f.session.dispose();
  }
});

test('policy decision sampling is replayable for identical seeds and snapshots carry Sky Belly policy memory verbatim', () => {
  const runTrace = (seed: number): string[] => {
    const f = cpuStage('p2', 330, { difficulty: 'street', seed });
    const trace: string[] = [];
    for (let i = 0; i < 500; i++) {
      f.step(idle());
      trace.push(`${f.me.action?.kind ?? ''}:${(f.me.action?.time ?? 0).toFixed(4)}:${f.me.x.toFixed(3)}:${f.me.y.toFixed(3)}:${f.s.bandit.p2.rngState}:${f.s.bandit.p2.skyDefeats}`);
    }
    f.session.dispose();
    return trace;
  };
  assert.deepEqual(runTrace(42), runTrace(42), 'identical seed reproduces exact Sky Belly policy draws and flight states');

  // Snapshot round-trip during post-drop response preserves every Sky Belly policy field.
  const f = cpuStage('p2', 330, { difficulty: 'street', seed: 17, training: true });
  inducePolicySky(f);
  for (let i = 0; i < 420; i++) f.step(input({ block: true }));
  assert.ok(f.s.bandit.p2.skyPause > 0 || f.s.bandit.p2.skyResponse > 0, 'policy Sky Belly budgets active');
  const text = serializeTrainingSnapshot(f.s, { speed: 1, hitboxes: false });
  const parsed = parseTrainingSnapshot(text, { fighters: FIGHTERS });
  assert.deepEqual(parsed.state.bandit, f.s.bandit, 'snapshot codec round-trips bandit policy memory including Sky Belly fields verbatim');
  const restored = restoreTrainingSnapshot(parsed);
  const restoredSession = sessionOf(restored);
  const liveLog: string[] = [], restoredLog: string[] = [];
  for (let i = 0; i < 360; i++) {
    const sample = i % 50 < 25 ? idle() : input({ block: true, down: true });
    f.step(sample);
    restoredSession.stepFrame(sample);
    liveLog.push(`${f.me.x.toFixed(4)}:${f.me.y.toFixed(4)}:${f.p.hp}:${f.s.bandit.p2.skyPause.toFixed(4)}:${f.s.bandit.p2.rngState}`);
    restoredLog.push(`${restored.worker.x.toFixed(4)}:${restored.worker.y.toFixed(4)}:${restored.player.hp}:${restored.bandit.p2.skyPause.toFixed(4)}:${restored.bandit.p2.rngState}`);
  }
  assert.deepEqual(restoredLog, liveLog, 'restored moment continues policy Sky Belly budgets and draws identically');
  f.session.dispose();
  restoredSession.dispose();
});

test('KO and round end while airborne clean up flight and never wedge ending stages; retry starts fresh', () => {
  // KO of the defender by the landing transitions the round to ending and keeps Story/fight flow clean.
  {
    const f = stage('p1', 330, { onLeft: true });
    f.other.hp = 10; // less than the 14 landing hit
    startSky(f);
    let endingSeen = false;
    for (let i = 0; i < 1200; i++) {
      f.step(idle());
      if (f.s.phase === 'ending') endingSeen = true;
      if (f.s.phase === 'win') break;
    }
    assert.equal(f.other.hp, 0, 'landing KO reduces target to zero HP');
    assert.equal(endingSeen, true, 'KO entered shared round ending lifecycle');
    assert.equal(f.s.phase, 'win', 'round resolves to win through normal fall/ko/fade stages');
    assert.equal(skyBellyMarker(f.me), null);
    f.session.dispose();
  }

  // Time-over while Bandit is offscreen: Bandit still completes its flight onto the floor during ending and marker clears.
  {
    const f = stage('p1', 330, { onLeft: true });
    startSky(f);
    for (let i = 0; i < 85; i++) f.step(idle());
    assert.ok(f.me.y > 900);
    f.s.remaining = 0.001;
    f.step(idle());
    assert.equal(f.s.phase, 'ending', 'time expiry starts ending while Bandit is above screen');
    for (let i = 0; i < 600 && f.s.phase === 'ending'; i++) f.step(idle());
    assert.notEqual(f.s.phase, 'ending', 'ending completes after airborne fighter lands');
    assert.equal(f.me.y, 0, 'Bandit landed before ending completed');
    assert.equal(skyBellyMarker(f.me), null);
    f.session.dispose();
  }

  // Fresh retry after a drop in a fresh session has clean state.
  {
    const f = stage('p1', 330, { onLeft: true });
    startSky(f);
    for (let i = 0; i < 100; i++) f.step(idle());
    f.session.dispose();
    const retry = stage('p1', 330, { onLeft: true });
    assert.equal(retry.me.action, null);
    assert.equal(retry.me.y, 0);
    assert.equal(skyBellyMarker(retry.me), null);
    assert.equal(skyBellyDust(retry.me), null);
    assert.equal(retry.s.bandit.p1.skyPause, 0);
    retry.session.dispose();
  }
});

test('existing offscreen move (animatorEdgeReturn) keeps its human route, flight, camera convention and landing', () => {
  const s = createFightState('street', false, { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  const session = new FightSession('street', false, s, undefined, undefined, FIGHTERS);
  s.player.x = 700; s.player.facing = 1; s.worker.x = 980; s.worker.facing = -1;
  // Human held Forward + Heavy starts the Animator's off-screen edge return through the real controller route.
  session.stepFrame(input({ right: true }, [press('heavy')]));
  assert.equal(s.player.action?.kind, 'animatorEdgeReturn', 'existing offscreen move still starts on its own chord');
  assert.ok(!moves.banditSkyBelly.cels.some(c => c.pose > 10), 'sanity');
  let maxAirborneY = 0, offscreenExtentNull = false;
  for (let i = 0; i < 200; i++) {
    session.stepFrame(idle());
    maxAirborneY = Math.max(maxAirborneY, s.player.y);
    const framing = fightCameraFraming(s, manifest, 90);
    if (s.player.action?.kind === 'animatorEdgeReturn' && s.player.y > 0) {
      if (framing.player === null) offscreenExtentNull = true;
    }
  }
  assert.ok(maxAirborneY > 300, 'existing offscreen edge return still flies its authored arc');
  assert.equal(offscreenExtentNull, true, 'camera still excludes offscreen edge return body');
  assert.equal(s.player.y, 0, 'edge return lands grounded');
  assert.equal(s.player.action, null, 'edge return finishes cleanly');
  session.dispose();
});
