import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFight, copyTraining, idleInput, sessionOf, type Fight, type FightEvent, type Input } from '../src/fight/model.ts';
import { createFightState } from '../src/fight/state.ts';
import { FightSession } from '../src/fight/session.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { moves, type Box } from '../src/fight/moves.ts';
import { fighterFaceZones, fighterGeometry } from '../src/fight/geometry.ts';
import { entryT, firstContact } from '../src/fight/projectiles.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot, SnapshotError, type TrainingSnapshot } from '../src/fight/snapshot.ts';
import type { FighterId } from '../src/fight/context.ts';
import type { ProjectileEvent } from '../src/fight/types.ts';

const dt = 1 / 120;
const tuning = combatData.projectile.dirtFlick;
const releaseStep = Math.ceil(tuning.startup / dt);
const jabDamage = combatData.moves.jab.damage;
const press = (button: 'light'): { frame: Parameters<FightSession['stepFrame']>[0] } => ({
  frame: { held: { left: false, right: false, down: false, up: false, block: false }, events: [{ type: 'press', button }], jump: false, dodge: false },
});

interface Stage { session: FightSession; s: Fight }
/** Training fixture on the default marks; both controllers idle so the staging stays exact. */
function stage(playerX = 430, workerX = 1170): Stage {
  const s = createFightState('street', true), session = new FightSession('street', true, s);
  s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0;
  s.player.x = playerX; s.worker.x = workerX;
  s.player.facing = playerX < workerX ? 1 : -1; s.worker.facing = playerX < workerX ? -1 : 1;
  return { session, s };
}
/** Real-round fixture: HP reaches zero, so the round can actually end. */
function roundStage(playerX = 430, workerX = 1170): Stage {
  const s = createFight('street', false), session = sessionOf(s);
  s.phase = 'fighting'; s.resume = 'fighting'; s.countdown = 0;
  s.player.x = playerX; s.worker.x = workerX;
  s.player.facing = playerX < workerX ? 1 : -1; s.worker.facing = playerX < workerX ? -1 : 1;
  return { session, s };
}
function steps(session: FightSession, count: number): void {
  for (let i = 0; i < count; i++) session.step(idleInput(), dt);
}
function projectileEvents(s: Fight, phase: ProjectileEvent['phase']): ProjectileEvent[] {
  return s.events.filter(event => event.type === 'projectile' && event.projectile?.phase === phase).map(event => event.projectile!);
}
/** Steps until a fresh projectile event of the phase appears; fails after a bound. */
function untilEvent(stage: Stage, phase: 'spawn' | 'contact' | 'expire', bound = 420): number {
  for (let i = 0; i < bound; i++) {
    stage.session.step(idleInput(), dt);
    if (projectileEvents(stage.s, phase).length) return i + 1;
  }
  assert.fail(`no ${phase} event within ${bound} steps`);
  return -1;
}
function contactEvent(s: Fight): FightEvent {
  const events = s.events.filter(event => event.type === 'projectile' && event.projectile?.phase === 'contact');
  assert.equal(events.length, 1, 'exactly one contact event on the landing step');
  return events[0]!;
}
const launch = (stage: Stage, owner: FighterId = 'worker'): void => stage.session.training.launchDirtFlick(owner);

