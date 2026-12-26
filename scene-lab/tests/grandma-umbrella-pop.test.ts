import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { combatData, ATTACK_IDS, GRANDMA_ATTACK_IDS, RANGED_ATTACK_IDS } from '../src/fight/combat-data.ts';
import { GRANDMA_POLICY_PATHS, GRANDMA_ATTACKS, GRANDMA_UMBRELLA_MAX_GAP, GRANDMA_UMBRELLA_MIN_GAP, grandmaPacing } from '../src/fight/grandma-brain.ts';
import { GRANDMA_POSE_REGISTRATION, registeredClipPose } from '../src/fight/pose-registration.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, fighterSpriteCategories, fighterVitals, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { STEP_SECONDS } from '../src/fight/time.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { moves, strikeAt } from '../src/fight/moves.ts';
import { meleeRoute } from '../src/fight/commands.ts';
import { scaleBox, scaleBoxes } from '../src/fight/grandma-scale.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { FightReplayRecorder, checkFightReplay, parseFightReplay, serializeFightReplay } from '../src/fight/replay.ts';
import { copyTraining } from '../src/fight/model.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import {
  UMBRELLA_POP_TRACK, UMBRELLA_PROPS, initialUmbrellaState, resetUmbrellaState, setUmbrellaAvailability,
  umbrellaPropForFighter, umbrellaReady,
} from '../src/fight/umbrella.ts';
import { policyPaths } from '../src/fight/cpu-policy.ts';
import { stageById } from '../src/game/route.ts';
import type { Difficulty } from '../src/fight/difficulty.ts';
import type { Fight, Fighter, FightEvent, InputEvent, MatchConfig, PressButton, Seat } from '../src/fight/types.ts';

/**
 * Grandma's Umbrella Pop special (#1139): the pinned specials-v2 art at
 * 0fd8cedb with separate character and open/closed prop drawings, #1134
 * calibrated geometry, one blockable mid canopy pulse with push, a standing
 * Forward → Back + Light chord on both seats and facings, the shared owned
 * umbrella slot, and the named `grandma` policy's close canopy-band answer in
 * both difficulties and the real Queue Story chapter.
 */
const SOURCE_REVISION = '0fd8cedbf271488e547cea79854be5ff28363e0c';
const MANIFEST = manifestJson as Record<string, Array<{ width: number; height: number; anchorX: number; anchorY: number; scale: number }>>;

