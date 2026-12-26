import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ATTACK_IDS, type Attack } from '../src/fight/combat-data.ts';
import { DummyRecorder, DummyRecordingInputError, DummyRecordingLimitError, MAX_DUMMY_RECORDING_STEPS } from '../src/fight/dummy-recorder.ts';
import { UnknownFighterError } from '../src/fight/fighters.ts';
import { createPvPRound, type PvPRound, type RoundMatchup } from '../src/fight/pvp.ts';
import { FightSession } from '../src/fight/session.ts';
import { createFightState, idleInput, legacyMatch } from '../src/fight/state.ts';
import { FixedStepDriver } from '../src/fight/time.ts';
import type { CharacterId, DirectionFrame, Fight, InputEvent, PressButton } from '../src/fight/types.ts';
import type { FightInput } from '../src/fight/control-input.ts';

const neutral = (): DirectionFrame => ({ left: false, right: false, down: false, up: false, block: false });
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = [], jump = false, dodge = false): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump, dodge });
const dir = (held: Partial<DirectionFrame> = {}): InputEvent => ({ type: 'directions', frame: { ...neutral(), ...held } });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const forward = (facing: 1 | -1): Partial<DirectionFrame> => ({ [facing === 1 ? 'right' : 'left']: true });

type SeatScript = { held?: Partial<DirectionFrame>; events?: InputEvent[] };
const toFrame = (script: SeatScript): FightInput => frame(script.held ?? {}, script.events ?? (script.held ? [dir(script.held)] : []));
/** A started fighting round with a mutable fixture view at the given gap. */
function startedRound(matchup: RoundMatchup, gap = 220): { round: PvPRound; s: Fight } {
  const round = createPvPRound(matchup);
  round.start();
  const s = round.view() as unknown as Fight;
  for (let i = 0; i < 200 && s.phase === 'countdown'; i++) round.stepFrame({ p1: frame(), p2: frame() });
  assert.equal(s.phase, 'fighting');
  s.player.x = 800 - gap / 2; s.worker.x = 800 + gap / 2; s.player.facing = 1; s.worker.facing = -1;
  return { round, s };
}

test('a recorded press and release replays held frames, ordered events and one-shot requests', () => {
  const rec = new DummyRecorder();
  rec.startRecording('worker');
  rec.record(frame(forward(1)), 1);
  rec.record(frame(forward(1), [press('light'), press('light'), press('heavy')]), 1);
  rec.record(frame({}, [dir()], false, true), 1);
  rec.record(frame(forward(1), [], true), 1);
  rec.finishRecording();
  assert.equal(rec.info.steps, 4);
  rec.startPlayback('worker');
  assert.deepEqual(rec.sample(1).held, { left: false, right: true, down: false, up: false, block: false });
  const pressed = rec.sample(1);
  assert.deepEqual(pressed.events, [{ type: 'press', button: 'light' }, { type: 'press', button: 'light' }, { type: 'press', button: 'heavy' }]);
  const released = rec.sample(1);
  assert.deepEqual(released.held, neutral());
  assert.deepEqual(released.events, [{ type: 'directions', frame: neutral() }]);
  assert.equal(released.dodge, true);
  const jumped = rec.sample(1);
  assert.equal(jumped.jump, true);
  assert.equal(rec.info.state, 'idle');
  assert.throws(() => rec.sample(1), /Playback is not active/);
});

test('horizontal directions are semantic: held frames and directions events transform to the dummy facing', () => {
  const rec = new DummyRecorder();
  rec.startRecording('worker');
  rec.record(frame(forward(-1)), -1);          // facing -1: forward is left
  rec.record(frame({}, [dir(forward(-1))]), -1);
  rec.finishRecording();
  rec.startPlayback('worker');
  assert.deepEqual(rec.sample(1).held, { left: false, right: true, down: false, up: false, block: false });
  assert.deepEqual(rec.sample(1).events, [{ type: 'directions', frame: { left: false, right: true, down: false, up: false, block: false } }]);
  // Both samples consumed the two-step slot: playback released itself, a fresh run restarts at step 0.
  rec.startPlayback('worker');
  assert.deepEqual(rec.sample(-1).held, { left: true, right: false, down: false, up: false, block: false });
});

test('both-held and neutral horizontal states survive the round trip instead of becoming a special', () => {
  const rec = new DummyRecorder();
  rec.startRecording('worker');
  rec.record(frame({ left: true, right: true, down: true, block: true }), 1);
  rec.record(frame(), 1);
  rec.finishRecording();
  rec.startPlayback('worker');
  assert.deepEqual(rec.sample(-1).held, { left: true, right: true, down: true, up: false, block: true });
  assert.deepEqual(rec.sample(-1).held, neutral());
});