test('the clod flies before it can touch anyone: nothing happens during startup or free flight', () => {
  const { session, s } = stage(620);
  launch({ session, s });
  assert.deepEqual(s.dirtFlick.pending.worker, { owner: 'worker', remaining: tuning.startup });
  assert.equal(s.dirtFlick.pending.player, null, 'the other owner has no window');
  steps(session, releaseStep - 1);
  assert.ok(s.dirtFlick.pending.worker, 'the release window is still running');
  assert.equal(s.dirtFlick.active.length, 0, 'no clod before the release');
  assert.equal(s.player.hp, s.player.maxHp, 'no damage in flight');
  steps(session, 1);
  assert.equal(s.dirtFlick.pending.worker, null);
  assert.equal(s.dirtFlick.active.length, 1);
  const spawn = projectileEvents(s, 'spawn');
  assert.equal(spawn.length, 1);
  assert.deepEqual([spawn[0]!.owner, spawn[0]!.id], ['worker', 1]);
  const clod = s.dirtFlick.active[0]!;
  assert.equal(clod.owner, 'worker');
  assert.equal(clod.facing, -1, 'the launch-time facing is stored');
  assert.ok(Math.abs(clod.x - (s.worker.x - tuning.launchAhead)) < 12, 'released ahead of the owner');
  assert.ok(Math.abs(clod.y - tuning.launchHeight) < 12, 'released at the launch height');
  assert.equal(clod.vx, -tuning.forwardSpeed);
  assert.ok(clod.vy < tuning.upSpeed, 'gravity already acts');
  const hpBefore = s.player.hp;
  steps(session, 30);
  assert.equal(s.player.hp, hpBefore, 'flight alone deals no damage');
  assert.equal(s.dirtFlick.faceStun.player, null, 'no face confirmation before a contact');
});

test('a clean face hit stuns through the model: damage, interrupt, confirmed source with remaining', () => {
  const { session, s } = stage(780);
  launch({ session, s });
  untilEvent({ session, s }, 'contact');
  const contact = contactEvent(s);
  assert.equal(contact.projectile!.outcome, 'face');
  assert.equal(contact.projectile!.owner, 'worker');
  assert.equal(contact.target, 'player');
  assert.ok(contact.x > 770 && contact.x < 850 && contact.y > 480 && contact.y < 575, 'the contact point sits on the face zone');
  assert.equal(s.player.hp, s.player.maxHp - tuning.damage);
  assert.ok(s.player.stun > 0.5, 'the existing hurt rules carry the stun');
  assert.equal(s.player.reaction, 'light', 'a brief reaction, never launch or down');
  assert.deepEqual(s.dirtFlick.faceStun.player, { owner: 'worker', projectileId: 1, remaining: tuning.faceStun });
  assert.equal(s.dirtFlick.active.length, 0, 'the clod is consumed');
  assert.ok(contact.projectile!.stunRemaining !== undefined && contact.projectile!.stunRemaining <= tuning.faceStun, 'the event carries the remaining stun');
});

test('the confirmed face stun counts down on the fight clock and control returns afterwards', () => {
  const { session, s } = stage(780);
  launch({ session, s });
  untilEvent({ session, s }, 'contact');
  assert.ok(s.player.stun > 0);
  steps(session, Math.ceil(tuning.faceStun / dt) + 10); // the post-hit hitstop freezes the victim timers briefly
  assert.equal(s.player.stun, 0, 'the stun expired');
  assert.equal(s.player.reaction, null);
  assert.equal(s.dirtFlick.faceStun.player, null, 'the confirmation cleared with the effect');
  session.stepFrame(press('light').frame);
  steps(session, 2);
  assert.equal(s.player.action?.kind, 'jab', 'the victim acts normally after the stun');
});

test('a non-face hit stays small: damage and flash without stun, action loss or input lock', () => {
  const { session, s } = stage(430);
  launch({ session, s });
  steps(session, releaseStep + 50);
  session.stepFrame(press('light').frame);
  steps(session, 1);
  assert.equal(s.player.action?.kind, 'jab', 'the jab is running when the clod arrives');
  untilEvent({ session, s }, 'contact');
  const contact = contactEvent(s);
  assert.equal(contact.projectile!.outcome, 'body');
  assert.equal(s.player.hp, s.player.maxHp - tuning.damage);
  assert.equal(s.player.stun, 0, 'no stun outside the face');
  assert.equal(s.player.reaction, null, 'no reaction pose');
  assert.equal(s.player.action?.kind, 'jab', 'the current attack is not interrupted');
  assert.equal(s.dirtFlick.faceStun.player, null, 'no face confirmation');
  steps(session, 40);
  assert.equal(s.player.action, null, 'the attack finished its own timeline');
});

