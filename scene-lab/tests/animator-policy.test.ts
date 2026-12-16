import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleFightInput } from '../src/fight/control-input.ts';
import { ANIMATOR_POLICY_ABILITIES, ANIMATOR_POLICY_PATHS } from '../src/fight/animator-brain.ts';
import { FIGHTERS, defineFighterRegistry, fighterAttackGrants, type FighterDescriptor, type FighterRegistry, type VoluntaryAbility } from '../src/fight/fighters.ts';
import { policyAbilities, policyPaths, seatCanScore } from '../src/fight/cpu-policy.ts';
import { policyRouteAudit } from '../src/fight/officer-routes.ts';
import { createPvPRound } from '../src/fight/pvp.ts';
import { createFightState, idleInput, opponentSeat, seatSlot } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import type { Fight, FightEvent, Fighter, MatchConfig, Seat } from '../src/fight/types.ts';

const dt = 1 / 120;
const SCORING = ['animatorLightLeft', 'animatorLightRight', 'animatorCrouchKick'] as const;
const WITNESS = {
  animatorLightLeft: { gap: 300, stance: 'stand', loss: 9 },
  animatorLightRight: { gap: 300, stance: 'stand', loss: 19 },
  animatorCrouchKick: { gap: 550, stance: 'crouch', loss: 13 },
} as const;

interface Fixture {
  state: Fight;
  session: FightSession;
  seat: Seat;
  animator: Fighter;
  target: Fighter;
}

/**
 * A close fight under the production Animator policy in the requested seat and
 * facing. The opponent is a human Boxer that receives only idle input; staging
 * puts the bodies wherever the case needs them.
 */
