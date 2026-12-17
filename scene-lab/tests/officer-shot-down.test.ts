import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { defineFighterRegistry, FIGHTERS, type FighterDescriptor, type FighterRegistry } from '../src/fight/fighters.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FightSession } from '../src/fight/session.ts';
import { copyTraining, stepFight, type Fight, type FightEvent } from '../src/fight/model.ts';
import { createFightState, legacyMatch, idleInput as bareIdleInput } from '../src/fight/state.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { shotContact } from '../src/fight/shot.ts';
import { officerShotDownOpportunity, officerShotOpportunity } from '../src/fight/officer-brain.ts';
import type { CombatContext } from '../src/fight/context.ts';
import type { MatchConfig } from '../src/fight/types.ts';

const idle = (): FightInput => idleFightInput();

/**
 * The owned, art-complete fixture of both aims (#520, #522): the Officer's control
 * family and measured geometry with the two shot grants. The descending aim shares
 * B's clip phases around its own approved down-aim key.
 */
const ARMED_OFFICER: FighterDescriptor = {
  id: 'armedOfficer',
  vitals: 'worker',
  control: 'worker',
  geometry: 'officer',
  art: { spriteSet: 'officer', idle: { poses: [0, 1], durationsMs: [730, 590] }, walk: { poses: [2, 3, 4, 5, 6, 7], stride: 389 }, reactions: 'idle' },
  commands: [],
  grants: ['shot', 'shotDown'],
  policy: 'officer',
  getup: 'natural',
  publication: { state: 'released' },
  roster: false,
  name: { key: 'officer' },
  portrait: 'art/fight/officer-0.webp',
};
const fixtureRegistry = (): FighterRegistry =>
  defineFighterRegistry([ARMED_OFFICER, FIGHTERS.descriptor('boxer') as FighterDescriptor]);

const slot = (s: Fight, seat: 'p1' | 'p2'): Fight['player'] => (seat === 'p1' ? s.player : s.worker) as Fight['player'];
const holdDown = (): FightInput => ({ ...idle(), held: { left: false, right: false, down: true, up: false, block: false } });
const holdDownBlock = (): FightInput => ({ ...idle(), held: { left: false, right: false, down: true, up: false, block: true } });

/** Starts the round and steps past the countdown; the returned state is the mutable test fixture. */
function begin(round: PvPRound): Fight {
  round.start();
  const s = round.state as unknown as Fight;
  const step = (): void => round.p2Controller === 'ai' ? round.stepCpuRound(idle()) : round.stepFrame({ p1: idle(), p2: idle() });
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) step();
  assert.equal(s.phase, 'fighting');
  return s;
}
/** Steps the round (matching its controller) until the predicate sees the per-step event list. */
function stepUntil(round: PvPRound, want: (events: FightEvent[]) => boolean, max = 90,
  frames?: { p1?: FightInput; p2?: FightInput }): { index: number; events: FightEvent[] } {
  const step = (): void => {
    if (round.p2Controller === 'ai') round.stepCpuRound(frames?.p1 ?? idle());
    else round.stepFrame({ p1: frames?.p1 ?? idle(), p2: frames?.p2 ?? idle() });
  };
  for (let i = 1; i <= max; i++) {
    step();
    const events = (round.state as unknown as Fight).events as FightEvent[];
    if (want(events)) return { index: i, events };
  }
  return assert.fail('the expected step never came');
}

/** The session-level step until helper for training fixtures: one p1 sample per step. */
function sessionRound(session: FightSession): PvPRound {
  const adapter = {
    get state() { return session.state; },
    get p2Controller() { return 'ai' as const; },
    stepCpuRound: (frame: FightInput): void => { session.stepFrame(frame); },
  };
  return adapter as unknown as PvPRound;
}

/** Places the pair at an exact root spacing with the shooter on the given seat. */
function stage(s: Fight, shooter: 'p1' | 'p2', spacing: number, x = 700): void {
  const a = slot(s, shooter), b = slot(s, shooter === 'p1' ? 'p2' : 'p1');
  a.x = x;
  b.x = shooter === 'p1' ? x + spacing : x - spacing;
  a.facing = shooter === 'p1' ? 1 : -1;
  b.facing = shooter === 'p1' ? -1 : 1;
}

