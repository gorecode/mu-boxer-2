import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFightState, idleInput, opponentSeat, seatSlot } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import type { Fight, FightEvent, Fighter, MatchConfig, Seat } from '../src/fight/types.ts';
import { OFFICER_POLICY_ABILITIES } from '../src/fight/officer-brain.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { policyAbilities, seatCanScore } from '../src/fight/cpu-policy.ts';
import { JABBER_ID, tiedProofRegistry } from './fixtures/proof-fighters.ts';

const dt = 1 / 120;

/**
 * How the staged opposing seat holds itself: standing, held crouch or held low
 * guard. The stance belongs to the target fixture, exactly like its position and
 * the spent magazine, and is re-asserted only while the target is free and on
 * the ground — a hit reaction stands it up like a human releasing Down.
 */
type TargetStance = 'stand' | 'crouch' | 'guard';

interface FightFixture {
  state: Fight;
  session: FightSession;
  officer: Fighter;
  opponent: Fighter;
  stance: TargetStance;
}

/**
 * A close fight under the production Officer policy in the requested seat and
 * facing. Both seats are CPU seats: the Officer side runs the named policy and
 * the opposing Boxer runs the neutral default, which starts nothing, so the
 * staged stance is the only thing the target does. The Officer's specials are
 * spent/on cooldown by default so the crouching melee question is isolated from
 * the gun and the dog.
 */
function officerFight(seat: Seat, gap: number, officerOnLeft = true, stance: TargetStance = 'crouch',
  options: { ammo?: number; dogReady?: boolean } = {}): FightFixture {
  const match: MatchConfig = {
    p1: seat === 'p1' ? 'officer' : 'boxer', p2: seat === 'p1' ? 'boxer' : 'officer',
    controllers: { p1: 'ai', p2: 'ai' },
  };
  const state = createFightState('street', false, match);
  state.phase = 'fighting'; state.countdown = 0;
  const officer = state[seatSlot[seat]], opponent = state[seatSlot[opponentSeat(seat)]];
  officer.x = 800; opponent.x = officerOnLeft ? 800 + gap : 800 - gap;
  officer.facing = officerOnLeft ? 1 : -1; opponent.facing = officerOnLeft ? -1 : 1;
  const slot = seatSlot[seat];
  state.shot.ammo[slot] = options.ammo ?? 0;
  if (!options.dogReady) state.cooldowns.dogSummon[slot] = Number.POSITIVE_INFINITY;
  const session = new FightSession('street', false, state);
  return { state, session, officer, opponent, stance };
}

/** Re-asserts the staged target stance while the target is free and grounded. */
function holdTarget(f: FightFixture): void {
  const t = f.opponent;
  const free = t.hp > 0 && t.reaction === null && t.stun <= 0 && t.y === 0;
  t.crouch = free && f.stance !== 'stand';
  t.blocking = free && f.stance === 'guard';
}

/** One fixed step with the staged target stance and the events it produced. */
function step(f: FightFixture): FightEvent[] {
  holdTarget(f);
  f.session.step(idleInput(), dt);
  return [...f.state.events];
}

/** The first action the policy starts, with the stance the seat had once it appeared. */
function firstAction(f: FightFixture, steps = 240): { kind: string; crouch: boolean } | null {
  for (let i = 0; i < steps; i++) {
    step(f);
    if (f.officer.action) return { kind: f.officer.action.kind, crouch: f.officer.crouch };
  }
  return null;
}

interface Landing {
  events: FightEvent[];
  hitReaction: Fight['player']['reaction'];
  hitY: number;
  landed: boolean;
  officerCrouchAfter: boolean;
  targetHp: number;
}

/**
 * Runs the live Officer action to the end of its own execution, collecting the
 * contact and the stance at that boundary. A follow-up the policy starts on the
 * same step is left to the caller; hitstop, recovery and the new decision are
 * ordinary component and policy steps.
 */
function finishAction(f: FightFixture): Landing {
  const exec = f.officer.action?.exec;
  const events: FightEvent[] = [];
  let hitReaction: Fighter['reaction'] = null, hitY = 0, landed = false;
  for (let i = 0; i < 300; i++) {
    const stepEvents = step(f);
    events.push(...stepEvents);
    if (!landed && stepEvents.some(e => e.type === 'hit')) {
      hitReaction = f.opponent.reaction; hitY = f.opponent.y; landed = true;
    }
    if (f.officer.action?.exec !== exec) break;
  }
  assert.notEqual(f.officer.action?.exec, exec, 'the chosen execution completes its recovery');
  return { events, hitReaction, hitY, landed, officerCrouchAfter: f.officer.crouch, targetHp: f.opponent.hp };
}

