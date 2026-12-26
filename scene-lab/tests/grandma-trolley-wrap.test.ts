import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { combatData, ATTACK_IDS, GRANDMA_ATTACK_IDS, RANGED_ATTACK_IDS } from '../src/fight/combat-data.ts';
import {
  GRANDMA_ATTACKS, GRANDMA_POLICY_PATHS, GRANDMA_TROLLEY_WRAP_MAX_GAP, GRANDMA_TROLLEY_WRAP_MIN_GAP, grandmaPacing,
} from '../src/fight/grandma-brain.ts';
import { GRANDMA_POSE_REGISTRATION, registeredClipPose } from '../src/fight/pose-registration.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, fighterSpriteCategories, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { moves, strikeAt } from '../src/fight/moves.ts';
import { meleeRoute } from '../src/fight/commands.ts';
import { scaleBoxes } from '../src/fight/grandma-scale.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput, seatRuntime } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FightReplayRecorder, checkFightReplay, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { copyTraining } from '../src/fight/model.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import {
  TROLLEY_PROPS, initialTrolleyState, setTrolleyAvailability, trolleyPropForFighter,
  trolleyReady, trolleyWrapCatchPose, trolleyWrapPropForRoute,
} from '../src/fight/trolley.ts';
import { FreePracticeTrainer, prepareFreePractice } from '../src/fight/free-practice.ts';
import { policyPaths } from '../src/fight/cpu-policy.ts';
import { versusGuideEntries } from '../src/game/versus-guide.ts';
import { characterById, copyFor } from '../src/animation-viewer/catalog.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import type { Fight, Fighter, FightEvent, InputEvent, MatchConfig, PressButton, Seat } from '../src/fight/types.ts';

/**
 * Grandma's Trolley Wrap special (#1138): the pinned specials-v2 drawings and
 * the shared owned tartan trolley of Trolley Ride, the relative Back ->
 * Forward + Heavy chord, the independent grounded outbound / off-screen
 * transit / same-bearing return / catch route with one low outbound contact,
 * the shared busy trolley slot, snapshot/replay continuation and the named
 * production `grandma` policy.
 */
const SOURCE_REVISION = '0fd8cedbf271488e547cea79854be5ff28363e0c';
const MANIFEST = manifestJson as Record<string, Array<{ width: number; height: number; anchorX: number; anchorY: number; scale: number }>>;
const TUNING = combatData.projectile.trolleyWrap;

