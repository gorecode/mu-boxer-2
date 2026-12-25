import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { combatData, ATTACK_IDS, GRANDMA_ATTACK_IDS, RANGED_ATTACK_IDS } from '../src/fight/combat-data.ts';
import {
  GRANDMA_ATTACKS, GRANDMA_POLICY_PATHS, GRANDMA_TROLLEY_MIN_GAP, grandmaReaches,
} from '../src/fight/grandma-brain.ts';
import { GRANDMA_POSE_REGISTRATION, registeredClipPose } from '../src/fight/pose-registration.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, fighterSpriteCategories, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { moves, strikeAt } from '../src/fight/moves.ts';
import { meleeRoute } from '../src/fight/commands.ts';
import { scaleBox, scaleBoxes, scaleGrandmaDistance } from '../src/fight/grandma-scale.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput, seatRuntime } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FightReplayRecorder, checkFightReplay, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { copyTraining } from '../src/fight/model.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import {
  TROLLEY_GEAR_OFFSET, TROLLEY_PROPS, TROLLEY_RIDE_TRACK, initialTrolleyState, resetTrolleyState,
  setTrolleyAvailability, trolleyPropForFighter, trolleyReady,
} from '../src/fight/trolley.ts';
import { policyPaths } from '../src/fight/cpu-policy.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import type { Fight, Fighter, FightEvent, InputEvent, MatchConfig, PressButton, Seat } from '../src/fight/types.ts';

/**
 * Grandma's Trolley Ride special (#1137): the pinned specials-v2 art at
 * 0fd8cedb with separate character and tartan trolley prop drawings, #1134
 * calibrated geometry, one blockable low contact that trips into an ordinary
 * knockdown, bounded mounted travel that stops on contact, low guard, wall or
 * its travel cap, a standing Forward → Forward + Lead Kick chord on both seats
 * and facings, the shared owned trolley slot, and the named `grandma` policy's
 * retreating/exposed approach-band selection in both difficulties.
 */
const SOURCE_REVISION = '0fd8cedbf271488e547cea79854be5ff28363e0c';
const MANIFEST = manifestJson as Record<string, Array<{ width: number; height: number; anchorX: number; anchorY: number; scale: number }>>;

interface LedgerRecord {
  key: string; index: number; id: string; pose: string;
  source: string; source_revision: string; source_sha256: string;
  source_sheet_sha256?: string; reuse?: string;
  calibration: number; preview_camera?: number; preview_width?: number; preview_scale?: number;
  runtime: string; runtime_sha256: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number; previewScale?: number };
  provisional_scale?: number;
  rgba_matches_source?: boolean; bbox: number[];
  transparent?: number; sole_above_anchor?: number; crown?: number;
  hurt?: Array<{ left: number; bottom: number; right: number; top: number }>;
  sockets?: Record<string, number[]>;
}
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-trolley-ride-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
const characterRecords = ledger.filter(entry => entry.key === 'grandmaTrolleyRide');
const propRecords = ledger.filter(entry => entry.key === 'trolley');
const pinnedSums = new Map(readFileSync(new URL('../../handoff/fighters/grandma/specials-v2/SHA256SUMS', import.meta.url), 'utf8')
  .split('\n').filter(Boolean).map(line => {
    const [hash, path] = line.trim().split(/\s+/);
    return [path!.replace('./', ''), hash!] as const;
  }));
const registration = JSON.parse(readFileSync(new URL('../../handoff/fighters/grandma/specials-v2/registration.json', import.meta.url), 'utf8')) as {
  frames: Record<string, { anchor: number[]; scale: number; sockets?: Record<string, number[]> }>;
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
const chordSteps = (facing: 1 | -1): FightInput[] => {
  const forward = facing === 1 ? 'right' : 'left';
  return [
    frame({}, [dirEvent({ [forward]: true })]),
    frame({}, [dirEvent({})]),
    frame({}, [dirEvent({ [forward]: true })]),
    frame({}, [dirEvent({})]),
    frame({}, [press('leadKick')]),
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
function branch(seat: Seat, gap = 320, options: { onLeft?: boolean; registry?: FighterRegistry; grandmaId?: string; guard?: boolean; crouch?: boolean } = {}): Round {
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
  for (const sample of chordSteps(b.me.facing)) events.push(...stepRound(b, sample, other));
  return events;
}

function synapse(f: Round): void {
  f.round.dispose();
}

test('Trolley Ride joins the catalog and Grandma grant with the calibrated low trip and shared trolley contract', () => {
  assert.equal((ATTACK_IDS as readonly string[]).includes('grandmaTrolleyRide'), true);
  assert.deepEqual(GRANDMA_ATTACK_IDS, ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaLowTumble', 'grandmaTrolleyWrap', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang']);
  assert.deepEqual(fighterAttackGrants('grandma'), ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang']);  assert.equal(FIGHTERS.descriptor('grandma').art.poses, GRANDMA_POSE_REGISTRATION);
  assert.deepEqual(meleeRoute('grandmaTrolleyRide'), { stance: 'standing', entry: 'standalone', transition: 'hold' });
  assert.equal(RANGED_ATTACK_IDS.includes('grandmaTrolleyRide'), false, 'the trolley is a moving melee contact, not a projectile');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('grandmaTrolleyRide')), false, 'no recipe extends the ride');
  assert.equal(RULES_IDENTITY_VERSION, 164);
  const move = moves.grandmaTrolleyRide;
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'windup', 'active', 'active', 'active', 'active', 'settle', 'recovery', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.pose), [0, 1, 1, 1, 1, 1, 1, 0, 2]);
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.17, 0.10, 0.08, 0.07, 0.07, 0.09, 0.10, 0.13, 0.32], 'the handoff preview timeline is the runtime timeline');
  assert.equal(move.windup, 0.27); assert.ok(Math.abs(move.active - 0.31) < 1e-9); assert.ok(Math.abs(move.recovery - 0.55) < 1e-9);
  assert.equal(move.damage, 18); assert.equal(move.level, 'low'); assert.equal(move.push, 70); assert.equal(move.guardPush, 32);
  assert.equal(move.hitstun, 0.65); assert.deepEqual(move.stop, [0.06, 0.09]); assert.equal(move.reaction, 'down'); assert.equal(move.lift, 0);
  assert.equal(move.slide!.distance, scaleGrandmaDistance(334.5));
  assert.deepEqual(move.slide!.cels, [2, 3, 4, 5]);
  assert.equal('advance' in move, false);
  assert.equal(strikeAt('grandmaTrolleyRide', move.windup - 0.001), -1);
  assert.equal(strikeAt('grandmaTrolleyRide', move.windup), 0);
  assert.equal(strikeAt('grandmaTrolleyRide', move.windup + move.active - 0.001), 0);
  assert.equal(strikeAt('grandmaTrolleyRide', move.windup + move.active + 0.001), -1);
  const active = move.cels.filter(cel => cel.phase === 'active');
  const expectedHit = scaleBox({ left: 120.0, bottom: 0.0, right: 236.0, top: 130.0 });
  for (const cel of active) assert.deepEqual(cel.hit, [expectedHit]);
  assert.equal(move.range, expectedHit.right + 65);
  for (const kind of ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaScuff', 'grandmaBoot', 'grandmaLowSweep', 'grandmaTicket', 'grandmaQueue', 'grandmaUmbrellaPop'] as const) {
    assert.ok((GRANDMA_ATTACK_IDS as readonly string[]).includes(kind) && fighterAttackGrants('grandma').includes(kind), `${kind} stays granted`);
  }
  assert.deepEqual(policyPaths('grandma', 'p1'), GRANDMA_POLICY_PATHS);
  assert.ok(GRANDMA_POLICY_PATHS.some(path => path.length === 1 && path[0] === 'grandmaTrolleyRide'));
  assert.ok(fighterSpriteCategories('grandma').includes('trolley') && fighterSpriteCategories('grandma').includes('grandmaTrolleyRide'));
  const s = createFightState('street', false, { p1: 'grandma', p2: 'grandma', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  assert.deepEqual(s.trolley, initialTrolleyState());
  assert.equal(trolleyReady(s, 'p1') && trolleyReady(s, 'p2'), true);
  setTrolleyAvailability(s, 'p1', 'busy');
  assert.equal(trolleyReady(s, 'p1'), false); assert.equal(trolleyReady(s, 'p2'), true);
  resetTrolleyState(s);
  assert.equal(trolleyReady(s, 'p1'), true);
});

