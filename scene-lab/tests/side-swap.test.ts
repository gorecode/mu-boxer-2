import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandState, heavyCommand, kickCommand, lightCommand, observeDirections, type CommandState } from '../src/fight/commands.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { copyTraining, createFight, directionFrame, idleInput, pauseFight, resumeFight, stepFight, type Fight, type Input } from '../src/fight/model.ts';
import { moves } from '../src/fight/moves.ts';

const dt = 1 / 120;
type Facing = 1 | -1;
type Button = 'light' | 'heavy' | 'leadKick' | 'rearKick';
type Relative = { forward?: boolean; back?: boolean; down?: boolean; up?: boolean; block?: boolean };

function arena(facing: Facing = 1, distance = 260, x = 600): Fight {
  const s = createFight('street', false); s.phase = 'fighting';
  s.player.x = x; s.worker.x = x + facing * distance;
  s.player.facing = facing; s.worker.facing = facing === 1 ? -1 : 1;
  s.aiWait = 999; s.brain.timer = 999;
  return s;
}
function advance(s: Fight, seconds: number, input: Partial<Input> = {}): Fight['events'] {
  const events: Fight['events'] = [];
  for (let i = 0; i < Math.round(seconds / dt); i++) { stepFight(s, { ...idleInput(), ...input }, dt); events.push(...s.events); }
  return events;
}
function slide(s: Fight): void { stepFight(s, { ...idleInput(), attackPressed: 'heelSlide' }, dt); }
function order(s: Fight): number { return Math.sign(s.worker.x - s.player.x); }
function distance(s: Fight): number { return Math.abs(s.worker.x - s.player.x); }
function screen(relative: Relative, facing: Facing): Input {
  const input = idleInput();
  if (relative.forward) input[facing === 1 ? 'right' : 'left'] = true;
  if (relative.back) input[facing === 1 ? 'left' : 'right'] = true;
  input.down = !!relative.down; input.up = !!relative.up; input.block = !!relative.block;
  return input;
}
function tap(state: CommandState, direction: 'forward' | 'back', facing: Facing, from: number): number {
  const held = screen(direction === 'forward' ? { forward: true } : { back: true }, facing);
  let now = from;
  observeDirections(state, held, facing, now); now += .02;
  observeDirections(state, idleInput(), facing, now); now += .02;
  return now;
}
function command(state: CommandState, button: Button, input: Input, facing: Facing, now: number): string {
  if (button === 'light') return lightCommand(state, input, facing, now);
  if (button === 'heavy') return heavyCommand(state, input, facing, now);
  return kickCommand(state, input, facing, now, true, button === 'rearKick');
}
function until(s: Fight, predicate: () => boolean, limit = 600, input: Partial<Input> = {}): boolean {
  for (let i = 0; i < limit; i++) {
    if (predicate()) return true;
    stepFight(s, { ...idleInput(), ...input }, dt);
  }
  return predicate();
}