interface LedgerRecord {
  key: string; index: number; id: string; pose: string;
  source: string; source_revision: string; source_sha256: string;
  source_sheet_sha256?: string;
  calibration: number; preview_camera?: number; preview_width?: number; preview_scale?: number;
  runtime: string; runtime_sha256: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number; previewScale?: number };
  provisional_scale?: number;
  rgba_matches_source?: boolean; bbox: number[];
  transparent?: number; sole_above_anchor?: number; crown?: number;
  hurt?: Array<{ left: number; bottom: number; right: number; top: number }>;
  sockets?: Record<string, number[]>;
}
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/grandma-umbrella-pop-v1/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
const characterRecords = ledger.filter(entry => entry.key === 'grandmaUmbrellaPop');
const propRecords = ledger.filter(entry => entry.key === 'umbrellaClosed' || entry.key === 'umbrellaOpen');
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
const chordSteps = (facing: 1 | -1): FightInput[] => {
  const forward = facing === 1 ? 'right' : 'left', back = facing === 1 ? 'left' : 'right';
  return [
    frame({}, [dirEvent({ [forward]: true })]),
    frame({}, [dirEvent({})]),
    frame({}, [dirEvent({ [back]: true })]),
    frame({}, [dirEvent({})]),
    frame({}, [press('light')]),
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
function branch(seat: Seat, gap = 320, options: { onLeft?: boolean; registry?: FighterRegistry; grandmaId?: string; guard?: boolean } = {}): Round {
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
  other.blocking = options.guard === true;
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

interface AiFixture { state: Fight; session: FightSession; grandma: Fighter; target: Fighter }
function grandmaFight(seat: Seat, gap: number, options: { difficulty?: Difficulty; registry?: FighterRegistry; id?: string; onLeft?: boolean; training?: boolean; gapIsLeft?: boolean } = {}): AiFixture {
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
  grandma.x = onLeft ? 400 : 1000;
  if (options.gapIsLeft) { grandma.x = onLeft ? 1000 : 400; }
  target.x = grandma.x + (onLeft ? gap : -gap);
  grandma.facing = onLeft ? 1 : -1; target.facing = -grandma.facing as 1 | -1;
  const session = new FightSession(difficulty, options.training === true, state, undefined, undefined, registry);
  return { state, session, grandma, target };
}
function targetInputToward(grandma: Fighter, target: Fighter): FightInput {
  const towardRight = grandma.x > target.x;
  return frame({ right: towardRight, left: !towardRight });
}
function aiStep(f: AiFixture, targetInput: FightInput, seat: Seat): FightEvent[] {
  if (seat === 'p2') f.session.stepFrame(targetInput);
  else f.session.stepRound({ p1: idleFightInput(), p2: targetInput });
  return [...(f.state.events as FightEvent[])];
}
/** One real walking step with Grandma stunned establishes the observed advancing read for the next policy step. */
function primeAdvancing(f: AiFixture, seat: Seat): void {
  f.grandma.stun = 0.2;
  aiStep(f, targetInputToward(f.grandma, f.target), seat);
  f.grandma.stun = 0;
}
function withoutGrant(id: string, drops: readonly string[]): FighterRegistry {
  const base = FIGHTERS.descriptor('grandma');
  const descriptor: FighterDescriptor = { ...base, id, grants: base.grants.filter(grant => !drops.includes(grant)) };
  return defineFighterRegistry([FIGHTERS.descriptor('boxer'), descriptor]);
}

test('Umbrella Pop joins the catalog and Grandma grant with the calibrated canopy pulse and shared umbrella contract', () => {
  assert.equal((ATTACK_IDS as readonly string[]).includes('grandmaUmbrellaPop'), true);
  assert.deepEqual(GRANDMA_ATTACK_IDS, ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaLowTumble', 'grandmaTrolleyWrap', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang']);
  assert.deepEqual(fighterAttackGrants('grandma'), ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaScuff', 'grandmaBoot', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaTicket', 'grandmaQueue', 'grandmaLowSweep', 'grandmaUmbrellaPop', 'grandmaStoolBackflip', 'grandmaTrolleyRide', 'grandmaTrolleyWrap', 'grandmaLowTumble', 'grandmaUmbrellaFlight', 'grandmaUmbrellaPoke', 'grandmaUmbrellaBoomerang']);  assert.equal(FIGHTERS.descriptor('grandma').art.poses, GRANDMA_POSE_REGISTRATION);
  assert.deepEqual(meleeRoute('grandmaUmbrellaPop'), { stance: 'standing', entry: 'standalone', transition: 'hold' });
  assert.equal(RANGED_ATTACK_IDS.includes('grandmaUmbrellaPop'), false, 'the canopy is a melee strike, not a projectile');
  assert.equal(combatData.commands.combo.recipes.some(recipe => (recipe.moves as readonly string[]).includes('grandmaUmbrellaPop')), false, 'no recipe extends the opening');
  assert.equal(RULES_IDENTITY_VERSION, 170);
  const move = moves.grandmaUmbrellaPop;
  assert.deepEqual(move.cels.map(cel => cel.phase), ['windup', 'windup', 'windup', 'active', 'settle', 'recovery']);
  assert.deepEqual(move.cels.map(cel => cel.pose), [0, 1, 1, 1, 1, 0]);
  assert.deepEqual(move.cels.map(cel => cel.duration), [0.14, 0.11, 0.04, 0.10, 0.10, 0.12], 'the handoff preview timeline is the runtime timeline');
  assert.equal(move.windup, 0.29); assert.equal(move.active, 0.10); assert.equal(move.recovery, 0.22);
  assert.equal(move.damage, 15); assert.equal(move.level, 'mid'); assert.equal(move.push, 80); assert.equal(move.guardPush, 35);
  assert.equal(move.hitstun, 0.5); assert.deepEqual(move.stop, [0.06, 0.09]); assert.equal(move.reaction, 'heavy'); assert.equal(move.lift, 0);
  assert.equal('advance' in move, false);
  assert.equal(strikeAt('grandmaUmbrellaPop', move.windup - 0.001), -1);
  assert.equal(strikeAt('grandmaUmbrellaPop', move.windup), 0);
  assert.equal(strikeAt('grandmaUmbrellaPop', move.windup + move.active + 0.001), -1);
  const active = move.cels.find(cel => cel.phase === 'active')!;
  assert.deepEqual(active.hit, [scaleBox({ left: 100.0, bottom: 121.2, right: 304.9, top: 334.7 })]);
  assert.equal(active.hit[0]!.right, 411.615);
  for (const kind of ['grandmaNearPalm', 'grandmaFarPalm', 'grandmaDoublePalm', 'grandmaLowPalm', 'grandmaLowNudge', 'grandmaLowRise', 'grandmaScuff', 'grandmaBoot', 'grandmaLowSweep', 'grandmaTicket', 'grandmaQueue'] as const) {
    assert.ok(GRANDMA_ATTACK_IDS.includes(kind) && fighterAttackGrants('grandma').includes(kind), `${kind} stays granted`);
  }
  assert.deepEqual(policyPaths('grandma', 'p1'), GRANDMA_POLICY_PATHS);
  assert.ok(GRANDMA_POLICY_PATHS.some(path => path.length === 1 && path[0] === 'grandmaUmbrellaPop'));
  assert.ok(fighterSpriteCategories('grandma').includes('umbrellaClosed') && fighterSpriteCategories('grandma').includes('umbrellaOpen'));
  const s = createFightState('street', false, { p1: 'grandma', p2: 'grandma', controllers: { p1: 'human', p2: 'human' } }, FIGHTERS);
  assert.deepEqual(s.umbrella, initialUmbrellaState());
  assert.equal(umbrellaReady(s, 'p1') && umbrellaReady(s, 'p2'), true);
  setUmbrellaAvailability(s, 'p1', 'away');
  assert.equal(umbrellaReady(s, 'p1'), false); assert.equal(umbrellaReady(s, 'p2'), true);
  resetUmbrellaState(s);
  assert.equal(umbrellaReady(s, 'p1'), true);
});

test('the two character cels and four separate prop images match the pinned handoff, checksums and lossless ledger', () => {
  assert.deepEqual(characterRecords.map(entry => entry.index), [0, 1]);
  assert.deepEqual(characterRecords.map(entry => entry.pose), ['umb-ready', 'umb-press']);
  assert.equal(propRecords.length, 2);
  for (const entry of characterRecords) {
    const pinned = registration.frames[entry.pose]!;
    assert.equal(entry.source_revision, SOURCE_REVISION);
    assert.equal(entry.rgba_matches_source, true);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(sha256(source), entry.source_sha256, `${entry.pose}: pinned source hash`);
    assert.equal(entry.source_sha256, pinnedSums.get(`poses/${entry.pose}.png`), `${entry.pose}: handoff checksum`);
    assert.equal(entry.registration.scale, pinned.scale, `${entry.pose}: pinned kit scale unchanged`);
    assert.equal(entry.registration.anchorX, pinned.anchor[0]); assert.equal(entry.registration.anchorY, pinned.anchor[1]);
    assert.equal(entry.sockets?.grip?.[0], pinned.sockets.grip[0]); assert.equal(entry.sockets?.grip?.[1], pinned.sockets.grip[1]);
    const bytes = readFileSync(new URL(`../../${entry.runtime}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP');
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L');
    assert.equal(sha256(bytes), entry.runtime_sha256);
    assert.deepEqual(MANIFEST.grandmaUmbrellaPop![entry.index], { width: entry.registration.width, height: entry.registration.height, anchorX: entry.registration.anchorX, anchorY: entry.registration.anchorY, scale: entry.registration.scale });
    assert.deepEqual(combatData.geometry.grandmaUmbrellaPop[entry.index], scaleBoxes(entry.hurt!), `${entry.pose}: measured hurt scales by #1134`);
    assert.equal(registeredClipPose(GRANDMA_POSE_REGISTRATION, 'grandmaUmbrellaPop', entry.index).frame, entry.index);
  }
  const setKeys = ['umbrellaClosed', 'umbrellaOpen'] as const;
  propRecords.forEach((entry, index) => {
    const key = setKeys[index]!;
    const name = index === 0 ? 'umb-closed' : 'umb-open';
    const pinned = registration.props[name]!;
    assert.equal(entry.key, key);
    assert.equal(entry.source_revision, SOURCE_REVISION);
    assert.equal(entry.calibration, 1.35);
    assert.equal(entry.preview_camera, 0.58);
    assert.equal(entry.preview_width, pinned.previewWidth);
    const source = readFileSync(new URL(`../../${entry.source}`, import.meta.url));
    assert.equal(sha256(source), entry.source_sha256);
    assert.equal(entry.source_sha256, pinnedSums.get(`props/${name}.png`));
    const bytes = readFileSync(new URL(`../../${entry.runtime}`, import.meta.url));
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L');
    assert.equal(sha256(bytes), entry.runtime_sha256);
    assert.equal(UMBRELLA_PROPS[index === 0 ? 'closed' : 'open'].set, key);
    assert.deepEqual(UMBRELLA_PROPS[index === 0 ? 'closed' : 'open'].sockets, pinned.sockets);
    assert.deepEqual(entry.sockets, pinned.sockets);
    const frame = MANIFEST[key]![0]!;
    assert.equal(frame.anchorX, pinned.sockets.grip[0]); assert.equal(frame.anchorY, pinned.sockets.grip[1]);
    assert.equal(frame.width, entry.registration.width); assert.equal(frame.height, entry.registration.height);
    assert.ok(Math.abs(frame.scale - (pinned.previewWidth / (0.58 * frame.width)) * 1.35) < 1e-7, `${key}: calibrated prop scale`);
    assert.equal(frame.scale, entry.registration.scale);
  });
  assert.notEqual(MANIFEST.grandmaUmbrellaPop![0]!.width, MANIFEST.umbrellaClosed![0]!.width);
  assert.notEqual(MANIFEST.grandmaUmbrellaPop![1]!.width, MANIFEST.umbrellaOpen![0]!.width);
  assert.equal('umbrellaClosed' in GRANDMA_POSE_REGISTRATION.clips, false);
  assert.equal('umbrellaOpen' in GRANDMA_POSE_REGISTRATION.clips, false);
});

test('the prop follows the cel track around one fixed grip socket and clears on interruption', () => {
  const start = branch('p1', 340);
  assert.equal(umbrellaPropForFighter(start.me, moves), null);
  playChord(start);
  assert.equal(start.me.action?.kind, 'grandmaUmbrellaPop');
  const seen: Array<{ prop: string; rotation: number; bloom: number; pose: number }> = [];
  let lastCel = -1;
  while (start.me.action) {
    const view = umbrellaPropForFighter(start.me, moves);
    assert.ok(view, 'the prop draws during every live cel');
    const celIndex = start.me.action.time < 0.14 ? 0 : start.me.action.time < 0.25 ? 1 : start.me.action.time < 0.29 ? 2 : start.me.action.time < 0.39 ? 3 : start.me.action.time < 0.49 ? 4 : 5;
    if (celIndex !== lastCel) {
      seen.push({ prop: view.prop, rotation: view.rotation, bloom: view.bloom, pose: view.pose });
      lastCel = celIndex;
    }
    stepRound(start, idleFightInput());
  }
  assert.deepEqual(seen.map(entry => entry.prop), ['closed', 'closed', 'open', 'open', 'open', 'closed']);
  assert.deepEqual(seen.map(entry => entry.rotation), [36, 1, -90, -90, -90, 37]);
  assert.deepEqual(seen.map(entry => entry.bloom), [1, 1, 0.55, 1, 1, 1]);
  assert.deepEqual(seen.map(entry => entry.pose), [0, 1, 1, 1, 1, 0]);
  assert.equal(seen.length, UMBRELLA_POP_TRACK.length);
  // The closed/hold and bloom/open keys share the exact umb-press grip socket: same handle position before and after bloom.
  for (const onLeft of [true, false]) {
    const bloom = branch('p1', 340, { onLeft });
    playChord(bloom);
    const grips: Array<{ dx: number; dy: number; pose: number; prop: string }> = [];
    while (bloom.me.action) {
      const view = umbrellaPropForFighter(bloom.me, moves)!;
      if (view.pose === 1) {
        const frame = MANIFEST.grandmaUmbrellaPop![view.pose]!;
        const scale = frame.scale * 1.35;
        grips.push({
          dx: (view.grip[0] - frame.anchorX) * scale * bloom.me.facing,
          dy: (frame.anchorY - view.grip[1]) * scale,
          pose: view.pose, prop: view.prop,
        });
      }
      stepRound(bloom, idleFightInput());
    }
    assert.ok(grips.some(entry => entry.prop === 'closed' && entry.pose === 1));
    assert.ok(grips.some(entry => entry.prop === 'open' && entry.pose === 1));
    assert.equal(new Set(grips.map(entry => `${entry.dx.toFixed(6)},${entry.dy.toFixed(6)}`)).size, 1, `${onLeft ? 'right' : 'left'}: grip stays fixed across the bloom`);
    bloom.round.dispose();
  }
  // Interruption in the startup clears the action and the prop; no contact lands; the slot stays held for the next chord.
  const interrupted = branch('p1', 150);
  interrupted.me.x = 600; interrupted.other.x = 750; interrupted.me.facing = 1; interrupted.other.facing = -1;
  playChord(interrupted);
  assert.equal(interrupted.me.action?.kind, 'grandmaUmbrellaPop');
  assert.ok(umbrellaPropForFighter(interrupted.me, moves));
  const hp0 = interrupted.me.hp;
  let interruptedByHit = false;
  for (let i = 0; i < 20 && !interruptedByHit; i++) {
    const events = stepRound(interrupted, idleFightInput(), frame({}, [press('light')]));
    interruptedByHit = events.some(event => event.type === 'hit' && event.attack === 'jab' && event.target === 'player');
  }
  assert.equal(interruptedByHit, true, 'the Boxer jab interrupts the Umbrella Pop windup');
  assert.equal(interrupted.me.action, null, 'the interrupted action is cleared');
  assert.equal(umbrellaPropForFighter(interrupted.me, moves), null, 'the prop resets with the interruption');
  assert.equal(interrupted.s.umbrella.slots.player.availability, 'held', 'the shared umbrella slot stays owned');
  assert.ok(interrupted.me.hp < hp0);
  for (let i = 0; i < 240 && (interrupted.me.reaction || interrupted.me.stun > 0); i++) stepRound(interrupted, idleFightInput());
  interrupted.other.x = 600 + 320;
  playChord(interrupted);
  assert.equal(interrupted.me.action?.kind, 'grandmaUmbrellaPop', 'the fresh chord starts after the interruption ended');
  interrupted.round.dispose();
  start.round.dispose();
});

test('the chord starts Umbrella Pop on both seats and facings while plain, Ticket and Queue routes keep priority', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const b = branch(seat, 320, { onLeft });
      const facing = b.me.facing as 1 | -1;
      for (const sample of chordSteps(facing)) stepRound(b, sample);
      assert.equal(b.me.action?.kind, 'grandmaUmbrellaPop', `${seat} ${onLeft ? 'right' : 'left'}: Forward → Back + Light starts`);
      assert.equal(b.me.action?.exec, 1, `${seat}: one execution id`);
      assert.equal(b.me.crouch, false);
      b.round.dispose();
    }
  }
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, 320);
    const facing = b.me.facing as 1 | -1;
    const back = facing === 1 ? 'left' : 'right', forward = facing === 1 ? 'right' : 'left';
    for (const sample of [
      frame({}, [dirEvent({ [back]: true })]), frame({}, [dirEvent({})]),
      frame({}, [dirEvent({ [forward]: true })]), frame({}, [dirEvent({})]),
      frame({}, [press('light')]),
    ]) stepRound(b, sample);
    assert.equal(b.me.action?.kind, 'grandmaTicket', `${seat}: Back → Forward + Light keeps Ticket No. 111`);
    for (let i = 0; i < 240 && b.me.action; i++) stepRound(b, idleFightInput());
    for (const sample of [
      frame({}, [dirEvent({ [forward]: true })]), frame({}, [dirEvent({})]),
      frame({}, [dirEvent({ [forward]: true })]), frame({}, [dirEvent({})]),
      frame({}, [press('heavy')]),
    ]) stepRound(b, sample);
    assert.equal(b.me.action?.kind, 'grandmaQueue', `${seat}: Forward → Forward + Heavy keeps The Queue Starts Here`);
    for (let i = 0; i < 240 && b.me.action; i++) stepRound(b, idleFightInput());
    stepRound(b, frame({}, [press('light')]));
    assert.ok(['grandmaNearPalm', 'grandmaFarPalm'].includes(b.me.action?.kind ?? ''), `${seat}: plain Light keeps the palms`);
    for (let i = 0; i < 240 && b.me.action; i++) stepRound(b, idleFightInput());
    stepRound(b, frame({ down: true }, [dirEvent({ [forward]: true })]));
    stepRound(b, frame({ down: true }, [dirEvent({})]));
    stepRound(b, frame({ down: true }, [dirEvent({ [back]: true })]));
    stepRound(b, frame({ down: true }, [dirEvent({})]));
    stepRound(b, frame({ down: true }, [press('light')]));
    assert.equal(b.me.action?.kind, 'grandmaLowPalm', `${seat}: Down + Light keeps the crouching palm over the chord`);
    for (let i = 0; i < 240 && b.me.action; i++) stepRound(b, idleFightInput());
    b.other.x = b.me.x + facing * 320;
    for (const sample of chordSteps(facing)) {
      const held = frame({ ...sample.held, block: true }, [...(sample.events ?? [])]);
      stepRound(b, held);
    }
    assert.notEqual(b.me.action?.kind, 'grandmaUmbrellaPop', `${seat}: held guard denies the chord`);
    for (let i = 0; i < 240 && b.me.action; i++) stepRound(b, idleFightInput());
    for (const sample of chordSteps(facing)) stepRound(b, sample);
    assert.equal(b.me.action?.kind, 'grandmaUmbrellaPop');
    for (let i = 0; i < 240 && b.me.action; i++) stepRound(b, idleFightInput());
    stepRound(b, frame({}, [press('light')]));
    assert.ok(['grandmaNearPalm', 'grandmaFarPalm'].includes(b.me.action?.kind ?? ''), `${seat}: consumed taps leave plain Light to the palms`);
    b.round.dispose();
  }
});

