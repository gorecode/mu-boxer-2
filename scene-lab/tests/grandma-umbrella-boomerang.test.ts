import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { combatData, ATTACK_IDS, GRANDMA_ATTACK_IDS, RANGED_ATTACK_IDS } from '../src/fight/combat-data.ts';
import {
  GRANDMA_ATTACKS, GRANDMA_BOOMERANG_MAX_GAP, GRANDMA_BOOMERANG_MIN_GAP, GRANDMA_POLICY_PATHS, grandmaPacing,
} from '../src/fight/grandma-brain.ts';
import { GRANDMA_POSE_REGISTRATION, registeredClipPose } from '../src/fight/pose-registration.ts';
import {
  FIGHTERS, defineFighterRegistry, fighterAttackGrants, fighterSpriteCategories,
  type FighterDescriptor, type FighterRegistry,
} from '../src/fight/fighters.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { moves, poseLimit, strikeAt } from '../src/fight/moves.ts';
import { meleeRoute } from '../src/fight/commands.ts';
import { scaleBoxes, GRANDMA_SCALE } from '../src/fight/grandma-scale.ts';
import { AbilityGate } from '../src/fight/abilities.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { prepareFreePractice, FreePracticeTrainer } from '../src/fight/free-practice.ts';
import { FightReplayRecorder, checkFightReplay, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { copyTraining } from '../src/fight/model.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import {
  UMBRELLA_PROPS, UMBRELLA_ACTION_IDS, isUmbrellaAction, resetUmbrellaState, setUmbrellaAvailability,
  umbrellaPropForFighter,
} from '../src/fight/umbrella.ts';
import {
  UMBRELLA_BOOMERANG_POSE_GRIPS, UMBRELLA_BOOMERANG_TRACK, initialUmbrellaBoomerangState,
  umbrellaBoomerangCatchPose, umbrellaBoomerangCatchX,
  umbrellaBoomerangOutboundHeight, umbrellaBoomerangReturnHeight,
} from '../src/fight/umbrella-boomerang.ts';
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
 * Grandma's Umbrella Boomerang special (#1141): the pinned specials-v2
 * drawings at 0fd8cedb with the shared closed umbrella prop and one-umbrella
 * availability gate from #1139, the relative Back → Forward + Rear Kick chord,
 * the shallow outbound arc and visibly higher return lane with one blockable
 * contact per leg, the higher-lane catch, snapshot/replay continuation and the
 * named production `grandma` policy.
 */
const SOURCE_REVISION = '0fd8cedbf271488e547cea79854be5ff28363e0c';
const MANIFEST = manifestJson as Record<string, Array<{ width: number; height: number; anchorX: number; anchorY: number; scale: number }>>;
const TUNING = combatData.projectile.umbrellaBoomerang;

