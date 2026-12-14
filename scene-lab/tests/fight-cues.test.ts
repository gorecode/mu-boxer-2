import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CueRegistry, MUZZLE_FLASH_SECONDS, MUZZLE_FLASH_VISIBLE_STEPS, SHOT_RELEASE, cueFromEvent, muzzleFlashHandler, muzzleFlashLifeAt, type Cue, type MuzzleFlashEffect } from '../src/fight/cues.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import type { Fight, FightEvent } from '../src/fight/types.ts';

/**
 * The one-shot cue path (#640): the Officer shot release travels it, and its
 * handler emits the visible muzzle flash of #643 — one warm star with a bright
 * core along the fired aim. The mapping and the handler are exercised on the
 * real release events of real rounds; the registry is checked for the
 * exact-name one-shot contract it promises.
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

const released = (events: FightEvent[]): boolean => events.some(event => event.type === 'shot' && event.shot?.phase === 'release');

/** The cues the events of one step carry, mapped exactly as the renderer maps them. */
function cuesOf(events: readonly FightEvent[], s: Fight): Cue[] {
  return events.map(event => cueFromEvent(event, s)).filter((cue): cue is Cue => cue !== null);
}

/** A host effect list behind the shared handler, like the renderer's own flash list. */
function host(reducedMotion = false): { flashes: MuzzleFlashEffect[]; handler: (cue: Cue) => void } {
  const flashes: MuzzleFlashEffect[] = [];
  return {
    flashes,
    handler: muzzleFlashHandler({ spawnFlash: flash => flashes.push(flash), reducedMotion }),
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
  assert.equal(event.shot?.facing, 1, 'the release payload keeps the facing it fired with');
  // A later pose cannot move the cue: position, aim and facing stay on the release.
  sr.player.facing = -1;
  sr.player.x += 400;
  assert.deepEqual(cueFromEvent(event, sr), cues[0], 'a later pose does not replace the released muzzle or facing');
  assert.deepEqual(cueFromEvent(event, sr, 40), { ...cues[0], step: 40 }, 'the host stamps the recording step onto the same payload');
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

test('only the release event carries a cue; the later contact and expiry events carry none', () => {
  const round = createPvPRound({ p1: 'officer', p2: 'boxer' });
  const s = begin(round);
  assert.equal(round.requestShot('p1'), true);
  const release = stepUntil(round, released);
  assert.ok(release.some(event => event.type === 'shot' && event.shot?.phase === 'release'), 'the fixture released a flight');
  for (const event of release) {
    assert.equal(cueFromEvent(event, s) !== null, event.type === 'shot', `release event ${event.type}`);
  }
  // The contact and the unhit expiry of the same flight are their own steps and
  // carry no second muzzle flash: the flash belongs to the release alone (#732).
  const contact = stepUntil(round, events => events.some(event => event.type === 'shot' && event.shot?.phase === 'contact'), 200);
  for (const event of contact) {
    assert.equal(cueFromEvent(event, s) !== null, false, `contact-step event ${event.type}`);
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

test('a 50 ms flash is visible from its release step through five later steps and gone on the sixth', () => {
  assert.equal(MUZZLE_FLASH_VISIBLE_STEPS, 6, '120 Hz keeps a 50 ms flash for six steps');
  assert.equal(muzzleFlashLifeAt(80, 79), 0, 'the step before the release shows nothing');
  assert.equal(muzzleFlashLifeAt(80, 80), MUZZLE_FLASH_SECONDS, 'the release step is the full flash');
  assert.ok(muzzleFlashLifeAt(80, 81) > 0 && muzzleFlashLifeAt(80, 81) < MUZZLE_FLASH_SECONDS, 'one step later has started to fade');
  const fade = muzzleFlashLifeAt(80, 85);
  assert.ok(fade > 0, 'release+5 is still inside the 50 ms interval');
  assert.equal(fade, muzzleFlashLifeAt(10, 15), 'the same age is the same life at any recording position');
  assert.equal(muzzleFlashLifeAt(80, 86), 0, 'release+6 is the first absent step');
  assert.equal(muzzleFlashLifeAt(80, 200), 0, 'a later step does not bring the flash back');
});

test('one release emits one flash at the registered muzzle, along the aim and mirrored with the facing', () => {
  const level = host();
  level.handler({ name: SHOT_RELEASE, x: 700, y: 120, facing: 1, aim: { kind: 'shot', run: 1, fall: 0 } });
  assert.deepEqual(level.flashes, [{
    x: 700, y: combatData.arena.ground - 120,
    dx: 1, dy: 0,
    life: MUZZLE_FLASH_SECONDS, max: MUZZLE_FLASH_SECONDS,
    size: 1,
  }], 'the level aim points straight downrange at canvas height');

  // The descending aim angles the same single flash along its own line and mirrors with the facing.
  const down = host();
  const slope = combatData.shot.down.slope, norm = Math.hypot(1, slope);
  const run = 1 / norm, fall = slope / norm;
  down.handler({ name: SHOT_RELEASE, x: 700, y: 120, facing: -1, aim: { kind: 'shotDown', run, fall } });
  assert.deepEqual(down.flashes, [{
    x: 700, y: combatData.arena.ground - 120,
    dx: -run, dy: fall,
    life: MUZZLE_FLASH_SECONDS, max: MUZZLE_FLASH_SECONDS,
    size: 1,
  }], 'the left-facing descending flash follows the fired line with no second effect');
  assert.ok(down.flashes[0]!.dx < 0 && down.flashes[0]!.dy > 0, 'the flash travels downrange to the left and down');

  const calm = host(true);
  calm.handler({ name: SHOT_RELEASE, x: 700, y: 120, facing: 1, aim: { kind: 'shot', run: 1, fall: 0 } });
  assert.equal(calm.flashes.length, 1, 'reduced motion keeps one readable flash');
  assert.equal(calm.flashes[0]!.size, .55, 'the reduced-motion flash is smaller, not silent');

  const stamped = host();
  stamped.handler({ name: SHOT_RELEASE, x: 700, y: 120, facing: 1, aim: { kind: 'shot', run: 1, fall: 0 }, step: 80 });
  assert.equal(stamped.flashes[0]!.releaseStep, 80, 'a recorded release keeps the step the host stamped');
  assert.equal(stamped.flashes[0]!.life, MUZZLE_FLASH_SECONDS, 'stamping the step does not age the effect by itself');
});

test('a reset or a seek leaves nothing behind: the path holds no cue state and re-fed events present again', () => {
  const cues = new CueRegistry();
  const { flashes, handler } = host();
  cues.register(SHOT_RELEASE, handler);
  const release: Cue = { name: SHOT_RELEASE, x: 700, y: 120, facing: 1, aim: { kind: 'shot', run: 1, fall: 0 } };

  assert.equal(cues.dispatch(release), true);
  assert.equal(flashes.length, 1);
  // The host's own reset boundary empties its list; the cue path keeps nothing to clean up after it.
  flashes.length = 0;
  assert.equal(cues.dispatch(release), true, 'a seek that re-feeds the same release dispatches it again');
  assert.equal(flashes.length, 1, 'no suppression survives the reset');
  // A cleared event list maps to nothing, so a reset frame cannot replay a stale cue.
  assert.deepEqual(cuesOf([], {} as Fight), []);
});
