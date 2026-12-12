import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyFightInput, idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { commandState } from '../src/fight/commands.ts';
import { DummyRecorder, routedDummySeatInput } from '../src/fight/dummy-recorder.ts';
import { prepareFreePractice } from '../src/fight/free-practice.ts';
import { idleInput, sessionOf } from '../src/fight/model.ts';
import { createFightState, legacyMatch } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import type { CharacterId, InputEvent, PressButton } from '../src/fight/types.ts';

const neutral = { left: false, right: false, down: false, up: false, block: false };
const frame = (held: Partial<typeof neutral> = {}, events: InputEvent[] = [], jump = false, dodge = false): FightInput =>
  ({ held: { ...neutral, ...held }, events, jump, dodge });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const forward = (facing: number): Partial<typeof neutral> => ({ [facing === 1 ? 'right' : 'left']: true });
/** The device layer records one directions event per held change and one before every press. */
const dir = (held: Partial<typeof neutral> = {}): InputEvent => ({ type: 'directions', frame: { ...neutral, ...held } });

/** A live free session (#285) with the #292 recorder attached, like the practice host owns them. */
interface Free { fight: ReturnType<typeof prepareFreePractice>; session: FightSession; rec: DummyRecorder }
function free(player: CharacterId = 'boxer', dummy: CharacterId = 'worker'): Free {
  const fight = prepareFreePractice({ player, dummy }, 'idle');
  return { fight, session: sessionOf(fight), rec: new DummyRecorder() };
}
/** One executed directed step: the host contract of #292 recording (route, step, record). */
function step(f: Free, input: FightInput): FightInput {
  // The encoding facing is the dummy's pre-step facing, like the fixed host (#311);
  // the host routes touch macros into the seat's own commands before both consumers (#349).
  const facing = f.fight.worker.facing;
  const routed = routedDummySeatInput(input, facing);
  f.session.stepDummyRecording(routed);
  f.rec.record(routed, facing);
  return routed;
}
/** One executed playback step: the host contract of #292 playback (sample, step both seats). */
function play(f: Free, player: FightInput): void {
  const dummy = f.rec.info.state === 'playing' ? f.rec.sample(f.fight.worker.facing) : idleFightInput();
  f.session.stepDummyPlayback({ p1: player, p2: dummy });
}

test('directed steps refuse non-training sessions and honest human dummy seats', () => {
  const plain = new FightSession('street');
  assert.throws(() => plain.stepDummyRecording(frame()), /requires training/);
  assert.throws(() => plain.stepDummyPlayback({ p1: frame(), p2: frame() }), /requires training/);
  plain.dispose();
  const match = legacyMatch();
  match.controllers.p2 = 'human';
  const s = createFightState('street', true, match);
  const session = new FightSession('street', true, s);
  assert.throws(() => session.stepDummyRecording(frame()), /human seat p2|stepRound/);
  assert.throws(() => session.stepDummyPlayback({ p1: frame(), p2: frame() }), /human seat p2|stepRound/);
  session.dispose();
  assert.throws(() => session.stepDummyRecording(frame()), /disposed/);
});

test('recording gives the human input to the dummy seat only; the fighter stays neutral and control returns', () => {
  const f = free('boxer', 'worker');
  f.rec.startRecording('worker');
  // The presses that would jab the boxer now drive the worker dummy.
  for (let i = 0; i < 40; i++) step(f, i === 20 ? frame({}, [press('light')]) : frame());
  assert.equal(f.fight.player.action?.kind ?? '', '', 'the controlled fighter stays neutral while recording');
  assert.equal(f.fight.player.hp, f.fight.player.maxHp);
  assert.equal(f.fight.worker.action?.kind, 'poke', 'the dummy resolves its own move from the same presses');
  f.rec.finishRecording();
  assert.equal(f.rec.info.steps, 40);
  // The same source controls its own fighter again: a light press starts the boxer's jab.
  f.session.stepFrame(frame({}, [press('light')]));
  assert.equal(f.fight.player.action?.kind, 'jab');
  f.session.dispose();
});