test('the three character cels and the separate trolley prop match the pinned handoff, checksums and lossless ledger', () => {
  assert.deepEqual(characterRecords.map(entry => entry.index), [0, 1, 2]);
  assert.deepEqual(characterRecords.map(entry => entry.pose), ['cart-mount', 'cart-ride', 'idle-a']);
  assert.equal(propRecords.length, 1);
  for (const entry of characterRecords) {
    const pinned = registration.frames[entry.pose]!;
    assert.equal(entry.source_revision, SOURCE_REVISION);
    assert.equal(entry.rgba_matches_source, true);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(sha256(source), entry.source_sha256, `${entry.pose}: pinned source hash`);
    assert.equal(entry.source_sha256, pinnedSums.get(`poses/${entry.pose}.png`), `${entry.pose}: handoff checksum`);
    assert.equal(entry.registration.scale, pinned.scale, `${entry.pose}: pinned kit scale unchanged`);
    assert.equal(entry.registration.anchorX, pinned.anchor[0]); assert.equal(entry.registration.anchorY, pinned.anchor[1]);
    const bytes = readFileSync(new URL(`../../${entry.runtime}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP');
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L');
    assert.equal(sha256(bytes), entry.runtime_sha256);
    assert.deepEqual(MANIFEST.grandmaTrolleyRide![entry.index], { width: entry.registration.width, height: entry.registration.height, anchorX: entry.registration.anchorX, anchorY: entry.registration.anchorY, scale: entry.registration.scale });
    assert.deepEqual(combatData.geometry.grandmaTrolleyRide[entry.index], scaleBoxes(entry.hurt!), `${entry.pose}: measured hurt scales by #1134`);
    assert.equal(registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaTrolleyRide', entry.index).frame, entry.index);
  }
  assert.equal(characterRecords[2]!.reuse, 'idle-a', 'the parked idle reuses the approved base idle-a drawing');
  const prop = propRecords[0]!;
  const pinnedProp = registration.props.cart!;
  assert.equal(prop.key, 'trolley');
  assert.equal(prop.source_revision, SOURCE_REVISION);
  assert.equal(prop.calibration, 1.35);
  assert.equal(prop.preview_camera, 0.58);
  assert.equal(prop.preview_width, pinnedProp.previewWidth);
  const source = readFileSync(new URL(`../../${prop.source}`, import.meta.url));
  assert.equal(sha256(source), prop.source_sha256);
  assert.equal(prop.source_sha256, pinnedSums.get('props/cart.png'));
  const bytes = readFileSync(new URL(`../../${prop.runtime}`, import.meta.url));
  assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L');
  assert.equal(sha256(bytes), prop.runtime_sha256);
  assert.equal(TROLLEY_PROPS.cart.set, 'trolley');
  assert.deepEqual(TROLLEY_PROPS.cart.sockets, pinnedProp.sockets);
  assert.equal(TROLLEY_PROPS.cart.floor[0], pinnedProp.sockets.floor![0]);
  assert.equal(TROLLEY_PROPS.cart.floor[1], pinnedProp.sockets.floor![1]);
  const frameMeta = MANIFEST.trolley![0]!;
  assert.equal(frameMeta.anchorX, pinnedProp.sockets.floor![0]);
  assert.equal(frameMeta.anchorY, pinnedProp.sockets.floor![1]);
  assert.equal(frameMeta.width, prop.registration.width);
  assert.equal(frameMeta.height, prop.registration.height);
  assert.ok(Math.abs(frameMeta.scale - (pinnedProp.previewWidth / (0.58 * frameMeta.width)) * 1.35) < 1e-7);
  assert.equal(frameMeta.scale, prop.registration.scale);
  assert.notEqual(MANIFEST.grandmaTrolleyRide![0]!.width, frameMeta.width);
  assert.equal('trolley' in GRANDMA_POSE_REGISTRATION.clips, false);
});

test('the prop track moves the same owned trolley through mount, ride, step-off and parked recovery and clears on interruption', () => {
  const start = branch('p1', 360);
  start.me.x = 230; start.other.x = 1370; start.me.facing = 1; start.other.facing = -1;
  assert.equal(trolleyPropForFighter(start.me, moves), null);
  playChord(start);
  assert.equal(start.me.action?.kind, 'grandmaTrolleyRide');
  assert.equal(start.s.trolley.slots.player.availability, 'busy', 'the ride owns the shared trolley slot');
  assert.equal(trolleyReady(start.s, 'p1'), false);
  const seen: Array<{ index: number; gear: string; pose: number; offset: number }> = [];
  let lastCel = -1;
  while (start.me.action) {
    const view = trolleyPropForFighter(start.me, moves);
    assert.ok(view, 'the trolley draws during every live cel');
    assert.equal(view.prop, 'cart');
    assert.equal(view.gear, TROLLEY_RIDE_TRACK[Math.min(Math.max(0, celIndexAt(start.me.action.time)), TROLLEY_RIDE_TRACK.length - 1)]!.gear);
    const index = celIndexAt(start.me.action.time);
    if (index !== lastCel) {
      seen.push({ index, gear: view.gear, pose: view.pose, offset: view.offsetX });
      lastCel = index;
    }
    stepRound(start, idleFightInput());
  }
  assert.deepEqual(seen.map(entry => entry.index), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(seen.map(entry => entry.gear), ['mount', 'ride', 'ride', 'ride', 'ride', 'ride', 'ride', 'mount', 'free']);
  assert.deepEqual(seen.map(entry => entry.pose), [0, 1, 1, 1, 1, 1, 1, 0, 2]);
  assert.ok(Math.abs(seen[0]!.offset - scaleGrandmaDistance(TROLLEY_GEAR_OFFSET.mount)) < 1e-9);
  assert.ok(Math.abs(seen[1]!.offset - scaleGrandmaDistance(TROLLEY_GEAR_OFFSET.ride)) < 1e-9);
  assert.ok(Math.abs(seen[8]!.offset - scaleGrandmaDistance(TROLLEY_GEAR_OFFSET.free)) < 1e-9);
  assert.equal(start.s.trolley.slots.player.availability, 'ready', 'the shared slot releases when the action finishes');
  assert.equal(trolleyPropForFighter(start.me, moves), null);
  synapse(start);

  // The distinct step-off cel is cart-mount with the mount gear, then the parked idle.
  const phase = branch('p1', 360);
  playChord(phase);
  for (let i = 0; i < 200 && phase.me.action; i++) {
    const action = phase.me.action;
    if (action) {
      const cel = celIndexAt(action.time);
      if (cel === 7) {
        assert.equal(trolleyPropForFighter(phase.me, moves)?.gear, 'mount');
        assert.equal(trolleyPropForFighter(phase.me, moves)?.pose, 0);
      }
      if (cel === 8) {
        assert.equal(trolleyPropForFighter(phase.me, moves)?.gear, 'free');
        assert.equal(trolleyPropForFighter(phase.me, moves)?.pose, 2);
      }
    }
    stepRound(phase, idleFightInput());
  }
  synapse(phase);

  // Interruption clears the action and the prop while the slot returns ready for a fresh chord.
  const interrupted = branch('p1', 150);
  interrupted.me.x = 600; interrupted.other.x = 750; interrupted.me.facing = 1; interrupted.other.facing = -1;
  playChord(interrupted);
  assert.equal(interrupted.me.action?.kind, 'grandmaTrolleyRide');
  assert.ok(trolleyPropForFighter(interrupted.me, moves));
  const hp0 = interrupted.me.hp;
  let interruptedByHit = false;
  for (let i = 0; i < 20 && !interruptedByHit; i++) {
    const events = stepRound(interrupted, idleFightInput(), frame({}, [press('light')]));
    interruptedByHit = events.some(event => event.type === 'hit' && event.attack === 'jab' && event.target === 'player');
  }
  assert.equal(interruptedByHit, true, 'the Boxer jab interrupts the mounted windup');
  assert.equal(interrupted.me.action, null);
  assert.equal(trolleyPropForFighter(interrupted.me, moves), null, 'the interrupted prop resets');
  assert.equal(interrupted.s.trolley.slots.player.availability, 'ready', 'the shared trolley slot stays owned after interruption');
  assert.ok(interrupted.me.hp < hp0);
  for (let i = 0; i < 240 && (interrupted.me.reaction || interrupted.me.stun > 0); i++) stepRound(interrupted, idleFightInput());
  interrupted.other.x = 600 + 360;
  playChord(interrupted);
  assert.equal(interrupted.me.action?.kind, 'grandmaTrolleyRide', 'a fresh chord starts after the interruption ended');
  synapse(interrupted);
  synapse(start);
});

function celIndexAt(time: number): number {
  const durations = [0.17, 0.10, 0.08, 0.07, 0.07, 0.09, 0.10, 0.13, 0.32];
  let elapsed = Math.max(0, time);
  for (let i = 0; i < durations.length; i++) {
    if (elapsed < durations[i]! - 1e-9 || i === durations.length - 1) return i;
    elapsed -= durations[i]!;
  }
  return durations.length - 1;
}

function waitFree(b: Round, max = 400): void {
  for (let i = 0; i < max && (b.me.action || b.me.reaction || b.me.stun > 0); i++) stepRound(b, idleFightInput());
  assert.equal(b.me.action, null);
}

test('the chord starts Trolley Ride on both seats and facings while plain, crouching, ticket, queue, umbrella and priority routes stay intact', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const b = branch(seat, 360, { onLeft });
      const facing = b.me.facing as 1 | -1;
      for (const sample of chordSteps(facing)) stepRound(b, sample);
      assert.equal(b.me.action?.kind, 'grandmaTrolleyRide', `${seat} ${onLeft ? 'right' : 'left'}: Forward → Forward + Lead Kick starts`);
      assert.equal(b.me.action?.exec, 1, `${seat}: one execution id`);
      assert.equal(b.me.action?.time, 0);
      assert.equal(b.me.crouch, false);
      synapse(b);
    }
  }
  for (const seat of ['p1', 'p2'] as const) {
    const facingOf = (b: Round): 1 | -1 => b.me.facing as 1 | -1;
    // Plain Lead Kick keeps the standing scuff.
    let b = branch(seat, 360);
    stepRound(b, frame({}, [press('leadKick')]));
    assert.equal(b.me.action?.kind, 'grandmaScuff', `${seat}: plain Lead Kick keeps the standing scuff`);
    waitFree(b); synapse(b);
    // Down + Lead Kick keeps the crouching nudge.
    b = branch(seat, 360);
    stepRound(b, frame({ down: true }, [press('leadKick')]));
    assert.equal(b.me.action?.kind, 'grandmaLowNudge', `${seat}: Down + Lead Kick keeps the crouching nudge`);
    waitFree(b); synapse(b);
    // Forward → Forward + Heavy keeps The Queue Starts Here.
    b = branch(seat, 360);
    const forwardKey = facingOf(b) === 1 ? 'right' as const : 'left' as const;
    for (const sample of [
      frame({}, [dirEvent({ [forwardKey]: true })]), frame({}, [dirEvent({})]),
      frame({}, [dirEvent({ [forwardKey]: true })]), frame({}, [dirEvent({})]),
      frame({}, [press('heavy')]),
    ]) stepRound(b, sample);
    assert.equal(b.me.action?.kind, 'grandmaQueue', `${seat}: Forward → Forward + Heavy keeps the queue barrier`);
    waitFree(b); synapse(b);
    // Back → Forward + Light keeps Ticket No. 111.
    b = branch(seat, 360);
    const backKey = facingOf(b) === 1 ? 'left' as const : 'right' as const;
    for (const sample of [
      frame({}, [dirEvent({ [backKey]: true })]), frame({}, [dirEvent({})]),
      frame({}, [dirEvent({ [forwardKey]: true })]), frame({}, [dirEvent({})]),
      frame({}, [press('light')]),
    ]) stepRound(b, sample);
    assert.equal(b.me.action?.kind, 'grandmaTicket', `${seat}: Back → Forward + Light keeps Ticket No. 111`);
    waitFree(b); synapse(b);
    // Forward → Back + Light keeps Umbrella Pop.
    b = branch(seat, 360);
    for (const sample of [
      frame({}, [dirEvent({ [forwardKey]: true })]), frame({}, [dirEvent({})]),
      frame({}, [dirEvent({ [backKey]: true })]), frame({}, [dirEvent({})]),
      frame({}, [press('light')]),
    ]) stepRound(b, sample);
    assert.equal(b.me.action?.kind, 'grandmaUmbrellaPop', `${seat}: Forward → Back + Light keeps Umbrella Pop`);
    waitFree(b); synapse(b);
    // Guard, Down, Up and both sides deny the chord without buffering it for later.
    b = branch(seat, 360);
    for (const sample of chordSteps(facingOf(b)).map(entry => frame({ ...entry.held, block: true }, [...(entry.events ?? [])]))) stepRound(b, sample);
    assert.notEqual(b.me.action?.kind, 'grandmaTrolleyRide', `${seat}: held guard refuses the chord`);
    waitFree(b);
    stepRound(b, idle());
    stepRound(b, frame({}, [press('leadKick')]));
    assert.equal(b.me.action?.kind, 'grandmaScuff', `${seat}: refused chord does not buffer the ride`);
    waitFree(b); synapse(b);

    // Held Down with the chord keeps the crouching nudge priority.
    b = branch(seat, 360);
    for (const sample of chordSteps(facingOf(b))) stepRound(b, frame({ ...sample.held, down: true }, [...(sample.events ?? [])]));
    assert.equal(b.me.action?.kind, 'grandmaLowNudge', `${seat}: Down keeps the crouching nudge ahead of the chord`);
    waitFree(b); synapse(b);
    // Held Up refuses the chord.
    b = branch(seat, 360);
    for (const sample of chordSteps(facingOf(b))) stepRound(b, frame({ ...sample.held, up: true }, [...(sample.events ?? [])]));
    assert.notEqual(b.me.action?.kind, 'grandmaTrolleyRide', `${seat}: held Up refuses the chord`);
    waitFree(b); synapse(b);
    // Both sides held refuse the chord.
    b = branch(seat, 360);
    for (const sample of chordSteps(facingOf(b))) stepRound(b, frame({ left: true, right: true }, [...(sample.events ?? [])]));
    assert.notEqual(b.me.action?.kind, 'grandmaTrolleyRide', `${seat}: both sides held refuse the chord`);
    waitFree(b); synapse(b);
    // Airborne denies the chord.
    b = branch(seat, 360);
    b.me.y = 140; b.me.vy = 0;
    for (const sample of chordSteps(facingOf(b))) {
      b.me.y = 140; b.me.vy = 0;
      stepRound(b, sample);
    }
    assert.notEqual(b.me.action?.kind, 'grandmaTrolleyRide', `${seat}: airborne press refuses the chord`);
    waitFree(b); synapse(b);
  }
});

test('the low front contact trips one ordinary knockdown with finite wake-up; a low guard blocks it and a high guard does not', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const clean = branch(seat, 550, { onLeft });
      const facing = clean.me.facing as 1 | -1;
      const otherSeat = seat === 'p1' ? 'p2' : 'p1';
      const startX = clean.me.x, startOtherX = clean.other.x, hp0 = clean.other.hp;
      for (const sample of chordSteps(facing)) stepRound(clean, sample);
      assert.equal(clean.me.action?.kind, 'grandmaTrolleyRide');
      const events: Array<{ event: FightEvent; time: number; x: number }> = [];
      let movedBeforeActive = 0, movedDuringActive = 0, hitTime: number | null = null, hitX: number | null = null;
      let sawDown = false, sawGetupState = false, sawPropRide = false;
      for (let i = 0; i < 300 && (clean.me.action || clean.other.reaction || clean.other.stun > 0 || seatRuntime(clean.s, otherSeat).getup.state); i++) {
        const action = clean.me.action;
        const beforeX = clean.me.x;
        const stepEvents = stepRound(clean, idleFightInput());
        if (action) {
          if (action.time < 0.27 - 1e-9) movedBeforeActive += Math.abs(clean.me.x - beforeX);
          else if (action.time <= 0.58 + 1e-9) movedDuringActive += Math.abs(clean.me.x - beforeX);
          if (trolleyPropForFighter(clean.me, moves)?.gear === 'ride') sawPropRide = true;
        }
        for (const event of stepEvents) {
          events.push({ event, time: clean.me.action?.time ?? 0, x: clean.me.x });
          if (event.type === 'hit' && event.attack === 'grandmaTrolleyRide') {
            hitTime = clean.me.action?.time ?? 0;
            hitX = clean.me.x;
          }
        }
        if (clean.other.reaction === 'down') sawDown = true;
        if (seatRuntime(clean.s, otherSeat).getup.state !== null) sawGetupState = true;
        assert.equal(clean.me.y, 0, 'the grounded ride never leaves the floor');
        assert.equal(clean.me.invulnerable, 0, 'no invulnerability during the ride');
      }
      assert.equal(hitTime === null, false, `${seat} ${onLeft}: clean low contact lands`);
      assert.equal(hitTime! <= 0.58 + 1e-9 && hitTime! >= 0.27 - 1e-9, true, `${seat} ${onLeft}: hit lands in the active ride window (${hitTime})`);
      assert.equal(events.filter(entry => entry.event.type === 'hit' && entry.event.attack === 'grandmaTrolleyRide').length, 1, `${seat} ${onLeft}: one contact per ride`);
      assert.equal(movedBeforeActive, 0, `${seat} ${onLeft}: the mount windup does not slide the root`);
      assert.ok(movedDuringActive > 20, `${seat} ${onLeft}: the ride visibly travels`);
      assert.equal(sawPropRide, true, `${seat} ${onLeft}: the separate trolley prop rides under her feet`);
      assert.equal(clean.other.hp, hp0 - 18, `${seat} ${onLeft}: the clean trip deals 18`);
      assert.equal(sawDown, true, `${seat} ${onLeft}: the contact trips the opponent into reaction down`);
      assert.equal(sawGetupState, true, `${seat} ${onLeft}: the ordinary knockdown wake-up path engages`);
      assert.equal(clean.other.reaction, null, `${seat} ${onLeft}: the finite knockdown and wake-up finish`);
      assert.equal(clean.other.stun <= 0, true);
      assert.ok(clean.other.x !== startOtherX, `${seat} ${onLeft}: the clean push is visible`);
      assert.ok(clean.me.x - startX < moves.grandmaTrolleyRide.slide!.distance - 1, `${seat} ${onLeft}: contact stops the ride before the full travel cap`);
      // The root stops at the contact and spends the brake + step-off recovery.
      const stopX = clean.me.x;
      assert.ok(stopX >= hitX! - 0.5, 'the root does not retreat after contact');
      assert.ok(Math.abs(clean.me.x - startX) <= moves.grandmaTrolleyRide.slide!.distance + 0.01, 'the root never exceeds its travel budget');
      // The clean push magnitude for the guard comparison.
      const cleanPush = Math.abs(clean.other.x - startOtherX);
      synapse(clean);

      const guarded = branch(seat, 550, { onLeft });
      const gh0 = guarded.other.hp, gx0 = guarded.other.x, gStartX = guarded.me.x, guard0 = guarded.other.guard;
      const guardInput = frame({ down: true, block: true });
      for (const sample of chordSteps(facing)) stepRound(guarded, sample, guardInput);
      let blocks = 0, hits = 0, gSawDown = false;
      for (let i = 0; i < 300 && (guarded.me.action || guarded.other.reaction || guarded.other.stun > 0); i++) {
        const stepEvents = stepRound(guarded, idleFightInput(), guardInput);
        blocks += stepEvents.filter(event => event.type === 'block' && event.attack === 'grandmaTrolleyRide').length;
        hits += stepEvents.filter(event => event.type === 'hit' && event.attack === 'grandmaTrolleyRide').length;
        if (guarded.other.reaction === 'down') gSawDown = true;
      }
      assert.equal(blocks, 1, `${seat} ${onLeft}: the held crouching low guard blocks the trip once`);
      assert.equal(hits, 0, `${seat} ${onLeft}: the low guard prevents the clean contact`);
      assert.equal(gSawDown, false, `${seat} ${onLeft}: a guarded trolley never knocks down`);
      assert.equal(guarded.other.hp, gh0, `${seat} ${onLeft}: the guarded trolley takes no health`);
      assert.ok(guarded.other.guard < guard0, `${seat} ${onLeft}: the guard meter pays the block`);
      const guardPush = Math.abs(guarded.other.x - gx0);
      assert.ok(guardPush > 0, `${seat} ${onLeft}: guard push is visible`);
      assert.ok(guardPush < cleanPush, `${seat} ${onLeft}: guard push stays smaller than the clean push`);
      assert.ok(guarded.me.x - gStartX < moves.grandmaTrolleyRide.slide!.distance - 1, `${seat} ${onLeft}: the low guard stops the travel`);
      synapse(guarded);

      const highGuard = branch(seat, 550, { onLeft });
      const hh0 = highGuard.other.hp;
      const highGuardInput = frame({ block: true });
      for (const sample of chordSteps(facing)) stepRound(highGuard, sample, highGuardInput);
      let highBlocks = 0, highHits = 0;
      for (let i = 0; i < 300 && highGuard.me.action; i++) {
        const stepEvents = stepRound(highGuard, idleFightInput(), highGuardInput);
        highBlocks += stepEvents.filter(event => event.type === 'block' && event.attack === 'grandmaTrolleyRide').length;
        highHits += stepEvents.filter(event => event.type === 'hit' && event.attack === 'grandmaTrolleyRide').length;
      }
      assert.equal(highBlocks, 0, `${seat} ${onLeft}: a standing high guard does not hold the low trip`);
      assert.equal(highHits, 1, `${seat} ${onLeft}: the low trip passes the standing guard`);
      assert.equal(highGuard.other.hp, hh0 - 18, `${seat} ${onLeft}: the standing-guard hit deals the low damage`);
      synapse(highGuard);
    }
  }
});

