import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleInput, moves, pauseFight, resumeFight, sessionOf, stepFight, type Fight, type Input } from '../src/fight/model.ts';
import {
  LessonAttempt, LessonTrainer, lessonEligible, lessonIds, lessonMissingCapabilities, lessons, prepareLesson, trainingBoundary,
  type LessonActors, type LessonId, type LessonResult, type LessonRuntime,
} from '../src/fight/lessons.ts';

const dt = 1 / 120;
interface Session { fight: Fight; lesson: LessonAttempt }
const session = (id: LessonId): Session => ({ fight: prepareLesson(id), lesson: new LessonAttempt(id) });
function step(s: Session, input: Partial<Input> = {}): void {
  s.lesson.beforeStep(s.fight);
  stepFight(s.fight, { ...idleInput(), ...input }, dt);
  s.lesson.observe(s.fight, s.fight.events);
}
function advance(s: Session, seconds: number, input: Partial<Input> = {}): void {
  for (let i = 0; i < Math.round(seconds / dt); i++) step(s, input);
}
function tap(s: Session, input: Partial<Input>): void { step(s, input); advance(s, 4 * dt); }
const forward = (s: Session) => s.fight.player.facing === 1 ? { right: true } : { left: true };
const back = (s: Session) => s.fight.player.facing === 1 ? { left: true } : { right: true };
function ram(s: Session): void { tap(s, forward(s)); tap(s, {}); tap(s, forward(s)); tap(s, {}); step(s, { light: true }); }
function slide(s: Session): void { tap(s, back(s)); tap(s, {}); tap(s, forward(s)); tap(s, {}); step(s, { leadKick: true }); }

test('every lesson stages a deterministic fight with full resources and no transient input', () => {
  for (const id of lessonIds) {
    const s = session(id), f = s.fight;
    assert.equal(f.phase, 'fighting'); assert.equal(f.time, 0); assert.equal(f.countdown, 0);
    assert.equal(f.training.enabled, true); assert.equal(f.training.dummy, 'idle');
    assert.equal(f.player.hp, f.player.maxHp); assert.equal(f.worker.hp, f.worker.maxHp); assert.equal(f.player.guard, 100);
    assert.equal(f.worker.x - f.player.x, lessons[id].gap);
    assert.equal(f.held.light, false); assert.deepEqual(f.comboQueue, []); assert.equal(f.buffered, null);
    assert.equal(s.lesson.progress.state, 'running'); assert.equal(s.lesson.progress.step, 0);
    assert.equal(s.lesson.progress.total, id === 'combo' ? 3 : id === 'mixed' ? 4 : id === 'punish' ? 1 : 2);
  }
});

test('combo accepts only a real confirmed J → J → K chain and reports the concrete break', () => {
  const s = session('combo');
  step(s, { light: true }); advance(s, 9 * dt);
  step(s, { light: true }); advance(s, 9 * dt);
  step(s, { heavy: true }); advance(s, .6);
  assert.deepEqual(s.lesson.progress, { state: 'success', reason: undefined, code: undefined, step: 3, total: 3 });
  assert.equal(s.fight.combo, 3); assert.equal(s.fight.hits, 3);
});

test('mixed series accepts a real confirmed J → J → N → M chain with both legs', () => {
  const s = session('mixed');
  step(s, { light: true }); advance(s, 9 * dt);
  step(s, { light: true }); advance(s, 9 * dt);
  step(s, { leadKick: true }); advance(s, 9 * dt);
  step(s, { rearKick: true }); advance(s, .8);
  assert.deepEqual(s.lesson.progress, { state: 'success', reason: undefined, code: undefined, step: 4, total: 4 });
  assert.equal(s.fight.combo, 4); assert.equal(s.fight.hits, 4); assert.equal(s.fight.worker.hp, 190);
});

test('three separate hits are not a combo: the second hit reports a broken series', () => {
  const s = session('combo');
  step(s, { light: true }); advance(s, 1);
  step(s, { light: true }); advance(s, 1);
  assert.equal(s.lesson.progress.state, 'failure');
  assert.equal(s.lesson.progress.reason, 'time'); assert.equal(s.lesson.progress.code, 'series-broken');
  assert.equal(s.fight.combo, 1);
});