test('a raised fist is met before the face behind it: first contact along the path', () => {
  const forward: Box = { left: 250, bottom: 300, right: 350, top: 400 };
  const head: Box = { left: 100, bottom: 300, right: 200, top: 400 };
  const face: Box = { left: 150, bottom: 310, right: 200, top: 395 };
  const sweep = { fromX: 500, fromY: 350, toX: 0, toY: 350 };
  assert.deepEqual(firstContact(sweep, [head], [face], 0), { t: 300 / 500, outcome: 'face' });
  const shielded = firstContact(sweep, [forward, head], [face], 0)!;
  assert.equal(shielded.outcome, 'body', 'the hand shields the face behind it');
  assert.ok(shielded.t < 300 / 500, 'the hand is met strictly earlier');
});

test('entry resolves identically for mirrored, vertical and frozen motion, and picks the entry point', () => {
  const box: Box = { left: 200, bottom: 300, right: 250, top: 400 };
  const straight = entryT({ fromX: 300, fromY: 350, toX: 100, toY: 350 }, box, 0)!;
  const mirrored = entryT({ fromX: 150, fromY: 350, toX: 350, toY: 350 }, box, 0)!;
  assert.ok(Math.abs(straight - 0.25) < 1e-9, 'the entry, not the exit, of the step segment');
  assert.ok(Math.abs(mirrored - 0.25) < 1e-9, 'the same entry from the other side');
  const vertical = entryT({ fromX: 225, fromY: 500, toX: 225, toY: 100 }, box, 0)!;
  assert.ok(Math.abs(vertical - 0.25) < 1e-9, 'vertical motion enters through the top');
  assert.equal(entryT({ fromX: 225, fromY: 900, toX: 225, toY: 700 }, box, 0), null, 'a miss is null');
  const radius = entryT({ fromX: 300, fromY: 350, toX: 280, toY: 350 }, box, 10)!;
  assert.ok(radius < straight, 'the clod radius grows the swept volume');
  assert.equal(entryT({ fromX: 225, fromY: 350, toX: 225, toY: 350 }, box, 0), 0, 'a zero-length sweep still reports a present overlap at t=0');
});

test('face zones follow the pose: stance, crouch, getup, down, facing and action cels', () => {
  const { s } = stage(620);
  const f = s.player, catalog = moves;
  const zones = () => fighterFaceZones(f, false, catalog);
  const hurt = () => fighterGeometry(f, false, catalog).hurt;
  const insideHurt = () => zones().every(zone => hurt().some(box =>
    zone.left >= box.left - 1e-9 && zone.right <= box.right + 1e-9 && zone.bottom >= box.bottom - 1e-9 && zone.top <= box.top + 1e-9));
  assert.ok(zones().length > 0 && insideHurt(), 'the stance face sits inside the standing hurt');
  assert.ok(zones().every(zone => zone.bottom > 450), 'the stance face is the head region, not the whole upper half');
  f.crouch = true;
  assert.ok(zones().length > 0 && zones().every(zone => zone.top < 300) && insideHurt(), 'the crouching face drops with the pose');
  f.crouch = false;
  f.reaction = 'down';
  assert.equal(zones().length, 0, 'a lying fighter has no face zone');
  f.reaction = 'getup';
  assert.ok(zones().length > 0 && zones().every(zone => zone.top < 300), 'the rise shows the crouching face');
  f.reaction = null;
  f.facing = -1;
  const mirrored = zones();
  f.facing = 1;
  const forward = zones();
  assert.ok(forward.every((zone, i) => Math.abs(zone.left + mirrored[i]!.right - 2 * f.x) < 1e-9), 'mirroring flips around the fighter');
  assert.ok(forward.every((zone, i) => zone.right > mirrored[i]!.right), 'the face stays on the facing side');
  const spinCels = moves.spin.cels;
  s.worker.facing = -1;
  s.worker.action = { kind: 'spin', time: spinCels[0]!.duration / 2, connected: false };
  assert.equal(fighterFaceZones(s.worker, true, catalog).length, 0, 'a pose without an entry has no face');
  s.worker.action = { kind: 'spin', time: spinCels[0]!.duration + 0.01, connected: false };
  assert.ok(fighterFaceZones(s.worker, true, catalog).length > 0, 'the catalogued worker pose shows its face');
  s.worker.action = null;
});