test('the ride stops at its travel cap, a wall or the shared body gap and never slides through either actor', () => {
  // Travel cap on a far away target: full budget spent, no contact, recovery finishes.
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const b = branch(seat, 320, { onLeft });
      b.me.x = onLeft ? 250 : 1350; b.other.x = onLeft ? 1380 : 220;
      b.me.facing = onLeft ? 1 : -1; b.other.facing = onLeft ? -1 : 1;
      const startX = b.me.x;
      for (const sample of chordSteps(b.me.facing)) stepRound(b, sample);
      let events: FightEvent[] = [];
      for (let i = 0; i < 400 && b.me.action; i++) events = stepRound(b, idleFightInput());
      assert.equal(events.some(event => event.type === 'hit' || event.type === 'block'), false, `${seat} ${onLeft}: a far target is missed`);
      assert.ok(Math.abs(Math.abs(b.me.x - startX) - moves.grandmaTrolleyRide.slide!.distance) < 1.5, `${seat} ${onLeft}: the unobstructed ride spends the full travel cap`);
      assert.equal(b.me.action, null);
      assert.equal(b.s.trolley.slots[b.meSlot].availability, 'ready');
      synapse(b);
    }
  }
  // Walls stop the ride at both arena edges and it never passes the wall.
  for (const side of ['left', 'right'] as const) {
    const b = branch('p1', 360);
    if (side === 'right') {
      b.me.x = 1380; b.other.x = 900; b.me.facing = 1; b.other.facing = -1;
    } else {
      b.me.x = 220; b.other.x = 700; b.me.facing = -1; b.other.facing = 1;
    }
    const startX = b.me.x;
    for (const sample of chordSteps(b.me.facing)) stepRound(b, sample);
    let minX = b.me.x, maxX = b.me.x;
    for (let i = 0; i < 400 && b.me.action; i++) {
      stepRound(b, idleFightInput());
      minX = Math.min(minX, b.me.x); maxX = Math.max(maxX, b.me.x);
    }
    assert.ok(Math.abs(b.me.x - startX) < moves.grandmaTrolleyRide.slide!.distance, `${side} wall: the wall stops the ride early`);
    assert.ok(minX >= combatData.arena.minX - 1e-9 && maxX <= combatData.arena.maxX + 1e-9, `${side} wall: the root never passes the arena wall`);
    assert.equal(b.me.action, null);
    assert.equal(b.me.reaction, null);
    synapse(b);
  }
  // Airborne target above the low zone: no contact, but the rider stops at the shared body gap instead of passing through.
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 300);
    b.me.x = 600; b.me.facing = 1; b.other.x = 880; b.other.facing = -1;
    for (const sample of chordSteps(b.me.facing)) stepRound(b, sample);
    let sawHit = false, minGap = Infinity;
    for (let i = 0; i < 300 && (b.me.action || b.other.reaction); i++) {
      b.other.y = 300; b.other.vy = 0;
      const events = stepRound(b, idleFightInput());
      sawHit ||= events.some(event => event.type === 'hit' && event.attack === 'grandmaTrolleyRide');
      if (b.other.x > b.me.x) minGap = Math.min(minGap, b.other.x - b.me.x);
      else minGap = Math.min(minGap, b.me.x - b.other.x);
    }
    assert.equal(sawHit, false, `${seat}: the low trolley misses an airborne target`);
    assert.ok(minGap >= 140 - 1e-6, `${seat}: the rider stops at the shared 140 px body gap and never slides through (${minGap})`);
    assert.ok(b.me.action === null);
    synapse(b);
  }
});

