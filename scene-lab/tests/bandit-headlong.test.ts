import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ATTACK_IDS, BANDIT_ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { AbilityGate } from '../src/fight/abilities.ts';
import { celAt, createMoveCatalog, moves, poseLimit, strikeAt, strikeStarts } from '../src/fight/moves.ts';
import { lightHandOf, meleeRoute } from '../src/fight/commands.ts';
import { BANDIT_POSE_REGISTRATION, poseContactBoxes, registeredClip, registeredClipPose } from '../src/fight/pose-registration.ts';
import { spriteSets, validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { idleFallbackSprite, registeredDraw } from '../src/fight/boxer-animation.ts';
import { fighterGeometry, overlaps, type Box } from '../src/fight/geometry.ts';
import { versusGuideEntries, versusEntryName } from '../src/game/versus-guide.ts';
import { characterById } from '../src/animation-viewer/catalog.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput, seatRuntime } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { DummyRecorder } from '../src/fight/dummy-recorder.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { checkFightReplay, FightReplayRecorder, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { policyAbilities, policyPaths } from '../src/fight/cpu-policy.ts';
import { policyRouteAudit, PRODUCTION_HUMAN_ONLY } from '../src/fight/officer-routes.ts';
import { BANDIT_HEADLONG_MAX_GAP, BANDIT_HEADLONG_MIN_GAP, banditPacing } from '../src/fight/bandit-brain.ts';
import { stageById, temporaryEncounter } from '../src/game/route.ts';
import { ARENAS } from '../src/fight/arenas.ts';
import { changeLocale } from '../src/i18n/index.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import type { DirectionFrame, Fight, Fighter, FightEvent, InputEvent, PressButton, Seat } from '../src/fight/types.ts';
import { BANDIT_SCALE, scaleBoxBy, scaleBoxesBy } from '../src/fight/fighter-scale.ts';

/**
 * Bandit's Running Headbutt («С разбега», #1125): pinned specials-v1 art at
 * 8e40da65, one blockable mid forehead contact at the end of a bounded run
 * budget, no hit zone on load/early run/recovery, smooth legal travel stopped
 * explicitly at wall or forced body separation, clean push with no side swap,
 * Forward → Forward + Heavy relative chord on the shared history grammar, and
 * the named `bandit` policy's observed-retreat commitment with readable
 * recovery/response intervals on Warmup and Street.
 */

const DT = 1 / 120;
const SOURCE_REVISION = '8e40da6592e39c32f3042b4ac9146d1f765c2b79';
const BASE_IDLE_SHA = '3413cd206639697589bae117de75e28714b1cc39503176fef58185865c9fbac7';
const NINE_NORMALS = [
  'banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge', 'banditShoePress',
  'banditLowStraight', 'banditLowRising', 'banditLowShoe', 'banditLowSweep',
] as const;

interface LedgerRecord {
  key: string; index: number; id: string; pose: string;
  source: string; source_revision: string; source_sha256: string;
  source_sheet?: string; source_sheet_sha256?: string; source_origin_for_padded_cel?: number[];
  calibration: number;
  runtime: string; runtime_sha256: string;
  decoded_rgba_sha256: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  provisional_scale: number;
  sole_above_anchor: number; crown: number;
  rgba_matches_source?: boolean;
  hurt: Box[];
  forehead_box?: Box; hands_box?: Box;
  contact_scene?: { x: number; height: number };
  hit?: Box[];
}

const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/bandit-headlong-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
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
const pinned = JSON.parse(readFileSync(new URL('../../handoff/fighters/bandit/specials-v1/registration.json', import.meta.url), 'utf8')) as {
  approved: Record<string, { sha256?: string }>;
  frames: Record<string, { file: string; anchor: number[]; scale: number; features?: { forehead?: number[] } }>;
};

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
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
const kindOf = (f: Fighter): string | undefined => f.action?.kind;

function headlongSteps(facing: number, holdForward = false): FightInput[] {
  const forward = facing === 1 ? { right: true } : { left: true };
  const last = holdForward ? forward : {};
  return [
    input(forward), input(forward), input(), input(),
    input(forward), input(forward), input(last), input(last, [press('heavy')]),
  ];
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

function branch(seat: Seat, options: { gap?: number; onLeft?: boolean; banditId?: string; registry?: FighterRegistry; startX?: number } = {}): Branch {
  const id = options.banditId ?? 'bandit';
  const registry = options.registry ?? FIGHTERS;
  const round = createPvPRound(seat === 'p1'
    ? { p1: id, p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: id, p2Controller: 'human' }, registry);
  const s = beginRound(round);
  const onLeft = options.onLeft ?? true, gap = options.gap ?? 480;
  const meSlot = seat === 'p1' ? 'player' : 'worker';
  const otherSlot = seat === 'p1' ? 'worker' : 'player';
  const me = s[meSlot], other = s[otherSlot];
  me.x = options.startX ?? 780;
  other.x = onLeft ? me.x + gap : me.x - gap;
  me.facing = onLeft ? 1 : -1;
  other.facing = -me.facing as 1 | -1;
  round.stepFrame({ p1: idle(), p2: idle() });
  assert.equal(me.facing, onLeft ? 1 : -1);
  return { round, s, me, other, seat, meSlot, otherSlot };
}

function stepBranch(b: Branch, sample: FightInput, otherSample: FightInput = idle()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: otherSample } : { p1: otherSample, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

interface RunTrace {
  events: FightEvent[];
  minGap: number;
  crossed: boolean;
  maxContacts: number;
  sawDown: boolean;
  sawLaunch: boolean;
  everActivePose: boolean;
  sawActiveBeforeWindup: boolean;
  hitOnRunFrames: number;
  runFrames: number;
}

function runHumanHeadlong(b: Branch, options: {
  guard?: boolean; holdForward?: boolean; moveTargetAfterStart?: (step: number, b: Branch) => void; maxTicks?: number;
} = {}): RunTrace {
  const sign0 = Math.sign(b.other.x - b.me.x);
  const guardSample = () => (options.guard ? input({ block: true }) : idle());
  const trace: RunTrace = {
    events: [], minGap: Infinity, crossed: false, maxContacts: 0, sawDown: false, sawLaunch: false,
    everActivePose: false, sawActiveBeforeWindup: false, hitOnRunFrames: 0, runFrames: 0,
  };
  const chord = headlongSteps(b.me.facing, options.holdForward);
  chord.forEach((sample, index) => {
    stepBranch(b, sample, guardSample());
    trace.events.push(...(b.s.events as FightEvent[]));
    if (index < chord.length - 1) assert.notEqual(b.me.action?.kind, 'banditHeadlong', 'headlong never starts before its Heavy press');
  });
  assert.equal(b.me.action?.kind, 'banditHeadlong', 'the Forward → Forward + Heavy chord starts Running Headbutt');
  assert.equal(b.me.action?.time, 0, 'the headlong starts on its first simulation step');
  for (let i = 0; i < (options.maxTicks ?? 200) && (b.me.action !== null || i < 6); i++) {
    if (options.moveTargetAfterStart) options.moveTargetAfterStart(i, b);
    const events = stepBranch(b, idle(), guardSample());
    trace.events.push(...events);
    if (b.me.action) {
      const a = b.me.action;
      const { cel, index } = celAt('banditHeadlong', a.time, moves);
      if (cel.phase === 'active') trace.everActivePose = true;
      if (index >= 1 && index <= 3) {
        trace.runFrames += 1;
        if (cel.hit.length > 0) trace.hitOnRunFrames += 1;
        const geom = fighterGeometry(b.me, false, moves, 'bandit', FIGHTERS);
        if (geom.hit.length > 0 || strikeAt('banditHeadlong', a.time, moves) >= 0) trace.sawActiveBeforeWindup = true;
      }
      trace.maxContacts = Math.max(trace.maxContacts, a.contacts?.length ?? 0);
    }
    const gap = Math.abs(b.other.x - b.me.x);
    trace.minGap = Math.min(trace.minGap, gap);
    if (Math.sign(b.other.x - b.me.x) !== sign0) trace.crossed = true;
    if (b.other.reaction === 'down' || b.s.transfer !== null) trace.sawDown = true;
    if (b.other.y > 0.01) trace.sawLaunch = true;
  }
  assert.equal(b.me.action, null, 'the Running Headbutt clip returns to stance');
  return trace;
}

interface CpuFixture {
  state: Fight;
  session: FightSession;
  seat: Seat;
  me: Fighter;
  p: Fighter;
  meSlot: 'player' | 'worker';
  pSlot: 'player' | 'worker';
}

function cpuFight(seat: Seat, options: {
  difficulty?: Difficulty; onLeft?: boolean; gap?: number; training?: boolean; registry?: FighterRegistry; banditId?: string; baseX?: number;
} = {}): CpuFixture {
  const difficulty = options.difficulty ?? 'street';
  const registry = options.registry ?? FIGHTERS;
  const id = options.banditId ?? 'bandit';
  const characters = seat === 'p1' ? { p1: id, p2: 'boxer' } : { p1: 'boxer', p2: id };
  const match = {
    p1: characters.p1 as 'boxer', p2: characters.p2 as 'bandit',
    controllers: { p1: (seat === 'p1' ? 'ai' : 'human') as 'ai' | 'human', p2: (seat === 'p2' ? 'ai' : 'human') as 'ai' | 'human' },
  };
  const training = options.training === true;
  const state = createFightState(difficulty, training, match, registry);
  if (training) state.training.dummy = 'cpu';
  state.phase = 'fighting'; state.countdown = 0;
  const meSlot = seat === 'p1' ? 'player' : 'worker';
  const pSlot = seat === 'p1' ? 'worker' : 'player';
  const me = state[meSlot], p = state[pSlot];
  const onLeft = options.onLeft ?? true, gap = options.gap ?? 470;
  const center = options.baseX ?? 800;
  me.x = onLeft ? center + gap / 2 : center - gap / 2; me.facing = onLeft ? -1 : 1;
  p.x = onLeft ? center - gap / 2 : center + gap / 2; p.facing = -me.facing as 1 | -1;
  const session = new FightSession(difficulty, training, state, undefined, undefined, registry);
  return { state, session, seat, me, p, meSlot, pSlot };
}

function stepCpu(f: CpuFixture, humanSample: FightInput): FightEvent[] {
  if (f.seat === 'p2') f.session.stepFrame(humanSample);
  else f.session.stepRound({ p1: idleFightInput(), p2: humanSample });
  return [...(f.state.events as FightEvent[])];
}

/** Steps a player retreat until the named policy starts Running Headbutt; returns the start tick and start gap. */
function inducePolicyHeadlong(f: CpuFixture, maxTicks = 900): { startTick: number; startGap: number } {
  const away = f.p.x < f.me.x ? { left: true } : { right: true };
  for (let tick = 0; tick < maxTicks; tick++) {
    stepCpu(f, input(away));
    f.p.hp = Math.max(f.p.hp, 200); f.me.hp = Math.max(f.me.hp, 80);
    if (f.me.action?.kind === 'banditHeadlong') return { startTick: tick, startGap: Math.abs(f.p.x - f.me.x) };
    assert.notEqual(f.me.action?.kind, 'banditBellyShove', 'close Belly Shove does not hijack the headlong retreat setup');
  }
  return { startTick: -1, startGap: -1 };
}

test('Running Headbutt joins the released Bandit catalog on Forward → Forward + Heavy with its measured tuning and one terminal hit cel', () => {
  assert.equal(RULES_IDENTITY_VERSION, 170, 'the rules identity moves for Running Headbutt');
  assert.ok((ATTACK_IDS as readonly string[]).includes('banditHeadlong'));
  assert.ok(BANDIT_ATTACK_IDS.includes('banditHeadlong'));
  assert.ok(fighterAttackGrants('bandit').includes('banditHeadlong'));
  assert.deepEqual(fighterAttackGrants('bandit'), [...NINE_NORMALS, 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow']);
  assert.deepEqual(meleeRoute('banditHeadlong'), { stance: 'standing', entry: 'standalone', transition: 'hold' });
  assert.equal(lightHandOf('banditHeadlong'), null, 'Heavy-based special never moves the Light hand selector');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('banditHeadlong')), false, 'special joins no finite combo recipe');

  const m = moves.banditHeadlong;
  assert.equal(m.damage, 16);
  assert.equal(m.level, 'mid');
  assert.equal(m.push, 52);
  assert.equal(m.guardPush, 24);
  assert.equal(m.hitstun, 0.44);
  assert.equal(m.reaction, 'heavy');
  assert.equal(m.lift, 0, 'clean hit pushes away without launch or knockdown');
  assert.deepEqual(m.slide, { distance: 222 * BANDIT_SCALE, cels: [1, 2, 3] }, 'finite travel budget matches the calibrated three preview run beats');
  assert.equal('advance' in combatData.moves.banditHeadlong, false);
  assert.ok(Math.abs(m.windup - 0.39) < 1e-9, `0.16 load + 0.23 early run = 0.39s meaningful startup (got ${m.windup})`);
  assert.ok(Math.abs(m.active - 0.10) < 1e-9);
  assert.ok(Math.abs(m.recovery - 0.36) < 1e-9, '0.22 braking + 0.14 stance return gives a punishable recovery');
  assert.equal(m.cels.filter(cel => cel.phase === 'active').length, 1, 'one active terminal cel only');
  m.cels.forEach((cel, index) => {
    if (index === 4) {
      assert.equal(cel.phase, 'active');
      assert.equal(cel.pose, 4);
      assert.equal(cel.hit.length, 1);
    } else {
      assert.notEqual(cel.phase, 'active');
      assert.deepEqual(cel.hit, [], `cel ${index} (phase ${cel.phase}) carries no hit zone`);
    }
    assert.deepEqual(cel.hurt, combatData.geometry.banditHeadlong[cel.pose], `cel ${index} hurt matches its drawn pose envelope`);
  });
  assert.equal(spriteSets.banditHeadlong.count, 5);
  assert.equal(poseLimit('banditHeadlong'), 4);
  assert.equal(createMoveCatalog()[ 'banditHeadlong'].slide?.distance, 222 * BANDIT_SCALE, 'catalog profile clone preserves the calibrated slide tuning');
});

test('the approved cels, source hashes, source sheets, calibration and lossless runtime ledger are bound', () => {
  assert.equal(ledger.length, 5);
  assert.deepEqual(ledger.map(entry => entry.pose), ['idle-a', 'run-load', 'run-stride', 'run-pass', 'run-hit']);
  for (const entry of ledger) {
    assert.equal(entry.key, 'banditHeadlong');
    assert.equal(entry.source_revision, SOURCE_REVISION);
    assert.equal(entry.calibration, 1);
    assert.equal(entry.rgba_matches_source, true);
    const sourceBytes = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(sha256(sourceBytes), entry.source_sha256, `${entry.pose}: source PNG hash`);
    assert.equal(pinnedSums.get(entry.source.replace('handoff/fighters/bandit/specials-v1/', '')), entry.source_sha256);
    if (entry.source_sheet) {
      const sheetRel = entry.source_sheet.replace('handoff/fighters/bandit/specials-v1/', '');
      assert.equal(sha256(readFileSync(new URL(`../../${entry.source_sheet}`, import.meta.url))), entry.source_sheet_sha256);
      assert.equal(pinnedSums.get(sheetRel), entry.source_sheet_sha256);
      assert.ok(Array.isArray(entry.source_origin_for_padded_cel) && entry.source_origin_for_padded_cel!.length === 2);
    }
    const runtimeBytes = readFileSync(new URL(`../public/art/fight/bandit-headlong-${entry.index}.webp`, import.meta.url));
    assert.equal(sha256(runtimeBytes), entry.runtime_sha256, `${entry.pose}: runtime WebP hash`);
    assert.equal(runtimeBytes.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(runtimeBytes.subarray(8, 12).toString('ascii'), 'WEBP');
    assert.equal(entry.sole_above_anchor <= 8 && entry.sole_above_anchor >= -8, true, `${entry.pose}: boots stay on the ground line (${entry.sole_above_anchor})`);
    assert.equal(manifest.banditHeadlong[entry.index]!.scale, entry.registration.scale);
    if (entry.index > 0) assert.deepEqual(manifest.banditHeadlong[entry.index], entry.registration);
    assert.deepEqual(combatData.geometry.banditHeadlong[entry.index], scaleBoxesBy(entry.hurt, BANDIT_SCALE), `${entry.pose}: catalog geometry table matches ledger`);
  }
  assert.equal(ledger[0]!.source_sha256, baseSums.get('poses/idle-a.png') ?? BASE_IDLE_SHA);
  assert.equal(ledger[0]!.source_sha256, BASE_IDLE_SHA);
  assert.equal(ledger[0]!.source_sha256, pinned.approved['idle-a']!.sha256);
  assert.deepEqual(scaleBoxesBy(ledger[0]!.hurt, BANDIT_SCALE), combatData.geometry.bandit);
  assert.deepEqual(manifest.banditHeadlong[0], manifest.bandit[0], 'reused idle-a binds to base registration');

  const clip = registeredClip(BANDIT_POSE_REGISTRATION, 'banditHeadlong');
  assert.equal(clip.set, 'banditHeadlong');
  for (let pose = 0; pose < 5; pose++) {
    const binding = registeredClipPose(BANDIT_POSE_REGISTRATION, 'banditHeadlong', pose);
    assert.equal(binding.frame, pose);
    assert.deepEqual(binding.contact, { table: 'banditHeadlong', entry: pose });
    assert.deepEqual(poseContactBoxes(binding.contact), combatData.geometry.banditHeadlong[pose]);
  }
  assert.throws(() => registeredClipPose(BANDIT_POSE_REGISTRATION, 'banditHeadlong', 5), /outside its registered/);
});

test('the forehead mid zone covers the drawn brow and features.forehead and excludes tucked-back hands in both facings', () => {
  const contact = ledger[4]!;
  const zone = moves.banditHeadlong.cels[4]!.hit[0]!;
  assert.deepEqual(zone, scaleBoxBy(contact.hit![0]!, BANDIT_SCALE));
  const forehead = scaleBoxBy(contact.forehead_box!, BANDIT_SCALE);
  assert.ok(zone.left <= forehead.left && forehead.right <= zone.right);
  assert.ok(zone.bottom <= forehead.bottom && forehead.top <= zone.top);
  const point = { x: contact.contact_scene!.x * BANDIT_SCALE, height: contact.contact_scene!.height * BANDIT_SCALE };
  assert.ok(point.x > zone.left && point.x < zone.right && point.height > zone.bottom && point.height < zone.top, 'calibrated features.forehead inside active zone');
  assert.equal(contact.contact_scene!.x, 118.2);
  const hands = scaleBoxBy(contact.hands_box!, BANDIT_SCALE);
  assert.ok(!overlaps(zone, hands), 'forehead zone never overlaps the tucked-back hands');
  assert.ok(hands.right < zone.left - 90 * BANDIT_SCALE, 'hands sit far behind the head on this cel');
  assert.ok(zone.bottom > 184.7 * BANDIT_SCALE && zone.top < 277.8 * BANDIT_SCALE, 'calibrated active forehead zone is strictly inside standing mid band');

  for (const facing of [1, -1] as const) {
    const state = createFightState('street', false, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
    const f = state.player;
    f.x = 600; f.facing = facing;
    const m = moves.banditHeadlong;
    f.action = { kind: 'banditHeadlong', time: m.windup + 0.02, connected: false };
    const geom = fighterGeometry(f, false, moves, 'bandit', FIGHTERS);
    assert.equal(geom.hit.length, 1, `facing ${facing}: active forehead zone live`);
    const expectedLeft = facing === 1 ? f.x + zone.left : f.x - zone.right;
    assert.ok(Math.abs(geom.hit[0]!.left - expectedLeft) < 1e-6, `facing ${facing}: mirrored world left`);
    assert.ok(Math.abs((geom.hit[0]!.top - geom.hit[0]!.bottom) - (zone.top - zone.bottom)) < 1e-6);

    // Every non-active phase samples zero strike and zero hit zone in both facings.
    for (const t of [0, 0.08, 0.16, 0.2, 0.3, m.windup - DT, m.windup + m.active + 0.01, m.windup + m.active + m.recovery - DT]) {
      f.action = { kind: 'banditHeadlong', time: t, connected: false };
      assert.equal(strikeAt('banditHeadlong', t, moves), -1, `facing ${facing} t=${t}: no strike outside terminal active`);
      assert.deepEqual(fighterGeometry(f, false, moves, 'bandit', FIGHTERS).hit, [], `facing ${facing} t=${t}: no hit boxes outside terminal active`);
    }
  }
  assert.deepEqual(strikeStarts('banditHeadlong', moves.banditHeadlong.cels), [moves.banditHeadlong.windup], 'one strike starting at the terminal contact cel');
});

test('real human Forward → Forward + Heavy starts once in both seats and facings, with forward held or neutral at the press, and consumes taps', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      for (const holdForward of [true, false]) {
        const b = branch(seat, { onLeft, gap: 480 });
        const handBefore = seatRuntime(b.s, seat).lightHand;
        const trace = runHumanHeadlong(b, { holdForward });
        const hits = trace.events.filter(e => e.type === 'hit' && e.attack === 'banditHeadlong');
        assert.equal(hits.length, 1, `${seat} onLeft=${onLeft} holdForward=${holdForward}: exactly one contact per execution`);
        assert.equal(b.me.action, null);
        assert.equal(seatRuntime(b.s, seat).lightHand, handBefore, 'headlong never moves the Light hand selector');
        assert.equal(trace.crossed, false, 'no side swap on clean headbutt');
        assert.equal(trace.sawDown, false, 'no knockdown');
        assert.equal(trace.sawLaunch, false, 'no launch');
        assert.equal(b.other.y, 0, 'target stays grounded after pushback');
        b.round.dispose();
      }
    }
  }
});

test('clean hit pushes away once with 16 damage and finite run travel while early run and recovery deal nothing', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const b = branch(seat, { onLeft, gap: 480 });
      const otherHp0 = b.other.hp, startX = b.me.x, otherX0 = b.other.x, facing = b.me.facing;
      const trace = runHumanHeadlong(b);
      assert.equal(trace.sawActiveBeforeWindup, false, 'early run never has an active strike or hit box');
      assert.equal(trace.hitOnRunFrames, 0);
      assert.equal(trace.everActivePose, true, 'terminal run-hit cel is reached at end of unobstructed run');
      assert.equal(trace.maxContacts, 1);
      const hits = trace.events.filter(e => e.type === 'hit' && e.attack === 'banditHeadlong');
      assert.equal(hits.length, 1);
      assert.equal(hits[0]!.power, 16);
      assert.equal(otherHp0 - b.other.hp, 16, 'clean hit deals exact catalog 16 damage to unguarded human target');
      const pushDistance = (b.other.x - otherX0) * facing;
      assert.ok(pushDistance > 35 && pushDistance < 75, `clean hit pushes away (~${pushDistance.toFixed(1)} px)`);
      assert.ok(trace.minGap >= 138, `body gap respected throughout (minGap ${trace.minGap.toFixed(1)})`);
      assert.equal(Math.sign(b.other.x - b.me.x), facing, 'target stays on its starting side in front of Bandit');
      assert.ok(Math.abs(b.me.x - startX) > 180, 'Bandit advanced its run budget toward the target');
      b.round.dispose();
    }
  }
});