test('a cancelled take returns control and keeps the finished slot untouched', () => {
  const f = free('boxer', 'worker');
  f.rec.startRecording('worker');
  step(f, frame({}, [press('light')]));
  f.rec.finishRecording();
  const slotSteps = f.rec.info.steps;
  f.rec.startRecording('worker');
  for (let i = 0; i < 20; i++) step(f, frame({}, [press('heavy')]));
  f.rec.cancelRecording();
  assert.equal(f.rec.info.steps, slotSteps, 'the finished slot survives the cancelled take');
  f.session.stepFrame(frame({}, [press('light')]));
  assert.equal(f.fight.player.action?.kind, 'jab', 'the fighter answers again after the cancel');
  f.session.dispose();
});

test('a recorded take replays as real moves and real contacts on the fighter', () => {
  const f = free('boxer', 'worker');
  f.rec.startRecording('worker');
  // The recorded worker closes the mark gap and jabs once with an idle tail.
  for (let i = 0; i < 60; i++) step(f, frame(forward(-1)));
  step(f, frame({}, [press('light')]));
  for (let i = 0; i < 60; i++) step(f, frame());
  f.rec.finishRecording();
  f.rec.startPlayback('worker');
  let landed = false;
  for (let i = 0; i < 300 && (!landed || f.rec.info.state === 'playing'); i++) {
    play(f, frame());
    landed ||= f.fight.events.some(event => event.type === 'hit' && event.target === 'player' && event.attack === 'poke');
  }
  assert.equal(landed, true, 'the recorded poke lands for real on the controlled fighter');
  assert.ok(f.fight.player.hp < f.fight.player.maxHp, 'the replay costs real hp');
  assert.equal(f.fight.worker.hp, f.fight.worker.maxHp, 'the dummy took nothing from its own replay');
  assert.equal(f.rec.info.state, 'idle', 'the one-shot released itself after the slot');
  f.session.dispose();
});

test('a recorded block hold stops the fighter jab without hp damage', () => {
  const f = free('boxer', 'worker');
  f.rec.startRecording('worker');
  for (let i = 0; i < 20; i++) step(f, i === 0 ? frame({ block: true }, [{ type: 'directions', frame: { ...neutral, block: true } }]) : frame({ block: true }));
  f.rec.finishRecording();
  f.rec.startPlayback('worker');
  let blocked = false;
  for (let i = 0; i < 20; i++) {
    play(f, i === 8 ? frame({}, [press('light')]) : frame());
    blocked ||= f.fight.events.some(event => event.type === 'block' && event.target === 'worker');
  }
  assert.equal(blocked, true, 'the replayed block meets the jab');
  assert.equal(f.fight.worker.hp, f.fight.worker.maxHp, 'a blocked jab costs no dummy hp');
  f.session.dispose();
});

test('an Officer dummy records his walk take and replays it on the same identity only (#516)', () => {
  const f = free('boxer', 'officer');
  f.rec.startRecording('officer');
  for (let i = 0; i < 30; i++) step(f, frame(forward(-1)));
  f.rec.finishRecording();
  assert.equal(f.rec.info.character, 'officer');
  const startX = f.fight.worker.x;
  f.rec.startPlayback('officer');
  for (let i = 0; i < 30; i++) play(f, frame());
  assert.ok(Math.abs(f.fight.worker.x - startX) > 1, 'the officer dummy really walks from the recorded take');
  assert.equal(f.fight.worker.action ?? null, null, 'the idle-only Officer starts no move from the take');
  // The existing mismatch path survives the registry identities: another dummy refuses the officer slot.
  assert.throws(() => f.rec.startPlayback('worker'), /belongs to officer/);
  f.session.dispose();
});

test('an injected move cannot bypass the officer dummy through recording or playback (#516)', () => {
  const f = free('boxer', 'officer');
  f.rec.startRecording('officer');
  for (let i = 0; i < 10; i++) step(f, i === 5 ? frame({}, [{ type: 'attack', kind: 'poke' }]) : frame());
  // The stored semantic command is a light press; the Officer's own recognizer
  // answers it with his granted light, never with the foreign poke move.
  assert.notEqual(f.fight.worker.action?.kind, 'poke', 'the foreign move never executes on the Officer');
  f.rec.finishRecording();
  f.rec.startPlayback('officer');
  for (let i = 0; i < 10; i++) play(f, frame());
  assert.notEqual(f.fight.worker.action?.kind, 'poke', 'no stored press turns into a foreign move on playback');
  assert.equal(f.fight.worker.hp, f.fight.worker.maxHp);
  f.session.dispose();
});