test('combo counterexamples: wrong technique, blocked and whiff stay distinct; idling never times out', () => {
  const wrong = session('combo');
  step(wrong, { heavy: true }); advance(wrong, .1);
  assert.equal(wrong.lesson.progress.reason, 'command'); assert.equal(wrong.lesson.progress.code, 'wrong-command');

  const blocked = session('combo');
  blocked.fight.training.dummy = 'guard';
  step(blocked, { light: true }); advance(blocked, .6);
  assert.equal(blocked.lesson.progress.reason, 'block'); assert.equal(blocked.lesson.progress.code, 'opponent-blocked');

  const whiff = session('combo');
  whiff.fight.worker.x = whiff.fight.player.x + 400;
  step(whiff, { light: true }); advance(whiff, .6);
  assert.equal(whiff.lesson.progress.reason, 'distance'); assert.equal(whiff.lesson.progress.code, 'whiff');

  // Continuous practice has no attempt deadline: standing still stays a live exercise.
  const idle = session('combo');
  advance(idle, 30);
  assert.deepEqual(idle.lesson.progress, { state: 'running', reason: undefined, code: undefined, step: 0, total: 3 });
});

test('a duplicate contact never advances the attempt twice and a finished attempt ignores late events', () => {
  const s = session('ram');
  ram(s);
  let last: Fight['events'] = [];
  for (let i = 0; i < 60 && s.lesson.progress.step === 0; i++) { step(s, {}); last = s.fight.events; }
  assert.equal(s.lesson.progress.step, 1);
  const hit = last.find(event => event.type === 'hit' && event.strike === 0)!;
  assert.ok(hit);
  s.lesson.observe(s.fight, [hit, hit]);
  assert.equal(s.lesson.progress.state, 'running'); assert.equal(s.lesson.progress.step, 1);
  advance(s, .2);
  assert.equal(s.lesson.progress.state, 'success');
  s.lesson.observe(s.fight, [hit]);
  assert.equal(s.lesson.progress.state, 'success'); assert.equal(s.lesson.progress.step, 2);
});

test('ram needs both real contacts and distinguishes whiff from a block', () => {
  const hit = session('ram'); ram(hit); advance(hit, .6);
  assert.equal(hit.lesson.progress.state, 'success'); assert.equal(hit.fight.hits, 2);

  const whiff = session('ram');
  whiff.fight.worker.x = whiff.fight.player.x + 700;
  ram(whiff); advance(whiff, 1.2);
  assert.equal(whiff.lesson.progress.reason, 'distance'); assert.equal(whiff.lesson.progress.code, 'whiff');

  const blocked = session('ram');
  blocked.fight.training.dummy = 'guard';
  ram(blocked); advance(blocked, .6);
  assert.equal(blocked.lesson.progress.reason, 'block'); assert.equal(blocked.lesson.progress.code, 'opponent-blocked');
});

test('low-high needs a low block first and a standing block second, never one held stance', () => {
  const correct = session('lowHigh');
  advance(correct, 1.3);
  advance(correct, .45, { block: true, down: true });
  assert.equal(correct.lesson.progress.step, 1);
  advance(correct, 1.4, { block: true });
  assert.equal(correct.lesson.progress.state, 'success'); assert.equal(correct.fight.blocked, 2);

  const held = session('lowHigh');
  advance(held, 1.3); advance(held, 1.5, { block: true, down: true });
  assert.equal(held.lesson.progress.reason, 'block'); assert.equal(held.lesson.progress.code, 'guard-missed');
  assert.equal(held.lesson.progress.step, 1);

  const standing = session('lowHigh');
  advance(standing, 1.3); advance(standing, 1.5, { block: true });
  assert.equal(standing.lesson.progress.reason, 'block'); assert.equal(standing.lesson.progress.code, 'guard-missed');
  assert.equal(standing.lesson.progress.step, 0);
});