test('standing guard blocks the mid forehead contact for 0 HP with smaller push and a punishable recovery while crouch ducks under it', () => {
  {
    const b = branch('p1', { onLeft: true, gap: 480 });
    const hp0 = b.other.hp, otherStartX = b.other.x, guard = () => input({ block: true });
    const trace: RunTrace = { events: [], minGap: Infinity, crossed: false, maxContacts: 0, sawDown: false, sawLaunch: false, everActivePose: false, sawActiveBeforeWindup: false, hitOnRunFrames: 0, runFrames: 0 };
    for (const sample of headlongSteps(1)) {
      stepBranch(b, sample, guard());
      trace.events.push(...(b.s.events as FightEvent[]));
    }
    assert.equal(b.me.action?.kind, 'banditHeadlong');
    let freeTick = -1, endTick = -1;
    const m = moves.banditHeadlong;
    for (let i = 0; i < 200 && (b.me.action !== null || i < 6); i++) {
      stepBranch(b, idle(), guard());
      trace.events.push(...(b.s.events as FightEvent[]));
      const liveAction = b.me.action as Fighter['action'];
      if (liveAction?.result === 'block' && liveAction.time >= m.windup + m.active) {
        const { cel, index } = celAt('banditHeadlong', liveAction.time, moves);
        assert.equal(cel.phase, 'recovery');
        assert.equal(cel.pose, index === 5 ? 1 : 0, 'braking cel draws run-load and stance return draws idle-a');
      }
      if (freeTick < 0 && b.other.stun <= 0 && !b.other.reaction && trace.events.some(e => e.type === 'block' && e.attack === 'banditHeadlong')) freeTick = i;
      if (b.me.action === null && endTick < 0) endTick = i;
    }
    assert.equal(b.me.action, null);
    assert.equal(b.other.hp, hp0, 'standing guard takes zero HP damage');
    assert.equal(trace.events.filter(e => e.type === 'block' && e.attack === 'banditHeadlong').length, 1, 'one guarded contact');
    assert.equal(trace.events.filter(e => e.type === 'hit' && e.attack === 'banditHeadlong').length, 0);
    assert.equal(trace.crossed, false);
    const guardPushPx = (b.other.x - otherStartX);
    assert.ok(guardPushPx > 8 && guardPushPx < 40, `guard push is modest (~${guardPushPx.toFixed(1)} px)`);
    assert.ok(freeTick >= 0 && endTick > freeTick && (endTick - freeTick) * DT > 0.15,
      `defender recovers from block well before Bandit finishes recovery (${((endTick - freeTick) * DT).toFixed(2)}s margin)`);
    b.round.dispose();
  }
  {
    const b = branch('p1', { onLeft: true, gap: 480 });
    const hp0 = b.other.hp, guard = () => input({ block: true, down: true });
    for (const sample of headlongSteps(1)) stepBranch(b, sample, guard());
    assert.equal(b.me.action?.kind, 'banditHeadlong');
    for (let i = 0; i < 200 && b.me.action !== null; i++) stepBranch(b, idle(), guard());
    assert.equal(b.me.action, null);
    assert.equal(b.other.hp, hp0, 'crouching guard takes zero HP damage from the high forehead contact');
    assert.equal(b.other.reaction, null, 'the high forehead passes over the crouched guard');
    b.round.dispose();
  }
});