interface LedgerRecord {
  key: string; index: number; id: string; pose: string;
  source: string; source_revision: string; source_sha256: string;
  source_sheet_sha256?: string; reuse?: string; catch_alias?: string;
  calibration: number; runtime: string; runtime_sha256: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  rgba_matches_source?: boolean; bbox: number[];
  hurt?: Array<{ left: number; bottom: number; right: number; top: number }>;
  sockets?: Record<string, number[]>;
}
interface LedgerStaging {
  key: string; id: string; source_revision: string; clip: { key: string; poses: string[]; clipCels: number[]; catchCels: number[] };
  props: { cart: { runtime: string; source_sha256: string; sockets: Record<string, number[]>; extents: { behind: number; ahead: number } } };
  timing: Record<string, number>;
  hit: { zone: { near: number; far: number; top: number }; low: boolean };
}
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-trolley-wrap-v1/runtime-assets.json', import.meta.url), 'utf8')) as Array<LedgerRecord | LedgerStaging>;
const characterRecords = ledger.filter((entry): entry is LedgerRecord => 'key' in entry && entry.key === 'grandmaTrolleyWrap');
const staging = ledger.find((entry): entry is LedgerStaging => 'key' in entry && entry.key === 'previewStaging')!;
const pinnedSums = new Map(readFileSync(new URL('../../handoff/fighters/grandma/specials-v2/SHA256SUMS', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => {
    const [hash, path] = line.trim().split(/\s+/);
    return [path!.replace('./', ''), hash!] as const;
  }));
const registration = JSON.parse(readFileSync(new URL('../../handoff/fighters/grandma/specials-v2/registration.json', import.meta.url), 'utf8')) as {
  frames: Record<string, { file: string; anchor: number[]; scale: number; sockets?: Record<string, number[]> }>;
};
const timeline = JSON.parse(readFileSync(new URL('../../handoff/fighters/grandma/specials-v2/timeline.json', import.meta.url), 'utf8')) as {
  camScale: number; moves: Record<string, Array<{ ms: number; px: number; x: number }>>;
};
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const neutral = (): ReturnType<typeof directionFrame> => directionFrame(idleInput());
const frame = (held: Partial<ReturnType<typeof directionFrame>> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const idle = (): FightInput => frame();
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const dirEvent = (held: Partial<ReturnType<typeof directionFrame>>): InputEvent =>
  ({ type: 'directions', frame: { ...neutral(), ...held } });
const wrapSteps = (facing: 1 | -1): FightInput[] => {
  const forward = facing === 1 ? 'right' : 'left';
  const back = facing === 1 ? 'left' : 'right';
  return [
    frame({}, [dirEvent({ [back]: true })]),
    frame({}, [dirEvent({})]),
    frame({}, [dirEvent({ [forward]: true })]),
    frame({}, [dirEvent({})]),
    frame({}, [press('heavy')]),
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
function branch(seat: Seat, gap = 600, options: { onLeft?: boolean; guard?: boolean; crouch?: boolean; registry?: FighterRegistry; grandmaId?: string } = {}): Round {
  const id = options.grandmaId ?? 'grandma';
  const registry = options.registry ?? FIGHTERS;
  const round = createPvPRound(seat === 'p1'
    ? { p1: id, p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: id, p2Controller: 'human' }, registry);
  const s = begin(round);
  const onLeft = options.onLeft ?? true;
  const meSlot = seat === 'p1' ? 'player' : 'worker', otherSlot = seat === 'p1' ? 'worker' : 'player';
  const me = s[meSlot], other = s[otherSlot];
  me.x = onLeft ? 400 : 1200; other.x = onLeft ? me.x + gap : me.x - gap;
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
function playChord(b: Round, other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (const sample of wrapSteps(b.me.facing)) events.push(...stepRound(b, sample, other));
  return events;
}
const wrapContactEvents = (events: readonly FightEvent[]): FightEvent[] =>
  events.filter(event => event.type === 'projectile' && event.projectile.phase === 'contact');
function drainRoute(b: Round, max = 800): void {
  for (let i = 0; i < max && b.s.trolley.wraps[b.meSlot]; i++) stepRound(b, idle());
  assert.equal(b.s.trolley.wraps[b.meSlot], null, 'the independent route finishes cleanly');
}

test('Trolley Wrap joins the catalog, art ledger and shared trolley contract with the pinned specials-v2 frames', () => {
  assert.equal((ATTACK_IDS as readonly string[]).includes('grandmaTrolleyWrap'), true);
  assert.deepEqual(GRANDMA_ATTACK_IDS, ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaLowTumble', 'grandmaTrolleyWrap', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang']);
  assert.deepEqual(fighterAttackGrants('grandma'), ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang']);  assert.deepEqual(policyPaths('grandma', 'p1'), GRANDMA_POLICY_PATHS);
  assert.ok(GRANDMA_POLICY_PATHS.some(path => path.length === 1 && path[0] === 'grandmaTrolleyWrap'));
  assert.deepEqual(meleeRoute('grandmaTrolleyWrap'), null, 'ranged push with no melee route, like Stool Backflip');
  assert.equal(RANGED_ATTACK_IDS.includes('grandmaTrolleyWrap'), true, 'the independent cart owns the contact, not the action cels');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('grandmaTrolleyWrap')), false, 'no recipe extends the wrap');
  assert.equal(RULES_IDENTITY_VERSION, 175);
  assert.ok((GRANDMA_ATTACKS as readonly string[]).includes('grandmaTrolleyWrap'));
  assert.ok(fighterSpriteCategories('grandma').includes('grandmaTrolleyWrap'));
  assert.ok(fighterSpriteCategories('grandma').includes('trolley'), 'the shared tartan cart sprite stays owned');
  assert.equal(FIGHTERS.descriptor('grandma').art.poses, GRANDMA_POSE_REGISTRATION);
  assert.equal(combatData.geometry.grandmaTrolleyWrap.length, 3);
  const move = moves.grandmaTrolleyWrap;
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'active', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.pose), [0, 1, 1]);
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.16, 0.09, 0.07], 'the pinned push timeline excluding the idle lead-in');
  assert.equal(move.windup, 0.16); assert.equal(move.active, 0.09); assert.equal(move.recovery, 0.07);
  assert.equal(move.damage, 0, 'the push itself deals no melee damage');
  assert.equal(move.level, 'low');
  assert.equal(move.cels.some(cel => cel.hit.length > 0), false, 'the independent trolley owns the contact zone');
  assert.equal(strikeAt('grandmaTrolleyWrap', 0), -1);
  assert.ok(move.advance && move.advance[0] === 0 && move.advance[1] > 0 && move.advance[1] === move.advance[2], 'the push steps forward during the release/recovery cels');
  assert.ok((GRANDMA_ATTACK_IDS as readonly string[]).includes('grandmaTrolleyRide') && fighterAttackGrants('grandma').includes('grandmaTrolleyRide'), 'Trolley Ride stays granted beside Wrap');

  assert.deepEqual(characterRecords.map(entry => entry.index), [0, 1, 2]);
  assert.deepEqual(characterRecords.map(entry => entry.pose), ['cart-mount', 'cart-release', 'umb-throw-catch']);
  assert.equal(characterRecords[1]!.catch_alias, 'cart-catch');
  assert.equal(characterRecords[0]!.reuse, 'grandmaTrolleyRide[0] cart-mount');
  assert.equal(staging.source_revision, SOURCE_REVISION);
  assert.deepEqual(staging.clip.poses, ['cart-mount', 'cart-release', 'umb-throw-catch']);
  assert.deepEqual(staging.clip.clipCels, [0, 1, 1]);
  assert.deepEqual(staging.clip.catchCels, [2, 1]);
  for (const entry of characterRecords) {
    const pinned = registration.frames[entry.pose]!;
    assert.equal(entry.source_revision, SOURCE_REVISION);
    assert.equal(entry.rgba_matches_source, true);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(sha256(source), entry.source_sha256, `${entry.pose}: pinned source hash`);
    assert.equal(entry.source_sha256, pinnedSums.get(`poses/${entry.pose}.png`), `${entry.pose}: handoff checksum`);
    assert.equal(entry.registration.width, MANIFEST.grandmaTrolleyWrap![entry.index]!.width);
    assert.equal(entry.registration.height, MANIFEST.grandmaTrolleyWrap![entry.index]!.height);
    assert.equal(entry.registration.anchorX, pinned.anchor[0]);
    assert.equal(entry.registration.anchorY, pinned.anchor[1]);
    assert.equal(entry.registration.scale, pinned.scale);
    const bytes = readFileSync(new URL(`../../${entry.runtime}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP');
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L');
    assert.equal(sha256(bytes), entry.runtime_sha256);
    assert.deepEqual(combatData.geometry.grandmaTrolleyWrap[entry.index], scaleBoxes(entry.hurt!), `${entry.pose}: measured hurt scales by #1134`);
    assert.equal(registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaTrolleyWrap', entry.index).frame, entry.index);
  }
  assert.deepEqual(MANIFEST.grandmaTrolleyWrap![0], MANIFEST.grandmaTrolleyRide![0], 'the cart-mount drawing keeps the exact Trolley Ride registration');
  // The shared prop is the exact Trolley Ride cart sprite; no duplicate prop category is registered.
  assert.equal(TROLLEY_PROPS.cart.set, 'trolley');
  assert.equal(existsSync(new URL('../public/art/fight/trolley.webp', import.meta.url)), true);
  assert.equal(MANIFEST.trolley!.length, 1);
  assert.equal(sha256(readFileSync(new URL('../../handoff/fighters/grandma/specials-v2/props/cart.png', import.meta.url))), staging.props.cart.source_sha256);
  assert.equal(staging.props.cart.runtime, 'scene-lab/public/art/fight/trolley.webp');
  assert.equal(staging.props.cart.extents.behind, TUNING.cartBehind);
  assert.equal(staging.props.cart.extents.ahead, TUNING.cartAhead);

  const entries = timeline.moves['trolley-wrap']!;
  assert.equal(timeline.camScale, 0.58);
  assert.equal(TUNING.release, 0.25);
  assert.equal(TUNING.launchAhead, +(35 / 0.58 * 1.35).toFixed(3));
  assert.equal(TUNING.parkAhead, TUNING.launchAhead);
  assert.equal(TUNING.outboundSpeed, +(((entries[7]!.px - entries[2]!.px) / 0.58 * 1.35) / (0.39)).toFixed(3));
  assert.equal(TUNING.returnSpeed, +(((entries[11]!.px - entries[9]!.px) / 0.58 * 1.35) / (0.26)).toFixed(3));
  assert.equal(TUNING.transitDelay, 0.22);
  assert.equal(TUNING.catchPrep, 0.1);
  assert.equal(TUNING.catchStop, 0.14);
  assert.equal(TUNING.damage, 18); assert.equal(TUNING.level, 'low'); assert.equal(TUNING.push, 70); assert.equal(TUNING.guardPush, 32);
  assert.equal(TUNING.hitstun, 0.65); assert.deepEqual(TUNING.stop, [0.06, 0.09]);
  assert.equal(TUNING.hitNear, 144.585); assert.equal(TUNING.hitFar, 301.185); assert.equal(TUNING.hitTop, 175.5);
  assert.ok(TUNING.hitNear < TUNING.hitFar && TUNING.hitFar <= TUNING.cartAhead + 1);
  assert.equal(staging.hit.low, true);
  assert.equal(staging.timing.release, TUNING.release);
  assert.equal(staging.timing.transitDelay, TUNING.transitDelay);
});

test('the human chord Back -> Forward + Heavy starts Trolley Wrap on both seats and facings while existing priorities stay intact', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const b = branch(seat, 600, { onLeft });
      const events = playChord(b);
      assert.equal(b.me.action?.kind, 'grandmaTrolleyWrap', `${seat} ${onLeft ? 'right' : 'left'}: Back -> Forward + Heavy starts Trolley Wrap`);
      assert.equal(b.me.action?.exec, 1, `${seat}: one execution id`);
      assert.equal(b.me.action?.time, 0);
      assert.equal(b.me.crouch, false);
      assert.equal(b.s.trolley.slots[b.meSlot].availability, 'busy', 'the push owns the shared trolley slot');
      assert.equal(trolleyPropForFighter(b.me, moves)?.prop, 'cart', 'the push draws the shared tartan cart prop');
      assert.equal(trolleyPropForFighter(b.me, moves)?.offsetX, TUNING.launchAhead, 'the cart waits at the shared launch offset during the push');
      assert.equal(b.s.trolley.wraps[b.meSlot], null, 'the cart route opens at the release boundary, not before');
      for (let i = 0; i < 40 && b.s.trolley.wraps[b.meSlot] === null; i++) stepRound(b, idle());
      assert.ok(b.s.trolley.wraps[b.meSlot], 'the cart leaves once the push reaches release');
      assert.equal(events.some(event => event.type === 'projectile' && event.projectile.phase === 'spawn'), false, 'spawn follows after the chord frames');
      drainRoute(b);
      b.round.dispose();
    }
  }
  for (const seat of ['p1', 'p2'] as const) {
    const facingOf = (b: Round): 1 | -1 => b.me.facing as 1 | -1;
    const startSeq = (b: Round, steps: FightInput[][]): FightEvent[] => {
      const events: FightEvent[] = [];
      for (const step of steps) for (const sample of step) events.push(...stepRound(b, sample));
      return events;
    };
    const forward = (b: Round) => facingOf(b) === 1 ? 'right' as const : 'left' as const;
    const back = (b: Round) => facingOf(b) === 1 ? 'left' as const : 'right' as const;
    // Plain Heavy keeps the double palm.
    let b = branch(seat, 600);
    stepRound(b, frame({}, [press('heavy')]));
    assert.equal(b.me.action?.kind, 'grandmaDoublePalm', `${seat}: plain Heavy keeps the double palm`);
    b.round.dispose();
    // Back -> Forward + Light keeps Ticket No. 111.
    b = branch(seat, 600);
    startSeq(b, [[frame({}, [dirEvent({ [back(b)]: true })]), frame({}, [dirEvent({})]), frame({}, [dirEvent({ [forward(b)]: true })]), frame({}, [dirEvent({})]), frame({}, [press('light')])]]);
    assert.equal(b.me.action?.kind, 'grandmaTicket', `${seat}: Back -> Forward + Light keeps Ticket No. 111`);
    b.round.dispose();
    // Forward -> Back + Light keeps Umbrella Pop.
    b = branch(seat, 600);
    startSeq(b, [[frame({}, [dirEvent({ [forward(b)]: true })]), frame({}, [dirEvent({})]), frame({}, [dirEvent({ [back(b)]: true })]), frame({}, [dirEvent({})]), frame({}, [press('light')])]]);
    assert.equal(b.me.action?.kind, 'grandmaUmbrellaPop', `${seat}: Forward -> Back + Light keeps Umbrella Pop`);
    b.round.dispose();
    // Forward -> Forward + Heavy keeps The Queue Starts Here.
    b = branch(seat, 600);
    startSeq(b, [[frame({}, [dirEvent({ [forward(b)]: true })]), frame({}, [dirEvent({})]), frame({}, [dirEvent({ [forward(b)]: true })]), frame({}, [dirEvent({})]), frame({}, [press('heavy')])]]);
    assert.equal(b.me.action?.kind, 'grandmaQueue', `${seat}: Forward -> Forward + Heavy keeps the queue barrier`);
    b.round.dispose();
    // Forward -> Back + Heavy keeps Stool Backflip.
    b = branch(seat, 600);
    startSeq(b, [[frame({}, [dirEvent({ [forward(b)]: true })]), frame({}, [dirEvent({})]), frame({}, [dirEvent({ [back(b)]: true })]), frame({}, [press('heavy')])]]);
    assert.equal(b.me.action?.kind, 'grandmaStoolBackflip', `${seat}: Forward -> Back + Heavy keeps Stool Backflip`);
    b.round.dispose();
    // Forward -> Forward + Lead Kick keeps Trolley Ride.
    b = branch(seat, 600);
    startSeq(b, [[frame({}, [dirEvent({ [forward(b)]: true })]), frame({}, [dirEvent({})]), frame({}, [dirEvent({ [forward(b)]: true })]), frame({}, [dirEvent({})]), frame({}, [press('leadKick')])]]);
    assert.equal(b.me.action?.kind, 'grandmaTrolleyRide', `${seat}: Forward -> Forward + Lead Kick keeps Trolley Ride`);
    b.round.dispose();
    // Down + Heavy keeps Low Rise and neutral Lead Kick keeps the scuff.
    b = branch(seat, 600);
    stepRound(b, frame({ down: true }, [press('heavy')]));
    assert.equal(b.me.action?.kind, 'grandmaLowRise', `${seat}: Down + Heavy keeps the crouching heavy palm`);
    b.round.dispose();
    b = branch(seat, 600);
    stepRound(b, frame({}, [press('leadKick')]));
    assert.equal(b.me.action?.kind, 'grandmaScuff', `${seat}: plain Lead Kick keeps the scuff`);
    b.round.dispose();
    // Held guard, Down, Up, both sides, crouch and airborne deny the wrap without buffering it for later.
    for (const denied of [
      (samples: FightInput[]) => samples.map(sample => frame({ ...sample.held, block: true }, [...(sample.events ?? [])])),
      (samples: FightInput[]) => samples.map(sample => frame({ ...sample.held, down: true }, [...(sample.events ?? [])])),
      (samples: FightInput[]) => samples.map(sample => frame({ ...sample.held, up: true }, [...(sample.events ?? [])])),
      (samples: FightInput[]) => samples.map(sample => frame({ left: true, right: true }, [...(sample.events ?? [])])),
    ] as const) {
      b = branch(seat, 600);
      for (const sample of denied(wrapSteps(facingOf(b)))) stepRound(b, sample);
      assert.notEqual(b.me.action?.kind, 'grandmaTrolleyWrap', `${seat}: denied direction/guard/stance refuses Trolley Wrap`);
      for (let i = 0; i < 30 && (b.me.action || b.me.reaction || b.me.stun > 0); i++) stepRound(b, idle());
      b.round.dispose();
    }
    b = branch(seat, 600);
    for (const sample of wrapSteps(facingOf(b)).map(entry => frame({ ...entry.held, down: true }, [...(entry.events ?? [])]))) stepRound(b, sample);
    assert.notEqual(b.me.action?.kind, 'grandmaTrolleyWrap', `${seat}: held crouch/Denied chord refuses Trolley Wrap`);
    assert.equal(b.me.action?.kind, 'grandmaLowRise', `${seat}: Down + Heavy keeps the crouching heavy palm`);
    b.round.dispose();
    b = branch(seat, 600);
    for (const sample of wrapSteps(facingOf(b))) {
      b.me.y = 140; b.me.vy = 0;
      stepRound(b, sample);
    }
    assert.notEqual(b.me.action?.kind, 'grandmaTrolleyWrap', `${seat}: airborne press refuses Trolley Wrap`);
    b.round.dispose();
  }
});