test('the canopy pulse scores once with clean push, smaller guard push and no knock-down; misses stay clean', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const clean = branch(seat, 320, { onLeft });
      const facing = clean.me.facing as 1 | -1;
      for (const sample of chordSteps(facing)) stepRound(clean, sample);
      const hp0 = clean.other.hp, x0 = clean.other.x;
      let hits = 0, blocks = 0, contacts = 0;
      const activeContacts = new Set<number>();
      for (let i = 0; i < 120 && clean.me.action; i++) {
        const events = stepRound(clean, idleFightInput());
        for (const event of events) {
          if (event.type === 'hit' && event.attack === 'grandmaUmbrellaPop') { hits++; activeContacts.add(event.strike ?? 0); }
          if (event.type === 'block' && event.attack === 'grandmaUmbrellaPop') blocks++;
        }
        contacts = Math.max(contacts, clean.me.action?.contacts?.length ?? 0);
      }
      assert.equal(hits, 1, `${seat} ${onLeft}: clean canopy contact lands exactly once`);
      assert.equal(blocks, 0);
      assert.equal(contacts, 1, 'repeated overlap during the opening scores once');
      assert.deepEqual([...activeContacts], [0]);
      assert.equal(clean.other.hp, hp0 - 15);
      assert.equal(clean.other.reaction, 'heavy');
      assert.equal(clean.other.y, 0, 'no launch or knockdown');
      const cleanPush = (clean.other.x - x0) * facing;
      assert.ok(cleanPush > 20, `${seat} ${onLeft}: clean push is visible (${cleanPush.toFixed(1)})`);
      let recoverySteps = 0;
      while (recoverySteps < 180 && (clean.other.reaction || clean.other.stun > 0)) {
        stepRound(clean, idleFightInput());
        recoverySteps++;
      }
      assert.ok(recoverySteps < 180, `${seat} ${onLeft}: the heavy reaction settles into ordinary finite recovery`);
      assert.equal(clean.other.reaction, null, 'the target returns to neutral');
      assert.ok(clean.other.stun <= 0, 'the target regains control after the finite stun');
      stepRound(clean, idleFightInput(), frame({}, [press('light')]));
      assert.ok(clean.other.action !== null, `${seat} ${onLeft}: the target can start an ordinary move after recovery`);
      clean.round.dispose();

      const guarded = branch(seat, 320, { onLeft, guard: true });
      for (const sample of chordSteps(facing)) stepRound(guarded, sample);
      const gx0 = guarded.other.x, gh0 = guarded.other.hp;
      let blockEvents = 0;
      for (let i = 0; i < 120 && guarded.me.action; i++) {
        const events = stepRound(guarded, idleFightInput(), frame({ block: true }));
        blockEvents += events.filter(event => event.type === 'block' && event.attack === 'grandmaUmbrellaPop').length;
      }
      assert.equal(blockEvents, 1, `${seat} ${onLeft}: guard blocks the canopy once`);
      assert.equal(guarded.other.hp, gh0, 'guard takes no health damage');
      assert.ok(guarded.other.guard < 100, 'guard meter pays the ordinary block cost');
      const guardPush = (guarded.other.x - gx0) * facing;
      assert.ok(guardPush > 5, `${seat} ${onLeft}: guard push is visible (${guardPush.toFixed(1)})`);
      assert.ok(guardPush < cleanPush - 5, `guard push (${guardPush.toFixed(1)}) stays smaller than clean push (${cleanPush.toFixed(1)})`);
      guarded.round.dispose();
    }
  }
  const far = branch('p1', 560);
  const farHp = far.other.hp, farX = far.other.x;
  for (const sample of chordSteps(1)) stepRound(far, sample);
  let farHits = 0;
  for (let i = 0; i < 120 && far.me.action; i++) farHits += stepRound(far, idleFightInput()).filter(event => event.type === 'hit' && event.attack === 'grandmaUmbrellaPop').length;
  assert.equal(farHits, 0, 'out-of-range target stays untouched');
  assert.equal(far.other.hp, farHp); assert.equal(far.other.x, farX);
  far.round.dispose();
  const airborne = branch('p1', 320);
  airborne.other.y = 460; airborne.other.vy = 0;
  for (const sample of chordSteps(1)) stepRound(airborne, sample);
  let airHits = 0;
  for (let i = 0; i < 120 && airborne.me.action; i++) {
    airborne.other.y = 460; airborne.other.vy = 0;
    airHits += stepRound(airborne, idleFightInput()).filter(event => event.type === 'hit' && event.attack === 'grandmaUmbrellaPop').length;
  }
  assert.equal(airHits, 0, 'an airborne target outside the canopy band is missed');
  assert.equal(airborne.other.hp, farHp);
  airborne.round.dispose();
  const crouched = branch('p1', 320);
  crouched.other.crouch = true;
  for (const sample of chordSteps(1)) stepRound(crouched, sample);
  let crouchHits = 0;
  for (let i = 0; i < 120 && crouched.me.action; i++) {
    crouched.other.crouch = true;
    crouchHits += stepRound(crouched, idleFightInput(), frame({ down: true })).filter(event => event.type === 'hit' && event.attack === 'grandmaUmbrellaPop').length;
  }
  assert.equal(crouchHits, 1, 'the chest-height canopy still reaches a crouching grounded challenger');
  crouched.round.dispose();
});