function animatorFight(seat: Seat, gap: number, animatorOnLeft = true, options: { difficulty?: 'warmup' | 'street'; registry?: FighterRegistry; id?: string } = {}): Fixture {
  const registry = options.registry ?? FIGHTERS;
  const id = options.id ?? 'animator';
  const match: MatchConfig = seat === 'p1'
    ? { p1: id, p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
    : { p1: 'boxer', p2: id, controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState(options.difficulty ?? 'street', false, match, registry);
  state.phase = 'fighting'; state.countdown = 0;
  const animator = state[seatSlot[seat]], target = state[seatSlot[opponentSeat(seat)]];
  animator.x = 800; target.x = animatorOnLeft ? 800 + gap : 800 - gap;
  animator.facing = animatorOnLeft ? 1 : -1; target.facing = animatorOnLeft ? -1 : 1;
  const session = new FightSession(options.difficulty ?? 'street', false, state, undefined, undefined, registry);
  return { state, session, seat, animator, target };
}

/** One fixed step of the human seat through its own command path; the CPU seat runs its policy. */
function stepFight(f: Fixture, boxer: ReturnType<typeof idleInput> = idleInput()): readonly FightEvent[] {
  f.session.step(boxer, dt);
  return [...(f.state.events as FightEvent[])];
}

/** One fixed step of a CPU seat p1 against a human seat p2, both seats through the round contract. */
function stepRoundIdle(f: Fixture): readonly FightEvent[] {
  f.session.stepRound({ p1: idleFightInput(), p2: idleFightInput() });
  return [...(f.state.events as FightEvent[])];
}

/** Re-assert the staged target stance through the target's own declared control. */
function stepStance(f: Fixture, stance: 'stand' | 'crouch'): readonly FightEvent[] {
  if (f.seat === 'p2') return stepFight(f, stance === 'crouch' ? { ...idleInput(), down: true } : idleInput());
  f.session.stepRound({
    p1: idleFightInput(),
    p2: { held: { left: false, right: false, down: stance === 'crouch', up: false, block: false }, events: [], jump: false, dodge: false },
  });
  return [...(f.state.events as FightEvent[])];
}

/** The first action the production policy starts, or null within the limit. */
function firstAction(f: Fixture, stance: 'stand' | 'crouch' = 'stand', limit = 900): string | null {
  for (let i = 0; i < limit; i++) {
    stepStance(f, stance);
    if (f.animator.action) return f.animator.action.kind;
  }
  return null;
}

/** Every action kind the policy starts, in order, until `count` distinct starts or the step budget ends. */
function startedKinds(f: Fixture, stance: 'stand' | 'crouch', count: number, limit = 1800): string[] {
  const kinds: string[] = [];
  let live: string | null = null;
  for (let i = 0; i < limit && kinds.length < count; i++) {
    stepStance(f, stance);
    const action = f.animator.action;
    if (!action) { live = null; continue; }
    if (action.kind !== live) { kinds.push(action.kind); live = action.kind; }
  }
  return kinds;
}

/**
 * The one CPU-route witness of a shipped action: it stages only legal
 * preconditions, enters a fresh fixed-step fight under the actual production
 * policy and observes that policy choose and start the named action and land
 * its contact. It refuses a state that already owns an action, so a
 * hand-staged start can never satisfy the witness.
 */
function witness(ability: (typeof SCORING)[number], seat: Seat, onLeft: boolean): { started: string | null; outcome: string | null; crouchEntered: boolean } {
  const scenario = WITNESS[ability];
  const actionOf = (f: Fixture): Fighter['action'] => f.animator.action;
  const f = animatorFight(seat, scenario.gap, onLeft);
  assert.equal(actionOf(f), null, 'a hand-staged start cannot satisfy the witness');
  assert.equal(f.state.actionSeq, 0, 'the witness stages no action');
  let started: string | null = null;
  let outcome: string | null = null;
  let crouchEntered = false;
  for (let i = 0; i < 1200 && outcome === null; i++) {
    const crouchedBefore = f.animator.crouch;
    stepStance(f, scenario.stance);
    if (f.animator.crouch && f.animator.action === null) crouchEntered = true;
    if (started === null && actionOf(f)?.kind === ability) {
      started = ability;
      if (ability === 'animatorCrouchKick') assert.equal(crouchedBefore, true, 'the crouching route traversed the held crouch first');
    }
    if (started !== null && actionOf(f)?.result) {
      outcome = actionOf(f)!.result!;
      assert.equal(f.target.maxHp - f.target.hp, scenario.loss,
        `${ability} resolves exactly its shipped damage in ${seat} ${onLeft ? 'left' : 'right'}`);
    }
  }
  assert.equal(started, ability, `${ability} is chosen and started by the production policy in ${seat} ${onLeft ? 'left' : 'right'}`);
  assert.equal(outcome, 'hit', `${ability} lands its contact in ${seat} ${onLeft ? 'left' : 'right'}`);
  f.session.dispose();
  return { started, outcome, crouchEntered };
}

test('every registered Animator scoring grant has a fixed-step production-policy witness in both seats and facings', () => {
  assert.deepEqual([...fighterAttackGrants('animator')], [...SCORING], 'the registered fighting repertoire owns exactly the three CPU-facing attacks');
  for (const ability of SCORING) {
    for (const seat of ['p1', 'p2'] as const) {
      for (const onLeft of [true, false]) {
        const result = witness(ability, seat, onLeft);
        assert.equal(result.started, ability);
        assert.equal(result.outcome, 'hit');
        if (ability === 'animatorCrouchKick') assert.equal(result.crouchEntered, true, 'the kick starts through the visible crouch entry');
      }
    }
  }
});

test('the policy closes distance from far and only then opens the alternating swipes', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      const f = animatorFight(seat, 900, onLeft);
      const startX = f.animator.x;
      // Out of range: no swing while the walk closes the band.
      for (let i = 0; i < 45; i++) {
        stepStance(f, 'stand');
        assert.equal(f.animator.action, null, 'out of range the CPU starts no action');
      }
      assert.ok(Math.abs(f.animator.x - startX) > 40, 'the CPU Animator closes the distance on the walk');
      assert.equal(firstAction(f), 'animatorLightLeft', 'the approach opens with the current hand');
      f.session.dispose();
    }
  }
});