/** Requests the downward aim from `seat` and returns the release step index and that step's events. */
function fireDownAndRelease(round: PvPRound, seat: 'p1' | 'p2', frames?: { p1?: FightInput; p2?: FightInput }): { index: number; events: FightEvent[] } {
  assert.equal(round.requestShotDown(seat), true, `the down-shot request of ${seat} must start`);
  return stepUntil(round, events => shotEvents(events, 'release').some(event => event.shot!.kind === 'shotDown'), 90, frames);
}
/** The lifecycle events of the released shots in one step's list. */
const shotEvents = (events: readonly FightEvent[], phase: 'release' | 'contact' | 'expire'): FightEvent[] =>
  events.filter(event => event.type === 'shot' && event.shot?.phase === phase);
/** Steps until the released flight resolves: the arrival contact or the unhit expiry. */
function stepUntilResolved(round: PvPRound, max = 140, frames?: { p1?: FightInput; p2?: FightInput }): { index: number; events: FightEvent[] } {
  return stepUntil(round, events => shotEvents(events, 'contact').length + shotEvents(events, 'expire').length > 0, max, frames);
}

const previewSpacing = 415;

test('the descending aim hits a grounded crouch at the preview spacing and the high line misses it, from both directions', () => {
  for (const shooter of ['p1', 'p2'] as const) {
    const victim: 'p1' | 'p2' = shooter === 'p1' ? 'p2' : 'p1';
    const hit = createPvPRound({ p1: shooter === 'p1' ? 'armedOfficer' : 'boxer', p2: shooter === 'p1' ? 'boxer' : 'armedOfficer' }, fixtureRegistry());
    const s = begin(hit);
    stage(s, shooter, previewSpacing);
    slot(s, victim).crouch = true;
    const release = fireDownAndRelease(hit, shooter, shooter === 'p1' ? { p1: idle(), p2: holdDown() } : { p1: holdDown(), p2: idle() });
    const releaseEvent = shotEvents(release.events, 'release')[0]!;
    assert.equal(releaseEvent.shot!.kind, 'shotDown');
    assert.equal(releaseEvent.shot!.outcome, undefined, 'the aim is unknown only after arrival');
    assert.equal(slot(s, victim).hp, 200, 'the crouch is untouched at the release');
    const resolved = stepUntilResolved(hit, 140, shooter === 'p1' ? { p1: idle(), p2: holdDown() } : { p1: holdDown(), p2: idle() });
    assert.equal(shotEvents(resolved.events, 'contact')[0]!.shot!.outcome, 'hit', `${shooter}: the descending flight reaches the crouch at ${previewSpacing}`);
    assert.ok(resolved.index > 0, 'the contact has its own step after the release');
    const hitEvent = resolved.events.find(event => event.type === 'hit')!;
    assert.equal(hitEvent.attack, 'shotDown', 'the contact names the downward aim');
    assert.equal(slot(s, victim).hp, 150, 'the crouch takes exactly 25% of max health');
    assert.equal(s.shot.ammo[shooter === 'p1' ? 'player' : 'worker'], 5);
    hit.dispose();

    // The same grounded crouch at the same spacing slips under the straight shot.
    const straight = createPvPRound({ p1: shooter === 'p1' ? 'armedOfficer' : 'boxer', p2: shooter === 'p1' ? 'boxer' : 'armedOfficer' }, fixtureRegistry());
    const t = begin(straight);
    stage(t, shooter, previewSpacing);
    slot(t, victim).crouch = true;
    assert.equal(straight.requestShot(shooter), true, 'the straight request is legal; only the line misses');
    stepUntil(straight, events => shotEvents(events, 'release').length > 0, 90,
      shooter === 'p1' ? { p1: idle(), p2: holdDown() } : { p1: holdDown(), p2: idle() });
    const straightResolved = stepUntilResolved(straight, 140,
      shooter === 'p1' ? { p1: idle(), p2: holdDown() } : { p1: holdDown(), p2: idle() });
    assert.equal(shotEvents(straightResolved.events, 'expire')[0]!.shot!.outcome, 'miss',
      'the high line passes over the crouch');
    assert.equal(slot(t, victim).hp, 200, 'the crouch takes nothing from the straight shot');
    straight.dispose();
  }
});