test('the independent cart exits fully, waits off-screen, re-enters from the opposite edge, returns harmlessly and catches; the owner controls after the push', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const facing = onLeft ? 1 : -1;
      const b = branch(seat, 400, { onLeft });
      const hp0 = b.other.hp;
      // Keep the target airborne during the outbound leg so the low cart misses,
      // then put it on the floor in the return lane to prove the return is harmless.
      b.other.y = 300; b.other.vy = 0;
      playChord(b);
      assert.equal(b.me.action?.kind, 'grandmaTrolleyWrap');
      let sawTransit = false, sawReturn = false, sawCatch = false;
      let exitX = 0, entryX = 0, transitStart = -1, transitEnd = -1, catchStart = -1, catchEnd = -1;
      let actionEndedDuringRoute = false, movedTarget = false, catchXStart = 0, expectedCatchX = 0, routeSeen = false;
      const propPhases: string[] = [];
      let lastPhase = '';
      let lastPropPhase = '';
      for (let i = 0; i < 900; i++) {
        if (!movedTarget) { b.other.y = 300; b.other.vy = 0; }
        const route = b.s.trolley.wraps[b.meSlot];
        if (route) {
          routeSeen = true;
          if (route.phase === 'transit' && !movedTarget) {
            movedTarget = true;
            b.other.y = 0; b.other.vy = 0;
            b.other.x = Math.max(combatData.arena.minX, Math.min(combatData.arena.maxX, b.me.x - facing * 250));
          }
          if (route.phase !== lastPhase) {
            lastPhase = route.phase;
            if (route.phase === 'transit') { sawTransit = true; transitStart = b.s.time; exitX = route.x; }
            if (route.phase === 'return') { sawReturn = true; transitEnd = b.s.time; entryX = route.x; }
            if (route.phase === 'catch') {
              sawCatch = true; catchStart = b.s.time; catchXStart = route.x;
              expectedCatchX = b.me.x + b.me.facing * TUNING.parkAhead;
            }
          }
          if (route.phase === 'transit') exitX = route.x;
          if (route.phase === 'catch') catchEnd = b.s.time;
          const view = trolleyWrapPropForRoute(route);
          if (view.phase !== lastPropPhase) { lastPropPhase = view.phase; propPhases.push(view.phase); }
          if (route.phase === 'catch' && b.me.facing === route.facing) {
            assert.equal(trolleyWrapCatchPose(b.me, route), route.time < TUNING.catchPrep - 1e-9 ? 2 : 1);
          }
        }
        stepRound(b, idle());
        if (b.me.action === null && b.s.trolley.wraps[b.meSlot]) actionEndedDuringRoute = true;
        if (b.s.trolley.wraps[b.meSlot]) routeSeen = true;
        else if (routeSeen) break;
      }
      assert.equal(sawTransit, true, `${seat} ${onLeft}: the cart reaches the far edge`);
      assert.equal(sawReturn, true, `${seat} ${onLeft}: the cart re-enters from the opposite edge`);
      assert.equal(sawCatch, true, `${seat} ${onLeft}: the cart is caught near its owner`);
      assert.deepEqual(propPhases, ['outbound', 'transit', 'return', 'catch']);
      assert.equal(actionEndedDuringRoute, true, `${seat} ${onLeft}: control returns after the push while the route continues`);
      assert.ok(Math.abs(catchXStart - expectedCatchX) < 1e-6, `${seat} ${onLeft}: the catch point is near the owner's front socket`);
      if (facing === 1) {
        assert.ok(exitX - TUNING.cartBehind >= combatData.arena.width - 1e-6, `${seat} ${onLeft}: fully beyond the far right edge (${exitX})`);
        assert.ok(entryX + TUNING.cartAhead <= 1e-6, `${seat} ${onLeft}: enters fully off-screen from the left edge (${entryX})`);
        assert.ok(entryX < exitX, 'same rightward bearing');
      } else {
        assert.ok(exitX + TUNING.cartBehind <= 1e-6, `${seat} ${onLeft}: fully beyond the far left edge (${exitX})`);
        assert.ok(entryX - TUNING.cartAhead >= combatData.arena.width - 1e-6, `${seat} ${onLeft}: enters fully off-screen from the right edge (${entryX})`);
        assert.ok(entryX > exitX, 'same leftward bearing');
      }
      assert.ok(transitEnd - transitStart >= TUNING.transitDelay - 0.02, `${seat} ${onLeft}: readable off-screen transit delay (${(transitEnd - transitStart).toFixed(3)}s)`);
      assert.ok(catchEnd - catchStart >= TUNING.catchPrep + TUNING.catchStop - 0.03, `${seat} ${onLeft}: catch holds the pinned catch beats (${(catchEnd - catchStart).toFixed(3)}s)`);
      assert.equal(b.s.trolley.wraps[b.meSlot], null, 'the route clears after the catch');
      assert.equal(trolleyReady(b.s, seat), true, 'the shared trolley returns ready');
      assert.equal(b.other.hp, hp0, `${seat} ${onLeft}: missed outbound and harmless return deal no damage`);
      assert.ok(b.me.x >= combatData.arena.minX && b.me.x <= combatData.arena.maxX);
      b.round.dispose();
    }
  }
});

