import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { combatData, ATTACK_IDS, GRANDMA_ATTACK_IDS, RANGED_ATTACK_IDS } from '../src/fight/combat-data.ts';
import {
  GRANDMA_ATTACKS, GRANDMA_FLIGHT_MAX_GAP, GRANDMA_FLIGHT_MIN_GAP,
  GRANDMA_POLICY_PATHS, grandmaPacing,
} from '../src/fight/grandma-brain.ts';
import { GRANDMA_POSE_REGISTRATION, registeredClipPose } from '../src/fight/pose-registration.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, fighterSpriteCategories, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { STEP_SECONDS } from '../src/fight/time.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { moves, strikeAt } from '../src/fight/moves.ts';
import { meleeRoute } from '../src/fight/commands.ts';
import { scaleBoxes } from '../src/fight/grandma-scale.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { FightReplayRecorder, checkFightReplay, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { copyTraining } from '../src/fight/model.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import {
  UMBRELLA_FLIGHT_POSE_GRIPS, UMBRELLA_FLIGHT_TRACK, UMBRELLA_PROPS, resetUmbrellaState, setUmbrellaAvailability,
  umbrellaPropForFighter, umbrellaReady,
} from '../src/fight/umbrella.ts';
import {
  grandmaFlightDestinationX, resetUmbrellaFlightState, umbrellaFlightBoundaries,
} from '../src/fight/umbrella-flight.ts';
import { policyPaths } from '../src/fight/cpu-policy.ts';
import { defaultCameraSettings, fightCameraFraming, fitCamera, visibleWorld } from '../src/fight/camera.ts';
import { validateSpriteManifest } from '../src/fight/sprite-sets.ts';
import { AbilityGate } from '../src/fight/abilities.ts';
import { stageById } from '../src/game/route.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import type { Fight, Fighter, FightEvent, InputEvent, MatchConfig, PressButton, Seat } from '../src/fight/types.ts';

/**
 * Grandma's Umbrella Flight special (#1143): the pinned specials-v2 art at
 * 0fd8cedb, the relative Forward → Back + Rear Kick chord, the shared owned
 * umbrella slot and props, bounded manual/CPU flight, release/timeout descent,
 * snapshots, replays and the named production policy.
 */
const SOURCE_REVISION = '0fd8cedbf271488e547cea79854be5ff28363e0c';
const MANIFEST = manifestJson as Record<string, Array<{ width: number; height: number; anchorX: number; anchorY: number; scale: number }>>;
const BASE_GRANTS = ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'];