test('low-high also reports a Worker that never reached the player and rejects attacks in a guard lesson', () => {
  const away = session('lowHigh');
  away.fight.worker.x = away.fight.player.x + 600;
  advance(away, 3);
  assert.equal(away.lesson.progress.reason, 'distance'); assert.equal(away.lesson.progress.code, 'out-of-range');

  const attack = session('lowHigh');
  advance(attack, 1.3);
  step(attack, { light: true }); advance(attack, .1);
  assert.equal(attack.lesson.progress.reason, 'command'); assert.equal(attack.lesson.progress.code, 'wrong-command');
});

test('punish only accepts a hit inside the real recovery window of the whiffed thrust', () => {
  const s = session('punish');
  advance(s, 1.7);
  assert.equal(s.fight.worker.action?.kind, 'thrust');
  assert.ok(s.fight.worker.action!.time > moves.thrust.windup + moves.thrust.active);
  advance(s, .4, { right: true });
  step(s, { light: true }); advance(s, .4);
  assert.equal(s.lesson.progress.state, 'success'); assert.equal(s.fight.worker.hp, s.fight.worker.maxHp - moves.jab.damage);
  assert.equal(s.lesson.progress.step, 1);
});

test('punish counterexamples: the thrust reaching the player, an early hit and a closed window', () => {
  const taken = session('punish');
  taken.fight.player.x = taken.fight.worker.x - 300;
  advance(taken, 2.2);
  assert.equal(taken.lesson.progress.reason, 'distance'); assert.equal(taken.lesson.progress.code, 'taken');

  const blocked = session('punish');
  blocked.fight.player.x = blocked.fight.worker.x - 300;
  advance(blocked, 2.2, { block: true });
  assert.equal(blocked.lesson.progress.reason, 'block'); assert.equal(blocked.lesson.progress.code, 'blocked-thrust');

  const early = session('punish');
  advance(early, 142 * dt);
  early.fight.player.x = early.fight.worker.x - 300;
  step(early, { light: true }); advance(early, 10 * dt);
  assert.equal(early.lesson.progress.reason, 'time'); assert.equal(early.lesson.progress.code, 'early-window');

  // An unanswered whiff is not a miss: only an action after the window reports "late".
  const unanswered = session('punish');
  advance(unanswered, 2.6);
  assert.equal(unanswered.lesson.progress.state, 'running');
  assert.equal(unanswered.lesson.done, false);

  const late = session('punish');
  advance(late, 2.6);
  late.fight.player.x = late.fight.worker.x - 250;
  step(late, { light: true }); advance(late, .3);
  assert.equal(late.lesson.progress.reason, 'time'); assert.equal(late.lesson.progress.code, 'late-window');
});

test('heel slide throw flips the side; the ram must be a new relative command from the other side', () => {
  const s = session('heelSwap');
  slide(s); advance(s, 1.3);
  assert.equal(s.lesson.progress.step, 1);
  assert.equal(s.fight.player.facing, -1); assert.ok(s.fight.worker.x < s.fight.player.x);
  ram(s); advance(s, .6);
  assert.equal(s.lesson.progress.state, 'success'); assert.equal(s.fight.hits, 3);
  assert.equal(s.lesson.progress.step, 2);
});

test('old directions do not become the new command and a ram before the slide is the wrong command', () => {
  const old = session('heelSwap');
  slide(old); advance(old, 1.3);
  step(old, { light: true }); advance(old, .2);
  assert.equal(old.lesson.progress.reason, 'command'); assert.equal(old.lesson.progress.code, 'wrong-command');
  assert.notEqual(old.fight.player.action?.kind, 'ram');

  const first = session('heelSwap');
  ram(first); advance(first, .2);
  assert.equal(first.lesson.progress.reason, 'command'); assert.equal(first.lesson.progress.code, 'wrong-command');
});