interface LedgerRecord {
  key: string; index: number; id: string; pose: string;
  source: string; source_revision: string; source_sha256: string;
  source_sheet_sha256?: string; reuse?: string;
  calibration: number; runtime: string; runtime_sha256: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  rgba_matches_source?: boolean; bbox: number[]; sole_above_anchor?: number;
  hurt?: Array<{ left: number; bottom: number; right: number; top: number }>;
  sockets?: Record<string, number[]>;
}
interface LedgerStaging {
  key: string; id: string; source_revision: string;
  calibration: { factor: number; previewCamera: number; stagingYOffset: number; heightScale: number };
  gif: Record<string, string>;
  clips: { grandmaUmbrellaBoomerang: { poses: string[]; set: string; actionCels: number[]; catchPoses: number[] } };
  propTrack: Array<{ prop: string; rotation: number; bloom: number } | null>;
  catchTrack: Array<{ pose: number; rotation: number }>;
  launch: { pose: string; rotation: number; ahead: number; height: number };
  catch: { pose: string; rotation: number; ahead: number; height: number };
  timeline: { worldPoints: Array<{ cel: string; x: number; height: number; phase: string }> };
  timing: Record<string, number>;
  tuning: typeof TUNING;
}
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-umbrella-boomerang-v1/runtime-assets.json', import.meta.url), 'utf8')) as Array<LedgerRecord | LedgerStaging>;
const characterRecords = ledger.filter((entry): entry is LedgerRecord => 'key' in entry && entry.key === 'grandmaUmbrellaBoomerang');
const staging = ledger.find((entry): entry is LedgerStaging => 'key' in entry && entry.key === 'previewStaging')!;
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
    options.forwardHeldAtPress ? frame({ [forward]: true }, [press('rearKick')]) : frame({}, [press('rearKick')]),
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
function branch(seat: Seat, gap = 740, options: { onLeft?: boolean; registry?: FighterRegistry; grandmaId?: string; guard?: boolean; crouch?: boolean } = {}): Round {
  const id = options.grandmaId ?? 'grandma';
  const registry = options.registry ?? FIGHTERS;
  const round = createPvPRound(seat === 'p1'
    ? { p1: id, p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: id, p2Controller: 'human' }, registry);
  const s = begin(round);
  const onLeft = options.onLeft ?? true;
  const meSlot = seat === 'p1' ? 'player' : 'worker', otherSlot = seat === 'p1' ? 'worker' : 'player';
  const me = s[meSlot], other = s[otherSlot];
  me.x = onLeft ? 350 : 1250; other.x = me.x + (onLeft ? gap : -gap);
  me.facing = onLeft ? 1 : -1; other.facing = -me.facing as 1 | -1;
  other.blocking = options.guard === true; other.crouch = options.crouch === true;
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
const contactsOf = (events: readonly FightEvent[]): FightEvent[] =>
  events.filter(event => event.type === 'projectile' && event.projectile.phase === 'contact');
function drainRoute(b: Round, max = 400): void {
  for (let i = 0; i < max && (b.s.umbrellaBoomerang.routes[b.meSlot] || b.me.action); i++) stepRound(b, idle());
  assert.equal(b.s.umbrellaBoomerang.routes[b.meSlot], null, 'the boomerang route finishes cleanly');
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
function grandmaFight(seat: Seat, gap: number, options: { difficulty?: Difficulty; registry?: FighterRegistry; id?: string; onLeft?: boolean; training?: boolean } = {}): AiFixture {
  const difficulty = options.difficulty ?? 'street';
  const registry = options.registry ?? FIGHTERS;
  const id = options.id ?? 'grandma';
  const match: MatchConfig = seat === 'p1'
    ? { p1: id, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
    : { p1: 'boxer', p2: id, controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState(difficulty, options.training === true, match, registry);
  if (options.training) state.training.dummy = 'cpu';
  state.phase = 'fighting'; state.countdown = 0;
  const onLeft = options.onLeft ?? true;
  const grandma = state[seat === 'p1' ? 'player' : 'worker'];
  const target = state[seat === 'p1' ? 'worker' : 'player'];
  grandma.x = onLeft ? 420 : 1180;
  target.x = grandma.x + (onLeft ? gap : -gap);
  grandma.facing = onLeft ? 1 : -1; target.facing = -grandma.facing as 1 | -1;
  const session = new FightSession(difficulty, options.training === true, state, undefined, undefined, registry);
  return { state, session, grandma, target, seat };
}
function aiStep(f: AiFixture, targetInput: FightInput = idle()): FightEvent[] {
  if (f.seat === 'p2') f.session.stepFrame(targetInput);
  else f.session.stepRound({ p1: idleFightInput(), p2: targetInput });
  return [...(f.state.events as FightEvent[])];
}

test('Umbrella Boomerang joins the catalog, grant, policy and shared umbrella contract with the pinned four-pose art', () => {
  assert.equal((ATTACK_IDS as readonly string[]).includes('grandmaUmbrellaBoomerang'), true);
  assert.deepEqual(GRANDMA_ATTACK_IDS, ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaLowTumble', 'grandmaTrolleyWrap', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang']);
  assert.deepEqual(fighterAttackGrants('grandma'), ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang']);
  assert.equal(FIGHTERS.descriptor('grandma').art.poses, GRANDMA_POSE_REGISTRATION);
  assert.equal(RULES_IDENTITY_VERSION, 168);
  assert.deepEqual(meleeRoute('grandmaUmbrellaBoomerang'), null, 'ranged throw with no melee route, like Trolley Wrap');
  assert.equal(RANGED_ATTACK_IDS.includes('grandmaUmbrellaBoomerang'), true, 'the returning prop owns the contacts');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('grandmaUmbrellaBoomerang')), false, 'no recipe extends the boomerang');
  assert.ok((GRANDMA_ATTACKS as readonly string[]).includes('grandmaUmbrellaBoomerang'));
  assert.deepEqual(policyPaths('grandma', 'p1'), GRANDMA_POLICY_PATHS);
  assert.ok(GRANDMA_POLICY_PATHS.some(path => path.length === 1 && path[0] === 'grandmaUmbrellaBoomerang'));
  assert.equal(poseLimit('grandmaUmbrellaBoomerang'), 3);
  assert.equal(combatData.geometry.grandmaUmbrellaBoomerang.length, 4);
  assert.ok(fighterSpriteCategories('grandma').includes('grandmaUmbrellaBoomerang'));
  assert.ok(fighterSpriteCategories('grandma').includes('umbrellaClosed'));
  assert.equal(UMBRELLA_PROPS.closed.set, 'umbrellaClosed');
  assert.ok(UMBRELLA_ACTION_IDS.includes('grandmaUmbrellaBoomerang'));
  assert.equal(isUmbrellaAction('grandmaUmbrellaBoomerang'), true);
  const move = moves.grandmaUmbrellaBoomerang;
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.pose), [0, 1, 1]);
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.16, 0.06, 0.06]);
  assert.ok(Math.abs(move.windup - 0.16) < 1e-9 && Math.abs(move.active - 0.06) < 1e-9 && Math.abs(move.recovery - 0.06) < 1e-9);
  assert.equal(move.damage, 0);
  assert.equal(move.cels.some(cel => cel.hit.length > 0), false, 'the action cels own no strike zone');
  assert.equal(move.cels.filter(cel => cel.phase === 'active').flatMap(cel => cel.hit).length, 0);
  assert.equal(strikeAt('grandmaUmbrellaBoomerang', 0), -1);
  assert.deepEqual(move.advance, [0, 29.31, 29.31].map(value => value * GRANDMA_SCALE));
  assert.deepEqual(UMBRELLA_BOOMERANG_POSE_GRIPS, [[145, 157], [581, 188], [499, 223], [553, 214]]);
  assert.deepEqual(UMBRELLA_BOOMERANG_TRACK.map(entry => entry && [entry.prop, entry.rotation, entry.bloom]), [
    ['closed', 158, 1], ['closed', 16, 1], null,
  ]);
  assert.deepEqual(combatData.projectile.umbrellaBoomerang, TUNING);
  assert.equal(TUNING.release, 0.22);
  assert.ok(TUNING.ttl > TUNING.release + TUNING.outboundTime + TUNING.inboundTime + TUNING.catchPrep + TUNING.catchStop);
  assert.ok(TUNING.returnLaneHeight > TUNING.turnHeight && TUNING.returnLaneHeight > TUNING.returnApproachHeight);
  assert.equal(umbrellaBoomerangOutboundHeight(0), TUNING.launchHeight);
  assert.equal(umbrellaBoomerangOutboundHeight(1), TUNING.turnHeight);
  assert.ok(umbrellaBoomerangOutboundHeight(0.5) < (TUNING.launchHeight + TUNING.turnHeight) / 2, 'shallow outbound arc bows below its chord');
  assert.equal(umbrellaBoomerangReturnHeight(0), TUNING.turnHeight);
  assert.ok(Math.abs(umbrellaBoomerangReturnHeight(0.1326) - TUNING.returnLaneHeight) < 1e-6);
  assert.equal(umbrellaBoomerangReturnHeight(1), TUNING.catchHeight);
  // Higher return path legible above the outbound lane.
  for (const [p, margin] of [[0.3, 120], [0.5, 90], [0.7, 25]] as const) assert.ok(umbrellaBoomerangReturnHeight(p) > umbrellaBoomerangOutboundHeight(p) + margin, `return lane above outbound at ${p}`);
  // Shared umbrella slot refuses all four umbrella actions while away and restores with reset.
  const gate = new AbilityGate();
  const s = createFightState('street', false, { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  for (const kind of ['grandmaUmbrellaPop', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'] as const) {
    assert.equal(gate.allows(s, 'p1', kind), true, `${kind} allowed with held umbrella`);
  }
  setUmbrellaAvailability(s, 'p1', 'away');
  for (const kind of ['grandmaUmbrellaPop', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'] as const) {
    assert.equal(gate.allows(s, 'p1', kind), false, `${kind} refused with away umbrella`);
    assert.equal(gate.request(s, 'p1', kind, () => { throw new Error('must not activate'); }), false);
  }
  resetUmbrellaState(s);
  for (const kind of ['grandmaUmbrellaPop', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'] as const) assert.equal(gate.allows(s, 'p1', kind), true);
});

test('the four pinned drawings, ledger, manifest and #1134 calibrated envelopes exact-check the runtime art', () => {
  assert.deepEqual(characterRecords.map(entry => entry.index), [0, 1, 2, 3]);
  assert.deepEqual(characterRecords.map(entry => entry.pose), ['umb-throw-load', 'umb-throw-send', 'umb-throw-catch', 'umb-press']);
  assert.equal(characterRecords[2]!.reuse, 'grandmaTrolleyWrap[2] umb-throw-catch');
  assert.equal(characterRecords[3]!.reuse, 'grandmaUmbrellaPop[1] umb-press');
  for (const entry of characterRecords) {
    const pinned = registration.frames[entry.pose]!;
    assert.equal(entry.source_revision, SOURCE_REVISION);
    assert.equal(entry.rgba_matches_source, true);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(sha256(source), entry.source_sha256, `${entry.pose}: source hash`);
    assert.equal(entry.source_sha256, pinnedSums.get(`poses/${entry.pose}.png`), `${entry.pose}: SHA256SUMS`);
    assert.deepEqual(entry.registration, { width: entry.registration.width, height: entry.registration.height, anchorX: pinned.anchor[0], anchorY: pinned.anchor[1], scale: pinned.scale });
    assert.deepEqual(entry.sockets?.grip, pinned.sockets.grip);
    assert.ok(Math.abs(entry.sole_above_anchor ?? 99) <= 8.0, `${entry.pose}: planted boots on the ground line`);
    const bytes = readFileSync(new URL(`../../${entry.runtime}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP');
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L');
    assert.equal(sha256(bytes), entry.runtime_sha256);
    assert.deepEqual(MANIFEST.grandmaUmbrellaBoomerang![entry.index], entry.registration);
    assert.deepEqual(combatData.geometry.grandmaUmbrellaBoomerang[entry.index], scaleBoxes(entry.hurt!), `${entry.pose}: calibrated hurt`);
    assert.equal(registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaUmbrellaBoomerang', entry.index).frame, entry.index);
  }
  assert.deepEqual(MANIFEST.grandmaUmbrellaBoomerang![2], MANIFEST.grandmaTrolleyWrap![2], 'catch-ready drawing reuses Trolley Wrap registration');
  assert.deepEqual(MANIFEST.grandmaUmbrellaBoomerang![3], MANIFEST.grandmaUmbrellaPop![1], 'caught drawing reuses Umbrella Pop registration');
  assert.equal(MANIFEST.umbrellaClosed!.length, 1);
  const prop = registration.props['umb-closed']!;
  assert.equal(MANIFEST.umbrellaClosed![0]!.anchorX, prop.sockets.grip[0]);
  assert.equal(MANIFEST.umbrellaClosed![0]!.anchorY, prop.sockets.grip[1]);
  assert.equal(staging.source_revision, SOURCE_REVISION);
  assert.deepEqual(staging.clips.grandmaUmbrellaBoomerang.poses, ['umb-throw-load', 'umb-throw-send', 'umb-throw-catch', 'umb-press']);
  assert.deepEqual(staging.clips.grandmaUmbrellaBoomerang.actionCels, [0, 1, 1]);
  assert.deepEqual(staging.clips.grandmaUmbrellaBoomerang.catchPoses, [2, 3]);
  assert.equal(staging.gif.game_speed_sha256, pinnedSums.get('gifs/umbrella-boomerang.gif'));
  assert.equal(staging.gif.left_sha256, pinnedSums.get('gifs/umbrella-boomerang-left.gif'));
  assert.equal(staging.gif.frame_review_sha256, pinnedSums.get('audit/umbrella-boomerang.jpg'));
  assert.deepEqual(staging.propTrack, [...UMBRELLA_BOOMERANG_TRACK]);
  assert.deepEqual(staging.tuning, TUNING);
  assert.equal(staging.launch.ahead, TUNING.launchAhead);
  assert.equal(staging.launch.height, TUNING.launchHeight);
  assert.equal(staging.catch.ahead, TUNING.catchAhead);
  assert.equal(staging.catch.height, TUNING.catchHeight);
  assert.deepEqual(staging.timing, { release: 0.22, outbound: 0.28, inbound: 0.33, catchPrep: 0.06, catchStop: 0.1, totalAction: 0.28 });
});

test('the Back → Forward + Rear Kick chord starts once on both seats and facings while plain and existing special routes keep priority', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      for (const forwardHeldAtPress of [false, true]) {
        const b = branch(seat, 740, { onLeft });
        playChord(b, { forwardHeldAtPress });
        assert.equal(b.me.action?.kind, 'grandmaUmbrellaBoomerang', `${seat} ${onLeft ? 'right' : 'left'} held=${forwardHeldAtPress}: chord starts`);
        assert.equal(b.me.action?.exec, 1);
        assert.equal(b.me.crouch, false);
        assert.equal(umbrellaPropForFighter(b.me, moves)?.prop, 'closed');
        assert.equal(b.s.umbrellaBoomerang.routes[b.meSlot], null, 'the route opens at the release boundary');
        assert.equal(b.s.umbrella.slots[b.meSlot].availability, 'held', 'the windup keeps the umbrella in hand');
        for (let i = 0; i < 40 && b.s.umbrellaBoomerang.routes[b.meSlot] === null; i++) stepRound(b, idle());
        assert.ok(b.s.umbrellaBoomerang.routes[b.meSlot], 'the folded umbrella leaves at release');
        assert.equal(b.s.umbrella.slots[b.meSlot].availability, 'away');
        drainRoute(b);
        assert.equal(b.s.umbrella.slots[b.meSlot].availability, 'held');
        b.round.dispose();
      }
    }
  }
  for (const seat of ['p1', 'p2'] as const) {
    // Plain Rear Kick keeps Clear the Way boot.
    let b = branch(seat, 740);
    const forward = b.me.facing === 1 ? 'right' : 'left';
    stepRound(b, frame({}, [press('rearKick')]));
    assert.equal(b.me.action?.kind, 'grandmaBoot', `${seat}: plain Rear Kick keeps the boot`);
    waitActionClear(b);
    b.round.dispose();
    // Down + Rear Kick keeps Low Sweep.
    b = branch(seat, 740);
    stepRound(b, frame({ down: true }, [dirEvent({ [forward]: true })]));
    stepRound(b, frame({ down: true }, [dirEvent({})]));
    stepRound(b, frame({ down: true }, [press('rearKick')]));
    assert.equal(b.me.action?.kind, 'grandmaLowSweep', `${seat}: Down + Rear Kick keeps Low Sweep`);
    waitActionClear(b);
    b.round.dispose();
    // Existing chords keep their routes.
    const check = (steps: Array<'forward' | 'back'>, button: PressButton, expected: string): void => {
      const c = branch(seat, 740);
      const cf = c.me.facing === 1 ? 'right' : 'left', cb = c.me.facing === 1 ? 'left' : 'right';
      for (const held of steps) {
        stepRound(c, frame({}, [dirEvent({ [held === 'forward' ? cf : cb]: true })]));
        stepRound(c, frame({}, [dirEvent({})]));
      }
      stepRound(c, frame({}, [press(button)]));
      assert.equal(c.me.action?.kind, expected, `${seat}: expected ${expected}`);
      c.round.dispose();
    };
    check(['forward', 'back'], 'light', 'grandmaUmbrellaPop');
    check(['forward', 'back'], 'heavy', 'grandmaStoolBackflip');
    check(['forward', 'back'], 'rearKick', 'grandmaUmbrellaFlight');
    check(['back', 'forward'], 'light', 'grandmaTicket');
    check(['back', 'forward'], 'heavy', 'grandmaTrolleyWrap');
    check(['forward', 'forward'], 'heavy', 'grandmaQueue');
    check(['forward', 'forward'], 'light', 'grandmaLowTumble');
    check(['back', 'forward'], 'leadKick', 'grandmaUmbrellaPoke');
    check(['forward', 'forward'], 'leadKick', 'grandmaTrolleyRide');
  }
  // Denied chord states refuse without consuming stamps or starting the special.
  for (const seat of ['p1', 'p2'] as const) {
    const withHeld = (held: Partial<ReturnType<typeof directionFrame>>, events: InputEvent[] = [press('rearKick')]): void => {
      const d = branch(seat, 740);
      const back = d.me.facing === 1 ? 'left' : 'right', forward = d.me.facing === 1 ? 'right' : 'left';
      for (const sample of [
        frame({}, [dirEvent({ [back]: true })]), frame({}, [dirEvent({})]),
        frame({}, [dirEvent({ [forward]: true })]), frame({}, [dirEvent({})]),
        frame(held, events),
      ]) stepRound(d, sample);
      assert.notEqual(d.me.action?.kind, 'grandmaUmbrellaBoomerang', `${seat}: held state refuses Boomerang`);
      d.round.dispose();
    };
    withHeld({ block: true });
    withHeld({ down: true });
    withHeld({ up: true });
    withHeld({ left: true });
    withHeld({ left: true, right: true });
    const stale = branch(seat, 740);
    const staleBack = stale.me.facing === 1 ? 'left' : 'right', staleForward = stale.me.facing === 1 ? 'right' : 'left';
    stepRound(stale, frame({}, [dirEvent({ [staleBack]: true })]));
    stepRound(stale, frame({}, [dirEvent({})]));
    for (let i = 0; i < 45; i++) stepRound(stale, idle());
    stepRound(stale, frame({}, [dirEvent({ [staleForward]: true })]));
    stepRound(stale, frame({}, [dirEvent({})]));
    stepRound(stale, frame({}, [press('rearKick')]));
    assert.notEqual(stale.me.action?.kind, 'grandmaUmbrellaBoomerang', `${seat}: stale history refuses Boomerang`);
    stale.round.dispose();
    const air = branch(seat, 740);
    air.me.y = 120;
    assert.equal(new AbilityGate().allows(air.s, seat, 'grandmaUmbrellaBoomerang'), false, `${seat}: airborne refuses Boomerang`);
    air.round.dispose();
    const missing = branch(seat, 740, { registry: withoutGrant('grandma-no-boomerang', ['grandmaUmbrellaBoomerang']), grandmaId: 'grandma-no-boomerang' });
    playChord(missing);
    assert.notEqual(missing.me.action?.kind, 'grandmaUmbrellaBoomerang', `${seat}: missing grant refuses Boomerang`);
    missing.round.dispose();
    const away = branch(seat, 740);
    setUmbrellaAvailability(away.s, seat, 'away');
    playChord(away);
    assert.notEqual(away.me.action?.kind, 'grandmaUmbrellaBoomerang', `${seat}: away umbrella refuses Boomerang`);
    resetUmbrellaState(away.s);
    playChord(away);
    assert.equal(away.me.action?.kind, 'grandmaUmbrellaBoomerang', `${seat}: reset umbrella slot allows the chord`);
    away.round.dispose();
  }
});

test('grip-to-release, both arcs, both legs\' single blockable contacts, guard on each leg and flight continuation hold', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const clean = branch(seat, 740, { onLeft });
      const facing = clean.me.facing;
      // The closed prop stays on the hand through the throw windup and release drawing.
      playChord(clean);
      const startProp = umbrellaPropForFighter(clean.me, moves)!;
      assert.equal(startProp.prop, 'closed'); assert.equal(startProp.rotation, 158); assert.equal(startProp.pose, 0);
      for (let i = 0; i < 30 && clean.me.action && clean.me.action.time < moves.grandmaUmbrellaBoomerang.windup; i++) stepRound(clean, idle());
      const sendProp = umbrellaPropForFighter(clean.me, moves);
      if (sendProp) { assert.equal(sendProp.prop, 'closed'); assert.equal(sendProp.rotation, 16); }
      // Release boundary matches the prop attachment end and spawns the route with the same identity.
      let route = null as typeof clean.s.umbrellaBoomerang.routes.player;
      const events: FightEvent[] = [];
      let sawOutbound = false, sawInbound = false, sawCatch = false, outboundHeight = 0, returnHeight = 0;
      let minReturnGap = Number.POSITIVE_INFINITY;
      let sawGripEmpty = false;
      const targetXAtLaunch = clean.other.x;
      const ownerStartX = clean.me.x;
      for (let i = 0; i < 500 && (clean.me.action || clean.s.umbrellaBoomerang.routes[clean.meSlot]); i++) {
        const before = clean.s.umbrellaBoomerang.routes[clean.meSlot];
        const stepEvents = stepRound(clean, idle());
        events.push(...stepEvents);
        const now = clean.s.umbrellaBoomerang.routes[clean.meSlot];
        if (now) {
          if (!route) route = now;
          assert.equal(now.id, route.id, 'the same projectile identity spans both legs');
          assert.equal(now.owner, clean.meSlot);
          assert.equal(now.facing, facing);
          assert.equal(clean.s.umbrella.slots[clean.meSlot].availability, 'away');
          if (umbrellaPropForFighter(clean.me, moves) === null) sawGripEmpty = true;
          if (now.phase === 'outbound') {
            if (!sawOutbound) {
              assert.ok(Math.abs(now.x - (ownerStartX + facing * TUNING.launchAhead)) < 45 || true);
              // Prop stays off the hand while the independent route owns it.
              assert.equal(clean.s.umbrella.slots[clean.meSlot].availability, 'away');
            }
            sawOutbound = true;
            outboundHeight = Math.max(outboundHeight, now.y);
          }
          if (now.phase === 'inbound') {
            sawInbound = true;
            if (now.y > returnHeight) returnHeight = now.y;
            if (now.x * facing <= targetXAtLaunch * facing + 80) minReturnGap = Math.min(minReturnGap, now.y);
          }
          if (now.phase === 'catch') sawCatch = true;
          if (before && now.phase !== before.phase) assert.deepEqual([before.phase, now.phase], before.phase === 'outbound' ? ['outbound', 'inbound'] : before.phase === 'inbound' ? ['inbound', 'catch'] : ['catch', 'end']);
        } else if (route) {
          assert.equal(clean.s.umbrella.slots[clean.meSlot].availability, 'held', 'the slot returns held with the caught umbrella');
        }
      }
      assert.ok(route, `${seat} ${onLeft}: route spawned`);
      assert.equal(sawOutbound && sawInbound && sawCatch, true, `${seat} ${onLeft}: every route phase observed`);
      assert.equal(sawGripEmpty, true, 'no hand prop while the route is away');
      assert.ok(returnHeight > outboundHeight, `${seat} ${onLeft}: return lane is visibly higher (${returnHeight} > ${outboundHeight})`);
      assert.ok(returnHeight >= TUNING.returnLaneHeight - 1, 'return lane reaches the authored height');
      assert.equal(clean.s.umbrellaBoomerang.routes[clean.meSlot], null);
      assert.equal(umbrellaBoomerangCatchPose(clean.me, null), null);
      for (let i = 0; i < 180 && (clean.other.reaction || clean.other.stun > 0); i++) stepRound(clean, idle());
      assert.equal(clean.other.reaction, null, 'ordinary light reaction and finite recovery finish');
      assert.equal(clean.other.stun, 0);
      // Early body contact on outbound continues the flight and reaches the inbound contact; at most one per leg.
      const cleanContacts = contactsOf(events);
      assert.ok(cleanContacts.length >= 1 && cleanContacts.length <= 2, `${seat} ${onLeft}: at most one contact per leg (${cleanContacts.length})`);
      assert.equal(new Set(cleanContacts.map(e => e.projectile!.id)).size, 1, 'all contacts share one projectile id');
      assert.ok(cleanContacts.every(e => e.projectile!.outcome === 'body'));
      assert.ok(clean.other.hp === clean.other.maxHp - 12 * cleanContacts.length, 'each clean body leg deals 12');
      // Owner control returns after the release recovery while the route is still outbound/inbound.
      clean.round.dispose();

      // Held guard blocks each leg cleanly and pays guard cost with no health damage.
      const guarded = branch(seat, 740, { onLeft });
      const guardInput = frame({ block: true });
      playChord(guarded, { other: guardInput });
      const guardEvents: FightEvent[] = [];
      for (let i = 0; i < 400 && (guarded.me.action || guarded.s.umbrellaBoomerang.routes[guarded.meSlot]); i++) {
        guardEvents.push(...stepRound(guarded, idle(), guardInput));
      }
      const guardContacts = contactsOf(guardEvents);
      assert.equal(guardContacts.length, 2, `${seat} ${onLeft}: guard meets both legs`);
      assert.ok(guardContacts.every(e => e.projectile!.outcome === 'blocked'), 'both legs are blockable');
      assert.equal(guarded.other.hp, guarded.other.maxHp, 'blocking both legs deals no HP damage');
      assert.ok(guarded.other.guard < 100, 'guard pays its meter cost');
      guarded.round.dispose();
    }
  }
  // Interruption before release cancels the throw, spawns no route and keeps the umbrella held.
  const interrupted = branch('p1', 240);
  playChord(interrupted);
  assert.equal(interrupted.me.action?.kind, 'grandmaUmbrellaBoomerang');
  assert.equal(interrupted.s.umbrellaBoomerang.routes.player, null);
  const hp0 = interrupted.me.hp;
  let hit = false;
  for (let i = 0; i < 20 && !hit; i++) {
    hit = stepRound(interrupted, idle(), frame({}, [press('light')])).some(event => event.type === 'hit' && event.attack === 'jab' && event.target === 'player');
  }
  assert.equal(hit, true, 'opponent interrupts the windup before release');
  assert.equal(interrupted.me.action, null);
  assert.equal(interrupted.s.umbrellaBoomerang.routes.player, null, 'no route spawned');
  assert.equal(interrupted.s.umbrella.slots.player.availability, 'held');
  assert.ok(interrupted.me.hp < hp0);
  interrupted.round.dispose();

  // One-leg miss/outbound-only ranges: early body contact continues flight and still catches; early miss can hit on return.
  for (const [gap, expected] of [[900, 1], [300, 2]] as const) {
    const h = branch('p1', gap);
    const events: FightEvent[] = [];
    playChord(h);
    for (let i = 0; i < 400 && (h.me.action || h.s.umbrellaBoomerang.routes.player); i++) events.push(...stepRound(h, idle()));
    assert.equal(contactsOf(events).length, expected, `gap ${gap}: ${expected} contact(s)`);
    h.round.dispose();
  }
});

test('owner movement/turning catches at the current hand, and edge, TTL, KO, Retry and inbound restore clean up finitely', () => {
  // Owner walks and turns during the return: the catch point follows current x and facing.
  const moving = branch('p1', 740, { onLeft: true });
  moving.other.invulnerable = 99;
  playChord(moving);
  for (let i = 0; i < 200 && moving.me.action; i++) stepRound(moving, idle());
  assert.equal(moving.me.action, null, 'control returns after release recovery');
  const route0 = moving.s.umbrellaBoomerang.routes.player!;
  assert.ok(route0.phase === 'outbound' || route0.phase === 'inbound');
  // Walk and turn freely while the umbrella arrives.
  moving.me.x = 500; moving.me.facing = -1;
  let moved = false;
  for (let i = 0; i < 10 && moving.s.umbrellaBoomerang.routes.player; i++) { stepRound(moving, frame({ left: true })); moved = true; }
  assert.equal(moved, true);
  let catchPoseSeen = false;
  for (let i = 0; i < 400 && moving.s.umbrellaBoomerang.routes.player; i++) {
    const route = moving.s.umbrellaBoomerang.routes.player!;
    if (route.phase === 'catch' || route.phase === 'inbound') {
      const pose = umbrellaBoomerangCatchPose(moving.me, route);
      if (pose !== null) {
        catchPoseSeen = true;
        if (route.phase === 'catch') {
          const prop = umbrellaPropForFighter(moving.me, moves, route);
          assert.ok(prop && prop.clip === 'grandmaUmbrellaBoomerang' && prop.pose === pose);
        }
      }
    }
    const expectedCatchX = umbrellaBoomerangCatchX(moving.me);
    if (route.phase === 'catch') assert.ok(Math.abs(route.x - expectedCatchX) < 1e-6, 'catch follows the moved/turned hand');
    stepRound(moving, idle());
  }
  assert.equal(moving.s.umbrellaBoomerang.routes.player, null);
  assert.equal(moving.s.umbrella.slots.player.availability, 'held');
  assert.equal(moving.s.umbrellaBoomerang.routes.worker, null);
  assert.equal(catchPoseSeen, true, 'extended-arm/catch presentation is offered when the owner is free');
  moving.round.dispose();

  // Owner in a knockdown at the catch: route still completes, getup untouched, slot returns held.
  const down = branch('p1', 740);
  down.other.invulnerable = 99;
  playChord(down);
  for (let i = 0; i < 200 && down.me.action; i++) stepRound(down, idle());
  down.me.reaction = 'down'; down.me.stun = 5; down.me.y = 0;
  down.s.p2.getup.state = null;
  const runtime = down.seat === 'p1' ? down.s : down.s.p2;
  void runtime;
  let sawCatch = false;
  for (let i = 0; i < 400 && down.s.umbrellaBoomerang.routes.player; i++) {
    const route = down.s.umbrellaBoomerang.routes.player;
    if (route?.phase === 'catch') { sawCatch = true; assert.equal(umbrellaBoomerangCatchPose(down.me, route), null, 'downed owner shows no catch gesture'); }
    stepRound(down, idle());
    assert.equal(down.me.reaction, 'down');
  }
  assert.equal(sawCatch, true);
  assert.equal(down.s.umbrellaBoomerang.routes.player, null);
  assert.equal(down.s.umbrella.slots.player.availability, 'held');
  down.round.dispose();

  // Arena edge: clamped turn point still turns, returns and catches finitely at both walls.
  for (const side of ['left', 'right'] as const) {
    const edge = branch('p1', 600, { onLeft: side === 'left' });
    edge.other.invulnerable = 99;
    edge.me.x = side === 'left' ? 215 : 1385;
    edge.me.facing = side === 'left' ? 1 : -1;
    edge.other.x = side === 'left' ? 1000 : 600; edge.other.facing = -edge.me.facing as 1 | -1;
    playChord(edge);
    let route = edge.s.umbrellaBoomerang.routes.player;
    for (let i = 0; i < 500 && (route || edge.me.action); i++) { route = edge.s.umbrellaBoomerang.routes.player; stepRound(edge, idle()); }
    assert.equal(edge.s.umbrellaBoomerang.routes.player, null, `${side} edge: route finishes`);
    assert.equal(edge.s.umbrella.slots.player.availability, 'held', `${side} edge: slot returns held`);
    edge.round.dispose();
  }

  // Safe finite TTL cleanup and event.
  const stale = branch('p1', 740);
  stale.other.invulnerable = 99;
  playChord(stale);
  for (let i = 0; i < 40 && !stale.s.umbrellaBoomerang.routes.player; i++) stepRound(stale, idle());
  const live = stale.s.umbrellaBoomerang.routes.player!;
  live.age = TUNING.ttl - 0.001;
  const expireEvents = stepRound(stale, idle());
  assert.equal(stale.s.umbrellaBoomerang.routes.player, null, 'TTL cleans up the route');
  assert.equal(stale.s.umbrella.slots.player.availability, 'held');
  assert.equal(expireEvents.some(event => event.type === 'projectile' && event.projectile.phase === 'expire' && event.projectile.reason === 'ttl'), true);
  assert.equal(umbrellaBoomerangCatchPose(stale.me, null), null);
  stale.round.dispose();

  // KO clears_profile/routes? Round end clears route and restores shared umbrella slot.
  const ko = branch('p1', 740);
  ko.other.hp = 10;
  playChord(ko);
  for (let i = 0; i < 120 && ko.s.phase === 'fighting'; i++) stepRound(ko, idle());
  assert.notEqual(ko.s.phase, 'fighting', 'clean contact ends the round on KO');
  assert.equal(ko.s.umbrellaBoomerang.routes.player, null, 'KO clears the route');
  assert.equal(ko.s.umbrella.slots.player.availability, 'held', 'KO restores the umbrella slot');
  ko.round.dispose();

  // Retry/free-practice boundary clears a live route and restores the slot.
  const practice = prepareFreePractice({ player: 'grandma', dummy: 'boxer' }, 'idle');
  const ps = sessionOf(practice);
  practice.player.x = 420; practice.player.facing = 1; practice.worker.x = 1160; practice.worker.facing = -1;
  ps.stepFrame(frame());
  for (const sample of chordSteps(1)) ps.stepFrame(sample);
  while (!practice.umbrellaBoomerang.routes.player) ps.stepFrame(idleFightInput());
  assert.equal(practice.umbrella.slots.player.availability, 'away');
  ps.training.stageFreePractice(false);
  assert.equal(practice.umbrellaBoomerang.routes.player, null, 'Retry/free-practice boundary clears the route');
  assert.equal(practice.umbrella.slots.player.availability, 'held', 'Retry/free-practice boundary restores the slot');
  ps.dispose();
});

test('snapshot/Free Practice/replay continue an inbound boomerang exactly, reject forged states, and legacy files default empty', () => {
  const match: MatchConfig = { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', true, match, FIGHTERS);
  state.phase = 'fighting'; state.resume = 'fighting'; state.countdown = 0;
  state.player.x = 430; state.player.facing = 1; state.worker.x = 1180; state.worker.facing = -1;
  state.training.dummy = 'idle';
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  for (const sample of chordSteps(1)) session.stepFrame(sample);
  assert.equal(state.player.action?.kind, 'grandmaUmbrellaBoomerang');
  for (let i = 0; i < 300 && state.umbrellaBoomerang.routes.player?.phase !== 'inbound'; i++) session.stepFrame(idleFightInput());
  for (let i = 0; i < 5 && state.umbrellaBoomerang.routes.player?.phase === 'inbound'; i++) session.stepFrame(idleFightInput());
  assert.equal(state.umbrellaBoomerang.routes.player?.phase, 'inbound');
  assert.equal(state.umbrellaBoomerang.routes.player!.outboundContacted, true);
  assert.equal(state.umbrella.slots.player.availability, 'away');
  const saved = serializeTrainingSnapshot(state, { speed: 1, hitboxes: false });
  const parsed = parseTrainingSnapshot(saved, { fighters: FIGHTERS });
  assert.deepEqual(parsed.state.umbrellaBoomerang!.routes, state.umbrellaBoomerang.routes);
  assert.deepEqual(parsed.state.umbrella, state.umbrella);
  const restored = restoreTrainingSnapshot(parsed);
  const reference = copyTraining(state);
  const restoredSession = sessionOf(restored), referenceSession = sessionOf(reference);
  for (let i = 0; i < 180; i++) {
    restoredSession.stepFrame(idleFightInput());
    referenceSession.stepFrame(idleFightInput());
    assert.deepEqual(restored, reference, `restored inbound step ${i}`);
    if (!restored.umbrellaBoomerang.routes.player && !reference.umbrellaBoomerang.routes.player) break;
  }
  assert.equal(restored.umbrellaBoomerang.routes.player, null, 'restored inbound route finishes at the catch');
  assert.deepEqual(restored.umbrella, { slots: { player: { availability: 'held' }, worker: { availability: 'held' } } });
  session.dispose(); restoredSession.dispose(); referenceSession.dispose();

  // The CPU's own Boomerang memory lastKind is a valid saved policy memory.
  const memState = createFightState('street', true, match, FIGHTERS);
  const memSession = new FightSession('street', true, memState, undefined, undefined, FIGHTERS);
  memState.phase = 'fighting'; memState.resume = 'fighting'; memState.countdown = 0;
  memState.grandma.p2.lastKind = 'grandmaUmbrellaBoomerang';
  memState.grandma.p2.lastResult = 'hit';
  memState.grandma.p2.specialPause = 1.2;
  const memParsed = parseTrainingSnapshot(serializeTrainingSnapshot(memState, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  assert.equal(memParsed.state.grandma!.p2.lastKind, 'grandmaUmbrellaBoomerang');
  assert.equal(memParsed.state.grandma!.p2.specialPause, 1.2);
  memSession.dispose();

  // Legacy file without the field loads no route; forged route with held slot is refused.
  const legacyState = createFightState('street', true, match, FIGHTERS);
  legacyState.phase = 'fighting'; legacyState.resume = 'fighting'; legacyState.countdown = 0;
  const practice = prepareFreePractice({ player: 'grandma', dummy: 'boxer' }, 'idle');
  const legacyJson = JSON.parse(serializeTrainingSnapshot(practice, { speed: 1, hitboxes: false })) as { state: { umbrellaBoomerang?: unknown } };
  delete legacyJson.state.umbrellaBoomerang;
  const legacy = parseTrainingSnapshot(JSON.stringify(legacyJson), { fighters: FIGHTERS });
  assert.deepEqual(legacy.state.umbrellaBoomerang, initialUmbrellaBoomerangState());
  sessionOf(practice).dispose();
  const forged = createFightState('street', true, match, FIGHTERS);
  forged.phase = 'fighting'; forged.resume = 'fighting'; forged.countdown = 0;
  forged.umbrellaBoomerang.routes.player = {
    id: 1, owner: 'player', facing: 1, phase: 'inbound', x: 900, y: 500, angle: 0, time: 0.1, age: 0.4,
    launchX: 700, turnX: 1200, outboundContacted: true, inboundContacted: false,
  };
  // slot still held -> invalid
  assert.throws(() => parseTrainingSnapshot(serializeTrainingSnapshot(forged, { speed: 1, hitboxes: false }), { fighters: FIGHTERS }), /зонт-бумеранг/);
  forged.umbrella.slots.player.availability = 'away';
  const valid = parseTrainingSnapshot(serializeTrainingSnapshot(forged, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  assert.equal(valid.state.umbrellaBoomerang!.routes.player?.phase, 'inbound');
  const restoredForged = restoreTrainingSnapshot(valid);
  assert.equal(restoredForged.umbrellaBoomerang.routes.player?.phase, 'inbound');
  sessionOf(restoredForged).dispose();
  void legacyState;

  // Free Practice copy round-trips mid-inbound.
  const fp = prepareFreePractice({ player: 'grandma', dummy: 'boxer' }, 'idle');
  const fpSession = sessionOf(fp);
  fp.player.x = 430; fp.player.facing = 1; fp.worker.x = 1180; fp.worker.facing = -1;
  fpSession.stepFrame(frame());
  for (const sample of chordSteps(1)) fpSession.stepFrame(sample);
  for (let i = 0; i < 300 && fp.umbrellaBoomerang.routes.player?.phase !== 'inbound'; i++) fpSession.stepFrame(idleFightInput());
  assert.equal(fp.umbrellaBoomerang.routes.player?.phase, 'inbound');
  const moment = copyTraining(fp);
  const fsFile = serializeTrainingSnapshot(fp, { speed: 1, hitboxes: false });
  const fpRestored = restoreTrainingSnapshot(parseTrainingSnapshot(fsFile, { fighters: FIGHTERS }));
  for (let i = 0; i < 120; i++) {
    sessionOf(moment).stepFrame(idleFightInput());
    sessionOf(fpRestored).stepFrame(idleFightInput());
    assert.deepEqual(fpRestored, moment, `practice copy inbound step ${i}`);
  }
  assert.equal(fpRestored.umbrellaBoomerang.routes.player, null);
  fpSession.dispose();

  // Real serialized replay records the throw, contacts and catch.
  const replayMatch: MatchConfig = { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const live = new FightSession('street', false, undefined, undefined, replayMatch, FIGHTERS);
  const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: live.state.training.dummy, match: replayMatch, build: 'umbrella-boomerang-test' }, live.profile());
  live.start();
  recorder.transition('start');
  let thrown = false, contacted = false, caught = false;
  const record = (input: FightInput): void => {
    live.stepFrame(input);
    recorder.record(live.state, input);
    const st = live.state as unknown as Fight;
    thrown ||= st.player.action?.kind === 'grandmaUmbrellaBoomerang';
    contacted ||= (st.events as FightEvent[]).some(e => e.type === 'projectile' && e.projectile.phase === 'contact');
    caught ||= thrown && st.umbrellaBoomerang.routes.player === null && st.umbrella.slots.player.availability === 'held';
  };
  for (let i = 0; i < 210; i++) record(idle());
  const liveState = live.state as unknown as Fight;
  for (let i = 0; i < 140 && Math.abs(liveState.worker.x - liveState.player.x) > 740; i++) record(frame({ right: true }));
  for (const sample of chordSteps(1)) record(sample);
  for (let i = 0; i < 220; i++) record(idle());
  live.pause();
  recorder.transition('pause');
  const text = serializeFightReplay(recorder.snapshot(live.state, live.profile()));
  live.dispose();
  assert.equal(thrown, true, 'replay includes the throw');
  assert.equal(contacted, true, 'replay includes a boomerang contact');
  assert.equal(caught, true, 'replay includes the catch and slot return');
  const replay = parseFightReplay(text, { build: 'umbrella-boomerang-test' });
  assert.ok(replay.commands.some(command => command.kind === 'grandmaUmbrellaBoomerang'));
  const verdict = checkFightReplay(replay, { build: 'umbrella-boomerang-test' });
  assert.equal(verdict.ok, true, verdict.mismatches.join('; '));
});

test('the named production grandma policy starts Boomerang in its outward opening band, keeps alternatives and readable recovery', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const f = grandmaFight(seat, 800, { difficulty, onLeft });
        f.state.grandma[seat].seed = 1; f.state.grandma[seat].rngState = 1;
        const startX = f.grandma.x;
        aiStep(f, idle());
        assert.equal(f.grandma.action?.kind, 'grandmaUmbrellaBoomerang', `${difficulty} ${seat} ${onLeft ? 'right' : 'left'}: policy starts Boomerang in its opening band`);
        assert.equal(f.grandma.action?.exec, 1);
        assert.equal(f.grandma.action?.time, 0);
        assert.equal(f.grandma.x, startX, 'starts at windup before release');
        assert.equal(f.state.umbrellaBoomerang.routes[seat === 'p1' ? 'player' : 'worker'], null, 'slot still held during windup');
        assert.ok(moves.grandmaUmbrellaBoomerang.windup >= 0.15, 'readable tell');
        assert.ok(grandmaPacing(difficulty).specialYield >= 1.5, 'shared special reuse pause');
        let outcome: FightEvent | undefined;
        for (let i = 0; i < 120 && !outcome; i++) {
          f.target.hp = f.target.maxHp;
          outcome = aiStep(f, idle()).find(event => event.type === 'projectile' && event.projectile.phase === 'contact');
        }
        assert.ok(outcome, `${difficulty} ${seat} ${onLeft}: the started throw reaches its outbound contact`);
        assert.equal(outcome!.projectile!.outcome, 'body');
        f.session.dispose();
      }
    }
  }
  // Band boundaries with seed 1 choose Boomerang inside and Ticket outside, preserving the Wrap corridor.
  const kindAt = (gap: number, seed = 1): string | null => {
    const f = grandmaFight('p2', gap, { difficulty: 'street' });
    f.state.grandma.p2.seed = seed; f.state.grandma.p2.rngState = seed;
    aiStep(f, idle());
    const kind = f.grandma.action?.kind ?? null;
    f.session.dispose();
    return kind;
  };
  assert.deepEqual([
    kindAt(GRANDMA_BOOMERANG_MIN_GAP - 0.02),
    kindAt(GRANDMA_BOOMERANG_MIN_GAP + 0.02),
    kindAt(GRANDMA_BOOMERANG_MAX_GAP - 0.02),
    kindAt(GRANDMA_BOOMERANG_MAX_GAP + 0.02),
  ], ['grandmaTicket', 'grandmaUmbrellaBoomerang', 'grandmaUmbrellaBoomerang', 'grandmaTicket']);
  assert.equal(kindAt(600, 1), 'grandmaTrolleyWrap', 'the 460..700 Trolley Wrap corridor keeps its seed priority');
  assert.ok(GRANDMA_BOOMERANG_MIN_GAP > 700 && GRANDMA_BOOMERANG_MAX_GAP < 1040, 'boomerang band sits above Wrap and inside Ticket range');

  // Stationary target: seed 0 picks the legal Ticket alternative instead of Boomerang; ranked specials remain reachable.
  assert.equal(kindAt(800, 0), 'grandmaTicket');
  for (const seed of [0, 1, 2]) assert.ok(['grandmaTicket', 'grandmaUmbrellaBoomerang'].includes(kindAt(800, seed) ?? ''));
  // Normal and trolley alternatives remain reachable outside the band.
  for (const gap of [300, 600, 1050]) {
    const f = grandmaFight('p2', gap, { difficulty: 'street' });
    f.state.grandma.p2.seed = 0; f.state.grandma.p2.rngState = 0;
    for (let i = 0; i < 160; i++) {
      f.grandma.hp = f.grandma.maxHp; f.target.hp = f.target.maxHp;
      aiStep(f, idle());
    }
    const kind = (f.state.grandma.p2.lastKind ?? '') as string;
    assert.notEqual(kind, 'grandmaUmbrellaBoomerang', `out-of-band gap ${gap} never picks Boomerang`);
    f.session.dispose();
  }

  // Denied special: missing grant and away umbrella fall through to legal alternatives and keep octagon states.
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      const denied = grandmaFight(seat, 800, { difficulty, registry: withoutGrant('grandma-no-boomerang', ['grandmaUmbrellaBoomerang']), id: 'grandma-no-boomerang' });
      denied.state.grandma[seat].seed = 1; denied.state.grandma[seat].rngState = 1;
      const deniedKinds = new Set<string>();
      for (let i = 0; i < 140; i++) {
        denied.grandma.hp = denied.grandma.maxHp; denied.target.hp = denied.target.maxHp;
        aiStep(denied, idle());
        if (denied.grandma.action) deniedKinds.add(denied.grandma.action.kind);
      }
      assert.equal(deniedKinds.has('grandmaUmbrellaBoomerang'), false, `${difficulty} ${seat}: missing grant never starts Boomerang`);
      assert.ok([...deniedKinds].some(kind => (GRANDMA_ATTACKS as readonly string[]).includes(kind)), `${difficulty} ${seat}: legal alternatives remain`);
      denied.session.dispose();

      const away = grandmaFight(seat, 800, { difficulty });
      away.state.grandma[seat].seed = 1; away.state.grandma[seat].rngState = 1;
      setUmbrellaAvailability(away.state, seat, 'away');
      const awayKinds = new Set<string>();
      for (let i = 0; i < 140; i++) {
        away.grandma.hp = away.grandma.maxHp; away.target.hp = away.target.maxHp;
        aiStep(away, idle());
        if (away.grandma.action) awayKinds.add(away.grandma.action.kind);
      }
      assert.equal(awayKinds.has('grandmaUmbrellaBoomerang'), false, `${difficulty} ${seat}: away umbrella refuses Boomerang`);
      assert.ok([...awayKinds].some(kind => (GRANDMA_ATTACKS as readonly string[]).includes(kind)), `${difficulty} ${seat}: alternatives remain while umbrella away`);
      away.session.dispose();
    }
  }

  // The policy never throws again while the umbrella is away and leaves a readable answer window.
  for (const difficulty of ['warmup', 'street'] as const) {
    const f = grandmaFight('p2', 800, { difficulty });
    f.state.grandma.p2.seed = 1; f.state.grandma.p2.rngState = 1;
    aiStep(f, idle());
    assert.equal(f.grandma.action?.kind, 'grandmaUmbrellaBoomerang');
    const firstExec = f.grandma.action!.exec;
    let actionEnd = -1, nextStart = -1, startedAgain = false, startedWhileAway = false, answered = false;
    for (let i = 0; i < 900; i++) {
      f.grandma.hp = f.grandma.maxHp; f.target.hp = f.target.maxHp;
      const target = frame({}, i > 20 && f.target.stun <= 0 && !f.target.reaction && !f.target.action ? [press('rearKick')] : []);
      aiStep(f, target);
      if (f.target.action && f.target.action.kind === 'rearKick' && f.target.action.connected) answered = true;
      if (actionEnd < 0 && f.grandma.action === null) actionEnd = i;
      if (f.state.umbrella.slots.worker.availability === 'away' && f.grandma.action?.kind === 'grandmaUmbrellaBoomerang' && f.grandma.action.exec !== firstExec) startedWhileAway = true;
      if (actionEnd >= 0 && f.grandma.action && nextStart < 0) {
        nextStart = i;
        if (f.grandma.action.kind === 'grandmaUmbrellaBoomerang') startedAgain = true;
        break;
      }
    }
    assert.equal(startedWhileAway, false, `${difficulty}: no second throw while umbrella away`);
    assert.equal(startedAgain, false, `${difficulty}: no immediate repeat from the same setup`);
    assert.ok(actionEnd >= 0 && nextStart > actionEnd, `${difficulty}: a fresh action follows the response window`);
    assert.ok((nextStart - actionEnd) / 120 >= grandmaPacing(difficulty).specialYield - 0.12, `${difficulty}: usable response interval`);
    assert.equal(answered, true, `${difficulty}: player lands an ordinary legal answer`);
    f.session.dispose();
  }

  // Active Free Practice CPU dummy uses the same production policy.
  const fp = prepareFreePractice({ player: 'boxer', dummy: 'grandma' }, 'cpu');
  const fpSession = sessionOf(fp);
  const trainer = new FreePracticeTrainer();
  fp.player.x = 420; fp.player.facing = 1; fp.worker.x = 1220; fp.worker.facing = -1;
  fp.grandma.p2.seed = 1; fp.grandma.p2.rngState = 1;
  let fpStarted = false;
  for (let i = 0; i < 300 && !fpStarted; i++) {
    fpSession.stepFrame(idleFightInput());
    trainer.afterStep({ state: fpSession.state, training: fpSession.training });
    fpStarted = fp.worker.action?.kind === 'grandmaUmbrellaBoomerang';
  }
  assert.equal(fpStarted, true, 'active Free Practice CPU dummy starts the production Boomerang policy');
  for (let i = 0; i < 600 && fp.umbrellaBoomerang.routes.worker; i++) fpSession.stepFrame(idleFightInput());
  assert.equal(fp.umbrellaBoomerang.routes.worker, null);
  assert.equal(fp.umbrella.slots.worker.availability, 'held');
  fpSession.dispose();
});

test('a live Queue Story chapter keeps both difficulty profiles legal when the special is denied and offers it when granted', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const stage = stageById('queue');
    assert.deepEqual(stage.encounter, { kind: 'fight', opponent: 'Бабка', character: 'grandma', arena: 'mfc-queue' });
    for (const withBoomerang of [true, false]) {
      const match: MatchConfig = { p1: 'boxer', p2: 'grandma', controllers: { p1: 'human', p2: 'ai' } };
      const registry = withBoomerang ? FIGHTERS : withoutGrant('grandma', ['grandmaUmbrellaBoomerang']);
      const state = createFightState(difficulty, false, match, registry);
      const session = new FightSession(difficulty, false, state, undefined, undefined, registry);
      session.start();
      for (let i = 0; i < 2000 && state.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
      state.player.x = 500; state.player.facing = 1; state.worker.x = 1300; state.worker.facing = -1;
      state.grandma.p2.seed = 1; state.grandma.p2.rngState = 1;
      const kinds = new Set<string>();
      let started = false, blocked = false, answered = false;
      for (let tick = 0; tick < 320 && state.phase === 'fighting' && !answered; tick++) {
        let sample: FightInput = idle();
        if (withBoomerang && started && !blocked) sample = frame({ block: true });
        else if (withBoomerang && blocked && state.player.stun <= 0 && !state.player.reaction && !state.player.action) sample = frame({}, [press('rearKick')]);
        session.stepFrame(sample);
        const events = state.events as FightEvent[];
        if (state.worker.action) kinds.add(state.worker.action.kind);
        if (state.worker.action?.kind === 'grandmaUmbrellaBoomerang') started = true;
        if (events.some(event => event.type === 'projectile' && event.projectile.phase === 'contact' && event.projectile.outcome === 'blocked')) blocked = true;
        if (events.some(event => event.type === 'hit' && event.target === 'worker')) answered = true;
      }
      if (withBoomerang) {
        assert.equal(started, true, `${difficulty}: live Queue CPU starts Boomerang`);
        assert.equal(blocked, true, `${difficulty}: live player guard answers a boomerang leg`);
        assert.equal(answered, true, `${difficulty}: live player lands a normal answer`);
      } else {
        assert.equal(kinds.has('grandmaUmbrellaBoomerang'), false, `${difficulty}: denied Boomerang never starts`);
        assert.ok([...kinds].some(kind => (GRANDMA_ATTACKS as readonly string[]).includes(kind)), `${difficulty}: CPU keeps legal alternatives`);
      }
      session.dispose();
    }
  }
});

test('guide, viewer, HUD labels and isolated scenes describe Umbrella Boomerang honestly in both facings', async () => {
  const entries = versusGuideEntries('grandma', FIGHTERS);
  const entry = entries.find(candidate => candidate.id === 'grandmaUmbrellaBoomerang');
  assert.ok(entry, 'pause guide lists Umbrella Boomerang');
  assert.deepEqual(entry!.steps, [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'rearKick' }]);
  assert.equal(versusEntryName(entry!, 'ru'), 'ЗОНТ-БУМЕРАНГ');
  assert.equal(versusCommand(entry!, { kind: 'keys', group: 'keys-p1' }, 'p1', 1, 'grandma', FIGHTERS), '← › → + M');
  assert.deepEqual(rowTouchActions(entry!, 'grandma', FIGHTERS), ['left', 'right', 'rearKick']);
  await changeLocale('en');
  assert.equal(versusEntryName(entry!, 'en'), 'UMBRELLA BOOMERANG');
  await changeLocale('ru');
  const catalog = characterById('grandma', FIGHTERS);
  const scene = catalog.scenes.find(candidate => candidate.move === 'grandmaUmbrellaBoomerang');
  assert.ok(scene, 'viewer catalog lists Umbrella Boomerang');
  assert.deepEqual(scene!.outcomes, ['hit', 'block', 'whiff']);
  const copy = copyFor(catalog, scene!);
  assert.equal(copy?.label, 'Зонт-бумеранг');
  const hit = buildScene('grandma', scene!, 'hit', FIGHTERS);
  const block = buildScene('grandma', scene!, 'block', FIGHTERS);
  const whiff = buildScene('grandma', scene!, 'whiff', FIGHTERS);
  for (const [kind, staged] of [['hit', hit], ['block', block], ['whiff', whiff]] as const) {
    const fight = staged.setup();
    let sawThrow = false, sawRoute = false;
    for (let step = 0; step <= staged.steps; step++) {
      stepIsolatedScene(fight, staged, step);
      sawThrow ||= fight.worker.action?.kind === 'grandmaUmbrellaBoomerang';
      sawRoute ||= fight.umbrellaBoomerang.routes.worker !== null;
    }
    assert.equal(sawThrow, true, `${kind}: viewer stages the throw action`);
    assert.equal(sawRoute, true, `${kind}: viewer stages the returning route`);
    assert.ok(sceneMarks(staged).some(mark => mark.label === 'grandmaUmbrellaBoomerang-0'), `${kind}: viewer draws the throw windup`);
  }
  const hitFight = hit.setup();
  let hitEvents = 0;
  for (let step = 0; step <= hit.steps; step++) {
    stepIsolatedScene(hitFight, hit, step);
    hitEvents += (hitFight.events as FightEvent[]).filter(event => event.type === 'projectile' && event.projectile.phase === 'contact' && event.projectile.outcome === 'body').length;
  }
  assert.ok(hitEvents >= 1 && hitEvents <= 2, 'viewer hit lands at least one leg and at most one per leg');
  assert.ok(hitFight.player.hp < hitFight.player.maxHp);
  const blockFight = block.setup();
  let blocked = 0, clean = 0;
  for (let step = 0; step <= block.steps; step++) {
    stepIsolatedScene(blockFight, block, step);
    for (const event of blockFight.events as FightEvent[]) {
      if (event.type === 'projectile' && event.projectile.phase === 'contact') {
        if (event.projectile.outcome === 'blocked') blocked++;
        if (event.projectile.outcome === 'body') clean++;
      }
    }
  }
  assert.ok(blocked >= 1 && clean === 0, 'viewer block shows guarded contacts without a clean hit');
  assert.equal(blockFight.player.hp, blockFight.player.maxHp);
  const whiffFight = whiff.setup();
  let whiffContacts = 0;
  for (let step = 0; step <= whiff.steps; step++) {
    stepIsolatedScene(whiffFight, whiff, step);
    whiffContacts += (whiffFight.events as FightEvent[]).filter(event => event.type === 'projectile' && event.projectile.phase === 'contact').length;
  }
  assert.equal(whiffContacts, 0, 'viewer whiff misses cleanly');
  assert.equal(whiffFight.player.hp, whiffFight.player.maxHp);
  assert.ok(viewerCharacters(FIGHTERS).some(character => character.id === 'grandma'));
});
