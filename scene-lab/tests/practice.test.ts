import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleInput, moves, pauseFight, resumeFight, sessionOf, stepFight, type Fight, type Input } from '../src/fight/model.ts';
import { LessonAttempt, lessonIds, lessons, prepareLesson, type LessonId } from '../src/fight/lessons.ts';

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

test('combo counterexamples: wrong technique, blocked, whiff and time-out stay distinct', () => {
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

  const late = session('combo');
  advance(late, lessons.combo.deadline + .1);
  assert.equal(late.lesson.progress.reason, 'time'); assert.equal(late.lesson.progress.code, 'deadline');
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
  advance(s, 1.85);
  assert.equal(s.fight.worker.action?.kind, 'thrust');
  assert.ok(s.fight.worker.action!.time > moves.thrust.windup + moves.thrust.active);
  advance(s, .1, { right: true });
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
  advance(early, 1.3);
  early.fight.player.x = early.fight.worker.x - 250;
  step(early, { light: true }); advance(early, .3);
  assert.equal(early.lesson.progress.reason, 'time'); assert.equal(early.lesson.progress.code, 'early-window');

  const late = session('punish');
  advance(late, 2.6);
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

test('pause and resume keep the attempt alive without spending the deadline', () => {
  const s = session('combo');
  advance(s, 9.9);
  pauseFight(s.fight);
  for (let i = 0; i < 300; i++) s.lesson.observe(s.fight, []);
  assert.equal(s.lesson.progress.state, 'running');
  assert.ok(Math.abs(s.fight.time - 9.9) < 1e-6);
  resumeFight(s.fight);
  advance(s, .3);
  assert.equal(s.lesson.progress.reason, 'time'); assert.equal(s.lesson.progress.code, 'deadline');
});

test('a short readiness countdown spends no attempt time and keeps the Worker idle', () => {
  const s = session('punish');
  s.fight.phase = 'countdown'; s.fight.countdown = 1;
  for (let i = 0; i < 200 && s.fight.phase === 'countdown'; i++) step(s);
  assert.equal(s.fight.phase, 'fighting');
  assert.equal(s.fight.time, 0);
  assert.equal(s.fight.worker.action, null);
  assert.equal(s.lesson.progress.state, 'running');
  advance(s, .2);
  assert.ok(s.fight.time > 0);
});

test('halting a practice attempt leaves the fight outside play with clean input and no outcome', () => {
  const f = prepareLesson('combo');
  const session = sessionOf(f);
  f.phase = 'countdown'; f.countdown = 1;
  f.held.light = true; f.comboQueue.push('jab');
  session.halt();
  assert.equal(f.phase, 'menu');
  assert.equal(f.held.light, false);
  assert.deepEqual(f.comboQueue, []);
  session.halt();
  assert.equal(f.phase, 'menu');
});

test('a retry starts a clean attempt: old callbacks cannot leak into the new run', () => {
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