test('a dodge press keeps the directions captured at its edge across the semantic round trip (#770)', () => {
  const rec = new DummyRecorder();
  rec.startRecording('boxer');
  // The press is made while forward is held and the direction leaves before the executed step.
  rec.record({ held: neutral(), events: [dir(forward(1)), dir()], jump: false, dodge: true, dodgeContext: { ...neutral(), right: true } }, 1);
  rec.finishRecording();
  rec.startPlayback('boxer');
  const played = rec.sample(1);
  assert.equal(played.dodge, true);
  assert.deepEqual(played.held, neutral(), 'the consuming step really holds no direction');
  assert.deepEqual(played.dodgeContext, { left: false, right: true, down: false, up: false, block: false });
  // The same slot on the other side keeps the edge forward: the press classifies the same way.
  rec.startPlayback('boxer');
  const mirrored = rec.sample(-1);
  assert.equal(mirrored.dodge, true);
  assert.deepEqual(mirrored.dodgeContext, { left: true, right: false, down: false, up: false, block: false });
  // A press without a captured context stores none.
  const plain = new DummyRecorder();
  plain.startRecording('boxer');
  plain.record(frame({}, [], false, true), 1);
  plain.finishRecording();
  plain.startPlayback('boxer');
  assert.equal('dodgeContext' in plain.sample(1), false);
});

test('explicit operations gate every state; failed takes never damage the finished slot', () => {
  const rec = new DummyRecorder();
  assert.equal(rec.info.state, 'idle');
  assert.equal(rec.info.character, null);
  assert.equal(rec.info.steps, 0);
  assert.throws(() => rec.record(frame(), 1), /Recording has not started/);
  assert.throws(() => rec.finishRecording(), /Recording has not started/);
  assert.throws(() => rec.cancelRecording(), /Recording has not started/);
  assert.throws(() => rec.sample(1), /Playback is not active/);
  assert.throws(() => rec.stopPlayback(), /Playback is not active/);
  assert.throws(() => rec.startPlayback('worker'), /slot is empty/);
  rec.startRecording('worker');
  assert.throws(() => rec.startRecording('boxer'), /idle/);
  assert.throws(() => rec.startPlayback('worker'), /idle/);
  assert.throws(() => rec.clear(), /idle/);
  rec.record(frame(), 1);
  rec.cancelRecording();
  assert.equal(rec.info.steps, 0);
  rec.startRecording('worker');
  rec.record(frame(), 1);
  rec.finishRecording();
  assert.deepEqual(rec.info, { state: 'idle', character: 'worker', steps: 1, loop: false, position: 0 });
  assert.throws(() => rec.startPlayback('boxer'), /belongs to worker/);
  assert.equal(rec.info.state, 'idle');
  rec.startRecording('boxer');
  assert.throws(() => rec.finishRecording(), /at least one recorded step/);
  const afterFailedTake = rec.info;
  assert.equal(afterFailedTake.state, 'idle');
  assert.equal(afterFailedTake.character, 'worker');
  assert.equal(afterFailedTake.steps, 1);
  rec.startRecording('boxer');
  rec.cancelRecording();
  assert.equal(rec.info.steps, 1);
  rec.startPlayback('worker');
  rec.sample(1);
  assert.throws(() => rec.sample(1), /Playback is not active/);
  rec.startPlayback('worker', { loop: true });
  rec.sample(1);
  assert.equal(rec.info.state, 'playing');
  assert.equal(rec.info.loop, true);
  assert.equal(rec.info.position, 0);
  rec.stopPlayback();
  assert.equal(rec.info.state, 'idle');
  assert.equal(rec.info.position, 0);
  rec.clear();
  assert.equal(rec.info.state, 'idle');
  assert.equal(rec.info.character, null);
  assert.equal(rec.info.steps, 0);
});