test('umbrella availability gates the chord, survives round/free-practice reset and defaults to held', () => {
  const b = branch('p1', 320);
  setUmbrellaAvailability(b.s, 'p1', 'away');
  playChord(b);
  assert.notEqual(b.me.action?.kind, 'grandmaUmbrellaPop', 'an away umbrella refuses the chord');
  for (let i = 0; i < 30 && b.me.action; i++) stepRound(b, idleFightInput());
  stepRound(b, frame({}, [press('light')]));
  assert.ok(['grandmaNearPalm', 'grandmaFarPalm'].includes(b.me.action?.kind ?? ''), 'normal moves stay available while the umbrella is away');
  b.round.dispose();

  const round = createPvPRound({ p1: 'grandma', p2: 'boxer', p2Controller: 'human' });
  const s = begin(round);
  const me = s.player, other = s.worker;
  me.x = 600; other.x = 920; me.facing = 1; other.facing = -1;
  setUmbrellaAvailability(s, 'p1', 'away');
  for (const input of chordSteps(1)) round.stepFrame({ p1: input, p2: idleFightInput() });
  assert.notEqual(me.action?.kind, 'grandmaUmbrellaPop');
  resetUmbrellaState(s);
  for (let k = 0; k < 4; k++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  for (const input of chordSteps(1)) round.stepFrame({ p1: input, p2: idleFightInput() });
  assert.equal(me.action?.kind, 'grandmaUmbrellaPop', 'reset umbrella slot allows the chord');
  round.dispose();

  const practice = prepareFreePractice({ player: 'grandma', dummy: 'boxer' }, 'idle');
  setUmbrellaAvailability(practice, 'p1', 'away');
  sessionOf(practice).training.stageFreePractice(false);
  assert.equal(umbrellaReady(practice, 'p1'), true, 'the free-practice boundary restores the held umbrella');
  sessionOf(practice).dispose();
});

test('the named production grandma policy starts Umbrella Pop from a legal advancing canopy-band setup on both seats and difficulty profiles', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const f = grandmaFight(seat, 395, { difficulty, onLeft });
        f.state.grandma[seat].seed = 0; f.state.grandma[seat].rngState = 0;
        const startX = f.grandma.x;
        primeAdvancing(f, seat);
        aiStep(f, targetInputToward(f.grandma, f.target), seat);
        assert.equal(f.grandma.action?.kind, 'grandmaUmbrellaPop', `${difficulty} ${seat} ${onLeft ? 'right' : 'left'}: named grandma policy starts Umbrella Pop`);
        assert.equal(f.grandma.action?.exec, 1, 'one authorized execution id');
        assert.equal(f.grandma.action?.time, 0, 'the clip starts on its first step');
        assert.equal(f.grandma.x, startX, 'no root step is declared');
        f.session.dispose();
      }
    }
  }
});