test('heel slide throws the worker over, lands mirrored and a second throw restores the order', () => {
  for (const facing of [1, -1] as const) {
    const s = arena(facing), before = order(s);
    assert.equal(before, facing);
    slide(s);
    assert.equal(until(s, () => s.transfer !== null), true);
    assert.equal(s.transfer?.victim, 'worker');
    assert.equal(s.hits, 1); assert.equal(s.worker.hp, s.worker.maxHp - moves.heelSlide.damage);
    const contactFacing = s.worker.facing;
    let apex = 0, crossed = false, previousPlayer = s.player.x;
    const xs: number[] = [];
    while (s.transfer) {
      stepFight(s, idleInput(), dt);
      apex = Math.max(apex, s.worker.y); xs.push(s.worker.x);
      crossed ||= order(s) === -before;
      assert.equal(s.worker.facing, contactFacing, 'the thrown body keeps its contact facing');
      if (s.player.action) { assert.equal(s.player.facing, facing, 'the slide keeps its vector'); assert.ok((s.player.x - previousPlayer) * facing >= -1e-9); }
      previousPlayer = s.player.x;
      assert.ok(s.worker.y >= 0 && s.worker.y <= 191);
    }
    assert.ok(apex > 150, `visible arc ${apex}`);
    assert.equal(crossed, true);
    assert.equal(s.transfer, null); assert.equal(s.hits, 1); assert.equal(s.worker.hp, s.worker.maxHp - moves.heelSlide.damage);
    assert.equal(order(s), -before);
    assert.ok(Math.abs(distance(s) - 200) < .001, `distance ${distance(s)}`);
    assert.ok(s.worker.x >= 350 && s.worker.x <= 1250);
    for (let i = 1; i < xs.length; i++) assert.ok((xs[i]! - xs[i - 1]!) * facing < 0.1, 'the throw keeps one direction');
    assert.equal(until(s, () => s.worker.reaction === null), true);
    assert.equal(s.worker.facing, s.player.x >= s.worker.x ? 1 : -1);
    assert.equal(s.player.facing, s.player.x >= s.worker.x ? -1 : 1);
    const blockedHp = s.worker.hp, blockedGuard = s.worker.guard;
    s.player.action = { kind: 'jab', time: moves.jab.windup + .01, connected: false };
    s.worker.blocking = true; s.worker.reaction = 'guard'; s.worker.stun = .2; s.worker.crouch = false;
    stepFight(s, idleInput(), dt);
    assert.equal(s.worker.hp, blockedHp); assert.ok(s.worker.guard < blockedGuard);
    assert.equal(s.events.some(event => event.type === 'block'), true);
    s.worker.reaction = null; s.worker.stun = 0; s.worker.blocking = false; s.player.action = null;
    const beforeHp = s.worker.hp;
    s.worker.action = { kind: 'poke', time: moves.poke.windup - .01, connected: false };
    advance(s, .2);
    assert.ok(s.player.hp < s.player.maxHp, 'the worker attacks correctly from the new side');
    assert.equal(s.worker.hp, beforeHp);
    s.worker.action = null; s.worker.stun = 0; s.player.hp = s.player.maxHp; s.player.stun = 0;
    s.brain.intent = 'wait'; s.brain.low = false;
    slide(s);
    assert.equal(until(s, () => s.transfer === null && s.player.action === null), true);
    assert.equal(order(s), before); assert.equal(s.hits, 2); assert.equal(s.worker.hp, s.worker.maxHp - 2 * moves.heelSlide.damage);
  }
});

test('the throw completes inside both walls with no per-frame jump and keeps the pair apart', () => {
  for (const [facing, x, gap, label] of [
    [1, 215, 265, 'left wall'], [-1, 1385, 265, 'right wall'],
    [1, 1200, 185, 'left-facing wall'], [-1, 300, 85, 'right-facing wall'],
  ] as const) {
    const s = arena(facing, gap, x), before = order(s);
    slide(s);
    let previousPlayer = s.player.x, previousWorker = s.worker.x, maxPlayer = 0, maxWorker = 0;
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < 260; i++) {
      stepFight(s, idleInput(), dt);
      maxPlayer = Math.max(maxPlayer, Math.abs(s.player.x - previousPlayer));
      maxWorker = Math.max(maxWorker, Math.abs(s.worker.x - previousWorker));
      previousPlayer = s.player.x; previousWorker = s.worker.x;
      min = Math.min(min, s.player.x, s.worker.x); max = Math.max(max, s.player.x, s.worker.x);
      assert.ok(s.player.x >= 215 && s.player.x <= 1385, `${label} player ${s.player.x}`);
      assert.ok(s.worker.x >= 215 && s.worker.x <= 1385, `${label} worker ${s.worker.x}`);
    }
    assert.equal(order(s), -before, label);
    assert.ok(Math.abs(distance(s) - 200) < .001, `${label} distance ${distance(s)}`);
    assert.equal(s.hits, 1, label); assert.equal(s.transfer, null);
    assert.ok(maxPlayer <= 20 && maxWorker <= 20, `${label} jump ${maxPlayer}/${maxWorker}`);
    assert.ok(min >= 215 && max <= 1385);
  }
});