test('a whiffed swipe deals nothing and the alternation continues with a fresh action', () => {
  const f = animatorFight('p2', 300);
  assert.equal(firstAction(f), 'animatorLightLeft');
  // The target steps out during the windup: the committed swipe whiffs.
  f.target.x += 100;
  let hit = false;
  let result: string | null = null;
  for (let i = 0; i < 120 && f.animator.action; i++) {
    const events = stepFight(f);
    hit ||= events.some(event => event.type === 'hit');
    result = f.animator.action?.result ?? result;
  }
  assert.equal(hit, false, 'the whiffed swipe deals no damage');
  assert.equal(f.target.hp, f.target.maxHp, 'the whiff costs no health');
  assert.notEqual(result, 'hit', 'the committed swipe resolved without a contact');
  for (let i = 0; i < 900; i++) {
    stepStance(f, 'stand');
    if (f.animator.action?.kind === 'animatorLightRight') break;
  }
  assert.equal(f.animator.action?.kind, 'animatorLightRight', 'the whiff does not loop the same hand');
  assert.equal(f.animator.action?.chain ?? -1, 0, 'a fresh swipe starts from chain zero');
  f.session.dispose();
});

test('the live low threat takes the crouching guard and the mid threat the standing one, in both seats', () => {
  const press = (f: Fixture, down: boolean): void => {
    if (f.seat === 'p2') f.session.step({ ...idleInput(), down, light: true }, dt);
    else f.session.stepRound({
      p1: idleFightInput(),
      p2: { held: { left: false, right: false, down, up: false, block: false }, events: [{ type: 'press', button: 'light' }], jump: false, dodge: false },
    });
  };
  for (const seat of ['p1', 'p2'] as const) {
    // Beyond the swipe reach the threat is the only answer: the Boxer's low
    // strike in its band takes the crouching guard and costs no health.
    const low = animatorFight(seat, 400);
    press(low, true);
    let lowGuarded = false;
    for (let i = 0; i < 90 && !lowGuarded; i++) {
      if (low.seat === 'p2') stepFight(low);
      else stepRoundIdle(low);
      lowGuarded = low.animator.blocking && low.animator.crouch;
    }
    assert.equal(lowGuarded, true, `the live low threat takes the low guard in ${seat}`);
    for (let i = 0; i < 90 && low.target.action; i++) {
      if (low.seat === 'p2') stepFight(low);
      else stepRoundIdle(low);
    }
    assert.equal(low.animator.hp, low.animator.maxHp, `the low guard costs no health in ${seat}`);
    low.session.dispose();

    // The Boxer's jab in reach: the standing guard meets it.
    const jab = animatorFight(seat, 400);
    press(jab, false);
    let guarded = false;
    for (let i = 0; i < 60 && !guarded; i++) {
      if (jab.seat === 'p2') stepFight(jab);
      else stepRoundIdle(jab);
      guarded = jab.animator.blocking && !jab.animator.crouch;
    }
    assert.equal(guarded, true, `the live mid threat raises the standing guard in ${seat}`);
    for (let i = 0; i < 90 && jab.target.action; i++) {
      if (jab.seat === 'p2') stepFight(jab);
      else stepRoundIdle(jab);
    }
    assert.equal(jab.animator.hp, jab.animator.maxHp, `the standing guard costs no health in ${seat}`);
    jab.session.dispose();
  }
});

