import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFightState, idleInput, opponentSeat, seatSlot } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { FIGHTERS, defineFighterRegistry, type FighterDescriptor, type VoluntaryAbility } from '../src/fight/fighters.ts';
import type { Fight, FightEvent, Fighter, MatchConfig, Seat } from '../src/fight/types.ts';

const dt = 1 / 120;
const OFFICER = FIGHTERS.descriptor('officer');
const OFFICER_GRANTS: readonly VoluntaryAbility[] = OFFICER.grants;

/**
 * A registered test fighter behind the production `officer` policy (#708): the
 * Officer's art, body and named brain with only the listed grants. The
 * declarations exercise the real registry and the real gate, so a special the
 * grants leave out is owned by neither the human path nor the CPU.
 */
function officerVariant(id: string, grants: readonly VoluntaryAbility[]): FighterDescriptor {
  return {
    id,
    vitals: 'worker',
    control: 'worker',
    geometry: 'officer',
    art: OFFICER.art,
    commands: [],
    grants,
    policy: 'officer',
    getup: 'natural',
    publication: { state: 'released' },
    roster: false,
    name: { key: id },
    portrait: 'art/fight/officer-0.webp',
  };
}

const without = (...removed: readonly VoluntaryAbility[]): readonly VoluntaryAbility[] =>
  OFFICER_GRANTS.filter(grant => !removed.includes(grant));

/** The minimal standing fixture of the report: the launcher is its only scoring move. */
const STANDING_ONLY = officerVariant('owned-specials-standing', ['batonUpperStand']);
/** The minimal crouching fixture of the report: the held crouch and its fast low. */
const CROUCH_ONLY = officerVariant('owned-specials-crouch', ['crouch', 'officerCrouchPunch']);
/** The stock melee kit without either firearm aim: the dog is the one owned special. */
const NO_FIREARM = officerVariant('owned-specials-no-firearm', without('shot', 'shotDown'));
/** The stock melee kit without the dog call: the loaded gun is the one owned special. */
const NO_DOG = officerVariant('owned-specials-no-dog', without('dogSummon'));
/** The stock melee kit with neither special, the clean #708 fixture. */
const NO_SPECIALS = officerVariant('owned-specials-none', without('shot', 'shotDown', 'folder', 'dogSummon'));

type TargetStance = 'stand' | 'crouch';

interface Fixture {
  state: Fight;
  session: FightSession;
  seat: Seat;
  fighter: Fighter;
  target: Fighter;
  stance: TargetStance;
}

/**
 * A close fight under the production Officer policy in the requested seat and
 * facing: the registered fixture on the Officer side and a neutral Boxer on the
 * other, which starts nothing, so the staged target stance is the only thing it
 * does. Every fixture enters with the untouched fresh special state of a new
 * round unless a case spends it through `expire`.
 */
function stage(variant: FighterDescriptor, seat: Seat, gap: number, onLeft: boolean, stance: TargetStance): Fixture {
  const registry = defineFighterRegistry([FIGHTERS.descriptor('boxer'), variant]);
  const match: MatchConfig = seat === 'p1'
    ? { p1: variant.id, p2: 'boxer', controllers: { p1: 'ai', p2: 'ai' } }
    : { p1: 'boxer', p2: variant.id, controllers: { p1: 'ai', p2: 'ai' } };
  const state = createFightState('street', false, match, registry);
  state.phase = 'fighting'; state.countdown = 0;
  const fighter = state[seatSlot[seat]], target = state[seatSlot[opponentSeat(seat)]];
  fighter.x = 800; target.x = onLeft ? 800 + gap : 800 - gap;
  fighter.facing = onLeft ? 1 : -1; target.facing = onLeft ? -1 : 1;
  const session = new FightSession('street', false, state, undefined, undefined, registry);
  return { state, session, seat, fighter, target, stance };
}

/** The live special state a fresh round starts with, so a case can assert the real default. */
function assertFreshSpecials(f: Fixture): void {
  const slot = seatSlot[f.seat];
  assert.equal(f.state.shot.ammo[slot], 6, 'the fixture enters with the fresh magazine');
  assert.ok(f.state.time >= f.state.cooldowns.shot[slot], 'the fixture enters with the shot ready');
  assert.ok(f.state.time >= f.state.cooldowns.dogSummon[slot], 'the fixture enters with the call ready');
}

