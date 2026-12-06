import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { hasAiProfile, humanProfile } from '../src/fight/character.ts';
import { commandState } from '../src/fight/commands.ts';
import {
  FreePracticeTrainer, freePracticeBoundary, prepareFreePractice,
} from '../src/fight/free-practice.ts';
import { idleInput, sessionOf, stepFight, type Fight, type Input } from '../src/fight/model.ts';
import { workerAttacks } from '../src/fight/moves.ts';
import { FREE_PRACTICE_GAP, FREE_PRACTICE_MARK_X } from '../src/fight/training-controls.ts';
import type { CharacterId } from '../src/fight/types.ts';

const dt = 1 / 120;
const matchups = [
  { player: 'boxer', dummy: 'boxer' },
  { player: 'boxer', dummy: 'worker' },
  { player: 'worker', dummy: 'boxer' },
  { player: 'worker', dummy: 'worker' },
] as const;

interface Free { fight: Fight; trainer: FreePracticeTrainer }
function free(player: CharacterId, dummy: CharacterId, mode: Fight['training']['dummy'] = 'idle'): Free {
  const fight = prepareFreePractice({ player, dummy }, mode);
  return { fight, trainer: new FreePracticeTrainer() };
}
function step(f: Free, input: Partial<Input> = {}): void {
  const session = sessionOf(f.fight);
  stepFight(f.fight, { ...idleInput(), ...input }, dt);
  f.trainer.afterStep({ state: f.fight, training: session.training });
}
function advance(f: Free, seconds: number, input: Partial<Input> = {}): void {
  for (let i = 0; i < Math.round(seconds / dt); i++) step(f, input);
}
/** Steps until the predicate holds or the bounded budget runs out; reports success. */
function until(f: Free, done: (f: Free) => boolean, input: Partial<Input> = {}, limit = 2000): boolean {
  for (let i = 0; i < limit && !done(f); i++) step(f, input);
  return done(f);
}
const heldForward = (f: Free): Partial<Input> => f.fight.player.facing === 1 ? { right: true } : { left: true };
const walkIntoRange = (f: Free): void => { advance(f, .8, heldForward(f)); advance(f, .1); };

test('every composition stages a live free session with per-character vitals and no round limit', () => {
  for (const { player, dummy } of matchups) {
    const f = free(player, dummy);
    const s = f.fight;
    assert.deepEqual(s.match, { p1: player, p2: dummy, controllers: { p1: 'human', p2: 'ai' } });
    assert.equal(s.phase, 'fighting'); assert.equal(s.countdown, 0);
    assert.equal(s.training.enabled, true); assert.equal(s.training.dummy, 'idle');
    assert.equal(s.player.maxHp, combatData.fighters[player === 'boxer' ? 'player' : 'worker'].hp);
    assert.equal(s.worker.maxHp, combatData.fighters[dummy === 'boxer' ? 'player' : 'worker'].hp);
    assert.equal(s.worker.x - s.player.x, FREE_PRACTICE_GAP);
    assert.equal(s.player.x, FREE_PRACTICE_MARK_X);
    assert.equal(s.player.facing, 1); assert.equal(s.worker.facing, -1);
    // The seat never decides the character: each place follows its own roster rules.
    assert.equal(s.getup.policy !== null, player === 'boxer');
    assert.equal(s.p2.getup.policy !== null, dummy === 'boxer');
    advance(f, 1.2);
    assert.equal(s.phase, 'fighting', 'free practice has no round clock');
    assert.equal(s.ending, null);
    assert.equal(s.remaining, combatData.round.seconds, 'the round clock stays frozen');
    assert.equal(s.player.hp, s.player.maxHp); assert.equal(s.worker.hp, s.worker.maxHp);
    sessionOf(s).dispose();
  }
});

