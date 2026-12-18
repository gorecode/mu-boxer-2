import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyTraining, idleInput, stepFight, type Fight, type Input } from '../src/fight/model.ts';
import { FightSession } from '../src/fight/session.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot, SnapshotError } from '../src/fight/snapshot.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { createFightState, initialAnimatorMemory } from '../src/fight/state.ts';
import type { MatchConfig } from '../src/fight/types.ts';

/**
 * The Animator CPU's pounce repeat guard across a training moment (#906). The
 * named production policy runs on the AI seat of a Street training fight; a
 * moment saved mid-pounce and just after its recovery restores into the same
 * policy and must make the same next action choices the uninterrupted session
 * makes, without a consecutive pounce start.
 */

const dt = 1 / 120;
const options = { speed: 1 as const, hitboxes: false };
const MATCH: MatchConfig = { p1: 'boxer', p2: 'animator', controllers: { p1: 'human', p2: 'ai' } };
/** The issue's marks: the Animator at the right wall, the Boxer 840 units away, inside the pounce approach band. */
const ANIMATOR_X = 1385, BOXER_X = 545;
/** The Boxer holds Left, exactly as the reported reproduction does. */
const LEFT: Input = { ...idleInput(), left: true };

/** A fresh training fight with the named Animator CPU on the AI seat and a human Boxer. */
function staged(difficulty: 'street' | 'warmup' = 'street'): Fight {
  const s = createFightState(difficulty, true, MATCH);
  s.phase = 'fighting'; s.countdown = 0; s.training.dummy = 'cpu';
  s.player.x = BOXER_X; s.worker.x = ANIMATOR_X; s.player.facing = 1; s.worker.facing = -1;
  new FightSession(difficulty, true, s);
  return s;
}

/** One fixed step of the human seat; the AI seat runs its own policy. */
function step(s: Fight, input: Input = LEFT): void { stepFight(s, input, dt); }

/** Steps until the predicate holds; false when the budget runs out first. */
function until(s: Fight, predicate: () => boolean, limit = 1200, input: Input = LEFT): boolean {
  for (let i = 0; i < limit && !predicate(); i++) step(s, input);
  return predicate();
}

/** Every action the policy starts in the next `steps` fixed steps, in order, by execution id. */
function startedKinds(s: Fight, steps: number, input: Input = LEFT): string[] {
  const kinds: string[] = [];
  let lastExec: number | undefined;
  for (let i = 0; i < steps; i++) {
    step(s, input);
    const action = s.worker.action;
    if (!action) { lastExec = undefined; continue; }
    if (action.exec !== lastExec) kinds.push(action.kind);
    lastExec = action.exec;
  }
  return kinds;
}

/** The longest run of pounce starts without another attack between them. */
function consecutivePounces(kinds: readonly string[]): number {
  let run = 0, longest = 0;
  for (const kind of kinds) {
    run = kind === 'animatorClawPounce' ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return longest;
}

/** The same moment through the file codec and through the in-memory copy the training panel keeps. */
function restored(s: Fight): { file: Fight; memory: Fight } {
  return {
    file: restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(s, options))),
    memory: copyTraining(s),
  };
}

/** The CPU seat is free on the ground and the Boxer carries no action or flight. */
function restageBand(s: Fight): void {
  assert.equal(s.worker.action, null, 'the restage stages no CPU action');
  assert.equal(s.worker.reaction, null, 'the restage stages no CPU reaction');
  assert.ok(s.worker.stun <= 0 && s.worker.y === 0, 'the CPU seat is free on the ground');
  assert.equal(s.player.action, null, 'the restage stages no Boxer action');
  assert.equal(s.player.y, 0, 'the restage stages no flight');
  s.worker.velocity = 0; s.player.velocity = 0;
  // Inside the pounce approach band, inside the advancing hop band, and away
  // from the wall: the open-space edge return (#930) owns the farther gap
  // once the brick is spent, so the repeat-guard scenario stages the band
  // where the pounce is still the next opener.
  s.worker.x = 1170; s.player.x = 600; s.worker.facing = -1; s.player.facing = 1;
}

