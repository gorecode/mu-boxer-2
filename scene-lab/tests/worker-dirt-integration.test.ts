import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FightSession, sessionOf } from '../src/fight/session.ts';
import { combatData, RANGED_ATTACK_IDS, WORKER_ATTACK_IDS } from '../src/fight/combat-data.ts';
import { editCel, moves } from '../src/fight/moves.ts';
import { initialDirtFlickMemory } from '../src/fight/dirt-flick-policy.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { copyTraining, type Fight } from '../src/fight/model.ts';
import type { FightInput } from '../src/fight/control-input.ts';

const dt = 1 / 120;
const idleFrame = (): FightInput => ({ held: { left: false, right: false, down: false, up: false, block: false }, events: [], jump: false, dodge: false });
const blockFrame = (): FightInput => ({ ...idleFrame(), held: { ...idleFrame().held, block: true } });

function steps(session: FightSession, count: number, input: FightInput = idleFrame()): void {
  for (let i = 0; i < count; i++) session.stepFrame(input);
}
function until(session: FightSession, done: () => boolean, seconds = 8, input: FightInput = idleFrame()): void {
  const count = Math.round(seconds / dt);
  for (let i = 0; i < count && !done(); i++) session.stepFrame(input);
  assert.ok(done(), 'expected the transition within the bounded wait');
}
/** A live street fight one step past the countdown with the player parked at `distance` from the worker. */
function streetFight(distance: number): FightSession {
  const session = new FightSession('street');
  session.start();
  steps(session, Math.round(1.75 / dt));
  const s = session.state as unknown as Fight;
  s.player.x = s.worker.x - distance; s.player.facing = 1; s.worker.facing = -1;
  return session;
}

test('the dirtFlick catalog entry keeps the approved schedule and a hit-less ranged active cel', () => {
  const m = moves.dirtFlick;
  assert.equal(WORKER_ATTACK_IDS.includes('dirtFlick'), true);
  assert.equal(RANGED_ATTACK_IDS.includes('dirtFlick'), true);
  assert.deepEqual(m.cels.map(cel => [cel.phase, Math.round(cel.duration * 1000), cel.pose, cel.hit.length]),
    [['windup', 160, 13, 0], ['windup', 120, 14, 0], ['active', 160, 15, 0], ['recovery', 140, 0, 0]]);
  assert.equal(Math.round((m.windup + Number.EPSILON) * 1000), 280, 'the GIF leading idle is not part of the startup');
  assert.equal(Math.round(m.active * 1000), 160);
  for (const pose of [13, 14, 15]) {
    assert.ok(combatData.geometry.worker[pose]?.length, `hurt geometry for pose ${pose}`);
    assert.ok(combatData.geometry.face.worker[pose]?.length, `face geometry for pose ${pose}`);
  }
});

test('the validator accepts the ranged active cel without a zone and refuses a melee one', () => {
  const session = new FightSession('street', true);
  const snapshot = session.profile();
  assert.deepEqual(snapshot.dirtFlick.map(cel => cel.hit.length), [0, 0, 0, 0]);
  const melee = structuredClone(snapshot);
  assert.throws(() => editCel('poke', 1, { hit: [] }, melee as never));
  // The ranged active cel stays zone-free: any hit patch is invalid there.
  const ranged = structuredClone(snapshot);
  assert.throws(() => editCel('dirtFlick', 2, { hit: [{ left: 10, bottom: 0, right: 60, top: 40 }] }, ranged as never));
  session.dispose();
});

test('a scenario throw releases one clod exactly at the release key even across several active ticks', () => {
  const session = new FightSession('street', true);
  session.start();
  steps(session, Math.round(1.75 / dt));
  const release = moves.dirtFlick.cels.findIndex(cel => cel.phase === 'active');
  session.training.previewAction('dirtFlick', release);
  assert.ok(session.state.dirtFlick.pending.worker, 'the action arms the release window');
  let spawns = 0, activeTicks = 0;
  for (let i = 0; i < Math.round(.5 / dt); i++) {
    session.stepFrame(idleFrame());
    const view = session.state;
    spawns += view.events.filter(event => event.type === 'projectile' && event.projectile?.phase === 'spawn').length;
    if (view.worker.action?.kind === 'dirtFlick' && view.worker.action.time >= moves.dirtFlick.windup) activeTicks++;
    if (view.dirtFlick.active.length) {
      assert.equal(spawns, 1, 'exactly one spawn');
      assert.equal(view.dirtFlick.pending.worker, null);
      assert.equal(view.dirtFlick.active[0].owner, 'worker');
      assert.equal(view.dirtFlick.active[0].facing, view.worker.facing);
    }
  }
  assert.equal(spawns, 1);
  assert.ok(activeTicks > 1, 'the release key spans several model steps');
  session.dispose();
});

test('an interruption before the release spawns nothing', () => {
  const session = new FightSession('street', true);
  session.start();
  steps(session, Math.round(1.75 / dt));
  session.training.previewAction('dirtFlick', 0);
  steps(session, 6);
  // A counter-hit during the dig interrupts the owner: the window cancels, no clod ever appears.
  const worker = session.state.worker;
  Object.assign(worker, { reaction: 'light', stun: .3, action: null });
  for (let i = 0; i < Math.round(.4 / dt); i++) session.stepFrame(idleFrame());
  assert.equal(session.state.dirtFlick.active.length, 0, 'interrupted dig never spawns');
  assert.equal(session.state.dirtFlick.pending.worker, null);
  session.dispose();
});