test('the difficulty pacing keeps the existing settings meaningful without looping one action', () => {
  const run = (difficulty: 'warmup' | 'street'): number => {
    const f = animatorFight('p2', 300, true, { difficulty });
    const kinds = startedKinds(f, 'stand', 99, 600);
    f.session.dispose();
    return kinds.length;
  };
  const street = run('street');
  const warmup = run('warmup');
  assert.ok(street > warmup, `Street presses harder than Warmup: ${street} starts vs ${warmup}`);
  assert.ok(street >= 4, `Street keeps pressure: ${street} starts in five seconds`);
  const f = animatorFight('p2', 300);
  assert.deepEqual(startedKinds(f, 'stand', 4), ['animatorLightLeft', 'animatorLightRight', 'animatorLightLeft', 'animatorLightRight'],
    'the swipes alternate through the shared hand state instead of looping one action');
  f.session.dispose();
});

test('hitstop, pause and recovery respect the policy and the next start is fresh', () => {
  const f = animatorFight('p2', 300);
  assert.equal(firstAction(f), 'animatorLightLeft');
  f.state.hitstop = 0.12;
  const time = f.state.time;
  stepFight(f);
  assert.equal(f.state.time, time, 'hitstop freezes the fight clock');
  // Recovery completes and the difficulty-paced wait passes before the other hand starts.
  let resumed = false;
  for (let i = 0; i < 900 && !resumed; i++) {
    stepStance(f, 'stand');
    resumed = f.animator.action?.kind === 'animatorLightRight';
  }
  assert.equal(resumed, true, 'the landed left is followed by the other hand after recovery');
  assert.equal(f.animator.action?.chain ?? -1, 0, 'the resumed swipe starts from chain zero');
  f.session.dispose();

  const paused = animatorFight('p2', 300);
  paused.session.pause();
  for (let i = 0; i < 60; i++) stepFight(paused);
  assert.equal(paused.animator.action, null, 'a paused fight starts nothing');
  paused.session.resume();
  assert.equal(firstAction(paused), 'animatorLightLeft', 'the resumed close Animator starts the standing answer');
  paused.session.dispose();
});

test('the same fixed inputs reproduce the same decisions', () => {
  const run = (): string[] => startedKinds(animatorFight('p1', 900, false), 'stand', 3);
  assert.deepEqual(run(), run(), 'the same staged fight starts the same actions');
});

test('the policy declaration covers both seats and the tied round can score', () => {
  assert.deepEqual(policyPaths('animator', 'p1'), ANIMATOR_POLICY_PATHS);
  assert.deepEqual(policyPaths('animator', 'p2'), ANIMATOR_POLICY_PATHS);
  assert.deepEqual(policyAbilities('animator', 'p1'), ANIMATOR_POLICY_ABILITIES);
  assert.deepEqual(policyAbilities('animator', 'p2'), ANIMATOR_POLICY_ABILITIES);
  for (const ability of SCORING) assert.ok(ANIMATOR_POLICY_ABILITIES.includes(ability), `${ability} is reachable by the policy`);
  assert.equal(ANIMATOR_POLICY_PATHS.length, new Set(ANIMATOR_POLICY_PATHS.map(path => path.join('>'))).size,
    'the installed route set compiles one path per unique prerequisite chain');
  assert.equal(seatCanScore('animator', 'p1', 'ai', FIGHTERS), true);
  assert.equal(seatCanScore('animator', 'p2', 'ai', FIGHTERS), true);
  assert.deepEqual(policyRouteAudit(FIGHTERS, [], policyPaths), [], 'every scoring grant of every registered policy has a complete route');
});