test('pause and resume keep the exchange alive and spend no simulation time', () => {
  const s = session('combo');
  advance(s, 9.9);
  pauseFight(s.fight);
  for (let i = 0; i < 300; i++) s.lesson.observe(s.fight, []);
  assert.equal(s.lesson.progress.state, 'running');
  assert.ok(Math.abs(s.fight.time - 9.9) < 1e-6);
  resumeFight(s.fight);
  advance(s, .3);
  assert.deepEqual(s.lesson.progress, { state: 'running', reason: undefined, code: undefined, step: 0, total: 3 });
});

test('one exchange is isolated: late events of an old evaluator never change the new one', () => {
  const first = session('combo');
  step(first, { heavy: true }); advance(first, .1);
  assert.equal(first.lesson.progress.state, 'failure');
  const second = session('combo');
  step(second, { light: true }); advance(second, 9 * dt); step(second, { light: true }); advance(second, 9 * dt); step(second, { heavy: true }); advance(second, .6);
  assert.equal(second.lesson.progress.state, 'success');
  first.lesson.observe(first.fight, []);
  assert.equal(first.lesson.progress.state, 'failure');
  assert.equal(second.lesson.progress.state, 'success'); assert.equal(second.fight.time < 1, true);
});

interface TrainerSession { fight: Fight; trainer: LessonTrainer; results: LessonResult[] }
const trainerSession = (id: LessonId): TrainerSession => ({ fight: prepareLesson(id), trainer: new LessonTrainer(id), results: [] });
const runtime = (fight: Fight): LessonRuntime => ({ get state() { return fight; }, training: sessionOf(fight).training });
function trainerStep(s: TrainerSession, input: Partial<Input> = {}): void {
  s.trainer.beforeStep(runtime(s.fight));
  stepFight(s.fight, { ...idleInput(), ...input }, dt);
  const result = s.trainer.afterStep(runtime(s.fight));
  if (result) s.results.push(result);
}
function trainerAdvance(s: TrainerSession, seconds: number, input: Partial<Input> = {}): void {
  for (let i = 0; i < Math.round(seconds / dt); i++) trainerStep(s, input);
}
function untilReady(s: TrainerSession): void {
  for (let i = 0; i < 600 && !s.trainer.ready; i++) trainerStep(s);
  assert.equal(s.trainer.ready, true);
}
function comboSeries(s: TrainerSession): void {
  trainerStep(s, { light: true }); trainerAdvance(s, 9 * dt);
  trainerStep(s, { light: true }); trainerAdvance(s, 9 * dt);
  trainerStep(s, { heavy: true }); trainerAdvance(s, .6);
}
const successes = (s: TrainerSession): number => s.results.filter(result => result.state === 'success').length;
const failures = (s: TrainerSession): number => s.results.filter(result => result.state === 'failure').length;

function playSeries(s: TrainerSession, inputs: Partial<Input>[]): void {
  for (const input of inputs) { trainerStep(s, input); trainerAdvance(s, 18 * dt); }
  trainerAdvance(s, 1.5);
  assert.ok(s.trainer.ready);
}

for (const id of ['combo', 'mixed'] as const) {
  test(`${id}: an odd opening mistake cannot poison either of the next two full chains`, () => {
    const s = trainerSession(id);
    trainerStep(s, { light: true }); trainerAdvance(s, 18 * dt);
    trainerStep(s, { heavy: true });
    for (let i = 0; i < 80 && !s.results.length; i++) trainerStep(s);
    assert.equal(s.results[0].code, 'wrong-command');
    assert.equal(s.results[0].step, 1);
    assert.equal(s.fight.lightHand, 'cross');
    assert.equal(trainingBoundary(s.fight), false);
    pauseFight(s.fight); trainerStep(s);
    assert.equal(s.trainer.ready, false);
    assert.equal(s.fight.lightHand, 'cross');
    resumeFight(s.fight); untilReady(s);
    const ending = id === 'combo' ? [{ heavy: true }] : [{ leadKick: true }, { rearKick: true }];
    for (const success of [1, 2]) {
      playSeries(s, [{ light: true }, { light: true }, ...ending]);
      assert.deepEqual(s.trainer.tally, { success, failure: 1 });
      assert.equal(s.results[success].hits, 2 + ending.length);
      assert.equal(s.results[success].damage, id === 'combo' ? 36 : 50);
    }
  });
}