test('blocking holds the clod: guard reaction, no HP damage, no face effect', () => {
  const { session, s } = stage(620);
  launch({ session, s });
  let landed = -1;
  for (let i = 0; i < 420; i++) {
    session.step({ ...idleInput(), block: true } satisfies Input, dt);
    if (projectileEvents(s, 'contact').length) { landed = i + 1; break; }
  }
  assert.ok(landed > 0, 'the clod reached the blocker');
  const contact = contactEvent(s);
  assert.equal(contact.projectile!.outcome, 'blocked');
  assert.equal(s.player.hp, s.player.maxHp, 'a blocked clod costs no HP in this iteration');
  assert.equal(s.dirtFlick.faceStun.player, null, 'no face stun through the guard');
  assert.ok(s.player.guard < 100, 'the guard takes the existing guard damage');
  assert.equal(s.blocked + s.p2.blocked, 1, 'the blocked counter follows the melee bookkeeping');
});

test('crouching under the arc is a miss; the clod expires on the ground', () => {
  const { session, s } = stage(620);
  launch({ session, s });
  let landed = false;
  for (let i = 0; i < 300; i++) {
    session.step({ ...idleInput(), down: true } satisfies Input, dt);
    if (projectileEvents(s, 'contact').length) { landed = true; break; }
    if (projectileEvents(s, 'expire').length) break;
  }
  assert.equal(landed, false, 'the arc passes over the crouch');
  assert.equal(s.player.hp, s.player.maxHp);
  const expire = projectileEvents(s, 'expire');
  assert.equal(expire.length, 1);
  assert.equal(expire[0]!.reason, 'ground');
  assert.equal(s.dirtFlick.active.length, 0);
});

test('a clod leaves the arena bounds and is removed there', () => {
  const { session, s } = stage(620, 1100);
  launch({ session, s });
  for (let i = 0; i < 300; i++) {
    session.step({ ...idleInput(), down: true } satisfies Input, dt);
    if (projectileEvents(s, 'expire').length) break;
  }
  const expire = projectileEvents(s, 'expire');
  assert.equal(expire.length, 1);
  assert.equal(expire[0]!.reason, 'arena', 'the clod leaves at the wall instead of landing inside');
  assert.equal(s.dirtFlick.active.length, 0);
});

test('the TTL removes a clod nobody met', () => {
  const { session, s } = stage(620);
  // Fixture clod launched steeply upward, out of everyone's reach: ground and arena never catch it first.
  s.dirtFlick.active.push({ id: 1, owner: 'worker', facing: -1, x: 1000, y: 300, vx: 0, vy: 3000, age: 0 });
  let expireStep = -1;
  for (let i = 0; i < 320; i++) {
    session.step(idleInput(), dt);
    if (projectileEvents(s, 'expire').length) { expireStep = i + 1; break; }
  }
  assert.ok(expireStep > 0, 'the clod expired');
  assert.equal(projectileEvents(s, 'expire')[0]!.reason, 'ttl');
  assert.ok(Math.abs(expireStep - Math.ceil(tuning.ttl / dt)) <= 1, 'the TTL runs on flight time, not wall time');
  assert.equal(s.player.hp, s.player.maxHp, 'an unreachable victim is not touched');
  assert.equal(s.dirtFlick.active.length, 0);
});

test('a downed or invulnerable fighter keeps the defensive contract: no contact at all', () => {
  const { session, s } = stage(620);
  s.player.invulnerable = 5;
  launch({ session, s });
  const fly = untilEvent({ session, s }, 'expire');
  assert.ok(fly > releaseStep + 40, 'the clod crossed the whole victim area without touching');
  s.player.invulnerable = 0;
  // A lying fighter: the stun fixture keeps the down reaction over the whole pass.
  s.player.stun = 2;
  s.player.reaction = 'down';
  launch({ session, s });
  steps(session, releaseStep + 60);
  assert.equal(projectileEvents(s, 'contact').length, 0, 'a lying victim is never hit');
  assert.equal(s.player.hp, s.player.maxHp);
});