const CROUCH_KIT = ['officerCrouchPunch', 'officerCrouchKick', 'officerSweep', 'batonUpper'];

test('each crouching action is reachable through the policy in both seats and both facings', () => {
  const cases: Array<{ stance: TargetStance; gap: number; expected: string }> = [
    { stance: 'guard', gap: 220, expected: 'batonUpper' },
    { stance: 'crouch', gap: 220, expected: 'officerCrouchPunch' },
    { stance: 'crouch', gap: 280, expected: 'officerCrouchKick' },
    { stance: 'crouch', gap: 340, expected: 'officerSweep' },
  ];
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      for (const entry of cases) {
        const f = officerFight(seat, entry.gap, onLeft, entry.stance);
        // The stance entry is its own gated step: no action id exists yet and the
        // held crouch is already visible, so no clip starts from an illegal stance.
        step(f);
        assert.equal(f.officer.action, null, `${seat} ${onLeft ? 'left' : 'right'}: the crouch entry starts no action`);
        assert.equal(f.officer.crouch, true, `${seat} ${onLeft ? 'left' : 'right'}: the held crouch is live`);
        const started = firstAction(f);
        assert.equal(started?.kind, entry.expected,
          `${seat} ${onLeft ? 'left' : 'right'} facing at ${entry.gap} starts ${entry.expected}`);
        assert.equal(started?.crouch, entry.expected !== 'batonUpper',
          `${entry.expected} keeps or releases the held crouch at its start`);
      }
    }
  }
});

test('the two short lows leave the target standing, the sweep knocks down and the launcher rises upright', () => {
  const punch = officerFight('p2', 220, true, 'crouch');
  assert.equal(firstAction(punch)?.kind, 'officerCrouchPunch');
  const punchHit = finishAction(punch);
  assert.equal(punchHit.events.filter(e => e.type === 'hit').length, 1, 'the punch resolves one contact');
  assert.equal(punchHit.events.find(e => e.type === 'hit')?.attack, 'officerCrouchPunch');
  assert.equal(punchHit.targetHp, punch.opponent.maxHp - 11, 'the shipped low punch damage lands once');
  assert.equal(punchHit.hitReaction, 'light', 'the punch gives the ordinary light reaction');
  assert.equal(punchHit.hitY, 0, 'the punched target never leaves the ground');
  assert.notEqual(punchHit.hitReaction, 'down', 'the punch never knocks down');
  assert.equal(punchHit.officerCrouchAfter, false, 'the target stood up, so the Officer releases the crouch after recovery');

  const kick = officerFight('p2', 280, true, 'crouch');
  assert.equal(firstAction(kick)?.kind, 'officerCrouchKick');
  const kickHit = finishAction(kick);
  assert.equal(kickHit.events.filter(e => e.type === 'hit').length, 1, 'the short low kick resolves one contact');
  assert.equal(kickHit.events.find(e => e.type === 'hit')?.attack, 'officerCrouchKick');
  assert.equal(kickHit.targetHp, kick.opponent.maxHp - 13, 'the shipped low kick damage lands once');
  assert.equal(kickHit.hitReaction, 'light', 'the kick gives the ordinary light reaction');
  assert.equal(kickHit.hitY, 0, 'the kicked target never leaves the ground');
  assert.notEqual(kickHit.hitReaction, 'down', 'the kick never knocks down');

  const sweep = officerFight('p2', 340, true, 'crouch');
  assert.equal(firstAction(sweep)?.kind, 'officerSweep');
  const sweepHit = finishAction(sweep);
  assert.equal(sweepHit.events.filter(e => e.type === 'hit').length, 1, 'the sweep resolves one contact');
  assert.equal(sweepHit.events.find(e => e.type === 'hit')?.attack, 'officerSweep');
  assert.equal(sweepHit.targetHp, sweep.opponent.maxHp - 18, 'the shipped sweep damage lands once');
  assert.equal(sweepHit.hitReaction, 'down', 'the sweep keeps its existing knockdown');
  assert.equal(sweepHit.hitY, 0, 'the sweep lands on the ground, not in the air');

  const upper = officerFight('p2', 220, true, 'guard');
  const started = firstAction(upper);
  assert.equal(started?.kind, 'batonUpper', 'the low guard takes the overhead crouching launcher');
  assert.equal(started?.crouch, false, 'the launcher starts its rise and releases the held crouch');
  const upperHit = finishAction(upper);
  assert.equal(upperHit.events.filter(e => e.type === 'hit').length, 1, 'the launcher resolves one contact');
  assert.equal(upperHit.events.filter(e => e.type === 'block').length, 0, 'the crouched guard cannot take the overhead line');
  assert.equal(upperHit.events.find(e => e.type === 'hit')?.attack, 'batonUpper');
  assert.equal(upperHit.targetHp, upper.opponent.maxHp - 25, 'the shipped launcher damage lands once');
  assert.equal(upperHit.hitReaction, 'launch', 'the launcher lifts a valid hit');
  assert.ok(upperHit.hitY > 0, 'the launched target is visibly airborne');
  assert.equal(upperHit.officerCrouchAfter, false, 'the upright finish leaves the Officer standing');
  assert.ok(CROUCH_KIT.includes('batonUpper'));
});