test('invalid frames and facings are refused and cancel the take; the finished slot survives', () => {
  const rec = new DummyRecorder();
  assert.throws(() => rec.startRecording('robot' as CharacterId), UnknownFighterError);
  const bad: unknown[] = [
    null, undefined, 42, {},
    { ...frame(), jump: 1 },
    { ...frame(), held: { ...neutral(), left: 'yes' } },
    { ...frame(), events: [{ type: 'press', button: 'unknown' }] },
    { ...frame(), events: [{ type: 'directions', frame: { left: 1 } }] },
    { ...frame(), extra: true },
    { ...frame(), events: [{ type: 'press', button: 'light', trace: 1.5 }] },
  ];
  for (const value of bad) {
    rec.startRecording('worker');
    assert.throws(() => rec.record(value as FightInput, 1), DummyRecordingInputError);
    assert.equal(rec.info.state, 'idle', `${JSON.stringify(value)}: the refusal cancelled the take`);
  }
  for (const facing of [0, 1.5, Number.NaN]) {
    rec.startRecording('worker');
    assert.throws(() => rec.record(frame(), facing), DummyRecordingInputError);
    assert.equal(rec.info.state, 'idle', `${facing}: the refusal cancelled the take`);
  }
  // The finished slot survives every refused take untouched.
  assert.equal(rec.info.character, null);
  rec.startRecording('worker');
  rec.record(frame({ down: true }), 1);
  rec.record(frame({}, [{ type: 'press', button: 'heavy', trace: 3 }]), 1);
  rec.finishRecording();
  assert.equal(rec.info.steps, 2);
  rec.startPlayback('worker');
  assert.deepEqual(rec.sample(1).held, { left: false, right: false, down: true, up: false, block: false });
  assert.deepEqual(rec.sample(1).events, [{ type: 'press', button: 'heavy' }]);
  assert.throws(() => rec.stopPlayback(), /Playback is not active/);
});

test('every attack injection is stored as the semantic command of its move, never as a diagnostic', () => {
  const injection = (kind: Attack): FightInput => frame({}, [dir(), { type: 'attack', kind }]);
  const button: Record<Exclude<Attack, 'shot' | 'shotDown' | 'animatorBrickPocket' | 'animatorEdgeReturn'>, PressButton> = {
    jab: 'light', cross: 'light', heavy: 'heavy', low: 'light', upper: 'heavy',
    rising: 'light', overhand: 'heavy', backfist: 'heavy', long: 'heavy', ram: 'light',
    counter: 'light', leadKick: 'leadKick', rearKick: 'rearKick', doublePiston: 'leadKick',
    heelSlide: 'leadKick', crouchKick: 'leadKick', crouchSweep: 'leadKick', poke: 'light',
    shove: 'heavy', sweep: 'leadKick', overhead: 'rearKick', lowHigh: 'heavy',
    thrust: 'light', spin: 'heavy', dirtFlick: 'light', folder: 'light', baton: 'heavy', batonReturn: 'heavy',
    batonUpper: 'heavy', batonUpperStand: 'light', batonLunge: 'heavy', lightLeft: 'light', lightRight: 'light', officerCrouchKick: 'leadKick', officerSweep: 'leadKick', officerRearKick: 'rearKick', officerLeadKick: 'leadKick', officerCrouchPunch: 'light', animatorLightLeft: 'heavy', animatorLightRight: 'heavy', animatorCrouchKick: 'leadKick', animatorHighKick: 'rearKick', animatorAirWheel: 'leadKick', animatorClawPounce: 'light', animatorStandingBite: 'light', animatorCrouchingBite: 'light', animatorHopDart: 'rearKick', animatorHopRise: 'rearKick', sliderJabLeft: 'light', sliderJabRight: 'light', sliderEncore: 'heavy', sliderCrouchJab: 'light', sliderScream: 'heavy', sliderKneeSlide: 'leadKick', sliderHairWhirl: 'heavy', sliderKnee: 'leadKick', sliderKneeJump: 'rearKick', sliderDoublePlunge: 'leadKick', sliderManeWindmill: 'heavy', grandmaNearPalm: 'light', grandmaFarPalm: 'light', grandmaDoublePalm: 'heavy', grandmaScuff: 'leadKick', grandmaBoot: 'rearKick', grandmaLowPalm: 'light', grandmaLowNudge: 'leadKick', grandmaLowRise: 'heavy', banditNearStraight: 'light', banditFarStraight: 'light', banditHeavyDrop: 'heavy', banditShoeNudge: 'leadKick', banditShoePress: 'rearKick', banditLowStraight: 'light', grandmaTicket: 'light', grandmaQueue: 'heavy', grandmaLowSweep: 'rearKick', grandmaUmbrellaPop: 'light', grandmaStoolBackflip: 'heavy', grandmaTrolleyRide: 'leadKick', grandmaTrolleyWrap: 'heavy', grandmaLowTumble: 'light', grandmaUmbrellaFlight: 'rearKick', grandmaUmbrellaPoke: 'leadKick', grandmaUmbrellaBoomerang: 'rearKick', banditLowRising: 'heavy', banditLowShoe: 'leadKick', banditLowSweep: 'rearKick', banditBellyShove: 'light', banditHeadlong: 'heavy', banditGroundWave: 'heavy', banditSkyBelly: 'rearKick', banditTumble: 'leadKick', angelikaNearPalm: 'light', angelikaFarBackhand: 'light', angelikaToeNudge: 'leadKick', angelikaCrouchShoo: 'light', angelikaShoulderBump: 'heavy', angelikaCrouchElbow: 'heavy', angelikaCrouchSlipNudge: 'leadKick', angelikaRehearsalKick: 'rearKick', angelikaCrouchSweep: 'rearKick', angelikaHotSet: 'leadKick', angelikaBackToMark: 'light', angelikaStartAgain: 'heavy', angelikaStarlight: 'rearKick', angelikaOverheadCrack: 'heavy', angelikaLashBackhand: 'heavy', angelikaLastDance: 'heavy', banditFloorTile: 'rearKick', banditNineCan: 'heavy', banditSideThrow: 'light' };
  // The Officer shots (#520, #522) ship without a command mapping on purpose: their activation
  // boundary is the shared gate/session request until the input integration lands, so
  // no press resolves them and they stay out of this recognizer roundtrip. The Animator's
  // brick toss (#890) and edge return (#895) are art/pose-only the same way: no press
  // resolves them until their companion tasks wire grants, input and the CPU decision.
  const kinds = ATTACK_IDS.filter(kind => kind !== 'shot' && kind !== 'shotDown' && kind !== 'animatorBrickPocket' && kind !== 'animatorEdgeReturn') as Exclude<Attack, 'shot' | 'shotDown' | 'animatorBrickPocket' | 'animatorEdgeReturn'>[];
  for (const kind of kinds) {
    const rec = new DummyRecorder();
    rec.startRecording('boxer');
    rec.record(injection(kind), 1);
    rec.finishRecording();
    assert.equal(rec.info.steps, 1, `${kind}: the injection step is recorded like any other`);
    rec.startPlayback('boxer');
    const events = rec.sample(1).events;
    assert.ok(events.every(event => event.type !== 'attack'), `${kind}: no diagnostic event is stored`);
    const presses = events.filter(event => event.type === 'press');
    assert.equal(presses.length, 1, `${kind}: exactly one press resolves the move`);
    assert.equal(presses[0]!.type === 'press' ? presses[0]!.button : '', button[kind], `${kind}: the resolving press`);
  }
});

