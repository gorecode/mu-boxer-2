import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FightSession } from '../src/fight/session.ts';
import { type Fight, type FightEvent, type MatchConfig } from '../src/fight/model.ts';
import { createFightState } from '../src/fight/state.ts';
import { cooldownSpecialOf, resetCooldownState } from '../src/fight/cooldowns.ts';
import { dogSummonCalling } from '../src/fight/dog.ts';
import { AbilityGate } from '../src/fight/abilities.ts';
import { defineFighterRegistry, FIGHTERS, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { officerApproachAbove } from '../src/fight/officer-brain.ts';

const idle = (): FightInput => idleFightInput();
const holdBlock = (): FightInput => ({ ...idle(), held: { left: false, right: false, down: false, up: false, block: true } });
const holdDown = (): FightInput => ({ ...idle(), held: { left: false, right: false, down: true, up: false, block: false } });

/** The registry of these fixtures: the production Officer against the Boxer. */
const fixtureRegistry = (): FighterRegistry =>
  defineFighterRegistry([FIGHTERS.descriptor('officer') as FighterDescriptor, FIGHTERS.descriptor('boxer') as FighterDescriptor]);

/** A training session with the granted Officer in the human seat against the idle boxer dummy. */
function officerTraining(): { session: FightSession; s: Fight } {
  const match: MatchConfig = { p1: 'officer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const fighters = fixtureRegistry();
  const session = new FightSession('street', true, createFightState('street', true, match, fighters), undefined, undefined, fighters);
  session.start();
  const s = session.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
  assert.equal(s.phase, 'fighting');
  return { session, s };
}

/** Steps the training session until the seat's shot release; returns the release event. */
function sessionRelease(session: FightSession, s: Fight, owner: 'player' | 'worker'): FightEvent {
  for (let i = 0; i < 120; i++) {
    session.stepFrame(idle());
    const event = (s.events as FightEvent[]).find(current => current.type === 'shot' && current.shot?.phase === 'release' && current.shot?.owner === owner);
    if (event) return event;
  }
  return assert.fail('the expected release never came');
}
/** Requests the training seat's straight shot and rides to its release. */
function fireAndReleaseP1(session: FightSession, s: Fight): FightEvent {
  assert.equal(session.requestShot('p1'), true);
  return sessionRelease(session, s, 'player');
}
/** Steps the training session until the human seat's shot timer expires. */
function waitOutSession(session: FightSession, s: Fight): void {
  for (let i = 0; i < 300 && s.cooldowns.shot.player > s.time; i++) session.stepFrame(idle());
  assert.ok(s.cooldowns.shot.player <= s.time, 'the shot wait expired on the fight clock');
}
/** Steps the training session until the given dog phase is seen. */
function stepUntilDog(session: FightSession, s: Fight, phase: string): void {
  for (let i = 0; i < 120; i++) {
    session.stepFrame(idle());
    if ((s.events as FightEvent[]).some(event => event.type === 'dog' && event.dog?.phase === phase)) return;
  }
  assert.fail(`the ${phase} step never came`);
}

/** Starts a round past its countdown; both seats are human unless a controller says otherwise. */
function begin(round: PvPRound): Fight {
  round.start();
  const s = round.state as unknown as Fight;
  const step = (): void => round.p2Controller === 'ai' ? round.stepCpuRound(idle()) : round.stepFrame({ p1: idle(), p2: idle() });
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) step();
  assert.equal(s.phase, 'fighting');
  return s;
}
/** Steps a two-human round once and returns that step's events. */
const step = (round: PvPRound, p1: FightInput = idle(), p2: FightInput = idle()): FightEvent[] => {
  round.stepFrame({ p1, p2 });
  return (round.state as unknown as Fight).events as FightEvent[];
};
/** Steps until the predicate sees the events of one step; returns that step. */
function stepUntil(round: PvPRound, want: (events: FightEvent[]) => boolean, max = 600, p2: FightInput = idle()): FightEvent[] {
  for (let i = 0; i < max; i++) {
    const events = round.p2Controller === 'ai'
      ? (() => { round.stepCpuRound(idle()); return (round.state as unknown as Fight).events as FightEvent[]; })()
      : step(round, idle(), p2);
    if (want(events)) return events;
  }
  return assert.fail('the expected step never came');
}
/** Places the pair facing each other at the given world x's, clear of every body. */
function place(s: Fight, p1X: number, p2X: number): void {
  s.player.x = p1X; s.worker.x = p2X;
  s.player.facing = p2X >= p1X ? 1 : -1; s.worker.facing = p1X >= p2X ? 1 : -1;
  s.player.knockback = 0; s.worker.knockback = 0; s.player.velocity = 0; s.worker.velocity = 0;
}
/** Requests the seat's straight shot and steps to its one release; returns the release event. */
function fireAndRelease(round: PvPRound, seat: 'p1' | 'p2', p2: FightInput = idle()): FightEvent {
  assert.equal(round.requestShot(seat), true, `the shot request of ${seat} must start`);
  const events = stepUntil(round, current => current.some(event => event.type === 'shot' && event.shot?.phase === 'release' && event.shot?.owner === (seat === 'p1' ? 'player' : 'worker')), 600, p2);
  return events.find(event => event.type === 'shot' && event.shot?.phase === 'release')!;
}
const slotOf = (seat: 'p1' | 'p2'): 'player' | 'worker' => seat === 'p1' ? 'player' : 'worker';
/** Steps the round until the seat's timer expires on the unfrozen clock. */
const waitOut = (round: PvPRound, s: Fight, seat: 'p1' | 'p2', special: 'shot' | 'dogSummon', max = 1200): void => {
  for (let i = 0; i < max && s.cooldowns[special][slotOf(seat)] > s.time; i++) {
    if (round.p2Controller === 'ai') round.stepCpuRound(idle());
    else round.stepFrame({ p1: idle(), p2: idle() });
  }
  assert.ok(s.cooldowns[special][slotOf(seat)] <= s.time, `the ${special} wait of ${seat} expired on the fight clock`);
};

test('the cooldown mapping is opt-in: only the two specials carry a timer', () => {
  assert.equal(cooldownSpecialOf('shot'), 'shot');
  assert.equal(cooldownSpecialOf('shotDown'), 'shot', 'both aims share the one shot timer');
  assert.equal(cooldownSpecialOf('dogSummon'), 'dogSummon');
  assert.equal(cooldownSpecialOf('jab'), null, 'an ordinary strike carries no cooldown');
  assert.equal(cooldownSpecialOf('dirtFlick'), null);
  assert.equal(cooldownSpecialOf('walk'), null);
  assert.equal(cooldownSpecialOf('dash'), null);
});

test('an ability with no configured cooldown never gates, on both seats', () => {
  const gate = new AbilityGate();
  const s = createFightState('street', false, { p1: 'boxer', p2: 'worker', controllers: { p1: 'human', p2: 'ai' } });
  s.phase = 'fighting'; s.countdown = 0;
  assert.equal(gate.allows(s, 'p1', 'jab'), true);
  assert.equal(gate.allows(s, 'p2', 'poke'), true);
  // Even armed timers of both specials cannot touch an ungated ability.
  s.cooldowns.shot.player = s.time + 5;
  s.cooldowns.dogSummon.player = s.time + 5;
  s.cooldowns.shot.worker = s.time + 5;
  assert.equal(gate.allows(s, 'p1', 'jab'), true, 'the ungated jab ignores the armed shot timer');
  assert.equal(gate.allows(s, 'p2', 'poke'), true, 'the ungated poke ignores the armed timers');
  assert.equal(gate.allows(s, 'p1', 'shot'), false, 'the same armed timer still refuses the shot');
});

test('the human seat waits out one shared shot cooldown across both aims, and early input spends nothing', () => {
  const { session, s } = officerTraining();
  const release = fireAndReleaseP1(session, s);
  assert.equal(release.shot!.ammo, combatData.shot.magazine - 1, 'the release spent one cartridge');
  assert.ok(s.cooldowns.shot.player > s.time, 'the release armed the seat\'s own wait');
  assert.equal(s.cooldowns.shot.worker, 0, 'the other seat stays ready');
  assert.equal(s.cooldowns.dogSummon.player, 0, 'the shot spends no dog cooldown');
  // Early input: refused, no action, no event, no cartridge spend.
  const ammo = s.shot.ammo.player;
  const eventsBefore = (s.events as FightEvent[]).length;
  assert.equal(session.requestShot('p1'), false, 'the straight aim waits');
  assert.equal(session.requestShotDown('p1'), false, 'the down aim shares the wait');
  assert.equal(session.shotOf('p1').available, false, 'the read-only contract answers the same gate');
  assert.equal(s.shot.ammo.player, ammo, 'the refused early input spends no cartridge');
  assert.equal((s.events as FightEvent[]).length, eventsBefore, 'the refusal emits nothing');
  // The running clip is the release's own; once it holsters, no second action appeared.
  for (let i = 0; i < 60 && s.player.action !== null; i++) session.stepFrame(idle());
  assert.equal(s.player.action, null, 'the refusal started no extra shot action');
  // Expiry: after the catalog wait the seat asks again, either aim.
  waitOutSession(session, s);
  assert.equal(session.requestShotDown('p1'), true, 'the expired timer answers the down aim too');
  const second = sessionRelease(session, s, 'player');
  assert.equal(second.shot!.kind, 'shotDown', 'the shared timer counts the down aim like the straight one');
  assert.equal(s.shot.ammo.player, ammo - 1, 'the second release spent from the same magazine');
  session.dispose();
});

test('a refused aim switch never resets or extends the running wait', () => {
  const { session, s } = officerTraining();
  fireAndReleaseP1(session, s);
  const armedAt = s.cooldowns.shot.player;
  for (let i = 0; i < 60 && s.time < armedAt - 1 / 120; i++) session.stepFrame(idle());
  assert.ok(s.cooldowns.shot.player > s.time, 'the wait still runs');
  assert.equal(session.requestShotDown('p1'), false, 'the other aim waits for the same timer');
  assert.equal(session.requestShot('p1'), false);
  assert.equal(s.cooldowns.shot.player, armedAt, 'a refused aim switch never moves the deadline');
  waitOutSession(session, s);
  assert.equal(session.requestShot('p1'), true, 'the expired timer answers the straight aim');
  session.dispose();
});

test('each seat owns its timers: one seat\'s release leaves the other seat ready', () => {
  const round = createPvPRound({ p1: 'officer', p2: 'officer' }, fixtureRegistry());
  const s = begin(round);
  // Both guns start beyond each other's reach, far enough that even the opposing
  // silhouette cannot meet the clipped sweep: the releases miss, so no reaction
  // muddies which gate answers.
  place(s, 200, 1200);
  assert.deepEqual(round.shotOf('p2'), { ammo: combatData.shot.magazine, available: true });
  const first = fireAndRelease(round, 'p1');
  assert.equal(first.shot!.outcome, undefined, 'the release leaves the outcome to the flight');
  const farEnd = stepUntil(round, current => current.some(event => event.type === 'shot' && event.shot?.phase === 'expire'));
  assert.equal(farEnd.find(event => event.type === 'shot')!.shot!.outcome, 'miss', 'the far flight missed');
  assert.ok(s.cooldowns.shot.player > s.time, 'the shooting seat waits');
  assert.equal(s.cooldowns.shot.worker, 0, 'the other seat carries no wait');
  assert.equal(round.shotOf('p2').available, true, 'the other seat may ask at once');
  assert.equal(round.requestShot('p2'), true, 'the other seat\'s request is granted');
  const second = stepUntil(round, current => current.some(event => event.type === 'shot' && event.shot?.phase === 'release' && event.shot?.owner === 'worker'));
  assert.equal(second.find(event => event.shot?.phase === 'release' && event.shot?.owner === 'worker')!.shot!.ammo, combatData.shot.magazine - 1);
  assert.ok(s.cooldowns.shot.worker > s.time, 'the second seat armed its own wait');
  round.dispose();
});

test('interrupted windup loses the window and spends neither cartridge nor cooldown', () => {
  const { session, s } = officerTraining();
  assert.equal(session.requestShot('p1'), true);
  // Ride part-way into the windup, then interrupt the shooter before the boundary.
  for (let i = 0; i < 10; i++) session.stepFrame(idle());
  assert.ok(s.shot.pending.player, 'the release window is armed');
  assert.equal(s.cooldowns.shot.player, 0, 'a started windup spends no cooldown yet');
  s.player.stun = .3;
  const ammo = s.shot.ammo.player;
  for (let i = 0; i < 30; i++) session.stepFrame(idle());
  assert.equal(s.shot.pending.player, null, 'the interrupted window disarmed');
  assert.equal(s.shot.ammo.player, ammo, 'the interrupted start spent no cartridge');
  assert.equal(s.cooldowns.shot.player, 0, 'the interrupted start spent no cooldown');
  // The seat is free to ask again at once, and the retry releases normally.
  for (let i = 0; i < 90 && s.player.stun > 0; i++) session.stepFrame(idle());
  assert.equal(session.requestShot('p1'), true, 'the seat asks again right after the interruption');
  sessionRelease(session, s, 'player');
  assert.ok(s.cooldowns.shot.player > s.time, 'only the confirmed release armed the wait');
  session.dispose();
});

test('a hit, a guarded shot and a miss each count after their commit', () => {
  const round = createPvPRound({ p1: 'officer', p2: 'boxer' }, fixtureRegistry());
  const s = begin(round);
  const ammoAt = (): number => s.shot.ammo.player;
  // A clean hit counts.
  fireAndRelease(round, 'p1');
  assert.ok(s.cooldowns.shot.player > s.time, 'the hit armed the wait');
  waitOut(round, s, 'p1', 'shot');
  // A guarded shot counts even when the defender's guard holds.
  const guardAmmo = ammoAt();
  const guarded = fireAndRelease(round, 'p1', holdBlock());
  assert.equal(guarded.shot!.outcome, undefined, 'the guard state is read at arrival');
  const guardedArrival = stepUntil(round, current => current.some(event => event.type === 'block'), 200, holdBlock());
  assert.equal(guardedArrival.find(event => event.type === 'shot' && event.shot?.phase === 'contact')!.shot!.outcome, 'blocked', 'the facing guard met the high line');
  assert.equal(s.worker.guard, 65);
  assert.equal(ammoAt(), guardAmmo - 1, 'the guarded release still spent one cartridge');
  assert.ok(s.cooldowns.shot.player > s.time, 'the guarded release armed the wait');
  waitOut(round, s, 'p1', 'shot');
  // A miss counts: the crouch slips under the high line.
  const missAmmo = ammoAt();
  const missed = fireAndRelease(round, 'p1', holdDown());
  assert.equal(missed.shot!.outcome, undefined, 'the crouch is read at arrival');
  const crouchEnd = stepUntil(round, current => current.some(event => event.type === 'shot' && event.shot?.phase === 'expire'), 200, holdDown());
  assert.equal(crouchEnd.find(event => event.type === 'shot' && event.shot?.phase === 'expire')!.shot!.outcome, 'miss', 'the crouch slipped under the high line');
  assert.equal(ammoAt(), missAmmo - 1, 'the missed release still spent one cartridge');
  assert.ok(s.cooldowns.shot.player > s.time, 'the miss armed the wait');
  round.dispose();
});

test('the dog whistle arms an independent timer and a canceled call spends none', () => {
  const round = createPvPRound({ p1: 'officer', p2: 'boxer' }, fixtureRegistry());
  const s = begin(round);
  place(s, 600, 900);
  assert.equal(round.requestDogSummon('p1'), true);
  assert.ok(s.dogSummon.active.player, 'the call sequence started');
  assert.equal(s.cooldowns.dogSummon.player, 0, 'a started call spends no cooldown yet');
  // A hit before the whistle cancels the whole call.
  for (let i = 0; i < 8; i++) round.stepFrame({ p1: idle(), p2: idle() });
  s.player.stun = .3;
  const canceled = stepUntil(round, current => current.some(event => event.type === 'dog' && event.dog?.phase === 'cancel'));
  assert.ok(canceled, 'the interrupted call canceled');
  assert.equal(s.dogSummon.active.player, null, 'the canceled call left no dog');
  assert.equal(s.cooldowns.dogSummon.player, 0, 'a canceled call spent no cooldown');
  assert.equal(s.cooldowns.shot.player, 0, 'the dog start spent no shot cooldown');
  // The clean call: the whistle is the commit that arms the dog timer.
  for (let i = 0; i < 90 && s.player.stun > 0; i++) round.stepFrame({ p1: idle(), p2: idle() });
  assert.equal(round.requestDogSummon('p1'), true, 'the freed caller asks again');
  stepUntil(round, current => current.some(event => event.type === 'dog' && event.dog?.phase === 'whistle'));
  assert.ok(s.cooldowns.dogSummon.player > s.time, 'the whistle armed the dog timer');
  assert.equal(s.cooldowns.shot.player, 0, 'the dog timer left the shot timer untouched');
  assert.equal(round.dogOf('p1').available, false, 'the running timer refuses the next call');
  const whistles = (s.events as FightEvent[]).filter(event => event.type === 'dog' && event.dog?.phase === 'whistle').length;
  assert.equal(round.requestDogSummon('p1'), false, 'the early call request is refused');
  assert.equal((s.events as FightEvent[]).filter(event => event.type === 'dog' && event.dog?.phase === 'whistle').length, whistles,
    'no extra whistle rode the refused request');
  // A shot during the dog wait works once the caller is back in stance, and touches only its own timer.
  for (let i = 0; i < 60 && dogSummonCalling(s, 'p1'); i++) round.stepFrame({ p1: idle(), p2: idle() });
  const dogDeadline = s.cooldowns.dogSummon.player;
  fireAndRelease(round, 'p1');
  assert.ok(s.cooldowns.shot.player > s.time, 'the shot armed its own timer');
  assert.equal(s.cooldowns.dogSummon.player, dogDeadline, 'the shot never moved the dog timer');
  // The dog timer expires only after its own setting; the dog itself left long before.
  waitOut(round, s, 'p1', 'dogSummon');
  assert.equal(s.dogSummon.active.player, null, 'the live dog left long before the timer ran out');
  assert.equal(round.dogOf('p1').available, true, 'the expired timer answers the next call');
  assert.equal(round.requestDogSummon('p1'), true, 'the seat calls again in the same round');
  round.dispose();
});

test('pause and hitstop freeze the cooldown with the world', () => {
  const { session, s } = officerTraining();
  fireAndReleaseP1(session, s);
  // Hitstop: half a second of frozen steps spends none of the wait.
  const remaining = s.cooldowns.shot.player - s.time;
  s.player.stop = .5; s.worker.stop = .5; s.hitstop = .5;
  for (let i = 0; i < 60; i++) session.stepFrame(idle());
  assert.equal(s.cooldowns.shot.player - s.time, remaining, 'hitstop spent none of the wait');
  // Pause: the deadline stands, and no attempt sneaks in.
  const deadline = s.cooldowns.shot.player;
  session.pause();
  session.resume();
  assert.equal(s.cooldowns.shot.player, deadline, 'pause keeps the deadline');
  // The full remaining fight time passes before the seat asks again.
  waitOutSession(session, s);
  assert.equal(session.requestShot('p1'), true, 'the expired timer answers');
  session.dispose();
});

test('the practice reset readies both specials of both seats', () => {
  const { session, s } = officerTraining();
  fireAndReleaseP1(session, s);
  for (let i = 0; i < 60 && s.player.action !== null; i++) session.stepFrame(idle());
  assert.ok(s.cooldowns.shot.player > s.time, 'the release armed the wait');
  resetCooldownState(s);
  assert.deepEqual(s.cooldowns, { shot: { player: 0, worker: 0 }, dogSummon: { player: 0, worker: 0 }, brickToss: { player: 0, worker: 0 }, starlight: { player: 0, worker: 0 } }, 'the reset readies every timer');
  assert.equal(session.shotOf('p1').available, true, 'the readied seat may ask again');
  // The reset readies the dog timer too, even while it is running.
  assert.equal(session.requestDogSummon('p1'), true, 'the fixture calls the dog');
  stepUntilDog(session, s, 'whistle');
  assert.ok(s.cooldowns.dogSummon.player > s.time, 'the dog timer runs before the reset');
  resetCooldownState(s);
  assert.deepEqual(s.cooldowns, { shot: { player: 0, worker: 0 }, dogSummon: { player: 0, worker: 0 }, brickToss: { player: 0, worker: 0 }, starlight: { player: 0, worker: 0 } }, 'the reset readies every timer');
  session.dispose();
});

test('the CPU repositions while its special is unavailable and fires again only after expiry', () => {
  const round = createPvPRound({ p1: 'boxer', p2: 'officer', p2Controller: 'ai' });
  const s = begin(round);
  s.cooldowns.dogSummon.worker = s.time + 1e6; // the dog call has its own coverage; keep this cadence isolated
  // Let the CPU release once inside his band, then push the boxer beyond the approach band.
  place(s, s.worker.x - 420, s.worker.x);
  fireAndRelease(round, 'p2');
  assert.ok(s.cooldowns.shot.worker > s.time, 'the CPU release armed its own wait');
  place(s, s.worker.x - (officerApproachAbove + 60), s.worker.x);
  s.player.invulnerable = 5;
  const before = s.worker.x;
  let releases = 0;
  for (let i = 0; i < 90 && s.cooldowns.shot.worker > s.time; i++) {
    round.stepCpuRound(idle());
    releases += (s.events as FightEvent[]).filter(event => event.type === 'shot' && event.shot?.phase === 'release' && event.shot?.owner === 'worker').length;
  }
  assert.equal(releases, 0, 'the CPU invented no release inside the wait');
  assert.notEqual(s.worker.x, before, 'the CPU kept repositioning while the special was unavailable');
  assert.ok(s.cooldowns.shot.worker > s.time, 'the walk filled the wait without spending it');
  // After expiry the special is reachable again: restore the band, the CPU releases.
  s.player.invulnerable = 0;
  place(s, s.worker.x - 420, s.worker.x);
  const events = stepUntil(round, current => current.some(event => event.type === 'shot' && event.shot?.phase === 'release' && event.shot?.owner === 'worker'), 600);
  assert.ok(events.some(event => event.type === 'shot' && event.shot?.phase === 'release'), 'the expired wait answers the CPU request again');
  round.dispose();
});

/** Rides past the shared wait to the seat's next confirmed release; returns that release moment on the fight clock. */
function nextReleaseMoment(session: FightSession, s: Fight, aim: 'straight' | 'down'): number {
  waitOutSession(session, s);
  assert.equal(aim === 'straight' ? session.requestShot('p1') : session.requestShotDown('p1'), true, 'the expired timer answers the next aim');
  sessionRelease(session, s, 'player');
  return s.time;
}

test('the retuned cadence spaces confirmed releases by the shared wait at close and mid range (#645)', () => {
  // The measured release-to-release gap is the tuned wait plus the clip windup,
  // quantized by the fixed step: the request answers on the expiry step and the
  // boundary crosses within a step of its authored 190 ms.
  const earliest = combatData.cooldowns.shot + combatData.shot.release;
  const latest = earliest + 2 / 120;
  // Close band, aim switch to the descending line for the second release.
  const close = (): number => {
    const { session, s } = officerTraining();
    place(s, s.worker.x - 420, s.worker.x);
    fireAndReleaseP1(session, s);
    const first = s.time;
    const gap = nextReleaseMoment(session, s, 'down') - first;
    session.dispose();
    return gap;
  };
  // Mid band, the second release stays on the straight aim.
  const mid = (): number => {
    const { session, s } = officerTraining();
    place(s, s.worker.x - 700, s.worker.x);
    fireAndReleaseP1(session, s);
    const first = s.time;
    const gap = nextReleaseMoment(session, s, 'straight') - first;
    session.dispose();
    return gap;
  };
  for (const [band, gap] of [['close', close()], ['mid', mid()]] as const) {
    assert.ok(gap >= combatData.cooldowns.shot, `the ${band}-band cadence never beats the tuned wait`);
    assert.ok(gap <= latest, `the ${band}-band cadence is the tuned wait plus one windup (${earliest} s), got ${gap}`);
  }
  assert.equal(close(), mid(), 'switching aims never changes the release cadence');
});