test('a whiff keeps the held crouch and the next decision can answer again', () => {
  const f = officerFight('p2', 220, true, 'crouch');
  const started = firstAction(f);
  assert.equal(started?.kind, 'officerCrouchPunch');
  // Step the target just outside the committed fist's measured contact but inside
  // the outer crouching band: the miss plays out, the target stays crouched and
  // the recovered seat still holds the crouch and picks the kick band next.
  f.opponent.x = f.officer.x + 310;
  const missed = finishAction(f);
  assert.equal(missed.events.filter(e => e.type === 'hit' || e.type === 'block').length, 0, 'the whiff touches nothing');
  assert.equal(missed.targetHp, f.opponent.maxHp, 'a whiff deals no damage');
  assert.equal(missed.officerCrouchAfter, true, 'the held crouch survives the whiff');
  const again = firstAction(f);
  assert.equal(again?.kind, 'officerCrouchKick', 'the recovered crouching seat can answer the same situation again');
});

test('the low guard takes the launcher while the same seat still answers a standing target', () => {
  const guard = officerFight('p2', 220, true, 'guard');
  const launched = firstAction(guard);
  assert.equal(launched?.kind, 'batonUpper', 'the low guard is answered by the overhead crouching launcher');

  // Once the target stands, the same policy releases the crouch and uses the
  // standing kit from the earlier task; the crouching kit is not borrowed.
  const standing = officerFight('p2', 220, true, 'stand');
  assert.equal(firstAction(standing)?.kind, 'batonUpperStand', 'the standing target keeps the standing answer');
  assert.equal(standing.officer.crouch, false, 'the standing kit starts from the stance, not the crouch');
});

test('after the crouching exchange the policy returns to standing melee and the ranged cadence', () => {
  const f = officerFight('p2', 220, true, 'crouch');
  assert.equal(firstAction(f)?.kind, 'officerCrouchPunch');
  finishAction(f);
  // The landed low stood the target up: once its reaction and invulnerability
  // clear, the same policy is free to answer the standing target again.
  f.stance = 'stand';
  for (let i = 0; i < 120 && (f.opponent.reaction !== null || f.opponent.invulnerable > 0); i++) step(f);
  const next = firstAction(f);
  assert.ok(next && ['lightLeft', 'lightRight', 'baton', 'batonReturn', 'batonUpperStand', 'officerLeadKick', 'officerRearKick'].includes(next.kind),
    `the close exchange returns to standing melee (${next?.kind})`);

  // Space and a magazine restore the unchanged shot answer.
  const ranged = officerFight('p2', 700, true, 'stand', { ammo: 6 });
  assert.equal(firstAction(ranged)?.kind, 'shot', 'the untouched ranged answer resumes outside the close exchange');
  // The unchanged shepherd cadence also resumes once the close exchange is over.
  const dog = officerFight('p2', 700, true, 'stand', { dogReady: true });
  dog.session.step(idleInput(), dt);
  assert.notEqual(dog.state.dogSummon.active.worker, null, 'the ready shepherd call resumes outside the close exchange');
  assert.equal(dog.officer.action, null, 'the call still owns the seat before melee');
});

test('pause, hitstop and recovery keep the stance decision honest', () => {
  const paused = officerFight('p2', 220, true, 'crouch');
  paused.session.pause();
  for (let i = 0; i < 60; i++) step(paused);
  assert.equal(paused.officer.action, null, 'a paused fight starts nothing');
  assert.equal(paused.officer.crouch, false, 'a paused fight enters no stance');
  paused.session.resume();
  step(paused);
  assert.equal(paused.officer.crouch, true, 'the resumed fight enters the crouch on its own step');
  assert.equal(firstAction(paused)?.kind, 'officerCrouchPunch', 'the resumed decision starts the crouching answer');

  const frozen = officerFight('p2', 220, true, 'crouch');
  assert.equal(firstAction(frozen)?.kind, 'officerCrouchPunch');
  // Run into the contact so the shipped stop freezes the clip on the hit.
  let hit = false;
  for (let i = 0; i < 60 && !hit; i++) hit = step(frozen).some(e => e.type === 'hit');
  assert.equal(hit, true, 'the crouching punch lands its contact');
  assert.ok(frozen.state.hitstop > 0, 'the contact arms the shared hitstop');
  const time = frozen.state.time, actionTime = frozen.officer.action?.time;
  step(frozen);
  assert.equal(frozen.state.time, time, 'hitstop freezes the fight clock');
  assert.equal(frozen.officer.action?.time, actionTime, 'hitstop holds the contact drawing');
  for (let i = 0; i < 120 && frozen.officer.action; i++) step(frozen);
  assert.equal(frozen.officer.action, null, 'the clip recovers after the freeze');
  assert.equal(frozen.officer.crouch, false, 'the recovered stance follows the now-standing target');
});

