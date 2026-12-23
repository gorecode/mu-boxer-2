import assert from 'node:assert/strict';
import { test } from 'node:test';
import { idleInput, type Fight } from '../src/fight/model.ts';
import { createFightState } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { combatData } from '../src/fight/combat-data.ts';
import type { QueueBarrier } from '../src/fight/types.ts';

/**
 * The queue barrier's visual lifecycle contract (#1080): the pending cast owns
 * the floor warning window, the barrier materializes unresolved, one overlap
 * resolves the repulsion exactly once, and the resolved barrier keeps drawing
 * a short visible fade while contact eligibility stays closed. A lingering
 * resolved barrier never delays the next window, the TTL path expires without
 * contact, and a fresh session carries no stale barrier drawing.
 */
const dt = 1 / 120;
const tuning = combatData.projectile.queue;

interface Stage { session: FightSession; s: Fight }
/** Training fixture on the default marks; both controllers idle so the staging stays exact. */
function stage(playerX = 430, workerX = 600): Stage {
  const s = createFightState('street', true), session = new FightSession('street', true, s);
  s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0;
  s.player.x = playerX; s.worker.x = workerX;
  s.player.facing = playerX < workerX ? 1 : -1; s.worker.facing = playerX < workerX ? -1 : 1;
  return { session, s };
}
function steps(session: FightSession, count: number): void {
  for (let i = 0; i < count; i++) session.step(idleInput(), dt);
}
function cast(stage: Stage): void {
  stage.session.training.launchQueue('player');
}
const barrierOf = (s: Fight): QueueBarrier => {
  const barrier = s.queue.active[0];
  assert.ok(barrier, 'the barrier is on screen');
  return barrier;
};

test('the pending cast arms the warning window, then the barrier materializes unresolved', () => {
  const b = stage(430, 900);
  cast(b);
  assert.ok(b.s.queue.pending.player, 'the pending warning window is armed');
  assert.equal(b.s.queue.pending.player!.remaining, tuning.startup, 'the pinned startup stays on the window');
  steps(b.session, Math.ceil(tuning.startup / dt) - 1);
  assert.ok(b.s.queue.pending.player, 'the warning still shows one step before the release');
  steps(b.session, 1);
  assert.equal(b.s.queue.pending.player, null, 'the window closed');
  assert.equal(b.s.queue.active.length, 1, 'the barrier materialized');
  const barrier = barrierOf(b.s);
  assert.equal(barrier.resolved, false, 'the barrier starts unresolved');
  assert.equal(barrier.resolvedAt, null, 'no resolve stamp before contact');
  assert.ok(Math.abs(barrier.x - (b.s.player.x + b.s.player.facing * tuning.launchAhead)) < 1, 'the barrier sits at the cast point');
  b.session.dispose();
});

test('an immediate overlap resolves the repulsion once and the barrier keeps a short visible fade', () => {
  const b = stage(430, 600);
  cast(b);
  steps(b.session, Math.ceil(tuning.startup / dt) + 1);
  const barrier = barrierOf(b.s);
  assert.equal(barrier.resolved, true, 'the overlap resolved immediately');
  assert.ok(barrier.resolvedAt !== null, 'the resolve stamp is set');
  assert.equal(b.s.worker.hp, combatData.fighters.worker.hp - tuning.damage, 'exactly one contact applied');
  // The resolved barrier keeps drawing its fade: contact eligibility closed, visuals alive.
  // The contact's hitstop freezes the world first, so the bound is generous.
  const fadeBound = Math.ceil((combatData.projectile.queue.fade + 0.15) / dt);
  let visibleSteps = 0;
  for (let i = 0; i < fadeBound; i++) {
    steps(b.session, 1);
    const lingering = b.s.queue.active.find(entry => entry.id === barrier.id);
    if (!lingering) break;
    assert.equal(lingering.resolved, true, 'the lingering barrier stays resolved');
    visibleSteps += 1;
  }
  assert.ok(visibleSteps >= 5, `the fade keeps the barrier visible for a stretch (${visibleSteps})`);
  assert.equal(b.s.worker.hp, combatData.fighters.worker.hp - tuning.damage, 'no second damage during the fade');
  assert.equal(b.s.queue.active.some(entry => entry.id === barrier.id), false, 'the fade ended and the drawing left');
  b.session.dispose();
});

test('a lingering resolved barrier never delays the next window', () => {
  const b = stage(430, 600);
  cast(b);
  steps(b.session, Math.ceil(tuning.startup / dt) + 1);
  assert.equal(b.s.queue.active[0]!.resolved, true, 'the first cast resolved');
  // The next window arms immediately while the resolved fade still draws.
  cast(b);
  assert.ok(b.s.queue.pending.player, 'the second window armed during the fade');
  b.session.dispose();
});

test('a lingering resolved barrier never contacts again', () => {
  const b = stage(430, 600);
  cast(b);
  steps(b.session, Math.ceil(tuning.startup / dt) + 1);
  const barrier = barrierOf(b.s);
  const hpAfterResolve = b.s.worker.hp;
  assert.equal(barrier.resolved, true);
  steps(b.session, Math.ceil(combatData.projectile.queue.fade / dt) + 4);
  assert.equal(b.s.worker.hp, hpAfterResolve, 'the fade deals no second contact');
  b.session.dispose();
});

test('an out-of-range barrier expires at its TTL without contact', () => {
  const b = stage(430, 900);
  cast(b);
  steps(b.session, Math.ceil(tuning.startup / dt) + 1);
  assert.equal(b.s.queue.active.length, 1, 'the barrier materialized out of reach');
  assert.equal(barrierOf(b.s).resolved, false, 'no contact out of range');
  steps(b.session, Math.ceil(tuning.ttl / dt) + 2);
  assert.equal(b.s.queue.active.length, 0, 'the TTL expired the barrier');
  assert.equal(b.s.worker.hp, combatData.fighters.worker.hp, 'the TTL path deals no damage');
  b.session.dispose();
});

test('the mirrored cast spawns the barrier ahead of the left facing and resolves once', () => {
  // Grandma stands on the right, the dummy on the left; the barrier lands at
  // the player's position minus the registered launchAhead and contacts once.
  const s = createFightState('street', true), session = new FightSession('street', true, s);
  s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0;
  s.player.x = 870; s.worker.x = 600;
  s.player.facing = -1; s.worker.facing = 1;
  session.training.launchQueue('player');
  assert.ok(s.queue.pending.player, 'the mirrored window armed');
  steps(session, Math.ceil(tuning.startup / dt) + 1);
  const barrier = s.queue.active[0]!;
  assert.ok(Math.abs(barrier.x - (870 - tuning.launchAhead)) < 1, 'the barrier sits ahead of the left facing');
  assert.equal(barrier.resolved, true, 'the left dummy resolved the barrier');
  assert.equal(s.worker.hp, combatData.fighters.worker.hp - tuning.damage, 'exactly one contact applied');
  session.dispose();
});

test('a fresh session carries no stale barrier drawing', () => {
  const b = stage(430, 600);
  cast(b);
  steps(b.session, Math.ceil(tuning.startup / dt) + 1);
  b.session.dispose();
  const fresh = stage(430, 600);
  assert.equal(fresh.s.queue.active.length, 0, 'no barrier in a fresh session');
  assert.equal(fresh.s.queue.pending.player, null, 'no pending window in a fresh session');
  fresh.session.dispose();
});