for (const id of ['combo', 'mixed'] as const) {
  test(`${id}: only a voluntary retry of a quiet prefix re-stages the chain and keeps every verdict`, () => {
    const s = trainerSession(id);
    const retry = () => s.trainer.retry(sessionOf(s.fight));
    const chain = [{ light: true }, { light: true }, ...(id === 'combo'
      ? [{ heavy: true }] : [{ leadKick: true }, { rearKick: true }])];
    assert.equal(retry(), false);
    playSeries(s, chain);
    if (id === 'mixed') playSeries(s, [{ heavy: true }]);
    const failure = id === 'mixed' ? 1 : 0;
    const last = s.trainer.lastResult;
    const prefix = id === 'combo' ? 1 : 3;
    playSeries(s, chain.slice(0, prefix));
    trainerAdvance(s, 8);
    assert.equal(s.trainer.progress.step, prefix);
    pauseFight(s.fight);
    assert.equal(retry(), false);
    resumeFight(s.fight);
    trainerStep(s, { left: true });
    assert.equal(retry(), false);
    trainerStep(s);
    const time = s.fight.time;
    assert.equal(retry(), true);
    assert.equal(retry(), false);
    assert.equal(s.fight.time, time);
    assert.equal(s.trainer.progress.step, 0);
    assert.equal(s.trainer.lastResult, last);
    assert.deepEqual(s.trainer.tally, { success: 1, failure });
    assert.deepEqual(s.fight.commands, prepareLesson(id).commands);
    assert.deepEqual(s.fight.series, []);
    assert.equal(s.fight.lightHand, 'jab');
    assert.equal(s.fight.worker.hp, s.fight.worker.maxHp);
    playSeries(s, chain);
    assert.deepEqual(s.trainer.tally, { success: 2, failure });
    assert.equal(s.results.length, 2 + failure);
    assert.equal(s.results.at(-1)?.hits, chain.length);
    assert.equal(s.results.at(-1)?.damage, id === 'combo' ? 36 : 50);
  });
}

test('retry cannot interrupt a live link, held strike, guard, failed exchange or non-series drill', () => {
  const s = trainerSession('combo');
  const retry = () => s.trainer.retry(sessionOf(s.fight));
  trainerAdvance(s, .18, { light: true });
  assert.equal(s.trainer.progress.step, 1);
  assert.equal(retry(), false);
  trainerAdvance(s, 1.6, { light: true });
  assert.equal(retry(), false);
  trainerAdvance(s, .2, { down: true, block: true });
  assert.ok(s.fight.player.blocking);
  assert.equal(retry(), false);
  trainerAdvance(s, .2);
  assert.ok(s.trainer.canRetry(s.fight));
  trainerStep(s, { light: true });
  for (let i = 0; i < 100 && !s.results.length; i++) trainerStep(s);
  assert.equal(s.results[0].code, 'series-broken');
  assert.equal(retry(), false);
  untilReady(s);
  assert.equal(retry(), false);
  assert.deepEqual(s.trainer.tally, { success: 0, failure: 1 });
  const guard = trainerSession('lowHigh');
  trainerAdvance(guard, 1.3); trainerAdvance(guard, .4, { block: true, down: true });
  assert.equal(guard.trainer.progress.step, 1);
  assert.equal(guard.trainer.retry(sessionOf(guard.fight)), false);
});

test('a neutral stance during an unfinished chain keeps the next hand and cannot turn separated hits into a score', () => {
  const s = trainerSession('combo');
  trainerStep(s, { light: true }); trainerAdvance(s, 1);
  assert.ok(trainingBoundary(s.fight));
  assert.equal(s.fight.lightHand, 'cross');
  assert.equal(s.trainer.progress.step, 1);
  trainerStep(s, { light: true }); trainerAdvance(s, 1);
  assert.equal(s.results[0].code, 'series-broken');
  assert.equal(successes(s), 0);
});