/**
 * The brick opener's reuse wait is spent: a legal runtime precondition a
 * resolved first throw leaves behind. The brick-era policy opens the staged
 * band with the brick (#891); the pounce repeat-guard scenarios below stage
 * the opener spent so the observed first start is the pounce itself.
 */
function spendBrick(s: Fight): void {
  s.cooldowns.brickToss.worker = s.time + combatData.cooldowns.brickToss;
}

/** Both seats are free and standing, so a restage stages nothing but their marks. */
function bothFree(s: Fight): boolean {
  return [s.player, s.worker].every(f => f.action === null && f.reaction === null && f.stun <= 0 && f.y === 0 && f.invulnerable <= 0);
}

test('a moment saved mid-pounce restores the guard: the same next action choices and no consecutive pounce', () => {
  const s = staged();
  assert.equal(until(s, () => s.worker.action?.kind === 'animatorClawPounce' && s.worker.action.time > 0.4), true, 'the CPU opens with the pounce');
  assert.equal(s.animator.p2.lastWasPounce, true, 'the started pounce arms the repeat guard');
  const { file, memory } = restored(s);
  assert.equal(file.animator.p2.lastWasPounce, true, 'the file carries the armed guard');
  assert.equal(memory.animator.p2.lastWasPounce, true, 'the in-memory moment carries the armed guard');

  const expected = startedKinds(s, 600);
  const fromFile = startedKinds(file, 600);
  const fromMemory = startedKinds(memory, 600);
  assert.deepEqual(fromFile, expected, 'the restored file session makes the same next action choices');
  assert.deepEqual(fromMemory, expected, 'the restored in-memory session makes the same next action choices');
  for (const [name, kinds] of [['original', expected], ['file', fromFile], ['memory', fromMemory]] as const) {
    assert.equal(consecutivePounces(kinds), 1, `${name}: the pounce never starts twice in a row`);
  }
});

test('a moment saved just after the pounce recovery keeps the guard while the target stays in the approach band', () => {
  const s = staged();
  spendBrick(s);
  assert.equal(until(s, () => s.worker.action?.kind === 'animatorClawPounce'), true, 'the CPU opens with the pounce');
  // The next start may chain in the same tick the clip ends, so the wait reads
  // the kind instead of an actionless step.
  assert.equal(until(s, () => s.worker.action?.kind !== 'animatorClawPounce'), true, 'the pounce plays out');
  const gap = Math.abs(s.worker.x - s.player.x);
  assert.ok(gap > 550, `the standing target is still inside the approach band (${gap.toFixed(0)})`);
  assert.equal(s.animator.p2.lastWasPounce, true, 'the guard is still armed after the recovery');

  const { file, memory } = restored(s);
  const expected = startedKinds(s, 600);
  assert.notEqual(expected[0], 'animatorClawPounce', 'the uninterrupted session does not repeat the pounce');
  assert.deepEqual(startedKinds(file, 600), expected, 'the restored file session makes the same next action choices');
  assert.deepEqual(startedKinds(memory, 600), expected, 'the restored in-memory session makes the same next action choices');
  assert.equal(consecutivePounces(expected), 0, 'no pounce starts inside the window');
});