interface LedgerRecord {
  key: string; index: number; id: string; pose: string;
  source: string; source_revision: string; source_sha256: string;
  runtime: string; runtime_sha256: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  rgba_matches_source?: boolean; hurt?: Array<{ left: number; bottom: number; right: number; top: number }>;
}
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-umbrella-flight-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
const characterRecords = ledger.filter(entry => entry.key === 'grandmaUmbrellaFlight');
const pinnedSums = new Map(readFileSync(new URL('../../handoff/fighters/grandma/specials-v2/SHA256SUMS', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => {
    const [hash, path] = line.trim().split(/\s+/);
    return [path!.replace('./', ''), hash!] as const;
  }));
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const neutral = (): ReturnType<typeof directionFrame> => directionFrame(idleInput());
const frame = (held: Partial<ReturnType<typeof directionFrame>> = {}, events: InputEvent[] = [], buttons: PressButton[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, ...(buttons.length ? { buttons } : {}), events, jump: false, dodge: false });
const idle = (): FightInput => frame();
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const dirEvent = (held: Partial<ReturnType<typeof directionFrame>>): InputEvent =>
  ({ type: 'directions', frame: { ...neutral(), ...held } });
const chordSteps = (facing: 1 | -1, hold = false): FightInput[] => {
  const forward = facing === 1 ? 'right' : 'left', back = facing === 1 ? 'left' : 'right';
  const buttons: PressButton[] = hold ? ['rearKick'] : [];
  return [
    frame({}, [dirEvent({ [forward]: true })]),
    frame({}, [dirEvent({})]),
    frame({}, [dirEvent({ [back]: true })]),
    frame({}, [dirEvent({})]),
    frame({}, [press('rearKick')], buttons),
  ];
};
const holdFrame = (held: Partial<ReturnType<typeof directionFrame>>, buttons: PressButton[] = ['rearKick']): FightInput =>
  frame(held, [], buttons);
const kindOf = (f: Fighter): string | null => f.action?.kind ?? null;

interface Round { round: PvPRound; s: Fight; me: Fighter; other: Fighter; seat: Seat; meSlot: 'player' | 'worker'; otherSlot: 'player' | 'worker' }
function begin(round: PvPRound): Fight {
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  return s;
}
function branch(seat: Seat, gap = 320, options: { onLeft?: boolean; registry?: FighterRegistry; grandmaId?: string } = {}): Round {
  const id = options.grandmaId ?? 'grandma';
  const registry = options.registry ?? FIGHTERS;
  const round = createPvPRound(seat === 'p1'
    ? { p1: id, p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: id, p2Controller: 'human' }, registry);
  const s = begin(round);
  const onLeft = options.onLeft ?? true;
  const meSlot = seat === 'p1' ? 'player' : 'worker', otherSlot = seat === 'p1' ? 'worker' : 'player';
  const me = s[meSlot], other = s[otherSlot];
  me.x = 600; other.x = onLeft ? 600 + gap : 600 - gap;
  me.facing = onLeft ? 1 : -1; other.facing = -me.facing as 1 | -1;
  round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  return { round, s, me, other, seat, meSlot, otherSlot };
}
function stepRound(b: Round, sample: FightInput, other: FightInput = idleFightInput()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}
function playChord(b: Round, hold = false, other: FightInput = idleFightInput()): FightEvent[] {
  const events: FightEvent[] = [];
  for (const sample of chordSteps(b.me.facing, hold)) events.push(...stepRound(b, sample, other));
  return events;
}
function runFlightToEnd(b: Round, input: (tick: number) => FightInput = () => idle()): { events: FightEvent[]; ticks: number } {
  const events: FightEvent[] = [];
  let ticks = 0;
  for (; ticks < 500 && kindOf(b.me) === 'grandmaUmbrellaFlight'; ticks++) events.push(...stepRound(b, input(ticks)));
  return { events, ticks };
}
function withoutGrant(id: string, drops: readonly string[]): FighterRegistry {
  const base = FIGHTERS.descriptor('grandma');
  const descriptor: FighterDescriptor = { ...base, id, grants: base.grants.filter(grant => !drops.includes(grant)) };
  return defineFighterRegistry([FIGHTERS.descriptor('boxer'), descriptor]);
}

interface AiFixture { state: Fight; session: FightSession; grandma: Fighter; target: Fighter; seat: Seat }
function grandmaFight(seat: Seat, gap: number, options: { difficulty?: Difficulty; registry?: FighterRegistry; id?: string; onLeft?: boolean; casterX?: number } = {}): AiFixture {
  const difficulty = options.difficulty ?? 'street';
  const registry = options.registry ?? FIGHTERS;
  const id = options.id ?? 'grandma';
  const match: MatchConfig = seat === 'p1'
    ? { p1: id, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
    : { p1: 'boxer', p2: id, controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState(difficulty, false, match, registry);
  state.phase = 'fighting'; state.countdown = 0;
  const grandma = state[seat === 'p1' ? 'player' : 'worker'];
  const target = state[seat === 'p1' ? 'worker' : 'player'];
  const onLeft = options.onLeft ?? true;
  grandma.x = options.casterX ?? (onLeft ? 400 : 1000);
  target.x = grandma.x + (onLeft ? gap : -gap);
  grandma.facing = onLeft ? 1 : -1; target.facing = -grandma.facing as 1 | -1;
  const session = new FightSession(difficulty, false, state, undefined, undefined, registry);
  return { state, session, grandma, target, seat };
}
function targetWalkToward(fixture: AiFixture): FightInput {
  const toRight = fixture.grandma.x > fixture.target.x;
  return frame({ right: toRight, left: !toRight });
}
function aiStep(f: AiFixture, targetInput: FightInput): FightEvent[] {
  if (f.seat === 'p2') f.session.stepFrame(targetInput);
  else f.session.stepRound({ p1: idleFightInput(), p2: targetInput });
  return [...(f.state.events as FightEvent[])];
}
/** One real walking step with Grandma stunned establishes the observed advancing read for the next policy step. */
function primeAdvancing(f: AiFixture): void {
  f.grandma.stun = 0.2;
  aiStep(f, targetWalkToward(f));
  f.grandma.stun = 0;
}
/** Stage Grandma and a challenger inside the mid-range flight corridor (near her rear wall where noted). */
function boxedFlightFixture(seat: Seat, difficulty: Difficulty, options: { gap?: number; wallGap?: number; registry?: FighterRegistry; id?: string } = {}): AiFixture {
  const gap = options.gap ?? 600, wallGap = options.wallGap ?? 120;
  const onLeft = seat === 'p1';
  // Grandma on the left faces right; her rear wall is the left wall. Seat p2/facing-left mirrors it.
  const casterX = onLeft ? combatData.arena.minX + wallGap : combatData.arena.maxX - wallGap;
  return grandmaFight(seat, gap, { difficulty, onLeft, casterX, registry: options.registry, id: options.id });
}

test('Umbrella Flight joins the catalog, Grandma grant and policy with registered measured poses and shared props', () => {
  assert.equal((ATTACK_IDS as readonly string[]).includes('grandmaUmbrellaFlight'), true);
  assert.deepEqual(GRANDMA_ATTACK_IDS, ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaLowTumble', 'grandmaTrolleyWrap', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang']);
  assert.deepEqual(fighterAttackGrants('grandma'), BASE_GRANTS);
  assert.deepEqual(FIGHTERS.descriptor('grandma').grants, ['walk', 'crouch', 'block', ...BASE_GRANTS]);
  assert.equal(FIGHTERS.descriptor('grandma').art.poses, GRANDMA_POSE_REGISTRATION);
  assert.equal(RULES_IDENTITY_VERSION, 181);
  assert.ok((GRANDMA_ATTACKS as readonly string[]).includes('grandmaUmbrellaFlight'));
  assert.deepEqual(policyPaths('grandma', 'p1'), GRANDMA_POLICY_PATHS);
  assert.ok(GRANDMA_POLICY_PATHS.some(path => path.length === 1 && path[0] === 'grandmaUmbrellaFlight'));
  assert.deepEqual(meleeRoute('grandmaUmbrellaFlight'), { stance: 'standing', entry: 'standalone', transition: 'hold' });
  assert.equal(RANGED_ATTACK_IDS.includes('grandmaUmbrellaFlight'), true, 'flight deals no contact damage: active cels carry no strike');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('grandmaUmbrellaFlight')), false);
  const move = moves.grandmaUmbrellaFlight;
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'windup', 'windup', 'active', 'active', 'settle', 'recovery', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.pose), [0, 1, 1, 1, 1, 0, 2, 3]);
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.13, 0.08, 0.08, 1.2, 0.2, 0.13, 0.1, 0.15]);
  assert.ok(Math.abs(move.windup - 0.29) < 1e-9); assert.ok(Math.abs(move.active - 1.4) < 1e-9); assert.ok(Math.abs(move.recovery - 0.38) < 1e-9);
  assert.equal(move.damage, 0); assert.equal(move.push, 0); assert.equal(move.hitstun, 0);
  assert.ok(move.cels.every(cel => cel.hit.length === 0), 'every cel stays contactless');
  assert.equal(strikeAt('grandmaUmbrellaFlight', move.windup + 0.1), 0, 'the active window exists without a hit zone');
  assert.equal(combatData.geometry.grandmaUmbrellaFlight.length, 4);
  for (const kind of BASE_GRANTS.slice(0, -1)) {
    assert.ok(GRANDMA_ATTACK_IDS.includes(kind as never) && fighterAttackGrants('grandma').includes(kind as never), `${kind} stays granted`);
  }
  assert.ok(fighterSpriteCategories('grandma').includes('grandmaUmbrellaFlight'));
  assert.ok(fighterSpriteCategories('grandma').includes('umbrellaOpen') && fighterSpriteCategories('grandma').includes('umbrellaClosed'));
  assert.deepEqual(combatData.umbrellaFlight, { steerSpeed: 700, climbSpeed: 180, ceiling: 140, floorAltitude: 20, liftoffAltitude: 56 });
  const bounds = umbrellaFlightBoundaries(moves);
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;
  assert.ok(near(bounds.openEnd, 0.13) && near(bounds.startup, 0.29) && near(bounds.steerEnd, 1.49) && near(bounds.descentEnd, 1.69) && near(bounds.landingEnd, 1.82) && near(bounds.total, 2.07));
  assert.equal(poseLimitFor('grandmaUmbrellaFlight'), 3);
  assert.equal(UMBRELLA_FLIGHT_TRACK.length, move.cels.length);
  assert.deepEqual(UMBRELLA_FLIGHT_TRACK.map(entry => entry?.prop ?? null), ['open', 'open', 'open', 'open', 'open', 'open', 'closed', null]);
  assert.deepEqual(UMBRELLA_FLIGHT_POSE_GRIPS, [[375, 69], [303, 35], [398, 335], [425, 1357]]);
});

function poseLimitFor(kind: 'grandmaUmbrellaFlight'): number {
  return GRANDMA_POSE_REGISTRATION.clips[kind] && 'poses' in GRANDMA_POSE_REGISTRATION.clips[kind]! ? GRANDMA_POSE_REGISTRATION.clips[kind].poses.length - 1 : -1;
}