for (const code of ['opponent-blocked', 'whiff']) {
  test(`a held light after ${code} must be released and pressed again for a new chain`, () => {
    const s = trainerSession('combo');
    if (code === 'whiff') s.fight.worker.x = s.fight.player.x + 400;
    else s.fight.training.dummy = 'guard';
    trainerAdvance(s, 1.5, { light: true });
    assert.equal(s.results[0].code, code);
    assert.equal(s.results.length, 1);
    assert.equal(s.trainer.progress.step, 0);
    assert.equal(s.fight.held.light, true);
    assert.equal(s.fight.player.action, null);
    s.fight.training.dummy = 'idle';
    trainerStep(s);
    comboSeries(s);
    assert.deepEqual(s.trainer.tally, { success: 1, failure: 1 });
  });
}

test('continuous trainer scores the same series again after a natural re-arm and restores health', () => {
  const s = trainerSession('combo');
  assert.equal(trainingBoundary(s.fight), true);
  comboSeries(s);
  assert.equal(successes(s), 1); assert.equal(failures(s), 0); assert.equal(s.trainer.tally.success, 1);
  assert.equal(s.results[0].hits, 3);
  assert.ok(s.fight.worker.hp < s.fight.worker.maxHp);
  untilReady(s);
  assert.equal(s.trainer.tally.success, 1);
  assert.equal(s.fight.worker.hp, s.fight.worker.maxHp);
  assert.equal(s.fight.player.hp, s.fight.player.maxHp);
  comboSeries(s);
  assert.equal(successes(s), 2); assert.equal(s.trainer.tally.success, 2);
  // The hint's hits are per exchange, not the session total.
  assert.equal(s.results[1].hits, 3);
});

test('a miss reports once, keeps control and the next exchange can succeed without a host restart', () => {
  const s = trainerSession('combo');
  trainerStep(s, { heavy: true });
  trainerAdvance(s, .1);
  assert.equal(failures(s), 1);
  const miss = s.results[0];
  assert.equal(miss.reason, 'command'); assert.equal(miss.code, 'wrong-command');
  assert.equal(miss.diagnosis?.expected, 'jab');
  untilReady(s);
  comboSeries(s);
  assert.equal(s.trainer.tally.failure, 1); assert.equal(s.trainer.tally.success, 1);
  assert.equal(s.fight.phase, 'fighting');
});

test('one completed exchange is never counted twice while it waits for its boundary', () => {
  const s = trainerSession('ram');
  const tapTrainer = (input: Partial<Input>): void => { trainerStep(s, input); trainerAdvance(s, 4 * dt); };
  const dirForward = s.fight.player.facing === 1 ? { right: true } : { left: true };
  tapTrainer(dirForward); tapTrainer({}); tapTrainer(dirForward); tapTrainer({}); trainerStep(s, { light: true });
  trainerAdvance(s, .7);
  assert.equal(s.trainer.tally.success, 1);
  // Late duplicate events and idle frames cannot credit the same exchange again.
  s.trainer.afterStep(runtime(s.fight));
  s.trainer.afterStep(runtime(s.fight));
  trainerAdvance(s, .2);
  assert.equal(s.trainer.tally.success, 1);
  assert.equal(successes(s), 1);
});

test('scripted defense repeats the threat after recovery and can be practised again', () => {
  const s = trainerSession('lowHigh');
  trainerAdvance(s, 1.3);
  assert.equal(s.fight.worker.action?.kind, 'lowHigh');
  trainerAdvance(s, .45, { block: true, down: true });
  trainerAdvance(s, 1.4, { block: true });
  assert.equal(s.trainer.tally.success, 1);
  untilReady(s);
  // The next threat is scheduled after the natural recovery, not reset with the whole simulation.
  for (let i = 0; i < 300 && s.fight.worker.action?.kind !== 'lowHigh'; i++) trainerStep(s);
  assert.equal(s.fight.worker.action?.kind, 'lowHigh');
  trainerAdvance(s, .45, { block: true, down: true });
  trainerAdvance(s, 1.4, { block: true });
  assert.equal(s.trainer.tally.success, 2);
  assert.equal(s.fight.phase, 'fighting');
});