test('only the outbound leg deals one blockable low trip; hit or guard never cuts the route short and the return is harmless', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      // Clean low trip into the ordinary knockdown and finite wake-up.
      const clean = branch(seat, 600, { onLeft });
      const facing = clean.me.facing as 1 | -1;
      const hp0 = clean.other.hp, guard0 = clean.other.guard, otherX0 = clean.other.x;
      playChord(clean);
      const events: FightEvent[] = [];
      let phaseAfterContact: string | null = null, xAfterContact = 0, routeSeen = false;
      let sawDown = false, sawGetupState = false, reachedTransit = false, reachedReturn = false;
      for (let i = 0; i < 800; i++) {
        const before = clean.s.trolley.wraps[clean.meSlot];
        const stepEvents = stepRound(clean, idle());
        events.push(...stepEvents);
        const route = clean.s.trolley.wraps[clean.meSlot];
        const contact = wrapContactEvents(stepEvents);
        if (contact.length > 0 && phaseAfterContact === null) {
          assert.equal(contact.length, 1, 'one contact event');
          assert.equal(contact[0]!.projectile!.owner, clean.meSlot);
          assert.equal(contact[0]!.target, clean.otherSlot);
          assert.equal(contact[0]!.projectile!.outcome, 'body');
          assert.ok(route, 'the route still exists on contact');
          phaseAfterContact = route!.phase;
          xAfterContact = route!.x;
        }
        if (route) {
          routeSeen = true;
          if (route.phase === 'transit') reachedTransit = true;
          if (route.phase === 'return') reachedReturn = true;
          if (phaseAfterContact !== null && before?.phase === 'outbound' && route.phase === 'outbound') {
            assert.ok((route.x - xAfterContact) * facing >= -1e-6, 'the outbound cart keeps moving after contact');
          }
        }
        if (clean.other.reaction === 'down') sawDown = true;
        if (seatRuntime(clean.s, clean.seat === 'p1' ? 'p2' : 'p1').getup.state !== null) sawGetupState = true;
        if (routeSeen && !route && clean.other.reaction === null && clean.other.stun <= 0) break;
      }
      assert.equal(phaseAfterContact, 'outbound', 'the outbound contact never cuts the route short');
      assert.equal(reachedTransit, true, 'the hit route still reaches the far off-screen transit');
      assert.equal(reachedReturn, true, 'the hit route still returns on the same bearing');
      assert.equal(wrapContactEvents(events).length, 1, 'one outbound contact per use');
      assert.equal(clean.other.hp, hp0 - 18, 'one clean low trip deals 18');
      assert.equal(clean.other.guard, guard0, 'a clean trip takes no guard meter');
      assert.equal(sawDown, true, 'the clean contact trips into reaction down');
      assert.equal(sawGetupState, true, 'the ordinary knockdown wake-up path engages');
      assert.equal(clean.other.reaction, null, 'the finite knockdown and wake-up finish');
      assert.ok(Math.abs(clean.other.x - otherX0) > 0, 'the clean push is visible');
      assert.equal(clean.s.trolley.wraps[clean.meSlot], null, 'the route finishes');
      assert.equal(trolleyReady(clean.s, seat), true, 'the shared slot returns ready after the catch');
      clean.round.dispose();

      // Held crouching low guard blocks once without damage and with smaller push; route continues.
      const low = branch(seat, 600, { onLeft });
      const lowHp0 = low.other.hp, lowGuard0 = low.other.guard, lowX0 = low.other.x;
      const guardInput = frame({ down: true, block: true });
      playChord(low, guardInput);
      const lowEvents: FightEvent[] = [];
      let lowRouteSeen = false;
      for (let i = 0; i < 800; i++) {
        lowEvents.push(...stepRound(low, idle(), guardInput));
        if (low.s.trolley.wraps[low.meSlot]) lowRouteSeen = true;
        if (lowRouteSeen && !low.s.trolley.wraps[low.meSlot] && low.me.action === null && low.other.reaction === null) break;
      }
      const lowContacts = wrapContactEvents(lowEvents);
      assert.equal(lowContacts.length, 1, 'the low guard blocks the outbound trip once');
      assert.equal(lowContacts[0]!.projectile!.outcome, 'blocked');
      assert.equal(low.other.hp, lowHp0, 'the low guard takes no health damage');
      assert.ok(low.other.guard < lowGuard0, 'the guard meter pays the block');
      assert.ok(Math.abs(low.other.x - lowX0) > 0, 'the guard push is visible');
      assert.equal(low.other.reaction === 'down', false, 'a guarded trolley never knocks down');
      assert.equal(lowEvents.some(event => event.type === 'projectile' && event.projectile.phase === 'contact' && event.projectile.outcome === 'body'), false);
      assert.equal(low.s.trolley.wraps[low.meSlot], null, 'the guarded route still finishes its full route');
      low.round.dispose();

      // Standing high guard does not answer the low trolley.
      const high = branch(seat, 600, { onLeft });
      const highHp0 = high.other.hp;
      const highInput = frame({ block: true });
      playChord(high, highInput);
      const highEvents: FightEvent[] = [];
      let highRouteSeen = false;
      for (let i = 0; i < 800; i++) {
        highEvents.push(...stepRound(high, idle(), highInput));
        if (high.s.trolley.wraps[high.meSlot]) highRouteSeen = true;
        if (highRouteSeen && !high.s.trolley.wraps[high.meSlot] && high.other.reaction === null && high.other.stun <= 0) break;
      }
      const highContacts = wrapContactEvents(highEvents);
      assert.equal(highContacts.length, 1);
      assert.equal(highContacts[0]!.projectile!.outcome, 'body', 'standing high guard does not hold the low trip');
      assert.equal(high.other.hp, highHp0 - 18);
      high.round.dispose();
    }
  }
});