test('looping playback wraps without teleporting anyone and the wrap clears only the dummy tails', () => {
  const f = free('boxer', 'worker');
  f.rec.startRecording('worker');
  for (let i = 0; i < 24; i++) step(f, frame(forward(-1)));   // the take ends with a held direction
  step(f, frame({}, [press('light')]));
  f.rec.finishRecording();
  f.rec.startPlayback('worker', { loop: true });
  const xs: number[] = [];
  let wraps = 0, last = f.rec.info.position;
  for (let i = 0; i < 200; i++) {
    // The fighter walks on their own held direction the whole time.
    play(f, frame(forward(1)));
    const pos = f.rec.info.position;
    if (pos < last) {
      wraps++;
      // The host rule at the loop boundary: only the dummy seat loses its tails.
      f.session.training.clearDummyInput();
      assert.deepEqual(f.fight.p2.held, idleInput(), 'no recorded held direction survives the wrap');
      assert.deepEqual(f.fight.p2.commands, commandState());
      assert.equal(f.fight.held.right, true, 'the loop never erases the fighter held input');
      assert.notDeepEqual(f.fight.commands, commandState(), 'the fighter keeps their own command history');
    }
    last = pos;
    xs.push(f.fight.worker.x);
  }
  assert.ok(wraps >= 2, `the take really looped (${wraps} wraps)`);
  for (let i = 1; i < xs.length; i++) assert.ok(Math.abs(xs[i]! - xs[i - 1]!) < 12, 'nobody teleports between repeats');
  f.session.dispose();
});

test('a released one-shot leaves no dummy tails once the host resets the seat', () => {
  const f = free('boxer', 'worker');
  f.rec.startRecording('worker');
  for (let i = 0; i < 10; i++) step(f, frame(forward(-1)));
  f.rec.finishRecording();
  f.rec.startPlayback('worker');
  for (let i = 0; i < 10; i++) play(f, frame());
  assert.equal(f.rec.info.state, 'idle', 'the one-shot released itself');
  assert.notDeepEqual(f.fight.p2.held, idleInput(), 'the seat keeps the last recorded hold before the reset');
  f.session.training.clearDummyInput();
  assert.deepEqual(f.fight.p2.held, idleInput());
  assert.deepEqual(f.fight.p2.commands, commandState());
  // The fighter's own input path is untouched by the dummy reset.
  f.session.stepFrame(frame({}, [press('light')]));
  assert.equal(f.fight.player.action?.kind, 'jab');
  f.session.dispose();
});

test('a paused free session consumes neither recording nor playback', () => {
  const f = free('boxer', 'worker');
  f.rec.startRecording('worker');
  step(f, frame());
  step(f, frame());
  // A paused host runs no steps: the take keeps its two records.
  f.rec.finishRecording();
  assert.equal(f.rec.info.steps, 2);
  f.rec.startPlayback('worker', { loop: true });
  assert.equal(f.rec.info.position, 0, 'nothing was consumed while no step ran');
  play(f, frame());
  assert.equal(f.rec.info.position, 1);
  f.rec.stopPlayback();
  f.session.dispose();
});

test('recorded inputs are owned copies: later host mutations cannot rewrite the slot', () => {
  const f = free('boxer', 'worker');
  f.rec.startRecording('worker');
  const submitted = frame(forward(-1), [press('light')]);
  step(f, submitted);
  f.rec.finishRecording();
  f.rec.startPlayback('worker');
  const replay = f.rec.sample(-1);
  assert.deepEqual(replay.held, { left: true, right: false, down: false, up: false, block: false });
  assert.deepEqual(replay.events, [{ type: 'press', button: 'light' }]);
  assert.deepEqual(copyFightInput(replay), replay);
  f.session.dispose();
});

/** What one recorded slide take produced: the submitted screen inputs and the boundary landmarks. */
interface SlideTake {
  submitted: FightInput[];
  swapIndex: number;
  hitIndex: number;
  playerHp: number;
  dummyHp: number;
  playerX: number;
  dummyX: number;
}