test('the four flight poses and ledger match the pinned handoff, lossless WebP files and #1134 calibration', () => {
  assert.deepEqual(characterRecords.map(entry => entry.index), [0, 1, 2, 3]);
  assert.deepEqual(characterRecords.map(entry => entry.pose), ['flight-land', 'flight-up', 'umb-ready', 'idle-a']);
  for (const entry of characterRecords) {
    assert.equal(entry.source_revision, SOURCE_REVISION);
    assert.equal(entry.rgba_matches_source, true);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(sha256(source), entry.source_sha256, `${entry.pose}: pinned source hash`);
    assert.equal(entry.source_sha256, pinnedSums.get(`poses/${entry.pose}.png`), `${entry.pose}: handoff checksum`);
    const bytes = readFileSync(new URL(`../../${entry.runtime}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP');
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L');
    assert.equal(sha256(bytes), entry.runtime_sha256);
    assert.deepEqual(MANIFEST.grandmaUmbrellaFlight![entry.index], {
      width: entry.registration.width, height: entry.registration.height,
      anchorX: entry.registration.anchorX, anchorY: entry.registration.anchorY, scale: entry.registration.scale,
    });
    assert.deepEqual(combatData.geometry.grandmaUmbrellaFlight[entry.index], scaleBoxes(entry.hurt!), `${entry.pose}: measured hurt scales by #1134`);
    assert.equal(registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaUmbrellaFlight', entry.index).frame, entry.index);
  }
  assert.deepEqual(MANIFEST.grandmaUmbrellaFlight![2], MANIFEST.grandmaUmbrellaPop![0], 'closed fold reuses the approved umb-ready registration');
  assert.deepEqual(MANIFEST.grandmaUmbrellaFlight![3], MANIFEST.grandma![0], 'stance return reuses the approved idle-a registration');
  assert.equal(UMBRELLA_PROPS.open.set, 'umbrellaOpen');
  assert.notEqual(MANIFEST.grandmaUmbrellaFlight![0]!.width, MANIFEST.umbrellaOpen![0]!.width);
  assert.notEqual(MANIFEST.grandmaUmbrellaFlight![1]!.width, MANIFEST.grandmaUmbrellaFlight![0]!.width);
  const s = createFightState('street', false, { p1: 'grandma', p2: 'grandma', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  assert.deepEqual(s.umbrellaFlight, { slots: { player: null, worker: null } });
  resetUmbrellaFlightState(s);
  assert.equal(umbrellaReady(s, 'p1') && umbrellaReady(s, 'p2'), true);
});

test('the chord starts on both seats and facings while every existing Grandma command keeps priority and denied states refuse it', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const b = branch(seat, 320, { onLeft });
      playChord(b);
      assert.equal(kindOf(b.me), 'grandmaUmbrellaFlight', `${seat} ${onLeft ? 'right' : 'left'}: Forward → Back + Rear Kick starts`);
      assert.equal(b.me.action?.exec, 1);
      assert.equal(b.me.crouch, false);
      b.round.dispose();
    }
  }
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 320);
    const facing = b.me.facing;
    const forward = facing === 1 ? 'right' : 'left', back = facing === 1 ? 'left' : 'right';
    // Plain Rear Kick keeps the standing boot; Down + Rear Kick keeps the low sweep.
    stepRound(b, frame({}, [press('rearKick')]));
    assert.equal(kindOf(b.me), 'grandmaBoot', `${seat}: plain Rear Kick keeps the boot`);
    while (b.me.action) stepRound(b, idle());
    stepRound(b, frame({ down: true }, [dirEvent({ [forward]: true })]));
    stepRound(b, frame({ down: true }, [dirEvent({})]));
    stepRound(b, frame({ down: true }, [dirEvent({ [back]: true })]));
    stepRound(b, frame({ down: true }, [dirEvent({})]));
    stepRound(b, frame({ down: true }, [press('rearKick')]));
    assert.equal(kindOf(b.me), 'grandmaLowSweep', `${seat}: held Down + Rear Kick keeps the low sweep`);
    while (b.me.action) { stepRound(b, frame({ down: true })); }
    // Forward → Back + Light / Heavy stay Umbrella Pop / Stool Backflip.
    for (const [button, expected] of [['light', 'grandmaUmbrellaPop'], ['heavy', 'grandmaStoolBackflip']] as const) {
      for (const sample of [frame({}, [dirEvent({ [forward]: true })]), frame({}, [dirEvent({})]),
        frame({}, [dirEvent({ [back]: true })]), frame({}, [dirEvent({})]), frame({}, [press(button)])]) stepRound(b, sample);
      assert.equal(kindOf(b.me), expected, `${seat}: Forward → Back + ${button} keeps ${expected}`);
      while (b.me.action) stepRound(b, idle());
    }
    // Back → Forward + Light stays Ticket; Forward → Forward + Heavy stays Queue.
    for (const sample of [frame({}, [dirEvent({ [back]: true })]), frame({}, [dirEvent({})]),
      frame({}, [dirEvent({ [forward]: true })]), frame({}, [dirEvent({})]), frame({}, [press('light')])]) stepRound(b, sample);
    assert.equal(kindOf(b.me), 'grandmaTicket', `${seat}: Back → Forward + Light keeps Ticket`);
    while (b.me.action) stepRound(b, idle());
    for (const sample of [frame({}, [dirEvent({ [forward]: true })]), frame({}, [dirEvent({})]),
      frame({}, [dirEvent({ [forward]: true })]), frame({}, [dirEvent({})]), frame({}, [press('heavy')])]) stepRound(b, sample);
    assert.equal(kindOf(b.me), 'grandmaQueue', `${seat}: Forward → Forward + Heavy keeps Queue`);
    while (b.me.action) stepRound(b, idle());
    b.round.dispose();
    // Denied: Forward held, Down, Up, guard, both sides and stale history refuse without starting.
    const chordWithPress = (facing: 1 | -1, pressHeld: Partial<ReturnType<typeof directionFrame>>, pressEvents: InputEvent[] = [press('rearKick')]): FightInput[] => {
      const fwd = facing === 1 ? 'right' : 'left', back = facing === 1 ? 'left' : 'right';
      return [frame({}, [dirEvent({ [fwd]: true })]), frame({}, [dirEvent({})]),
        frame({}, [dirEvent({ [back]: true })]), frame({}, [dirEvent({})]),
        frame(pressHeld, pressEvents, ['rearKick'])];
    };
    const deniedCases: [string, Partial<ReturnType<typeof directionFrame>>, InputEvent[]][] = [
      ['Forward held', { [forward]: true } as Partial<ReturnType<typeof directionFrame>>, [press('rearKick')]],
      ['Down held', { down: true }, [press('rearKick')]],
      ['Up held', { up: true }, [press('rearKick')]],
      ['guard held', { block: true }, [press('rearKick')]],
      ['both sides held', { left: true, right: true }, [press('rearKick')]],
    ];
    for (const [label, heldAtPress, events] of deniedCases) {
      const d = branch(seat, 320);
      for (const sample of chordWithPress(d.me.facing, heldAtPress, events)) stepRound(d, sample);
      assert.notEqual(kindOf(d.me), 'grandmaUmbrellaFlight', `${seat}: ${label} refuses the chord`);
      d.round.dispose();
    }
    const stale = branch(seat, 320);
    stepRound(stale, frame({}, [dirEvent({ [forward]: true })]));
    stepRound(stale, frame({}, [dirEvent({})]));
    for (let i = 0; i < 45; i++) stepRound(stale, idle());
    stepRound(stale, frame({}, [dirEvent({ [back]: true })]));
    stepRound(stale, frame({}, [dirEvent({})]));
    stepRound(stale, frame({}, [press('rearKick')], ['rearKick']));
    assert.notEqual(kindOf(stale.me), 'grandmaUmbrellaFlight', `${seat}: stale Forward → Back history refuses the chord`);
    stale.round.dispose();
    // Airborne rejects through the shared gate.
    const air = branch(seat, 320);
    air.me.y = 120;
    assert.equal(new AbilityGate().allows(air.s, seat, 'grandmaUmbrellaFlight'), false, `${seat}: airborne press refused`);
    air.round.dispose();
  }
  // Missing grant never starts; away umbrella refuses; reset restores.
  const noGrant = branch('p1', 320, { registry: withoutGrant('grandma-no-flight', ['grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang']), grandmaId: 'grandma-no-flight' });
  playChord(noGrant);
  assert.notEqual(kindOf(noGrant.me), 'grandmaUmbrellaFlight', 'missing grant never starts flight');
  noGrant.round.dispose();
  const away = branch('p1', 320);
  setUmbrellaAvailability(away.s, 'p1', 'away');
  playChord(away);
  assert.notEqual(kindOf(away.me), 'grandmaUmbrellaFlight', 'away shared umbrella refuses flight');
  resetUmbrellaState(away.s);
  for (const sample of chordSteps(away.me.facing)) stepRound(away, sample);
  assert.equal(kindOf(away.me), 'grandmaUmbrellaFlight', 'reset umbrella slot allows the chord');
  away.round.dispose();
});