test('each controlled profile answers with its own moves against both dummy characters', () => {
  const cases = [
    { input: { light: true }, worker: 'poke', boxer: 'jab' },
    { input: { heavy: true }, worker: 'shove', boxer: 'heavy' },
    { input: { leadKick: true }, worker: 'sweep', boxer: 'leadKick' },
    { input: { rearKick: true }, worker: 'overhead', boxer: 'rearKick' },
  ] as const;
  for (const { player, dummy } of matchups) {
    for (const press of cases) {
      const f = free(player, dummy);
      walkIntoRange(f);
      step(f, press.input);
      const kind = f.fight.player.action?.kind;
      const expected = player === 'worker' ? press.worker : press.boxer;
      assert.equal(kind, expected, `${player} vs ${dummy}: ${JSON.stringify(press.input)} → ${kind}`);
      if (player === 'worker') assert.ok(workerAttacks.includes(kind!), 'the worker never resolves a foreign kind');
      else assert.ok(!workerAttacks.includes(kind!), 'the boxer never resolves a foreign kind');
      sessionOf(f.fight).dispose();
    }
  }
});

test('both human profiles move, jump, dodge and block by their own contract', () => {
  // The worker walks at its catalog speed and refuses jump/dodge without a hidden action.
  const w = free('worker', 'boxer');
  w.fight.worker.x += 600; // keep the dummy far: pure walk displacement, no separation drag
  const x0 = w.fight.player.x;
  advance(w, .5, { right: true });
  assert.ok(w.fight.player.x - x0 > humanProfile('worker').walkSpeed * .5 * .8, 'the worker really walks');
  step(w, { jump: true, dodge: true });
  advance(w, .2);
  assert.equal(w.fight.player.y, 0); assert.equal(w.fight.player.dodge, 0);
  assert.equal(w.fight.player.action, null);
  sessionOf(w.fight).dispose();
  // The boxer keeps jump and dodge in the same seat path.
  const b = free('boxer', 'worker');
  step(b, { jump: true });
  assert.ok(b.fight.player.y > 0, 'the boxer seat jumps');
  until(b, f => f.fight.player.y === 0);
  step(b, { dodge: true });
  assert.ok(b.fight.player.dodge > 0, 'the boxer seat dodges');
  sessionOf(b.fight).dispose();
  // Holding block guards the human seat against the AI worker's melee answers:
  // the first melee contact the blocker takes is a guard, never a clean hit.
  // The blocker never moves; the AI approaches on its own.
  const g = free('boxer', 'worker', 'cpu');
  let firstContact: string | undefined;
  const sawBlock = (f: Free): boolean => {
    for (const e of f.fight.events) {
      if (e.target !== 'player') continue;
      if (e.type === 'block') firstContact ??= 'block';
      if (e.type === 'hit') firstContact ??= 'hit';
    }
    return firstContact !== undefined;
  };
  assert.equal(until(g, sawBlock, { block: true }, 4000), true, 'the AI worker found the blocking boxer');
  assert.equal(firstContact, 'block', 'the held block guards the first melee contact');
  sessionOf(g.fight).dispose();
});

test('the dummy stands idle: it never blocks and never acts', () => {
  const f = free('boxer', 'worker', 'idle');
  walkIntoRange(f);
  assert.equal(until(f, x => x.fight.events.some(e => e.type === 'hit' && e.target === 'worker'), { light: true }, 600), true);
  advance(f, 2);
  assert.equal(f.fight.worker.blocking, false);
  assert.equal(f.fight.worker.action, null);
  assert.equal(f.fight.aiTurn, 0, 'the idle dummy runs no AI decisions');
  sessionOf(f.fight).dispose();
});

test('the always-blocking dummy keeps its hp behind the guard in any slot', () => {
  for (const { player, dummy } of matchups) {
    const f = free(player, dummy, 'guard');
    walkIntoRange(f);
    assert.equal(until(f, x => x.fight.events.some(e => e.type === 'block' && e.target === 'worker'), { light: true }, 600), true,
      `${player} vs dummy ${dummy}`);
    assert.equal(f.fight.worker.hp, f.fight.worker.maxHp, 'a blocked jab never costs hp');
    assert.ok(f.fight.worker.guard < 100, 'the guard bar pays for the block');
    sessionOf(f.fight).dispose();
  }
});

