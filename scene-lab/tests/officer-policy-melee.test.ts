import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFightState, idleInput, opponentSeat, seatSlot } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import type { Fight, Fighter, MatchConfig, Seat } from '../src/fight/types.ts';
import { OFFICER_POLICY_ABILITIES } from '../src/fight/officer-brain.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { policyAbilities, seatCanScore } from '../src/fight/cpu-policy.ts';
import { JABBER_ID, tiedProofRegistry } from './fixtures/proof-fighters.ts';

const dt = 1 / 120;

interface FightFixture {
  state: Fight;
  session: FightSession;
  officer: Fighter;
  opponent: Fighter;
}

/**
 * A close fight under the production Officer policy in the requested seat and
 * facing. The opponent is a human Boxer that receives only idle legacy input;
 * the Officer's specials are spent/on cooldown by default so the standing melee
 * question is isolated from the gun and the dog.
 */
function officerFight(seat: Seat, gap: number, officerOnLeft = true, options: { ammo?: number; dogReady?: boolean } = {}): FightFixture {
  const match: MatchConfig = seat === 'p1'
    ? { p1: 'officer', p2: 'boxer', controllers: { p1: 'ai', p2: 'human' } }
    : { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } };
  const state = createFightState('street', false, match);
  state.phase = 'fighting'; state.countdown = 0;
  const officer = state[seatSlot[seat]], opponent = state[seatSlot[opponentSeat(seat)]];
  officer.x = 800; opponent.x = officerOnLeft ? 800 + gap : 800 - gap;
  officer.facing = officerOnLeft ? 1 : -1; opponent.facing = officerOnLeft ? -1 : 1;
  const slot = seatSlot[seat];
  state.shot.ammo[slot] = options.ammo ?? 0;
  if (!options.dogReady) state.cooldowns.dogSummon[slot] = Number.POSITIVE_INFINITY;
  const session = new FightSession('street', false, state);
  return { state, session, officer, opponent };
}

/** Distinct started kinds of the Officer's action, in order, ignoring repeats of the same live action. */
function runActions(fixture: FightFixture, count: number, steps = 1200, input: ReturnType<typeof idleInput> = idleInput()): string[] {
  const kinds: string[] = [];
  let live: string | null = null;
  for (let i = 0; i < steps; i++) {
    fixture.session.step(input, dt);
    const action = fixture.officer.action;
    if (!action) { live = null; continue; }
    if (action.kind !== live) { kinds.push(action.kind); live = action.kind; }
    if (kinds.length >= count) break;
  }
  return kinds;
}

function firstAction(fixture: FightFixture, steps = 1200): string | null {
  for (let i = 0; i < steps; i++) {
    fixture.session.step(idleInput(), dt);
    if (fixture.officer.action) return fixture.officer.action.kind;
  }
  return null;
}

const STANDING = ['lightLeft', 'lightRight', 'baton', 'batonReturn', 'batonUpperStand', 'officerLeadKick', 'officerRearKick'];

test('the standing kit is selected from real reach in both seats and both facings', () => {
  const cases: Array<{ gap: number; expected: string }> = [
    { gap: 220, expected: 'batonUpperStand' },
    { gap: 250, expected: 'officerLeadKick' },
    { gap: 280, expected: 'lightLeft' },
    { gap: 360, expected: 'baton' },
    { gap: 460, expected: 'officerRearKick' },
  ];
  for (const seat of ['p1', 'p2'] as const) {
    for (const onLeft of [true, false]) {
      for (const entry of cases) {
        const fixture = officerFight(seat, entry.gap, onLeft);
        const kind = firstAction(fixture);
        assert.equal(kind, entry.expected, `${seat} ${onLeft ? 'left' : 'right'} facing at ${entry.gap} starts ${entry.expected}`);
      }
    }
  }
});