test('both sides throw: the mirrored staging gives the mirrored outcome on the same step', () => {
  const left = stage(430, 820);
  launch(left, 'player');
  const right = stage(820, 430);
  launch(right, 'worker');
  const leftStep = untilEvent(left, 'contact');
  const rightStep = untilEvent(right, 'contact');
  assert.equal(leftStep, rightStep, 'the seat order carries no timing advantage');
  assert.equal(contactEvent(left.s).projectile!.outcome, 'face');
  assert.equal(contactEvent(right.s).projectile!.outcome, 'face');
  assert.equal(right.s.dirtFlick.faceStun.player!.owner, 'worker');
  assert.equal(left.s.dirtFlick.faceStun.worker!.owner, 'player');
});

test('two clods landing in the same step both apply: no slot priority', () => {
  const { session, s } = stage(430, 720);
  // Fixture pair released where each victim's face already overlaps the swept volume: both t=0 contacts.
  s.dirtFlick.active.push(
    { id: 1, owner: 'player', facing: 1, x: 698, y: 525, vx: tuning.forwardSpeed, vy: tuning.upSpeed, age: 0 },
    { id: 2, owner: 'worker', facing: -1, x: 452, y: 525, vx: -tuning.forwardSpeed, vy: tuning.upSpeed, age: 0 },
  );
  let landed = -1;
  for (let i = 0; i < 200 && landed < 0; i++) {
    session.step(idleInput(), dt);
    if (projectileEvents(s, 'contact').length === 2) landed = i + 1;
  }
  assert.ok(landed > 0, 'both clods landed on the same step');
  assert.equal(s.player.hp, s.player.maxHp - tuning.damage, 'the player was hit exactly once');
  assert.equal(s.worker.hp, s.worker.maxHp - tuning.damage, 'the worker was hit exactly once');
  assert.equal(s.dirtFlick.faceStun.player!.owner, 'worker');
  assert.equal(s.dirtFlick.faceStun.worker!.owner, 'player');
  assert.equal(s.dirtFlick.active.length, 0);
});

test('one clod damages once: a consumed id never strikes again, the next id is fresh', () => {
  const { session, s } = stage(780);
  launch({ session, s });
  untilEvent({ session, s }, 'contact');
  assert.equal(s.player.hp, s.player.maxHp - tuning.damage);
  steps(session, 10);
  assert.equal(s.player.hp, s.player.maxHp - tuning.damage, 'no second application of the same id');
  assert.equal(projectileEvents(s, 'contact').length, 0);
  launch({ session, s });
  untilEvent({ session, s }, 'contact');
  assert.equal(s.player.hp, s.player.maxHp - 2 * tuning.damage, 'the next clod is a fresh id');
  assert.equal(s.dirtFlick.faceStun.player!.projectileId, 2, 'the confirmation names the new source, not a stale one');
});

test('different distances on one parabola: face at point blank, skull top mid-way, body where the arc dips', () => {
  const near = stage(880);
  launch(near);
  untilEvent(near, 'contact');
  assert.equal(contactEvent(near.s).projectile!.outcome, 'face', 'point blank meets the rising clod with the face');
  const mid = stage(620);
  launch(mid);
  untilEvent(mid, 'contact');
  const midContact = contactEvent(mid.s);
  assert.equal(midContact.projectile!.outcome, 'body', 'mid-way the arc clips the skull above the face zone');
  assert.ok(midContact.y > 555, 'the mid-range contact sits above the face band: no face through the skull');
  assert.equal(mid.s.dirtFlick.faceStun.player, null);
  const far = stage(430);
  launch(far);
  untilEvent(far, 'contact');
  assert.equal(contactEvent(far.s).projectile!.outcome, 'body', 'far away the arc dips below the face band');
  assert.equal(far.s.dirtFlick.faceStun.player, null);
  assert.ok(contactEvent(far.s).y < 470, 'the far contact sits below the face zone');
});