test('near/far legal bounds separate body-gap brake, clean forehead hit band and far travel-budget whiff', () => {
  const results: Array<{ gap: number; hits: number; sawActive: boolean; meTravel: number; minGap: number }> = [];
  for (let gap = 420; gap <= 580; gap += 2) {
    const b = branch('p1', { onLeft: true, gap, startX: 700 });
    const otherHp0 = b.other.hp;
    let sawActive = false, minGap = Infinity;
    for (const sample of headlongSteps(1)) stepBranch(b, sample);
    const runBaseX = b.me.x;
    for (let i = 0; i < 200 && b.me.action !== null; i++) {
      stepBranch(b, idle());
      if (b.me.action) {
        if (celAt('banditHeadlong', b.me.action.time, moves).cel.phase === 'active') sawActive = true;
      }
      minGap = Math.min(minGap, Math.abs(b.other.x - b.me.x));
    }
    assert.equal(otherHp0 - b.other.hp, b.other.hp < otherHp0 ? 16 : 0);
    results.push({ gap, hits: otherHp0 - b.other.hp > 0 ? 1 : 0, sawActive, meTravel: b.me.x - runBaseX, minGap });
    b.round.dispose();
  }
  const hitsIdx = results.flatMap((r, i) => r.hits > 0 ? [i] : []);
  assert.ok(hitsIdx.length > 0);
  const firstHit = hitsIdx[0]!, lastHit = hitsIdx[hitsIdx.length - 1]!;
  for (let i = 0; i < results.length; i++) {
    if (i < firstHit) {
      assert.equal(results[i]!.hits, 0, `near side gap ${results[i]!.gap} never hits`);
      assert.equal(results[i]!.sawActive, false, `near side gap ${results[i]!.gap} stops into braking recovery before terminal contact`);
      assert.ok(results[i]!.minGap >= 138, `near side respects body separation (minGap ${results[i]!.minGap.toFixed(1)})`);
    } else if (i >= firstHit && i <= lastHit) {
      assert.equal(results[i]!.hits, 1, `inside band gap ${results[i]!.gap} lands the forehead headbutt`);
      assert.equal(results[i]!.sawActive, true);
    } else {
      assert.equal(results[i]!.hits, 0, `far side gap ${results[i]!.gap} never hits`);
      assert.equal(results[i]!.sawActive, true, `far side gap ${results[i]!.gap} completes its run budget then whiffs`);
      assert.ok(Math.abs(results[i]!.meTravel - 222 * BANDIT_SCALE) < 0.5, `far side spends exact calibrated budget (got ${results[i]!.meTravel.toFixed(2)})`);
    }
  }
  const nearEdge = results[firstHit]!.gap, farEdge = results[lastHit]!.gap;
  assert.ok(nearEdge >= 438 && nearEdge <= 448, `near connecting bound near calibrated runBudget+bodyGap=${(222 * BANDIT_SCALE + 140).toFixed(1)} (got ${nearEdge})`);
  assert.ok(farEdge >= 530 && farEdge <= 544, `far connecting bound consistent with calibrated run budget + forehead reach (got ${farEdge})`);
  assert.ok(nearEdge < BANDIT_HEADLONG_MIN_GAP - 4 && farEdge > BANDIT_HEADLONG_MAX_GAP + 4,
    `policy start band [${BANDIT_HEADLONG_MIN_GAP}, ${BANDIT_HEADLONG_MAX_GAP}] sits strictly inside human connecting interval [${nearEdge}, ${farEdge}]`);

});