/**
 * Records the #311 scenario through a real session: a Boxer dummy on one mark,
 * approach, back→forward + lead kick (heel slide), the screen direction held
 * through the slide and the throw-over, then a neutral tail. The dummy's facing
 * flips −1→+1 (or mirrored) inside the take, on the step after the transfer.
 */
function recordSlideTake(swapped: boolean): { free: Free; take: SlideTake } {
  const f = free('boxer', 'boxer');
  if (swapped) f.session.training.stageFreePractice(true);
  const forwardHeld: Partial<typeof neutral> = swapped ? { right: true } : { left: true };
  const backHeld: Partial<typeof neutral> = swapped ? { left: true } : { right: true };
  const submitted: FightInput[] = [];
  let swapIndex = -1, hitIndex = -1;
  const feed = (input: FightInput): void => {
    const before = f.fight.worker.facing;
    step(f, input);
    submitted.push(input);
    if (swapIndex < 0 && f.fight.worker.facing !== before) swapIndex = submitted.length - 1;
    if (hitIndex < 0 && f.fight.events.some(event => event.type === 'hit' && event.attack === 'heelSlide' && event.target === 'player')) {
      hitIndex = submitted.length - 1;
    }
  };
  f.rec.startRecording('boxer');
  for (let i = 0; i < 6; i++) feed(frame());
  feed(frame(forwardHeld, [dir(forwardHeld)]));
  for (let i = 0; i < 80 && Math.abs(f.fight.worker.x - f.fight.player.x) > 141; i++) feed(frame(forwardHeld));
  feed(frame(backHeld, [dir(backHeld)]));
  feed(frame(forwardHeld, [dir(forwardHeld), press('leadKick')]));
  assert.equal(f.fight.worker.action?.kind, 'heelSlide', 'the back→forward + lead kick resolved the heel slide');
  for (let i = 0; i < 150; i++) feed(frame(forwardHeld));
  for (let i = 0; i < 10; i++) feed(frame());
  f.rec.finishRecording();
  assert.equal(f.fight.worker.action?.kind ?? '', '', 'the slide and the throw-over finished inside the take');
  assert.ok(swapIndex >= 0, 'the take contains the throw-over side swap');
  assert.ok(hitIndex >= 0 && hitIndex < swapIndex, 'the heel slide landed before the side swap');
  return {
    free: f,
    take: {
      submitted, swapIndex, hitIndex,
      playerHp: f.fight.player.hp, dummyHp: f.fight.worker.hp,
      playerX: f.fight.player.x, dummyX: f.fight.worker.x,
    },
  };
}

/** Replays a recorded take from the identical fresh arrangement; every step must come out the same (#311). */
function replaySlideTake(take: SlideTake, rec: DummyRecorder, swapped: boolean): void {
  const fight = prepareFreePractice({ player: 'boxer', dummy: 'boxer' }, 'idle');
  const session = sessionOf(fight);
  if (swapped) session.training.stageFreePractice(true);
  rec.startPlayback('boxer');
  let swapIndex = -1, hitIndex = -1;
  for (let i = 0; i < take.submitted.length; i++) {
    const before = fight.worker.facing;
    const replay = rec.sample(before);
    assert.deepEqual(replay, take.submitted[i], `step ${i}: the replayed screen input must equal the submitted one`);
    session.stepDummyPlayback({ p1: idleFightInput(), p2: replay });
    if (swapIndex < 0 && fight.worker.facing !== before) swapIndex = i;
    if (hitIndex < 0 && fight.events.some(event => event.type === 'hit' && event.attack === 'heelSlide' && event.target === 'player')) hitIndex = i;
  }
  assert.equal(rec.info.state, 'idle', 'the whole slot played out');
  assert.equal(swapIndex, take.swapIndex, 'the side swap lands on the same step');
  assert.equal(hitIndex, take.hitIndex, 'the contact lands on the same step');
  assert.equal(fight.player.hp, take.playerHp, 'the fighter paid the same hp');
  assert.equal(fight.worker.hp, take.dummyHp, 'the dummy paid the same hp');
  assert.equal(fight.player.x, take.playerX, 'the fighter ended in the same spot');
  assert.equal(fight.worker.x, take.dummyX, 'the dummy ended in the same spot');
  session.dispose();
}