test('both hit-confirmed chains alternate the lights and continue the baton single', () => {
  const lights = officerFight('p2', 280);
  const lightKinds = runActions(lights, 2);
  assert.deepEqual(lightKinds.slice(0, 2), ['lightLeft', 'lightRight'], 'the landed left light opens the approved right hand');
  for (let i = 0; i < 20 && lights.officer.action?.result !== 'hit'; i++) lights.session.step(idleInput(), dt);
  assert.equal(lights.officer.action?.kind, 'lightRight');
  assert.equal(lights.opponent.hp, lights.opponent.maxHp - 19, 'both light contacts resolve once');

  const baton = officerFight('p2', 360);
  const batonKinds = runActions(baton, 2);
  assert.deepEqual(batonKinds.slice(0, 2), ['baton', 'batonReturn'], 'the landed baton single opens the approved return');
  for (let i = 0; i < 30 && baton.officer.action?.result !== 'hit'; i++) baton.session.step(idleInput(), dt);
  assert.equal(baton.officer.action?.kind, 'batonReturn');
  assert.equal(baton.opponent.hp, baton.opponent.maxHp - 40, 'both baton contacts resolve once');
});

test('a blocked or whiffed single never starts its linked follow-up', () => {
  const blocked = officerFight('p2', 360);
  const blockInput = { ...idleInput(), block: true };
  assert.equal(firstAction(blocked), 'baton');
  const seen = new Set<string>();
  for (let i = 0; i < 90; i++) {
    blocked.session.step(blockInput, dt);
    if (blocked.officer.action) seen.add(blocked.officer.action.kind);
  }
  assert.equal(seen.has('batonReturn'), false, 'a guarded baton ends the link');
  assert.equal(blocked.opponent.hp, blocked.opponent.maxHp, 'the guard takes no health damage');

  const whiff = officerFight('p2', 360);
  assert.equal(firstAction(whiff), 'baton');
  whiff.opponent.x = whiff.officer.x + 900;
  const whiffSeen = new Set<string>();
  let batonHits = 0;
  for (let i = 0; i < 120; i++) {
    whiff.session.step(idleInput(), dt);
    if (whiff.officer.action) whiffSeen.add(whiff.officer.action.kind);
    batonHits += (whiff.state.events as { type: string; attack?: string }[]).filter(event => event.type === 'hit' && event.attack === 'baton').length;
  }
  assert.equal(whiffSeen.has('batonReturn'), false, 'a whiffed baton ends the link');
  assert.equal(batonHits, 0, 'the whiffed baton deals no damage');
});

test('the close fallback waits for legal reach, grants and a standing stance', () => {
  // Out of range: the same spent specials keep the approach, not a standing swing.
  const far = officerFight('p2', 1000);
  far.officer.x = 300; far.opponent.x = 1300;
  const startX = far.officer.x;
  for (let i = 0; i < 90; i++) far.session.step(idleInput(), dt);
  // The walk owns everything beyond the Case Closed band (#733); once he closes
  // into that band the approved folder throw is the medium-range opening, never
  // a lunge that cannot arrive.
  assert.ok(far.officer.action === null || far.officer.action.kind === 'folder', 'outside the closing lunge reach the CPU approaches or opens the folder band');
  assert.ok(far.officer.x > startX, 'the Officer closes the distance on the walk');

  // Missing grant: the same named policy cannot invent an ungranted standing move.
  const registry = tiedProofRegistry();
  const state = createFightState('street', false, { p1: 'boxer', p2: JABBER_ID, controllers: { p1: 'human', p2: 'ai' } }, registry);
  state.phase = 'fighting'; state.countdown = 0;
  state.player.x = 800; state.worker.x = 1020; state.player.facing = 1; state.worker.facing = -1;
  state.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
  const ungranted = new FightSession('street', false, state, undefined, undefined, registry);
  const retreatStart = state.worker.x;
  for (let i = 0; i < 90; i++) ungranted.step(idleInput(), dt);
  assert.equal(state.worker.action, null, 'no granted standing move means no action');
  assert.ok(state.worker.x > retreatStart, 'the ungranted close seat falls back to its walk');

  // Wrong stance: the standing kit never starts while a held crouch is live;
  // the seat releases the unnecessary crouch on its next decision and then
  // answers standing (#696 owns the deliberate crouch entry).
  const crouched = officerFight('p2', 220);
  crouched.officer.crouch = true;
  crouched.session.step(idleInput(), dt);
  assert.equal(crouched.officer.action, null, 'the standing kit is not selected from a crouch');
  assert.equal(crouched.officer.crouch, false, 'the unnecessary held crouch is released');
  assert.equal(firstAction(crouched), 'batonUpperStand', 'the released stance answers standing');

  // Pause holds the decision; the same state answers after the resume.
  const paused = officerFight('p2', 220);
  paused.session.pause();
  for (let i = 0; i < 60; i++) paused.session.step(idleInput(), dt);
  assert.equal(paused.officer.action, null, 'pause stops the policy step');
  paused.session.resume();
  assert.equal(firstAction(paused), 'batonUpperStand', 'the resumed close Officer starts the standing answer');
});