test('a released clod flies on untouched while its owner is stunned mid-flight', () => {
  const { session, s } = stage(780);
  launch({ session, s });
  steps(session, releaseStep + 4);
  s.worker.stun = 0.3; s.worker.reaction = 'light'; s.worker.action = null;
  untilEvent({ session, s }, 'contact');
  assert.equal(contactEvent(s).projectile!.outcome, 'face');
  assert.equal(s.dirtFlick.faceStun.player!.owner, 'worker', 'the source survives the owner trouble');
});

test('an interrupted startup spawns nothing', () => {
  const { session, s } = stage(430, 650);
  launch({ session, s });
  steps(session, 10);
  session.stepFrame(press('light').frame);
  steps(session, 30);
  assert.ok(s.worker.stun > 0 || s.worker.reaction, 'the jab reached the owner before the release');
  assert.equal(s.dirtFlick.pending.worker, null, 'the interrupted window is gone');
  assert.equal(s.dirtFlick.active.length, 0);
  steps(session, 120);
  assert.equal(s.dirtFlick.active.length, 0, 'nothing appears later');
  assert.equal(s.player.hp, s.player.maxHp, 'no damage ever flies');
});

test('the clod freezes with the world: pause holds the flight, hitstop holds position and age', () => {
  const paused = stage(620);
  launch(paused);
  steps(paused.session, releaseStep + 30);
  const clod = paused.s.dirtFlick.active[0]!;
  const x = clod.x, age = clod.age;
  paused.session.pause();
  steps(paused.session, 5);
  assert.equal(paused.s.phase, 'paused');
  assert.equal(paused.s.dirtFlick.active[0]!.x, x, 'pause freezes the flight');
  assert.equal(paused.s.dirtFlick.active[0]!.age, age);
  paused.session.resume();
  steps(paused.session, 1);
  assert.notEqual(paused.s.dirtFlick.active[0]!.x, x, 'resume continues the same flight');

  const hit = stage(430, 570);
  launch(hit, 'player');
  steps(hit.session, releaseStep + 5);
  hit.session.stepFrame(press('light').frame);
  let frozenSeen = false;
  const frozen: string[] = [];
  for (let i = 0; i < 120; i++) {
    hit.session.step(idleInput(), dt);
    const flying = hit.s.dirtFlick.active[0];
    if (hit.s.hitstop > 0 && flying) { frozenSeen = true; frozen.push(`${flying.x}:${flying.age}`); }
  }
  assert.ok(frozenSeen, 'the melee hit produced hitstop while the clod flew');
  assert.ok(frozen.length >= 2, 'several frozen steps were observed');
  assert.equal(new Set(frozen).size, 1, 'the clod did not move or age during hitstop');
});

test('a round ends with the clod resolved: no contacts after KO, state wiped for the result', () => {
  const { session, s } = roundStage(620);
  s.player.hp = tuning.damage;
  launch({ session, s });
  steps(session, releaseStep + 120);
  assert.equal(s.phase, 'ending', 'the face hit ended the round');
  assert.equal(s.ending?.result, 'loss');
  assert.equal(s.ending?.reason, 'ko');
  assert.deepEqual(s.dirtFlick, { pending: { player: null, worker: null }, active: [], faceStun: { player: null, worker: null } }, 'the round end wipes clods and confirmations');
  const after = s.player.hp;
  steps(session, 40);
  assert.equal(s.player.hp, after, 'no further contacts or damage after the result');
  assert.equal(s.dirtFlick.active.length, 0);
});

test('a melee hit and a clod contact in one step land as one gathered resolution', () => {
  const { session, s } = stage(430, 750);
  launch({ session, s }, 'player');
  // The clod released at step 34 lands inside the victim's face at once; the victim's jab reaches
  // its first active step on exactly that step, so the resolver gathers both before applying.
  steps(session, 33);
  s.player.action = { kind: 'jab', time: moves.jab.windup - dt, connected: false };
  const workerHp = s.worker.hp;
  session.step(idleInput(), dt);
  assert.ok(s.events.some(event => event.type === 'hit' && event.target === 'worker'), 'the melee landed this step');
  assert.equal(projectileEvents(s, 'contact').length, 1, 'the clod landed this step');
  assert.equal(s.worker.hp, workerHp - jabDamage - tuning.damage, 'both gathered contacts applied in the same step');
  assert.ok(s.dirtFlick.faceStun.worker, 'the face confirmation survives: the clod applies after the melee cleared it');
});