test('manual flight: neutral timeout lands at the same spot and holding Rear Kick arms an early release descent', () => {
  // Quick tap: no held button at lift-off, full bounded airtime then landing at the same x.
  const quick = branch('p1', 520);
  const startX = quick.me.x;
  playChord(quick, false);
  assert.equal(kindOf(quick.me), 'grandmaUmbrellaFlight');
  const startEvents = stepRound(quick, idle());
  const { events, ticks } = runFlightToEnd(quick, () => idle());
  assert.ok(ticks * STEP_SECONDS > 1.5, `bounded airtime lasts to the cap (ticks ${ticks})`);
  assert.ok(events.some(event => event.type === 'land'), 'touchdown emits the land event');
  assert.equal(quick.me.y, 0);
  assert.equal(quick.me.x, startX, 'neutral flight lands at the same horizontal destination');
  assert.equal(quick.me.action, null, 'action ends after landing and fold-away recovery');
  assert.equal(quick.s.umbrellaFlight.slots.player, null);
  assert.ok(!startEvents.some(event => event.type === 'hit'), 'flight deals no contact');
  quick.round.dispose();

  // Held Rear Kick through lift-off, steering forward/up, then release mid-flight descends early.
  const held = branch('p1', 500);
  const x0 = held.me.x;
  playChord(held, true);
  assert.equal(kindOf(held.me), 'grandmaUmbrellaFlight');
  for (let i = 0; i < 90; i++) stepRound(held, holdFrame({ right: true, up: true }));
  assert.equal(kindOf(held.me), 'grandmaUmbrellaFlight');
  assert.equal(held.s.umbrellaFlight.slots.player?.holdArmed, true, 'held command arms early release');
  const beforeReleaseX = held.me.x, beforeReleaseY = held.me.y;
  assert.ok(beforeReleaseX > x0 + 100 && beforeReleaseY > 90, 'manual steering moves right and climbs');
  assert.equal(held.me.facing, 1, 'facing remains toward the rival in front');
  // Release the command: descent starts at the current horizontal destination.
  stepRound(held, frame({}));
  assert.equal(held.s.umbrellaFlight.slots.player?.descending, true, 'releasing Rear Kick starts the descent');
  const releasedX = held.me.x;
  const early = runFlightToEnd(held);
  assert.ok(early.ticks * STEP_SECONDS < 1.0, 'early release shortens the flight');
  assert.equal(held.me.y, 0);
  assert.equal(held.me.x, releasedX, 'lands at the current horizontal destination');
  assert.equal(held.me.facing, 1, 'landing keeps facing the rival in front');
  assert.equal(held.me.action, null);
  // After landing recovery she can start a ranged special facing the rival.
  const ticketInput = [
    frame({}, [dirEvent({ left: true })]), frame({}, [dirEvent({})]),
    frame({}, [dirEvent({ right: true })]), frame({}, [dirEvent({})]),
    frame({}, [press('light')]),
  ];
  for (const sample of ticketInput) stepRound(held, sample);
  assert.equal(kindOf(held.me), 'grandmaTicket', 'Ticket No. 111 follows the flight after recovery');
  held.round.dispose();
});