test('the descending shot spends 35 points on a facing low guard and damages a standing target', () => {
  for (const shooter of ['p1', 'p2'] as const) {
    const victim: 'p1' | 'p2' = shooter === 'p1' ? 'p2' : 'p1';
    const frames = shooter === 'p1' ? { p1: idle(), p2: holdDownBlock() } : { p1: holdDownBlock(), p2: idle() };
    for (const [initial, remainder] of [[100, 65], [35, 0]] as const) {
      const guarded = createPvPRound({ p1: shooter === 'p1' ? 'armedOfficer' : 'boxer', p2: shooter === 'p1' ? 'boxer' : 'armedOfficer' }, fixtureRegistry());
      const s = begin(guarded);
      stage(s, shooter, previewSpacing);
      guarded.stepFrame(frames);
      slot(s, victim).guard = initial;
      fireDownAndRelease(guarded, shooter, frames);
      const resolved = stepUntilResolved(guarded, 140, frames);
      assert.equal(shotEvents(resolved.events, 'contact')[0]?.shot?.outcome, 'blocked');
      const feedback = resolved.events.filter(event => event.type === 'block' || event.type === 'break' || event.type === 'hit');
      assert.deepEqual(feedback.map(event => [event.type, event.attack, event.power]), [[remainder ? 'block' : 'break', 'shotDown', 0]]);
      assert.equal(slot(s, victim).guard, remainder);
      assert.equal(slot(s, victim).hp, 200);
      guarded.dispose();
    }

    // The standing facing guard drops over the descending line: full damage.
    const standing = createPvPRound({ p1: shooter === 'p1' ? 'armedOfficer' : 'boxer', p2: shooter === 'p1' ? 'boxer' : 'armedOfficer' }, fixtureRegistry());
    const t = begin(standing);
    stage(t, shooter, previewSpacing);
    slot(t, victim).blocking = true;
    fireDownAndRelease(standing, shooter, { p1: idle(), p2: idle() });
    const arrived = stepUntilResolved(standing, 140, { p1: idle(), p2: idle() });
    assert.equal(shotEvents(arrived.events, 'contact')[0]!.shot!.outcome, 'hit',
      'the descending shot drops over a standing guard');
    assert.equal(slot(t, victim).hp, 150, 'the standing guard takes the full share');
    standing.dispose();
  }
});