test('equal positions resolve deterministically and the landing side follows the attacker facing', () => {
  const first = arena(1, 0, 800), second = arena(1, 0, 800);
  assert.equal(first.player.x, first.worker.x); assert.equal(second.player.x, second.worker.x);
  const player: number[] = [], worker: number[] = [];
  for (const s of [first, second]) {
    slide(s);
    for (let i = 0; i < 240; i++) stepFight(s, idleInput(), dt);
    player.push(s.player.x); worker.push(s.worker.x);
  }
  assert.equal(player.length, 2);
  assert.equal(player[0], player[1]); assert.equal(worker[0], worker[1]);
  assert.equal(order(first), -1); assert.equal(order(second), -1);
  assert.equal(first.hits, 1); assert.ok(Math.abs(distance(first) - 200) < .001);
  const away = arena(-1, 0, 800); slide(away);
  for (let i = 0; i < 240; i++) stepFight(away, idleInput(), dt);
  assert.ok(Math.abs(away.player.x - 510) < .001); assert.ok(Math.abs(away.worker.x - 870) < .001);
  assert.equal(order(away), 1); assert.equal(away.hits, 0); assert.equal(away.transfer, null);
});

test('block, guard break, whiff and an interrupted slide never swap sides', () => {
  const guarded = arena(); guarded.training.enabled = true; guarded.training.dummy = 'guard';
  slide(guarded);
  const guardEvents = advance(guarded, 1.5);
  assert.equal(guarded.worker.hp, guarded.worker.maxHp); assert.equal(guarded.transfer, null); assert.equal(order(guarded), 1);
  assert.equal(guardEvents.some(event => event.type === 'block'), true);
  const broken = arena(); broken.training.enabled = true; broken.training.dummy = 'guard'; broken.worker.guard = 5;
  slide(broken);
  const breakEvents = advance(broken, 1.5);
  assert.equal(broken.worker.hp, broken.worker.maxHp); assert.equal(broken.transfer, null); assert.equal(order(broken), 1);
  assert.equal(breakEvents.some(event => event.type === 'break'), true);
  const whiff = arena(1, 700); slide(whiff); advance(whiff, 1.5);
  assert.equal(whiff.worker.hp, whiff.worker.maxHp); assert.equal(whiff.transfer, null); assert.equal(order(whiff), 1);
  const interrupted = arena(); slide(interrupted);
  interrupted.worker.action = { kind: 'overhead', time: moves.overhead.windup - .01, connected: false };
  advance(interrupted, dt); advance(interrupted, 1.5);
  assert.equal(interrupted.player.action, null); assert.equal(interrupted.transfer, null);
  assert.equal(interrupted.worker.hp, interrupted.worker.maxHp); assert.equal(order(interrupted), 1);
});

test('the thrown worker cannot be hit before landing and a grounded attack ignores the downed body', () => {
  const s = arena(); slide(s);
  const contact = until(s, () => s.transfer !== null);
  assert.equal(contact, true);
  assert.ok(s.worker.invulnerable > 0);
  let hits = 0;
  while (s.transfer) { stepFight(s, idleInput(), dt); hits += s.events.filter(event => event.type === 'hit').length; }
  assert.equal(hits, 0); assert.equal(s.hits, 1); assert.equal(s.worker.hp, s.worker.maxHp - moves.heelSlide.damage);
  assert.equal(s.worker.reaction, 'down');
  s.player.x = 600; s.player.facing = 1;
  s.player.action = { kind: 'crouchKick', time: .1, connected: false };
  const before = s.worker.hp;
  advance(s, .05);
  assert.equal(s.worker.hp, before); assert.equal(s.hits, 1);
  const overlap = fighterGeometry(s.worker, true).hurt.some((box) => box.left < 760 && box.right > 545);
  assert.equal(overlap, true, 'the attack really overlaps the lying hurt box');
});