test('the encoded commands match the recognizer: taps, back-forward and holds land their presses (#313)', () => {
  // Facing 1: forward is right, back is left, like the screen keys.
  const ev = (held: Partial<DirectionFrame> = {}): InputEvent => ({ type: 'directions', frame: { ...neutral(), ...held } });
  const pr = (button: PressButton): InputEvent => ({ type: 'press', button });
  const encoded = (kind: Attack) => {
    const rec = new DummyRecorder();
    rec.startRecording('boxer');
    rec.record(frame({}, [dir(), { type: 'attack', kind }]), 1);
    rec.finishRecording();
    rec.startPlayback('boxer');
    return rec.sample(1).events;
  };
  assert.deepEqual(encoded('long'), [ev(), ev(), ev({ right: true }), ev(), ev({ right: true }), pr('heavy')]);
  assert.deepEqual(encoded('ram'), [ev(), ev(), ev({ right: true }), ev(), ev({ right: true }), pr('light')]);
  assert.deepEqual(encoded('doublePiston'), [ev(), ev(), ev({ right: true }), ev(), ev({ right: true }), pr('leadKick')]);
  assert.deepEqual(encoded('counter'), [ev(), ev(), ev({ left: true }), ev({ right: true }), pr('light')]);
  assert.deepEqual(encoded('heelSlide'), [ev(), ev(), ev({ left: true }), ev({ right: true }), pr('leadKick')]);
  assert.deepEqual(encoded('crouchSweep'), [ev(), ev({ left: true, down: true }), pr('leadKick')]);
  assert.deepEqual(encoded('overhand'), [ev(), ev({ up: true }), pr('heavy')]);
  assert.deepEqual(encoded('jab'), [ev(), pr('light')]);
  assert.deepEqual(encoded('lowHigh'), [ev(), ev({ down: true }), pr('heavy')]);
  assert.deepEqual(encoded('batonUpper'), [ev(), ev({ down: true }), pr('heavy')]);
  assert.deepEqual(encoded('officerCrouchKick'), [ev(), ev({ down: true }), pr('leadKick')]);
  assert.deepEqual(encoded('officerRearKick'), [ev(), pr('rearKick')]);
  assert.deepEqual(encoded('officerCrouchPunch'), [ev(), ev({ down: true }), pr('light')]);
  assert.deepEqual(encoded('animatorAirWheel'), [ev(), ev(), ev({ right: true }), ev(), ev({ right: true }), pr('leadKick')]);
  assert.deepEqual(encoded('animatorClawPounce'), [ev(), ev({ up: true }), pr('light')]);
});