test('a recorded heel slide with a held direction replays identically across the side-swap step (#311)', () => {
  const { free: f, take } = recordSlideTake(false);
  replaySlideTake(take, f.rec, false);
  f.session.dispose();
});

test('mirrored: a recorded heel slide from the left mark replays identically across the side swap (#311)', () => {
  const { free: f, take } = recordSlideTake(true);
  replaySlideTake(take, f.rec, true);
  f.session.dispose();
});

test('an ordinary take replayed after a manual side swap still means forward and lands its jab (#311)', () => {
  const f = free('boxer', 'boxer');
  f.rec.startRecording('boxer');
  step(f, frame({ left: true }, [dir({ left: true })]));
  for (let i = 0; i < 100 && Math.abs(f.fight.worker.x - f.fight.player.x) > 141; i++) step(f, frame({ left: true }));
  step(f, frame({ left: true }, [dir({ left: true }), press('light')]));
  for (let i = 0; i < 30; i++) step(f, frame());
  f.rec.finishRecording();
  // Manual side swap: the staged arrangement puts the dummy on the left mark facing +1.
  const fight = prepareFreePractice({ player: 'boxer', dummy: 'boxer' }, 'idle');
  const session = sessionOf(fight);
  session.training.stageFreePractice(true);
  assert.equal(fight.worker.facing, 1);
  f.rec.startPlayback('boxer');
  let landed = false;
  for (let i = 0; i < f.rec.info.steps; i++) {
    const replay = f.rec.sample(fight.worker.facing);
    session.stepDummyPlayback({ p1: idleFightInput(), p2: replay });
    landed ||= fight.events.some(event => event.type === 'hit' && event.attack === 'jab' && event.target === 'player');
  }
  assert.equal(landed, true, 'the semantic forward closed in from the swapped side and the jab landed');
  assert.ok(fight.player.hp < fight.player.maxHp, 'the replayed jab costs real hp');
  assert.equal(f.rec.info.state, 'idle');
  session.dispose();
  f.session.dispose();
});

test('a touch-recorded long straight counts one honest take and replays in single and loop (#313)', () => {
  const f = free('boxer', 'boxer');
  f.rec.startRecording('boxer');
  // The take length lives in the host counter while recording: info.steps shows the finished slot only.
  let executed = 0;
  const take = (input: FightInput): void => { step(f, input); executed++; };
  for (let i = 0; i < 20; i++) take(frame());
  // The approach closes in like a recorded direction hold, so the replay reaches from any rest state.
  for (let i = 0; i < 100 && Math.abs(f.fight.worker.x - f.fight.player.x) > 141; i++) take(frame(forward(-1)));
  // The direct macro tap the touch panel sends: one directions event, then the injection.
  const stepsBeforeTap = executed;
  take(frame({}, [dir(), { type: 'attack', kind: 'long' }]));
  assert.equal(executed, stepsBeforeTap + 1, 'the injection step is counted like any other');
  assert.equal(f.fight.worker.action?.kind, 'long', 'the live move is the long straight');
  for (let i = 0; i < 60; i++) take(frame());
  f.rec.finishRecording();
  const slotSteps = f.rec.info.steps;
  assert.equal(slotSteps, executed, 'the slot length is the real recorded step count');

  // One-shot playback: the encoded taps resolve the long again and it lands for real.
  const hpBefore = f.fight.player.hp;
  f.rec.startPlayback('boxer');
  let singleLong = false;
  for (let i = 0; i < slotSteps + 200 && f.rec.info.state === 'playing'; i++) {
    play(f, frame());
    singleLong ||= f.fight.worker.action?.kind === 'long';
  }
  assert.equal(singleLong, true, 'the single replay performs the long straight again');
  assert.equal(f.rec.info.state, 'idle', 'the one-shot released itself');
  assert.ok(f.fight.player.hp < hpBefore, 'the replayed touch move costs real hp');

  // Loop: the same take repeats its move without any counter reset.
  f.rec.startPlayback('boxer', { loop: true });
  let loopLongs = 0, last = '';
  for (let i = 0; i < slotSteps * 2 + 100; i++) {
    play(f, frame());
    const kind = f.fight.worker.action?.kind ?? '';
    if (kind === 'long' && last !== 'long') loopLongs++;
    last = kind;
  }
  assert.ok(loopLongs >= 2, `the loop repeats the long straight (${loopLongs} times)`);
  f.rec.stopPlayback();
  f.session.dispose();
});