test('pause, hitstop and restart freeze or clear the throw; training copies replay it', () => {
  const stopped = arena(); slide(stopped);
  until(stopped, () => stopped.transfer !== null && stopped.transfer.time > .05);
  pauseFight(stopped);
  const frozen = JSON.stringify({ transfer: stopped.transfer, player: stopped.player, worker: stopped.worker });
  advance(stopped, .5);
  assert.equal(JSON.stringify({ transfer: stopped.transfer, player: stopped.player, worker: stopped.worker }), frozen);
  resumeFight(stopped); advance(stopped, .3);
  assert.ok((stopped.transfer?.time ?? 0) > .3 || stopped.transfer === null);
  const fresh = createFight(); assert.equal(fresh.transfer, null); assert.equal(fresh.player.x, 430);

  const hitstop = arena(); slide(hitstop);
  until(hitstop, () => hitstop.transfer !== null);
  assert.ok(hitstop.hitstop > 0); assert.equal(hitstop.transfer?.time, 0);
  advance(hitstop, .05); assert.equal(hitstop.transfer?.time, 0);
  advance(hitstop, .15); assert.ok((hitstop.transfer?.time ?? 0) > 0);

  const s = arena(); s.training.enabled = true; slide(s);
  until(s, () => (s.transfer?.time ?? 0) > .1);
  const saved = copyTraining(s);
  assert.deepEqual(saved.transfer, s.transfer);
  assert.equal(saved.held.right, false); assert.equal(saved.comboQueue.length, 0); assert.equal(saved.buffered, null);
  advance(s, 1.5); advance(saved, 1.5);
  assert.equal(s.transfer, null); assert.equal(saved.transfer, null);
  assert.equal(s.player.x, saved.player.x); assert.equal(s.worker.x, saved.worker.x);
  assert.equal(s.worker.y, saved.worker.y); assert.equal(s.worker.hp, saved.worker.hp);
  assert.equal(s.hits, saved.hits); assert.equal(saved.hits, 1);
});

test('a fatal throw plays the full flight before the KO and wins with the sides swapped', () => {
  const s = arena(); s.worker.hp = moves.heelSlide.damage - 1; slide(s);
  assert.equal(until(s, () => s.phase === 'ending'), true);
  assert.notEqual(s.transfer, null); assert.equal(s.ending?.stage, 'fall');
  advance(s, .25);
  assert.ok(s.worker.y > 100); assert.notEqual(s.transfer, null);
  assert.equal(s.ending?.stage, 'fall', 'the fall stage waits for the landing');
  advance(s, 3);
  assert.equal(s.phase, 'win'); assert.equal(s.worker.hp, 0); assert.equal(s.worker.y, 0);
  assert.equal(s.transfer, null); assert.equal(s.hits, 1);
  assert.equal(order(s), -1); assert.ok(Math.abs(distance(s) - 200) < .001);
});

test('a held direction across the turn is rebased and a stale half cannot complete a command', () => {
  const state = commandState();
  observeDirections(state, screen({ forward: true }, 1), 1, 0); observeDirections(state, screen({ forward: true }, 1), 1, .05);
  assert.equal(kickCommand(state, screen({ forward: true }, 1), 1, .06), 'leadKick');
  observeDirections(state, screen({ forward: true }, 1), -1, .07);
  observeDirections(state, screen({ forward: true }, 1), -1, .08);
  assert.equal(kickCommand(state, screen({ forward: true }, -1), -1, .09), 'leadKick');
  observeDirections(state, idleInput(), -1, .1);
  observeDirections(state, screen({ forward: true }, -1), -1, .12);
  assert.equal(kickCommand(state, screen({ forward: true }, -1), -1, .13), 'leadKick');
  const now = tap(state, 'back', -1, .2);
  observeDirections(state, screen({ forward: true }, -1), -1, now);
  assert.equal(kickCommand(state, screen({ forward: true }, -1), -1, now + .01), 'heelSlide');

  const double = commandState();
  observeDirections(double, screen({ forward: true }, 1), 1, 0); observeDirections(double, screen({ forward: true }, 1), 1, .05);
  observeDirections(double, screen({ forward: true }, 1), -1, .1); observeDirections(double, idleInput(), -1, .12);
  observeDirections(double, screen({ forward: true }, -1), -1, .15);
  assert.equal(kickCommand(double, screen({ forward: true }, -1), -1, .16), 'leadKick');

  const s = arena(1); slide(s);
  assert.equal(until(s, () => s.transfer === null && s.player.action === null, 400, { right: true }), true);
  assert.equal(s.player.facing, -1);
  for (let i = 0; i < 4; i++) stepFight(s, idleInput(), dt);
  stepFight(s, { ...idleInput(), left: true, leadKick: true }, dt);
  assert.equal(s.player.action?.kind, 'leadKick');
  advance(s, .8);
  for (let i = 0; i < 4; i++) stepFight(s, idleInput(), dt);
  for (let i = 0; i < 4; i++) stepFight(s, { ...idleInput(), right: true }, dt);
  for (let i = 0; i < 4; i++) stepFight(s, idleInput(), dt);
  stepFight(s, { ...idleInput(), left: true, leadKick: true }, dt);
  assert.equal(s.player.action?.kind, 'heelSlide');

  const app = arena(1); slide(app);
  for (let i = 0; i < 400 && (app.transfer || app.player.action); i++) stepFight(app, { ...idleInput(), events: [] }, dt);
  assert.equal(app.player.facing, -1);
  for (let i = 0; i < 4; i++) stepFight(app, { ...idleInput(), events: [] }, dt);
  assert.equal(app.commands.facing, -1);
  const events = (frame: Input, press = false): Input['events'] => press
    ? [{ type: 'directions', frame: directionFrame(frame) }, { type: 'press', button: 'leadKick' as const }]
    : [{ type: 'directions', frame: directionFrame(frame) }];
  stepFight(app, { ...idleInput(), events: events({ ...idleInput(), right: true }) }, dt);
  stepFight(app, { ...idleInput(), events: events(idleInput()) }, dt);
  stepFight(app, { ...idleInput(), events: events({ ...idleInput(), left: true }) }, dt);
  stepFight(app, { ...idleInput(), events: events(idleInput(), true) }, dt);
  assert.equal(app.player.action?.kind, 'heelSlide');
});