test('owner motion or facing change, knockdown at catch, corners and the finite TTL resolve the returning route safely', () => {
  // Owner walks/turns during transit: catch point follows its current x and facing.
  const moving = branch('p1', 400, { onLeft: true });
  moving.other.invulnerable = 99;
  playChord(moving);
  for (let i = 0; i < 300 && moving.s.trolley.wraps.player?.phase !== 'transit'; i++) stepRound(moving, idle());
  assert.equal(moving.s.trolley.wraps.player?.phase, 'transit');
  moving.me.x = 900; moving.me.facing = -1;
  const movingPhase = (): string | null => moving.s.trolley.wraps.player?.phase ?? null;
  for (let i = 0; i < 300 && movingPhase() !== 'return'; i++) stepRound(moving, idle());
  for (let i = 0; i < 400 && movingPhase() !== 'catch'; i++) stepRound(moving, idle());
  const movingCatch = moving.s.trolley.wraps.player!;
  assert.equal(movingCatch.phase, 'catch');
  assert.ok(Math.abs(movingCatch.x - (moving.me.x + moving.me.facing * TUNING.parkAhead)) < 1e-6, 'the catch targets the moved and turned owner');
  assert.equal(trolleyWrapCatchPose(moving.me, movingCatch), null, 'a facing mismatch suppresses only the catch gesture');
  for (let i = 0; i < 100 && moving.s.trolley.wraps.player; i++) stepRound(moving, idle());
  assert.equal(moving.s.trolley.wraps.player, null);
  assert.equal(trolleyReady(moving.s, 'p1'), true);
  moving.round.dispose();

  // Owner in a knockdown at the catch: the cart still returns/catches harmlessly and getup is untouched.
  const down = branch('p1', 400, { onLeft: true });
  down.other.invulnerable = 99;
  playChord(down);
  for (let i = 0; i < 300 && down.s.trolley.wraps.player?.phase !== 'transit'; i++) stepRound(down, idle());
  down.me.reaction = 'down'; down.me.stun = 5; down.me.y = 0;
  seatRuntime(down.s, 'p1').getup.policy = { window: 1, max: 1, getup: 0.6 };
  seatRuntime(down.s, 'p1').getup.state = { phase: 'down', armed: false, landing: down.s.time, deadline: null, progress: 0 };
  let sawCatch = false;
  for (let i = 0; i < 800; i++) {
    const route = down.s.trolley.wraps.player;
    if (route?.phase === 'catch') {
      sawCatch = true;
      assert.equal(trolleyWrapCatchPose(down.me, route), null, 'a downed owner shows no catch gesture');
    }
    stepRound(down, idle());
    assert.equal(down.me.reaction, 'down', 'the catch never clears the owner knockdown');
    if (!down.s.trolley.wraps.player) break;
  }
  assert.equal(sawCatch, true);
  assert.equal(down.s.trolley.wraps.player, null, 'the route completes while the owner is downed');
  assert.equal(trolleyReady(down.s, 'p1'), true);
  down.round.dispose();

  // Corners: catch point stays inside the 1600-wide screen and the route finishes cleanly at both walls.
  for (const side of ['left', 'right'] as const) {
    const corner = branch('p1', 400, { onLeft: true });
    corner.other.invulnerable = 99;
    corner.me.x = side === 'left' ? combatData.arena.minX : combatData.arena.maxX;
    corner.me.facing = side === 'left' ? 1 : -1;
    corner.other.x = side === 'left' ? 800 : 800; corner.other.facing = side === 'left' ? -1 : 1;
    playChord(corner);
    let catchX = 0;
    for (let i = 0; i < 1000 && (corner.s.trolley.wraps.player || corner.me.action); i++) {
      if (corner.s.trolley.wraps.player?.phase === 'catch') catchX = corner.s.trolley.wraps.player.x;
      stepRound(corner, idle());
    }
    assert.equal(corner.s.trolley.wraps.player, null, `${side} corner: route finishes`);
    assert.ok(catchX >= 0 && catchX <= combatData.arena.width, `${side} corner: catch stays on screen (${catchX})`);
    assert.equal(trolleyReady(corner.s, 'p1'), true);
    corner.round.dispose();
  }

  // Safe finite expiry: an impossible straggler is cleaned up at the tuning TTL and releases the slot.
  const stale = branch('p1', 400, { onLeft: true });
  stale.other.invulnerable = 99;
  playChord(stale);
  for (let i = 0; i < 300 && (stale.s.trolley.wraps.player === null || stale.me.action !== null); i++) stepRound(stale, idle());
  const route = stale.s.trolley.wraps.player!;
  assert.ok(route);
  assert.equal(stale.me.action, null);
  route.age = TUNING.ttl - 0.001;
  const events = stepRound(stale, idle());
  assert.equal(stale.s.trolley.wraps.player, null, 'the route expires cleanly');
  assert.equal(trolleyReady(stale.s, 'p1'), true, 'expiry releases the shared trolley');
  assert.equal(events.some(event => event.type === 'projectile' && event.projectile.phase === 'expire' && event.projectile.reason === 'ttl'), true);
  stale.round.dispose();
});

