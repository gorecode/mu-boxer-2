import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CueRegistry, SHOT_RELEASE, cueFromEvent, muzzleFlashHandler, type Cue, type Particle } from '../src/fight/cues.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import type { Fight, FightEvent } from '../src/fight/types.ts';

/**
 * The one-shot cue path (#640): the Officer shot release travels it, and the
 * release keeps the look the muzzle flash had before the port. The mapping and
 * the handler are exercised on the real release events of real rounds; the
 * registry is checked for the exact-name one-shot contract it promises.
 */
const idle = (): FightInput => idleFightInput();

/** Starts a round past its countdown and returns the mutable fixture state. */
function begin(round: PvPRound): Fight {
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idle(), p2: idle() });
  assert.equal(s.phase, 'fighting');
  return s;
}

/** Steps until the predicate sees the per-step event list; returns those events. */
function stepUntil(round: PvPRound, want: (events: FightEvent[]) => boolean, max = 90): FightEvent[] {
  for (let i = 1; i <= max; i++) {
    round.stepFrame({ p1: idle(), p2: idle() });
    const events = (round.state as unknown as Fight).events as FightEvent[];
    if (want(events)) return events;
  }
  return assert.fail('the expected step never came');
}

const released = (events: FightEvent[]): boolean => events.some(event => event.type === 'shot');

/** The cues the events of one step carry, mapped exactly as the renderer maps them. */
function cuesOf(events: readonly FightEvent[], s: Fight): Cue[] {
  return events.map(event => cueFromEvent(event, s)).filter((cue): cue is Cue => cue !== null);
}

/** A host particle list behind the shared handler, with a deterministic seed counter like the renderer's. */
function host(reducedMotion = false): { particles: Particle[]; handler: (cue: Cue) => void } {
  const particles: Particle[] = [];
  let serial = 0;
  return {
    particles,
    handler: muzzleFlashHandler({ seed: () => ++serial, spawn: particle => particles.push(particle), reducedMotion }),
  };
}

test('the registry dispatches one handler by exact name and refuses a second binding of that name', () => {
  const cues = new CueRegistry();
  const seen: Cue[] = [];
  cues.register(SHOT_RELEASE, cue => { seen.push(cue); });
  const release: Cue = { name: SHOT_RELEASE, x: 100, y: 20, facing: 1, aim: { kind: 'shot', run: 1, fall: 0 } };
  assert.equal(cues.dispatch(release), true);
  assert.equal(seen.length, 1, 'one dispatch runs its handler once');
  assert.equal(seen[0], release, 'the handler reads the captured context, not live state');
  assert.throws(() => cues.register(SHOT_RELEASE, () => undefined), RangeError, 'a second handler for one name is a wiring error');
  // An exact-name registry presents nothing for a name nobody registered, and never throws.
  assert.equal(cues.dispatch({ ...release, name: 'officer.dog.whistle' } as unknown as Cue), false);
  assert.equal(seen.length, 1);
});

test('one release of either seat and either aim maps to exactly one cue with muzzle, facing and aim', () => {
  // Seat p1 firing right with the level B aim.
  const right = createPvPRound({ p1: 'officer', p2: 'boxer' });
  const sr = begin(right);
  assert.equal(right.requestShot('p1'), true);
  const release = stepUntil(right, released);
  const cues = cuesOf(release, sr);
  assert.equal(cues.length, 1, 'one release is one cue');
  const event = release.find(entry => entry.type === 'shot')!;
  assert.deepEqual(cues[0], {
    name: SHOT_RELEASE, x: event.x, y: event.y, facing: 1,
    aim: { kind: 'shot', run: 1, fall: 0 },
  });
  assert.equal(event.x, sr.player.x + combatData.shot.muzzle.ahead, 'the cue carries the released muzzle');
  assert.equal(event.y, combatData.shot.muzzle.height);
  right.dispose();

  // Seat p2 firing left: the mirrored facing, the same level aim.
  const left = createPvPRound({ p1: 'boxer', p2: 'officer' });
  const sl = begin(left);
  assert.equal(left.requestShot('p2'), true);
  const leftCues = cuesOf(stepUntil(left, released), sl);
  assert.equal(leftCues.length, 1);
  assert.equal(leftCues[0]!.facing, -1);
  assert.deepEqual(leftCues[0]!.aim, { kind: 'shot', run: 1, fall: 0 });
  left.dispose();

  // The downward aim (#522) maps to its own descending unit line.
  const down = createPvPRound({ p1: 'officer', p2: 'boxer' });
  const sd = begin(down);
  assert.equal(down.requestShotDown('p1'), true);
  const downCues = cuesOf(stepUntil(down, released), sd);
  assert.equal(downCues.length, 1);
  const norm = Math.hypot(1, combatData.shot.down.slope);
  assert.deepEqual(downCues[0]!.aim, { kind: 'shotDown', run: 1 / norm, fall: combatData.shot.down.slope / norm });
  assert.equal(downCues[0]!.y, combatData.shot.down.muzzle.height, 'the down aim reports its own muzzle');
  down.dispose();
});