test('routed input expands a foreign tap into the seat command and keeps the diagnostic trace (#349)', () => {
  const plain = frame({}, [press('light')]);
  assert.equal(routedDummySeatInput(plain, 1), plain, 'a step without injections returns as is');
  // The old «Длинный прямой» tap: the injection expands into the very command a
  // playback of the stored tap replays, so both sides of the slot agree.
  const tap = frame({}, [dir(), { type: 'attack', kind: 'long', trace: 7 }]);
  const routed = routedDummySeatInput(tap, -1);
  assert.equal(routed.events.some(event => event.type === 'attack'), false, 'no injection survives outside a held block');
  const forwardLeft = { left: true, right: false, down: false, up: false, block: false };
  assert.deepEqual(routed.events.slice(1), [
    { type: 'directions', frame: { ...neutral } },
    { type: 'directions', frame: forwardLeft },
    { type: 'directions', frame: { ...neutral } },
    { type: 'directions', frame: forwardLeft },
    { type: 'press', button: 'heavy', trace: 7 },
  ], 'the expansion is the move command for the dummy facing, the trace rides the resolving press');
  // Under a held block the injection stays itself: the model skips it like any
  // press under block and the storage keeps nothing for it.
  const blocked = routedDummySeatInput(
    frame({ block: true }, [dir({ block: true }), { type: 'attack', kind: 'long', trace: 3 }]), 1);
  assert.deepEqual(blocked.events, [
    { type: 'directions', frame: { ...neutral, block: true } },
    { type: 'attack', kind: 'long', trace: 3 },
  ]);
});

test('a routed tap under a held block stays inert and stores no attack (#349)', () => {
  const f = free('boxer', 'worker');
  f.rec.startRecording('worker');
  const blockedTap = frame({ block: true }, [dir({ block: true }), { type: 'attack', kind: 'spin' }]);
  for (let i = 0; i < 20; i++) step(f, i === 0 ? blockedTap : frame({ block: true }));
  assert.equal(f.fight.worker.action?.kind ?? '', '', 'the held block keeps the injected move inert');
  f.rec.finishRecording();
  assert.equal(f.rec.info.steps, 20);
  f.rec.startPlayback('worker');
  const replayed = f.rec.sample(-1);
  assert.equal(replayed.events.some(event => event.type === 'press'), false, 'the blocked injection stored nothing');
  f.rec.stopPlayback();
  f.session.dispose();
});