test('whiff completes its finite travel budget, plays terminal forehead pose and emits one miss at recovery end', () => {
  const b = branch('p1', { onLeft: true, gap: 560 });
  const startX = b.me.x, hp0 = b.other.hp;
  let runBaseX = 0, missedEvents = 0, sawRunPose2 = false, sawRunPose3 = false, sawHitPose4 = false;
  for (const sample of headlongSteps(1)) stepBranch(b, sample);
  assert.equal(b.me.action?.kind, 'banditHeadlong');
  runBaseX = b.me.x;
  for (let i = 0; i < 200 && b.me.action !== null; i++) {
    stepBranch(b, idle());
    missedEvents += (b.s.events as FightEvent[]).filter(e => e.type === 'miss').length;
    if (b.me.action) {
      const pose = celAt('banditHeadlong', b.me.action.time, moves).cel.pose;
      if (pose === 2) sawRunPose2 = true;
      if (pose === 3) sawRunPose3 = true;
      if (pose === 4) sawHitPose4 = true;
    }
  }
  assert.equal(b.other.hp, hp0);
  assert.equal(missedEvents, 1, 'whiff reports one miss at action end');
  assert.ok(Math.abs(b.me.x - runBaseX - 222 * BANDIT_SCALE) < 0.5, `whiff runs its full calibrated budget (${(b.me.x - runBaseX).toFixed(2)})`);
  assert.ok(sawRunPose2 && sawRunPose3 && sawHitPose4, 'run draws stride, pass and terminal hit cels in order');
  assert.ok(Math.abs(startX - runBaseX) < 12, 'pre-start chord walk is small');
  b.round.dispose();
});

test('wall at either end stops the run into explicit braking recovery on committed heading with no wall crossing or contact', () => {
  for (const side of ['left', 'right'] as const) {
    const isLeft = side === 'left';
    // Start Bandit ~190-205 px from the wall so the 222 px run budget reaches the wall; target starts in front inside the arena.
    const b = branch('p1', { onLeft: !isLeft, gap: 120, startX: isLeft ? 420 : 1180 });
    const me = b.me, other = b.other;
    assert.equal(me.facing, isLeft ? -1 : 1, `initial facing points toward ${side} wall`);

    for (const sample of headlongSteps(me.facing)) stepBranch(b, sample);
    assert.equal(me.action?.kind, 'banditHeadlong', `${side}: headlong starts toward ${side} wall`);
    const committedFacing = me.facing;
    // Sidestep the target behind Bandit after the first run cel begins so the run's route to the wall is clear.
    for (let i = 0; i < 10; i++) stepBranch(b, idle(), input(side === 'left' ? { left: true } : { right: true }));
    assert.equal(me.facing, committedFacing, 'facing stays committed at start of run');

    let sawActiveAfterBrake = false, brakeSeen = false, tAtBrake = -1, xAtBrake = -1;
    const wallBound = committedFacing === -1 ? 215 : 1385;
    for (let i = 0; i < 220 && me.action !== null; i++) {
      // Keep the target on Bandit's back side (outside the run lane) while the headlong is live and before brake.
      if (me.action && !brakeSeen) other.x = committedFacing === -1 ? me.x + 360 : me.x - 360;
      other.knockback = 0;
      stepBranch(b, idle());
      assert.ok(me.x >= 215 - 1e-6 && me.x <= 1385 + 1e-6, `${side}: root stays inside arena walls (${me.x.toFixed(1)})`);
      const action = me.action;
      if (action) {
        assert.equal(Number(me.facing), Number(committedFacing), `${side}: committed heading never flips during action (tick ${i})`);
        const { cel, index } = celAt('banditHeadlong', action.time, moves);
        if (index >= 5 && !brakeSeen) { brakeSeen = true; tAtBrake = action.time; xAtBrake = me.x; }
        if (brakeSeen && cel.phase === 'active') sawActiveAfterBrake = true;
      }
    }
    assert.equal(me.action, null, `${side}: recovers to stance after wall stop`);
    assert.equal(brakeSeen, true, `${side}: run reached the wall and cut into explicit braking recovery`);
    assert.ok(Math.abs(xAtBrake - wallBound) < 1e-3, `${side}: braking started right at the wall (${xAtBrake} vs ${wallBound})`);
    assert.ok(tAtBrake >= moves.banditHeadlong.windup + moves.banditHeadlong.active - 1e-9, `${side}: wall stop jumped past the active window straight to recovery`);
    assert.equal(sawActiveAfterBrake, false, `${side}: no terminal forehead active window after wall stop`);
    assert.equal(other.hp, other.maxHp, `${side}: target behind never takes a hit through Bandit's back`);
    assert.ok(me.x >= 215 && me.x <= 1385);
    b.round.dispose();
  }
});

test('cornered target at either wall takes clean contact without push-out or side swap, and body-separation arrival bounds travel', () => {
  for (const wallSide of ['left', 'right'] as const) {
    const b = branch('p1', { onLeft: true, gap: 480 });
    const me = b.me, other = b.other;
    if (wallSide === 'left') {
      other.x = 215; me.x = 215 + 480; other.facing = 1; me.facing = -1;
    } else {
      other.x = 1385; me.x = 1385 - 480; other.facing = -1; me.facing = 1;
    }
    b.round.stepFrame({ p1: idle(), p2: idle() });
    me.facing = wallSide === 'left' ? -1 : 1;
    other.x = wallSide === 'left' ? 215 : 1385;
    other.facing = -me.facing as 1 | -1;
    const hp0 = other.hp, xBeforeRun = me.x;
    for (const sample of headlongSteps(me.facing)) stepBranch(b, sample);
    assert.equal(me.action?.kind, 'banditHeadlong');
    for (let i = 0; i < 200 && me.action !== null; i++) {
      stepBranch(b, idle());
      assert.ok(other.x >= 215 - 1e-6 && other.x <= 1385 + 1e-6, 'cornered target never pushed outside arena walls');
      assert.ok((me.x - other.x) * me.facing < 0, 'Bandit never crosses to the wall side of the cornered target');
    }
    assert.equal(hp0 - other.hp, 16, `clean headbutt lands on cornered target at ${wallSide} wall`);
    assert.ok(Math.abs(me.x - xBeforeRun) <= 222 * BANDIT_SCALE + 20, 'calibrated travel toward cornered target stays bounded');
    b.round.dispose();
  }
});

test('changes of facing mid-run keep the committed heading and never hit a target behind; input facing flip rebases stale taps', () => {
  const b = branch('p1', { onLeft: true, gap: 480 });
  for (const sample of headlongSteps(1)) stepBranch(b, sample);
  assert.equal(b.me.action?.kind, 'banditHeadlong');
  const facing0 = b.me.facing, otherHp0 = b.other.hp;
  // Move opponent behind Bandit (negative relative x) mid-run; facing must stay locked and hit zone stays forward.
  b.other.x = b.me.x - 160;
  b.other.facing = 1;
  let sawLocked = false;
  for (let i = 0; i < 200 && b.me.action !== null; i++) {
    b.other.x = b.me.x - 160; // keep target behind in world space before each live step
    b.other.knockback = 0;
    stepBranch(b, idle());
    if (b.me.action) { assert.equal(Number(b.me.facing), Number(facing0), 'facing never flips mid-execution'); sawLocked = true; }
  }
  assert.ok(sawLocked);
  assert.equal(b.other.hp, otherHp0, 'target behind takes no forehead contact');
  // Once free, ordinary facing update points Bandit toward the opponent on the other side.
  for (let i = 0; i < 5; i++) stepBranch(b, idle());
  assert.equal(b.me.facing, -1, 'after recovery facing follows the opponent normally');
  b.round.dispose();

  // Facing change between the two forward taps invalidates forwardDouble via rebaseDirections.
  for (const seat of ['p1', 'p2'] as const) {
    const r = branch(seat, { onLeft: true, gap: 480 });
    const fwd = r.me.facing === 1 ? { right: true } : { left: true };
    stepBranch(r, input(fwd));
    stepBranch(r, input(fwd));
    stepBranch(r, idle());
    // Cross the opponent to the other side while Bandit is free -> separate() flips facing -> rebaseDirections clears history.
    r.other.x = r.me.x - (r.other.x - r.me.x);
    r.other.facing = -r.other.facing as 1 | -1;
    stepBranch(r, idle());
    assert.equal(Number(r.me.facing), -1, 'free fighter turns to the crossed opponent');
    const heldAfterFlip = r.me.facing === 1 ? { right: true } : { left: true };
    stepBranch(r, input(heldAfterFlip, [press('heavy')]));
    assert.notEqual(r.me.action?.kind, 'banditHeadlong', `${seat}: taps from before facing flip never summon headlong after flip`);
    r.round.dispose();
  }
});

