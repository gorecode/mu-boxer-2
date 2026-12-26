import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ATTACK_IDS, BANDIT_ATTACK_IDS, combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, fighterPubliclyPickable, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { AbilityGate } from '../src/fight/abilities.ts';
import { celAt, createMoveCatalog, moves } from '../src/fight/moves.ts';
import { lightHandOf, meleeRoute } from '../src/fight/commands.ts';
import { BANDIT_POSE_REGISTRATION, poseContactBoxes, registeredClip } from '../src/fight/pose-registration.ts';
import { spriteSets, validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { idleFallbackSprite } from '../src/fight/boxer-animation.ts';
import { fighterGeometry, overlaps, type Box } from '../src/fight/geometry.ts';
import { versusGuideEntries, versusEntryName } from '../src/game/versus-guide.ts';
import { characterById } from '../src/animation-viewer/catalog.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { FightSession } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput, seatRuntime } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { DummyRecorder } from '../src/fight/dummy-recorder.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { sessionOf } from '../src/fight/session.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { checkFightReplay, FightReplayRecorder, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { policyAbilities, policyPaths } from '../src/fight/cpu-policy.ts';
import { policyRouteAudit, PRODUCTION_HUMAN_ONLY } from '../src/fight/officer-routes.ts';
import { BANDIT_SHOVE_MAX_GAP, banditPacing } from '../src/fight/bandit-brain.ts';
import { stageById, temporaryEncounter } from '../src/game/route.ts';
import { ARENAS } from '../src/fight/arenas.ts';
import { changeLocale } from '../src/i18n/index.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import type { DirectionFrame, Fight, Fighter, FightEvent, InputEvent, PressButton, Seat } from '../src/fight/types.ts';
import { BANDIT_SCALE, scaleBoxBy, scaleBoxesBy } from '../src/fight/fighter-scale.ts';

/**
 * Bandit's Belly Shove («Пузом вперёд», #1123): the pinned specials-v1 art at
 * 8e40da65, one blockable mid contact on the shirted belly (hands and forehead
 * stay outside the hit zone), modest clean damage with moderate clean push and
 * smaller guard push, no crossing and no knockdown, a bounded small root step
 * stopped by body separation and walls, a standing Back → Forward + Light human
 * chord across keyboard/pad/touch grammar, and the named `bandit` policy's
 * close-pressure selection in Warmup and Street, either seat and the Story finale.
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
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  provisional_scale: number;
  sole_above_anchor: number; crown: number;
  rgba_matches_source?: boolean;
  hurt: Box[];
  belly_box?: Box; near_hand_box?: Box; far_hand_box?: Box; forehead_box?: Box;
  contact_scene?: { x: number; height: number };
  hit?: Box[];
}

const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/bandit-belly-shove-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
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
  frames: Record<string, { file: string; anchor: number[]; scale: number; reuse?: string }>;
};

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
const actionOf = (fighter: Fighter): Fighter['action'] => fighter.action;
const press = (button: PressButton): InputEvent => ({ type: 'press', button });

function chordSteps(facing: number, holdForward = false): FightInput[] {
  const back = facing === 1 ? { left: true } : { right: true };
  const forward = facing === 1 ? { right: true } : { left: true };
  const last = holdForward ? forward : {};
  return [
    input(back), input(back), input(), input(),
    input(forward), input(forward), input(last), input(last, [press('light')]),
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

function branch(seat: Seat, options: { gap?: number; onLeft?: boolean; banditId?: string; registry?: FighterRegistry } = {}): Branch {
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
  me.x = 600;
  other.x = onLeft ? 600 + gap : 600 - gap;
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

interface ActionTrack {
  events: FightEvent[];
  minGap: number;
  crossed: boolean;
  maxContacts: number;
  sawDown: boolean;
  sawLaunch: boolean;
  minX: number;
  maxX: number;
}

function observe(b: Branch, track: ActionTrack, sign0: number): void {
  track.events.push(...(b.s.events as FightEvent[]));
  const gap = Math.abs(b.other.x - b.me.x);
  track.minGap = Math.min(track.minGap, gap);
  track.minX = Math.min(track.minX, b.me.x, b.other.x);
  track.maxX = Math.max(track.maxX, b.me.x, b.other.x);
  if (Math.sign(b.other.x - b.me.x) !== sign0) track.crossed = true;
  if (b.other.reaction === 'down' || b.s.transfer !== null) track.sawDown = true;
  if (b.other.y > 0.01) track.sawLaunch = true;
  if (b.me.action) track.maxContacts = Math.max(track.maxContacts, b.me.action.contacts?.length ?? 0);
}

function runHumanShove(b: Branch, options: { guard?: boolean; holdForward?: boolean; gapAfterStart?: number } = {}): { track: ActionTrack; startX: number; otherStartX: number; cleanTargetHp: number } {
  const startX = b.me.x, otherStartX = b.other.x, sign0 = Math.sign(b.other.x - b.me.x);
  const otherGuard = (g: boolean) => g ? input({ block: true }) : idle();
  const track: ActionTrack = { events: [], minGap: Infinity, crossed: false, maxContacts: 0, sawDown: false, sawLaunch: false, minX: Infinity, maxX: -Infinity };
  const chord = chordSteps(b.me.facing, options.holdForward);
  chord.forEach((sample, index) => {
    stepBranch(b, sample, otherGuard(Boolean(options.guard)));
    observe(b, track, sign0);
    if (index < chord.length - 1) assert.notEqual(b.me.action?.kind, 'banditBellyShove', 'the shove never starts before its Light press');
  });
  assert.equal(b.me.action?.kind, 'banditBellyShove', 'the Back → Forward + Light chord starts Belly Shove');
  assert.equal(b.me.action?.time, 0, 'the shove starts on its first simulation step');
  for (let i = 0; i < 160 && (b.me.action !== null || i < 20); i++) {
    const otherSample = otherGuard(Boolean(options.guard));
    if (options.gapAfterStart !== undefined && i === 0) {
      b.other.x = b.me.x + b.me.facing * options.gapAfterStart;
      b.other.facing = -b.me.facing as 1 | -1;
    }
    stepBranch(b, idle(), otherSample);
    observe(b, track, sign0);
  }
  assert.equal(b.me.action, null, 'the Belly Shove clip returns to stance');
  return { track, startX, otherStartX, cleanTargetHp: b.other.hp };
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
  difficulty?: Difficulty; onLeft?: boolean; gap?: number; training?: boolean; registry?: FighterRegistry; banditId?: string; matchCharacters?: { p1: string; p2: string };
} = {}): CpuFixture {
  const difficulty = options.difficulty ?? 'street';
  const registry = options.registry ?? FIGHTERS;
  const id = options.banditId ?? 'bandit';
  const characters = options.matchCharacters ?? (seat === 'p1' ? { p1: id, p2: 'boxer' } : { p1: 'boxer', p2: id });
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
  const onLeft = options.onLeft ?? true, gap = options.gap ?? 172;
  me.x = 760; me.facing = onLeft ? -1 : 1;
  p.x = onLeft ? 760 - gap : 760 + gap; p.facing = -me.facing as 1 | -1;
  const session = new FightSession(difficulty, training, state, undefined, undefined, registry);
  return { state, session, seat, me, p, meSlot, pSlot };
}

function stepCpu(f: CpuFixture, humanSample: FightInput): FightEvent[] {
  if (f.seat === 'p2') f.session.stepFrame(humanSample);
  else f.session.stepRound({ p1: idleFightInput(), p2: humanSample });
  return [...(f.state.events as FightEvent[])];
}

test('the Belly Shove joins the released Bandit catalog on the standing Back → Forward + Light route with its measured tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 171, 'the Belly Shove rules and policy memory bump the rules identity');
  assert.equal((ATTACK_IDS as readonly string[]).includes('banditBellyShove'), true);
  assert.deepEqual(BANDIT_ATTACK_IDS, [...NINE_NORMALS, 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow']);
  assert.deepEqual([...fighterAttackGrants('bandit')], [...NINE_NORMALS, 'banditBellyShove', 'banditHeadlong', 'banditGroundWave', 'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan', 'banditSideThrow']);
  assert.equal(fighterPubliclyPickable('bandit'), true);
  assert.deepEqual(meleeRoute('banditBellyShove'), { stance: 'standing', entry: 'standalone', transition: 'hold' });
  assert.equal(lightHandOf('banditBellyShove'), null, 'the belly shove owns no light hand slot');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('banditBellyShove')), false,
    'the special joins no finite combo recipe');

  assert.equal(spriteSets.banditBellyShove.count, 4);
  const clip = registeredClip(BANDIT_POSE_REGISTRATION, 'banditBellyShove');
  assert.equal(clip.set, 'banditBellyShove');
  assert.deepEqual(clip.poses.map(binding => [binding.pose, binding.frame]), [[0, 0], [1, 1], [2, 2], [3, 3]]);
  for (const binding of clip.poses) {
    assert.deepEqual(poseContactBoxes(binding.contact), combatData.geometry.banditBellyShove[binding.frame]!);
  }
  assert.deepEqual(manifest.banditBellyShove[0], manifest.bandit[0], 'the clip opens on the exact reused base idle-a registration');

  const move = moves.banditBellyShove;
  assert.deepEqual(move.cels.map(cel => cel.pose), [1, 2, 2, 3, 0]);
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'settle', 'recovery', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.16, 0.1, 0.08, 0.16, 0.1]);
  assert.ok(Math.abs(move.windup - 0.16) < 1e-9);
  assert.ok(Math.abs(move.active - 0.1) < 1e-9);
  assert.ok(Math.abs(move.recovery - 0.34) < 1e-9);
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 1, 'exactly one active cel');
  assert.equal(move.damage, 12);
  assert.equal(move.level, 'mid');
  assert.equal(move.push, 44);
  assert.equal(move.guardPush, 20);
  assert.ok((move.guardPush ?? 0) < move.push, 'guard pushback is smaller than clean pushback');
  assert.equal(move.hitstun, 0.34);
  assert.deepEqual(move.stop, [0.045, 0.07]);
  assert.equal(move.reaction, 'light');
  assert.equal(move.lift, 0);
  assert.deepEqual(combatData.moves.banditBellyShove.advance, [4, 17, 17, 17, 17].map(value => value * BANDIT_SCALE));
  assert.equal('slide' in combatData.moves.banditBellyShove, false);
  assert.equal(move.range, 132 * BANDIT_SCALE + 65);
  assert.equal(move.cels[1]!.hit.length, 1);
  for (const index of [0, 2, 3, 4]) assert.equal(move.cels[index]!.hit.length, 0, `cel ${index}: non-contact cel has no hit zone`);

  assert.equal(createMoveCatalog().banditBellyShove.guardPush, 20, 'createMoveCatalog preserves guardPush');
  const session = new FightSession('street', false, undefined, undefined, undefined, FIGHTERS);
  session.applyProfile(session.profile());
  assert.equal(session.moves.banditBellyShove.guardPush, 20, 'profile apply keeps guardPush on the catalog move');
  session.dispose();
});

test('the approved cels, source hashes, source sheets, calibration and lossless runtime ledger are bound', () => {
  assert.deepEqual(ledger.map(entry => entry.index), [0, 1, 2, 3]);
  assert.deepEqual(ledger.map(entry => entry.pose), ['idle-a', 'belly-load', 'belly-hit', 'belly-out']);
  for (const entry of ledger) {
    assert.equal(entry.key, 'banditBellyShove');
    assert.equal(entry.source_revision, SOURCE_REVISION);
    assert.equal(entry.calibration, 1);
    assert.equal(entry.rgba_matches_source ?? true, true);
    const sourceBytes = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(sourceBytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${entry.pose}: hydrated source PNG`);
    assert.equal(sha256(sourceBytes), entry.source_sha256);
    assert.equal(entry.source_sha256, pinnedSums.get(entry.source.replace('handoff/fighters/bandit/specials-v1/', '')));
    const sourceFrame = pinned.frames[entry.pose]!;
    assert.deepEqual([entry.registration.anchorX, entry.registration.anchorY], sourceFrame.anchor, `${entry.pose}: handoff anchor verbatim`);
    assert.equal(entry.registration.scale, Number((sourceFrame.scale * entry.calibration).toFixed(6)), `${entry.pose}: handoff scale times calibration`);
    assert.equal(entry.registration.scale, entry.provisional_scale);

    if (entry.source_sheet) {
      const sheetBytes = readFileSync(new URL(`../../${entry.source_sheet}`, import.meta.url));
      assert.equal(sha256(sheetBytes), entry.source_sheet_sha256, `${entry.pose}: source sheet hash`);
      assert.equal(entry.source_sheet_sha256, pinnedSums.get(entry.source_sheet.replace('handoff/fighters/bandit/specials-v1/', '')));
      assert.ok(Array.isArray(entry.source_origin_for_padded_cel) && entry.source_origin_for_padded_cel.length === 2);
    }
    const webp = readFileSync(new URL(`../${entry.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(webp.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(webp.subarray(8, 12).toString('latin1'), 'WEBP');
    assert.equal(webp.subarray(12, 16).toString('latin1'), 'VP8L', `${entry.pose}: lossless WebP encoding`);
    assert.equal(sha256(webp), entry.runtime_sha256);
    assert.deepEqual(combatData.geometry.banditBellyShove[entry.index], scaleBoxesBy(entry.hurt, BANDIT_SCALE), `${entry.pose}: geometry table matches the ledger`);
    assert.ok(Math.abs(entry.sole_above_anchor) <= 8, `${entry.pose}: soles on the ground line`);
    assert.ok(entry.crown > 340, `${entry.pose}: standing silhouette height`);
    const frame = manifest.banditBellyShove[entry.index]!;
    assert.deepEqual(
      { width: frame.width, height: frame.height, anchorX: frame.anchorX, anchorY: frame.anchorY, scale: frame.scale },
      entry.registration,
    );
  }
  assert.equal(ledger[0]!.source_sha256, BASE_IDLE_SHA);
  assert.equal(ledger[0]!.source_sha256, baseSums.get('poses/idle-a.png'));
  assert.equal(ledger[0]!.source_sha256, pinned.approved['idle-a']?.sha256);
  assert.deepEqual(scaleBoxesBy(ledger[0]!.hurt, BANDIT_SCALE), combatData.geometry.bandit);
  assert.deepEqual(manifest.banditBellyShove[0], manifest.bandit[0]);
});

test('the active hit zone covers the shirted belly and excludes both hands and the forehead in both facings', () => {
  const contact = ledger[2]!;
  const zone = moves.banditBellyShove.cels[1]!.hit[0]!;
  assert.deepEqual(zone, scaleBoxBy(contact.hit![0]!, BANDIT_SCALE));
  const contactPoint = {
    x: Number(((518 - 294) * 0.443).toFixed(1)) * BANDIT_SCALE,
    height: Number(((811 - 341) * 0.443).toFixed(1)) * BANDIT_SCALE,
  };
  assert.deepEqual(contact.contact_scene, {
    x: Number(((518 - 294) * 0.443).toFixed(1)),
    height: Number(((811 - 341) * 0.443).toFixed(1)),
  });
  assert.ok(zone.left < contactPoint.x && contactPoint.x < zone.right
    && zone.bottom < contactPoint.height && contactPoint.height < zone.top, 'the calibrated belly point sits inside the zone');
  const belly = scaleBoxBy(contact.belly_box!, BANDIT_SCALE);
  assert.ok(zone.left <= belly.left && belly.right <= zone.right
    && zone.bottom <= belly.bottom && belly.top <= zone.top, 'the calibrated drawn belly contact box sits inside the zone');
  assert.ok(zone.bottom > 184.7 * BANDIT_SCALE && zone.top < 277.8 * BANDIT_SCALE, 'the calibrated belly zone stays strictly in the standing mid band');
  for (const key of ['near_hand_box', 'far_hand_box', 'forehead_box'] as const) {
    assert.equal(overlaps(zone, scaleBoxBy(contact[key]!, BANDIT_SCALE)), false, `the belly zone never overlaps ${key}`);
  }

  // Live collision geometry on an active frame in both facings.
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const b = branch(seat, { onLeft, gap: 160 });
      for (const step of chordSteps(b.me.facing)) stepBranch(b, step);
      for (let i = 0; i < 60 && celAt('banditBellyShove', b.me.action!.time, moves).cel.phase !== 'active'; i++) stepBranch(b, idle());
      assert.ok(b.me.action && celAt('banditBellyShove', b.me.action.time, moves).cel.phase === 'active', 'active belly cel reached');
      const geom = fighterGeometry(b.me, seat === 'p2', moves, 'bandit', FIGHTERS);
      assert.equal(geom.hit.length, 1, `${seat} ${onLeft}: one active hit box`);
      const mirror = (box: Box): Box => b.me.facing === 1
        ? { left: b.me.x + box.left, right: b.me.x + box.right, bottom: box.bottom, top: box.top }
        : { left: b.me.x - box.right, right: b.me.x - box.left, bottom: box.bottom, top: box.top };
      assert.equal(overlaps(geom.hit[0]!, mirror(belly)), true, `${seat} ${onLeft}: hits the drawn belly`);
      for (const key of ['near_hand_box', 'far_hand_box', 'forehead_box'] as const) {
        assert.equal(overlaps(geom.hit[0]!, mirror(scaleBoxBy(contact[key]!, BANDIT_SCALE))), false, `${seat} ${onLeft}: never hits ${key}`);
      }
      // A target envelope placed at the hands or forehead position would not be hit; one at the belly would.
      const bellyTarget = [mirror(belly)];
      assert.equal(geom.hit.some(h => bellyTarget.some(t => overlaps(h, t))), true);
      for (const key of ['near_hand_box', 'far_hand_box', 'forehead_box'] as const) {
        const limbTarget = [mirror(scaleBoxBy(contact[key]!, BANDIT_SCALE))];
        assert.equal(geom.hit.some(h => limbTarget.some(t => overlaps(h, t))), false, `${seat} ${onLeft}: synthetic target on ${key} is untouched`);
      }
      b.round.dispose();
    }
  }
});

test('real human Back → Forward + Light starts once in both seats and both facings, with forward held or neutral at the press, and keeps the hand selector', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      for (const holdForward of [false, true]) {
        const b = branch(seat, { onLeft, gap: 160 });
        const hand0 = seatRuntime(b.s, seat).lightHand;
        const { track } = runHumanShove(b, { holdForward });
        assert.equal(track.crossed, false, 'the shove never crosses the defender');
        assert.equal(track.sawDown, false, 'the shove never knocks the defender down');
        assert.equal(track.sawLaunch, false, 'the shove never launches the defender');
        assert.equal(track.maxContacts, 1, 'at most one contact is recorded on the execution');
        const hits = track.events.filter(event => event.type === 'hit' && event.attack === 'banditBellyShove');
        assert.equal(hits.length, 1, `${seat} ${onLeft} ${holdForward}: exactly one clean belly contact`);
        assert.equal(hits[0]!.power, 12, 'clean damage is the modest 12');
        assert.equal(track.events.filter(event => event.type === 'block' && event.attack === 'banditBellyShove').length, 0);
        assert.equal(seatRuntime(b.s, seat).lightHand, hand0, 'the shove never moves the Light hand selector');

        // One clean follow-up neutral Light afterwards selects the ordinary hand, never a second shove.
        stepBranch(b, input({}, [press('light')]));
        const nextKind = b.me.action?.kind ?? seatRuntime(b.s, seat).buffered?.kind;
        assert.equal(nextKind, hand0 === 'jab' ? 'banditNearStraight' : 'banditFarStraight',
          `${seat} ${onLeft} ${holdForward}: neutral Light after the shove selects the ordinary hand`);
        b.round.dispose();
      }
    }
  }
});

test('clean and blocked outcomes resolve once with moderate clean push, smaller guard push and no knockdown', () => {
  const cleanPush: number[] = [], guardPush: number[] = [];
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const clean = branch(seat, { onLeft, gap: 160 });
      const hp0 = clean.other.hp, x0 = clean.other.x, sign0 = Math.sign(x0 - clean.me.x);
      const { track } = runHumanShove(clean);
      cleanPush.push(Math.abs(clean.other.x - x0));
      assert.ok(Math.sign(clean.other.x - x0) === sign0, 'clean push moves the defender away');
      assert.ok(track.events.some(e => e.type === 'hit' && e.attack === 'banditBellyShove' && e.power === 12));
      assert.equal(hp0 - clean.other.hp, 12);
      assert.equal(clean.other.reaction === 'down' || clean.other.y !== 0, false);
      clean.round.dispose();

      for (const crouchGuard of [false, true]) {
        const guarded = branch(seat, { onLeft, gap: 160 });
        const guardHeld = guarded.other.guard;
        const gx0 = guarded.other.x, gSign = Math.sign(gx0 - guarded.me.x);
        const guardInput = input(crouchGuard ? { block: true, down: true } : { block: true });
        const startX = guarded.me.x, otherStartX = guarded.other.x, sgn = Math.sign(otherStartX - startX);
        const track: ActionTrack = { events: [], minGap: Infinity, crossed: false, maxContacts: 0, sawDown: false, sawLaunch: false, minX: Infinity, maxX: -Infinity };
        for (const sample of chordSteps(guarded.me.facing)) {
          stepBranch(guarded, sample, guardInput);
          observe(guarded, track, sgn);
        }
        for (let i = 0; i < 160 && (guarded.me.action !== null || i < 20); i++) {
          stepBranch(guarded, idle(), guardInput);
          observe(guarded, track, sgn);
        }
        guardPush.push(Math.abs(guarded.other.x - gx0));
        assert.equal(track.events.filter(e => e.type === 'block' && e.attack === 'banditBellyShove').length, 1, `${seat} ${onLeft} crouch=${crouchGuard}: one guarded belly contact`);
        assert.equal(track.events.filter(e => e.type === 'hit' && e.attack === 'banditBellyShove').length, 0);
        assert.equal(guarded.other.hp, 200, 'a held block takes no HP damage');
        assert.equal(guarded.other.guard, guardHeld - (12 + 13), 'guard meter spends damage + 13 once');
        assert.ok(Math.sign(guarded.other.x - gx0) === gSign || guarded.other.x === gx0, 'guard push moves away from Bandit');
        assert.equal(track.sawDown, false, 'a guarded shove never knocks down');
        assert.equal(track.crossed, false, 'a guarded shove never crosses');
        guarded.round.dispose();
      }
    }
  }
  for (const gp of guardPush) assert.ok(gp > 8, `guard pushback is visible (${gp.toFixed(1)} px)`);
  for (const cp of cleanPush) {
    for (const gp of guardPush) assert.ok(cp > gp + 15, `clean push (${cp.toFixed(1)}) is moderate and larger than guard push (${gp.toFixed(1)})`);
    assert.ok(cp < 80, 'clean push stays a space reset, not a knockdown launch');
  }
});

test('root travel and separation hold at both walls on clean hits and blocks', () => {
  const minX = combatData.arena.minX, maxX = combatData.arena.maxX;
  const placements = [
    { name: 'bandit near minX', bx: minX, ox: minX + 150 },
    { name: 'defender at minX', bx: minX + 150, ox: minX },
    { name: 'bandit near maxX', bx: maxX, ox: maxX - 150 },
    { name: 'defender at maxX', bx: maxX - 150, ox: maxX },
  ];
  for (const place of placements) {
    for (const guard of [false, true]) {
      const round = createPvPRound({ p1: 'bandit', p2: 'boxer', p2Controller: 'human' }, FIGHTERS);
      const s = beginRound(round);
      s.player.x = place.bx; s.worker.x = place.ox;
      s.player.facing = place.ox > place.bx ? 1 : -1;
      s.worker.facing = -s.player.facing as 1 | -1;
      round.stepFrame({ p1: idle(), p2: idle() });
      const banditSlot = 'player', otherSlot = 'worker';
      const me = s[banditSlot], other = s[otherSlot];
      const sign0 = Math.sign(other.x - me.x);
      const track: ActionTrack = { events: [], minGap: Infinity, crossed: false, maxContacts: 0, sawDown: false, sawLaunch: false, minX: Infinity, maxX: -Infinity };
      const guardSample = guard ? input({ block: true }) : idle();
      for (const sample of chordSteps(me.facing)) {
        round.stepFrame({ p1: sample, p2: guardSample });
        track.events.push(...(s.events as FightEvent[]));
        track.minGap = Math.min(track.minGap, Math.abs(other.x - me.x));
        track.minX = Math.min(track.minX, me.x, other.x); track.maxX = Math.max(track.maxX, me.x, other.x);
        if (Math.sign(other.x - me.x) !== sign0) track.crossed = true;
      }
      for (let i = 0; i < 150; i++) {
        round.stepFrame({ p1: idle(), p2: guardSample });
        track.events.push(...(s.events as FightEvent[]));
        track.minGap = Math.min(track.minGap, Math.abs(other.x - me.x));
        track.minX = Math.min(track.minX, me.x, other.x); track.maxX = Math.max(track.maxX, me.x, other.x);
        if (Math.sign(other.x - me.x) !== sign0) track.crossed = true;
      }
      assert.ok(track.minGap >= 140 - 1e-6, `${place.name} guard=${guard}: body separation kept (minGap ${track.minGap.toFixed(2)})`);
      assert.equal(track.crossed, false, `${place.name} guard=${guard}: sides never swap`);
      assert.ok(track.minX >= minX - 1e-6 && track.maxX <= maxX + 1e-6, `${place.name} guard=${guard}: roots stay inside walls`);
      const outcomes = track.events.filter(e => (e.type === 'hit' || e.type === 'block') && e.attack === 'banditBellyShove');
      assert.equal(outcomes.length, 1, `${place.name} guard=${guard}: one contact outcome at the wall`);
      assert.equal(outcomes[0]!.type, guard ? 'block' : 'hit');
      round.dispose();
    }
  }
});

test('phase boundaries draw the selected clip cel with its registered pose and return to base idle', () => {
  const b = branch('p1', { onLeft: true, gap: 160 });
  for (const sample of chordSteps(1)) stepBranch(b, sample);
  assert.equal(b.me.action?.kind, 'banditBellyShove');
  const seen: Array<{ phase: string; pose: number; category: string; index: number; hitCount: number }> = [];
  let lastIndex = -1;
  for (let i = 0; i < 160 && b.me.action !== null; i++) {
    const action = b.me.action;
    const { cel, index } = celAt(action.kind, action.time, moves);
    if (index !== lastIndex) {
      lastIndex = index;
      const sprite = idleFallbackSprite('bandit', b.me, b.s.time, FIGHTERS, moves);
      seen.push({ phase: cel.phase, pose: sprite.index, category: sprite.category, index: cel.pose, hitCount: cel.hit.length });
    }
    stepBranch(b, idle());
  }
  assert.equal(b.me.action, null);
  assert.deepEqual(seen.map(row => [row.phase, row.index, row.pose, row.category, row.hitCount]), [
    ['windup', 1, 1, 'banditBellyShove', 0],
    ['active', 2, 2, 'banditBellyShove', 1],
    ['settle', 2, 2, 'banditBellyShove', 0],
    ['recovery', 3, 3, 'banditBellyShove', 0],
    ['recovery', 0, 0, 'banditBellyShove', 0],
  ]);
  b.round.dispose();
});

test('history edges, windows, stances, guard, air, facing changes and input priority refuse the chord cleanly', () => {
  const startsShove = (build: (b: Branch) => FightInput[]): boolean => {
    const b = branch('p1', { onLeft: true, gap: 165 });
    let started = false;
    for (const sample of build(b)) {
      stepBranch(b, sample);
      if (b.me.action?.kind === 'banditBellyShove') started = true;
    }
    b.round.dispose();
    return started;
  };
  // Positive control of the fixture helper itself.
  assert.equal(startsShove(b => chordSteps(b.me.facing)), true);

  // Held Back on the press.
  assert.equal(startsShove(() => {
    const fwd = { right: true };
    return [input({ left: true }), input({ left: true }), input(), input(fwd), input(fwd), input({ left: true }, [press('light')])];
  }), false, 'held Back refuses the chord');

  // Expired specialWindow after Forward.
  const commandWindows = combatData.commands;
  assert.equal(startsShove(() => [
    input({ left: true }), input({ left: true }), input(), input({ right: true }), input({ right: true }), input(),
    ...Array.from({ length: Math.ceil(commandWindows.specialWindow * 120) + 12 }, () => input()),
    input({}, [press('light')]),
  ]), false, 'expired special window refuses the chord');

  // Expired directionWindow between Back and Forward.
  assert.equal(startsShove(() => [
    input({ left: true }), input({ left: true }), input(),
    ...Array.from({ length: Math.ceil(commandWindows.directionWindow * 120) + 12 }, () => input()),
    input({ right: true }), input({ right: true }), input(), input({}, [press('light')]),
  ]), false, 'expired direction window between taps refuses the chord');

  // Newer double-forward tap after Back → Forward.
  assert.equal(startsShove(() => [
    input({ left: true }), input({ left: true }), input(), input({ right: true }), input(), input(), input({ right: true }), input({}, [press('light')]),
  ]), false, 'a newer double-forward history outranks Back → Forward');

  // Forward → Back order (forwardBack stamped, backForward reset).
  assert.equal(startsShove(() => [
    input({ right: true }), input({ right: true }), input(), input({ left: true }), input({ left: true }), input(), input({}, [press('light')]),
  ]), false, 'Forward → Back history does not open Back → Forward');

  // Down on the press routes to crouching Light instead of the shove.
  const downPress = branch('p1', { onLeft: true, gap: 165 });
  for (const sample of chordSteps(1).slice(0, -1)) stepBranch(downPress, sample);
  stepBranch(downPress, input({ down: true }, [press('light')]));
  assert.equal(downPress.me.action?.kind ?? seatRuntime(downPress.s, 'p1').buffered?.kind, 'banditLowStraight');
  downPress.round.dispose();

  // Held crouch refuses the standing chord before the buffer.
  const heldCrouch = branch('p1', { onLeft: true, gap: 165 });
  for (let i = 0; i < 4; i++) stepBranch(heldCrouch, input({ down: true }));
  assert.equal(heldCrouch.me.crouch, true);
  for (const sample of chordSteps(1)) stepBranch(heldCrouch, { ...sample, held: { ...sample.held, down: true }, events: sample.events.map(event => event.type === 'directions' ? { ...event, frame: { ...event.frame, down: true } } : event) });
  assert.notEqual(heldCrouch.me.action?.kind, 'banditBellyShove');
  assert.notEqual(seatRuntime(heldCrouch.s, 'p1').buffered?.kind, 'banditBellyShove');
  heldCrouch.round.dispose();

  // Guard at press refuses before the buffer.
  const guardPress = branch('p1', { onLeft: true, gap: 165 });
  for (const sample of chordSteps(1).slice(0, -1)) stepBranch(guardPress, sample);
  stepBranch(guardPress, input({ block: true }, [press('light')]));
  assert.notEqual(guardPress.me.action?.kind, 'banditBellyShove');
  assert.notEqual(seatRuntime(guardPress.s, 'p1').buffered?.kind, 'banditBellyShove');
  guardPress.round.dispose();

  // Airborne body: gate and human chord both refuse.
  const airborne = branch('p1', { onLeft: true, gap: 165 });
  const gate = new AbilityGate(undefined, FIGHTERS);
  airborne.me.y = 40; airborne.me.vy = 100;
  assert.equal(gate.eligible(airborne.s, 'p1', 'banditBellyShove'), false);
  assert.equal(gate.allows(airborne.s, 'p1', 'banditBellyShove'), false);
  for (const sample of chordSteps(1)) {
    airborne.me.y = 40;
    stepBranch(airborne, sample);
  }
  assert.notEqual(airborne.me.action?.kind, 'banditBellyShove');
  airborne.round.dispose();

  // Live gate checks for stance and guard.
  const gateBranch = branch('p1', { onLeft: true, gap: 160 });
  assert.equal(gate.allows(gateBranch.s, 'p1', 'banditBellyShove'), true);
  gateBranch.me.crouch = true;
  assert.equal(gate.eligible(gateBranch.s, 'p1', 'banditBellyShove'), false);
  gateBranch.me.crouch = false; gateBranch.me.blocking = true;
  assert.equal(gate.eligible(gateBranch.s, 'p1', 'banditBellyShove'), false);
  gateBranch.me.blocking = false; gateBranch.me.stun = 0.2; gateBranch.me.reaction = 'light';
  assert.equal(gate.eligible(gateBranch.s, 'p1', 'banditBellyShove'), false);
  gateBranch.round.dispose();

  // Reverse facing after Back → Forward taps rebases and clears the old history.
  const reversed = branch('p1', { onLeft: true, gap: 170 });
  for (const sample of chordSteps(1).slice(0, 6)) stepBranch(reversed, sample);
  // Swap sides across the opponent: Bandit moves to the other side of the target.
  reversed.me.x = reversed.other.x + 150;
  stepBranch(reversed, idle());
  assert.equal(reversed.me.facing, -1, 'side swap reversed facing');
  stepBranch(reversed, input({}, [press('light')]));
  assert.notEqual(reversed.me.action?.kind, 'banditBellyShove', 'rebased history does not fire a stale Back → Forward chord');
  reversed.round.dispose();

  // Ungranted special: open chord window falls back to ordinary Light and gate refuses CPU/direct requests.
  const base = FIGHTERS.descriptor('bandit');
  const noShove: FighterDescriptor = { ...base, id: 'bandit-no-shove', grants: base.grants.filter(g => g !== 'banditBellyShove') };
  const registryWithout = defineFighterRegistry([noShove, FIGHTERS.descriptor('boxer')]);
  const noShoveRound = createPvPRound({ p1: 'bandit-no-shove', p2: 'boxer', p2Controller: 'human' }, registryWithout);
  const s2 = beginRound(noShoveRound);
  s2.player.x = 600; s2.player.facing = 1; s2.worker.x = 760; s2.worker.facing = -1;
  for (const sample of chordSteps(1)) noShoveRound.stepFrame({ p1: sample, p2: idle() });
  assert.notEqual(s2.player.action?.kind, 'banditBellyShove', 'without the grant the chord never starts the special');
  assert.equal(s2.player.action?.kind, 'banditNearStraight', 'without the grant plain Light keeps its ordinary straight');
  assert.equal(new AbilityGate(undefined, registryWithout).granted('bandit-no-shove').includes('banditBellyShove'), false);
  noShoveRound.dispose();

  // Partial install with only the special granted: chord still works, plain Light does not invent the special.
  const onlyShove: FighterDescriptor = { ...base, id: 'bandit-shove-only', grants: ['walk', 'block', 'banditBellyShove', 'banditHeadlong'] };
  const onlyShoveRegistry = defineFighterRegistry([onlyShove, FIGHTERS.descriptor('boxer')]);
  const onlyRound = createPvPRound({ p1: 'bandit-shove-only', p2: 'boxer', p2Controller: 'human' }, onlyShoveRegistry);
  const s3 = beginRound(onlyRound);
  s3.player.x = 600; s3.player.facing = 1; s3.worker.x = 760; s3.worker.facing = -1;
  onlyRound.stepFrame({ p1: idle(), p2: idle() });
  onlyRound.stepFrame({ p1: input({}, [press('light')]), p2: idle() });
  assert.equal(s3.player.action, null, 'neutral Light without straight grants starts nothing');
  for (const sample of chordSteps(1)) onlyRound.stepFrame({ p1: sample, p2: idle() });
  assert.equal(actionOf(s3.player)?.kind, 'banditBellyShove', 'the chord starts with only the special grant');
  onlyRound.dispose();
});

test('all nine normal slots still start on their own human routes and neutral Light picks the correct hand before and after', () => {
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
      const b = branch(seat, { onLeft: true, gap: 160 });
      seatRuntime(b.s, seat).lightHand = hand;
      for (const sample of chordSteps(b.me.facing)) stepBranch(b, sample);
      assert.equal(b.me.action?.kind, 'banditBellyShove');
      assert.equal(seatRuntime(b.s, seat).lightHand, hand, `${seat}: shove start keeps lightHand=${hand}`);
      while (b.me.action !== null) stepBranch(b, idle());
      assert.equal(seatRuntime(b.s, seat).lightHand, hand, `${seat}: shove completion keeps lightHand=${hand}`);
      stepBranch(b, input({}, [press('light')]));
      assert.equal(actionOf(b.me)?.kind, hand === 'jab' ? 'banditNearStraight' : 'banditFarStraight',
        `${seat}: neutral Light after the shove selects ${hand === 'jab' ? 'near' : 'far'} straight`);
      b.round.dispose();
    }
  }
});

test('the guide, callout label and dummy recorder carry the Back → Forward + Light chord', async () => {
  const entries = versusGuideEntries('bandit', FIGHTERS).filter(entry => entry.move === 'banditBellyShove');
  assert.equal(entries.length, 1);
  assert.deepEqual(entries[0]!.steps, [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'light' }]);
  assert.equal(entries[0]!.copy?.ru.label, 'Пузом вперёд');
  assert.equal(entries[0]!.copy?.en.label, 'Belly Shove');
  await changeLocale('ru');
  assert.equal(versusEntryName(entries[0]!, 'ru'), 'ПУЗОМ ВПЕРЁД');
  await changeLocale('en');
  assert.equal(versusEntryName(entries[0]!, 'en'), 'BELLY SHOVE');
  await changeLocale('ru');
  const scene = characterById('bandit').scenes.find(entry => entry.id === 'banditBellyShove');
  assert.ok(scene && scene.label === 'Пузом вперёд' && scene.kind === 'attack');
  assert.deepEqual(scene!.outcomes, ['hit', 'block', 'whiff']);

  const recorder = new DummyRecorder();
  recorder.startRecording('bandit');
  recorder.record(input({}, [{ type: 'attack', kind: 'banditBellyShove' }]), 1);
  recorder.finishRecording();
  recorder.startPlayback('bandit');
  const sample = recorder.sample(1);
  assert.equal(sample.events.some(event => event.type === 'attack'), false, 'the recording stores semantic input, not an opcode');
  const presses = sample.events.filter(event => event.type === 'press');
  assert.equal(presses.length, 1);
  assert.equal(presses[0]!.type === 'press' ? presses[0]!.button : '', 'light');
  const b = branch('p1', { onLeft: true, gap: 160 });
  stepBranch(b, { ...input(), events: sample.events });
  assert.equal(b.me.action?.kind, 'banditBellyShove', 'the recorded semantic command resolves back to Belly Shove');
  b.round.dispose();
});

test('named policy paths, abilities and route audit include Belly Shove with Warmup-scarce pacing', () => {
  for (const seat of ['p1', 'p2'] as const) {
    assert.ok(policyPaths('bandit', seat).some(path => path.length === 1 && path[0] === 'banditBellyShove'));
    assert.ok(policyAbilities('bandit', seat).includes('banditBellyShove'));
  }
  assert.deepEqual(policyRouteAudit(FIGHTERS, PRODUCTION_HUMAN_ONLY, policyPaths), []);
  for (const difficulty of ['warmup', 'street'] as const) {
    const pacing = banditPacing(difficulty);
    assert.ok(pacing.shoveBlockYield >= pacing.neutralGap, `${difficulty}: blocked shove response window >= neutral gap`);
    assert.ok(pacing.shoveWhiffYield >= pacing.neutralGap, `${difficulty}: whiffed shove response window >= neutral gap`);
    assert.ok(pacing.shoveYield >= pacing.neutralGap);
  }
  assert.ok(banditPacing('warmup').shoveCooldown > banditPacing('street').shoveCooldown);
  assert.ok(banditPacing('warmup').shoveCrowdSeconds > banditPacing('street').shoveCrowdSeconds);
});

test('pure observed crowding makes the named policy start Belly Shove in both seats and facings, scarcer in Warmup with reuse spacing', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const counts: Record<Difficulty, number> = { warmup: 0, street: 0 };
      const spacings: Record<Difficulty, number[]> = { warmup: [], street: [] };
      for (const difficulty of ['warmup', 'street'] as const) {
        const pacing = banditPacing(difficulty);
        const f = cpuFight(seat, { difficulty, onLeft, gap: 172 });
        assert.equal(f.state.actionSeq, 0);
        assert.equal(f.me.action, null);
        const shoveTicks: number[] = [];
        let lastExec = 0, firstShoveGap = -1, firstShoveCrowd = -1, firstShoveLP = -1;
        let firstHitLanded = false;
        for (let tick = 0; tick < 120 * 16; tick++) {
          const toB = f.me.x - f.p.x > 0 ? { right: true } : { left: true };
          const sample = (tick % 36) < 24 ? input(toB) : input();
          const preCrowd = f.state.bandit[seat].crowdTime, preLP = f.state.bandit[seat].lightPresses;
          const events = stepCpu(f, sample);
          const a = actionOf(f.me);
          if (a && a.exec !== lastExec) {
            lastExec = a.exec ?? 0;
            if (a.kind === 'banditBellyShove') {
              shoveTicks.push(tick);
              if (firstShoveGap < 0) {
                firstShoveGap = Math.abs(f.me.x - f.p.x);
                firstShoveCrowd = preCrowd;
                firstShoveLP = preLP;
              }
            }
          }
          if (shoveTicks.length === 1 && events.some(e => e.type === 'hit' && e.attack === 'banditBellyShove')) firstHitLanded = true;
          f.p.hp = 200; f.me.hp = 90;
        }
        assert.ok(shoveTicks.length >= 2, `${difficulty} ${seat} ${onLeft}: observed crowding starts Belly Shove repeatedly`);
        assert.ok(firstShoveLP === 0, `${difficulty}: pure crowding shove never relied on light presses`);
        assert.ok(firstShoveCrowd > 0, 'crowding read accumulated before the first shove');
        assert.ok(firstShoveGap <= BANDIT_SHOVE_MAX_GAP && firstShoveGap >= 135, `shove starts at genuinely close gap (${firstShoveGap.toFixed(1)})`);
        assert.equal(firstHitLanded, true, `${difficulty} ${seat} ${onLeft}: the policy-started shove reaches its legal contact`);
        for (let i = 1; i < shoveTicks.length; i++) spacings[difficulty].push((shoveTicks[i]! - shoveTicks[i - 1]!) * DT);
        for (const spacing of spacings[difficulty]) assert.ok(spacing >= pacing.shoveCooldown, `${difficulty}: shove reuse cooldown respected (${spacing.toFixed(2)}s)`);
        counts[difficulty] = shoveTicks.length;
        f.session.dispose();
      }
      assert.ok(counts.warmup < counts.street, `Warmup Belly Shove is scarcer than Street (${counts.warmup} vs ${counts.street}) on ${seat} ${onLeft}`);
      assert.ok(Math.min(...spacings.warmup) > Math.max(...spacings.street), 'Warmup leaves longer spacing between shoves');
    }
  }
});

test('post-light-exchange pressing makes the named policy start Belly Shove in close range on both seats and facings, scarcer in Warmup', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const counts: Record<Difficulty, number> = { warmup: 0, street: 0 };
      for (const difficulty of ['warmup', 'street'] as const) {
        const f = cpuFight(seat, { difficulty, onLeft, gap: 170 });
        let lastPress = -999, lastExec = 0, sawPreCrowdZero = false, sawExpectedLP = false;
        let shoves = 0;
        const needLP = difficulty === 'warmup' ? 2 : 1;
        for (let tick = 0; tick < 120 * 12; tick++) {
          if (f.p.action === null && f.p.stun <= 0 && !f.p.reaction && f.me.action === null) {
            f.p.x = f.me.x + f.me.facing * 170;
            f.p.facing = -f.me.facing as 1 | -1;
            f.p.velocity = 0; f.p.knockback = 0;
          }
          let sample = input();
          if (f.p.action === null && f.p.stun <= 0 && !f.p.reaction && tick - lastPress >= 12) {
            lastPress = tick;
            sample = input({}, [press('light')]);
          }
          const preCrowd = f.state.bandit[seat].crowdTime, preLP = f.state.bandit[seat].lightPresses;
          stepCpu(f, sample);
          const a = actionOf(f.me);
          if (a && a.exec !== lastExec) {
            lastExec = a.exec ?? 0;
            if (a.kind === 'banditBellyShove') {
              shoves++;
              if (preCrowd < banditPacing(difficulty).shoveCrowdSeconds && preLP >= needLP) {
                sawPreCrowdZero = preCrowd === 0 || preCrowd < banditPacing(difficulty).shoveCrowdSeconds;
                sawExpectedLP = true;
              }
            }
          }
          f.p.hp = 200; f.me.hp = 90;
        }
        assert.ok(shoves >= 2, `${difficulty} ${seat} ${onLeft}: light pressure starts Belly Shove (${shoves})`);
        assert.equal(sawPreCrowdZero && sawExpectedLP, true, `${difficulty} ${seat} ${onLeft}: the light-pressure trigger (not crowding) selected the shove`);
        counts[difficulty] = shoves;
        f.session.dispose();
      }
      assert.ok(counts.warmup < counts.street, `Warmup press-shoves are scarcer (${counts.warmup} < ${counts.street})`);
    }
  }
});

test('the policy never selects Belly Shove as a far approach or on a downed target and never starts it without its grant', () => {
  for (const seat of ['p1', 'p2'] as const) {
    // Far distance (beyond the close special band): repeated far light presses never summon it.
    const far = cpuFight(seat, { gap: 250, onLeft: true });
    for (let tick = 0; tick < 600; tick++) {
      if (far.me.action === null) {
        // Every policy decision tick sees fixed mid-arena positions 250 px apart (no wall drift, no residual knockback).
        far.me.x = 700; far.me.facing = 1; far.me.knockback = 0;
        far.p.x = 950; far.p.facing = -1; far.p.knockback = 0;
      }
      const sample = tick % 24 === 0 ? input({}, [press('light')]) : input();
      stepCpu(far, sample);
      assert.notEqual(far.me.action?.kind, 'banditBellyShove', `${seat} tick ${tick}: never selects Belly Shove from far range`);
    }
    far.session.dispose();

    const downed = cpuFight(seat, { gap: 150 });
    for (let tick = 0; tick < 240; tick++) {
      downed.p.reaction = 'down'; downed.p.stun = 5; downed.p.y = 0;
      stepCpu(downed, input());
      assert.notEqual(downed.me.action?.kind, 'banditBellyShove', `${seat}: a downed target never draws Belly Shove`);
    }
    downed.session.dispose();

    const base = FIGHTERS.descriptor('bandit');
    const without: FighterDescriptor = { ...base, id: 'bandit-no-shove-policy', grants: base.grants.filter(g => g !== 'banditBellyShove') };
    const registry = defineFighterRegistry([without, FIGHTERS.descriptor('boxer')]);
    const noGrant = cpuFight(seat, { gap: 190, registry, banditId: without.id });
    let lastPress = -999, sawNormal = false;
    for (let tick = 0; tick < 1200; tick++) {
      const toward = noGrant.me.x - noGrant.p.x > 0 ? { right: true } : { left: true };
      let sample = input(tick % 36 < 24 ? toward : {});
      if (noGrant.p.action === null && noGrant.p.stun <= 0 && !noGrant.p.reaction && tick - lastPress >= 14) {
        lastPress = tick;
        sample = input({}, [press('light')]);
      }
      stepCpu(noGrant, sample);
      if (noGrant.me.action && noGrant.me.action.kind !== 'banditBellyShove') sawNormal = true;
      assert.notEqual(noGrant.me.action?.kind, 'banditBellyShove', `${seat}: missing grant blocks the policy request too`);
      noGrant.p.hp = 200; noGrant.me.hp = 90;
    }
    assert.equal(sawNormal, true, `${seat}: without the special grant the policy still plays its normals`);
    noGrant.session.dispose();
  }
});

test('a blocked special leaves its readable response interval in both profiles and on both seats', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const pacing = banditPacing(difficulty);
    for (const seat of ['p1', 'p2'] as const) {
      const f = cpuFight(seat, { difficulty, gap: 170 });
      let lastPress = -999, induced = false;
      for (let tick = 0; tick < 2400 && !induced; tick++) {
        if (f.p.action === null && f.p.stun <= 0 && !f.p.reaction && f.me.action === null) {
          f.p.x = f.me.x + f.me.facing * 170;
          f.p.facing = -f.me.facing as 1 | -1;
          f.p.velocity = 0; f.p.knockback = 0;
        }
        let sample = input();
        if (f.p.action === null && f.p.stun <= 0 && !f.p.reaction && tick - lastPress >= 12 && Math.abs(f.me.x - f.p.x) <= 205) {
          lastPress = tick;
          sample = input({}, [press('light')]);
        }
        stepCpu(f, sample);
        f.p.hp = 200; f.me.hp = 90;
        if (f.me.action?.kind === 'banditBellyShove') induced = true;
      }
      assert.equal(induced, true, `${difficulty} ${seat}: shove induced by observed pressure`);
      f.p.action = null; f.p.reaction = null; f.p.stun = 0; f.p.hurt = 0;
      seatRuntime(f.state, f.seat === 'p1' ? 'p2' : 'p1').buffered = null;
      const hpP0 = f.p.hp;
      let blockedEvent = false, endOffset = -1, nextStartOffset = -1;
      let lastExec = f.me.action?.exec ?? 0;
      for (let i = 0; i < 320; i++) {
        stepCpu(f, input({ block: true }));
        if (f.state.events.some(e => e.type === 'block' && e.attack === 'banditBellyShove')) blockedEvent = true;
        if (f.me.action === null && endOffset < 0) endOffset = i;
        if (f.me.action && f.me.action.exec !== lastExec) {
          lastExec = f.me.action.exec ?? 0;
          if (endOffset >= 0 && nextStartOffset < 0) nextStartOffset = i;
        }
        if (nextStartOffset >= 0) break;
      }
      assert.equal(blockedEvent, true, `${difficulty} ${seat}: standing guard blocks the shove`);
      assert.equal(f.p.hp, hpP0, `${difficulty} ${seat}: the blocked shove deals no HP damage`);
      assert.ok(endOffset >= 0 && nextStartOffset > endOffset, `${difficulty} ${seat}: a later action eventually follows`);
      const idleSeconds = (nextStartOffset - endOffset) * DT;
      assert.ok(idleSeconds >= pacing.shoveBlockYield - 0.03,
        `${difficulty} ${seat}: post-block response interval ${idleSeconds.toFixed(3)}s >= ${pacing.shoveBlockYield}s`);
      f.session.dispose();
    }
  }
});

test('stepping out whiffs the special and earns a punish in either profile, and guarding then answering also lands', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const pacing = banditPacing(difficulty);
    for (const seat of ['p1', 'p2'] as const) {
      for (const answer of ['stepOut', 'guardPunish'] as const) {
        const f = cpuFight(seat, { difficulty, gap: 150 });
        let lastPress = -999, induced = false;
        for (let tick = 0; tick < 2400 && !induced; tick++) {
          const toward = f.me.x - f.p.x > 0 ? { right: true } : { left: true };
          let sample = input(Math.abs(f.me.x - f.p.x) > 182 ? toward : {});
          if (f.p.action === null && f.p.stun <= 0 && !f.p.reaction && tick - lastPress >= 12 && Math.abs(f.me.x - f.p.x) <= 205) {
            lastPress = tick;
            sample = input(Math.abs(f.me.x - f.p.x) > 182 ? toward : {}, [press('light')]);
          }
          stepCpu(f, sample);
          f.p.hp = 200; f.me.hp = 90;
          if (f.me.action?.kind === 'banditBellyShove') induced = true;
        }
        assert.equal(induced, true, `${difficulty} ${seat} ${answer}: shove induced`);

        const hpB0 = f.me.hp;
        let playerHitByShove = false, endOffset = -1, punishTick = -1, shoveHpAtEnd = -1;
        for (let i = 0; i < 240; i++) {
          const shoveEnded = endOffset >= 0;
          let sample: FightInput = input();
          if (answer === 'stepOut' && i === 0) {
            sample = input({}, [], { dodge: true });
          } else if (answer === 'stepOut' && shoveEnded && punishTick < 0) {
            const dirSign = Math.sign(f.me.x - f.p.x);
            const moveToward = dirSign > 0 ? { right: true } : { left: true };
            const gap = Math.abs(f.me.x - f.p.x);
            sample = gap > 165 ? input(moveToward) : (f.p.action === null ? input({}, [press('leadKick')]) : input());
          } else if (answer === 'guardPunish') {
            if (!shoveEnded || f.me.action !== null) {
              sample = input({ block: true });
            } else if (punishTick < 0) {
              const dirSign = Math.sign(f.me.x - f.p.x);
              const moveToward = dirSign > 0 ? { right: true } : { left: true };
              sample = Math.abs(f.me.x - f.p.x) > 165 ? input(moveToward) : (f.p.action === null ? input({}, [press('leadKick')]) : input());
            }
          }
          const events = stepCpu(f, sample);
          for (const e of events) {
            if (e.type === 'hit' && e.attack === 'banditBellyShove') playerHitByShove = true;
            if (e.type === 'hit' && e.target === f.meSlot && e.attack === 'leadKick' && endOffset >= 0 && punishTick < 0) punishTick = i;
          }
          if (!f.me.action && endOffset < 0) { endOffset = i; shoveHpAtEnd = f.p.hp; }
        }
        assert.equal(playerHitByShove, false, `${difficulty} ${seat}: the defensive answer prevents clean shove damage`);
        assert.ok(shoveHpAtEnd >= 0 && f.p.hp <= shoveHpAtEnd || hpB0 > f.me.hp, `${difficulty} ${seat} ${answer}: the shove itself deals no clean damage`);
        assert.equal(playerHitByShove, false);
        assert.ok(punishTick >= endOffset && endOffset >= 0, `${difficulty} ${seat} ${answer}: the punish lands after the shove resolves`);
        if (answer === 'stepOut') {
          assert.ok((punishTick - endOffset) * DT <= pacing.shoveWhiffYield + 0.05,
            `${difficulty} ${seat}: the punish lands inside the post-shove response window (${((punishTick - endOffset) * DT).toFixed(2)}s)`);
        }
        assert.ok(hpB0 - f.me.hp >= 15 && f.me.hp < hpB0, `${difficulty} ${seat} ${answer}: the player punish damages Bandit (lost ${hpB0 - f.me.hp})`);
        f.session.dispose();
      }
    }
  }
});

test('policy starts Belly Shove in Versus CPU seats, human Free Practice, active CPU practice and the Story finale', () => {
  // Human Free Practice (DEV-adjacent host, same PlayerCommandSource route).
  const practice = prepareFreePractice({ player: 'bandit', dummy: 'boxer' }, 'idle');
  practice.player.x = 600; practice.player.facing = 1; practice.worker.x = 760; practice.worker.facing = -1;
  const practiceSession = sessionOf(practice);
  practiceSession.stepFrame(idleFightInput());
  for (const sample of chordSteps(1)) practiceSession.stepFrame(sample);
  assert.equal(practice.player.action?.kind, 'banditBellyShove', 'human Free Practice Bandit starts Belly Shove');
  practiceSession.dispose();

  // CPU p2 in a real PvP round via PvPRound.stepCpuRound.
  const round = createPvPRound({ p1: 'boxer', p2: 'bandit', p2Controller: 'ai' }, FIGHTERS, { p1: 7, p2: 7 });
  round.start();
  const rs = round.state as unknown as Fight;
  for (let i = 0; i < 300 && rs.phase !== 'fighting'; i++) round.stepCpuRound(input());
  rs.worker.x = 760; rs.worker.facing = -1; rs.player.x = 589; rs.player.facing = 1;
  let lastPress = -999, p2VersusShove = false;
  for (let tick = 0; tick < 1800 && !p2VersusShove; tick++) {
    let sample = input();
    if (rs.player.action === null && rs.player.stun <= 0 && !rs.player.reaction && tick - lastPress >= 12) {
      lastPress = tick;
      sample = input({}, [press('light')]);
    }
    round.stepCpuRound(sample);
    rs.player.hp = 200; rs.worker.hp = 90;
    p2VersusShove = rs.worker.action?.kind === 'banditBellyShove';
  }
  assert.equal(p2VersusShove, true, 'Versus CPU Bandit on p2 starts Belly Shove through the production policy');
  round.dispose();

  // Active Free Practice CPU dummy (`dummy: 'cpu'`).
  const cpuPractice = prepareFreePractice({ player: 'boxer', dummy: 'bandit' }, 'cpu');
  cpuPractice.player.x = 589; cpuPractice.player.facing = 1; cpuPractice.worker.x = 760; cpuPractice.worker.facing = -1;
  const cpuPracticeSession = sessionOf(cpuPractice);
  lastPress = -999;
  let practiceCpuShove = false;
  for (let tick = 0; tick < 1800 && !practiceCpuShove; tick++) {
    let sample = input();
    if (cpuPractice.player.action === null && cpuPractice.player.stun <= 0 && !cpuPractice.player.reaction && tick - lastPress >= 12) {
      lastPress = tick;
      sample = input({}, [press('light')]);
    }
    cpuPracticeSession.stepFrame(sample);
    cpuPractice.player.hp = 200; cpuPractice.worker.hp = 90;
    practiceCpuShove = cpuPractice.worker.action?.kind === 'banditBellyShove';
  }
  assert.equal(practiceCpuShove, true, 'active Free Practice CPU Bandit starts Belly Shove');
  cpuPracticeSession.dispose();

  // Real Story finale chapter data at mfc-manager-office.
  const story = stageById('bandit');
  assert.deepEqual(story.encounter, { kind: 'fight', opponent: 'Бандит', character: 'bandit', arena: 'mfc-manager-office' });
  assert.equal(story.next, 'epilogue', 'the round and epilogue route is preserved');
  assert.equal(temporaryEncounter(story), false);
  assert.equal(ARENAS.resolveFor('story', 'mfc-manager-office').id, 'mfc-manager-office');
  const storyMatch = { p1: 'boxer' as const, p2: story.encounter!.character as 'bandit', controllers: { p1: 'human' as const, p2: 'ai' as const } };
  const storyState = createFightState('street', false, storyMatch, FIGHTERS);
  storyState.phase = 'fighting'; storyState.countdown = 0;
  storyState.player.x = 590; storyState.player.facing = 1; storyState.worker.x = 760; storyState.worker.facing = -1;
  const storySession = new FightSession('street', false, storyState, undefined, undefined, FIGHTERS);
  lastPress = -999;
  let storyShove = false;
  for (let tick = 0; tick < 1800 && !storyShove; tick++) {
    let sample = input();
    if (storyState.player.action === null && storyState.player.stun <= 0 && !storyState.player.reaction && tick - lastPress >= 12) {
      lastPress = tick;
      sample = input({}, [press('light')]);
    }
    storySession.stepFrame(sample);
    storyState.player.hp = 200; storyState.worker.hp = 90;
    storyShove = storyState.worker.action?.kind === 'banditBellyShove';
  }
  assert.equal(storyShove, true, 'the Story finale bandit policy starts Belly Shove at close pressure');
  storySession.dispose();
});

test('saved practice moments restore mid-shove and mid-response with identical continuation and codec round-trip', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const restorePhase of ['active', 'response'] as const) {
      const f = cpuFight('p2', { difficulty, gap: 170, training: true });
      let lastPress = -999, induced = false;
      for (let tick = 0; tick < 2400 && !induced; tick++) {
        if (f.p.action === null && f.p.stun <= 0 && !f.p.reaction && f.me.action === null) {
          f.p.x = f.me.x + f.me.facing * 170;
          f.p.facing = -f.me.facing as 1 | -1;
          f.p.velocity = 0; f.p.knockback = 0;
        }
        let sample = input();
        if (f.p.action === null && f.p.stun <= 0 && !f.p.reaction && tick - lastPress >= 12 && Math.abs(f.me.x - f.p.x) <= 205) {
          lastPress = tick;
          sample = input({}, [press('light')]);
        }
        stepCpu(f, sample);
        f.p.hp = 200; f.me.hp = 90;
        if (f.me.action?.kind === 'banditBellyShove') induced = true;
      }
      assert.equal(induced, true);
      const targetCondition = (): boolean => restorePhase === 'active'
        ? f.me.action?.kind === 'banditBellyShove' && f.me.action.time >= 0.05
        : f.me.action === null && f.state.bandit.p2.shoveResponse > 0.3;
      for (let i = 0; i < 200 && !targetCondition(); i++) stepCpu(f, input());
      assert.ok(targetCondition(), `${difficulty} ${restorePhase}: restore point reached`);

      const text = serializeTrainingSnapshot(f.state, { speed: 1, hitboxes: false });
      const parsed = parseTrainingSnapshot(text, { fighters: FIGHTERS });
      assert.deepEqual(parsed.state.bandit, f.state.bandit, 'snapshot codec carries the new shove memory fields verbatim');
      const restored = restoreTrainingSnapshot(parsed);
      const restoredSession = new FightSession(restored.difficulty, true, restored, undefined, undefined, FIGHTERS);

      const liveLog: string[] = [], restoredLog: string[] = [];
      for (let i = 0; i < 480; i++) {
        const sample = i % 40 < 20 ? input({ right: true }) : input();
        stepCpu(f, sample);
        restoredSession.stepFrame(sample);
        f.p.hp = 200; f.me.hp = 90; restored.player.hp = restored.player.maxHp; restored.worker.hp = restored.worker.maxHp;
        const lm = f.state.bandit.p2, rm = restored.bandit.p2;
        liveLog.push(`${f.me.action?.kind ?? ''}:${f.me.action?.exec ?? ''}:${f.me.x.toFixed(4)}:${f.p.x.toFixed(4)}:${lm.shovePause.toFixed(4)}:${lm.shoveResponse.toFixed(4)}:${lm.crowdTime.toFixed(4)}:${lm.rngState}`);
        restoredLog.push(`${restored.worker.action?.kind ?? ''}:${restored.worker.action?.exec ?? ''}:${restored.worker.x.toFixed(4)}:${restored.player.x.toFixed(4)}:${rm.shovePause.toFixed(4)}:${rm.shoveResponse.toFixed(4)}:${rm.crowdTime.toFixed(4)}:${rm.rngState}`);
      }
      assert.deepEqual(restoredLog, liveLog, `${difficulty} ${restorePhase}: restored session continues identical decisions`);
      f.session.dispose();
      restoredSession.dispose();
    }
  }
});

test('a live recorded round containing Belly Shove replays with zero mismatches', () => {
  const match = { p1: 'boxer' as const, p2: 'bandit' as const, controllers: { p1: 'human' as const, p2: 'ai' as const } };
  for (const seed of [7, 41]) {
    const session = new FightSession('street', false, undefined, undefined, match, FIGHTERS, { p1: 7, p2: seed });
    const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: session.state.training.dummy, match, build: 'bandit-belly-shove-replay' }, session.profile());
    session.start();
    recorder.transition('start');
    let lastPress = -999, sawShove = false;
    const s = session.view() as unknown as Fight;
    for (let i = 0; i < 1200; i++) {
      let sample = input();
      const gap = Math.abs(s.worker.x - s.player.x);
      const toward = s.worker.x > s.player.x ? { right: true } : { left: true };
      if (s.player.action === null && s.player.stun <= 0 && !s.player.reaction) {
        if (gap > 185) sample = input(toward);
        else if (i - lastPress >= 16) {
          lastPress = i;
          sample = input({}, [press('light')]);
        }
      }
      session.stepFrame(sample);
      recorder.record(session.state, sample);
      if (s.worker.action?.kind === 'banditBellyShove') sawShove = true;
    }
    assert.equal(sawShove, true, `seed ${seed}: the live recording contains Belly Shove starts`);
    const text = serializeFightReplay(recorder.snapshot(session.state, session.profile()));
    const replay = parseFightReplay(text, { build: 'bandit-belly-shove-replay' });
    assert.ok(replay.commands.some(command => command.kind === 'banditBellyShove'), `seed ${seed}: the replay log carries banditBellyShove commands`);
    const check = checkFightReplay(replay, { build: 'bandit-belly-shove-replay' });
    assert.equal(check.ok, true, `seed ${seed}: replay reproduces Belly Shove decisions (${check.mismatches.join('; ')})`);
    assert.deepEqual(check.mismatches, []);
    session.dispose();
  }
});

test('the close startup is interruptible by a real opponent kick before the belly contact window', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, { onLeft: true, gap: 170 });
    const hpBandit0 = b.me.hp, hpOther0 = b.other.hp;
    for (const sample of chordSteps(b.me.facing)) stepBranch(b, sample);
    assert.equal(b.me.action?.kind, 'banditBellyShove');
    // Opponent kicks during belly-load windup (0.16 s); leadKick startup is 0.08 s.
    stepBranch(b, idle(), input({}, [press('leadKick')]));
    let everActiveShove = false, shoveHit = false, banditHit = false;
    for (let i = 0; i < 120; i++) {
      if (b.me.action?.kind === 'banditBellyShove' && celAt('banditBellyShove', b.me.action.time, moves).cel.phase === 'active') everActiveShove = true;
      const events = stepBranch(b, idle(), idle());
      for (const e of events) {
        if (e.type === 'hit' && e.attack === 'banditBellyShove') shoveHit = true;
        if (e.type === 'hit' && e.target === b.meSlot) banditHit = true;
      }
    }
    assert.equal(everActiveShove, false, `${seat}: the interrupted startup never opens its active belly window`);
    assert.equal(shoveHit, false, `${seat}: an interrupted startup lands no belly contact`);
    assert.equal(b.other.hp, hpOther0, `${seat}: the interrupter takes no shove damage`);
    assert.equal(banditHit, true, `${seat}: the interrupter's kick lands on Bandit`);
    assert.ok(b.me.hp < hpBandit0, `${seat}: Bandit loses HP to the interrupt`);
    b.round.dispose();
  }
});