test('flight stays inside the arena and altitude band, lands at either wall, and is vulnerable in startup and landing', () => {
  // Altitude ceiling / floor and horizontal wall clamps.
  const b = branch('p1', 900);
  playChord(b, true);
  // Hold right + up through the whole cap to reach height ceiling and the right wall would take >1.5s;
  // first test ceiling/floor within reach, then wall from a wall-adjacent start.
  for (let i = 0; i < 40; i++) stepRound(b, holdFrame({ up: true }));
  assert.ok(b.me.y <= combatData.umbrellaFlight.ceiling + 1e-9, 'altitude never exceeds the ceiling');
  for (let i = 0; i < 80; i++) stepRound(b, holdFrame({ down: true }));
  assert.ok(b.me.y >= combatData.umbrellaFlight.floorAltitude - 1e-9, 'steering keeps the floor altitude minimum');
  for (let i = 0; i < 200 && kindOf(b.me) === 'grandmaUmbrellaFlight'; i++) stepRound(b, idle());
  assert.equal(b.me.y, 0);
  b.round.dispose();

  // Reach the right wall from the arena centre within the bounded cap, release and land on the wall.
  for (const side of ['left', 'right'] as const) {
    const wall = branch('p1', 600);
    playChord(wall, true);
    const dir = side === 'right' ? 'right' : 'left';
    for (let i = 0; i < 220 && kindOf(wall.me) === 'grandmaUmbrellaFlight' && wall.s.umbrellaFlight.slots.player?.descending !== true; i++) {
      stepRound(wall, holdFrame({ [dir]: true }));
      if (wall.me.x === (side === 'right' ? combatData.arena.maxX : combatData.arena.minX)) break;
    }
    assert.equal(wall.me.x, side === 'right' ? combatData.arena.maxX : combatData.arena.minX, `${side}: reaches the legal arena wall`);
    for (let i = 0; i < 200 && kindOf(wall.me) === 'grandmaUmbrellaFlight'; i++) stepRound(wall, idle());
    assert.equal(wall.me.x, side === 'right' ? combatData.arena.maxX : combatData.arena.minX, `${side}: lands at the wall`);
    assert.equal(wall.me.y, 0);
    wall.round.dispose();
  }

  // Startup vulnerability: a jab in the opening open cel interrupts and clears the prop/state.
  const startup = branch('p1', 150);
  startup.me.x = 600; startup.other.x = 750; startup.me.facing = 1; startup.other.facing = -1;
  playChord(startup, true);
  assert.equal(kindOf(startup.me), 'grandmaUmbrellaFlight');
  assert.ok(umbrellaPropForFighter(startup.me, moves), 'open prop shows during startup');
  let interrupted = false;
  for (let i = 0; i < 12 && !interrupted; i++) {
    const ev = stepRound(startup, holdFrame({ right: true }), frame({}, [press('leadKick')]));
    interrupted = ev.some(event => event.type === 'hit' && event.target === 'player');
  }
  assert.equal(interrupted, true, 'startup can be interrupted by an ordinary normal');
  assert.equal(startup.me.action, null);
  assert.equal(umbrellaPropForFighter(startup.me, moves), null, 'prop clears with the interruption');
  assert.equal(startup.s.umbrellaFlight.slots.player, null);
  assert.equal(startup.s.umbrella.slots.player.availability, 'held');
  while (startup.me.reaction || startup.me.stun > 0) stepRound(startup, idle());
  for (const sample of chordSteps(startup.me.facing, false)) stepRound(startup, sample);
  assert.equal(kindOf(startup.me), 'grandmaUmbrellaFlight', 'fresh chord works after interruption');
  startup.round.dispose();

  // Landing recovery vulnerability: after touchdown the grounded landing pose can be hit before control returns.
  const landing = branch('p1', 150);
  landing.me.x = 600; landing.other.x = 750; landing.me.facing = 1; landing.other.facing = -1;
  playChord(landing, true);
  // Hold through lift-off, then release the command so the descent starts near the same spot.
  while (landing.s.umbrellaFlight.slots.player?.descending !== true && landing.me.action && landing.me.action.time < 0.45) stepRound(landing, holdFrame({}));
  stepRound(landing, idle());
  assert.equal(landing.s.umbrellaFlight.slots.player?.descending, true);
  while (landing.me.y > 0 && landing.me.action) stepRound(landing, idle());
  assert.equal(landing.me.y, 0);
  assert.equal(kindOf(landing.me), 'grandmaUmbrellaFlight');
  let landingHit = false;
  for (let i = 0; i < 30 && !landingHit && kindOf(landing.me) === 'grandmaUmbrellaFlight'; i++) {
    const ev = stepRound(landing, idle(), frame({}, [press('leadKick')]));
    landingHit = ev.some(event => event.type === 'hit' && event.target === 'player');
  }
  assert.equal(landingHit, true, 'landing recovery is vulnerable');
  assert.equal(landing.me.action, null);
  landing.round.dispose();

  // Mid-flight interruption: a normal reaching her low flight clears the action, prop and record;
  // gravity brings her body down and the umbrella returns to held for a fresh chord after recovery.
  const mid = branch('p1', 150);
  mid.me.x = 600; mid.other.x = 750; mid.me.facing = 1; mid.other.facing = -1;
  playChord(mid, true);
  // Pass lift-off, steer down to the low flight band, then hit with a standing lead kick.
  for (let i = 0; i < 80 && kindOf(mid.me) === 'grandmaUmbrellaFlight'; i++) stepRound(mid, holdFrame({ down: true }));
  assert.equal(kindOf(mid.me), 'grandmaUmbrellaFlight');
  assert.ok(mid.me.y > 0 && mid.me.y <= 100, `low flight band altitude ${mid.me.y}`);
  let midHit = false;
  for (let i = 0; i < 30 && !midHit && kindOf(mid.me) === 'grandmaUmbrellaFlight'; i++) {
    const ev = stepRound(mid, holdFrame({ down: true }), frame({}, [press('leadKick')]));
    midHit = ev.some(event => event.type === 'hit' && event.target === 'player');
  }
  assert.equal(midHit, true, 'a reaching normal interrupts the low flight');
  assert.equal(mid.me.action, null);
  assert.equal(umbrellaPropForFighter(mid.me, moves), null);
  assert.equal(mid.s.umbrellaFlight.slots.player, null);
  assert.equal(mid.s.umbrella.slots.player.availability, 'held');
  for (let i = 0; i < 240 && (mid.me.y > 0 || mid.me.reaction || mid.me.stun > 0); i++) stepRound(mid, idle());
  assert.equal(mid.me.y, 0, 'the interrupted body falls cleanly to the floor');
  for (const sample of chordSteps(mid.me.facing, false)) stepRound(mid, sample);
  assert.equal(kindOf(mid.me), 'grandmaUmbrellaFlight', 'control returns and a fresh chord starts after the interruption');
  mid.round.dispose();
});