test('a long idle practice stays live with no deadline and no failure result', () => {
  const s = trainerSession('combo');
  trainerAdvance(s, 120);
  assert.equal(s.trainer.progress.state, 'running');
  assert.equal(s.trainer.tally.failure, 0); assert.equal(s.trainer.tally.success, 0);
  assert.equal(s.results.length, 0);
  assert.equal(s.fight.remaining, 90);
});

test('an unanswered punish threat re-arms silently instead of failing an idle player', () => {
  const s = trainerSession('punish');
  trainerAdvance(s, 12);
  assert.equal(s.results.length, 0);
  assert.equal(s.trainer.tally.failure, 0);
  assert.equal(s.fight.phase, 'fighting');
});

test('one failure code at a different step or for another move requires fresh guidance', () => {
  const s = trainerSession('combo');
  playSeries(s, [{ heavy: true }]);
  playSeries(s, [{ light: true }, { heavy: true }]);
  playSeries(s, [{ heavy: true }]);
  playSeries(s, [{ leadKick: true }]);
  assert.deepEqual(s.results.map(r => [r.code, r.step, r.diagnosis?.recognized, r.repeat]), [
    ['wrong-command', 0, 'heavy', false],
    ['wrong-command', 1, 'heavy', false],
    ['wrong-command', 0, 'heavy', false],
    ['wrong-command', 0, 'leadKick', false],
  ]);
});

test('a repeated idle guard miss is marked as a repeat instead of a fresh hint', () => {
  const s = trainerSession('lowHigh');
  for (let i = 0; i < 600 && s.results.length < 2; i++) trainerStep(s);
  assert.equal(s.results.length, 2);
  assert.equal(s.results[0].state, 'failure');
  assert.equal(s.results[0].repeat, false);
  assert.equal(s.results[1].state, 'failure');
  assert.equal(s.results[1].repeat, true);
  assert.equal(s.trainer.tally.failure, 2);
});

test('staging an exchange restores the marks without rebuilding the session', () => {
  const s = trainerSession('ram');
  s.fight.lightHand = 'cross';
  s.fight.player.x = 900; s.fight.player.facing = -1;
  s.fight.worker.x = 700; s.fight.worker.facing = 1;
  sessionOf(s.fight).training.stageExchange(450);
  assert.equal(s.fight.lightHand, 'cross');
  assert.equal(s.fight.player.x, 600); assert.equal(s.fight.player.facing, 1);
  assert.equal(s.fight.worker.x, 1050); assert.equal(s.fight.worker.facing, -1);
  assert.equal(s.fight.worker.x - s.fight.player.x, 450);
  assert.equal(s.fight.transfer, null); assert.equal(s.fight.getup.state, null);
});

test('spent health and guard are restored only at a safe exchange boundary', () => {
  const s = trainerSession('combo');
  s.fight.player.hp = 1; s.fight.player.guard = 0;
  assert.equal(trainingBoundary(s.fight), true);
  trainerStep(s);
  assert.equal(s.fight.player.hp, s.fight.player.maxHp);
  assert.equal(s.fight.player.guard, 100);
  trainerStep(s, { light: true });
  assert.equal(trainingBoundary(s.fight), false);
});