test('incompatible air and missing grants never invent the crouching clip', () => {
  // The Officer cannot enter the crouch mid-air: the gate refuses, no action id
  // appears and the held crouch never becomes live.
  const airborne = officerFight('p2', 220, true, 'crouch');
  airborne.officer.y = 120; airborne.officer.vy = 0;
  for (let i = 0; i < 4; i++) {
    holdTarget(airborne);
    airborne.session.step(idleInput(), dt);
    assert.equal(airborne.officer.action, null, 'the airborne Officer starts no crouching clip');
    assert.equal(airborne.officer.crouch, false, 'the airborne Officer holds no crouch');
  }

  // A target in the air is not the crouching moment either.
  const flying = officerFight('p2', 220, true, 'crouch');
  flying.opponent.y = 120; flying.opponent.vy = 0;
  holdTarget(flying);
  flying.session.step(idleInput(), dt);
  assert.equal(flying.officer.action, null, 'an airborne target is not attacked from the crouching kit');
  assert.equal(flying.officer.crouch, false, 'no crouch is entered for an airborne target');

  // The same named policy on a fighter without the crouch/crouching grants
  // walks instead of borrowing the Officer's clips; grants, live eligibility and
  // policy-selected starts stay distinct.
  const registry = tiedProofRegistry();
  const state = createFightState('street', false, { p1: 'boxer', p2: JABBER_ID, controllers: { p1: 'ai', p2: 'ai' } }, registry);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 780; state.worker.x = 1000; state.player.facing = 1; state.worker.facing = -1;
  state.shot.ammo.worker = 0; state.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
  const ungranted = new FightSession('street', false, state, undefined, undefined, registry);
  const target = state.player, jabber = state.worker;
  target.crouch = true;
  const startX = jabber.x;
  for (let i = 0; i < 60; i++) {
    if (target.reaction === null && target.stun <= 0) target.crouch = true;
    ungranted.step(idleInput(), dt);
  }
  assert.equal(jabber.action, null, 'no granted crouching move means no action');
  assert.equal(jabber.crouch, false, 'the grantless policy never enters the crouch');
  assert.ok(jabber.x > startX, 'the grantless close seat keeps its ordinary walk');
});

test('the ready dog keeps priority over the crouching answer', () => {
  const dog = officerFight('p2', 220, true, 'crouch', { dogReady: true });
  step(dog);
  assert.notEqual(dog.state.dogSummon.active.worker, null, 'the ready shepherd call starts before the crouching kit');
  assert.equal(dog.officer.action, null);
  assert.equal(dog.officer.crouch, false, 'the whistle is not interrupted by a crouch entry');
});

test('the policy declaration lists the crouching paths and the tied-round rule stays accurate', () => {
  for (const kind of ['crouch', ...CROUCH_KIT]) {
    assert.ok((OFFICER_POLICY_ABILITIES as readonly string[]).includes(kind), `${kind} is reachable by the policy`);
  }
  assert.deepEqual(policyAbilities('officer', 'p1'), OFFICER_POLICY_ABILITIES);
  assert.deepEqual(policyAbilities('officer', 'p2'), OFFICER_POLICY_ABILITIES);
  assert.equal(seatCanScore('officer', 'p1', 'ai', FIGHTERS), true);
  assert.equal(seatCanScore('officer', 'p2', 'ai', FIGHTERS), true);
});

test('deterministic stepping repeats the same crouching decision', () => {
  const run = (): string[] => {
    const f = officerFight('p1', 280, false, 'crouch');
    const kinds: string[] = [];
    let live: string | null = null;
    for (let i = 0; i < 900; i++) {
      step(f);
      const kind = f.officer.action?.kind ?? null;
      if (kind !== live) { if (kind) kinds.push(kind); live = kind; }
      if (kinds.length >= 2) break;
    }
    return kinds;
  };
  assert.deepEqual(run(), run(), 'the same fixture starts the same crouching decisions');
});