/** Makes the one remaining owned special unavailable, exactly as play would. */
function expire(f: Fixture, special: 'gun' | 'dog'): void {
  if (special === 'gun') f.state.shot.ammo[seatSlot[f.seat]] = 0;
  else f.state.cooldowns.dogSummon[seatSlot[f.seat]] = Number.POSITIVE_INFINITY;
}

/** Re-asserts the staged target stance while the target is free and grounded. */
function holdTarget(f: Fixture): void {
  const t = f.target;
  const free = t.hp > 0 && t.reaction === null && t.stun <= 0 && t.y === 0;
  t.crouch = free && f.stance === 'crouch';
  t.blocking = false;
}

/** One fixed step with the staged target stance and the events it produced. */
function step(f: Fixture): FightEvent[] {
  holdTarget(f);
  f.session.step(idleInput(), dt);
  return [...f.state.events];
}

/** The first action the policy starts; a held-crouch entry is its own earlier gated step. */
function firstAction(f: Fixture, steps = 240): string | null {
  for (let i = 0; i < steps; i++) {
    step(f);
    if (f.fighter.action) return f.fighter.action.kind;
  }
  return null;
}

interface Landing {
  events: FightEvent[];
  landed: boolean;
  targetHp: number;
}

/** Runs the live action to the end of its own execution, collecting its contacts. */
function finishAction(f: Fixture): Landing {
  const exec = f.fighter.action?.exec;
  const events: FightEvent[] = [];
  let landed = false;
  for (let i = 0; i < 300; i++) {
    const stepEvents = step(f);
    events.push(...stepEvents);
    if (stepEvents.some(event => event.type === 'hit')) landed = true;
    if (f.fighter.action?.exec !== exec) break;
  }
  assert.notEqual(f.fighter.action?.exec, exec, 'the chosen execution completes its recovery');
  return { events, landed, targetHp: f.target.hp };
}

/** The named policy chooses and starts the expected action and its single contact lands. */
function expectStartAndLand(f: Fixture, kind: string, damage: number): void {
  const started = firstAction(f);
  assert.equal(started, kind, `the named policy starts ${kind}`);
  const landing = finishAction(f);
  assert.equal(landing.landed, true, `${kind} lands its contact`);
  assert.equal(landing.events.find(event => event.type === 'hit')?.attack, kind, `${kind} owns the landed contact`);
  assert.equal(landing.targetHp, f.target.maxHp - damage, `${kind} lands its shipped damage`);
}

const CASES: ReadonlyArray<{ seat: Seat; onLeft: boolean }> = [
  { seat: 'p1', onLeft: true }, { seat: 'p1', onLeft: false },
  { seat: 'p2', onLeft: true }, { seat: 'p2', onLeft: false },
];

test('a fighter owning only the standing launcher starts and lands it with fresh special state', () => {
  for (const { seat, onLeft } of CASES) {
    const f = stage(STANDING_ONLY, seat, 220, onLeft, 'stand');
    assertFreshSpecials(f);
    expectStartAndLand(f, 'batonUpperStand', 25);
  }
});

test('a fighter owning only the held crouch and its low starts and lands it with fresh special state', () => {
  for (const { seat, onLeft } of CASES) {
    const f = stage(CROUCH_ONLY, seat, 220, onLeft, 'crouch');
    assertFreshSpecials(f);
    // The crouch entry is its own gated step: it creates no action id, then the low starts.
    step(f);
    assert.equal(f.fighter.action, null, 'the held-crouch entry starts no action');
    assert.equal(f.fighter.crouch, true, 'the held crouch is live');
    expectStartAndLand(f, 'officerCrouchPunch', 11);
  }
});