test('commands of every group keep the same relative meaning after the swap', () => {
  const cases: { taps: ('forward' | 'back')[]; hold?: Relative; button: Button; expected: string }[] = [
    { taps: ['back', 'forward'], button: 'leadKick', expected: 'heelSlide' },
    { taps: ['forward', 'forward'], button: 'leadKick', expected: 'doublePiston' },
    { taps: ['back', 'forward'], button: 'light', expected: 'counter' },
    { taps: ['forward', 'forward'], button: 'light', expected: 'ram' },
    { taps: ['forward', 'forward'], button: 'heavy', expected: 'long' },
    { taps: [], hold: { forward: true }, button: 'heavy', expected: 'heavy' },
    { taps: [], hold: { back: true }, button: 'heavy', expected: 'backfist' },
    { taps: [], hold: { down: true }, button: 'heavy', expected: 'upper' },
    { taps: [], hold: { up: true }, button: 'heavy', expected: 'overhand' },
    { taps: [], hold: { down: true }, button: 'light', expected: 'low' },
    { taps: [], hold: { up: true }, button: 'light', expected: 'rising' },
    { taps: [], hold: { down: true, back: true }, button: 'leadKick', expected: 'crouchSweep' },
    { taps: [], hold: { down: true, forward: true }, button: 'leadKick', expected: 'crouchKick' },
    { taps: [], hold: { down: true }, button: 'leadKick', expected: 'crouchKick' },
    { taps: [], button: 'leadKick', expected: 'leadKick' },
    { taps: [], button: 'rearKick', expected: 'rearKick' },
  ];
  for (const item of cases) {
    const results: string[] = [];
    for (const facing of [1, -1] as const) {
      const state = commandState();
      let now = 0;
      observeDirections(state, idleInput(), facing, now); now += .1;
      for (const direction of item.taps) now = tap(state, direction, facing, now) + .01;
      const input = screen(item.hold ?? {}, facing);
      results.push(command(state, item.button, input, facing, now + .01));
    }
    assert.equal(results[0], item.expected);
    assert.equal(results[1], item.expected);
  }
  const sweep = arena(); stepFight(sweep, { ...idleInput(), down: true, left: true, leadKick: true }, dt);
  assert.equal(sweep.player.action?.kind, 'crouchSweep');
  advance(sweep, 1.5);
  assert.equal(sweep.transfer, null); assert.equal(sweep.hits, 1); assert.equal(order(sweep), 1);
  const upper = arena(); const x = upper.player.x;
  stepFight(upper, { ...idleInput(), down: true, heavy: true }, dt);
  assert.equal(upper.player.action?.kind, 'upper'); advance(upper, .6);
  assert.equal(upper.player.x, x);
});
