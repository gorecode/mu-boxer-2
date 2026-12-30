import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { defineFighterRegistry, FIGHTERS, fighterAttackGrants, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { AbilityGate } from '../src/fight/abilities.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { createFightState, initialDogSummonState, legacyMatch } from '../src/fight/state.ts';
import { SnapshotError, parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { stageFreePracticeMarks } from '../src/fight/training-controls.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import type { Fight, FightEvent, MatchConfig } from '../src/fight/types.ts';

const idle = (): FightInput => idleFightInput();
const pressLight = (): FightInput => ({ ...idle(), events: [{ type: 'press', button: 'light' }] });
const holdBlock = (): FightInput => ({ ...idle(), held: { left: false, right: false, down: false, up: false, block: true } });
const jump = (): FightInput => ({ ...idle(), jump: true });

/**
 * The model fixture of the summon (#568): the production Officer's own art,
 * control family and grants under a private id, so the two-seat round can place
 * the same character on either seat without a duplicate registry entry. The
 * production descriptor itself owns the call since the presentation integration
 * (#569).
 */
const officer = FIGHTERS.descriptor('officer');
const DOG_OFFICER: FighterDescriptor = { ...officer, id: 'dogOfficer' };
const fixtureRegistry = (): FighterRegistry =>
  defineFighterRegistry([DOG_OFFICER, FIGHTERS.descriptor('boxer') as FighterDescriptor]);

/** Starts the round past its countdown; the returned state is the mutable test fixture. */
function begin(round: PvPRound): Fight {
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 240 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idle(), p2: idle() });
  assert.equal(s.phase, 'fighting');
  return s;
}
/** Places the pair at the given world x's; the pair faces each other and the body gap stays clear. */
function place(s: Fight, p1X: number, p2X: number): void {
  s.player.x = p1X; s.worker.x = p2X;
  s.player.facing = p2X >= p1X ? 1 : -1; s.worker.facing = p1X >= p2X ? 1 : -1;
  s.player.knockback = 0; s.worker.knockback = 0; s.player.velocity = 0; s.worker.velocity = 0;
}
/** One two-human step with independent inputs per seat. */
const step = (round: PvPRound, p1: FightInput = idle(), p2: FightInput = idle()): FightEvent[] => {
  round.stepFrame({ p1, p2 });
  return (round.state as unknown as Fight).events as FightEvent[];
};
/** Steps until the predicate sees a step's events; the accumulated events are returned too. */
function stepUntil(round: PvPRound, want: (events: FightEvent[]) => boolean, max = 600,
  frames: { p1?: FightInput; p2?: FightInput } = {}): { index: number; step: FightEvent[]; events: FightEvent[] } {
  const events: FightEvent[] = [];
  for (let index = 1; index <= max; index++) {
    const current = step(round, frames.p1 ?? idle(), frames.p2 ?? idle());
    events.push(...current);
    if (want(current)) return { index, step: current, events };
  }
  return assert.fail('the expected dog step never came');
}
const dogSteps = (events: FightEvent[], phases: string[]): FightEvent[] =>
  events.filter(event => event.type === 'dog' && event.dog && phases.includes(event.dog.phase));
const dogContact = (events: FightEvent[]): FightEvent => events.find(event => event.type === 'dog' && event.dog?.phase === 'contact')!;
/** The action kind of a seat; a helper keeps the assertion from narrowing the mutable state to null. */
const actionKind = (f: Fight['player']): string | null => f.action?.kind ?? null;