test('the moment file carries the guard, an older file without it loads with the guard off, and a malformed one is refused', () => {
  const s = staged();
  spendBrick(s);
  assert.equal(until(s, () => s.worker.action?.kind === 'animatorClawPounce' && s.worker.action.time > 0.4), true);
  const text = serializeTrainingSnapshot(s, options);
  const data = JSON.parse(text) as { state: Record<string, unknown> };
  assert.deepEqual(data.state.animator, s.animator, 'the file stores the per-seat policy state');
  assert.equal(s.animator.p2.exchange, 'after-opening');

  const beforeExchange = { ...data.state, animator: {
    p1: { lastWasPounce: false }, p2: { lastWasPounce: true, lastWasBrick: true, lastBite: 'animatorStandingBite', lastBiteSetup: 'stand:outer' },
  } };
  const compatible = restoreTrainingSnapshot(parseTrainingSnapshot(JSON.stringify({ ...JSON.parse(text), state: beforeExchange })));
  assert.deepEqual(compatible.animator.p2, { ...initialAnimatorMemory().p2, lastWasPounce: true, lastWasBrick: true, lastBite: 'animatorStandingBite', lastBiteSetup: 'stand:outer' });

  const legacy = JSON.parse(text) as { state: Record<string, unknown> };
  delete legacy.state.animator;
  const older = restoreTrainingSnapshot(parseTrainingSnapshot(JSON.stringify(legacy)));
  assert.deepEqual(older.animator, initialAnimatorMemory(),
    'a file written before the field loads with the explicit compatible default');

  for (const broken of [
    { p1: { lastWasPounce: true }, p2: {} },
    { p1: { lastWasPounce: 'yes' }, p2: { lastWasPounce: false } },
    { p1: { lastWasPounce: true, extra: 1 }, p2: { lastWasPounce: false } },
    { p1: { lastWasPounce: true }, p2: { lastWasPounce: false, exchange: 'airborne' } },
    { p1: { lastWasPounce: true }, p2: { lastWasPounce: false, attackPause: -1 } },
    { p1: { lastWasPounce: true, lastBite: 'jab' }, p2: { lastWasPounce: false } },
    { p1: { lastWasPounce: true, lastBiteSetup: 7 }, p2: { lastWasPounce: false } },
    { p1: { lastWasPounce: true } },
    [],
  ]) {
    const malformed = JSON.parse(text) as { state: Record<string, unknown> };
    malformed.state.animator = broken;
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(malformed)), SnapshotError, `refuses ${JSON.stringify(broken)}`);
  }
});

test('a different successful attack re-enables the pounce and a fresh round still opens with it', () => {
  // Warmup leaves actionless steps between the CPU's attacks, so the restage below never
  // interrupts a live clip; the guard itself does not depend on the difficulty.
  const s = staged('warmup');
  spendBrick(s);
  assert.equal(until(s, () => s.worker.action?.kind === 'animatorClawPounce'), true);
  assert.equal(until(s, () => s.worker.action?.kind !== 'animatorClawPounce'), true);
  const { file } = restored(s);
  assert.equal(file.animator.p2.lastWasPounce, true);

  // The restored session closes in and starts a different attack; that start re-enables the pounce.
  assert.equal(until(file, () => file.worker.action !== null), true, 'the restored policy starts its next action');
  assert.notEqual(file.worker.action?.kind, 'animatorClawPounce', 'the guard still refuses the consecutive pounce');
  assert.equal(file.animator.p2.lastWasPounce, false, 'a different successful attack clears the guard');
  assert.equal(until(file, () => bothFree(file), 1200, idleInput()), true, 'the exchange ends with both seats free');

  restageBand(file);
  assert.equal(file.animator.p2.lastWasPounce, false, 'no pounce re-armed the guard before the restage');
  // The brick's own repeat guard is armed (a legal runtime state a resolved
  // throw leaves), so the reopened band draws the pounce as its next start.
  file.animator.p2.lastWasBrick = true;
  assert.equal(until(file, () => file.worker.action !== null, 900, idleInput()), true, 'the reopened band draws a new start');
  assert.equal(file.worker.action?.kind, 'animatorClawPounce', 'the re-enabled guard lets the policy open with the pounce again');
  assert.equal(file.animator.p2.lastWasPounce, true, 'the new pounce arms the guard again');

  // A fresh round never inherits a restored guard.
  const fresh = staged();
  assert.deepEqual(fresh.animator, initialAnimatorMemory(), 'a fresh round starts without a guard');
  assert.equal(startedKinds(fresh, 300)[0], 'animatorBrickPocket', 'a fresh round still opens with its ranged opener');
  assert.equal(startedKinds(fresh, 600).includes('animatorClawPounce'), true, 'the fresh round still reaches the pounce behind the opener');
});