test('shared busy slot disables both trolley moves, interruption before release clears the slot, and snapshot/Free Practice/replay continue the route', () => {
  // A live wrap route keeps the shared slot busy: both Torlley Ride and Wrap are refused while normal moves work.
  const b = branch('p1', 600);
  playChord(b);
  assert.equal(b.me.action?.kind, 'grandmaTrolleyWrap');
  for (let i = 0; i < 30 && b.s.trolley.wraps.player === null; i++) stepRound(b, idle());
  const route = b.s.trolley.wraps.player!;
  assert.ok(route);
  for (let i = 0; i < 200 && b.me.action; i++) stepRound(b, idle());
  assert.equal(b.me.action, null, 'control returns after the push recovery');
  assert.equal(b.s.trolley.wraps.player, route, 'the independent route still runs after the push action ends');
  assert.equal(trolleyReady(b.s, 'p1'), false);
  const actionKind = (): string | null => b.me.action?.kind ?? null;
  // Try the Trolley Ride chord while the wrap cart is busy: refused, and the shared slot stays held by the route.
  const forward = 'right' as const;
  for (const sample of [
    frame({}, [dirEvent({ [forward]: true })]), frame({}, [dirEvent({})]),
    frame({}, [dirEvent({ [forward]: true })]), frame({}, [dirEvent({})]),
    frame({}, [press('leadKick')]),
  ]) stepRound(b, sample);
  assert.notEqual(actionKind(), 'grandmaTrolleyRide', 'busy shared trolley disables Trolley Ride');
  assert.equal(b.s.trolley.slots.player.availability, 'busy');
  // And Wrap itself cannot start again while busy.
  for (const sample of wrapSteps(1)) stepRound(b, sample);
  assert.notEqual(actionKind(), 'grandmaTrolleyWrap', 'busy shared trolley disables another Trolley Wrap');
  // Plain scuff remains available while the trolley is busy.
  for (let i = 0; i < 40; i++) stepRound(b, idle());
  stepRound(b, frame({}, [press('leadKick')]));
  assert.equal(actionKind(), 'grandmaScuff', 'plain Lead Kick still answers while the shared trolley is busy');
  b.round.dispose();

  // Interrupted before release: no route, slot ready, fresh chord works later.
  const interrupted = branch('p1', 600);
  playChord(interrupted);
  assert.equal(interrupted.me.action?.kind, 'grandmaTrolleyWrap');
  // Boxer's quick jab interrupts the push before the release boundary.
  interrupted.other.x = interrupted.me.x + interrupted.me.facing * 150;
  interrupted.other.facing = -interrupted.me.facing as 1 | -1;
  let interruptedByHit = false;
  for (let i = 0; i < 20 && !interruptedByHit; i++) {
    const events = stepRound(interrupted, idle(), frame({}, [press('light')]));
    interruptedByHit = events.some(event => event.type === 'hit' && event.attack === 'jab' && event.target === 'player');
  }
  assert.equal(interruptedByHit, true, 'the jab interrupts the push windup');
  assert.equal(interrupted.me.action, null);
  assert.equal(interrupted.s.trolley.wraps.player, null, 'an interrupted push never spawns a cart route');
  assert.equal(trolleyReady(interrupted.s, 'p1'), true, 'the interrupted push returns the shared slot ready');
  for (let i = 0; i < 400 && (interrupted.me.reaction || interrupted.me.stun > 0); i++) stepRound(interrupted, idle());
  interrupted.other.x = interrupted.me.x + interrupted.me.facing * 700;
  playChord(interrupted);
  assert.equal(interrupted.me.action?.kind, 'grandmaTrolleyWrap', 'a fresh chord works after the interruption');
  interrupted.round.dispose();

  // Snapshot restore during off-screen transit preserves the route exactly and continues to the same catch.
  const match: MatchConfig = { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', true, match, FIGHTERS);
  state.phase = 'fighting'; state.resume = 'fighting'; state.countdown = 0;
  state.player.x = 400; state.player.facing = 1; state.worker.x = 950; state.worker.facing = -1;
  state.worker.y = 900; state.worker.vy = 0;
  state.training.dummy = 'idle';
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  for (const sample of wrapSteps(1)) session.stepFrame(sample);
  for (let i = 0; i < 300 && state.trolley.wraps.player?.phase !== 'transit'; i++) session.stepFrame(idleFightInput());
  for (let i = 0; i < 4 && state.trolley.wraps.player?.phase === 'transit'; i++) session.stepFrame(idleFightInput());
  assert.equal(state.trolley.wraps.player?.phase, 'transit');
  assert.equal(state.trolley.wraps.player!.time > 0, true, 'snapshot captured inside the off-screen transit');
  assert.equal(trolleyReady(state, 'p1'), false);
  const saved = serializeTrainingSnapshot(state, { speed: 1, hitboxes: false });
  const parsed = parseTrainingSnapshot(saved, { fighters: FIGHTERS });
  assert.deepEqual(parsed.state.trolley!.wraps, state.trolley.wraps);
  const restored = restoreTrainingSnapshot(parsed);
  const reference = copyTraining(state);
  const restoredSession = sessionOf(restored);
  const referenceSession = sessionOf(reference);
  for (let i = 0; i < 300; i++) {
    restoredSession.stepFrame(idleFightInput());
    referenceSession.stepFrame(idleFightInput());
    assert.deepEqual(restored, reference, `restored off-screen transit step ${i}`);
    if (!restored.trolley.wraps.player && !reference.trolley.wraps.player) break;
  }
  assert.equal(restored.trolley.wraps.player, null, 'the restored transit finishes at the catch');
  assert.deepEqual(restored.trolley, initialTrolleyState(), 'the restored catch clears the shared busy slot');
  session.dispose();
  restoredSession.dispose();

  // Legacy snapshot without the trolley field loads ready slots and no routes; busy slots still validate.
  const legacyJson = JSON.parse(serializeTrainingSnapshot(practiceState(), { speed: 1, hitboxes: false })) as { state: { trolley?: unknown } };
  delete legacyJson.state.trolley;
  const legacy = parseTrainingSnapshot(JSON.stringify(legacyJson), { fighters: FIGHTERS });
  assert.deepEqual(legacy.state.trolley, initialTrolleyState());
  const busyState = practiceState();
  setTrolleyAvailability(busyState, 'p2', 'busy');
  const busyParsed = parseTrainingSnapshot(serializeTrainingSnapshot(busyState, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  assert.deepEqual(busyParsed.state.trolley, { slots: { player: { availability: 'ready' }, worker: { availability: 'busy' } }, wraps: { player: null, worker: null } });
  sessionOf(busyState).dispose();

  // Free Practice copyTraining mid-transit keeps the route and busy slot.
  const practice = prepareFreePractice({ player: 'grandma', dummy: 'boxer' }, 'idle');
  const practiceSession = sessionOf(practice);
  practice.player.x = 400; practice.player.facing = 1; practice.worker.x = 950; practice.worker.facing = -1;
  practice.worker.y = 900; practice.worker.vy = 0;
  practiceSession.stepFrame(frame());
  for (const sample of wrapSteps(1)) practiceSession.stepFrame(sample);
  for (let i = 0; i < 300 && practice.trolley.wraps.player?.phase !== 'transit'; i++) practiceSession.stepFrame(idleFightInput());
  for (let i = 0; i < 4 && practice.trolley.wraps.player?.phase === 'transit'; i++) practiceSession.stepFrame(idleFightInput());
  assert.equal(practice.trolley.wraps.player?.phase, 'transit');
  assert.equal(practice.trolley.wraps.player!.time > 0, true);
  const moment = copyTraining(practice);
  assert.deepEqual(moment.trolley.wraps, practice.trolley.wraps);
  const practiceRestored = restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(practice, { speed: 1, hitboxes: false }), { fighters: FIGHTERS }));
  for (let i = 0; i < 280; i++) {
    sessionOf(moment).stepFrame(idleFightInput());
    sessionOf(practiceRestored).stepFrame(idleFightInput());
    assert.deepEqual(practiceRestored, moment, `practice copy/restore transit step ${i}`);
  }
  assert.equal(moment.trolley.wraps.player, null);
  assert.equal(practiceRestored.trolley.wraps.player, null);
  practiceSession.dispose();

  // Real replay file reproduces the recorded Trolley Wrap with the returning cart and catch.
  const replayMatch: MatchConfig = { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const live = new FightSession('street', false, undefined, undefined, replayMatch, FIGHTERS);
  const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: live.state.training.dummy, match: replayMatch, build: 'trolley-wrap-test' }, live.profile());
  live.start();
  recorder.transition('start');
  for (let step = 0; step < 400 && live.state.phase !== 'fighting'; step++) {
    const sample = idle();
    live.stepFrame(sample);
    recorder.record(live.state, sample);
  }
  assert.equal(live.state.phase, 'fighting');
  // Move the Boxer into the outbound band and stop; in replay this setup must be
  // reproducible from the recorded inputs, so use walking inputs to reach it.
  let chordIndex = 0, wrapSeen = false, routeDone = false;
  for (let i = 0; i < 900 && !routeDone; i++) {
    const sample = chordIndex < 5 ? wrapSteps(1)[chordIndex++]! : idle();
    live.stepFrame(sample);
    recorder.record(live.state, sample);
    if (live.state.player.action?.kind === 'grandmaTrolleyWrap') wrapSeen = true;
    if (wrapSeen && live.state.player.action === null && live.state.trolley.wraps.player === null && live.state.trolley.slots.player.availability === 'ready') routeDone = true;
  }
  assert.equal(wrapSeen, true, 'the recorded exchange includes Trolley Wrap');
  assert.equal(routeDone, true, 'the recorded route returned and released its shared slot');
  live.pause();
  recorder.transition('pause');
  const text = serializeFightReplay(recorder.snapshot(live.state, live.profile()));
  live.dispose();
  const replay = parseFightReplay(text, { build: 'trolley-wrap-test' });
  assert.ok(replay.commands.some(command => command.kind === 'grandmaTrolleyWrap'));
  const verdict = checkFightReplay(replay, { build: 'trolley-wrap-test' });
  assert.equal(verdict.ok, true, verdict.mismatches.join('; '));
});