test('the production policy keeps a readable tell and usable recovery on block, and legal alternatives when the special is unavailable or out of range', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      const f = grandmaFight(seat, 395, { difficulty });
      f.state.grandma[seat].seed = 0; f.state.grandma[seat].rngState = 0;
      primeAdvancing(f, seat);
      aiStep(f, targetInputToward(f.grandma, f.target), seat);
      assert.equal(f.grandma.action?.kind, 'grandmaUmbrellaPop', `${difficulty} ${seat}: pop starts`);
      assert.ok(moves.grandmaUmbrellaPop.windup >= 0.2, 'the startup is a readable tell');
      const grandmaSlot = seat === 'p1' ? 'player' : 'worker';
      let blocked = false, answered = false, answerDuringRecovery = false;
      for (let i = 0; i < 100 && f.state.phase === 'fighting' && !answered; i++) {
        let sample: FightInput;
        if (!blocked) sample = frame({ block: true });
        else if (f.target.stun <= 0 && !f.target.reaction && !f.target.action) sample = frame({}, [press('rearKick')]);
        else sample = idle();
        const recovering = f.grandma.action?.kind === 'grandmaUmbrellaPop'
          && f.grandma.action.time > moves.grandmaUmbrellaPop.windup + moves.grandmaUmbrellaPop.active;
        const events = aiStep(f, sample, seat);
        if (!blocked) blocked = events.some(event => event.type === 'block' && event.attack === 'grandmaUmbrellaPop');
        const hit = events.find(event => event.type === 'hit' && event.target === grandmaSlot);
        if (hit) {
          answered = true;
          answerDuringRecovery = recovering;
        }
      }
      assert.equal(blocked, true, `${difficulty} ${seat}: a deliberate block answers the pulse`);
      const memory = f.state.grandma[seat];
      assert.ok(memory.specialPause > 0 || answerDuringRecovery, 'the readable response window is charged');
      assert.ok(f.target.hp === f.target.maxHp, 'blocked pulse deals no damage');
      assert.equal(answered, true, `${difficulty} ${seat}: the usable recovery interval allows a normal player answer`);
      assert.equal(answerDuringRecovery, true, `${difficulty} ${seat}: the normal answer lands inside the committed recovery`);
      f.session.dispose();
    }
  }
  const noPop = withoutGrant('grandma-no-pop', ['grandmaUmbrellaPop']);
  for (const difficulty of ['warmup', 'street'] as const) {
    for (const seat of ['p1', 'p2'] as const) {
      const f = grandmaFight(seat, 395, { difficulty, registry: noPop, id: 'grandma-no-pop' });
      f.state.grandma[seat].seed = 0; f.state.grandma[seat].rngState = 0;
      primeAdvancing(f, seat);
      const kinds = new Set<string>();
      for (let i = 0; i < 120; i++) {
        aiStep(f, targetInputToward(f.grandma, f.target), seat);
        if (f.grandma.action) kinds.add(f.grandma.action.kind);
        f.grandma.hp = f.grandma.maxHp; f.target.hp = f.target.maxHp;
      }
      assert.equal(kinds.has('grandmaUmbrellaPop'), false, `${difficulty} ${seat}: missing grant never starts pop`);
      assert.ok([...kinds].some(kind => (GRANDMA_ATTACKS as readonly string[]).includes(kind)), `${difficulty} ${seat}: legal alternatives remain`);
      f.session.dispose();
    }
  }
  for (const seat of ['p1', 'p2'] as const) {
    const f = grandmaFight(seat, 395, { difficulty: 'street' });
    setUmbrellaAvailability(f.state, seat, 'away');
    f.state.grandma[seat].seed = 0; f.state.grandma[seat].rngState = 0;
    primeAdvancing(f, seat);
    const kinds = new Set<string>();
    for (let i = 0; i < 120; i++) {
      aiStep(f, targetInputToward(f.grandma, f.target), seat);
      if (f.grandma.action) kinds.add(f.grandma.action.kind);
      f.grandma.hp = f.grandma.maxHp; f.target.hp = f.target.maxHp;
    }
    assert.equal(kinds.has('grandmaUmbrellaPop'), false, `${seat}: away slot never starts pop`);
    assert.ok([...kinds].some(kind => (GRANDMA_ATTACKS as readonly string[]).includes(kind)), `${seat}: policy keeps alternative actions`);
    f.session.dispose();
  }
  // Out of range: staying outside the canopy band yields no pop.
  const far = grandmaFight('p2', 500);
  const farKinds = new Set<string>();
  for (let i = 0; i < 300; i++) {
    far.target.x = far.grandma.x + far.grandma.facing * 500;
    aiStep(far, idle(), 'p2');
    if (far.grandma.action) farKinds.add(far.grandma.action.kind);
    far.grandma.hp = far.grandma.maxHp;
    far.target.hp = far.target.maxHp;
  }
  assert.equal(farKinds.has('grandmaUmbrellaPop'), false, 'staying out of range yields no pop');
  far.session.dispose();
  // Deliberately held guard at advancing band never opens the unguarded-only canopy pulse.
  const guarded = grandmaFight('p2', 395);
  primeAdvancing(guarded, 'p2');
  guarded.target.blocking = true;
  guarded.target.walk = 0;
  guarded.target.velocity = Math.sign(guarded.grandma.x - guarded.target.x) * 320;
  aiStep(guarded, frame({ block: true }), 'p2');
  assert.notEqual(guarded.grandma.action?.kind, 'grandmaUmbrellaPop', 'a deliberately held guard is not fed the pulse');
  guarded.session.dispose();
  // A stationary challenger inside the band is not "closing in": no canopy pop.
  const stationary = grandmaFight('p2', 395);
  stationary.state.grandma.p2.seed = 0; stationary.state.grandma.p2.rngState = 0;
  let stationaryPop = false;
  for (let i = 0; i < 90; i++) {
    aiStep(stationary, idle(), 'p2');
    if (stationary.grandma.action?.kind === 'grandmaUmbrellaPop') stationaryPop = true;
    stationary.grandma.hp = stationary.grandma.maxHp; stationary.target.hp = stationary.target.maxHp;
  }
  assert.equal(stationaryPop, false, 'a stationary grounded target does not trigger the advancing-only umbrella answer');
  stationary.session.dispose();
  // Band edges: just outside MIN the ordinary melee applies; just inside/at MAX pops; one px beyond does not.
  // The Boxer closes one walk step before the CPU policy reads the gap in the same fixed step.
  const approach = fighterVitals('boxer', FIGHTERS).walkSpeed * STEP_SECONDS;
  for (const [gap, expected] of [[GRANDMA_UMBRELLA_MIN_GAP - 0.01, false], [GRANDMA_UMBRELLA_MIN_GAP + 0.01, true], [GRANDMA_UMBRELLA_MAX_GAP - 0.01, true], [GRANDMA_UMBRELLA_MAX_GAP + 1, false]] as const) {
    const edge = grandmaFight('p2', gap + approach * 2);
    edge.state.grandma.p2.seed = 0; edge.state.grandma.p2.rngState = 0;
    primeAdvancing(edge, 'p2');
    aiStep(edge, targetInputToward(edge.grandma, edge.target), 'p2');
    assert.equal(edge.grandma.action?.kind === 'grandmaUmbrellaPop', expected, `policy canopy band boundary at gap ${gap}`);
    edge.session.dispose();
  }
  assert.ok(GRANDMA_UMBRELLA_MIN_GAP < GRANDMA_UMBRELLA_MAX_GAP);
  assert.ok(grandmaPacing('warmup').specialYield > grandmaPacing('street').specialYield);
});