test('the descending flight keeps the ordinary miss outcomes, the floor and the launch ticks from both directions', () => {
  for (const shooter of ['p1', 'p2'] as const) {
    const victim: 'p1' | 'p2' = shooter === 'p1' ? 'p2' : 'p1';
    const floor = 0.85;
    const reach = combatData.shot.down.muzzle.ahead + combatData.shot.down.muzzle.height / floor;
    const floorSpacing = Math.ceil((reach + 65 + 40) / 10) * 10; // near edge beyond the floor clip
    const cases: Array<[string, (s: Fight) => void, string, string | null]> = [
      ['behind the firer', (s: Fight) => {
        const a = slot(s, shooter), b = slot(s, victim);
        b.x = shooter === 'p1' ? a.x - 300 : a.x + 300;
        b.facing = shooter === 'p1' ? -1 : 1;
      }, 'a target behind the firer is out of the forward query', 'floor-or-arena'],
      ['downed', (s: Fight) => { slot(s, victim).stun = 5; slot(s, victim).reaction = 'down'; }, 'a downed target takes nothing', 'floor-or-arena'],
      ['invulnerable', (s: Fight) => { slot(s, victim).invulnerable = 999; }, 'an invulnerable target takes nothing', 'floor-or-arena'],
      ['beyond the floor clip', (s: Fight) => { slot(s, victim).crouch = true; }, 'the shot rides the ground and stops at the floor', 'floor'],
    ];
    for (const [name, place, why, reason] of cases) {
      const round = createPvPRound({ p1: shooter === 'p1' ? 'armedOfficer' : 'boxer', p2: shooter === 'p1' ? 'boxer' : 'armedOfficer' }, fixtureRegistry());
      const s = begin(round);
      const x = name === 'beyond the floor clip' && shooter === 'p2' ? 215 + floorSpacing + 60 : 700;
      stage(s, shooter, name === 'beyond the floor clip' ? floorSpacing : previewSpacing, x);
      place(s);
      const frames = name === 'beyond the floor clip'
        ? (shooter === 'p1' ? { p1: idle(), p2: holdDown() } : { p1: holdDown(), p2: idle() })
        : undefined;
      const release = fireDownAndRelease(round, shooter, frames);
      const resolved = stepUntilResolved(round, 140, frames);
      assert.equal(release.index > 0, true);
      assert.ok(resolved.index > 0, `${shooter}/${name}: the flight resolves after the release`);
      const ended = shotEvents(resolved.events, 'expire')[0]!;
      assert.equal(ended.shot!.outcome, 'miss', `${shooter}/${name}: ${why}`);
      if (reason === 'floor-or-arena') assert.ok(['floor', 'arena'].includes(ended.shot!.reason!), `${shooter}/${name}: the flight ends at the ground bound ahead`);
      else assert.equal(ended.shot!.reason, reason, `${shooter}/${name}: the flight ends for the staged reason`);
      assert.equal(slot(s, victim).hp, 200, `${shooter}/${name}: no damage`);
      assert.equal(s.shot.ammo[shooter === 'p1' ? 'player' : 'worker'], 5, `${shooter}/${name}: a miss still spends one cartridge`);
      round.dispose();
    }
    assert.ok(floorSpacing > reach, 'the staged floor case really starts past the clip');
  }
});

test('a downward flight released into the arena wall ends at the wall', () => {
  const round = createPvPRound({ p1: 'armedOfficer', p2: 'boxer', p2Controller: 'ai' }, fixtureRegistry());
  const s = begin(round);
  stage(s, 'p1', previewSpacing);
  // The shooter stands at the right wall and fires outward: the registered muzzle
  // already sits past the stage edge, so the flight ends there on its first step.
  s.player.x = combatData.arena.maxX;
  s.player.facing = 1;
  s.player.crouch = false;
  s.worker.crouch = true;
  fireDownAndRelease(round, 'p1', { p1: idle(), p2: holdDown() });
  const resolved = stepUntilResolved(round, 140, { p1: idle(), p2: holdDown() });
  assert.equal(shotEvents(resolved.events, 'expire')[0]!.shot!.reason, 'arena');
  assert.equal(s.worker.hp, 200);
  round.dispose();
});

test('the downward release and its arrival land on their own recorded ticks', () => {
  for (const shooter of ['p1', 'p2'] as const) {
    const victim: 'p1' | 'p2' = shooter === 'p1' ? 'p2' : 'p1';
    for (const [spacing, expected] of [[previewSpacing, 13], [300, 5]] as const) {
      const round = createPvPRound({ p1: shooter === 'p1' ? 'armedOfficer' : 'boxer', p2: shooter === 'p1' ? 'boxer' : 'armedOfficer' }, fixtureRegistry());
      const s = begin(round);
      stage(s, shooter, spacing);
      slot(s, victim).crouch = true;
      const frames = shooter === 'p1' ? { p1: idle(), p2: holdDown() } : { p1: holdDown(), p2: idle() };
      fireDownAndRelease(round, shooter, frames);
      const resolved = stepUntilResolved(round, 140, frames);
      // The authored 1650 px/s flight (#827): the preview spacing reaches the
      // crouch in about 13 ticks, the near one sooner. The exact tick is recorded,
      // not guessed per distance, so a speed change moves these numbers visibly.
      const ticks = resolved.index;
      assert.ok(ticks >= 2 && ticks <= 32, `${shooter}@${spacing}: ${ticks} ticks between launch and contact`);
      assert.ok(Math.abs(ticks - expected) <= 2, `${shooter}@${spacing}: recorded ${ticks} ticks, expected about ${expected}`);
      assert.equal(shotEvents(resolved.events, 'contact')[0]!.shot!.outcome, 'hit', `${shooter}@${spacing}: the crouch is reached`);
      round.dispose();
    }
  }
});