test('startup load and early run are interruptible and an early interrupt stops forward momentum immediately', () => {
  for (const scenario of [
    { name: 'load', gap: 250, kickDelay: 2, lo: 0, hi: 0.16 },
    { name: 'early-run', gap: 330, kickDelay: 13, lo: 0.16, hi: moves.banditHeadlong.windup },
  ] as const) {
    const b = branch('p1', { onLeft: true, gap: scenario.gap });
    for (const sample of headlongSteps(1)) stepBranch(b, sample);
    assert.equal(b.me.action?.kind, 'banditHeadlong');
    const hpBandit0 = b.me.hp, hpOther0 = b.other.hp;
    let everActive = false, headlongHit = false, hitTime = -1, xOnInterruptFrame = 0, maxForwardAfterHit = 0;
    for (let i = 0; i < 180; i++) {
      const live = b.me.action;
      const tBefore = live?.time ?? 0;
      if (live?.kind === 'banditHeadlong' && celAt('banditHeadlong', tBefore, moves).cel.phase === 'active') everActive = true;
      const otherSample = i === scenario.kickDelay ? input({}, [press('leadKick')]) : idle();
      const events = stepBranch(b, idle(), otherSample);
      let hitThisStep = false;
      for (const e of events) {
        if (e.type === 'hit' && e.attack === 'banditHeadlong') headlongHit = true;
        if (e.type === 'hit' && e.target === b.meSlot && hitTime < 0) { hitTime = tBefore; hitThisStep = true; }
      }
      if (hitThisStep) {
        xOnInterruptFrame = b.me.x;
        assert.equal(b.me.action, null, `${scenario.name}: interrupt contact clears the headlong action on its frame`);
      } else if (hitTime >= 0) {
        maxForwardAfterHit = Math.max(maxForwardAfterHit, (b.me.x - xOnInterruptFrame) * b.me.facing);
      }
    }
    assert.ok(hitTime >= scenario.lo - 1e-6 && hitTime < scenario.hi - 1e-6, `${scenario.name}: interrupt landed at action time ${hitTime.toFixed(3)} inside [${scenario.lo}, ${scenario.hi})`);
    assert.equal(everActive, false, `${scenario.name}: interrupted startup never opens active window`);
    assert.equal(headlongHit, false, `${scenario.name}: headlong never lands after interrupt`);
    assert.equal(b.other.hp, hpOther0, `${scenario.name}: target takes no damage`);
    assert.ok(b.me.hp < hpBandit0, `${scenario.name}: Bandit loses HP`);
    assert.ok(maxForwardAfterHit <= 2, `${scenario.name}: no forward run momentum after interrupt (max +${maxForwardAfterHit.toFixed(2)} px)`);
    b.round.dispose();
  }
});

test('ordinary Heavy, LowRising and all nine normal slots stay independent and history edges never steal sibling chords', () => {
  // Plain neutral Heavy still starts banditHeavyDrop.
  for (const seat of ['p1', 'p2'] as const) {
    const plain = branch(seat, { onLeft: true, gap: 200 });
    stepBranch(plain, input({}, [press('heavy')]));
    assert.equal(plain.me.action?.kind, 'banditHeavyDrop', `${seat}: plain Heavy unchanged`);
    plain.round.dispose();

    const downHeavy = branch(seat, { onLeft: true, gap: 200 });
    stepBranch(downHeavy, input({ down: true }, [press('heavy')]));
    assert.equal(downHeavy.me.action?.kind, 'banditLowRising', `${seat}: Down + Heavy unchanged`);
    downHeavy.round.dispose();

    // Single forward tap + Heavy (held forward): refused ordinary direction, never headlong.
    const single = branch(seat, { onLeft: true, gap: 480 });
    const fwd = single.me.facing === 1 ? { right: true } : { left: true };
    stepBranch(single, input(fwd));
    stepBranch(single, input(fwd, [press('heavy')]));
    assert.notEqual(single.me.action?.kind, 'banditHeadlong', `${seat}: one forward tap is not double-forward`);
    assert.equal(single.me.action, null, `${seat}: held-forward non-chord Heavy keeps its refusal`);
    single.round.dispose();

    // Back → Forward + Heavy (#1126 window): starts Ground Wave on full Bandit, never headlong.
    const bf = branch(seat, { onLeft: true, gap: 170 });
    const back = bf.me.facing === 1 ? { left: true } : { right: true }, fwdDir = bf.me.facing === 1 ? { right: true } : { left: true };
    stepBranch(bf, input(back)); stepBranch(bf, input(back)); stepBranch(bf, input());
    stepBranch(bf, input(fwdDir)); stepBranch(bf, input(fwdDir));
    const beforeHeavy = seatRuntime(bf.s, seat).commands.backForward;
    assert.ok(Number.isFinite(beforeHeavy), `${seat}: Back → Forward stamp exists`);
    stepBranch(bf, input(fwdDir, [press('heavy')]));
    assert.notEqual(bf.me.action?.kind, 'banditHeadlong', `${seat}: Back → Forward + Heavy never starts headlong`);
    assert.equal(bf.me.action?.kind, 'banditGroundWave', `${seat}: Back → Forward + Heavy starts the #1126 Ground Wave`);
    bf.round.dispose();

    // Without the wave grant the same chord keeps backForward live and never falls into headlong.
    const shoveOnlyBase = FIGHTERS.descriptor('bandit');
    const shoveOnlyDesc: FighterDescriptor = { ...shoveOnlyBase, id: `bandit-bf-partial-${seat}`, grants: shoveOnlyBase.grants.filter(g => g !== 'banditGroundWave') };
    const bfPartial = branch(seat, { onLeft: true, gap: 170, banditId: shoveOnlyDesc.id, registry: defineFighterRegistry([shoveOnlyDesc, FIGHTERS.descriptor('boxer')]) });
    stepBranch(bfPartial, input(back)); stepBranch(bfPartial, input(back)); stepBranch(bfPartial, input());
    stepBranch(bfPartial, input(fwdDir)); stepBranch(bfPartial, input(fwdDir));
    stepBranch(bfPartial, input(fwdDir, [press('heavy')]));
    assert.notEqual(bfPartial.me.action?.kind, 'banditHeadlong', `${seat}: partial grant never starts headlong from Back → Forward + Heavy`);
    assert.ok(Number.isFinite(seatRuntime(bfPartial.s, seat).commands.backForward), `${seat}: backForward stamp not consumed by non-matching Heavy`);
    // Within specialWindow a Light press on Back → Forward still opens Belly Shove (if taps unexpired).
    bf.round.dispose();

    // Forward → Back + Heavy (#1130 window): forwardDouble cleared by Back tap -> headlong not selected and forwardBack kept.
    const fb = branch(seat, { onLeft: true, gap: 170 });
    const back2 = fb.me.facing === 1 ? { left: true } : { right: true }, fwd2 = fb.me.facing === 1 ? { right: true } : { left: true };
    stepBranch(fb, input(fwd2)); stepBranch(fb, input(fwd2)); stepBranch(fb, input());
    stepBranch(fb, input(back2)); stepBranch(fb, input(back2));
    const fwdBackBefore = seatRuntime(fb.s, seat).commands.forwardBack;
    stepBranch(fb, input(fb.me.facing === 1 ? { right: true } : { left: true }, [press('heavy')]));
    assert.notEqual(fb.me.action?.kind, 'banditHeadlong');
    void fwdBackBefore;
    // Forward → Back + Heavy with back still held: headlong refused by held back, forwardBack stamp preserved for can.
    fb.round.dispose();

    // Forward → Forward + Lead Kick (#1128 button) and Forward → Forward + Light never start headlong.
    const lk = branch(seat, { onLeft: true, gap: 480 });
    for (const sample of [input(lk.me.facing === 1 ? { right: true } : { left: true }), input(lk.me.facing === 1 ? { right: true } : { left: true }), input(), input(lk.me.facing === 1 ? { right: true } : { left: true })]) stepBranch(lk, sample);
    stepBranch(lk, input({}, [press('leadKick')]));
    assert.notEqual(lk.me.action?.kind, 'banditHeadlong', 'Lead Kick chord is a different button');
    lk.round.dispose();

    // Belly Shove Back → Forward + Light still starts and never starts headlong.
    const bs = branch(seat, { onLeft: true, gap: 170 });
    const bdir = bs.me.facing === 1 ? { left: true } : { right: true }, fdir = bs.me.facing === 1 ? { right: true } : { left: true };
    for (const sample of [input(bdir), input(bdir), input(), input(fdir), input(fdir), input(fdir, [press('light')])]) stepBranch(bs, sample);
    assert.equal(bs.me.action?.kind, 'banditBellyShove', `${seat}: Belly Shove chord unaffected`);
    bs.round.dispose();
  }

  // Window expiry and directionWindow edges.
  for (const mode of ['tapGap', 'pressGap', 'heldBack', 'downAtPress', 'upAtPress', 'blockAtPress', 'bothSides', 'crouch', 'air', 'ungranted'] as const) {
    const seat = 'p1' as const;
    const registry = mode === 'ungranted' ? (() => {
      const base = FIGHTERS.descriptor('bandit');
      const without: FighterDescriptor = { ...base, id: 'bandit-no-headlong', grants: base.grants.filter(g => g !== 'banditHeadlong') };
      return defineFighterRegistry([without, FIGHTERS.descriptor('boxer')]);
    })() : FIGHTERS;
    const b = branch(seat, { onLeft: true, gap: 480, banditId: mode === 'ungranted' ? 'bandit-no-headlong' : 'bandit', registry });
    const fwd = { right: true };
    const hold = (ms: number) => { const n = Math.round(ms / (DT * 1000)); for (let i = 0; i < n; i++) stepBranch(b, idle()); };
    stepBranch(b, input(fwd)); stepBranch(b, input(fwd));
    if (mode === 'tapGap') hold(300); // > directionWindow 280 ms
    else {
      stepBranch(b, idle());
      hold(20);
    }
    stepBranch(b, input(fwd)); stepBranch(b, input(fwd));
    if (mode === 'pressGap') hold(300); // > specialWindow 250 ms
    if (mode === 'crouch') stepBranch(b, input({ down: true })); // held Down already makes press Down
    if (mode === 'air') b.me.y = 40;
    const heldAtPress: Partial<DirectionFrame> =
      mode === 'heldBack' ? { left: true }
        : mode === 'downAtPress' || mode === 'crouch' ? { down: true }
          : mode === 'upAtPress' ? { up: true }
            : mode === 'blockAtPress' ? { block: true }
              : mode === 'bothSides' ? { left: true, right: true }
                : {};
    stepBranch(b, input(heldAtPress, [press('heavy')]));
    assert.notEqual(b.me.action?.kind, 'banditHeadlong', `${mode}: illegal chord edge never starts headlong`);
    // Denied press is refused before the buffer: releasing modifiers immediately must not fire a delayed headlong.
    if (b.me.y > 0) { b.me.y = 0; b.me.vy = 0; }
    for (let i = 0; i < 20; i++) stepBranch(b, idle());
    assert.notEqual(b.me.action?.kind, 'banditHeadlong', `${mode}: refused chord never fires from buffer after release`);
    b.round.dispose();
  }
});

