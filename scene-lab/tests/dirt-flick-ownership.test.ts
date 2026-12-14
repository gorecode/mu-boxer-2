import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFight, idleInput, sessionOf, type Fight, type Input } from '../src/fight/model.ts';
import { createFightState } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { createPvPRound, type PvPRound, type RoundMatchup } from '../src/fight/pvp.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { STEP_SECONDS } from '../src/fight/time.ts';
import type { FightInput } from '../src/fight/control-input.ts';
import type { DirectionFrame, InputEvent, PressButton, Seat } from '../src/fight/types.ts';
import type { FighterId } from '../src/fight/context.ts';
import { versusCommand, versusGuideEntries } from '../src/game/versus-guide.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';

const dt = STEP_SECONDS;
const tuning = combatData.projectile.dirtFlick;
const releaseStep = Math.ceil(tuning.startup / dt);
const specialWindow = combatData.commands.specialWindow;

interface Stage { session: FightSession; s: Fight }
/** Training fixture on the default marks; both controllers idle so the staging stays exact. */
function stage(playerX = 430, workerX = 1170): Stage {
  const s = createFightState('street', true), session = new FightSession('street', true, s);
  s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0;
  s.player.x = playerX; s.worker.x = workerX;
  s.player.facing = playerX < workerX ? 1 : -1; s.worker.facing = playerX < workerX ? -1 : 1;
  return { session, s };
}
function steps(st: Stage, count: number, input: Input = idleInput()): void {
  for (let i = 0; i < count; i++) st.session.step(input, dt);
}
const launch = (st: Stage, owner: FighterId): void => st.session.training.launchDirtFlick(owner);
/** Steps until every expected owner spawned once; returns the per-owner first-spawn step. */
function runUntilSpawn(st: Stage, expected: number, input: Input = idleInput(), bound = releaseStep + 60): Map<string, number> {
  const seen = new Map<string, number>();
  for (let i = 0; i < bound && seen.size < expected; i++) {
    st.session.step(input, dt);
    for (const event of st.s.events) {
      if (event.type === 'projectile' && event.projectile?.phase === 'spawn' && !seen.has(event.projectile.owner)) {
        seen.set(event.projectile.owner, i + 1);
      }
    }
  }
  return seen;
}

test('both owners charge at once and release their own clods on the same step', () => {
  const st = stage(430, 1170);
  launch(st, 'player');
  launch(st, 'worker');
  assert.deepEqual(st.s.dirtFlick.pending.player, { owner: 'player', remaining: tuning.startup });
  assert.deepEqual(st.s.dirtFlick.pending.worker, { owner: 'worker', remaining: tuning.startup });
  const spawnSteps = runUntilSpawn(st, 2);
  assert.deepEqual([...spawnSteps.keys()].sort(), ['player', 'worker'], 'each owner spawned exactly one clod');
  assert.equal(spawnSteps.get('player'), spawnSteps.get('worker'), 'the windows ran the same clock and ended together');
  assert.equal(st.s.dirtFlick.pending.player, null);
  assert.equal(st.s.dirtFlick.pending.worker, null);
  assert.deepEqual(st.s.dirtFlick.active.map(clod => clod.owner).sort(), ['player', 'worker'], 'one flying clod per owner');
  for (const clod of st.s.dirtFlick.active) {
    assert.ok([clod.x, clod.y, clod.vx, clod.vy, clod.age].every(Number.isFinite), 'no NaN in flight data');
  }
});

test('a real hit during startup cancels only the hit owner: the other still releases', () => {
  const st = stage(430, 650);
  launch(st, 'player');
  launch(st, 'worker');
  st.session.step({ ...idleInput(), events: [{ type: 'press', button: 'light' }] }, dt);
  steps(st, 30);
  assert.ok(st.s.worker.stun > 0 || st.s.worker.reaction, 'the jab reached the worker owner before the release');
  assert.equal(st.s.dirtFlick.pending.worker, null, 'the interrupted owner lost its own window');
  assert.ok(st.s.dirtFlick.pending.player, 'the untouched owner keeps charging');
  const spawnSteps = runUntilSpawn(st, 1);
  assert.deepEqual([...spawnSteps.keys()], ['player'], 'only the untouched owner ever spawns');
  assert.equal(st.s.dirtFlick.active.filter(clod => clod.owner === 'worker').length, 0);
});