test('the after-hit dummy takes the first contact and blocks the follow-up once it can act', () => {
  // Stepped without the trainer: the mode semantics themselves, outside the
  // between-exchange restore that re-arms the first hit for the next exchange.
  const f = free('boxer', 'worker', 'after-hit');
  const raw = (input: Partial<Input> = {}): void => stepFight(f.fight, { ...idleInput(), ...input }, dt);
  for (let i = 0; i < 96; i++) raw({ right: true });
  raw({ light: true });
  let firstHit = false, recovered = false, blocked = false;
  for (let i = 0; i < 600 && !firstHit; i++) { raw(); firstHit = f.fight.training.firstHit; }
  for (let i = 0; i < 600 && !recovered; i++) {
    raw();
    recovered = f.fight.worker.stun <= 0 && !f.fight.worker.reaction;
  }
  const hpAfterFirst = f.fight.worker.hp;
  assert.equal(firstHit, true, 'the first hit lands');
  assert.equal(recovered, true, 'the dummy recovers from the first hit');
  assert.ok(hpAfterFirst < f.fight.worker.maxHp);
  for (let i = 0; i < 600 && !blocked; i++) {
    raw({ light: true });
    blocked = f.fight.events.some(e => e.type === 'block' && e.target === 'worker');
  }
  assert.equal(blocked, true, 'the raised guard meets the follow-up');
  assert.equal(f.fight.worker.hp, hpAfterFirst, 'the raised guard costs no hp');
  sessionOf(f.fight).dispose();
});

test('the AI mode exists only where a real AI profile exists', () => {
  assert.equal(hasAiProfile('worker'), true);
  assert.equal(hasAiProfile('boxer'), false);
  for (const { player } of matchups) {
    assert.throws(() => prepareFreePractice({ player, dummy: 'boxer' }, 'cpu'),
      /No AI profile for the dummy character "boxer"/, `boxer dummy + cpu must refuse (${player})`);
  }
  const f = free('boxer', 'boxer');
  assert.throws(() => sessionOf(f.fight).training.setDummy('cpu'), /No AI profile for the dummy character "boxer"/);
  assert.equal(f.fight.training.dummy, 'idle', 'a refused mode change leaves the session unchanged');
  sessionOf(f.fight).dispose();
  // The worker dummy keeps the honest AI: the brain really decides there.
  const ai = free('boxer', 'worker', 'cpu');
  assert.equal(until(ai, x => x.fight.aiTurn > 0, {}, 3000), true, 'the worker dummy runs its own brain');
  sessionOf(ai.fight).dispose();
});

test('spent vitals come back only between completed exchanges, never mid-stun or mid-flight', () => {
  const f = free('boxer', 'worker', 'idle');
  f.fight.worker.hp -= 12; f.fight.player.guard = 40; f.fight.worker.stun = .4;
  advance(f, .1);
  assert.ok(freePracticeBoundary(f.fight) === false, 'a live stun tail is not a boundary');
  assert.ok(f.fight.worker.hp < f.fight.worker.maxHp, 'hp stays spent mid-stun');
  assert.ok(f.fight.player.guard < 100, 'the guard stays chipped mid-stun');
  assert.equal(until(f, x => x.fight.worker.hp === x.fight.worker.maxHp, {}, 900), true);
  assert.equal(f.fight.player.guard, 100);
  sessionOf(f.fight).dispose();
  // A flying clod extends the unsafe window: the sky must be dead before the restore.
  const c = free('boxer', 'worker', 'idle');
  c.fight.worker.hp -= 5;
  c.fight.player.x = 300; // stand off: the clod must really fly before anything restores
  sessionOf(c.fight).training.launchDirtFlick('worker');
  assert.ok(c.fight.dirtFlick.pending.worker !== null, 'the launch opens the release window');
  assert.equal(until(c, x => x.fight.dirtFlick.active.length > 0, {}, 200), true, 'the clod really flies');
  advance(c, .05);
  assert.ok(c.fight.worker.hp < c.fight.worker.maxHp, 'nothing is restored while a clod flies');
  assert.equal(until(c, x => x.fight.worker.hp === x.fight.worker.maxHp, {}, 1500), true, 'the restore lands after the clod dies');
  sessionOf(c.fight).dispose();
});