test('the brain throws at a waiting range, the clod stuns the face and the brain pursues into an existing strike', () => {
  const session = streetFight(700);
  // The first confirmed window only latches: one jab closes it, the next waiting window throws.
  let thrown = false;
  for (let i = 0; i < Math.round(4 / dt); i++) {
    const t = session.state.time;
    session.stepFrame(t >= .25 && t < .3 ? { ...idleFrame(), events: [{ type: 'press', button: 'light' }] } : idleFrame());
    if (session.state.dirtFlick.active.length) { thrown = true; break; }
  }
  assert.ok(thrown, 'the brain threw after the second waiting window');
  assert.equal(session.state.dirtFlick.active[0].owner, 'worker');
  until(session, () => session.state.dirtFlick.faceStun.player !== null, 2);
  let faceEvent = false;
  for (let i = 0; i < Math.round(.2 / dt) && !faceEvent; i++) {
    faceEvent = session.state.events.some(event => event.type === 'projectile' && event.projectile?.phase === 'contact' && event.projectile.outcome === 'face');
    session.stepFrame(idleFrame());
  }
  assert.ok(faceEvent, 'the contact event names the face outcome');
  const stun = session.state.dirtFlick.faceStun.player!;
  assert.equal(stun.owner, 'worker', 'the confirmed face stun carries its owner');
  assert.ok(session.state.player.stun > 0, 'the face hit stuns the player');
  // Confirmed outcome: the worker closes fast on the face stun and an existing strike is attempted.
  until(session, () => Math.abs(session.state.player.x - session.state.worker.x) <= 340, 2.5);
  until(session, () => {
    const kind = session.state.worker.action?.kind;
    return !!kind && WORKER_ATTACK_IDS.includes(kind);
  }, 2);
  assert.ok(session.state.brain.dirt.memory.consumedOutcomeId !== null, 'the policy consumed the face outcome');
  session.dispose();
});

test('a guarded player consumes the clod without a face stun, and the brain does not pursue', () => {
  const session = streetFight(700);
  let thrown = false;
  for (let i = 0; i < Math.round(4 / dt); i++) {
    const t = session.state.time;
    session.stepFrame(t >= .25 && t < .3 ? { ...idleFrame(), events: [{ type: 'press', button: 'light' }] } : blockFrame());
    if (session.state.dirtFlick.active.length) { thrown = true; break; }
  }
  assert.ok(thrown, 'the brain threw');
  until(session, () => session.state.events.some(event => event.type === 'projectile' && event.projectile?.phase === 'contact'), 3, blockFrame());
  assert.equal(session.state.dirtFlick.faceStun.player, null, 'the block holds the clod without a face stun');
  steps(session, Math.round(.35 / dt));
  assert.equal(session.state.brain.dirt.memory.mode, 'idle', 'no pursue without a confirmed face outcome');
  session.dispose();
});

test('no throw against an attacking or a too-close player', () => {
  const jab: FightInput = { ...idleFrame(), events: [{ type: 'press', button: 'light' }] };
  for (const [name, distance, input] of [['attacking', 700, jab], ['too close', 400, idleFrame()]] as const) {
    const session = streetFight(distance);
    for (let i = 0; i < Math.round(2.5 / dt); i++) session.stepFrame(name === 'attacking' && i % 6 === 0 ? input : idleFrame());
    const pending = session.state.dirtFlick.pending;
    assert.equal(session.state.dirtFlick.active.length + (pending.player || pending.worker ? 1 : 0), 0, `${name}: no throw`);
    assert.equal(session.state.brain.dirt.memory.mode, 'idle');
    session.dispose();
  }
});

test('a mid-flight moment restores the clod, the effect source and the policy memory without a new launch', () => {
  const session = new FightSession('street', true);
  session.start();
  steps(session, Math.round(1.75 / dt));
  const release = moves.dirtFlick.cels.findIndex(cel => cel.phase === 'active');
  session.training.previewAction('dirtFlick', release);
  until(session, () => session.state.dirtFlick.active.length > 0, 2);
  steps(session, 12);
  const before = session.state;
  const memory = { ...initialDirtFlickMemory(before.worker.facing === -1 ? -1 : 1, 1), mode: 'awaiting' as const, cooldownUntil: before.time + 3, opportunities: 2 };
  (before.brain.dirt as { memory: typeof memory }).memory = memory;
  const parsed = parseTrainingSnapshot(serializeTrainingSnapshot(copyTraining(before), { speed: 1, hitboxes: false }));
  const restored = restoreTrainingSnapshot(parsed);
  assert.equal(restored.dirtFlick.active.length, 1, 'the flying clod rides in the file');
  assert.deepEqual(restored.dirtFlick.active[0], before.dirtFlick.active[0]);
  assert.deepEqual(restored.brain.dirt.memory, memory, 'cooldown and consume marker survive');
  // Continuing the restored moment finishes the flight without a second clod or a fresh window.
  const continued = sessionOf(restored);
  let spawns = 0;
  for (let i = 0; i < Math.round(1.5 / dt); i++) {
    continued.stepFrame(idleFrame());
    spawns += continued.state.events.filter(event => event.type === 'projectile' && event.projectile?.phase === 'spawn').length;
  }
  assert.equal(spawns, 0, 'the restored moment never re-launches');
  continued.dispose();
  session.dispose();
});