function practiceState(): Fight {
  const state = createFightState('street', true, { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.resume = 'fighting'; state.countdown = 0;
  new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  return state;
}

interface AiFixture { state: Fight; session: FightSession; grandma: Fighter; target: Fighter; seat: Seat }
function grandmaAiFight(seat: Seat, gap: number, options: { difficulty?: Difficulty; registry?: FighterRegistry; id?: string; onLeft?: boolean } = {}): AiFixture {
  const difficulty = options.difficulty ?? 'street';
  const registry = options.registry ?? FIGHTERS;
  const id = options.id ?? 'grandma';
  const match: MatchConfig = seat === 'p1'
    ? { p1: id, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
    : { p1: 'boxer', p2: id, controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState(difficulty, false, match, registry);
  state.phase = 'fighting'; state.countdown = 0;
  const onLeft = options.onLeft ?? true;
  const grandma = state[seat === 'p1' ? 'player' : 'worker'];
  const target = state[seat === 'p1' ? 'worker' : 'player'];
  grandma.x = onLeft ? 250 : 1350;
  target.x = grandma.x + (onLeft ? gap : -gap);
  grandma.facing = onLeft ? 1 : -1; target.facing = -grandma.facing as 1 | -1;
  const session = new FightSession(difficulty, false, state, undefined, undefined, registry);
  return { state, session, grandma, target, seat };
}
function aiStep(f: AiFixture, targetInput: FightInput = idle()): FightEvent[] {
  if (f.seat === 'p2') f.session.stepFrame(targetInput);
  else f.session.stepRound({ p1: idleFightInput(), p2: targetInput });
  return [...(f.state.events as FightEvent[])];
}
function withoutGrant(id: string, drops: readonly string[]): FighterRegistry {
  const base = FIGHTERS.descriptor('grandma');
  const descriptor: FighterDescriptor = { ...base, id, grants: base.grants.filter(grant => !drops.includes(grant)) };
  return defineFighterRegistry([FIGHTERS.descriptor('boxer'), descriptor]);
}

test('the named production grandma policy throws Trolley Wrap in its grounded approach band and respects the shared busy slot', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const f = grandmaAiFight(seat, 600, { difficulty, onLeft });
        f.state.grandma[seat].seed = 1; f.state.grandma[seat].rngState = 1;
        f.target.x = f.grandma.x + f.grandma.facing * 600;
        f.target.facing = -f.grandma.facing as 1 | -1;
        aiStep(f);
        assert.equal(f.grandma.action?.kind, 'grandmaTrolleyWrap', `${difficulty} ${seat} ${onLeft ? 'right' : 'left'}: policy starts Trolley Wrap in its grounded approach band`);
        assert.equal(f.grandma.action?.exec, 1);
        assert.equal(f.grandma.action?.time, 0);
        assert.equal(trolleyReady(f.state, seat), false, 'the push owns the shared trolley slot');
        assert.ok(moves.grandmaTrolleyWrap.windup >= 0.15, 'the push windup is a readable tell');
        let contact: FightEvent | undefined;
        for (let i = 0; i < 240 && !contact; i++) {
          f.target.hp = f.target.maxHp;
          const events = aiStep(f, idle());
          contact = events.find(event => event.type === 'projectile' && event.projectile.phase === 'contact');
        }
        assert.ok(contact, 'the started wrap reaches its legal low contact');
        assert.equal(contact!.target, seat === 'p1' ? 'worker' : 'player');
        assert.equal(contact!.projectile!.outcome, 'body');
        f.session.dispose();
      }
    }
  }

  // Inclusive band boundaries with a seed that selects Wrap when it is a candidate.
  const atGap = (gap: number): string | null => {
    const f = grandmaAiFight('p2', 500, { difficulty: 'street' });
    f.state.grandma.p2.seed = 1; f.state.grandma.p2.rngState = 1;
    f.grandma.x = 600; f.grandma.facing = 1;
    f.target.x = f.grandma.x + gap; f.target.facing = -1;
    aiStep(f);
    const kind = f.grandma.action?.kind ?? null;
    f.session.dispose();
    return kind;
  };
  assert.deepEqual([
    atGap(GRANDMA_TROLLEY_WRAP_MIN_GAP - 0.02),
    atGap(GRANDMA_TROLLEY_WRAP_MIN_GAP + 0.02),
    atGap(GRANDMA_TROLLEY_WRAP_MAX_GAP - 0.02),
    atGap(GRANDMA_TROLLEY_WRAP_MAX_GAP + 0.02),
  ].map(kind => kind === 'grandmaTrolleyWrap'), [false, true, true, false], 'inclusive grounded approach band boundaries');

  // Active approaching target is not this route's trigger (existing approach routes stay).
  for (const seat of ['p1', 'p2'] as const) {
    const f = grandmaAiFight(seat, 600, { difficulty: 'street' });
    f.state.grandma[seat].seed = 1; f.state.grandma[seat].rngState = 1;
    const away = f.target.x > f.grandma.x;
    const toward = { ...idle(), held: { ...neutral(), right: !away, left: away } };
    f.grandma.stun = 1;
    aiStep(f, toward);
    f.grandma.stun = 0;
    let sawWrap = false;
    for (let i = 0; i < 120; i++) {
      f.grandma.hp = f.grandma.maxHp; f.target.hp = f.target.maxHp;
      aiStep(f, toward);
      if (f.grandma.action?.kind === 'grandmaTrolleyWrap') sawWrap = true;
    }
    assert.equal(sawWrap, false, `${seat}: an approaching target stays on the existing approach routes`);
    f.session.dispose();
  }

  // Busy shared trolley refuses Wrap; legal alternatives remain and the slot stays busy until released.
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      const busy = grandmaAiFight(seat, 600, { difficulty });
      busy.state.grandma[seat].seed = 1; busy.state.grandma[seat].rngState = 1;
      setTrolleyAvailability(busy.state, seat, 'busy');
      const kinds = new Set<string>();
      let startedWrap = false;
      for (let i = 0; i < 160; i++) {
        busy.grandma.hp = busy.grandma.maxHp; busy.target.hp = busy.target.maxHp;
        aiStep(busy, idle());
        if (busy.grandma.action) { kinds.add(busy.grandma.action.kind); if (busy.grandma.action.kind === 'grandmaTrolleyWrap') startedWrap = true; }
      }
      assert.equal(startedWrap, false, `${difficulty} ${seat}: a busy trolley refuses Trolley Wrap`);
      assert.equal(trolleyReady(busy.state, seat), false);
      assert.ok([...kinds].some(kind => (GRANDMA_ATTACKS as readonly string[]).includes(kind)), `${difficulty} ${seat}: legal alternatives remain while busy`);
      busy.session.dispose();

      // Missing grant falls through to legal alternatives.
      const denied = grandmaAiFight(seat, 600, { difficulty, registry: withoutGrant('grandma-no-wrap', ['grandmaTrolleyWrap']), id: 'grandma-no-wrap' });
      denied.state.grandma[seat].seed = 1; denied.state.grandma[seat].rngState = 1;
      const deniedKinds = new Set<string>();
      for (let i = 0; i < 160; i++) {
        denied.grandma.hp = denied.grandma.maxHp; denied.target.hp = denied.target.maxHp;
        aiStep(denied, idle());
        if (denied.grandma.action) deniedKinds.add(denied.grandma.action.kind);
      }
      assert.equal(deniedKinds.has('grandmaTrolleyWrap'), false);
      assert.ok([...deniedKinds].some(kind => (GRANDMA_ATTACKS as readonly string[]).includes(kind)), `${difficulty} ${seat}: legal alternatives remain without the grant`);
      denied.session.dispose();
    }
  }

  // A returning cart near the opponent never causes Wrap selection again while busy; response window stays readable.
  for (const difficulty of ['warmup', 'street'] as const) {
    const f = grandmaAiFight('p2', 600, { difficulty });
    f.state.grandma.p2.seed = 1; f.state.grandma.p2.rngState = 1;
    aiStep(f);
    assert.equal(f.grandma.action?.kind, 'grandmaTrolleyWrap');
    const firstExec = f.grandma.action!.exec;
    let actionEnd = -1, nextStart = -1, startedAgain = false, startedWhileRoute = false;
    for (let i = 0; i < 1200; i++) {
      f.grandma.hp = f.grandma.maxHp; f.target.hp = f.target.maxHp;
      aiStep(f);
      if (actionEnd < 0 && f.state.trolley.wraps.worker !== null && f.grandma.action === null) actionEnd = i;
      if (f.state.trolley.wraps.worker !== null && f.grandma.action?.kind === 'grandmaTrolleyWrap' && f.grandma.action.exec !== firstExec) startedWhileRoute = true;
      if (actionEnd >= 0 && f.grandma.action && nextStart < 0) {
        nextStart = i;
        if (f.grandma.action.kind === 'grandmaTrolleyWrap') startedAgain = true;
        break;
      }
      if (actionEnd >= 0 && i - actionEnd > 700) break;
    }
    const idleWindow = (nextStart - actionEnd) / 120;
    assert.ok(actionEnd >= 0 && nextStart > actionEnd, `${difficulty}: a fresh action follows the wrap response window`);
    assert.ok(idleWindow >= grandmaPacing(difficulty).specialYield - 0.12, `${difficulty}: usable response interval ${idleWindow.toFixed(3)}s after wrap`);
    assert.equal(startedWhileRoute, false, `${difficulty}: the policy never starts Wrap while any cart route is returning or busy`);
    assert.equal(startedAgain, false, `${difficulty}: the policy does not immediately repeat Wrap after the same setup`);
    f.session.dispose();
  }
});