test('a fresh melee hit clears a confirmed face stun instead of leaving a stale source', () => {
  const { session, s } = stage(490, 780);
  launch({ session, s }, 'player');
  untilEvent({ session, s }, 'contact');
  assert.equal(contactEvent(s).projectile!.outcome, 'face');
  assert.ok(s.dirtFlick.faceStun.worker, 'the face stun is confirmed');
  steps(session, 30); // the post-hit invulnerability of the victim expires, the stun still runs
  assert.equal(s.worker.invulnerable, 0);
  assert.ok(s.dirtFlick.faceStun.worker, 'the confirmation outlives the invulnerability window');
  s.player.action = { kind: 'jab', time: moves.jab.windup, connected: false };
  steps(session, 1);
  assert.ok(s.events.some(event => event.type === 'hit' && event.target === 'worker'), 'the melee landed on the stunned victim');
  assert.equal(s.dirtFlick.faceStun.worker, null, 'no stale confirmation after another hit');
  assert.ok(s.worker.hp < s.worker.maxHp - tuning.damage);
});

test('existing melee exchanges leave the clod state inert', () => {
  const { session, s } = stage(430, 650);
  session.stepFrame(press('light').frame);
  steps(session, 60);
  assert.ok(s.worker.hp < s.worker.maxHp, 'the melee landed as usual');
  assert.deepEqual(s.dirtFlick, { pending: { player: null, worker: null }, active: [], faceStun: { player: null, worker: null } }, 'no clod artifacts without the operation');
});

test('limit, ownership and bad owner data are rejected', () => {
  const { session, s } = stage(620);
  launch({ session, s });
  assert.throws(() => launch({ session, s }), RangeError, 'a second window while one runs');
  steps(session, releaseStep + 1);
  assert.throws(() => launch({ session, s }), RangeError, 'a second clod for the same owner');
  assert.throws(() => session.training.launchDirtFlick('nobody' as FighterId), RangeError, 'unknown owner');
  launch({ session, s }, 'player');
  assert.ok(s.dirtFlick.pending.player, 'the other owner may start its own window');
  assert.equal(s.dirtFlick.active.length, 1, 'the flying clod of the first owner stays');
});

test('a snapshot taken mid-flight restores the exact moment without re-spawn or re-damage', () => {
  const { session, s } = stage(620);
  launch({ session, s });
  steps(session, releaseStep + 30);
  const before = s.dirtFlick.active[0]!;
  const file = serializeTrainingSnapshot(s, { speed: 1, hitboxes: false });
  const restored = restoreTrainingSnapshot(parseTrainingSnapshot(file));
  assert.equal(restored.dirtFlick.active.length, 1);
  assert.deepEqual(
    [restored.dirtFlick.active[0]!.id, restored.dirtFlick.active[0]!.owner, restored.dirtFlick.active[0]!.facing,
      restored.dirtFlick.active[0]!.x, restored.dirtFlick.active[0]!.y, restored.dirtFlick.active[0]!.vx,
      restored.dirtFlick.active[0]!.vy, restored.dirtFlick.active[0]!.age],
    [before.id, before.owner, before.facing, before.x, before.y, before.vx, before.vy, before.age],
    'the whole flight moment travels',
  );
  const again = restoreTrainingSnapshot(parseTrainingSnapshot(file));
  assert.deepEqual(again.dirtFlick, restored.dirtFlick, 'restoring twice is idempotent');
  const leftStep = untilEvent({ session, s }, 'contact');
  const rightStep = untilEvent({ session: sessionOf(restored), s: restored }, 'contact');
  assert.equal(leftStep, rightStep, 'the restored world contacts on the same step');
  assert.deepEqual(contactEvent(s).projectile, contactEvent(restored).projectile);
  assert.equal(s.player.hp, restored.player.hp);
  assert.deepEqual(s.dirtFlick.faceStun.player, restored.dirtFlick.faceStun.player);
});