test('all nine normal slots still start on their own human routes and Light hand selection is untouched before and after headlong', () => {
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
      assert.equal(b.me.action?.kind, item.kind, `${seat} ${item.kind} starts on its ordinary human route`);
      b.round.dispose();
    }
    for (const hand of ['jab', 'cross'] as const) {
      const b = branch(seat, { onLeft: true, gap: 480 });
      seatRuntime(b.s, seat).lightHand = hand;
      for (const sample of headlongSteps(b.me.facing)) stepBranch(b, sample);
      assert.equal(b.me.action?.kind, 'banditHeadlong');
      assert.equal(seatRuntime(b.s, seat).lightHand, hand);
      while (b.me.action !== null) stepBranch(b, idle());
      assert.equal(seatRuntime(b.s, seat).lightHand, hand);
      stepBranch(b, input({}, [press('light')]));
      assert.equal(kindOf(b.me), hand === 'jab' ? 'banditNearStraight' : 'banditFarStraight');
      b.round.dispose();
    }
  }
});

test('shared gate and requestMelee refuse crouched, airborne, blocked and ungranted headlong requests without side effects', () => {
  const gate = new AbilityGate(() => moves, FIGHTERS);
  for (const setup of ['crouch', 'air', 'block', 'action'] as const) {
    const state = createFightState('street', false, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
    state.phase = 'fighting';
    state.player.x = 600; state.worker.x = 990;
    const me = state.player;
    if (setup === 'crouch') me.crouch = true;
    if (setup === 'air') { me.y = 30; me.vy = 100; }
    if (setup === 'block') me.blocking = true;
    if (setup === 'action') me.action = { kind: 'banditHeavyDrop', time: 0.05, connected: false };
    assert.equal(gate.eligible(state, 'p1', 'banditHeadlong'), false, `${setup}: shared gate refuses headlong`);
    assert.equal(gate.request(state, 'p1', 'banditHeadlong', () => { me.action = { kind: 'banditHeadlong', time: 0, connected: false }; }), false);
    assert.notEqual(me.action?.kind, 'banditHeadlong');
  }
});

test('phase boundaries draw the selected registered cel and return to base idle with matching envelopes', () => {
  const m = moves.banditHeadlong;
  const times: Array<[number, number, number]> = [
    [0, 0, 1], [m.cels[0]!.duration - DT, 0, 1],
    [m.cels[0]!.duration, 1, 2], [m.cels[0]!.duration + m.cels[1]!.duration - DT, 1, 2],
    [m.cels[0]!.duration + m.cels[1]!.duration, 2, 3],
    [0.16 + 0.09 + 0.06, 3, 2], [m.windup - DT, 3, 2],
    [m.windup, 4, 4], [m.windup + m.active - DT, 4, 4],
    [m.windup + m.active, 5, 1], [m.windup + m.active + 0.21, 5, 1],
    [m.windup + m.active + 0.22, 6, 0],
  ];
  for (const [t, expectedIndex, expectedPose] of times) {
    const { cel, index } = celAt('banditHeadlong', t, moves);
    assert.equal(index, expectedIndex, `t=${t} cel index`);
    assert.equal(cel.pose, expectedPose, `t=${t} pose`);
    const state = createFightState('street', false, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
    const f = state.player;
    f.action = { kind: 'banditHeadlong', time: t, connected: false };
    const sprite = idleFallbackSprite('bandit', f, 0, FIGHTERS, moves);
    assert.equal(sprite.category, 'banditHeadlong', `t=${t} draws its own clip set`);
    assert.equal(sprite.index, expectedPose, `t=${t} draws frame index ${expectedPose}`);
    const draw = registeredDraw('bandit', f, 0, FIGHTERS, moves);
    assert.ok(draw);
    assert.deepEqual(draw!.hurt, combatData.geometry.banditHeadlong[expectedPose], `t=${t} collides with its own drawing envelope`);
    assert.deepEqual(draw!.hit, cel.hit.length && strikeAt('banditHeadlong', t, moves) >= 0 ? cel.hit : []);
  }
  const state = createFightState('street', false, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  state.player.action = null;
  assert.equal(idleFallbackSprite('bandit', state.player, 0, FIGHTERS, moves).category, 'bandit', 'returns to base bandit set after clip');
});

test('the guide, HUD callout label, viewer scene and dummy recorder carry Forward → Forward + Heavy', async () => {
  const entries = versusGuideEntries('bandit', FIGHTERS).filter(entry => entry.move === 'banditHeadlong');
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0]!.steps, [{ seq: [{ dir: 'forward', taps: 2 }], button: 'heavy' }]);
  assert.equal(entries[0]!.copy?.ru.label, 'С разбега');
  assert.equal(entries[0]!.copy?.en.label, 'Running Headbutt');
  await changeLocale('ru');
  assert.equal(versusEntryName(entries[0]!, 'ru'), 'С РАЗБЕГА');
  await changeLocale('en');
  assert.equal(versusEntryName(entries[0]!, 'en'), 'RUNNING HEADBUTT');
  await changeLocale('ru');
  const scene = characterById('bandit').scenes.find(entry => entry.id === 'banditHeadlong');
  assert.ok(scene && scene.label === 'С разбега' && scene.kind === 'attack');
  assert.deepEqual(scene!.outcomes, ['hit', 'block', 'whiff']);

  for (const facing of [1, -1] as const) {
    const recorder = new DummyRecorder();
    recorder.startRecording('bandit');
    recorder.record(input({}, [{ type: 'attack', kind: 'banditHeadlong' }]), facing);
    recorder.finishRecording();
    recorder.startPlayback('bandit');
    const sample = recorder.sample(facing);
    assert.equal(sample.events.some(event => event.type === 'attack'), false, 'recording stores semantic input');
    const presses = sample.events.filter(event => event.type === 'press');
    assert.equal(presses.length, 1);
    assert.equal(presses[0]!.type === 'press' ? presses[0]!.button : '', 'heavy');
    const b = branch('p1', { onLeft: facing === 1, gap: 480 });
    stepBranch(b, { ...input(), events: sample.events });
    assert.equal(b.me.action?.kind, 'banditHeadlong', `recorded semantic command resolves back to headlong (facing ${facing})`);
    b.round.dispose();
  }
});

test('named policy paths, abilities and route audit include Running Headbutt with Warmup-scarce pacing and post-block floor', () => {
  for (const seat of ['p1', 'p2'] as const) {
    assert.ok(policyPaths('bandit', seat).some(path => path.length === 1 && path[0] === 'banditHeadlong'));
    assert.ok(policyAbilities('bandit', seat).includes('banditHeadlong'));
  }
  assert.deepEqual(policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths), []);
  for (const difficulty of ['warmup', 'street'] as const) {
    const pacing = banditPacing(difficulty);
    assert.ok(pacing.headlongBlockYield >= pacing.neutralGap, `${difficulty}: post-block response >= neutral gap`);
    assert.ok(pacing.headlongBlockYield >= 0.8, `${difficulty}: post-block response is a generous readable window`);
    assert.ok(pacing.headlongWhiffYield >= pacing.headlongBlockYield);
    assert.ok(pacing.headlongYield >= pacing.neutralGap);
  }
  assert.ok(banditPacing('warmup').headlongCooldown > banditPacing('street').headlongCooldown);
  assert.ok(banditPacing('warmup').headlongRetreatSeconds > banditPacing('street').headlongRetreatSeconds);
});

test('named production policy starts a real legal headlong on observed retreat in both seats, facings and profiles', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const f = cpuFight(seat, { difficulty, onLeft, gap: 470, baseX: 800 });
        const { startTick, startGap } = inducePolicyHeadlong(f);
        assert.ok(startTick >= 0, `${difficulty} ${seat} onLeft=${onLeft}: production policy starts headlong from observed retreat`);
        assert.ok(startGap >= BANDIT_HEADLONG_MIN_GAP - 2 && startGap <= BANDIT_HEADLONG_MAX_GAP + 2, `start gap ${startGap.toFixed(1)} in run-fit band`);
        assert.ok(startTick * DT >= banditPacing(difficulty).headlongRetreatSeconds - DT, 'never starts before declared observed retreat duration');
        const exec = f.me.action!.exec!;
        assert.ok(exec > 0, 'started action carries a real execution id from the shared start');
        // It deals clean contact on the retreating target (retreat punish) and never crosses sides.
        const hpBefore = f.p.hp, sign0 = Math.sign(f.p.x - f.me.x);
        let headHit = 0, crossed = false;
        for (let i = 0; i < 150 && f.me.action !== null; i++) {
          stepCpu(f, idle());
          f.p.hp = Math.max(f.p.hp, 200); f.me.hp = Math.max(f.me.hp, 80);
          headHit += f.state.events.filter(e => e.type === 'hit' && e.attack === 'banditHeadlong').length;
          if (Math.sign(f.p.x - f.me.x) !== sign0) crossed = true;
        }
        assert.ok(hpBefore > 0);
        assert.equal(headHit, 1, `${difficulty} ${seat} onLeft=${onLeft}: policy headlong lands its forehead contact on retreater`);
        assert.equal(crossed, false, 'policy headlong never swaps sides');
        f.session.dispose();
      }
    }
  }
});

