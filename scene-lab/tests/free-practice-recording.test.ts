import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyFightInput, idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { commandState } from '../src/fight/commands.ts';
import { DummyRecorder } from '../src/fight/dummy-recorder.ts';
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

/** A live free session (#285) with the #292 recorder attached, like the practice host owns them. */
interface Free { fight: ReturnType<typeof prepareFreePractice>; session: FightSession; rec: DummyRecorder }
function free(player: CharacterId = 'boxer', dummy: CharacterId = 'worker'): Free {
  const fight = prepareFreePractice({ player, dummy }, 'idle');
  return { fight, session: sessionOf(fight), rec: new DummyRecorder() };
}
/** One executed directed step: the host contract of #292 recording (submit, step, record). */
function step(f: Free, input: FightInput): void {
  f.session.stepDummyRecording(input);
  f.rec.record(input, f.fight.worker.facing);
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