test('a KO removes only the dead owner: the survivor throws alone (training keeps the round open)', () => {
  const st = stage(430, 1170);
  launch(st, 'player');
  launch(st, 'worker');
  st.s.player.hp = 0;
  steps(st, 2);
  assert.equal(st.s.dirtFlick.pending.player, null, 'the dead owner cannot keep a window');
  assert.ok(st.s.dirtFlick.pending.worker, 'the survivor keeps its own window');
  const spawnSteps = runUntilSpawn(st, 1);
  assert.deepEqual([...spawnSteps.keys()], ['worker'], 'only the survivor releases');
  assert.equal(st.s.phase, 'fighting', 'training mode keeps the fight open for this unit-level check');
});

test('a fixture interrupt in a live round cancels theirs and leaves the other window armed', () => {
  const st = stage(620, 1170);
  launch(st, 'player');
  launch(st, 'worker');
  st.s.worker.stun = .3; st.s.worker.reaction = 'light'; st.s.worker.action = null;
  steps(st, 2);
  assert.equal(st.s.dirtFlick.pending.worker, null);
  assert.ok(st.s.dirtFlick.pending.player);
});

test('hitstop and pause freeze both windows on the accepted fight clock', () => {
  const st = stage(430, 1170);
  launch(st, 'player');
  launch(st, 'worker');
  st.s.player.stop = .2;
  steps(st, 1);
  st.session.step(idleInput(), dt);
  const frozenPlayer = st.s.dirtFlick.pending.player!.remaining;
  const frozenWorker = st.s.dirtFlick.pending.worker!.remaining;
  assert.ok(st.s.hitstop > 0, 'the fixture produced hitstop');
  st.session.step(idleInput(), dt);
  assert.equal(st.s.dirtFlick.pending.player!.remaining, frozenPlayer, 'hitstop passes zero: the window does not move');
  assert.equal(st.s.dirtFlick.pending.worker!.remaining, frozenWorker);
  st.session.pause();
  steps(st, 5);
  assert.equal(st.s.dirtFlick.pending.player!.remaining, frozenPlayer, 'pause makes no steps: the window does not move');
  assert.equal(st.s.dirtFlick.pending.worker!.remaining, frozenWorker);
  st.session.resume();
  for (let i = 0; i < 40 && st.s.hitstop > 0; i++) st.session.step(idleInput(), dt);
  assert.equal(st.s.hitstop, 0, 'the hitstop cleared');
  steps(st, 4);
  assert.ok(st.s.dirtFlick.pending.player!.remaining < frozenPlayer, 'the clock resumes for both owners equally');
  assert.equal(st.s.dirtFlick.pending.player!.remaining, st.s.dirtFlick.pending.worker!.remaining);
});

test('a round reset wipes both windows, both clods and both stun confirmations', () => {
  const s = createFight('street', false), session = sessionOf(s);
  s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0;
  s.player.x = 430; s.worker.x = 1170; s.player.facing = 1; s.worker.facing = -1;
  session.training.launchDirtFlick('player');
  session.training.launchDirtFlick('worker');
  steps({ session, s }, releaseStep + 2);
  assert.equal(s.dirtFlick.active.length, 2, 'both clods are flying before the reset');
  assert.ok(s.dirtFlick.faceStun.player === null && s.dirtFlick.faceStun.worker === null);
  s.dirtFlick.faceStun.player = { owner: 'worker', projectileId: s.dirtFlick.active[0]!.id, remaining: .4 };
  s.dirtFlick.faceStun.worker = { owner: 'player', projectileId: s.dirtFlick.active[1]!.id, remaining: .4 };
  s.player.hp = 0;
  session.step(idleInput(), dt);
  assert.ok(s.phase !== 'fighting', 'the round ended');
  assert.deepEqual(s.dirtFlick, { pending: { player: null, worker: null }, active: [], faceStun: { player: null, worker: null } },
    'the reset cleared both windows, both clods and both confirmations');
});