test('a fighter missing the firearm ignores the unowned magazine and melees once the dog is spent', () => {
  for (const { seat, onLeft } of CASES) {
    // The owned, ready call keeps its priority with the fresh state.
    const dog = stage(NO_FIREARM, seat, 220, onLeft, 'stand');
    assertFreshSpecials(dog);
    dog.session.step(idleInput(), dt);
    assert.notEqual(dog.state.dogSummon.active[seatSlot[seat]], null, 'the owned ready call starts before melee');
    assert.equal(dog.fighter.action, null, 'the call owns the seat instead of a melee clip');

    // The unowned magazine never defers the kit: the same fresh gun state now melees.
    const stand = stage(NO_FIREARM, seat, 220, onLeft, 'stand');
    expire(stand, 'dog');
    assert.equal(stand.state.shot.ammo[seatSlot[seat]], 6, 'the firearm magazine is untouched');
    expectStartAndLand(stand, 'batonUpperStand', 25);

    const crouch = stage(NO_FIREARM, seat, 220, onLeft, 'crouch');
    expire(crouch, 'dog');
    step(crouch);
    expectStartAndLand(crouch, 'officerCrouchPunch', 11);
  }
});

test('a fighter missing the dog ignores the unowned call timer and melees once the gun is spent', () => {
  for (const { seat, onLeft } of CASES) {
    // The owned, ready gun keeps its priority with the fresh state, standing and crouching.
    const stand = stage(NO_DOG, seat, 220, onLeft, 'stand');
    assertFreshSpecials(stand);
    assert.equal(firstAction(stand), 'shot', 'the owned gun fires instead of the melee kit');

    const crouch = stage(NO_DOG, seat, 220, onLeft, 'crouch');
    assertFreshSpecials(crouch);
    assert.equal(firstAction(crouch), 'shotDown', 'the owned gun keeps the descending aim against a crouch');

    // The unowned call timer never defers the kit: the emptied gun now melees.
    const spentStand = stage(NO_DOG, seat, 220, onLeft, 'stand');
    expire(spentStand, 'gun');
    expectStartAndLand(spentStand, 'batonUpperStand', 25);

    const spentCrouch = stage(NO_DOG, seat, 220, onLeft, 'crouch');
    expire(spentCrouch, 'gun');
    step(spentCrouch);
    expectStartAndLand(spentCrouch, 'officerCrouchPunch', 11);
  }
});

test('a fighter missing both specials melees with untouched fresh special state in both stances', () => {
  for (const { seat, onLeft } of CASES) {
    const stand = stage(NO_SPECIALS, seat, 220, onLeft, 'stand');
    assertFreshSpecials(stand);
    expectStartAndLand(stand, 'batonUpperStand', 25);

    const crouch = stage(NO_SPECIALS, seat, 220, onLeft, 'crouch');
    assertFreshSpecials(crouch);
    step(crouch);
    expectStartAndLand(crouch, 'officerCrouchPunch', 11);
  }
});

test('the stock Officer keeps its ready, owned specials ahead of the melee kit', () => {
  for (const { seat, onLeft } of CASES) {
    // The ready call opens, exactly as before the grant-aware check.
    const dog = stage(OFFICER, seat, 220, onLeft, 'stand');
    assertFreshSpecials(dog);
    dog.session.step(idleInput(), dt);
    assert.notEqual(dog.state.dogSummon.active[seatSlot[seat]], null, 'the stock ready call starts first');
    assert.equal(dog.fighter.action, null, 'the stock call defers the melee');

    // The loaded gun also precedes melee at the close band, standing and crouching.
    const gun = stage(OFFICER, seat, 220, onLeft, 'stand');
    expire(gun, 'dog');
    assert.equal(firstAction(gun), 'shot', 'the stock loaded gun precedes the standing kit');

    const down = stage(OFFICER, seat, 700, onLeft, 'stand');
    expire(down, 'dog');
    assert.equal(firstAction(down), 'shot', 'the unchanged ranged answer still opens when space is available');
    for (let i = 0; i < 40 && down.state.shot.ammo[seatSlot[seat]] === 6; i++) down.session.step(idleInput(), dt);
    assert.equal(down.state.shot.ammo[seatSlot[seat]], 5, 'the stock release spends exactly one cartridge');

    // Both owned specials spent: the stock kit answers exactly as the #695/#696 cases observe.
    const spent = stage(OFFICER, seat, 220, onLeft, 'stand');
    expire(spent, 'dog'); expire(spent, 'gun');
    expectStartAndLand(spent, 'batonUpperStand', 25);
  }
});