test('active Free Practice CPU dummy uses the named grandma Trolley Wrap policy and the shared route survives the free-practice boundary', () => {
  const practice = prepareFreePractice({ player: 'boxer', dummy: 'grandma' }, 'cpu');
  const practiceSession = sessionOf(practice);
  const trainer = new FreePracticeTrainer();
  practice.player.x = 400; practice.player.facing = 1;
  practice.worker.x = 1000; practice.worker.facing = -1;
  practice.grandma.p2.seed = 1; practice.grandma.p2.rngState = 1;
  practiceSession.stepFrame(idleFightInput());
  assert.equal(practice.worker.action?.kind, 'grandmaTrolleyWrap', 'the active Free Practice CPU starts the production Wrap policy');
  const firstExec = practice.worker.action!.exec;
  assert.equal(trolleyReady(practice, 'p2'), false, 'the CPU owns the shared trolley slot');
  const hp0 = practice.player.hp;
  const guardInput = frame({ down: true, block: true });
  let contact: FightEvent | undefined, secondWrap = false, sawCatch = false;
  for (let i = 0; i < 700; i++) {
    const events: FightEvent[] = [];
    practiceSession.stepFrame(guardInput);
    events.push(...(practice.events as FightEvent[]));
    trainer.afterStep({ state: practiceSession.state, training: practiceSession.training });
    contact ??= events.find(event => event.type === 'projectile' && event.projectile.phase === 'contact' && event.projectile.owner === 'worker');
    if (practice.worker.action?.kind === 'grandmaTrolleyWrap' && practice.worker.action.exec !== firstExec) secondWrap = true;
    const route = practice.trolley.wraps.worker;
    if (route?.phase === 'catch') {
      sawCatch = true;
      assert.equal(trolleyWrapCatchPose(practice.worker, route), route.time < combatData.projectile.trolleyWrap.catchPrep - 1e-9 ? 2 : 1, 'the CPU catches with the pinned gesture');
    }
    if (sawCatch && route === null) break;
  }
  assert.ok(contact, 'the Free Practice CPU route reaches its outbound contact');
  assert.equal(contact!.projectile!.outcome, 'blocked');
  assert.equal(practice.player.hp, hp0, 'the low guard holds the Free Practice CPU trip');
  assert.equal(sawCatch, true, 'the Free Practice route reaches the catch before the boundary');
  assert.equal(practice.trolley.wraps.worker, null);
  assert.equal(trolleyReady(practice, 'p2'), true, 'the slot returns ready after the Free Practice route');
  assert.equal(secondWrap, false, 'the CPU does not repeat Wrap while the shared route is busy');
  practiceSession.dispose();
});

test('Trolley Wrap appears in the pause guide, viewer catalog and HUD labels', () => {
  const entry = versusGuideEntries('grandma', FIGHTERS).find(row => row.move === 'grandmaTrolleyWrap');
  assert.ok(entry, 'the pause guide lists Trolley Wrap');
  assert.equal(entry!.copy.ru.label, 'Тележка кругом');
  assert.equal(entry!.copy.en.label, 'Trolley Wrap');
  assert.deepEqual(entry!.steps, [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'heavy' }]);
  const viewer = characterById('grandma');
  const scene = viewer.scenes.find(row => row.id === 'grandmaTrolleyWrap');
  assert.ok(scene, 'the Animation Viewer lists Trolley Wrap');
  assert.equal(copyFor(viewer, scene!)?.label, 'Тележка кругом');
  assert.ok(copyFor(viewer, scene!)?.use.includes('тележк'));
});