test('trolley availability gates the chord, normal moves stay available while busy and round/free-practice resets restore it', () => {
  const b = branch('p1', 550);
  setTrolleyAvailability(b.s, 'p1', 'busy');
  playChord(b);
  assert.notEqual(b.me.action?.kind, 'grandmaTrolleyRide', 'a busy trolley refuses the chord');
  waitFree(b);
  stepRound(b, frame({}, [press('leadKick')]));
  assert.equal(b.me.action?.kind, 'grandmaScuff', 'normal scuff stays available while the trolley is busy');
  waitFree(b);
  resetTrolleyState(b.s);
  assert.equal(trolleyReady(b.s, 'p1'), true);
  playChord(b);
  assert.equal(b.me.action?.kind, 'grandmaTrolleyRide', 'reset trolley slot allows the chord');
  synapse(b);

  const practice = prepareFreePractice({ player: 'grandma', dummy: 'boxer' }, 'idle');
  setTrolleyAvailability(practice, 'p1', 'busy');
  sessionOf(practice).training.stageFreePractice(false);
  assert.equal(trolleyReady(practice, 'p1'), true, 'the free-practice boundary restores the ready trolley');
  sessionOf(practice).dispose();

  // Round end restores both slots on the live pairing.
  const round = createPvPRound({ p1: 'grandma', p2: 'boxer', p2Controller: 'human' }, FIGHTERS);
  const s = begin(round);
  setTrolleyAvailability(s, 'p1', 'busy'); setTrolleyAvailability(s, 'p2', 'busy');
  s.player.hp = 0; s.worker.hp = 0; s.remaining = 0;
  round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'ending', 'the round reaches its ending');
  assert.equal(trolleyReady(s, 'p1') && trolleyReady(s, 'p2'), true, 'round end resets both trolley slots');
  round.dispose();
});