test('a real Queue Story player sees both difficulty profiles answer the canopy pulse and the CPU still acts when the special is denied', () => {
  for (const difficulty of ['warmup', 'street'] as const) {
    const stage = stageById('queue');
    assert.deepEqual(stage.encounter, { kind: 'fight', opponent: 'Бабка', character: 'grandma', arena: 'mfc-queue' });
    for (const withPop of [true, false]) {
      const match: MatchConfig = { p1: 'boxer', p2: 'grandma', controllers: { p1: 'human', p2: 'ai' } };
      const registry = withPop ? FIGHTERS : withoutGrant('grandma', ['grandmaUmbrellaPop']);
      const state = createFightState(difficulty, false, match, registry);
      const session = new FightSession(difficulty, false, state, undefined, undefined, registry);
      session.start();
      for (let i = 0; i < 2000 && state.phase !== 'fighting'; i++) session.stepFrame(idleFightInput());
      assert.equal(state.match.p2, 'grandma');
      // Stage the live Queue confrontation just outside the queue band, with Grandma's
      // opening action recently finished, and walk the real player toward her.
      state.player.x = 600; state.player.facing = 1;
      state.worker.x = 992; state.worker.facing = -1;
      state.grandma.p2.seed = 0; state.grandma.p2.rngState = 0;
      state.grandma.p2.attackPause = 0.03; state.grandma.p2.specialPause = 0.03;
      const kinds = new Set<string>(), props = new Set<string>();
      let popStarted = false, blockedPop = false, answered = false, answerDuringRecovery = false;
      for (let tick = 0; tick < 220 && state.phase === 'fighting' && !answered; tick++) {
        let sample: FightInput;
        if (!withPop) {
          sample = idle();
        } else if (!popStarted) {
          sample = frame({ right: state.worker.x > state.player.x, left: state.worker.x < state.player.x });
        } else if (!blockedPop) {
          sample = frame({ block: true });
        } else if (state.player.stun <= 0 && !state.player.reaction && !state.player.action) {
          sample = frame({}, [press('rearKick')]);
        } else sample = idle();
        const recovering = state.worker.action?.kind === 'grandmaUmbrellaPop'
          && state.worker.action.time > moves.grandmaUmbrellaPop.windup + moves.grandmaUmbrellaPop.active;
        session.stepFrame(sample);
        const events = state.events as FightEvent[];
        if (state.worker.action) kinds.add(state.worker.action.kind);
        const prop = umbrellaPropForFighter(state.worker, moves);
        if (prop) props.add(prop.prop);
        if (state.worker.action?.kind === 'grandmaUmbrellaPop') popStarted = true;
        if (events.some(event => event.type === 'block' && event.attack === 'grandmaUmbrellaPop')) blockedPop = true;
        if (events.some(event => event.type === 'hit' && event.target === 'worker')) {
          answered = true;
          answerDuringRecovery = recovering;
        }
      }
      if (withPop) {
        assert.equal(popStarted, true, `${difficulty}: the live Queue Story CPU starts Umbrella Pop as the player closes in`);
        assert.ok(props.has('closed') && props.has('open'), 'the umbrella prop shows closed and open phases during the live tell');
        assert.equal(blockedPop, true, `${difficulty}: the live player's block answers the canopy pulse`);
        assert.equal(state.player.hp, state.player.maxHp, 'blocked pulse leaves the live player untouched');
        assert.equal(answered, true, `${difficulty}: the live player lands a normal answer during the readable opening`);
        assert.equal(answerDuringRecovery, true, `${difficulty}: the answer lands inside the committed fold-away recovery`);
        assert.ok(moves.grandmaUmbrellaPop.windup >= 0.2 && moves.grandmaUmbrellaPop.recovery >= 0.2, 'readable tell and recovery on both profiles');
      } else {
        assert.equal(kinds.has('grandmaUmbrellaPop'), false, `${difficulty}: denied special never starts in the live Story route`);
        assert.ok([...kinds].some(kind => (GRANDMA_ATTACKS as readonly string[]).includes(kind)), `${difficulty}: CPU keeps legal alternatives`);
      }
      session.dispose();
    }
  }
});