test('a copy or restore of a mid-stun moment keeps the remaining effect without re-applying it', () => {
  const { session, s } = stage(780);
  launch({ session, s });
  untilEvent({ session, s }, 'contact');
  steps(session, 12);
  assert.ok(s.dirtFlick.faceStun.player && s.dirtFlick.faceStun.player.remaining < tuning.faceStun);
  const hp = s.player.hp;
  const snapshot = snapshotOf(s);
  const restored = restoreTrainingSnapshot(snapshot);
  assert.deepEqual(restored.dirtFlick.faceStun.player, s.dirtFlick.faceStun.player);
  assert.equal(restored.player.hp, hp);
  const copied = copyTraining(s);
  assert.deepEqual(copied.dirtFlick.faceStun.player, s.dirtFlick.faceStun.player);
  let a = -1, b = -1, c = -1;
  for (let i = 0; i < 200; i++) {
    session.step(idleInput(), dt);
    if (!s.dirtFlick.faceStun.player && s.player.stun <= 0) { a = i + 1; break; }
  }
  const restoredSession = sessionOf(restored);
  for (let i = 0; i < 200; i++) {
    restoredSession.step(idleInput(), dt);
    if (!restored.dirtFlick.faceStun.player && restored.player.stun <= 0) { b = i + 1; break; }
  }
  const copiedSession = sessionOf(copied);
  for (let i = 0; i < 200; i++) {
    copiedSession.step(idleInput(), dt);
    if (!copied.dirtFlick.faceStun.player && copied.player.stun <= 0) { c = i + 1; break; }
  }
  assert.ok(a > 0 && a === b && b === c, 'the remaining stun elapses identically after copy and restore');
  assert.equal(s.player.hp, hp);
});
function snapshotOf(s: Fight): TrainingSnapshot {
  return parseTrainingSnapshot(serializeTrainingSnapshot(s, { speed: 1, hitboxes: false }));
}

test('bad clod data rejects the whole snapshot file', () => {
  const { session, s } = stage(620);
  launch({ session, s });
  steps(session, releaseStep + 30);
  const good = serializeTrainingSnapshot(s, { speed: 1, hitboxes: false });
  const reject = (mutate: (file: { state: Record<string, unknown> }) => void, name: string): void => {
    const file = JSON.parse(good) as { state: Record<string, unknown> };
    mutate(file);
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(file)), SnapshotError, name);
  };
  const active = (state: Record<string, unknown>): Record<string, unknown> => (state.dirtFlick as { active: Record<string, unknown>[] }).active[0]!;
  reject(file => { (file.state.dirtFlick as Record<string, unknown>).extra = 1; }, 'unknown field');
  reject(file => { active(file.state).vx = 'NaN'; }, 'a non-numeric velocity');
  reject(file => { active(file.state).id = 0; }, 'an id below the range');
  reject(file => {
    const clod = { ...active(file.state), id: 7, owner: 'player' };
    (file.state.dirtFlick as { active: unknown[] }).active = [active(file.state), clod, { ...clod, id: 8 }];
  }, 'an excessive clod list');
  reject(file => {
    (file.state.dirtFlick as Record<string, unknown>).pending = { player: null, worker: { owner: 'worker', remaining: 0.1 } };
  }, 'a pending window above an own flying clod');
  reject(file => {
    (file.state.dirtFlick as Record<string, unknown>).pending = { player: { owner: 'worker', remaining: 0.1 }, worker: null };
  }, 'a window whose owner disagrees with its slot');
  reject(file => {
    const clods = (file.state.dirtFlick as { active: unknown[] }).active;
    clods.push({ ...active(file.state), id: 9 });
  }, 'duplicate ids');
  reject(file => {
    (file.state.dirtFlick as { faceStun: Record<string, unknown> }).faceStun.player = { owner: 'player', projectileId: 1, remaining: 0.3 };
  }, 'a stun naming the victim as its own source');
  assert.doesNotThrow(() => parseTrainingSnapshot(good), 'the untouched file still loads');
});