test('a moment with two windows and two clods round-trips and never re-launches', () => {
  const st = stage(430, 1170);
  const s = st.s;
  st.session.training.launchDirtFlick('player');
  st.session.training.launchDirtFlick('worker');
  steps(st, 10);
  const restored = restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false })));
  assert.deepEqual(restored.dirtFlick.pending, s.dirtFlick.pending, 'both windows ride in the file');
  assert.deepEqual(restored.dirtFlick.active, s.dirtFlick.active);
  const continued = sessionOf(restored);
  const spawnOwners: string[] = [];
  for (let i = 0; i < releaseStep + 60; i++) {
    continued.step(idleInput(), dt);
    for (const event of restored.events) {
      if (event.type === 'projectile' && event.projectile?.phase === 'spawn') spawnOwners.push(event.projectile.owner);
    }
  }
  assert.deepEqual([...spawnOwners].sort(), ['player', 'worker'], 'each restored window released exactly once');
  assert.equal(restored.dirtFlick.pending.player, null);
  assert.equal(restored.dirtFlick.pending.worker, null);
});

// --- PvP: the back → forward + light recipe per seat, and independent Worker throws ---

const neutral = (): DirectionFrame => ({ left: false, right: false, down: false, up: false, block: false });
type SeatScript = { held?: Partial<DirectionFrame>; events?: InputEvent[] };
const dir = (held: Partial<DirectionFrame> = {}): InputEvent => ({ type: 'directions', frame: { ...neutral(), ...held } });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const seatFrame = (script: SeatScript): FightInput =>
  ({ held: { ...neutral(), ...script.held }, events: script.events ?? (script.held ? [dir(script.held)] : []), jump: false, dodge: false });
function step(round: PvPRound, p1: SeatScript = {}, p2: SeatScript = {}): void {
  round.stepFrame({ p1: seatFrame(p1), p2: seatFrame(p2) });
}
function round(matchup: RoundMatchup, gap = 300): { round: PvPRound; s: Fight } {
  const r = createPvPRound(matchup);
  r.start();
  const s = r.view() as unknown as Fight;
  for (let i = 0; i < 200 && s.phase === 'countdown'; i++) step(r);
  assert.equal(s.phase, 'fighting');
  s.player.x = 800 - gap / 2; s.worker.x = 800 + gap / 2; s.player.facing = 1; s.worker.facing = -1;
  return { round: r, s };
}
const fighterOf = (s: Fight, seat: Seat) => seat === 'p1' ? s.player : s.worker;
const slotOf = (seat: Seat): FighterId => seat === 'p1' ? 'player' : 'worker';
/** The relative keys of a seat: forward/back follow the seat's current facing. */
const keys = (facing: 1 | -1) => ({
  forward: (facing === 1 ? 'right' : 'left') as 'right' | 'left',
  back: (facing === 1 ? 'left' : 'right') as 'right' | 'left',
});
/** back tap → release → forward + light, all relative to the seat's facing. */
function flickScript(facing: 1 | -1): SeatScript[] {
  const k = keys(facing);
  return [
    { held: { [k.back]: true }, events: [dir({ [k.back]: true })] },
    { events: [dir()] },
    { held: { [k.forward]: true }, events: [dir({ [k.forward]: true }), press('light')] },
  ];
}
function playSeat(r: PvPRound, seat: Seat, scripts: SeatScript[]): void {
  for (const script of scripts) {
    if (seat === 'p1') step(r, script); else step(r, {}, script);
  }
}
function waitAndCollect(r: PvPRound, s: Fight, expected: number, bound = releaseStep + 60): Map<string, number> {
  const seen = new Map<string, number>();
  for (let i = 0; i < bound && seen.size < expected; i++) {
    step(r);
    for (const event of s.events) {
      if (event.type === 'projectile' && event.projectile?.phase === 'spawn' && !seen.has(event.projectile.owner)) {
        seen.set(event.projectile.owner, i + 1);
      }
    }
  }
  return seen;
}

test('back → forward + light starts dirtFlick for a worker seat in either slot and both relative sides', () => {
  for (const seat of ['p1', 'p2'] as const) {
    for (const facing of [1, -1] as const) {
      const matchup: RoundMatchup = seat === 'p1' ? { p1: 'worker', p2: 'boxer' } : { p1: 'boxer', p2: 'worker' };
      const { round: r, s } = round(matchup);
      if ((seat === 'p1') === (facing === -1)) {
        const px = s.player.x; s.player.x = s.worker.x; s.worker.x = px;
        s.player.facing = -1; s.worker.facing = 1;
      }
      playSeat(r, seat, flickScript(facing));
      const f = fighterOf(s, seat);
      assert.equal(f.action?.kind, 'dirtFlick', `${seat} facing ${facing}: recipe → dirtFlick`);
      const slot = slotOf(seat);
      assert.deepEqual(s.dirtFlick.pending[slot], { owner: slot, remaining: tuning.startup },
        `${seat}: the window opens with the move in its own slot`);
      const other = slot === 'player' ? 'worker' : 'player';
      assert.equal(s.dirtFlick.pending[other], null, `${seat}: the other slot stays free`);
      assert.equal(f.y, 0, 'the dig starts grounded');
      r.dispose();
    }
  }
});