test('exercises are offered only when the staged pair satisfies their declared actors', () => {
  const actors: LessonActors = { player: 'boxer', dummy: 'worker' };
  // The authored pair runs every exercise.
  for (const id of lessonIds) {
    assert.deepEqual(lessonMissingCapabilities(id, actors), [], `${id} stages for the story pair`);
    assert.equal(lessonEligible(id, actors), true);
  }
  // The dummy seat must own the scripted threat.
  assert.deepEqual(lessonMissingCapabilities('lowHigh', { player: 'boxer', dummy: 'boxer' }), [{ seat: 'dummy', ability: 'lowHigh' }]);
  assert.deepEqual(lessonMissingCapabilities('punish', { player: 'boxer', dummy: 'boxer' }), [{ seat: 'dummy', ability: 'thrust' }]);
  assert.equal(lessonEligible('lowHigh', { player: 'boxer', dummy: 'boxer' }), false);
  // The trainee must own the judged moves.
  assert.deepEqual(lessonMissingCapabilities('combo', { player: 'worker', dummy: 'worker' }), [
    { seat: 'player', ability: 'jab' }, { seat: 'player', ability: 'cross' }, { seat: 'player', ability: 'heavy' },
  ]);
  assert.deepEqual(lessonMissingCapabilities('heelSwap', { player: 'worker', dummy: 'worker' }), [
    { seat: 'player', ability: 'heelSlide' }, { seat: 'player', ability: 'ram' },
  ]);
  assert.deepEqual(lessonMissingCapabilities('lowHigh', { player: 'officer', dummy: 'worker' }), [],
    'the approved guards cover the declared defense, so the exercise stages for the Officer trainee too (#599)');
  // The recovery-window exercise needs any scoring strike and its scripted thrust.
  assert.deepEqual(lessonMissingCapabilities('punish', { player: 'worker', dummy: 'worker' }), []);
  assert.deepEqual(lessonMissingCapabilities('punish', { player: 'officer', dummy: 'worker' }), [],
    'the granted Officer shot is a scoring strike, so the exercise stages for him too');
  // The Officer dummy owns none of the scripted threats, so the mirror stages nothing.
  for (const id of lessonIds) assert.equal(lessonEligible(id, { player: 'officer', dummy: 'officer' }), false);
  // The released Animator owns the guards and a scoring strike but none of the
  // judged chains: the guard and recovery exercises stage for the Animator
  // trainee, every chain exercise stays filtered (#858).
  assert.deepEqual(lessonMissingCapabilities('combo', { player: 'animator', dummy: 'worker' }), [
    { seat: 'player', ability: 'jab' }, { seat: 'player', ability: 'cross' }, { seat: 'player', ability: 'heavy' },
  ]);
  for (const id of ['combo', 'mixed', 'ram', 'heelSwap'] as const) {
    assert.equal(lessonEligible(id, { player: 'animator', dummy: 'worker' }), false);
  }
  for (const id of ['lowHigh', 'punish'] as const) {
    assert.equal(lessonEligible(id, { player: 'animator', dummy: 'worker' }), true,
      `${id} stages for the released trainee through its own declared guards and scoring swipes`);
  }
  // The Animator dummy owns no scripted threat: the exercises that stage one
  // stay filtered, while the threat-free exercises keep staging the pair.
  for (const id of ['lowHigh', 'punish'] as const) {
    assert.equal(lessonEligible(id, { player: 'boxer', dummy: 'animator' }), false);
  }
  for (const id of ['combo', 'mixed', 'ram', 'heelSwap'] as const) {
    assert.equal(lessonEligible(id, { player: 'boxer', dummy: 'animator' }), true,
      `${id} stages the released Animator dummy where no scripted threat is declared`);
  }
});

test('an exercise stages its chosen actors and refuses an ineligible pair by name', () => {
  // A worker trainee can hold the low-high guard: the staging carries the pair.
  const staged = prepareLesson('lowHigh', { player: 'worker', dummy: 'worker' });
  assert.deepEqual(staged.match, { p1: 'worker', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } });
  assert.equal(staged.worker.maxHp, staged.player.maxHp);
  assert.equal(staged.worker.x - staged.player.x, lessons.lowHigh.gap);
  sessionOf(staged).dispose();
  // Ineligible stagings fail as named errors before any world is built.
  assert.throws(() => prepareLesson('combo', { player: 'officer', dummy: 'worker' }),
    /trainee lacks "jab"/, 'an ability-less trainee cannot stage combo');
  assert.throws(() => prepareLesson('punish', { player: 'boxer', dummy: 'boxer' }),
    /dummy lacks "thrust"/, 'a threat-less dummy cannot stage punish');
  // The authored staging stays the default pair.
  const authored = prepareLesson('combo');
  assert.equal(authored.match.p1, 'boxer'); assert.equal(authored.match.p2, 'worker');
  sessionOf(authored).dispose();
});