test('a re-stage requested mid-combo waits for the boundary and then applies clean', () => {
  const f = free('boxer', 'worker', 'idle');
  walkIntoRange(f);
  step(f, { light: true });
  assert.equal(f.fight.player.action?.kind, 'jab');
  f.trainer.request(true);
  for (let i = 0; i < 400; i++) {
    step(f);
    if (f.trainer.swapped) break;
    assert.ok(freePracticeBoundary(f.fight) === false, 'the staging never applies before the boundary');
  }
  assert.equal(f.trainer.swapped, true);
  const s = f.fight;
  assert.equal(s.player.x, FREE_PRACTICE_MARK_X + FREE_PRACTICE_GAP, 'the controlled seat took the right mark');
  assert.equal(s.worker.x, FREE_PRACTICE_MARK_X);
  assert.equal(s.player.facing, -1); assert.equal(s.worker.facing, 1);
  assert.deepEqual(s.commands, commandState(), 'input tails die with the exchange');
  assert.deepEqual(s.p2.commands, commandState());
  assert.equal(s.buffered, null); assert.deepEqual(s.series, []);
  assert.equal(s.transfer, null); assert.equal(s.dirtFlick.active.length, 0);
  assert.equal(s.player.hp, s.player.maxHp); assert.equal(s.worker.hp, s.worker.maxHp);
  // The swapped arrangement is a working stance: the seated worker still answers and lands.
  walkIntoRange(f);
  assert.equal(until(f, x => x.fight.events.some(e => e.type === 'hit' && e.target === 'worker'), { light: true }, 600), true);
  sessionOf(f.fight).dispose();
});

test('a re-stage requested during a knockdown flight waits through transfer, down and getup', () => {
  const f = free('boxer', 'boxer', 'after-hit');
  walkIntoRange(f);
  step(f, { attackPressed: 'heelSlide' });
  assert.equal(until(f, x => x.fight.transfer !== null, {}, 600), true, 'the slide throws the dummy');
  f.trainer.request(true);
  assert.equal(until(f, x => x.trainer.swapped === true, {}, 4000), true,
    'the staging applies only after the throw, the lying body and the rise finish');
  const s = f.fight;
  assert.equal(s.transfer, null); assert.equal(s.p2.getup.state, null);
  assert.equal(s.player.x, FREE_PRACTICE_MARK_X + FREE_PRACTICE_GAP);
  assert.equal(s.worker.x, FREE_PRACTICE_MARK_X);
  sessionOf(f.fight).dispose();
});

test('a clod flight requested against a re-stage never cuts the projectile', () => {
  const f = free('worker', 'worker', 'idle');
  f.trainer.request(true);
  f.fight.player.x = 300; // stand off so the clod really flies before any staging
  sessionOf(f.fight).training.launchDirtFlick('worker');
  let clodSeen = false;
  assert.equal(until(f, x => {
    clodSeen ||= x.fight.dirtFlick.active.length > 0;
    return x.trainer.swapped;
  }, {}, 4000), true, 'the staging lands after the clod finishes');
  assert.equal(clodSeen, true, 'the clod really flew first');
  assert.equal(f.fight.dirtFlick.active.length, 0, 'the staging clears the sky');
  sessionOf(f.fight).dispose();
});

test('a downed boxer dummy rises on its own and reopens the boundary', () => {
  const f = free('worker', 'boxer', 'idle');
  walkIntoRange(f);
  step(f, { attackPressed: 'heelSlide' });
  assert.equal(until(f, x => x.fight.transfer !== null, {}, 600), true, 'the slide throws the boxer dummy');
  assert.equal(until(f, x => x.fight.p2.getup.state !== null, {}, 300), true, 'the boxer seat owns the getup policy');
  assert.equal(
    until(f, x => x.fight.worker.reaction === null && x.fight.p2.getup.state === null, {}, 2000), true,
    'the AI seat rises without any control path');
  sessionOf(f.fight).dispose();
});

test('a dummy mode switch re-arms the mode cleanly without touching the other seat', () => {
  const f = free('boxer', 'worker', 'idle');
  f.fight.training.firstHit = true;
  f.fight.worker.blocking = true;
  sessionOf(f.fight).training.setDummy('guard');
  assert.equal(f.fight.training.dummy, 'guard');
  assert.equal(f.fight.training.firstHit, false);
  assert.equal(f.fight.worker.blocking, false, 'the stale guard pose is cleared for re-evaluation');
  sessionOf(f.fight).dispose();
});

test('free sessions close cleanly', () => {
  const f = free('boxer', 'worker', 'guard');
  const session = sessionOf(f.fight);
  advance(f, .2);
  session.dispose();
  assert.throws(() => stepFight(f.fight, idleInput(), dt), /disposed/);
  assert.throws(() => session.training.setDummy('idle'), /disposed/);
});