test('only the release event carries a cue; the contact events of the same step carry none', () => {
  const round = createPvPRound({ p1: 'officer', p2: 'boxer' });
  const s = begin(round);
  assert.equal(round.requestShot('p1'), true);
  const release = stepUntil(round, released);
  assert.ok(release.some(event => event.type === 'hit'), 'the fixture produced an ordinary contact next to the release');
  for (const event of release) {
    assert.equal(cueFromEvent(event, s) !== null, event.type === 'shot', `event ${event.type}`);
  }
  round.dispose();
});

test('simultaneous releases dispatch two cues in the same step, each with its own seat context', () => {
  const round = createPvPRound({ p1: 'officer', p2: 'officer' });
  const s = begin(round);
  assert.equal(round.requestShot('p1'), true);
  assert.equal(round.requestShot('p2'), true);
  const cues = cuesOf(stepUntil(round, released), s);
  assert.equal(cues.length, 2, 'both releases of the trade carry their own cue');
  assert.deepEqual(cues.map(cue => cue.facing), [1, -1]);
  assert.equal(cues[0]!.x, s.player.x + combatData.shot.muzzle.ahead);
  assert.equal(cues[1]!.x, s.worker.x - combatData.shot.muzzle.ahead);
  round.dispose();
});

test('an interrupted windup spends no cartridge and carries no cue', () => {
  const round = createPvPRound({ p1: 'officer', p2: 'boxer' });
  const s = begin(round);
  assert.equal(round.requestShot('p1'), true);
  // What a landed hit leaves behind before the boundary: the action cleared, the seat stunned and reacting.
  s.player.action = null;
  s.player.stun = 0.3;
  s.player.reaction = 'light';
  const dispatched: Cue[] = [];
  for (let i = 1; i <= 40; i++) {
    round.stepFrame({ p1: idle(), p2: idle() });
    dispatched.push(...cuesOf(s.events as FightEvent[], s));
  }
  assert.equal(dispatched.length, 0, 'a canceled release never reaches the presentation path');
  assert.equal(s.shot.ammo.player, combatData.shot.magazine);
  round.dispose();
});

test('the muzzle flash keeps its nine particles, their bias along the fired aim and its reduced-motion silence', () => {
  const level = host();
  level.handler({ name: SHOT_RELEASE, x: 700, y: 120, facing: 1, aim: { kind: 'shot', run: 1, fall: 0 } });
  assert.equal(level.particles.length, 9);
  const expected = Array.from({ length: 9 }, (_, index) => {
    const seed = index + 1;
    const angle = (seed % 5 - 2) * .3;
    const speed = 120 + seed % 140;
    const life = .16 + (seed % 4) * .03;
    return {
      x: 700, y: combatData.arena.ground - 120,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 30,
      life, max: life, color: seed % 3 ? '#ffd27a' : '#ffcd95', size: 2,
    };
  });
  assert.deepEqual(level.particles, expected, 'the level aim bursts forward from the muzzle at canvas height');

  // The descending aim and a mirrored shooter only change the direction the burst travels along.
  const down = host();
  const slope = combatData.shot.down.slope, norm = Math.hypot(1, slope);
  const run = 1 / norm, fall = slope / norm;
  down.handler({ name: SHOT_RELEASE, x: 700, y: 120, facing: -1, aim: { kind: 'shotDown', run, fall } });
  assert.equal(down.particles.length, 9);
  down.particles.forEach((particle, index) => {
    const seed = index + 1;
    const angle = (seed % 5 - 2) * .3;
    const speed = 120 + seed % 140;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    assert.equal(particle.vx, -1 * (cos * run - sin * fall) * speed, `particle ${index} mirrors with the facing`);
    assert.equal(particle.vy, (cos * fall + sin * run) * speed, `particle ${index} follows the descending line without the level lift`);
  });
  assert.ok(down.particles.every(particle => particle.vx < 0), 'the left-facing flash travels downrange to the left');

  const calm = host(true);
  calm.handler({ name: SHOT_RELEASE, x: 700, y: 120, facing: 1, aim: { kind: 'shot', run: 1, fall: 0 } });
  assert.equal(calm.particles.length, 0, 'reduced motion adds no particles; the contact tags still report the outcome');
});

test('a reset or a seek leaves nothing behind: the path holds no cue state and re-fed events present again', () => {
  const cues = new CueRegistry();
  const { particles, handler } = host();
  cues.register(SHOT_RELEASE, handler);
  const release: Cue = { name: SHOT_RELEASE, x: 700, y: 120, facing: 1, aim: { kind: 'shot', run: 1, fall: 0 } };

  assert.equal(cues.dispatch(release), true);
  assert.equal(particles.length, 9);
  // The host's own reset boundary empties its list; the cue path keeps nothing to clean up after it.
  particles.length = 0;
  assert.equal(cues.dispatch(release), true, 'a seek that re-feeds the same release dispatches it again');
  assert.equal(particles.length, 9, 'no suppression survives the reset');
  // A cleared event list maps to nothing, so a reset frame cannot replay a stale cue.
  assert.deepEqual(cuesOf([], {} as Fight), []);
});