test('an attack injection the model blocked stores nothing instead of inventing a move', () => {
  const rec = new DummyRecorder();
  rec.startRecording('boxer');
  rec.record(frame({ block: true }, [dir({ block: true }), { type: 'attack', kind: 'long' }]), 1);
  rec.finishRecording();
  rec.startPlayback('boxer');
  const replay = rec.sample(1);
  assert.deepEqual(replay.events, [{ type: 'directions', frame: { ...neutral(), block: true } }],
    'the block hold event is kept and nothing resolves the injection');
  assert.equal(replay.held.block, true, 'the block hold itself is kept');
});

test('a recorded touch long straight replays as the same real move and contact (#313)', () => {
  const rec = new DummyRecorder();
  const { round, s } = startedRound({ p1: 'worker', p2: 'boxer' }, 170);
  rec.startRecording(s.match.p2);
  // The touch panel sends one directions event before the direct macro injection.
  const tap: FightInput = frame({}, [dir(), { type: 'attack', kind: 'long' }]);
  round.stepFrame({ p1: frame(), p2: tap });
  rec.record(tap, s.worker.facing);
  assert.equal(s.worker.action?.kind, 'long', 'the injection performs the long straight live');
  let taken = 0, hitAt = -1;
  for (let i = 0; i < 200 && hitAt === -1; i++) {
    round.stepFrame({ p1: frame(), p2: frame() });
    rec.record(frame(), s.worker.facing);
    taken++;
    if (s.events.some(event => event.type === 'hit' && event.target === 'player' && event.attack === 'long')) hitAt = i;
  }
  assert.ok(hitAt > 0, 'the recorded long must land for real in the recording round');
  rec.finishRecording();
  round.dispose();
  // Playback into a fresh round: the semantic taps must resolve the same move again.
  rec.startPlayback('boxer');
  const { round: again, s: after } = startedRound({ p1: 'worker', p2: 'boxer' }, 170);
  let replayLong = -1, replayHit = -1;
  for (let i = 0; i < 1 + taken + 200 && (replayLong === -1 || replayHit === -1); i++) {
    again.stepFrame({ p1: frame(), p2: rec.sample(after.worker.facing) });
    if (replayLong === -1 && after.worker.action?.kind === 'long') replayLong = i;
    if (replayHit === -1 && after.events.some(event => event.type === 'hit' && event.target === 'player' && event.attack === 'long')) replayHit = i;
  }
  assert.equal(replayLong, 0, 'the encoded command resolves the same move on the same step');
  assert.ok(replayHit > 0, 'the replayed long lands for real');
  assert.ok(after.player.hp < after.player.maxHp, 'the replayed touch move costs real hp');
  assert.equal(rec.info.state, 'idle');
  again.dispose();
});

test('zero-length takes are refused; the explicit limit cancels only the new take', () => {
  const rec = new DummyRecorder();
  rec.startRecording('worker');
  assert.throws(() => rec.finishRecording(), RangeError);
  assert.equal(rec.info.state, 'idle');
  rec.startRecording('worker');
  for (let i = 0; i < MAX_DUMMY_RECORDING_STEPS; i++) rec.record(frame(), 1);
  rec.finishRecording();
  assert.equal(rec.info.steps, MAX_DUMMY_RECORDING_STEPS);
  rec.startPlayback('worker');
  for (let i = 0; i < MAX_DUMMY_RECORDING_STEPS; i++) rec.sample(1);
  assert.equal(rec.info.state, 'idle');
  rec.startRecording('boxer');
  for (let i = 0; i < MAX_DUMMY_RECORDING_STEPS; i++) rec.record(frame(), 1);
  assert.throws(() => rec.record(frame(), 1),
    error => error instanceof DummyRecordingLimitError && /limited to/.test(error.message));
  assert.deepEqual(rec.info, { state: 'idle', character: 'worker', steps: MAX_DUMMY_RECORDING_STEPS, loop: false, position: 0 });
});