test('the recipe stays distinct from thrust, wrong recipes stay poke', () => {
  // Clean double-forward still lunges (thrust), once the back tap is past its window.
  const thrust = round({ p1: 'worker', p2: 'boxer' });
  const k = keys(1);
  step(thrust.round, { held: { [k.back]: true }, events: [dir({ [k.back]: true })] });
  for (let i = 0; i < Math.ceil(combatData.commands.directionWindow / dt) + 2; i++) step(thrust.round);
  step(thrust.round, { held: { [k.forward]: true }, events: [dir({ [k.forward]: true })] });
  step(thrust.round, { events: [dir()] });
  step(thrust.round, { held: { [k.forward]: true }, events: [dir({ [k.forward]: true }), press('light')] });
  assert.equal(thrust.s.player.action?.kind, 'thrust', 'forward-forward+light stays the thrust after a stale back tap');
  thrust.round.dispose();

  // Back → forward → forward + light keeps the back-forward recipe, like the boxer counter over the ram.
  const precedence = round({ p1: 'worker', p2: 'boxer' });
  step(precedence.round, { held: { left: true }, events: [dir({ left: true })] });
  step(precedence.round, { events: [dir()] });
  step(precedence.round, { held: { right: true }, events: [dir({ right: true })] });
  step(precedence.round, { held: { right: true }, events: [dir({ right: true }), press('light')] });
  assert.equal(precedence.s.player.action?.kind, 'dirtFlick', 'a fresh back-forward wins over the double-forward');
  precedence.round.dispose();

  // Single forward + light is no recipe; holding instead of tapping never doubles a front.
  const wrong = round({ p1: 'worker', p2: 'boxer' });
  step(wrong.round, { held: { right: true }, events: [dir({ right: true }), press('light')] });
  assert.equal(wrong.s.player.action?.kind, 'poke', 'single forward + light pokes');
  wrong.round.dispose();
  const held = round({ p1: 'worker', p2: 'boxer' });
  for (let i = 0; i < 8; i++) {
    step(held.round, i === 7
      ? { held: { right: true }, events: [dir({ right: true }), press('light')] }
      : { held: { right: true }, events: [dir({ right: true })] });
  }
  assert.equal(held.s.player.action?.kind, 'poke', 'holding forward is one front, not a double tap');
  held.round.dispose();

  // Both directions held poison the history: the press pokes.
  const both = round({ p1: 'worker', p2: 'boxer' });
  step(both.round, { held: { left: true, right: true }, events: [dir({ left: true, right: true }), press('light')] });
  assert.equal(both.s.player.action?.kind, 'poke', 'left+right together is no recipe');
  both.round.dispose();
});