test('the moment snapshot and Free Practice copy round-trip mid-ride with the busy trolley; replay reproduces the action', () => {
  const match: MatchConfig = { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', true, match, FIGHTERS);
  state.phase = 'fighting'; state.resume = 'fighting'; state.countdown = 0;
  state.player.x = 400; state.player.facing = 1; state.worker.x = 950; state.worker.facing = -1;
  state.training.dummy = 'idle';
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  for (const sample of chordSteps(1)) session.stepFrame(sample);
  assert.equal(state.player.action?.kind, 'grandmaTrolleyRide');
  for (let i = 0; i < 40; i++) session.stepFrame(idleFightInput());
  assert.equal(state.player.action?.kind, 'grandmaTrolleyRide');
  assert.equal(state.player.action!.time > 0.27 && state.player.action!.time < 0.58, true, 'snapshot captured during the live mounted ride');
  assert.equal(trolleyPropForFighter(state.player, moves)?.gear, 'ride');
  assert.equal(state.player.x > 400, true, 'the rider already advanced before the moment');
  assert.deepEqual(state.trolley, { slots: { player: { availability: 'busy' }, worker: { availability: 'ready' } }, wraps: { player: null, worker: null } });
  const file = serializeTrainingSnapshot(state, { speed: 1, hitboxes: false });
  const parsed = parseTrainingSnapshot(file, { fighters: FIGHTERS });
  assert.deepEqual(parsed.state.trolley, { slots: { player: { availability: 'busy' }, worker: { availability: 'ready' } }, wraps: { player: null, worker: null } });
  const restored = restoreTrainingSnapshot(parsed);
  const reference = copyTraining(state);
  for (let i = 0; i < 180; i++) {
    sessionOf(reference).stepFrame(idleFightInput());
    sessionOf(restored).stepFrame(idleFightInput());
    assert.deepEqual(trolleyPropForFighter(restored.player, moves), trolleyPropForFighter(reference.player, moves), `prop view ${i}`);
    assert.deepEqual(restored.trolley, reference.trolley, `trolley slot ${i}`);
    assert.deepEqual(restored, reference, `step ${i}`);
  }
  assert.equal(restored.player.action, null);
  assert.equal(restored.worker.hp < state.worker.maxHp, true, 'the restored ride landed the same low contact');
  assert.deepEqual(restored.trolley, { slots: { player: { availability: 'ready' }, worker: { availability: 'ready' } }, wraps: { player: null, worker: null } }, 'the restored action releases its slot');
  session.dispose();

  // A file written before the trolley field loads every slot ready.
  const legacyJson = JSON.parse(serializeTrainingSnapshot(practiceState(), { speed: 1, hitboxes: false })) as { state: { trolley?: unknown } };
  delete legacyJson.state.trolley;
  const legacy = parseTrainingSnapshot(JSON.stringify(legacyJson), { fighters: FIGHTERS });
  assert.deepEqual(legacy.state.trolley, { slots: { player: { availability: 'ready' }, worker: { availability: 'ready' } }, wraps: { player: null, worker: null } });
  // A stored busy slot is validated and preserved when no action is live.
  const busyState = practiceState();
  setTrolleyAvailability(busyState, 'p2', 'busy');
  const busyParsed = parseTrainingSnapshot(serializeTrainingSnapshot(busyState, { speed: 1, hitboxes: false }), { fighters: FIGHTERS });
  assert.deepEqual(busyParsed.state.trolley, { slots: { player: { availability: 'ready' }, worker: { availability: 'busy' } }, wraps: { player: null, worker: null } });
  sessionOf(busyState).dispose();

  // Free Practice copyTraining mid-ride preserves the busy slot and live travel.
  const practice = prepareFreePractice({ player: 'grandma', dummy: 'boxer' }, 'idle');
  const practiceSession = sessionOf(practice);
  practice.player.x = 400; practice.player.facing = 1; practice.worker.x = 950; practice.worker.facing = -1;
  practiceSession.stepFrame(frame());
  for (const sample of chordSteps(1)) practiceSession.stepFrame(sample);
  assert.equal(practice.player.action?.kind, 'grandmaTrolleyRide');
  for (let i = 0; i < 40; i++) practiceSession.stepFrame(idleFightInput());
  assert.equal(trolleyPropForFighter(practice.player, moves)?.gear, 'ride');
  const moment = copyTraining(practice);
  assert.deepEqual(moment.trolley, { slots: { player: { availability: 'busy' }, worker: { availability: 'ready' } }, wraps: { player: null, worker: null } });
  const practiceRestored = restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(practice, { speed: 1, hitboxes: false }), { fighters: FIGHTERS }));
  const practiceHp = practice.worker.hp;
  for (let i = 0; i < 180; i++) {
    sessionOf(moment).stepFrame(idleFightInput());
    sessionOf(practiceRestored).stepFrame(idleFightInput());
    assert.deepEqual(practiceRestored, moment, `practice copy/restore step ${i}`);
  }
  assert.ok(moment.worker.hp < practiceHp && practiceRestored.worker.hp < practiceHp, 'both copied moments landed the same low contact');
  practiceSession.dispose();

  // Ordinary replay file: human Grandma against the AI Boxer reproduces the recorded ride.
  const replayMatch: MatchConfig = { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const live = new FightSession('street', false, undefined, undefined, replayMatch, FIGHTERS);
  const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: live.state.training.dummy, match: replayMatch, build: 'trolley-ride-test' }, live.profile());
  live.start();
  recorder.transition('start');
  for (let step = 0; step < 400 && live.state.phase !== 'fighting'; step++) {
    const sample = idle();
    live.stepFrame(sample);
    recorder.record(live.state, sample);
  }
  assert.equal(live.state.phase, 'fighting');
  let chordIndex = 0, rideSeen = false, rideDone = false;
  for (let i = 0; i < 400 && !rideDone; i++) {
    const sample = chordIndex < 5 ? chordSteps(1)[chordIndex++]! : idle();
    live.stepFrame(sample);
    recorder.record(live.state, sample);
    if (live.state.player.action?.kind === 'grandmaTrolleyRide') rideSeen = true;
    if (rideSeen && live.state.player.action === null && live.state.trolley.slots.player.availability === 'ready') rideDone = true;
  }
  assert.equal(rideSeen, true, 'the recorded exchange includes Trolley Ride');
  assert.equal(rideDone, true, 'the recorded ride finished and released its trolley slot');
  live.pause();
  recorder.transition('pause');
  const text = serializeFightReplay(recorder.snapshot(live.state, live.profile()));
  live.dispose();
  const replay = parseFightReplay(text, { build: 'trolley-ride-test' });
  assert.ok(replay.commands.some(command => command.kind === 'grandmaTrolleyRide'), 'the replay records the mounted ride command');
  const verdict = checkFightReplay(replay, { build: 'trolley-ride-test' });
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
function aiStep(f: AiFixture, targetInput: FightInput): FightEvent[] {
  if (f.seat === 'p2') f.session.stepFrame(targetInput);
  else f.session.stepRound({ p1: idleFightInput(), p2: targetInput });
  return [...(f.state.events as FightEvent[])];
}
function targetInputAway(grandma: Fighter, target: Fighter): FightInput {
  const awayRight = target.x > grandma.x;
  return frame({ right: awayRight, left: !awayRight });
}
function primeRetreating(f: AiFixture): void {
  f.grandma.stun = 0.2;
  aiStep(f, targetInputAway(f.grandma, f.target));
  f.grandma.stun = 0;
}
/** Starts a real Boxer whiff at range and runs Grandma stunned until the target reaches its recovery. */
function primeExposed(f: AiFixture, gap: number): void {
  f.grandma.stun = 1;
  f.target.x = f.grandma.x + f.grandma.facing * gap;
  f.target.facing = -f.grandma.facing as 1 | -1;
  aiStep(f, frame({}, [press('heavy')]));
  let guard = 0;
  while (guard++ < 120 && f.target.action
    && f.target.action.time <= moves[f.target.action.kind].windup + moves[f.target.action.kind].active + 1e-9) {
    f.grandma.stun = 1;
    aiStep(f, idle());
  }
  assert.ok(f.target.action, 'the staged whiff is live in recovery');
  assert.ok(f.target.action!.time > moves[f.target.action!.kind].windup + moves[f.target.action!.kind].active + 1e-9, 'the target is genuinely exposed in recovery');
  f.grandma.stun = 0;
}
function withoutGrant(id: string, drops: readonly string[]): FighterRegistry {
  const base = FIGHTERS.descriptor('grandma');
  const descriptor: FighterDescriptor = { ...base, id, grants: base.grants.filter(grant => !drops.includes(grant)) };
  return defineFighterRegistry([FIGHTERS.descriptor('boxer'), descriptor]);
}