test('an absent required grant falls back without inventing the missing start', () => {
  const base = FIGHTERS.descriptor('animator');
  const NO_GUARD: FighterDescriptor = { ...base, id: 'animator-no-guard', grants: base.grants.filter(grant => grant !== 'block') };
  const NO_KICK: FighterDescriptor = { ...base, id: 'animator-no-kick', grants: base.grants.filter(grant => grant !== 'animatorCrouchKick') };
  const noGuardRegistry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), NO_GUARD]);
  const noKickRegistry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), NO_KICK]);
  assert.deepEqual(policyRouteAudit(noGuardRegistry, [], policyPaths), [], 'a missing grant is not a route finding');
  assert.equal(seatCanScore(NO_GUARD.id, 'p2', 'ai', noGuardRegistry), true, 'the swipes still score without the guard');

  // No block grant: a live threat never raises a guard and the exchange lands.
  const unguarded = animatorFight('p2', 300, true, { registry: noGuardRegistry, id: NO_GUARD.id });
  unguarded.session.step({ ...idleInput(), light: true }, dt);
  let sawGuard = false;
  for (let i = 0; i < 90; i++) {
    stepFight(unguarded);
    sawGuard ||= unguarded.animator.blocking;
  }
  assert.equal(sawGuard, false, 'the policy never requests an ungranted guard');
  assert.ok(unguarded.animator.hp < unguarded.animator.maxHp, 'the ungranted guard lets the exchange land');
  unguarded.session.dispose();

  // No crouch kick grant: a crouching target in the kick band never sees the kick or the stance.
  const kickless = animatorFight('p2', 550, true, { registry: noKickRegistry, id: NO_KICK.id });
  let kicked = false;
  let crouched = false;
  for (let i = 0; i < 300; i++) {
    stepStance(kickless, 'crouch');
    kicked ||= kickless.animator.action?.kind === 'animatorCrouchKick';
    crouched ||= kickless.animator.crouch;
  }
  assert.equal(kicked, false, 'the policy never requests an ungranted kick');
  assert.equal(crouched, false, 'the policy never enters a stance it cannot use');
  assert.equal(seatCanScore(NO_KICK.id, 'p2', 'ai', noKickRegistry), true, 'the remaining swipes keep the seat scoring');
  kickless.session.dispose();
});

test('changing the named policy or removing its route fails the reachable-action check', () => {
  const base = FIGHTERS.descriptor('animator');
  const MISPOLICED: FighterDescriptor = { ...base, id: 'animator-mispolicy', policy: 'worker' };
  const mispolicyRegistry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), MISPOLICED]);
  assert.deepEqual(policyRouteAudit(mispolicyRegistry, [], policyPaths), SCORING.map(action => ({
    fighter: MISPOLICED.id, action, mode: 'ai', reason: 'missing-route', missing: [action],
  })), 'another policy names no Animator route, so every scoring grant becomes a finding');

  // Removing the crouch-kick route from the installed path set is a named finding.
  const withoutKick = (policy: string | undefined, seat: Seat): readonly (readonly VoluntaryAbility[])[] =>
    policy === 'animator'
      ? ANIMATOR_POLICY_PATHS.filter(path => !path.includes('animatorCrouchKick'))
      : policyPaths(policy, seat);
  assert.deepEqual(policyRouteAudit(FIGHTERS, [], withoutKick), [{
    fighter: 'animator', action: 'animatorCrouchKick', mode: 'ai', reason: 'missing-route', missing: ['animatorCrouchKick'],
  }], 'a removed route is a named reachable-action finding');
});

test('the supported CPU Versus seat plays the named policy through the shared round', () => {
  const round = createPvPRound({ p1: 'boxer', p2: 'animator', p2Controller: 'ai' });
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 400 && s.phase !== 'fighting'; i++) round.stepCpuRound(idleFightInput());
  assert.equal(s.phase, 'fighting');
  const animator = s.worker;
  const startX = animator.x;
  let started: string | null = null;
  let landed = false;
  for (let i = 0; i < 2400 && !landed; i++) {
    round.stepCpuRound(idleFightInput());
    if (started === null && animator.action) started = animator.action.kind;
    landed = (s.events as FightEvent[]).some(event => event.type === 'hit' && event.target === 'player');
  }
  assert.ok(animator.x < startX, 'the Versus CPU Animator closes the distance on the walk');
  assert.equal(started, 'animatorLightLeft', 'the Versus CPU seat opens with the approved left swipe');
  assert.equal(landed, true, 'the swipe reaches the human seat');
  round.dispose();
});