test('the downward release is one event, one spend, once per started execution', () => {
  const round = createPvPRound({ p1: 'armedOfficer', p2: 'boxer', p2Controller: 'ai' }, fixtureRegistry());
  const s = begin(round);
  s.worker.invulnerable = 999; // every release misses without killing the target
  assert.equal(round.requestShotDown('p1'), true);
  let releases = 0, actionGone = -1;
  for (let i = 1; i <= 60; i++) {
    round.stepCpuRound(idle());
    releases += shotEvents(s.events as FightEvent[], 'release').length;
    if (actionGone < 0 && !s.player.action) actionGone = i;
    assert.ok(releases <= 1, 'one down-shot execution burns one shared cartridge');
  }
  assert.equal(releases, 1);
  assert.equal(s.shot.ammo.player, 5);
  assert.ok(actionGone >= 38 && actionGone <= 42, `the shared clip timing holsters at 330 ms (ended at step ${actionGone})`);
  round.dispose();
});

test('an interrupted downward windup cancels the window and spends nothing', () => {
  const round = createPvPRound({ p1: 'armedOfficer', p2: 'boxer', p2Controller: 'ai' }, fixtureRegistry());
  const s = begin(round);
  assert.equal(round.requestShotDown('p1'), true);
  // What a landed hit leaves behind: the action cleared, the seat stunned and reacting.
  s.player.action = null;
  s.player.stun = 0.3;
  s.player.reaction = 'light';
  for (let i = 1; i <= 40; i++) round.stepCpuRound(idle());
  assert.equal(s.shot.ammo.player, 6, 'an interrupted descending aim spends zero');
  assert.equal(s.worker.hp, 200);
  round.dispose();
});

test('an empty shared magazine refuses the downward request without an action', () => {
  const round = createPvPRound({ p1: 'armedOfficer', p2: 'boxer', p2Controller: 'ai' }, fixtureRegistry());
  const s = begin(round);
  s.shot.ammo.player = 0;
  assert.equal(round.requestShotDown('p1'), false, 'the shared gate refuses the empty magazine');
  assert.equal(s.player.action, null, 'the refusal starts nothing');
  assert.equal(s.shot.ammo.player, 0, 'the refusal spends nothing');
  round.dispose();
});