test('the named production grandma policy starts Trolley Ride from legal retreating and exposed setups on both seats and difficulty profiles', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        // A grounded target retreating inside the committed approach band.
        const retreat = grandmaAiFight(seat, 600, { difficulty, onLeft });
        retreat.state.grandma[seat].seed = 0; retreat.state.grandma[seat].rngState = 0;
        const retreatX0 = retreat.grandma.x;
        primeRetreating(retreat);
        aiStep(retreat, targetInputAway(retreat.grandma, retreat.target));
        assert.equal(retreat.grandma.action?.kind, 'grandmaTrolleyRide', `${difficulty} ${seat} ${onLeft ? 'right' : 'left'}: retreating grounded target starts Trolley Ride`);
        assert.equal(retreat.grandma.action?.exec, 1, 'one authorized execution id');
        assert.equal(retreat.grandma.action?.time, 0, 'the clip starts on its first step');
        assert.equal(retreat.grandma.x, retreatX0, 'the mount windup does not advance the root');
        assert.equal(retreat.state.trolley.slots[seat === 'p1' ? 'player' : 'worker'].availability, 'busy');
        assert.ok(moves.grandmaTrolleyRide.windup >= 0.2, 'the mounted windup is a readable tell');
        assert.ok(moves.grandmaTrolleyRide.recovery >= 0.3, 'the step-off recovery is a readable commitment');
        retreat.session.dispose();

        // A grounded target exposed in its own attack recovery.
        const exposed = grandmaAiFight(seat, 600, { difficulty, onLeft });
        exposed.state.grandma[seat].seed = 0; exposed.state.grandma[seat].rngState = 0;
        primeExposed(exposed, 600);
        aiStep(exposed, idle());
        assert.equal(exposed.grandma.action?.kind, 'grandmaTrolleyRide', `${difficulty} ${seat} ${onLeft ? 'right' : 'left'}: exposed recovering target starts Trolley Ride`);
        exposed.session.dispose();
      }
    }
  }
});