test('policy never selects headlong without observed backing away, outside band, on downed targets or without grant', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // Stationary player inside band and outside band: walks in on foot instead of firing headlong.
    for (const gap of [470, 560, 320] as const) {
      const idleTarget = cpuFight(seat, { difficulty: 'street', onLeft: true, gap, baseX: 800 });
      const startMeX = idleTarget.me.x;
      for (let tick = 0; tick < 400; tick++) {
        stepCpu(idleTarget, idle());
        assert.notEqual(idleTarget.me.action?.kind, 'banditHeadlong', `${seat}: stationary player never triggers retreat headlong (gap ${gap})`);
        idleTarget.p.hp = Math.max(idleTarget.p.hp, 200); idleTarget.me.hp = Math.max(idleTarget.me.hp, 80);
      }
      assert.ok(Math.abs(idleTarget.me.x - startMeX) > 20, `${seat}: when headlong route is unavailable policy approaches by walking (moved ${(idleTarget.me.x - startMeX).toFixed(1)} px)`);
      idleTarget.session.dispose();
    }

    // Distance gates even with full retreat credit present: pin target relative gap outside band before free steps.
    for (const fixedGap of [560, 330] as const) {
      const f = cpuFight(seat, { difficulty: 'street', onLeft: true, gap: fixedGap, baseX: 800 });
      const pOnLeftOfMe = f.p.x < f.me.x;
      for (let tick = 0; tick < 120; tick++) {
        // Pin both decision positions before stepping: `me` is AI so its own walk runs after the decision check.
        f.me.x = 800; f.me.knockback = 0; f.me.facing = pOnLeftOfMe ? -1 : 1;
        f.p.x = 800 + (pOnLeftOfMe ? -fixedGap : fixedGap); f.p.knockback = 0;
        f.state.bandit[seat].retreatTime = 0.8; // full observed-retreat credit, isolated distance-gate check
        f.state.bandit[seat].waveStandoff = 0; // pin Ground Wave standoff credit out of this headlong distance-gate check
        f.state.bandit[seat].skyPause = 10; // pin Sky Belly cooldown out of this headlong distance-gate check
        stepCpu(f, idle());
        assert.equal(f.me.action, null, `${seat}: at gap ${fixedGap} neither headlong nor a normal starts`);
        f.p.hp = Math.max(f.p.hp, 200); f.me.hp = Math.max(f.me.hp, 80);
      }
      f.session.dispose();
    }

    // Downed target never draws headlong.
    const downed = cpuFight(seat, { difficulty: 'street', onLeft: true, gap: 480 });
    for (let tick = 0; tick < 240; tick++) {
      downed.p.reaction = 'down'; downed.p.stun = 5; downed.p.y = 0;
      stepCpu(downed, input());
      assert.notEqual(downed.me.action?.kind, 'banditHeadlong');
    }
    downed.session.dispose();

    // Missing headlong grant: policy falls back to ordinary approach/normals.
    const base = FIGHTERS.descriptor('bandit');
    const without: FighterDescriptor = { ...base, id: 'bandit-no-headlong-cpu', grants: base.grants.filter(g => g !== 'banditHeadlong') };
    const registry = defineFighterRegistry([without, FIGHTERS.descriptor('boxer')]);
    const f = cpuFight(seat, { registry, banditId: without.id, onLeft: true, gap: 470, baseX: 800 });
    const away = { left: true };
    for (let tick = 0; tick < 600; tick++) {
      stepCpu(f, input(away));
      assert.notEqual(f.me.action?.kind, 'banditHeadlong', `${seat}: missing grant blocks policy headlong`);
      f.p.hp = Math.max(f.p.hp, 200); f.me.hp = Math.max(f.me.hp, 80);
    }
    f.session.dispose();
  }
});

test('Warmup observes longer retreat before committing than Street in fixed-step setups', () => {
  const ticks: Record<Difficulty, number[]> = { warmup: [], street: [] };
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const onLeft of [true, false]) {
      const f = cpuFight('p2', { difficulty, onLeft, gap: 470, baseX: 800 });
      const { startTick } = inducePolicyHeadlong(f);
      assert.ok(startTick >= 0);
      ticks[difficulty].push(startTick);
      f.session.dispose();
    }
  }
  assert.ok(Math.max(...ticks.warmup) > Math.min(...ticks.street), `Warmup starts later (${ticks.warmup}) than Street (${ticks.street})`);
});

test('a blocked headlong leaves a readable response interval without fresh guard, and guard-then-retaliate punishes in both profiles', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const pacing = banditPacing(difficulty);
    for (const seat of ['p1', 'p2'] as const) {
      const f = cpuFight(seat, { difficulty, onLeft: seat === 'p2', gap: 470, baseX: 800 });
      const onLeft = seat === 'p2';
      const away = onLeft ? { left: true } : { right: true }, toward = onLeft ? { right: true } : { left: true };
      let induced = false;
      for (let tick = 0; tick < 600 && !induced; tick++) {
        stepCpu(f, input(away));
        f.p.hp = 200; f.me.hp = 90;
        induced = f.me.action?.kind === 'banditHeadlong';
      }
      assert.equal(induced, true);
      let headBlocks = 0, headHits = 0, endTick = -1, punishTick = -1, guardInResponse = false, hpAfterBlock = f.p.hp;
      let responseOpenTicks = 0;
      for (let tick = 0; tick < 500; tick++) {
        let held: Partial<DirectionFrame> = {}, evs: InputEvent[] = [];
        if (headBlocks === 0 && headHits === 0 && f.me.action?.kind === 'banditHeadlong') {
          held = { block: true };
        } else if (headBlocks > 0 && punishTick < 0) {
          if (f.p.action === null && f.p.stun <= 0 && !f.p.reaction) {
            if (Math.abs(f.p.x - f.me.x) > 185) held = toward;
            else evs = [press('leadKick')];
          }
        }
        const events = stepCpu(f, input(held, evs));
        for (const e of events) {
          if (e.type === 'block' && e.attack === 'banditHeadlong') {
            if (headBlocks === 0) hpAfterBlock = f.p.hp;
            headBlocks++;
          }
          if (e.type === 'hit' && e.attack === 'banditHeadlong') headHits++;
          if (e.type === 'hit' && e.target === f.meSlot && punishTick < 0) punishTick = tick;
        }
        if (f.p.hp !== hpAfterBlock && headBlocks > 0 && punishTick < 0) {
          // Ensure block itself dealt 0 HP damage (hpAfterBlock equals pre-headlong HP)
          assert.ok(f.p.hp <= hpAfterBlock);
        }
        if (f.me.action === null && headBlocks > 0 && endTick < 0) endTick = tick;
        if (f.state.bandit[f.seat].headlongResponse > 0) {
          responseOpenTicks++;
          if (f.me.blocking) guardInResponse = true;
          assert.equal(f.me.action, null, `${difficulty} ${seat}: no new action starts inside headlongResponse`);
        }
        f.p.hp = Math.max(f.p.hp, 150); f.me.hp = Math.max(f.me.hp, 50);
      }
      assert.equal(headHits, 0, `${difficulty} ${seat}: clean hit never lands through held guard`);
      assert.equal(headBlocks, 1, `${difficulty} ${seat}: forehead contact is blocked once`);
      assert.equal(hpAfterBlock, 200, 'guard block deals 0 HP damage');
      assert.equal(guardInResponse, false, `${difficulty} ${seat}: Bandit never raises fresh guard during headlongResponse`);
      assert.ok(responseOpenTicks * DT >= pacing.headlongBlockYield - 0.1, `response interval lasts its declared pacing (${(responseOpenTicks * DT).toFixed(2)}s)`);
      assert.ok(endTick >= 0 && punishTick >= 0 && f.me.hp < 90 - 10, `${difficulty} ${seat}: player lands a real punish on Bandit`);
      f.session.dispose();
    }
  }
});

test('stepping out during load whiffs the run and lets the player punish Bandit on Warmup and Street', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      const f = cpuFight(seat, { difficulty, onLeft: seat === 'p2', gap: 470, baseX: 800 });
      const onLeft = seat === 'p2';
      const away = onLeft ? { left: true } : { right: true }, toward = onLeft ? { right: true } : { left: true };
      let induced = false;
      for (let tick = 0; tick < 600 && !induced; tick++) {
        stepCpu(f, input(away));
        f.p.hp = 200; f.me.hp = 90;
        induced = f.me.action?.kind === 'banditHeadlong';
      }
      assert.equal(induced, true);
      let headHits = 0, headBlocks = 0, punished = false;
      for (let tick = 0; tick < 400; tick++) {
        let held: Partial<DirectionFrame> = {}, evs: InputEvent[] = [];
        if (f.me.action?.kind === 'banditHeadlong') held = away;
        else if (f.p.action === null && f.p.stun <= 0 && !f.p.reaction) {
          if (Math.abs(f.p.x - f.me.x) > 185) held = toward;
          else evs = [press('leadKick')];
        }
        const events = stepCpu(f, input(held, evs));
        for (const e of events) {
          if (e.type === 'hit' && e.attack === 'banditHeadlong') headHits++;
          if (e.type === 'block' && e.attack === 'banditHeadlong') headBlocks++;
          if (e.type === 'hit' && e.target === f.meSlot) punished = true;
        }
        f.p.hp = Math.max(f.p.hp, 150);
      }
      assert.equal(headHits, 0, `${difficulty} ${seat}: stepping out defeats clean contact`);
      assert.equal(headBlocks, 0, `${difficulty} ${seat}: stepping out does not even touch guard`);
      assert.equal(punished, true, `${difficulty} ${seat}: stepping out earns a punish on Bandit`);
      f.session.dispose();
    }
  }
});