test('stored takes and produced samples are owned copies', () => {
  const held: DirectionFrame = { left: true, right: false, down: true, up: false, block: false };
  const eventFrame: DirectionFrame = { ...held };
  const rec = new DummyRecorder();
  rec.startRecording('worker');
  rec.record({ held, events: [{ type: 'directions', frame: eventFrame }, { type: 'press', button: 'light', trace: 5 }], jump: true, dodge: false }, 1);
  rec.record(frame(), 1);
  held.left = false; held.down = false; eventFrame.left = false;
  rec.finishRecording();
  rec.startPlayback('worker');
  const sample = rec.sample(-1);
  // The recorded fighter's back key comes out as the facing -1 dummy's back key (right).
  assert.deepEqual(sample.held, { left: false, right: true, down: true, up: false, block: false });
  assert.deepEqual(sample.events, [{ type: 'directions', frame: { left: false, right: true, down: true, up: false, block: false } }, { type: 'press', button: 'light' }]);
  assert.equal(sample.jump, true);
  (sample.held as DirectionFrame).left = true;
  (sample.events as InputEvent[]).length = 0;
  (sample as { jump: boolean }).jump = false;
  rec.stopPlayback();
  rec.startPlayback('worker');
  const again = rec.sample(1);
  assert.deepEqual(again.held, { left: true, right: false, down: true, up: false, block: false });
  assert.equal(again.events.length, 2);
  assert.equal(again.jump, true);
});

test('independent instances never share the slot, the mode or the cursor', () => {
  const a = new DummyRecorder(), b = new DummyRecorder();
  a.startRecording('worker');
  a.record(frame(), 1);
  a.finishRecording();
  assert.equal(b.info.character, null);
  b.startRecording('boxer');
  b.record(frame(), -1);
  b.record(frame(), -1);
  b.finishRecording();
  assert.equal(a.info.steps, 1);
  assert.equal(b.info.steps, 2);
  a.startPlayback('worker');
  a.sample(1);
  assert.equal(a.info.state, 'idle');
  b.startPlayback('boxer', { loop: true });
  assert.equal(b.info.state, 'playing');
  assert.equal(b.info.position, 0);
  assert.equal(b.info.loop, true);
});

test('several driver steps in one frame consume distinct samples and record per step, not per frame', () => {
  const rec = new DummyRecorder();
  rec.startRecording('worker');
  const scripted = [frame({}, [press('light')]), frame(), frame(), frame()];
  let executed = 0;
  const driver = new FixedStepDriver();
  driver.advance(0.026, () => { rec.record(scripted[Math.min(executed, scripted.length - 1)]!, 1); executed++; });
  assert.equal(executed, 3);
  rec.finishRecording();
  assert.equal(rec.info.steps, 3);
  rec.startPlayback('worker');
  const presses: number[] = [];
  let played = 0;
  driver.advance(0.026, () => { presses.push(rec.sample(1).events.filter(event => event.type === 'press').length); played++; });
  assert.equal(played, 3);
  assert.deepEqual(presses, [1, 0, 0]);
  assert.equal(rec.info.state, 'idle');
});

test('paused host steps consume neither recording nor playback', () => {
  const rec = new DummyRecorder();
  rec.startRecording('worker');
  const driver = new FixedStepDriver();
  let steps = 0;
  driver.advance(0.02, () => { rec.record(frame(), 1); steps++; });
  driver.advance(0.05, () => { rec.record(frame(), 1); steps++; }, { active: false });
  rec.finishRecording();
  assert.equal(steps, 2);
  assert.equal(rec.info.steps, 2);
  rec.startPlayback('worker', { loop: true });
  let played = 0;
  driver.advance(0.05, () => { rec.sample(1); played++; }, { active: false });
  assert.equal(played, 0);
  assert.equal(rec.info.position, 0);
  driver.advance(0.02, () => { rec.sample(1); played++; });
  assert.equal(played, 2);
  rec.stopPlayback();
});