test('both aims consume the same magazine, and a moment taken around the release keeps the descending aim', () => {
  const match: MatchConfig = { p1: 'armedOfficer', p2: 'boxer', controllers: { p1: 'human', p2: 'ai' } };
  const registry = fixtureRegistry();
  const session = new FightSession('street', true, createFightState('street', true, match, registry), undefined, undefined, registry);
  session.start();
  const s = session.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
  assert.equal(s.phase, 'fighting');
  // A distant target keeps both releases deterministic misses: nothing but the
  // shared magazine and the armed window moves.
  stage(s, 'p1', 900, 400);
  // The straight aim opens the exchange: five cartridges remain.
  assert.equal(session.requestShot('p1'), true);
  let first: FightEvent | null = null;
  for (let i = 0; i < 60 && first === null; i++) {
    session.stepFrame(idle());
    first = shotEvents(s.events as FightEvent[], 'release')[0] ?? null;
  }
  assert.ok(first?.shot?.kind === 'shot', 'the straight aim opened the exchange');
  assert.equal(first!.shot!.outcome, undefined, 'the release leaves the outcome to the flight');
  assert.equal(s.shot.ammo.player, 5, 'the straight release spent the shared magazine');
  let holstered = false;
  for (let i = 0; i < 120 && !holstered; i++) { session.stepFrame(idle()); holstered = s.player.action === null; }
  assert.ok(holstered, 'the holster cleared before the second aim');
  // The far flight ends in empty air: the ordinary miss rides its own expiry step and
  // never touches the shared magazine again.
  const expired = stepUntilResolved(sessionRound(session), 140);
  assert.equal(shotEvents(expired.events, 'expire')[0]!.shot!.outcome, 'miss');
  assert.equal(s.shot.ammo.player, 5, 'the expiry spends nothing');

  // The descending aim continues from the same magazine once the shared wait expires;
  // the moment is taken one step before its boundary and restored around the release.
  for (let i = 0; i < 300 && !session.shotOf('p1').available; i++) session.stepFrame(idle());
  assert.equal(session.requestShotDown('p1'), true);
  for (let i = 0; i < 15; i++) session.stepFrame(idle());
  assert.ok(s.player.action !== null && s.player.action.kind === 'shotDown' && s.shot.pending.player !== null, 'the descending window is armed');
  const inMemory = copyTraining(s);
  const fromFile = restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false }), { fighters: registry }));
  const branches: Fight[] = [s, inMemory, fromFile];
  const released: Array<{ kind: string; ammo: number } | null> = [null, null, null];
  const resolvedMiss: Array<{ kind: string; outcome: string; reason: string } | null> = [null, null, null];
  for (let i = 0; i < 80; i++) {
    let saidRelease = false, saidMiss = false;
    branches.forEach((t, index) => {
      stepFight(t, bareIdleInput(), 1 / 120);
      const live = t.events as FightEvent[];
      const reply = shotEvents(live, 'release')[0];
      if (reply && released[index] === null) { released[index] = { kind: reply.shot!.kind, ammo: reply.shot!.ammo }; saidRelease = true; }
      const end = shotEvents(live, 'expire')[0];
      if (end && resolvedMiss[index] === null) { resolvedMiss[index] = { kind: end.shot!.kind, outcome: end.shot!.outcome!, reason: end.shot!.reason! }; saidMiss = true; }
    });
    if (saidRelease) assert.ok(released.every(entry => entry !== null), 'the branches release on the same step');
    if (saidMiss) assert.ok(resolvedMiss.every(entry => entry !== null), 'the branches expire on the same step');
    if (resolvedMiss.every(entry => entry !== null)) break;
  }
  for (const entry of released) assert.deepEqual(entry, { kind: 'shotDown', ammo: 4 }, 'the restored descending release matches the live one');
  for (const entry of resolvedMiss) assert.deepEqual(entry, { kind: 'shotDown', outcome: 'miss', reason: 'floor' }, 'the restored descending flight ends like the live one');
  for (const t of branches) assert.equal((t as Fight).shot.ammo.player, 4, 'both aims drew one shared magazine');
  session.dispose();
});

test('the Officer policy reads the descending opportunity and keeps the horizontal band for standing targets', () => {
  const match: MatchConfig = legacyMatch();
  match.p1 = 'armedOfficer';
  match.p2 = 'boxer';
  const registry = fixtureRegistry();
  const session = new FightSession('street', true, createFightState('street', true, match, registry), undefined, undefined, registry);
  session.start();
  const s = session.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) session.stepFrame(idle());
  const context = session['context'] as CombatContext;
  stage(s, 'p1', previewSpacing);

  const standing = (): boolean => {
    const worker = s.worker;
    const crouched = worker.crouch;
    worker.crouch = false;
    const horizontal = officerShotOpportunity(context, 'p1');
    const down = officerShotDownOpportunity(context, 'p1');
    worker.crouch = crouched;
    return horizontal && !down;
  };
  const crouching = (): boolean => {
    const worker = s.worker;
    const crouched = worker.crouch;
    worker.crouch = true;
    const horizontal = officerShotOpportunity(context, 'p1');
    const down = officerShotDownOpportunity(context, 'p1');
    worker.crouch = crouched;
    return !horizontal && down;
  };
  assert.equal(standing(), true, 'a standing target inside the band keeps the horizontal choice');
  assert.equal(crouching(), true, 'a grounded crouch the descending path reaches flips the choice to the downward aim');

  // The direct query agrees with the brain read at the preview spacing.
  s.worker.crouch = true;
  assert.equal(shotContact(context, 'player', 'shotDown').outcome, 'hit');
  assert.equal(shotContact(context, 'player', 'shot').outcome, 'miss');
  session.dispose();
});