test('a routed touch tap gives the worker dummy its own spin and the slot replays the same contact (#349)', () => {
  const f = free('boxer', 'worker');
  f.rec.startRecording('worker');
  const submitted: FightInput[] = [];
  let liveHit = false;
  const feed = (input: FightInput): void => {
    submitted.push(step(f, input));
    liveHit ||= f.fight.events.some(event => event.type === 'hit' && event.target === 'player' && event.attack === 'spin');
  };
  // The dummy closes to the marks' working distance like a recorded approach.
  for (let i = 0; i < 100 && Math.abs(f.fight.worker.x - f.fight.player.x) > 141; i++) feed(frame(forward(-1)));
  feed(frame(forward(-1)));
  // The «Длинный прямой» tap of the old panel: one directions event, then the injection.
  feed(frame({}, [dir(), { type: 'attack', kind: 'long' }]));
  assert.equal(f.fight.worker.action?.kind, 'spin', 'the worker dummy resolves the routed tap into its own spin, not the foreign long');
  assert.equal(f.fight.player.action?.kind ?? '', '', 'the controlled fighter stays neutral during the routed take');
  for (let i = 0; i < 100; i++) feed(frame());
  f.rec.finishRecording();
  assert.equal(f.rec.info.steps, submitted.length, 'the slot keeps exactly the executed routed steps');
  f.rec.startPlayback('worker');
  // A fresh identical arrangement replays the same stream and must come out the same.
  const replay = prepareFreePractice({ player: 'boxer', dummy: 'worker' }, 'idle');
  const replaySession = sessionOf(replay);
  let spin = false, replayHit = false;
  for (let i = 0; i < submitted.length; i++) {
    const step = f.rec.sample(replay.worker.facing);
    assert.deepEqual(step, submitted[i], `step ${i}: the replay equals the routed submitted input`);
    replaySession.stepDummyPlayback({ p1: idleFightInput(), p2: step });
    spin ||= replay.worker.action?.kind === 'spin';
    replayHit ||= replay.events.some(event => event.type === 'hit' && event.target === 'player' && event.attack === 'spin');
  }
  assert.equal(spin, true, 'the replay performs the same spin from the same take');
  assert.equal(replayHit, liveHit, 'the replay produces the same spin contact as the take');
  assert.equal(replay.player.hp, f.fight.player.hp, 'the fighter paid the same hp in take and replay');
  assert.equal(replay.worker.hp, f.fight.worker.hp, 'the dummy paid the same hp in take and replay');
  assert.equal(replay.worker.x, f.fight.worker.x, 'the dummy ended in the same spot');
  replaySession.dispose();
  f.session.dispose();
});

test('mirrored pair: the routed taps drive a boxer dummy through plain and directed moves and replay identically (#349)', () => {
  const f = free('worker', 'boxer');
  f.rec.startRecording('boxer');
  const submitted: FightInput[] = [];
  let liveHits = 0;
  const feed = (input: FightInput): void => {
    submitted.push(step(f, input));
    liveHits += f.fight.events.filter(event => event.type === 'hit' && event.target === 'player').length;
  };
  for (let i = 0; i < 100 && Math.abs(f.fight.worker.x - f.fight.player.x) > 141; i++) feed(frame(forward(-1)));
  feed(frame(forward(-1)));
  // The plain route: the same «УДАР» button the worker panel shows.
  feed(frame({}, [dir(), press('light')]));
  assert.equal(f.fight.worker.action?.kind, 'jab', 'the boxer dummy answers the plain tap with its own jab');
  // The jab ends before the directed tap, so the long starts from a quiet seat.
  for (let i = 0; i < 120 && (f.fight.worker.action || f.fight.p2.buffered); i++) feed(frame());
  assert.equal(f.fight.worker.action?.kind ?? '', '', 'the jab ended before the directed tap');
  // The directed route: «Длинный прямой» from the panel the recording seat now shows.
  feed(frame({}, [dir(), { type: 'attack', kind: 'long' }]));
  assert.equal(f.fight.worker.action?.kind, 'long', 'the boxer dummy resolves the directed tap into its own long');
  for (let i = 0; i < 150; i++) feed(frame());
  f.rec.finishRecording();
  assert.equal(f.rec.info.steps, submitted.length);
  f.rec.startPlayback('boxer');
  const replay = prepareFreePractice({ player: 'worker', dummy: 'boxer' }, 'idle');
  const replaySession = sessionOf(replay);
  let jab = false, long = false, replayHits = 0;
  for (let i = 0; i < submitted.length; i++) {
    const step = f.rec.sample(replay.worker.facing);
    assert.deepEqual(step, submitted[i], `step ${i}: the replay equals the routed submitted input`);
    replaySession.stepDummyPlayback({ p1: idleFightInput(), p2: step });
    jab ||= replay.worker.action?.kind === 'jab';
    long ||= replay.worker.action?.kind === 'long';
    replayHits += replay.events.filter(event => event.type === 'hit' && event.target === 'player').length;
  }
  assert.equal(jab, true, 'the replay repeats the plain jab');
  assert.equal(long, true, 'the replay repeats the directed long');
  assert.equal(replayHits, liveHits, 'the replay produces the same contacts as the take');
  assert.equal(replay.player.hp, f.fight.player.hp, 'the fighter paid the same hp in take and replay');
  assert.equal(replay.worker.hp, f.fight.worker.hp, 'the dummy paid the same hp in take and replay');
  replaySession.dispose();
  f.session.dispose();
});