test('flight crosses the rival without contact damage and updates facing; KO/round end still descends cleanly', () => {
  const over = branch('p1', 320);
  const hpOther = over.other.hp;
  playChord(over, true);
  // Fly high over the rival to the far side.
  for (let i = 0; i < 90; i++) {
    const ev = stepRound(over, holdFrame({ right: true, up: true }));
    assert.equal(ev.some(event => event.type === 'hit' || event.type === 'block'), false, 'flight never creates contact events');
  }
  assert.ok(over.me.x > over.other.x, 'flew past the rival');
  assert.equal(over.me.facing, -1, 'faces the rival from behind');
  assert.equal(over.other.x, 920, 'the rival is not pushed during the airborne crossing');
  assert.equal(over.other.hp, hpOther, 'flight deals no damage');
  for (let i = 0; i < 240 && over.me.action; i++) stepRound(over, idle());
  assert.equal(over.me.y, 0);
  assert.equal(over.other.hp, hpOther);
  over.round.dispose();
  const mirrorRound = createPvPRound({ p1: 'boxer', p2: 'grandma', p2Controller: 'human' }, FIGHTERS);
  const ms = begin(mirrorRound);
  ms.player.x = 920; ms.worker.x = 600; ms.player.facing = -1; ms.worker.facing = 1;
  mirrorRound.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  const mb: Round = { round: mirrorRound, s: ms, me: ms.worker, other: ms.player, seat: 'p2', meSlot: 'worker', otherSlot: 'player' };
  playChord(mb, true);
  for (let i = 0; i < 90; i++) stepRound(mb, holdFrame({ left: true, up: true }));
  assert.ok(mb.me.x < mb.other.x, 'P2 Grandma crossed the rival moving screen-left');
  assert.equal(mb.me.facing, 1, 'P2 faces the rival from the far side');
  assert.equal(mb.other.hp, mb.other.maxHp);
  for (let i = 0; i < 240 && mb.me.action; i++) stepRound(mb, idle());
  assert.equal(mb.me.y, 0);
  mirrorRound.dispose();

  // Round end during flight: the surviving flight still descends and the ending does not hang on altitude.
  const end = branch('p1', 400);
  end.me.x = 600; end.other.x = 1000; end.me.facing = 1; end.other.facing = -1;
  playChord(end, true);
  assert.equal(kindOf(end.me), 'grandmaUmbrellaFlight');
  for (let i = 0; i < 30; i++) stepRound(end, holdFrame({ up: true }));
  assert.ok(end.me.y > 0);
  end.other.hp = 0;
  for (let i = 0; i < 600 && end.s.phase !== 'win' && end.s.phase !== 'loss' && end.s.phase !== 'draw'; i++) {
    stepRound(end, idle());
    if (end.s.phase === 'ending' && end.s.ending?.stage === 'fall' && end.me.y === 0 && end.me.action === null) {
      // keep stepping through fall/ko/fade to the result
    }
  }
  assert.equal(end.me.action, null, 'flight resolves cleanly on round end');
  assert.equal(end.me.y, 0);
  assert.ok(['win', 'loss', 'draw'].includes(end.s.phase), 'ending reaches its result without hanging on altitude');
  end.round.dispose();

  // Reset helper clears live slots and the shared umbrella returns to held.
  const s = createFightState('street', false, { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  s.phase = 'fighting'; s.countdown = 0;
  assert.deepEqual(s.umbrellaFlight, { slots: { player: null, worker: null } });
  const gate = new AbilityGate();
  Object.assign(s.umbrellaFlight.slots, { player: { owner: 'player', holdArmed: false, latched: false, descending: false, descendFrom: 0, targetX: null } });
  assert.equal(gate.allows(s, 'p1', 'grandmaUmbrellaFlight'), true);
  s.umbrella.slots.player.availability = 'away';
  assert.equal(gate.allows(s, 'p1', 'grandmaUmbrellaFlight'), false, 'shared umbrella availability gates flight');
});

test('snapshot, Free Practice moment copy and replay continue live steering and descent', () => {
  const match: MatchConfig = { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', true, match, FIGHTERS);
  state.phase = 'fighting'; state.resume = 'fighting'; state.countdown = 0;
  state.player.x = 600; state.player.facing = 1; state.worker.x = 1000; state.worker.facing = -1;
  state.training.dummy = 'idle';
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  for (const sample of chordSteps(1, true)) session.stepFrame(sample);
  for (let i = 0; i < 80; i++) session.stepFrame(holdFrame({ right: true, up: true }));
  assert.equal(kindOf(state.player), 'grandmaUmbrellaFlight');
  assert.ok(state.player.x > 750 && state.player.y > 80);
  const liveFlight = structuredClone(state.umbrellaFlight);
  const file = serializeTrainingSnapshot(state, { speed: 1, hitboxes: false });
  const parsed = parseTrainingSnapshot(file, { fighters: FIGHTERS });
  assert.deepEqual(parsed.state.umbrellaFlight, state.umbrellaFlight, 'the moment carries the live flight record');
  const restored = restoreTrainingSnapshot(parsed);
  const reference = copyTraining(state);
  for (let i = 0; i < 180; i++) {
    sessionOf(reference).stepFrame(idleFightInput());
    sessionOf(restored).stepFrame(idleFightInput());
    assert.deepEqual(restored.umbrellaFlight, reference.umbrellaFlight, `flight restore step ${i}`);
    assert.deepEqual(umbrellaPropForFighter(restored.player, moves), umbrellaPropForFighter(reference.player, moves), `prop restore step ${i}`);
    assert.deepEqual(restored, reference, `state restore step ${i}`);
  }
  assert.equal(restored.player.action, null);
  assert.equal(restored.player.y, 0);
  assert.deepEqual(parsed.state.umbrellaFlight, liveFlight);
  // Legacy files without the field load both slots idle; forged state without its action is refused.
  const json = JSON.parse(file) as { state: { umbrellaFlight?: unknown } };
  delete json.state.umbrellaFlight;
  const legacy = parseTrainingSnapshot(JSON.stringify(json), { fighters: FIGHTERS });
  assert.deepEqual(legacy.state.umbrellaFlight, { slots: { player: null, worker: null } });
  const forged = JSON.parse(file) as { state: { umbrellaFlight: { slots: { player: unknown } } } };
  forged.state.umbrellaFlight.slots.player = { owner: 'worker', holdArmed: false, latched: false, descending: false, descendFrom: 0, targetX: null };
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(forged), { fighters: FIGHTERS }), /владелец|owner/);
  session.dispose();

  // Mid-descent restore.
  const descentState = createFightState('street', true, match, FIGHTERS);
  descentState.phase = 'fighting'; descentState.resume = 'fighting'; descentState.countdown = 0;
  descentState.player.x = 600; descentState.player.facing = 1; descentState.worker.x = 1000; descentState.worker.facing = -1;
  const descentSession = new FightSession('street', true, descentState, undefined, undefined, FIGHTERS);
  for (const sample of chordSteps(1, true)) descentSession.stepFrame(sample);
  for (let i = 0; i < 80 && descentState.umbrellaFlight.slots.player?.descending !== true; i++) descentSession.stepFrame(holdFrame({ right: true, up: true }));
  for (let i = 0; i < 8; i++) descentSession.stepFrame(idleFightInput());
  assert.equal(descentState.umbrellaFlight.slots.player?.descending, true);
  assert.ok(descentState.player.y > 0);
  const descentFile = serializeTrainingSnapshot(descentState, { speed: 1, hitboxes: false });
  const descentRestored = restoreTrainingSnapshot(parseTrainingSnapshot(descentFile, { fighters: FIGHTERS }));
  const descentReference = copyTraining(descentState);
  for (let i = 0; i < 120; i++) {
    sessionOf(descentReference).stepFrame(idleFightInput());
    sessionOf(descentRestored).stepFrame(idleFightInput());
    assert.deepEqual(descentRestored, descentReference, `descent restore step ${i}`);
  }
  assert.equal(descentRestored.player.action, null);
  assert.equal(descentRestored.player.y, 0);
  descentSession.dispose();

  // Free Practice moment copy round-trips mid-flight.
  const practice = prepareFreePractice({ player: 'grandma', dummy: 'boxer' }, 'idle');
  const practiceSession = sessionOf(practice);
  practice.player.x = 600; practice.player.facing = 1; practice.worker.x = 1050; practice.worker.facing = -1;
  practiceSession.stepFrame(idle());
  for (const sample of chordSteps(1, true)) practiceSession.stepFrame(sample);
  for (let i = 0; i < 40; i++) practiceSession.stepFrame(holdFrame({ right: true }));
  assert.equal(kindOf(practice.player), 'grandmaUmbrellaFlight');
  const moment = copyTraining(practice);
  const file2 = serializeTrainingSnapshot(practice, { speed: 1, hitboxes: false });
  const restoredPractice = restoreTrainingSnapshot(parseTrainingSnapshot(file2, { fighters: FIGHTERS }));
  const hpBefore = practice.worker.hp;
  for (let i = 0; i < 200; i++) {
    sessionOf(moment).stepFrame(idleFightInput());
    sessionOf(restoredPractice).stepFrame(idleFightInput());
    assert.deepEqual(restoredPractice, moment, `practice flight copy step ${i}`);
  }
  assert.equal(practice.worker.hp, hpBefore, 'flight copy never deals contact damage');
  practiceSession.dispose();

  // Real serialized replay with held Rear Kick release and steering reproduces the same flight.
  const replayMatch: MatchConfig = { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const live = new FightSession('street', false, undefined, undefined, replayMatch, FIGHTERS);
  const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: live.state.training.dummy, match: replayMatch, build: 'umbrella-flight-test' }, live.profile());
  live.start();
  recorder.transition('start');
  const script: FightInput[] = [];
  for (let i = 0; i < 210; i++) script.push(idle());
  script.push(...chordSteps(1, true));
  for (let i = 0; i < 70; i++) script.push(holdFrame({ right: true, up: true }));
  for (let i = 0; i < 180; i++) script.push(idle());
  let flightSeen = false, landSeen = false;
  for (const input of script) {
    live.stepFrame(input);
    recorder.record(live.state, input);
    const state = live.state as unknown as Fight;
    flightSeen ||= kindOf(state.player) === 'grandmaUmbrellaFlight';
    landSeen ||= state.player.y === 0 && kindOf(state.player) === 'grandmaUmbrellaFlight';
  }
  live.pause();
  recorder.transition('pause');
  const text = serializeFightReplay(recorder.snapshot(live.state, live.profile()));
  live.dispose();
  assert.equal(flightSeen, true);
  assert.equal(landSeen, true, 'the recording includes the touchdown recovery');
  const replay = parseFightReplay(text, { build: 'umbrella-flight-test' });
  assert.ok(replay.commands.some(command => command.kind === 'grandmaUmbrellaFlight'), 'the replay records the flight action');
  assert.ok(replay.inputs.some(entry => entry.buttons?.includes('rearKick')), 'held input is part of the replay');
  const check = checkFightReplay(replay, { build: 'umbrella-flight-test' });
  assert.equal(check.ok, true, check.mismatches.join('; '));
});