test('the production policy respects the approach-band boundaries and stops selecting Trolley Ride against a demonstrated low guard', () => {
  const reach = grandmaReaches({ moves } as unknown as Parameters<typeof grandmaReaches>[0]);
  const atBoundary = (gap: number): string | null => {
    const f = grandmaAiFight('p2', 500, { difficulty: 'street' });
    f.state.grandma.p2.seed = 0; f.state.grandma.p2.rngState = 0;
    f.target.x = f.grandma.x + f.grandma.facing * gap;
    f.target.stun = 0.25;
    aiStep(f, idle());
    const kind = f.grandma.action?.kind ?? null;
    f.session.dispose();
    return kind;
  };
  assert.deepEqual([
    atBoundary(GRANDMA_TROLLEY_MIN_GAP - 0.02),
    atBoundary(GRANDMA_TROLLEY_MIN_GAP + 0.02),
    atBoundary(reach.trolleyRide - 0.02),
    atBoundary(reach.trolleyRide + 0.02),
  ].map(kind => kind === 'grandmaTrolleyRide'), [false, true, true, false], 'inclusive committed approach band boundaries');

  // A held crouching low guard inside the band never triggers the low Trolley Ride.
  for (const seat of ['p1', 'p2'] as const) {
    const f = grandmaAiFight(seat, 500, { difficulty: 'street' });
    f.state.grandma[seat].seed = 0; f.state.grandma[seat].rngState = 0;
    f.target.crouch = true; f.target.blocking = true;
    let sawTrolley = false;
    const kinds = new Set<string>();
    for (let i = 0; i < 90; i++) {
      f.target.crouch = true; f.target.blocking = true;
      aiStep(f, frame({ down: true, block: true }));
      if (f.grandma.action) { kinds.add(f.grandma.action.kind); if (f.grandma.action.kind === 'grandmaTrolleyRide') sawTrolley = true; }
      f.grandma.hp = f.grandma.maxHp; f.target.hp = f.target.maxHp;
    }
    assert.equal(sawTrolley, false, `${seat}: a demonstrated low guard stops Trolley Ride selection`);
    f.session.dispose();
  }
});