test('named policy starts Running Headbutt in Versus CPU p1 and p2, human Free Practice, active CPU practice and Story finale', () => {
  // Human Free Practice Bandit (same human command path as DEV stand).
  const practice = prepareFreePractice({ player: 'bandit', dummy: 'boxer' }, 'idle');
  practice.player.x = 600; practice.player.facing = 1; practice.worker.x = 600 + 480; practice.worker.facing = -1;
  const practiceSession = sessionOf(practice);
  practiceSession.stepFrame(idleFightInput());
  for (const sample of headlongSteps(1)) practiceSession.stepFrame(sample);
  assert.equal(practice.player.action?.kind, 'banditHeadlong', 'human Free Practice Bandit starts headlong on chord');
  const hp0 = practice.worker.hp;
  for (let i = 0; i < 140 && practice.player.action !== null; i++) practiceSession.stepFrame(idleFightInput());
  assert.equal(hp0 - practice.worker.hp, 16, 'human Free Practice headlong lands -16 clean forehead contact');
  practiceSession.dispose();

  // Human DEV-style FightSession with bandit on p2 (human seat p2 in non-training session).
  const devMatch = { p1: 'boxer' as const, p2: 'bandit' as const, controllers: { p1: 'human' as const, p2: 'human' as const } };
  const devState = createFightState('street', false, devMatch, FIGHTERS);
  devState.phase = 'fighting'; devState.countdown = 0;
  const devSession = new FightSession('street', false, devState, undefined, undefined, FIGHTERS);
  devState.worker.x = 500; devState.worker.facing = 1; devState.player.x = 500 + 480; devState.player.facing = -1;
  devSession.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
  devSession.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(devState.worker.facing, 1);
  for (const sample of headlongSteps(1)) devSession.stepRound({ p1: idleFightInput(), p2: sample });
  assert.equal(devState.worker.action?.kind, 'banditHeadlong', 'human p2 DEV/Versus session starts headlong relative to left facing');
  const devHp0 = devState.player.hp;
  for (let i = 0; i < 140 && devState.worker.action !== null; i++) devSession.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(devHp0 - devState.player.hp, 16, 'human p2 DEV session headlong lands -16 clean contact');
  devSession.dispose();

  // Versus CPU p2 (`p2Controller: 'ai'`) driven through PvPRound.stepCpuRound on player retreat.
  const round = createPvPRound({ p1: 'boxer', p2: 'bandit', p2Controller: 'ai' }, FIGHTERS, { p1: 7, p2: 7 });
  round.start();
  const rs = round.state as unknown as Fight;
  for (let i = 0; i < 300 && rs.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
  rs.worker.x = 1035; rs.worker.facing = -1; rs.player.x = 565; rs.player.facing = 1;
  let p2VersusStart = false;
  for (let tick = 0; tick < 600 && !p2VersusStart; tick++) {
    round.stepCpuRound(input({ left: true }));
    rs.player.hp = 200; rs.worker.hp = 90;
    p2VersusStart = rs.worker.action?.kind === 'banditHeadlong';
  }
  assert.equal(p2VersusStart, true, 'Versus CPU Bandit on p2 starts headlong on observed retreat');
  round.dispose();

  // Versus CPU p1 (AI on seat p1) via FightSession.stepRound.
  const p1AiState = createFightState('street', false, { p1: 'bandit', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }, FIGHTERS);
  p1AiState.phase = 'fighting'; p1AiState.countdown = 0;
  const p1AiSession = new FightSession('street', false, p1AiState, undefined, undefined, FIGHTERS);
  p1AiState.player.x = 1035; p1AiState.player.facing = -1; p1AiState.worker.x = 565; p1AiState.worker.facing = 1;
  let p1VersusStart = false;
  for (let tick = 0; tick < 600 && !p1VersusStart; tick++) {
    p1AiSession.stepRound({ p1: idleFightInput(), p2: input({ left: true }) });
    p1AiState.player.hp = 90; p1AiState.worker.hp = 200;
    p1VersusStart = p1AiState.player.action?.kind === 'banditHeadlong';
  }
  assert.equal(p1VersusStart, true, 'Versus CPU Bandit on p1 starts headlong on observed retreat');
  p1AiSession.dispose();

  // Active Free Practice CPU dummy (`dummy: 'cpu'`).
  const cpuPractice = prepareFreePractice({ player: 'boxer', dummy: 'bandit' }, 'cpu');
  cpuPractice.worker.x = 1035; cpuPractice.worker.facing = -1; cpuPractice.player.x = 565; cpuPractice.player.facing = 1;
  const cpuPracticeSession = sessionOf(cpuPractice);
  let practiceStart = false;
  for (let tick = 0; tick < 600 && !practiceStart; tick++) {
    cpuPracticeSession.stepFrame(input({ left: true }));
    cpuPractice.player.hp = 200; cpuPractice.worker.hp = 90;
    practiceStart = cpuPractice.worker.action?.kind === 'banditHeadlong';
  }
  assert.equal(practiceStart, true, 'active Free Practice CPU Bandit starts headlong');
  cpuPracticeSession.dispose();

  // Real Story finale chapter data at mfc-manager-office (round and epilogue preserved).
  const story = stageById('bandit');
  assert.deepEqual(story.encounter, { kind: 'fight', opponent: 'Бандит', character: 'bandit', arena: 'mfc-manager-office' });
  assert.equal(story.next, 'epilogue', 'the round and epilogue route is preserved');
  assert.equal(temporaryEncounter(story), false);
  assert.equal(ARENAS.resolveFor('story', 'mfc-manager-office').id, 'mfc-manager-office');
  const storyState = createFightState('street', false, { p1: 'boxer', p2: story.encounter!.character as 'bandit', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  storyState.phase = 'fighting'; storyState.countdown = 0;
  storyState.player.x = 565; storyState.player.facing = 1; storyState.worker.x = 1035; storyState.worker.facing = -1;
  const storySession = new FightSession('street', false, storyState, undefined, undefined, FIGHTERS);
  let storyStart = false;
  for (let tick = 0; tick < 600 && !storyStart; tick++) {
    storySession.stepFrame(input({ left: true }));
    storyState.player.hp = 200; storyState.worker.hp = 90;
    storyStart = storyState.worker.action?.kind === 'banditHeadlong';
  }
  assert.equal(storyStart, true, 'the Story finale bandit policy starts headlong on player retreat');
  storySession.dispose();
});

test('saved practice moments restore mid-run, wall-stopped recovery and response windows with identical continuation', () => {
  for (const restorePoint of ['run', 'response'] as const) {
    for (const difficulty of ['street', 'warmup'] as const) {
      const f = cpuFight('p2', { difficulty, onLeft: true, gap: 470, baseX: 800, training: true });
      const { startTick } = inducePolicyHeadlong(f, 1200);
      assert.ok(startTick >= 0);
      const targetReached = (): boolean => restorePoint === 'run'
        ? f.me.action?.kind === 'banditHeadlong' && f.me.action.time >= 0.22
        : f.me.action === null && f.state.bandit.p2.headlongResponse > 0.2;
      for (let i = 0; i < 300 && !targetReached(); i++) stepCpu(f, input({ left: true }));
      assert.ok(targetReached(), `${difficulty} ${restorePoint}: restore point reached`);

      const text = serializeTrainingSnapshot(f.state, { speed: 1, hitboxes: false });
      const parsed = parseTrainingSnapshot(text, { fighters: FIGHTERS });
      assert.deepEqual(parsed.state.bandit, f.state.bandit, 'snapshot codec carries headlong memory fields verbatim');
      const restored = restoreTrainingSnapshot(parsed);
      const restoredSession = new FightSession(restored.difficulty, true, restored, undefined, undefined, FIGHTERS);

      const liveLog: string[] = [], restoredLog: string[] = [];
      for (let i = 0; i < 400; i++) {
        const sample = i % 50 < 25 ? input({ left: true }) : input();
        stepCpu(f, sample);
        restoredSession.stepFrame(sample);
        f.p.hp = 200; f.me.hp = 90; restored.player.hp = 200; restored.worker.hp = 90;
        const lm = f.state.bandit.p2, rm = restored.bandit.p2;
        const fmt = (bandit: Fighter, human: Fighter, m: typeof lm) => `${bandit.action?.kind ?? ''}:${bandit.action?.time.toFixed(4) ?? ''}:${bandit.action?.slide?.toFixed(4) ?? ''}:${bandit.x.toFixed(4)}:${human.x.toFixed(4)}:${m.headlongPause.toFixed(4)}:${m.headlongResponse.toFixed(4)}:${m.retreatTime.toFixed(4)}:${m.rngState}`;
        liveLog.push(fmt(f.me, f.p, lm));
        restoredLog.push(fmt(restored.worker, restored.player, rm));
      }
      assert.deepEqual(restoredLog, liveLog, `${difficulty} ${restorePoint}: restored session continues identically`);
      f.session.dispose();
      restoredSession.dispose();
    }
  }
});

test('a live recorded round containing headlong policy commands replays with zero mismatches', () => {
  const match = { p1: 'boxer' as const, p2: 'bandit' as const, controllers: { p1: 'human' as const, p2: 'ai' as const } };
  for (const seed of [7, 41]) {
    const session = new FightSession('street', false, undefined, undefined, match, FIGHTERS, { p1: 7, p2: seed });
    const s = session.state;
    const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: session.state.training.dummy, match, build: 'bandit-headlong-replay' }, session.profile());
    session.start();
    recorder.transition('start');
    let sawHeadlong = false, stage = 'approach';
    for (let i = 0; i < 1400; i++) {
      const gap = Math.abs(s.worker.x - s.player.x);
      if (s.phase === 'fighting' && stage === 'approach' && gap <= 480) stage = 'retreat';
      // Pure recorded human inputs only: close to the calibrated retreat start, then retreat away from Bandit to induce headlong.
      const sample = s.phase !== 'fighting' ? input() : stage === 'approach' ? input({ right: true }) : input({ left: true });
      session.stepFrame(sample);
      recorder.record(session.state, sample);
      if (s.worker.action?.kind === 'banditHeadlong') sawHeadlong = true;
    }
    assert.equal(sawHeadlong, true, `seed ${seed}: live recording contains a banditHeadlong start (stage ${stage})`);
    const text = serializeFightReplay(recorder.snapshot(session.state, session.profile()));
    const replay = parseFightReplay(text, { build: 'bandit-headlong-replay' });
    assert.ok(replay.commands.some(command => command.kind === 'banditHeadlong'), `seed ${seed}: replay log carries banditHeadlong commands`);
    const check = checkFightReplay(replay, { build: 'bandit-headlong-replay' });
    assert.equal(check.ok, true, `seed ${seed}: replay reproduces headlong decisions (${check.mismatches.join('; ')})`);
    assert.deepEqual(check.mismatches, []);
    session.dispose();
  }
});