test('a recorded thrust recipe replays as the same real move and contact after a side swap', () => {
  const rec = new DummyRecorder();
  const { round, s } = startedRound({ p1: 'boxer', p2: 'worker' }, 220);
  const recipe: SeatScript[] = [
    { held: forward(-1), events: [dir(forward(-1))] },
    { events: [dir()] },
    { held: forward(-1), events: [dir(forward(-1)), press('light')] },
  ];
  rec.startRecording(s.match.p2);
  let thrustAt = -1;
  for (const [index, p2] of recipe.entries()) {
    round.stepFrame({ p1: frame(), p2: toFrame(p2) });
    rec.record(toFrame(p2), s.worker.facing);
    if (thrustAt === -1 && s.worker.action?.kind === 'thrust') thrustAt = index;
  }
  assert.equal(thrustAt, 2);
  let taken = 0, hitAt = -1;
  for (let i = 0; i < 200 && hitAt === -1; i++) {
    round.stepFrame({ p1: frame(), p2: frame() });
    rec.record(frame(), s.worker.facing);
    taken++;
    if (s.events.some(event => event.type === 'hit' && event.target === 'player' && event.attack === 'thrust')) hitAt = i;
  }
  assert.ok(hitAt > 0, 'the recorded thrust must land for real in the recording round');
  rec.finishRecording();
  round.dispose();
  // Playback into a mirrored round: the dummy faces the other way, the taps must keep their meaning.
  rec.startPlayback('worker');
  const { round: mirrored, s: after } = startedRound({ p1: 'boxer', p2: 'worker' }, 220);
  const px = after.player.x;
  after.player.x = after.worker.x; after.worker.x = px;
  after.player.facing = -1; after.worker.facing = 1;
  assert.equal(after.worker.facing, 1);
  let replayThrust = -1, replayHit = -1;
  for (let i = 0; i < recipe.length + taken; i++) {
    mirrored.stepFrame({ p1: frame(), p2: rec.sample(after.worker.facing) });
    if (replayThrust === -1 && after.worker.action?.kind === 'thrust') replayThrust = i;
    if (replayHit === -1 && after.events.some(event => event.type === 'hit' && event.target === 'player' && event.attack === 'thrust')) replayHit = i;
  }
  assert.equal(replayThrust, thrustAt);
  assert.equal(replayHit, recipe.length + hitAt);
  assert.ok(after.player.hp < after.player.maxHp, 'the replayed dummy lands a real contact on the opponent');
  mirrored.dispose();
});

test('a recorded block hold replays and stops the opponent jab without HP damage', () => {
  const rec = new DummyRecorder();
  const { round, s } = startedRound({ p1: 'boxer', p2: 'worker' }, 220);
  rec.startRecording('worker');
  let recordingBlock: boolean | null = null, recordingHit = false;
  for (let i = 0; i < 30; i++) {
    const p2 = frame({ block: true }, i === 0 ? [dir({ block: true })] : []);
    const p1 = i === 6 ? frame({}, [press('light')]) : frame();
    round.stepFrame({ p1, p2 });
    rec.record(p2, s.worker.facing);
    if (i === 3) recordingBlock = s.worker.blocking;
    recordingHit ||= s.events.some(event => event.type === 'block' && event.target === 'worker');
  }
  assert.equal(recordingBlock, true);
  assert.equal(recordingHit, true);
  assert.equal(s.worker.hp, s.worker.maxHp);
  rec.finishRecording();
  round.dispose();
  rec.startPlayback('worker');
  const { round: again, s: after } = startedRound({ p1: 'boxer', p2: 'worker' }, 220);
  let playbackBlock: boolean | null = null, playbackHit = false;
  for (let i = 0; i < 30; i++) {
    const p1 = i === 6 ? frame({}, [press('light')]) : frame();
    again.stepFrame({ p1, p2: rec.sample(after.worker.facing) });
    if (i === 3) playbackBlock = after.worker.blocking;
    playbackHit ||= after.events.some(event => event.type === 'block' && event.target === 'worker');
  }
  assert.equal(playbackBlock, true);
  assert.equal(playbackHit, true);
  assert.equal(after.worker.hp, after.worker.maxHp);
  again.dispose();
});

test('looping playback does not reset the dummy seat: boxer hands alternate across loop boundaries', () => {
  const rec = new DummyRecorder();
  rec.startRecording('boxer');
  const idle = frame(), jab = frame({}, [press('light')]);
  for (let beat = 0; beat < 3; beat++) {
    rec.record(jab, 1);
    for (let i = 0; i < 120; i++) rec.record(idle, 1);
  }
  rec.finishRecording();
  rec.startPlayback('boxer', { loop: true });
  const { round, s } = startedRound({ p1: 'worker', p2: 'boxer' }, 220);
  const kinds: string[] = [];
  let last: Fight['worker']['action'] = null;
  for (let i = 0; i < 3 * 121 * 2; i++) {
    round.stepFrame({ p1: idle, p2: rec.sample(s.worker.facing) });
    if (s.worker.action && s.worker.action !== last) kinds.push(s.worker.action.kind);
    last = s.worker.action;
  }
  // Strict alternation across the boundary: the fourth press keeps the seat's hand memory (a per-loop reset would repeat jab).
  assert.deepEqual(kinds, ['jab', 'cross', 'jab', 'cross', 'jab', 'cross']);
  round.dispose();
});