test('denied or busy trolleys fall through to legal alternatives and a blocked ride leaves a usable recovery interval on both profiles', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      // Missing grant: the policy never starts the forbidden move and still acts.
      const noRide = withoutGrant('grandma-no-ride', ['grandmaTrolleyRide']);
      const denied = grandmaAiFight(seat, 600, { difficulty, registry: noRide, id: 'grandma-no-ride' });
      denied.state.grandma[seat].seed = 0; denied.state.grandma[seat].rngState = 0;
      primeRetreating(denied);
      const deniedKinds = new Set<string>();
      let deniedTrolley = false;
      for (let i = 0; i < 120; i++) {
        aiStep(denied, targetInputAway(denied.grandma, denied.target));
        if (denied.grandma.action) {
          deniedKinds.add(denied.grandma.action.kind);
          if (denied.grandma.action.kind === 'grandmaTrolleyRide') deniedTrolley = true;
        }
        denied.grandma.hp = denied.grandma.maxHp; denied.target.hp = denied.target.maxHp;
      }
      assert.equal(deniedTrolley, false, `${difficulty} ${seat}: missing grant never starts Trolley Ride`);
      assert.ok([...deniedKinds].some(kind => (GRANDMA_ATTACKS as readonly string[]).includes(kind)), `${difficulty} ${seat}: legal alternatives remain when the special is denied`);
      denied.session.dispose();

      // Busy shared trolley slot: the special is refused and normal actions remain.
      const busy = grandmaAiFight(seat, 600, { difficulty });
      busy.state.grandma[seat].seed = 0; busy.state.grandma[seat].rngState = 0;
      setTrolleyAvailability(busy.state, seat, 'busy');
      primeRetreating(busy);
      const busyKinds = new Set<string>();
      for (let i = 0; i < 120; i++) {
        aiStep(busy, targetInputAway(busy.grandma, busy.target));
        if (busy.grandma.action) busyKinds.add(busy.grandma.action.kind);
        busy.grandma.hp = busy.grandma.maxHp; busy.target.hp = busy.target.maxHp;
      }
      assert.equal(busyKinds.has('grandmaTrolleyRide'), false, `${difficulty} ${seat}: a busy trolley refuses the special`);
      assert.ok([...busyKinds].some(kind => (GRANDMA_ATTACKS as readonly string[]).includes(kind)), `${difficulty} ${seat}: legal actions remain while the trolley is busy`);
      assert.equal(trolleyReady(busy.state, seat), false, `${difficulty} ${seat}: the manually busy slot stays busy until its owner releases it`);
      busy.session.dispose();

      // Blocked ride: the live player low-guards, then answers during the step-off recovery.
      const play = grandmaAiFight(seat, 600, { difficulty });
      play.state.grandma[seat].seed = 0; play.state.grandma[seat].rngState = 0;
      primeRetreating(play);
      aiStep(play, targetInputAway(play.grandma, play.target));
      assert.equal(play.grandma.action?.kind, 'grandmaTrolleyRide', `${difficulty} ${seat}: policy starts the ride for the live answer test`);
      const grandmaSlot = seat === 'p1' ? 'player' : 'worker';
      const guardInput = frame({ down: true, block: true });
      let blocked = false, answered = false, answerDuringRecovery = false;
      for (let i = 0; i < 220 && play.state.phase === 'fighting' && !answered; i++) {
        let sample: FightInput;
        if (!blocked) sample = guardInput;
        else if (play.target.stun <= 0 && !play.target.reaction && !play.target.action) sample = frame({}, [press('rearKick')]);
        else sample = frame({ down: true, block: true });
        const targetRecovering = play.grandma.action?.kind === 'grandmaTrolleyRide'
          && play.grandma.action.time > moves.grandmaTrolleyRide.windup + moves.grandmaTrolleyRide.active;
        const events = aiStep(play, sample);
        if (!blocked) blocked = events.some(event => event.type === 'block' && event.attack === 'grandmaTrolleyRide');
        const hit = events.find(event => event.type === 'hit' && event.target === grandmaSlot);
        if (hit) {
          answered = true;
          answerDuringRecovery = targetRecovering;
        }
      }
      assert.equal(blocked, true, `${difficulty} ${seat}: the live low guard answers the trolley contact`);
      assert.equal(play.target.hp, play.target.maxHp, `${difficulty} ${seat}: the blocked trip deals no health damage`);
      assert.equal(answered, true, `${difficulty} ${seat}: the player's normal answer lands during the step-off recovery`);
      assert.equal(answerDuringRecovery, true, `${difficulty} ${seat}: the recovery interval is usable for a normal response`);
      play.session.dispose();
    }
  }
});