test('the named production grandma policy starts a legal relocation under pressure, hands back a window, and preserves priorities', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      const f = boxedFlightFixture(seat, difficulty);
      primeAdvancing(f);
      let started = false;
      for (let i = 0; i < 30 && !started; i++) {
        aiStep(f, targetWalkToward(f));
        started = kindOf(f.grandma) === 'grandmaUmbrellaFlight';
      }
      assert.equal(started, true, `${difficulty} ${seat}: boxed advancing target starts Umbrella Flight`);
      const startX = f.grandma.x;
      let landed = false, maxY = 0, minY = Infinity;
      for (let i = 0; i < 600 && kindOf(f.grandma) === 'grandmaUmbrellaFlight'; i++) {
        aiStep(f, targetWalkToward(f));
        maxY = Math.max(maxY, f.grandma.y);
        if (f.grandma.y > 0) minY = Math.min(minY, f.grandma.y);
        if (f.grandma.y === 0 && maxY > 0) landed = true;
      }
      assert.equal(landed, true, `${difficulty} ${seat}: CPU flight returns to the floor`);
      assert.ok(maxY > combatData.umbrellaFlight.liftoffAltitude, `${difficulty} ${seat}: CPU climbs before landing`);
      assert.ok(Math.abs(f.grandma.x - startX) > 300, `${difficulty} ${seat}: CPU relocates a useful distance (${Math.abs(f.grandma.x - startX).toFixed(1)})`);
      assert.ok(f.grandma.x >= combatData.arena.minX && f.grandma.x <= combatData.arena.maxX, `${difficulty} ${seat}: landing point is legal`);
      assert.equal(f.grandma.action, null);
      assert.ok(f.state.grandma[seat].specialPause >= grandmaPacing(difficulty).specialYield - 0.05,
        `${difficulty} ${seat}: flight charges the shared special reuse window`);
      // Real blow-back window: the CPU starts no attack during the shared special pause.
      const pause = f.state.grandma[seat].specialPause;
      const starts: string[] = [];
      for (let i = 0; i < Math.floor(pause * 120) - 4; i++) {
        aiStep(f, idle());
        if (f.grandma.action) starts.push(kindOf(f.grandma) ?? '');
      }
      assert.deepEqual(starts, [], `${difficulty} ${seat}: no immediate ranged follow-up during the hand-back window`);
      // The player can act immediately after landing control returns (usable response).
      assert.equal(f.grandma.action, null);
      f.session.dispose();
    }
  }
  // Boundaries and guards: flight only in its boxed advancing band with the grant and a held umbrella.
  for (const seat of ['p1', 'p2'] as const) {
    const approach = combatData.fighters.player.walk * STEP_SECONDS;
    const walkSteps = seat === 'p2' ? 2 : 1;
    for (const [gap, expected] of [[GRANDMA_FLIGHT_MIN_GAP - 0.1, false], [GRANDMA_FLIGHT_MIN_GAP + 0.1, true], [GRANDMA_FLIGHT_MAX_GAP - 0.1, true], [GRANDMA_FLIGHT_MAX_GAP + 0.1, false]] as const) {
      const f = boxedFlightFixture(seat, 'street', { gap: gap + approach * walkSteps });
      primeAdvancing(f);
      let started = false;
      for (let i = 0; i < 20 && !started; i++) {
        aiStep(f, targetWalkToward(f));
        started = kindOf(f.grandma) === 'grandmaUmbrellaFlight';
      }
      assert.equal(started, expected, `${seat}: flight band boundary at gap ${gap}`);
      f.session.dispose();
    }
    // Open arena mid-band pressure also selects the relocation (no wall-only gate).
    const open = grandmaFight(seat, 600, { onLeft: seat === 'p1' });
    open.grandma.x = 800; open.target.x = seat === 'p1' ? 1400 : 200;
    open.grandma.facing = seat === 'p1' ? 1 : -1; open.target.facing = -open.grandma.facing as 1 | -1;
    open.state.tactics[seat].plan = 1;
    primeAdvancing(open);
    let openFlight = false;
    for (let i = 0; i < 20 && !openFlight; i++) { aiStep(open, targetWalkToward(open)); openFlight = kindOf(open.grandma) === 'grandmaUmbrellaFlight'; }
    assert.equal(openFlight, true, `${seat}: advancing mid-band pressure starts flight in the open arena`);
    open.session.dispose();
    // A free stationary challenger in the band leaves the special-pool openings intact.
    const stationary = boxedFlightFixture(seat, 'street');
    let stationaryFlight = false;
    for (let i = 0; i < 10; i++) { aiStep(stationary, idle()); stationaryFlight ||= kindOf(stationary.grandma) === 'grandmaUmbrellaFlight'; }
    assert.equal(stationaryFlight, false, `${seat}: free stationary challenger in the band never triggers flight`);
    stationary.session.dispose();
    // A grounded challenger pinned on the arena wall inside the band triggers the relocation.
    const pinned = grandmaFight(seat, 620, { onLeft: false, casterX: 835 });
    assert.equal(pinned.target.x, combatData.arena.minX);
    pinned.state.tactics[seat].plan = 1;
    let pinnedFlight = false;
    for (let i = 0; i < 10 && !pinnedFlight; i++) { aiStep(pinned, idle()); pinnedFlight = kindOf(pinned.grandma) === 'grandmaUmbrellaFlight'; }
    assert.equal(pinnedFlight, true, `${seat}: wall-pinned challenger in the band triggers flight`);
    pinned.session.dispose();
    // A crouching or guarding challenger in the band never opens the flight corridor.
    for (const guardState of ['crouch', 'guard'] as const) {
      const held = guardState === 'crouch' ? frame({ down: true }) : frame({ block: true });
      const safe = boxedFlightFixture(seat, 'street');
      if (guardState === 'crouch') safe.target.crouch = true; else safe.target.blocking = true;
      let safeFlight = false;
      for (let i = 0; i < 30; i++) { aiStep(safe, held); safeFlight ||= kindOf(safe.grandma) === 'grandmaUmbrellaFlight'; }
      assert.equal(safeFlight, false, `${seat}: ${guardState} challenger in the band never triggers flight`);
      safe.session.dispose();
    }
    // Missing grant and away umbrella keep legal normal/special alternatives without flight.
    for (const registry of [withoutGrant('grandma-no-flight', ['grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang'])]) {
      const denied = boxedFlightFixture(seat, 'street', { registry, id: 'grandma-no-flight' });
      primeAdvancing(denied);
      let deniedFlight = false;
      const kinds = new Set<string>();
      for (let i = 0; i < 80; i++) {
        aiStep(denied, targetWalkToward(denied));
        if (denied.grandma.action) { kinds.add(denied.grandma.action.kind); deniedFlight ||= denied.grandma.action.kind === 'grandmaUmbrellaFlight'; }
      }
      assert.equal(deniedFlight, false, `${seat}: missing grant never starts flight`);
      assert.ok([...kinds].some(kind => (GRANDMA_ATTACKS as readonly string[]).includes(kind)), `${seat}: legal alternatives remain`);
      denied.session.dispose();
    }
  }
  // Priorities preserved: boxed advancing at the short Pop band keeps Umbrella Pop; boxed stationary in the Wrap band keeps Wrap.
  const popPriority = boxedFlightFixture('p2', 'street', { gap: 395 });
  primeAdvancing(popPriority);
  let popSeen = false;
  for (let i = 0; i < 20 && !popSeen; i++) {
    aiStep(popPriority, targetWalkToward(popPriority));
    popSeen = kindOf(popPriority.grandma) === 'grandmaUmbrellaPop';
  }
  assert.equal(popSeen, true, 'the short-range Umbrella Pop keeps its priority over flight');
  popPriority.session.dispose();
  const stoolPriority = boxedFlightFixture('p2', 'street', { gap: 550 });
  let stoolSeen = false, flightStoleStool = false;
  for (let i = 0; i < 30 && !stoolSeen; i++) {
    aiStep(stoolPriority, idle());
    stoolSeen = kindOf(stoolPriority.grandma) === 'grandmaStoolBackflip';
    flightStoleStool ||= kindOf(stoolPriority.grandma) === 'grandmaUmbrellaFlight';
  }
  assert.equal(stoolSeen, true, 'the boxed near-range Stool Backflip keeps its priority over flight');
  assert.equal(flightStoleStool, false);
  stoolPriority.session.dispose();
  const wrapRegistry = withoutGrant('grandma-no-ticket-wrap', ['grandmaTicket']);
  const stationaryWrap = grandmaFight('p2', 480, { onLeft: false, casterX: 1000, registry: wrapRegistry, id: 'grandma-no-ticket-wrap' });
  let stationaryFlight = false, stationaryAction: string | null = null;
  for (let i = 0; i < 40 && !stationaryAction; i++) {
    aiStep(stationaryWrap, idle());
    stationaryFlight ||= kindOf(stationaryWrap.grandma) === 'grandmaUmbrellaFlight';
    stationaryAction = kindOf(stationaryWrap.grandma) ?? null;
  }
  assert.equal(stationaryFlight, false, 'a stationary Boxer at Wrap-only spacing never triggers flight');
  assert.equal(stationaryAction, 'grandmaTrolleyWrap', 'the Wrap-only corridor keeps its existing opening');
  stationaryWrap.session.dispose();
  // Useful destination helper always returns a legal point with body clearance.
  const destState = createFightState('street', false, { p1: 'boxer', p2: 'grandma', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  destState.worker.x = 1250; destState.player.x = 650; destState.worker.facing = -1; destState.player.facing = 1;
  const dest = grandmaFlightDestinationX(destState, 'p2');
  assert.ok(dest >= combatData.arena.minX && dest <= combatData.arena.maxX);
  assert.ok(Math.abs(dest - destState.player.x) >= 165, 'the relocation point keeps body clearance from the rival');
});