test('recorded multi-press order survives into the seat command queue', () => {
  const rec = new DummyRecorder();
  rec.startRecording('boxer');
  rec.record(frame({}, [press('light'), press('light'), press('heavy')]), 1);
  rec.finishRecording();
  rec.startPlayback('boxer');
  const { round, s } = startedRound({ p1: 'worker', p2: 'boxer' }, 220);
  round.stepFrame({ p1: frame(), p2: rec.sample(s.worker.facing) });
  assert.deepEqual(s.p2.comboQueue, ['cross', 'heavy']);
  round.dispose();
});

test('clearDummyInput resets only the dummy seat runtime and requires training', () => {
  const plain = new FightSession('street');
  assert.throws(() => plain.training.clearDummyInput(), /Requires training/);
  plain.dispose();
  const match = legacyMatch();
  match.controllers.p2 = 'human';
  const s = createFightState('street', true, match);
  const session = new FightSession('street', true, s);
  s.phase = 'fighting'; s.countdown = 0;
  session.stepRound({ p1: frame({}, [press('light')]), p2: frame({ left: true }, [press('light')]) });
  session.stepRound({ p1: frame({}, [press('heavy')]), p2: frame({}, [press('heavy')]) });
  assert.ok(!!s.buffered || s.comboQueue.length > 0, 'the player seat holds a pending command');
  assert.ok(!!s.p2.buffered || s.p2.comboQueue.length > 0, 'the dummy seat holds a pending command');
  session.training.clearDummyInput();
  assert.equal(s.p2.buffered, null);
  assert.deepEqual(s.p2.comboQueue, []);
  assert.deepEqual(s.p2.held, idleInput());
  assert.equal(s.p2.held.left, false);
  assert.ok(!!s.buffered || s.comboQueue.length > 0, 'the player seat keeps its own pending command');
  session.dispose();
  assert.throws(() => session.training.clearDummyInput(), /disposed/);
});

test('a slot keeps the registered identity of its dummy: the Officer records, plays and refuses a foreign seat (#516)', () => {
  const rec = new DummyRecorder();
  // The idle-only Officer records his walk like any seat: the semantic frame is identity, not a move list.
  rec.startRecording('officer');
  rec.record(frame(forward(1)), 1);
  rec.record(frame(forward(-1)), -1);
  rec.finishRecording();
  assert.equal(rec.info.character, 'officer');
  assert.equal(rec.info.steps, 2);
  rec.startPlayback('officer');
  const played = rec.sample(1);
  assert.deepEqual(played.held, { left: false, right: true, down: false, up: false, block: false });
  const mirrored = rec.sample(-1);
  assert.deepEqual(mirrored.held, { left: true, right: false, down: false, up: false, block: false });
  assert.equal(rec.info.state, 'idle', 'the one-shot playback released after its last step');
  // The existing mismatch path: the officer slot cannot play on another dummy.
  assert.throws(() => rec.startPlayback('worker'), /belongs to officer/);
  // Unregistered identities are the named registry error in both directions.
  assert.throws(() => rec.startRecording('policeman' as CharacterId), UnknownFighterError);
  assert.throws(() => rec.startPlayback('policeman' as CharacterId), UnknownFighterError);
});

test('an attack injection is stored as its semantic command, never as an opaque opcode (#516)', () => {
  const rec = new DummyRecorder();
  rec.startRecording('worker');
  // The touch macro arrives as the diagnostic `attack` kind; the encoding stores
  // only the directions and presses the seat's own recognizer resolves, so a
  // foreign kind cannot bypass recognition on playback.
  rec.record(frame({}, [{ type: 'attack', kind: 'thrust' }, { type: 'attack', kind: 'dirtFlick' }]), 1);
  rec.finishRecording();
  const stored = rec.info;
  assert.equal(stored.character, 'worker');
  rec.startPlayback('worker');
  const played = rec.sample(1);
  assert.equal(rec.info.state, 'idle', 'the one-shot playback released after its only step');
  assert.deepEqual(played.events.filter(event => event.type === 'press').map(event => (event as { button: string }).button),
    ['light', 'light'], 'thrust and dirtFlick resolve to their own light presses');
  assert.ok(played.events.some(event => event.type === 'directions'), 'the command directions travel with the presses');
  for (const event of played.events) {
    assert.ok(event.type === 'directions' || event.type === 'press', 'no attack opcode reaches the stored step');
  }
});