/** A two-human round with the dog Officer in the chosen seat and the pair placed as asked. */
function summonRound(ownerSeat: 'p1' | 'p2', p1X = 600, p2X = 900): { round: PvPRound; s: Fight } {
  const round = createPvPRound({ p1: ownerSeat === 'p1' ? 'dogOfficer' : 'boxer', p2: ownerSeat === 'p1' ? 'boxer' : 'dogOfficer' }, fixtureRegistry());
  const s = begin(round);
  place(s, p1X, p2X);
  return { round, s };
}
test('the summon timing, the balance and the reserved production grant match the issue and the pinned preview', () => {
  const tuning = combatData.dogSummon;
  assert.ok(Math.abs(tuning.turn - .1) < 1e-9, 'fingers reach the lips at 100 ms');
  assert.ok(Math.abs(tuning.whistle - .16) < 1e-9, 'the whistle lasts 160 ms');
  assert.ok(Math.abs(tuning.return - .08) < 1e-9, 'the Officer returns to stance 80 ms later');
  assert.ok(Math.abs(tuning.turn + tuning.whistle - .26) < 1e-9, 'the dog enters at 260 ms');
  assert.ok(Math.abs(tuning.turn + tuning.whistle + tuning.return - .34) < 1e-9, 'the call ends at 340 ms');
  assert.ok(Math.abs(tuning.hitShare - .15) < 1e-9, '15% of max health on the first unblocked bite');
  assert.ok(Math.abs(tuning.hold - .6) < 1e-9, 'the tug holds for about 0.6 s');
  assert.ok(tuning.snap > 0 && tuning.snap < tuning.hold, 'the guard snap is shorter than the tug');
  assert.equal(combatData.cooldowns.dogSummon, 8, 'the repeatable call waits out the 8 s playtest wait (#644)');
  assert.ok(!('calls' in combatData.dogSummon), 'the catalog carries no call count (#644)');
  assert.ok(RULES_IDENTITY_VERSION >= 39, 'the cap removal and the baton single bump the rules identity');
  assert.deepEqual(FIGHTERS.descriptor('officer').grants, ['walk', 'crouch', 'block', 'shot', 'shotDown', 'folder', 'dogSummon', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch'], 'the production grants own the call alongside the approved state art, the baton pair, both lights, the crouch kick, the sweep and both standing kicks (#521, #569, #599, #522, #654, #651, #680, #681, #678, #679)');
  assert.deepEqual(fighterAttackGrants('officer'), ['shot', 'shotDown', 'folder', 'baton', 'batonReturn', 'batonUpper', 'batonUpperStand', 'batonLunge', 'lightLeft', 'lightRight', 'officerCrouchKick', 'officerSweep', 'officerRearKick', 'officerLeadKick', 'officerCrouchPunch'], 'the call is not a catalog action');


  const gate = new AbilityGate();
  assert.equal(gate.allows(createFightState('street', false, { p1: 'boxer', p2: 'officer', controllers: { p1: 'human', p2: 'ai' } }), 'p2', 'dogSummon'), false, 'a fresh round still starts in countdown, not fighting');
  assert.equal(gate.allows(createFightState(), 'p1', 'dogSummon'), false, 'the default Boxer owns no call');
});

test('the call availability names the grant, the standing stance, the live dog and the running wait', () => {
  const { round, s } = summonRound('p1');
  assert.deepEqual(round.dogOf('p1'), { available: true }, 'the granted seat may call from standing');
  assert.deepEqual(round.dogOf('p2'), { available: false }, 'the Boxer owns no call');
  s.player.crouch = true;
  assert.equal(round.dogOf('p1').available, false, 'a crouching caller is refused');
  s.player.crouch = false;
  s.player.blocking = true;
  assert.equal(round.dogOf('p1').available, false, 'a blocking caller is refused');
  s.player.blocking = false;
  s.player.y = 10;
  assert.equal(round.dogOf('p1').available, false, 'an airborne caller is refused');
  s.player.y = 0;
  s.player.action = { kind: 'jab', time: .01, connected: false };
  assert.equal(round.dogOf('p1').available, false, 'an acting caller is refused');
  s.player.action = null;
  s.player.walk = 10;
  assert.equal(round.dogOf('p1').available, false, 'a walking caller is refused');
  s.player.walk = null;
  s.player.dodge = .1;
  assert.equal(round.dogOf('p1').available, false, 'a dodging caller is refused');
  s.player.dodge = 0;
  s.player.stun = .2;
  assert.equal(round.dogOf('p1').available, false, 'a stunned caller is refused');
  s.player.stun = 0;
  s.cooldowns.dogSummon.player = s.time + 1;
  assert.deepEqual(round.dogOf('p1'), { available: false }, 'a running wait is unavailable');
  assert.equal(round.requestDogSummon('p1'), false, 'the refused request starts nothing');
  assert.equal(s.dogSummon.active.player, null);
  s.cooldowns.dogSummon.player = 0;
  assert.equal(round.requestDogSummon('p1'), true, 'the standing seat starts the call');
  assert.deepEqual(round.dogOf('p1'), { available: false }, 'the live call refuses a second request');
  assert.equal(round.requestDogSummon('p1'), false, 'one live dog per seat');
  round.dispose();
});

test('the guard outcome snaps and runs past with no health loss, in both directions', () => {
  for (const [name, p1X, p2X, side] of [['right', 600, 900, 'left'], ['left', 900, 600, 'right']] as const) {
    const { round, s } = summonRound('p1', p1X, p2X);
    const maxHp = s.worker.hp;
    assert.equal(round.requestDogSummon('p1'), true, name);
    const run = stepUntil(round, events => events.some(event => event.type === 'dog' && event.dog?.phase === 'contact'), 600,
      { p2: holdBlock() });
    const contact = dogContact(run.events);
    assert.equal(contact.dog!.outcome, 'guard', name);
    assert.equal(contact.dog!.owner, 'player');
    assert.equal(contact.target, 'worker', 'the dog meets the opposing seat');
    assert.equal(s.worker.hp, maxHp, 'a guard takes no health loss');
    assert.ok(s.cooldowns.dogSummon.player > s.time, 'a block still waits out the armed wait');
    assert.equal(s.worker.reaction, null);
    const enter = dogSteps(run.events, ['enter'])[0]!;
    if (side === 'left') assert.ok(enter.x < 0, `the dog enters beyond the screen edge behind the caller (${enter.x})`);
    else assert.ok(enter.x > combatData.arena.width, `the dog enters beyond the screen edge behind the caller (${enter.x})`);
    stepUntil(round, events => events.some(event => event.type === 'dog' && event.dog?.phase === 'leave'), 600);
    assert.equal(s.dogSummon.active.player, null, 'the dog leaves after the snap');
    assert.equal(s.dogSummon.active.worker, null, 'the other seat never owned this dog');
    round.dispose();
  }
});

test('a guarded dog credits the defending seat once at contact, never during the snap or retreat', () => {
  for (const owner of ['p1', 'p2'] as const) {
    const { round, s } = summonRound(owner);
    const [defender, caller, target] = owner === 'p1' ? [s.p2, s, s.worker] : [s, s.p2, s.player];
    const frames = owner === 'p1' ? { p2: holdBlock() } : { p1: holdBlock() };
    const stats = () => [defender.blocked, caller.blocked, target.guard, target.hp];
    const hp = target.hp;
    assert.equal(round.requestDogSummon(owner), true);
    stepUntil(round, events => !!dogSteps(events, ['enter']).length, 120, frames);
    assert.deepEqual(stats(), [0, 0, 100, hp]);
    const contact = stepUntil(round, events => !!dogContact(events), 600, frames);
    assert.equal(dogContact(contact.events).dog?.outcome, 'guard');
    assert.deepEqual(stats(), [1, 0, 100, hp]);
    const exit = stepUntil(round, events => !!dogSteps(events, ['leave']).length, 600, frames);
    assert.deepEqual(dogSteps(exit.events, ['release', 'leave']).map(e => e.dog?.outcome), ['guard', 'guard']);
    assert.deepEqual(stats(), [1, 0, 100, hp]);
    round.dispose();
  }
});

test('the bite takes 15% once, holds the opponent until release, and leaves, in both directions', () => {
  for (const [name, p1X, p2X] of [['right', 600, 900], ['left', 900, 600]] as const) {
    const { round, s } = summonRound('p1', p1X, p2X);
    const maxHp = s.worker.hp, expected = maxHp * .15;
    const ownerHp = s.player.hp;
    assert.equal(round.requestDogSummon('p1'), true, name);
    const run = stepUntil(round, events => events.some(event => event.type === 'dog' && event.dog?.phase === 'contact'), 600);
    const contact = dogContact(run.events);
    assert.equal(contact.dog!.outcome, 'bite', name);
    assert.equal(contact.dog!.owner, 'player');
    assert.equal(contact.target, 'worker');
    assert.equal(s.player.hp, ownerHp, 'the dog never hits its own side, whatever the camera shows');
    assert.equal(s.worker.hp, maxHp - expected, 'the first unblocked bite takes exactly the catalog share');
    assert.deepEqual([s.blocked, s.p2.blocked], [0, 0]);
    assert.equal(run.step.filter(event => event.type === 'hit').length, 1, 'one damage application rides the bite');
    assert.equal(s.dogSummon.active.player?.phase, 'hold');
    assert.ok(s.cooldowns.dogSummon.player > s.time, 'the bite still waits out the armed wait');
    assert.ok(s.worker.stun > 0, 'the grabbed opponent is held');
    // The hold ignores the victim's attack press until the release.
    step(round, idle(), pressLight());
    for (let i = 0; i < 30; i++) step(round);
    assert.equal(s.worker.action, null, 'the opponent cannot act while held');
    const release = stepUntil(round, events => events.some(event => event.type === 'dog' && event.dog?.phase === 'release'), 120);
    assert.equal(dogSteps(release.events, ['release'])[0]!.dog!.outcome, 'bite');
    assert.ok(release.events.some(event => event.type === 'dog' && event.dog?.phase === 'release'));
    for (let i = 0; i < 3; i++) step(round);
    step(round, idle(), pressLight());
    assert.equal(actionKind(s.worker), 'jab', 'the released opponent acts again');
    stepUntil(round, events => events.some(event => event.type === 'dog' && event.dog?.phase === 'leave'), 300);
    assert.equal(s.worker.hp, maxHp - expected, 'the tug never bites a second time');
    assert.equal(s.dogSummon.active.player, null, 'the dog leaves after the hold');
    round.dispose();
  }
});

test('jumping over the dog clears the bite with no health loss, in both directions', () => {
  for (const [name, p1X, p2X] of [['right', 600, 900], ['left', 900, 600]] as const) {
    const { round, s } = summonRound('p1', p1X, p2X);
    const maxHp = s.worker.hp;
    assert.equal(round.requestDogSummon('p1'), true, name);
    // Let the dog enter and close in, then jump over it: the contact sees an airborne body.
    stepUntil(round, events => events.some(event => event.type === 'dog' && event.dog?.phase === 'enter'), 120);
    while (Math.abs(s.dogSummon.active.player!.x - s.worker.x) > 430) step(round);
    step(round, idle(), jump());
    const run = stepUntil(round, events => events.some(event => event.type === 'dog' && event.dog?.phase === 'contact'), 120);
    const contact = dogContact(run.events);
    assert.equal(contact.dog!.outcome, 'cleared', name);
    assert.equal(contact.target, 'worker');
    assert.equal(s.worker.hp, maxHp, 'a cleared bite takes no health');
    assert.deepEqual([s.blocked, s.p2.blocked], [0, 0]);
    assert.ok(s.cooldowns.dogSummon.player > s.time, 'a miss still waits out the armed wait');
    assert.equal(s.worker.stun, 0, 'a cleared bite never holds the opponent');
    stepUntil(round, events => events.some(event => event.type === 'dog' && event.dog?.phase === 'leave'), 600);
    assert.equal(s.dogSummon.active.player, null);
    round.dispose();
  }
});

test('the p2 seat owns the same call and the dog targets the opposing p1 slot', () => {
  const { round, s } = summonRound('p2', 900, 600);
  const maxHp = s.player.hp;
  assert.deepEqual(round.dogOf('p2'), { available: true });
  assert.equal(round.requestDogSummon('p2'), true);
  const run = stepUntil(round, events => events.some(event => event.type === 'dog' && event.dog?.phase === 'contact'), 600);
  const contact = dogContact(run.events);
  assert.equal(contact.dog!.owner, 'worker');
  assert.equal(contact.target, 'player', 'the dog meets the seat opposite its caller');
  assert.equal(contact.dog!.outcome, 'bite');
  assert.equal(s.player.hp, maxHp - maxHp * .15);
  assert.ok(s.cooldowns.dogSummon.worker > s.time, 'the p2 seat waits out its own armed wait');
  assert.equal(s.dogSummon.active.player, null, 'the caller seat never owns the other dog');
  round.dispose();
});

test('a hit before the whistle cancels the call without spending it; after the whistle the dog still comes', () => {
  // Before: the Boxer's jab lands at ~80 ms, before the 100 ms fingers-to-lips boundary.
  {
    const { round, s } = summonRound('p1', 600, 900);
    const hp = s.player.hp;
    assert.equal(round.requestDogSummon('p1'), true);
    step(round, idle(), pressLight());
    const hit = stepUntil(round, events => events.some(event => event.type === 'hit'), 30);
    assert.ok(hit.index <= 12, `the jab lands before the whistle (step ${hit.index})`);
    assert.ok(s.player.hp < hp, 'the caller really took the hit');
    assert.equal(dogSteps(hit.events, ['cancel']).length, 1);
    assert.equal(dogSteps(hit.events, ['whistle']).length, 0, 'the whistle never began');
    assert.equal(s.cooldowns.dogSummon.player, 0, 'an interrupted call arms no wait');
    assert.equal(s.dogSummon.active.player, null);
    // The restored call is available again once the caller is back on his feet.
    for (let i = 0; i < 120 && !round.dogOf('p1').available; i++) step(round);
    assert.deepEqual(round.dogOf('p1'), { available: true });
    assert.equal(round.requestDogSummon('p1'), true, 'the next call starts');
    round.dispose();
  }
  // After: the jab lands after the whistle began; the dog is already on its way.
  {
    const { round, s } = summonRound('p1', 600, 900);
    assert.equal(round.requestDogSummon('p1'), true);
    const events: FightEvent[] = [];
    for (let i = 0; i < 13; i++) events.push(...step(round));
    assert.equal(s.dogSummon.active.player?.committed, true, 'the whistle has begun');
    step(round, idle(), pressLight());
    const hit = stepUntil(round, events => events.some(event => event.type === 'hit'), 30);
    events.push(...hit.events);
    assert.ok(hit.index >= 10, 'the hit lands after the whistle');
    const run = stepUntil(round, events => events.some(event => event.type === 'dog' && event.dog?.phase === 'contact'), 600);
    events.push(...run.events);
    assert.equal(dogSteps(events, ['whistle']).length, 1, 'the whistle began');
    assert.equal(dogSteps(events, ['cancel']).length, 0, 'a hit after the whistle cannot cancel the call');
    assert.equal(dogSteps(events, ['enter']).length, 1, 'the dog entered');
    assert.equal(dogContact(events).dog!.outcome, 'bite');
    assert.ok(s.cooldowns.dogSummon.player > s.time, 'the whistle armed the wait');
    round.dispose();
  }
});

test('pause freezes the call and the run; the resumed call produces exactly one dog', () => {
  // Pause inside the call, before the whistle.
  {
    const { round, s } = summonRound('p1');
    assert.equal(round.requestDogSummon('p1'), true);
    for (let i = 0; i < 6; i++) step(round);
    const before = s.dogSummon.active.player!.callTime;
    round.pause();
    for (let i = 0; i < 80; i++) step(round);
    assert.equal(s.dogSummon.active.player?.callTime, before, 'a paused call does not advance');
    assert.equal(s.dogSummon.active.player?.committed, false);
    assert.equal(s.cooldowns.dogSummon.player, 0, 'a paused call arms no wait');
    round.resume();
    const run = stepUntil(round, events => events.some(event => event.type === 'dog' && event.dog?.phase === 'contact'), 600);
    assert.equal(dogSteps(run.events, ['whistle']).length, 1, 'exactly one whistle');
    assert.equal(dogSteps(run.events, ['enter']).length, 1, 'exactly one dog');
    assert.equal(dogContact(run.events).dog!.outcome, 'bite');
    assert.ok(s.cooldowns.dogSummon.player > s.time, 'the resumed call waits out its wait');
    round.dispose();
  }
  // Pause mid-run: the dog keeps its progress and bites once.
  {
    const { round, s } = summonRound('p1');
    assert.equal(round.requestDogSummon('p1'), true);
    stepUntil(round, events => events.some(event => event.type === 'dog' && event.dog?.phase === 'enter'), 120);
    for (let i = 0; i < 20; i++) step(round);
    const dog = { ...s.dogSummon.active.player! };
    round.pause();
    for (let i = 0; i < 80; i++) step(round);
    assert.deepEqual(s.dogSummon.active.player, dog, 'pause keeps the dog exactly where it was');
    round.resume();
    const run = stepUntil(round, events => events.some(event => event.type === 'dog' && event.dog?.phase === 'contact'), 600);
    assert.equal(dogContact(run.events).dog!.outcome, 'bite');
    assert.equal(s.worker.hp, s.worker.maxHp * .85, 'one bite after the resume');
    assert.equal(dogSteps(run.events, ['contact']).length, 1);
    round.dispose();
  }
});

test('the same round calls again after the wait; a new round and the practice reset start clean', () => {
  const first = summonRound('p1');
  assert.equal(first.round.requestDogSummon('p1'), true);
  stepUntil(first.round, events => events.some(event => event.type === 'dog' && event.dog?.phase === 'contact'), 600);
  stepUntil(first.round, events => events.some(event => event.type === 'dog' && event.dog?.phase === 'leave'), 600);
  assert.equal(first.s.dogSummon.active.player, null);
  assert.equal(first.round.dogOf('p1').available, false, 'the running wait refuses the next call');
  assert.equal(first.round.requestDogSummon('p1'), false);
  first.round.dispose();
  // The next round is a new world with the call ready again.
  const next = summonRound('p1');
  assert.deepEqual(next.round.dogOf('p1'), { available: true }, 'the next round keeps the call ready');
  assert.equal(next.round.requestDogSummon('p1'), true);
  next.round.dispose();
  // The explicit practice reset removes a live dog and readies the wait.
  const practice = (() => {
    const match = legacyMatch(); match.p1 = 'dogOfficer'; match.p2 = 'boxer';
    const registry = fixtureRegistry();
    const session = new FightSession('street', true, createFightState('street', true, match, registry), undefined, undefined, registry);
    session.start();
    for (let i = 0; i < 240 && (session.state as unknown as Fight).phase !== 'fighting'; i++) session.stepFrame(idle());
    return session;
  })();
  const s = practice.state as unknown as Fight;
  assert.equal(practice.requestDogSummon('p1'), true);
  for (let i = 0; i < 20; i++) practice.stepFrame(idle());
  assert.equal(s.dogSummon.active.player !== null, true);
  stageFreePracticeMarks(s, false);
  assert.deepEqual(s.dogSummon, initialDogSummonState(), 'the practice reset removes the dog');
  // The wait the repeatable call rides expires inside the same round: the seat
  // calls successfully a second time (#644).
  const repeat = summonRound('p1');
  const rs = repeat.s;
  assert.equal(repeat.round.requestDogSummon('p1'), true);
  stepUntil(repeat.round, events => events.some(event => event.type === 'dog' && event.dog?.phase === 'leave'), 600);
  for (let i = 0; i < 1200 && rs.cooldowns.dogSummon.player > rs.time; i++) repeat.round.stepFrame({ p1: idle(), p2: idle() });
  assert.deepEqual(repeat.round.dogOf('p1'), { available: true }, 'the expired wait answers in the same round');
  assert.equal(repeat.round.requestDogSummon('p1'), true, 'the same seat calls twice in one round (#644)');
  repeat.round.dispose();
  practice.dispose();
});

/** The training fixture of the moment codec: the dog Officer drives p1, the idle dummy p2 is the target. */
function summonTraining(): { session: FightSession; s: Fight } {
  const match = legacyMatch(); match.p1 = 'dogOfficer'; match.p2 = 'boxer';
  const registry = fixtureRegistry();
  const session = new FightSession('street', true, createFightState('street', true, match, registry), undefined, undefined, registry);
  session.start();
  const s = session.state as unknown as Fight;
  for (let i = 0; i < 240 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
  assert.equal(s.phase, 'fighting');
  s.player.x = 600; s.worker.x = 900; s.player.facing = 1; s.worker.facing = -1;
  return { session, s };
}
const options = { speed: 1 as const, hitboxes: false };

test('a moment saved inside the call restores the same call and never starts a second dog', () => {
  const { session, s } = summonTraining();
  const registry = fixtureRegistry();
  assert.equal(session.requestDogSummon('p1'), true);
  for (let i = 0; i < 6; i++) session.stepFrame(idle());
  assert.equal(s.dogSummon.active.player?.phase, 'call');
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(s, options), { fighters: registry });
  assert.deepEqual(snapshot.state.dogSummon, s.dogSummon, 'the file carries the call phase');
  const restored = restoreTrainingSnapshot(snapshot);
  const rs = restored as unknown as Fight;
  assert.deepEqual(rs.dogSummon, s.dogSummon);
  assert.equal(sessionOf(restored).requestDogSummon('p1'), false, 'the live call refuses a second dog');
  let originalBites = 0, restoredBites = 0;
  for (let i = 0; i < 600; i++) {
    session.stepFrame(idle()); sessionOf(restored).stepFrame(idle());
    originalBites += s.events.filter(event => event.type === 'dog' && event.dog?.phase === 'contact' && event.dog.outcome === 'bite').length;
    restoredBites += rs.events.filter(event => event.type === 'dog' && event.dog?.phase === 'contact' && event.dog.outcome === 'bite').length;
    if (s.dogSummon.active.player === null && rs.dogSummon.active.player === null && originalBites && restoredBites) break;
  }
  assert.equal(originalBites, 1, 'the original call produces one dog');
  assert.equal(restoredBites, 1, 'the restored call continues the same dog');
  assert.equal(s.worker.hp, s.worker.maxHp - s.worker.maxHp * .15);
  assert.equal(rs.worker.hp, s.worker.hp, 'the restored bite takes the same single share');
  session.dispose();
  sessionOf(restored).dispose();
});

test('a moment saved inside the tug restores the hold and releases once, without a second bite', () => {
  const { session, s } = summonTraining();
  const registry = fixtureRegistry();
  assert.equal(session.requestDogSummon('p1'), true);
  for (let i = 0; i < 600 && s.dogSummon.active.player?.phase !== 'hold'; i++) session.stepFrame(idle());
  assert.equal(s.dogSummon.active.player?.phase, 'hold');
  assert.equal(s.worker.hp, s.worker.maxHp - s.worker.maxHp * .15);
  const snapshot = parseTrainingSnapshot(serializeTrainingSnapshot(s, options), { fighters: registry });
  assert.deepEqual(snapshot.state.dogSummon, s.dogSummon);
  const restored = restoreTrainingSnapshot(snapshot);
  const rs = restored as unknown as Fight;
  assert.equal(rs.dogSummon.active.player?.phase, 'hold', 'the tug clock and phase survive the file');
  assert.equal(rs.worker.hp, s.worker.hp, 'the bite damage is not refunded');
  assert.equal(sessionOf(restored).requestDogSummon('p1'), false, 'the held dog refuses a second call');
  let originalBites = 0, restoredBites = 0;
  for (let i = 0; i < 300; i++) {
    session.stepFrame(idle()); sessionOf(restored).stepFrame(idle());
    originalBites += s.events.filter(event => event.type === 'dog' && event.dog?.phase === 'contact' && event.dog.outcome === 'bite').length;
    restoredBites += rs.events.filter(event => event.type === 'dog' && event.dog?.phase === 'contact' && event.dog.outcome === 'bite').length;
    if (s.dogSummon.active.player === null && rs.dogSummon.active.player === null) break;
  }
  assert.equal(originalBites, 0, 'the hold never bites again in the original');
  assert.equal(restoredBites, 0, 'the restored hold never bites again');
  assert.equal(rs.worker.hp, s.worker.hp, 'the restored tug leaves the same health');
  assert.equal(s.worker.hp, s.worker.maxHp - s.worker.maxHp * .15);
  session.dispose();
  sessionOf(restored).dispose();
});

test('a moment file written before the dog loads full and idle, and a bad section rejects the file', () => {
  const { session, s } = summonTraining();
  const registry = fixtureRegistry();
  const text = serializeTrainingSnapshot(s, options);
  const legacy = JSON.parse(text) as { state: Record<string, unknown> };
  delete legacy.state.dogSummon;
  const parsed = parseTrainingSnapshot(JSON.stringify(legacy), { fighters: registry });
  assert.deepEqual(parsed.state.dogSummon, initialDogSummonState(), 'a pre-dog file loads full and idle');
  const restored = restoreTrainingSnapshot(parsed) as unknown as Fight;
  assert.deepEqual(restored.dogSummon, initialDogSummonState());
  type DogFileSummon = { owner: string; target: string; phase: string; time: number; callTime: number; x: number; facing: number; committed: boolean; outcome: string | null };
  type DogFile = { active: { player: DogFileSummon | null; worker: DogFileSummon | null } };
  type MomentFile = { state: { dogSummon: DogFile } };
  const base = (): MomentFile => JSON.parse(serializeTrainingSnapshot(s, options)) as MomentFile;
  const good = base();
  good.state.dogSummon = {
    active: {
      player: { owner: 'player', target: 'worker', phase: 'run', time: 0, callTime: .26, x: 100, facing: 1, committed: true, outcome: null },
      worker: null,
    },
  };
  assert.deepEqual(parseTrainingSnapshot(JSON.stringify(good), { fighters: registry }).state.dogSummon, good.state.dogSummon,
    'a committed run is a valid moment');
  const cases: Array<[string, (dog: DogFile) => void]> = [
    ['a stale call count', dog => { (dog as unknown as Record<string, unknown>).calls = { player: 0, worker: 1 }; }],
    ['a run before the whistle', dog => { dog.active.player!.committed = false; }],
    ['a hold without its outcome', dog => { dog.active.player!.phase = 'hold'; dog.active.player!.outcome = null; dog.active.player!.callTime = .34; }],
    ['a target that is the owner', dog => { dog.active.player!.target = 'player'; }],
    ['an unknown phase', dog => { dog.active.player!.phase = 'fetch'; }],
  ];
  for (const [name, mutate] of cases) {
    const file = base();
    file.state.dogSummon = {
      active: {
        player: { owner: 'player', target: 'worker', phase: 'run', time: 0, callTime: .26, x: 100, facing: 1, committed: true, outcome: null },
        worker: null,
      },
    };
    mutate(file.state.dogSummon);
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(file), { fighters: registry }), SnapshotError, name);
  }
  session.dispose();
});

type FileSummon = { owner: string; target: string; phase: string; time: number; callTime: number; x: number; facing: number; committed: boolean; outcome: string | null };
type FileDogSection = { active: { player: FileSummon | null; worker: FileSummon | null } };
type FileWithDog = { state: { worker: { x: number }; dogSummon: FileDogSection } };

/** A frozen training moment of one lineup, written by the current build. */
function momentOf(match: MatchConfig, registry: FighterRegistry): { session: FightSession; s: Fight; text: string } {
  const session = new FightSession('street', true, createFightState('street', true, match, registry), undefined, undefined, registry);
  session.start();
  const s = session.state as unknown as Fight;
  for (let i = 0; i < 240 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
  assert.equal(s.phase, 'fighting');
  s.player.x = 600; s.worker.x = 860; s.player.facing = 1; s.worker.facing = -1;
  return { session, s, text: serializeTrainingSnapshot(s, options) };
}

/** Writes one otherwise valid live summon of the given phase into a moment file of the given seat. */
function withLiveSummon(text: string, owner: 'player' | 'worker', phase: 'call' | 'run' | 'hold'): string {
  const file = JSON.parse(text) as FileWithDog;
  const committed = phase !== 'call';
  file.state.dogSummon.active[owner] = {
    owner, target: owner === 'player' ? 'worker' : 'player', phase, time: .1, callTime: committed ? .34 : .1,
    x: file.state.worker.x - 100, facing: 1, committed, outcome: phase === 'hold' ? 'bite' : null,
  };
  return JSON.stringify(file);
}

test('a live summon is refused when the saved lineup grants no call to its owner (#602)', () => {
  const registry = fixtureRegistry();
  const shipped = momentOf(legacyMatch(), FIGHTERS);
  const officerHero = momentOf({ p1: 'dogOfficer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } }, registry);
  const officerDummy = momentOf({ p1: 'boxer', p2: 'dogOfficer', controllers: { p1: 'human', p2: 'ai' } }, registry);
  // Neither shipped seat declares the call: the same otherwise valid summon is refused in both seats.
  for (const [owner, character] of [['player', 'boxer'], ['worker', 'worker']] as const) {
    for (const phase of ['call', 'run', 'hold'] as const) {
      const file = withLiveSummon(shipped.text, owner, phase);
      assert.throws(() => parseTrainingSnapshot(file), SnapshotError, `${owner}/${phase}`);
      assert.throws(() => parseTrainingSnapshot(file), /нет способности «dogSummon»/, `${owner}/${phase}`);
      assert.throws(() => parseTrainingSnapshot(file), new RegExp(`«${character}»`), `${owner}/${phase} names the occupant`);
    }
  }
  // The granted seat keeps every phase; the seat beside it in the same file stays refused.
  for (const phase of ['call', 'run', 'hold'] as const) {
    const hero = parseTrainingSnapshot(withLiveSummon(officerHero.text, 'player', phase), { fighters: registry });
    assert.equal(hero.state.dogSummon.active.player?.phase, phase, `the granted hero seat keeps the ${phase}`);
    assert.throws(() => parseTrainingSnapshot(withLiveSummon(officerHero.text, 'worker', phase), { fighters: registry }),
      /нет способности «dogSummon»/, `the ungranted dummy seat refuses the ${phase}`);
    const dummy = parseTrainingSnapshot(withLiveSummon(officerDummy.text, 'worker', phase), { fighters: registry });
    assert.equal(dummy.state.dogSummon.active.worker?.phase, phase, `the granted dummy seat keeps the ${phase}`);
    assert.throws(() => parseTrainingSnapshot(withLiveSummon(officerDummy.text, 'player', phase), { fighters: registry }),
      /нет способности «dogSummon»/, `the ungranted hero seat refuses the ${phase}`);
  }
  // A granted moment still restores the live summon.
  const restored = restoreTrainingSnapshot(parseTrainingSnapshot(withLiveSummon(officerHero.text, 'player', 'hold'), { fighters: registry })) as unknown as Fight;
  assert.equal(restored.dogSummon.active.player?.phase, 'hold');
  // A compatible file without the section still restores with idle summons.
  const withoutSection = JSON.parse(shipped.text) as { state: Record<string, unknown> };
  delete withoutSection.state.dogSummon;
  const idleFile = parseTrainingSnapshot(JSON.stringify(withoutSection));
  assert.deepEqual(idleFile.state.dogSummon, initialDogSummonState(), 'a file without the section loads idle');
  assert.deepEqual((restoreTrainingSnapshot(idleFile) as unknown as Fight).dogSummon, initialDogSummonState());
  // The count the cap carried is gone: a stale section rejects the whole file (#644).
  const staleCalls = JSON.parse(shipped.text) as { state: { dogSummon: Record<string, unknown> } };
  staleCalls.state.dogSummon.calls = { player: 0, worker: 1 };
  assert.throws(() => parseTrainingSnapshot(JSON.stringify(staleCalls)), /неизвестное поле «calls»/,
    'the removed call count is no part of any compatible moment');
  // The refusal adopts nothing: the frozen moment keeps its lineup, its health and no live summon on resume.
  const hp = shipped.s.worker.hp;
  assert.throws(() => parseTrainingSnapshot(withLiveSummon(shipped.text, 'player', 'run')), /нет способности «dogSummon»/);
  for (let i = 0; i < 360; i++) shipped.session.stepFrame(idle());
  assert.deepEqual(shipped.s.dogSummon, initialDogSummonState(), 'the refused file leaves no live summon behind');
  assert.equal(shipped.s.worker.hp, hp, 'nothing bites after the refusal');
  assert.deepEqual(shipped.s.match, legacyMatch(), 'the active lineup is untouched');
  shipped.session.dispose(); officerHero.session.dispose(); officerDummy.session.dispose();
});