test('the released MFC Queue Story route runs the CPU flight under pressure and keeps legal alternatives when denied', () => {
  const story = stageById('queue');
  assert.deepEqual(story.encounter, { kind: 'fight', opponent: 'Бабка', character: 'grandma', arena: 'mfc-queue' });
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const withFlight of [true, false]) {
      const id = withFlight ? 'grandma' : 'grandma-no-flight';
      const match: MatchConfig = { p1: 'boxer', p2: id, controllers: { p1: 'human', p2: 'ai' } };
      const registry = withFlight ? FIGHTERS : withoutGrant('grandma-no-flight', ['grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang']);
      const state = createFightState(difficulty, false, match, registry);
      const session = new FightSession(difficulty, false, state, undefined, undefined, registry);
      session.start();
      for (let i = 0; i < 2000 && state.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
      // Stage the boxed confrontation inside the released mfc-queue arena.
      state.player.x = 650; state.player.facing = 1;
      state.worker.x = 1250; state.worker.facing = -1;
      state.grandma.p2.seed = 0; state.grandma.p2.rngState = 0;
      state.grandma.p2.attackPause = 0.03; state.grandma.p2.specialPause = 0.03;
      let flightStarted = false, sawSteer = false, sawDescent = false, landed = false;
      const kinds = new Set<string>();
      for (let tick = 0; tick < 600 && state.phase === 'fighting'; tick++) {
        const toward = state.worker.x > state.player.x;
        const walking = frame({ right: toward, left: !toward });
        session.stepFrame(walking);
        if (state.worker.action) {
          kinds.add(state.worker.action.kind);
          if (state.worker.action.kind === 'grandmaUmbrellaFlight') flightStarted = true;
        }
        const live = state.umbrellaFlight.slots.worker;
        if (live && live.latched && !live.descending) sawSteer = true;
        if (live?.descending) sawDescent = true;
        if (flightStarted && state.worker.y === 0 && kindOf(state.worker) === 'grandmaUmbrellaFlight') landed = true;
        if (landed && state.worker.action === null) break;
      }
      if (withFlight) {
        assert.equal(flightStarted, true, `${difficulty}: named CPU starts Umbrella Flight on the live mfc-queue route`);
        assert.equal(sawSteer, true);
        assert.equal(sawDescent, true);
        assert.equal(landed, true);
      } else {
        assert.equal(kinds.has('grandmaUmbrellaFlight'), false, `${difficulty}: denied flight never starts in mfc-queue`);
        assert.ok([...kinds].some(kind => (GRANDMA_ATTACKS as readonly string[]).includes(kind)), `${difficulty}: CPU keeps legal alternatives`);
      }
      session.dispose();
    }
  }
});


test('the game camera frames the open umbrella prop and floor shadow with the full flight silhouette at the altitude ceiling', () => {
  const manifest = validateSpriteManifest(MANIFEST as never);
  const state = createFightState('street', false, { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, FIGHTERS);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 600; state.player.y = combatData.umbrellaFlight.ceiling; state.player.facing = 1;
  state.worker.x = 900; state.worker.facing = -1;
  state.player.action = { kind: 'grandmaUmbrellaFlight', time: 0.6, connected: false, exec: 1 };
  const framing = fightCameraFraming(state, manifest, 150, false, moves, FIGHTERS);
  assert.ok(framing.player, 'the player drawing plus prop envelope is framed');
  const camera = fitCamera(state, defaultCameraSettings().maxZoom, framing);
  const visible = visibleWorld(camera);
  assert.ok(camera.scale >= 1 - 1e-9 && camera.scale <= 1.16 + 1e-9, 'the flight stays within the camera scale contract');
  assert.ok(framing.player!.top >= visible.top - 1e-6, `open canopy top ${framing.player!.top.toFixed(1)} stays visible (view top ${visible.top.toFixed(1)})`);
  assert.ok(visible.bottom >= combatData.arena.ground + 30, `floor shadow band stays visible (view bottom ${visible.bottom.toFixed(1)})`);
  assert.ok(framing.player!.bottom <= visible.bottom + 1e-6, 'the full character silhouette stays inside the view');
});
