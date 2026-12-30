import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { idleFightInput } from '../src/fight/control-input.ts';
import { hasAiProfile, humanProfile } from '../src/fight/character.ts';
import { commandState } from '../src/fight/commands.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, type FighterDescriptor } from '../src/fight/fighters.ts';
import { dummyRecipeSupported } from '../src/fight/dummy-recipe.ts';
import {
  FreePracticeTrainer, freePracticeBoundary, prepareFreePractice,
} from '../src/fight/free-practice.ts';
import { FightSession, idleInput, sessionOf, stepFight, type Fight, type Input } from '../src/fight/model.ts';
import { createFightState } from '../src/fight/state.ts';
import { workerAttacks } from '../src/fight/moves.ts';
import { FREE_PRACTICE_GAP, FREE_PRACTICE_MARK_X, stageFreePracticeMarks } from '../src/fight/training-controls.ts';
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

test('the CPU dummy accepts every registered fighter: a named policy plays, the neutral default stays idle', () => {
  assert.equal(hasAiProfile('worker'), true);
  assert.equal(hasAiProfile('officer'), true);
  assert.equal(hasAiProfile('boxer'), false);
  // The policy-less Boxer dummy stages through the generic neutral policy:
  // the seat never acts, so no AI decision ever runs there (#513).
  for (const { player } of matchups) {
    const neutral = free(player, 'boxer', 'cpu');
    assert.equal(neutral.fight.training.dummy, 'cpu');
    assert.equal(neutral.fight.match.p2, 'boxer');
    advance(neutral, 1);
    assert.equal(neutral.fight.aiTurn, 0, 'the neutral dummy runs no decisions');
    assert.equal(neutral.fight.worker.action, null, 'the neutral dummy starts no action');
    assert.equal(neutral.fight.worker.blocking, false);
    assert.equal(neutral.fight.worker.x, FREE_PRACTICE_MARK_X + FREE_PRACTICE_GAP, 'the neutral dummy never walks');
    sessionOf(neutral.fight).dispose();
  }
  // A refused mode change no longer exists: the live session accepts cpu too.
  const f = free('boxer', 'boxer');
  sessionOf(f.fight).training.setDummy('cpu');
  assert.equal(f.fight.training.dummy, 'cpu', 'the cpu mode applies for every registered fighter');
  sessionOf(f.fight).dispose();
  // The worker dummy keeps the honest AI: the brain really decides there.
  const ai = free('boxer', 'worker', 'cpu');
  assert.equal(until(ai, x => x.fight.aiTurn > 0, {}, 3000), true, 'the worker dummy runs its own brain');
  sessionOf(ai.fight).dispose();
  // The Officer dummy plays its own campaign policy: the seat really walks.
  const officer = free('boxer', 'officer', 'cpu');
  officer.fight.player.x = FREE_PRACTICE_MARK_X - 400; // far beyond the approach band
  const start = officer.fight.worker.x;
  assert.equal(until(officer, x => Math.abs(x.fight.worker.x - start) > 40, {}, 3000), true,
    'the officer dummy closes the gap under its own policy');
  sessionOf(officer.fight).dispose();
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

test('the Officer trains in every practice role: walking trainee, quiet and CPU dummy', () => {
  // Trainee: the Officer walks by his own contract, never attacks and receives a real hit.
  const t = free('officer', 'worker', 'idle');
  t.fight.worker.x += 600; // keep the dummy far: pure walk displacement
  const x0 = t.fight.player.x;
  advance(t, .6, { right: true });
  assert.ok(t.fight.player.x - x0 > 60, 'the officer trainee really walks');
  sessionOf(t.fight).dispose();
  // Trainee takes a real attack from a CPU worker dummy.
  const hit = free('officer', 'worker', 'cpu');
  const hp0 = hit.fight.player.hp;
  assert.equal(until(hit, x => x.fight.player.hp < hp0, {}, 4000), true, 'the CPU dummy reaches and hits the officer');
  sessionOf(hit.fight).dispose();
  // Idle dummy: the Officer stays quiet and eats the jab.
  const q = free('boxer', 'officer', 'idle');
  walkIntoRange(q);
  const officerHp = q.fight.worker.hp;
  assert.equal(until(q, x => x.fight.events.some(e => e.type === 'hit' && e.target === 'worker'), { light: true }, 600), true);
  assert.ok(q.fight.worker.hp < officerHp, 'the officer dummy takes the real hit');
  advance(q, 1.5);
  assert.equal(q.fight.worker.action, null, 'the officer dummy starts no action');
  assert.equal(q.fight.worker.blocking, false);
  sessionOf(q.fight).dispose();
  // Guard recipe: the Officer dummy now owns the approved guards and holds his
  // own guard, so the jab is defended instead of landing (#599).
  const g = free('boxer', 'officer', 'guard');
  walkIntoRange(g);
  assert.equal(until(g, x => x.fight.events.some(e => e.type === 'block' && e.target === 'worker'), { light: true }, 600), true,
    'the supported guard recipe holds the seat\'s own guard, so the jab is defended');
  assert.equal(g.fight.worker.blocking, true, 'the officer dummy holds the block he declares');
  assert.equal(g.fight.worker.action, null, 'the dummy recipe starts no action');
  assert.equal(g.fight.training.dummy, 'guard');
  sessionOf(g.fight).dispose();
});

test('the released Animator trains in every practice role: swiping trainee, guarded and CPU dummy (#858)', () => {
  // Trainee: the Animator walks by its declared vitals and answers the Heavy
  // button with its own registered claw swipe.
  const t = free('animator', 'worker', 'idle');
  walkIntoRange(t);
  step(t, { heavy: true });
  assert.equal(t.fight.player.action?.kind, 'animatorLightLeft', 'the Animator trainee starts its own swipe');
  assert.equal(t.fight.player.maxHp, combatData.fighters.worker.hp, 'the trainee keeps the combat vitals');
  sessionOf(t.fight).dispose();
  // CPU dummy: the named policy opens its standing band on its own cadence.
  const ai = free('boxer', 'animator', 'cpu');
  assert.equal(dummyRecipeSupported('cpu', 'animator'), true, 'the named policy backs the cpu recipe');
  assert.equal(until(ai, x => x.fight.worker.action !== null, {}, 6000), true, 'the Animator dummy plays its own policy');
  assert.ok(fighterAttackGrants('animator').includes(ai.fight.worker.action?.kind as never),
    'the policy starts only its registered kit');
  sessionOf(ai.fight).dispose();
  // Guard recipe: the declared block grant holds the guard against a jab.
  const g = free('boxer', 'animator', 'guard');
  assert.equal(dummyRecipeSupported('guard', 'animator'), true);
  walkIntoRange(g);
  assert.equal(until(g, x => x.fight.events.some(e => e.type === 'block' && e.target === 'worker'), { light: true }, 600), true,
    'the supported guard recipe holds the Animator\'s own standing guard');
  assert.equal(g.fight.worker.blocking, true);
  assert.equal(g.fight.worker.hp, g.fight.worker.maxHp, 'a guarded jab never costs health');
  sessionOf(g.fight).dispose();
});

test('the released Slider trains in every practice role: jabbing trainee, guarded and CPU dummy (#943)', () => {
  const t = free('slider', 'worker', 'idle');
  walkIntoRange(t);
  step(t, { light: true });
  assert.ok(t.fight.player.action?.kind === 'sliderJabLeft' || t.fight.player.action?.kind === 'sliderJabRight',
    'the Slider trainee starts its own jab');
  assert.equal(t.fight.player.maxHp, combatData.fighters.contender.hp, 'the trainee keeps the declared fighter vitals');
  sessionOf(t.fight).dispose();
  const ai = free('boxer', 'slider', 'cpu');
  assert.equal(dummyRecipeSupported('cpu', 'slider'), true, 'the named policy backs the cpu recipe');
  assert.equal(until(ai, x => x.fight.worker.action !== null, {}, 6000), true, 'the Slider dummy plays its own policy');
  assert.ok(fighterAttackGrants('slider').includes(ai.fight.worker.action?.kind as never),
    'the policy starts only its registered kit');
  sessionOf(ai.fight).dispose();
  const g = free('boxer', 'slider', 'guard');
  assert.equal(dummyRecipeSupported('guard', 'slider'), true);
  walkIntoRange(g);
  assert.equal(until(g, x => x.fight.events.some(e => e.type === 'block' && e.target === 'worker'), { light: true }, 600), true,
    'the supported guard recipe holds the Slider\'s own standing guard');
  assert.equal(g.fight.worker.blocking, true);
  assert.equal(g.fight.worker.hp, g.fight.worker.maxHp, 'a guarded jab never costs health');
  sessionOf(g.fight).dispose();
});

test('the released Angelika trains in every practice role: slapping trainee, guarded and CPU dummy (#1090)', () => {
  const t = free('angelika', 'worker', 'idle');
  walkIntoRange(t);
  // The real host input contract delivers the press event; the legacy DTO
  // `light` flag collapses a shared alternation command to the old 'jab' name.
  sessionOf(t.fight).stepFrame({ ...idleFightInput(), events: [{ type: 'press', button: 'light' }] });
  assert.equal(t.fight.player.action?.kind, 'angelikaNearPalm', 'the Angelika trainee starts her own near-hand slap');
  assert.equal(t.fight.player.maxHp, combatData.fighters.contender.hp, 'the trainee keeps the declared fighter vitals');
  sessionOf(t.fight).dispose();
  const ai = free('boxer', 'angelika', 'cpu');
  assert.equal(dummyRecipeSupported('cpu', 'angelika'), true, 'the named policy backs the cpu recipe');
  assert.equal(until(ai, x => x.fight.worker.action !== null, {}, 6000), true, 'the Angelika dummy plays its own policy');
  assert.ok(fighterAttackGrants('angelika').includes(ai.fight.worker.action?.kind as never),
    'the policy starts only its registered kit');
  sessionOf(ai.fight).dispose();
  const g = free('boxer', 'angelika', 'guard');
  assert.equal(dummyRecipeSupported('guard', 'angelika'), true);
  walkIntoRange(g);
  assert.equal(until(g, x => x.fight.events.some(e => e.type === 'block' && e.target === 'worker'), { leadKick: true }, 600), true,
    'the supported guard recipe holds the Angelika\'s own standing guard');
  assert.equal(g.fight.worker.blocking, true);
  assert.equal(g.fight.worker.hp, g.fight.worker.maxHp, 'a guarded jab never costs health');
  sessionOf(g.fight).dispose();
});

test('the released Grandma trains in every practice role: palm trainee, guarded and CPU dummy (#1020)', () => {
  const t = free('grandma', 'worker', 'idle');
  walkIntoRange(t);
  sessionOf(t.fight).stepFrame({ ...idleFightInput(), events: [{ type: 'press', button: 'light' }] });
  assert.equal(t.fight.player.action?.kind, 'grandmaNearPalm', 'the Grandma trainee starts her own near-hand palm');
  assert.equal(t.fight.player.maxHp, combatData.fighters.contender.hp, 'the trainee keeps the declared fighter vitals');
  sessionOf(t.fight).dispose();
  const ai = free('boxer', 'grandma', 'cpu');
  assert.equal(dummyRecipeSupported('cpu', 'grandma'), true, 'the named policy backs the cpu recipe');
  assert.equal(until(ai, x => x.fight.worker.action !== null, {}, 6000), true, 'the Grandma dummy plays its own policy');
  assert.ok(fighterAttackGrants('grandma').includes(ai.fight.worker.action?.kind as never),
    'the policy starts only its registered kit');
  sessionOf(ai.fight).dispose();
  const g = free('boxer', 'grandma', 'guard');
  assert.equal(dummyRecipeSupported('guard', 'grandma'), true);
  walkIntoRange(g);
  assert.equal(until(g, x => x.fight.events.some(e => e.type === 'block' && e.target === 'worker'), { leadKick: true }, 600), true,
    'the supported guard recipe holds Grandma\'s own standing guard');
  assert.equal(g.fight.worker.blocking, true);
  assert.equal(g.fight.worker.hp, g.fight.worker.maxHp, 'a guarded kick never costs health');
  sessionOf(g.fight).dispose();
});

test('the released Bandit trains in every practice role: straight trainee, guarded and CPU dummy (#1042)', () => {
  const t = free('bandit', 'worker', 'idle');
  walkIntoRange(t);
  // The real host input contract delivers the press event; the legacy DTO
  // `light` flag collapses a shared alternation command to the old 'jab' name.
  sessionOf(t.fight).stepFrame({ ...idleFightInput(), events: [{ type: 'press', button: 'light' }] });
  assert.equal(t.fight.player.action?.kind, 'banditNearStraight', 'the Bandit trainee starts the near-hand straight');
  assert.equal(t.fight.player.maxHp, combatData.fighters.worker.hp, 'the trainee keeps the declared fighter vitals');
  sessionOf(t.fight).dispose();
  const ai = free('boxer', 'bandit', 'cpu');
  assert.equal(dummyRecipeSupported('cpu', 'bandit'), true, 'the named policy backs the cpu recipe');
  assert.equal(until(ai, x => x.fight.worker.action !== null, {}, 6000), true, 'the Bandit dummy plays its own policy');
  assert.ok(fighterAttackGrants('bandit').includes(ai.fight.worker.action?.kind as never),
    'the policy starts only its registered kit');
  sessionOf(ai.fight).dispose();
  const g = free('boxer', 'bandit', 'guard');
  assert.equal(dummyRecipeSupported('guard', 'bandit'), true);
  walkIntoRange(g);
  assert.equal(until(g, x => x.fight.events.some(e => e.type === 'block' && e.target === 'worker'), { leadKick: true }, 600), true,
    'the supported guard recipe holds the Bandit\'s own standing guard');
  assert.equal(g.fight.worker.blocking, true);
  assert.equal(g.fight.worker.hp, g.fight.worker.maxHp, 'a guarded strike never costs health');
  sessionOf(g.fight).dispose();
});

test('a registered fighter without a bespoke AI still holds the supported dummy recipes', () => {
  // A test registry: a shield-bearer with block and crouch but no named policy —
  // the guard and after-hit recipes must work exactly as for the Boxer dummy.
  const shieldBearer: FighterDescriptor = {
    ...FIGHTERS.descriptor('boxer'),
    id: 'shieldBearer',
    grants: ['walk', 'crouch', 'block'],
    policy: undefined,
    roster: false,
    name: { key: 'boxer' },
    portrait: 'art/fight/boxer-0.webp',
  };
  const fighters = defineFighterRegistry([shieldBearer, FIGHTERS.descriptor('boxer'), FIGHTERS.descriptor('worker')]);
  const stagedState = createFightState('street', true, {
    p1: 'boxer', p2: 'shieldBearer', controllers: { p1: 'human', p2: 'ai' },
  }, fighters);
  new FightSession('street', true, stagedState, undefined, undefined, fighters);
  stagedState.phase = 'fighting'; stagedState.resume = 'fighting'; stagedState.countdown = 0; stagedState.time = 0;
  stagedState.training.dummy = 'guard'; stagedState.training.firstHit = false; stagedState.training.gap = false;
  stageFreePracticeMarks(stagedState, false);
  const f = { fight: stagedState, trainer: new FreePracticeTrainer() };
  walkIntoRange(f);
  assert.equal(until(f, x => x.fight.events.some(e => e.type === 'block' && e.target === 'worker'), { light: true }, 600), true,
    'the neutral-policy dummy holds the guard recipe behind its own declaration');
  assert.equal(f.fight.worker.hp, f.fight.worker.maxHp, 'a blocked jab never costs hp');
  sessionOf(f.fight).dispose();
});