test('the recipe expires, respects block and a side change, and one press fires one move', () => {
  // Expiry: the light press arrives outside the special window → plain poke.
  const expired = round({ p1: 'worker', p2: 'boxer' });
  const k = keys(1);
  step(expired.round, { held: { [k.back]: true }, events: [dir({ [k.back]: true })] });
  step(expired.round, { events: [dir()] });
  step(expired.round, { held: { [k.forward]: true }, events: [dir({ [k.forward]: true })] });
  for (let i = 0; i < Math.ceil(specialWindow / dt) + 2; i++) step(expired.round);
  step(expired.round, { events: [press('light')] });
  assert.equal(expired.s.player.action?.kind, 'poke', 'an expired back-forward window pokes');
  expired.round.dispose();

  // Block absorbs the press and poisons the history: no dirtFlick through the guard.
  const blocked = round({ p1: 'worker', p2: 'boxer' });
  step(blocked.round, { held: { left: true, block: true }, events: [dir({ left: true, block: true })] });
  step(blocked.round, { held: { block: true }, events: [dir({ block: true })] });
  step(blocked.round, { held: { right: true, block: true }, events: [dir({ right: true, block: true }), press('light')] });
  assert.equal(blocked.s.player.action, null, 'a blocked press never starts a move');
  blocked.round.dispose();

  // Side change invalidates the relative history: the re-based forward tap is the first front.
  const swapped = round({ p1: 'worker', p2: 'boxer' });
  step(swapped.round, { held: { left: true }, events: [dir({ left: true })] });
  const px = swapped.s.player.x; swapped.s.player.x = swapped.s.worker.x; swapped.s.worker.x = px;
  swapped.s.player.facing = -1; swapped.s.worker.facing = 1;
  const k2 = keys(-1);
  step(swapped.round, { held: { [k2.forward]: true }, events: [dir({ [k2.forward]: true })] });
  step(swapped.round, { events: [press('light')] });
  assert.equal(swapped.s.player.action?.kind, 'poke', 'after the side change there is no back-forward history');
  swapped.round.dispose();

  // One new front fires one move: the stamps are consumed by the start.
  const once = round({ p1: 'worker', p2: 'boxer' });
  playSeat(once.round, 'p1', flickScript(1));
  assert.equal(once.s.player.action?.kind, 'dirtFlick');
  assert.equal(once.s.commands.backForward, -Infinity, 'the recipe stamps are cleared by the start');
  assert.equal(once.s.commands.forwardDouble, -Infinity);
  once.round.dispose();
});

test('two workers charge and release independently: a foreign window never empties the second throw', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'worker' }, 700);
  // Staggered starts: p1's window is already open when p2 executes the recipe.
  playSeat(r, 'p1', flickScript(1));
  assert.equal(s.player.action?.kind, 'dirtFlick');
  playSeat(r, 'p2', flickScript(-1));
  assert.equal(s.worker.action?.kind, 'dirtFlick', 'the second worker still starts a real dig');
  assert.ok(s.dirtFlick.pending.player, 'p1 window open');
  assert.ok(s.dirtFlick.pending.worker, 'p2 window open beside the foreign one');
  const seen = waitAndCollect(r, s, 2);
  assert.deepEqual([...seen.keys()].sort(), ['player', 'worker'], 'both workers released their own clod');
  assert.deepEqual(s.dirtFlick.active.map(clod => clod.owner).sort(), ['player', 'worker']);
  r.dispose();
});

test('both workers start in the same step and their windows run without a p1 advantage', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'worker' }, 700);
  const p1 = flickScript(1), p2 = flickScript(-1);
  for (let i = 0; i < p1.length; i++) step(r, p1[i]!, p2[i]!);
  assert.equal(s.player.action?.kind, 'dirtFlick');
  assert.equal(s.worker.action?.kind, 'dirtFlick');
  assert.equal(s.dirtFlick.pending.player!.remaining, s.dirtFlick.pending.worker!.remaining, 'identical remaining windows');
  const seen = waitAndCollect(r, s, 2);
  assert.equal(seen.get('player'), seen.get('worker'), 'the release lands on the same step for both');
  r.dispose();
});

test('an interrupt hits only its owner in PvP: the other worker keeps the charge and throws', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'worker' }, 700);
  playSeat(r, 'p1', flickScript(1));
  playSeat(r, 'p2', flickScript(-1));
  // Fixture interrupt of the p2 fighter mid-startup, exactly what a real counter-hit does.
  Object.assign(s.worker, { reaction: 'light', stun: .3, action: null });
  step(r);
  assert.equal(s.dirtFlick.pending.worker, null, 'the hit owner lost its own window');
  assert.ok(s.dirtFlick.pending.player, 'the other owner keeps charging');
  const seen = waitAndCollect(r, s, 1);
  assert.deepEqual([...seen.keys()], ['player'], 'only the untouched owner throws');
  r.dispose();
});

test('the worker guide prints the recipe with the existing device labels', () => {
  const entry = versusGuideEntries('worker', FIGHTERS).find(candidate => candidate.move === 'dirtFlick');
  assert.ok(entry, 'the guide has a dirtFlick card');
  assert.deepEqual(entry!.steps, [{ seq: [{ dir: 'back' }, { dir: 'forward' }], button: 'light' }]);
  assert.equal(versusCommand(entry!, null, 'p1', 1, 'worker', FIGHTERS), '← › → + J');
  assert.equal(versusCommand(entry!, null, 'p2', -1, 'worker', FIGHTERS), '→ › ← + Num 7');
});