test('the moment snapshot round-trips mid-bloom and preserves the umbrella slot; the replay reproduces a pop exchange', () => {
  const match: MatchConfig = { p1: 'grandma', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', true, match, FIGHTERS);
  state.phase = 'fighting'; state.resume = 'fighting'; state.countdown = 0;
  state.player.x = 600; state.player.facing = 1; state.worker.x = 920; state.worker.facing = -1;
  state.training.dummy = 'idle';
  const session = new FightSession('street', true, state, undefined, undefined, FIGHTERS);
  for (const sample of chordSteps(1)) session.stepFrame(sample);
  assert.equal(state.player.action?.kind, 'grandmaUmbrellaPop');
  for (let i = 0; i < 10; i++) session.stepFrame(idleFightInput());
  assert.equal(state.player.action?.kind, 'grandmaUmbrellaPop');
  assert.ok(umbrellaPropForFighter(state.player, moves)?.prop === 'closed' || umbrellaPropForFighter(state.player, moves)?.prop === 'open');
  const file = serializeTrainingSnapshot(state, { speed: 1, hitboxes: false });
  const parsed = parseTrainingSnapshot(file, { fighters: FIGHTERS });
  assert.deepEqual(parsed.state.umbrella, { slots: { player: { availability: 'held' }, worker: { availability: 'held' } } });
  const restored = restoreTrainingSnapshot(parsed);
  const reference = copyTraining(state);
  for (let i = 0; i < 120; i++) {
    sessionOf(reference).stepFrame(idleFightInput());
    sessionOf(restored).stepFrame(idleFightInput());
    assert.deepEqual(umbrellaPropForFighter(restored.player, moves), umbrellaPropForFighter(reference.player, moves), `prop view ${i}`);
    assert.deepEqual(restored, reference, `step ${i}`);
  }
  const json = JSON.parse(file) as { state: { umbrella?: unknown } };
  delete json.state.umbrella;
  const legacy = parseTrainingSnapshot(JSON.stringify(json), { fighters: FIGHTERS });
  assert.deepEqual(legacy.state.umbrella, { slots: { player: { availability: 'held' }, worker: { availability: 'held' } } });
  setUmbrellaAvailability(state, 'p1', 'away');
  state.player.action = null; state.player.reaction = null; state.player.stun = 0;
  const awayFile = serializeTrainingSnapshot(state, { speed: 1, hitboxes: false });
  const awayParsed = parseTrainingSnapshot(awayFile, { fighters: FIGHTERS });
  assert.equal(awayParsed.state.umbrella!.slots.player.availability, 'away');
  assert.equal(awayParsed.state.umbrella!.slots.worker.availability, 'held');
  session.dispose();

  const replayMatch: MatchConfig = { p1: 'boxer', p2: 'grandma', controllers: { p1: 'human', p2: 'ai' } };
  const live = new FightSession('street', false, undefined, undefined, replayMatch, FIGHTERS);
  const recorder = new FightReplayRecorder({ difficulty: 'street', training: false, dummy: live.state.training.dummy, match: replayMatch, build: 'umbrella-pop-test' }, live.profile());
  live.start();
  recorder.transition('start');
  let popSeen = false, ticketStarted = false, ticketBlocked = false, popBlocked = false, answered = false;
  for (let step = 0; step < 1400; step++) {
    const state = live.state as unknown as Fight;
    const g = state.worker, b = state.player;
    let sample: FightInput = idle();
    if (state.phase === 'fighting') {
      if (!popSeen) {
        if (!ticketStarted) {
          sample = idle();
          if (g.action?.kind === 'grandmaTicket' || state.ticket.active.length > 0) ticketStarted = true;
        } else if (!ticketBlocked) {
          sample = frame({ block: true });
          const blocked = (state.events as FightEvent[]).some(event => event.type === 'projectile' && event.projectile.phase === 'contact' && event.projectile.outcome === 'blocked');
          if (blocked) ticketBlocked = true;
        } else {
          const gap = Math.abs(g.x - b.x);
          const pause = state.grandma.p2.specialPause;
          if (pause > 0.03) {
            if (gap > 435) sample = frame({ right: g.x > b.x, left: g.x < b.x });
            else if (gap < 410) sample = frame({ right: g.x < b.x, left: g.x > b.x });
          } else sample = frame({ right: g.x > b.x, left: g.x < b.x });
        }
      } else if (!popBlocked) {
        sample = frame({ block: true });
      } else if (state.player.stun <= 0 && !state.player.reaction && !state.player.action) {
        sample = frame({}, [press('rearKick')]);
      }
    }
    live.stepFrame(sample);
    recorder.record(live.state, sample);
    const events = state.events as FightEvent[];
    popSeen ||= state.worker.action?.kind === 'grandmaUmbrellaPop';
    if (popSeen && !popBlocked) popBlocked = events.some(event => event.type === 'block' && event.attack === 'grandmaUmbrellaPop');
    answered ||= events.some(event => event.type === 'hit' && event.target === 'worker');
    if (answered && popSeen && ticketBlocked) break;
  }
  assert.equal(popSeen, true, 'the recorded exchange includes Umbrella Pop');
  assert.equal(popBlocked, true, 'the recorded Umbrella Pop was blocked');
  assert.equal(answered, true, 'the recorded exchange includes the answer');
  live.pause();
  recorder.transition('pause');
  const text = serializeFightReplay(recorder.snapshot(live.state, live.profile()));
  live.dispose();
  const replay = parseFightReplay(text, { build: 'umbrella-pop-test' });
  assert.ok(replay.commands.some(command => command.kind === 'grandmaUmbrellaPop'), 'the replay records the umbrella action');
  const verdict = checkFightReplay(replay, { build: 'umbrella-pop-test' });
  assert.equal(verdict.ok, true, verdict.mismatches.join('; '));
});

test('the Free Practice moment copy round-trips mid-action without losing the canopy contact', () => {
  const practice = prepareFreePractice({ player: 'grandma', dummy: 'boxer' }, 'idle');
  const session = sessionOf(practice);
  practice.player.x = 600; practice.player.facing = 1; practice.worker.x = 920; practice.worker.facing = -1;
  session.stepFrame(frame());
  for (const sample of chordSteps(1)) session.stepFrame(sample);
  assert.equal(practice.player.action?.kind, 'grandmaUmbrellaPop');
  for (let i = 0; i < 8; i++) session.stepFrame(idleFightInput());
  const moment = copyTraining(practice);
  const file = serializeTrainingSnapshot(practice, { speed: 1, hitboxes: false });
  const restored = restoreTrainingSnapshot(parseTrainingSnapshot(file, { fighters: FIGHTERS }));
  const hp0 = practice.worker.hp;
  for (let i = 0; i < 120; i++) {
    sessionOf(moment).stepFrame(idleFightInput());
    sessionOf(restored).stepFrame(idleFightInput());
    assert.deepEqual(restored, moment, `copy/restore step ${i}`);
  }
  assert.ok(restored.worker.hp < hp0, 'the copied moment landed the same canopy contact');
  session.dispose();
});