test('the specials keep their priority and the ranged contract when space opens', () => {
  // The ready dog still comes first at close range.
  const dog = officerFight('p2', 220, true, { dogReady: true });
  dog.session.step(idleInput(), dt);
  assert.notEqual(dog.state.dogSummon.active.worker, null, 'the ready shepherd call starts before melee');
  assert.equal(dog.officer.action, null);

  // A loaded magazine shoots at range instead of walking into a melee.
  const shot = officerFight('p2', 700, true, { ammo: 6 });
  const kind = firstAction(shot);
  assert.equal(kind, 'shot', 'the ranged answer opens when space is available');
  for (let i = 0; i < 40 && shot.state.shot.ammo.worker === 6; i++) shot.session.step(idleInput(), dt);
  assert.equal(shot.state.shot.ammo.worker, 5, 'the CPU release spends exactly one cartridge');
  assert.equal(STANDING.includes(kind ?? ''), false);

  // With both specials unavailable at reachable range the melee answers, and
  // restoring the ranged opportunity returns the gun without a new state.
  const melee = officerFight('p2', 220);
  assert.equal(firstAction(melee), 'batonUpperStand');
  for (let i = 0; i < 90 && melee.officer.action; i++) melee.session.step(idleInput(), dt);
  melee.opponent.x = melee.officer.x + 700;
  melee.state.shot.ammo.worker = 6;
  melee.state.cooldowns.dogSummon.worker = Number.POSITIVE_INFINITY;
  let ranged: string | null = null;
  for (let i = 0; i < 240 && !ranged; i++) {
    melee.session.step(idleInput(), dt);
    if (melee.officer.action) ranged = melee.officer.action.kind;
  }
  assert.equal(ranged, 'shot', 'the unchanged ranged answer returns when space opens');
});

test('pause, hitstop and recovery never invent a link', () => {
  const paused = officerFight('p2', 280);
  paused.session.pause();
  for (let i = 0; i < 40; i++) paused.session.step(idleInput(), dt);
  assert.equal(paused.officer.action, null, 'a paused fight starts nothing');

  const frozen = officerFight('p2', 280);
  assert.equal(firstAction(frozen), 'lightLeft');
  frozen.state.hitstop = .12;
  const time = frozen.state.time;
  frozen.session.step(idleInput(), dt);
  assert.equal(frozen.state.time, time, 'hitstop freezes the fight clock');
  let ended = false;
  for (let i = 0; i < 300; i++) {
    frozen.session.step(idleInput(), dt);
    if (!frozen.officer.action) { ended = true; continue; }
    if (ended) {
      assert.equal(frozen.officer.action.chain ?? 0, 0, 'a fresh action after recovery starts from chain zero');
      assert.equal(frozen.officer.action.kind, 'lightLeft', 'the recovered hand rotation starts a new pair');
      break;
    }
  }
  assert.equal(ended, true, 'the landed pair finishes');
});

test('the policy declaration and tied-round reachability include the melee paths', () => {
  for (const kind of STANDING) assert.ok((OFFICER_POLICY_ABILITIES as readonly string[]).includes(kind), `${kind} is reachable by the policy`);
  assert.deepEqual(policyAbilities('officer', 'p1'), OFFICER_POLICY_ABILITIES);
  assert.equal(seatCanScore('officer', 'p1', 'ai', FIGHTERS), true);
  assert.equal(seatCanScore('officer', 'p2', 'ai', FIGHTERS), true);
});

test('deterministic stepping repeats the same standing decision', () => {
  const run = (): string[] => {
    const fixture = officerFight('p1', 280, false);
    return runActions(fixture, 2);
  };
  assert.deepEqual(run(), run(), 'the same fixture starts the same links');
});
