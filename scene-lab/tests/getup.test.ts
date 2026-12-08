import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { copyTraining, createFight, idleInput, moves, pauseFight, resumeFight, stepFight, type Fight, type GetupPolicy, type Input } from '../src/fight/model.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { SnapshotError, parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import { fighterSprites } from '../src/fight/sprite.ts';

const dt = 1 / 120;
/** The adopted catalog policy; the ordinary fight must start with exactly these values. */
const POLICY: GetupPolicy = { window: combatData.getup.window, max: combatData.getup.max, getup: combatData.getup.getup };
const manifest = { boxer: [{ width: 1, height: 1, anchorX: 0, anchorY: 0, scale: 1 }], worker: [], jab: [], cross: [], walk: [] } as unknown as Parameters<typeof fighterSprites>[2];

type PartialInput = Partial<Input>;
function arena(policy: GetupPolicy | null = POLICY, heroX = 600, distance = 240, facing: 1 | -1 = 1): Fight {
  const s = createFight('street', true);
  s.phase = 'fighting'; s.training.dummy = 'idle';
  s.player.x = heroX; s.worker.x = heroX + facing * distance; s.player.facing = facing; s.worker.facing = facing === 1 ? -1 : 1;
  s.aiWait = 999; s.brain.timer = 999;
  s.getup.policy = policy ? { ...policy } : null;
  return s;
}
function advance(s: Fight, seconds: number, input: PartialInput = {}): Fight['events'] {
  const events: Fight['events'] = [];
  for (let i = 0; i < Math.round(seconds / dt); i++) { stepFight(s, { ...idleInput(), ...input }, dt); events.push(...s.events); }
  return events;
}
function until(s: Fight, done: () => boolean, limit = 600, input: PartialInput = {}): boolean {
  for (let i = 0; i < limit && !done(); i++) stepFight(s, { ...idleInput(), ...input }, dt);
  return done();
}
/** The Worker's existing sweep lands on the hero; returns the fight time of the knockdown hit. */
function sweep(s: Fight): number {
  s.worker.action = { kind: 'sweep', time: moves.sweep.windup - .005, connected: false };
  assert.equal(until(s, () => s.player.reaction === 'down', 10), true, 'the sweep knocks the hero down');
  return s.time;
}
const workerMove = (s: Fight, kind: keyof typeof moves, time = 0): void => { s.worker.action = { kind, time, connected: false }; };
const hitsOnPlayer = (events: Fight['events']): number => events.filter(event => event.type === 'hit' && event.target === 'player').length;

test('without a policy the knockdown is unchanged: no state, wake at the stun end, a held down is just a crouch', () => {
  const s = arena(null), t0 = sweep(s);
  assert.equal(s.getup.state, null);
  advance(s, .3, { down: true });
  assert.equal(s.player.reaction, 'down'); assert.equal(s.getup.state, null);
  assert.equal(until(s, () => s.player.reaction === null, 120, { down: true }), true);
  assert.ok(Math.abs(s.time - t0 - moves.sweep.hitstun) < dt + 1e-9, `wake at the stun end (${s.time} vs ${t0 + moves.sweep.hitstun})`);
  assert.equal(s.player.crouch, true); assert.equal(s.player.stun, 0);
  const fresh = createFight();
  assert.deepEqual(fresh.getup, { policy: POLICY, state: null });
});

test('the ordinary fight starts with the adopted policy from the catalog, and every fight owns its copy', () => {
  assert.equal(combatData.getup.enabled, true);
  assert.deepEqual(POLICY, { window: .5, max: .8, getup: .25 });
  const first = createFight(), second = createFight();
  assert.deepEqual(first.getup, { policy: POLICY, state: null });
  assert.notEqual(first.getup.policy, second.getup.policy, 'sessions do not share the mutable policy');
  first.getup.policy!.max = .1;
  assert.equal(second.getup.policy!.max, .8);
  assert.equal(combatData.getup.max, .8, 'the catalog stays frozen');

  const s = createFight('street', true);
  s.phase = 'fighting'; s.training.dummy = 'idle'; s.aiWait = 999; s.brain.timer = 999;
  s.player.x = 600; s.worker.x = 840; s.player.facing = 1; s.worker.facing = -1;
  const t0 = sweep(s);
  assert.equal(s.getup.state?.phase, 'down');
  assert.equal(until(s, () => s.getup.state?.phase === 'delay', 120, { down: true }), true, 'the default policy arms the delay');
  assert.ok(Math.abs(s.getup.state!.deadline! - (t0 + moves.sweep.hitstun + POLICY.max)) < 1e-9);
  assert.equal(until(s, () => s.getup.state?.phase === 'getup', 120, { down: true }), true, 'the default limit forces the rise');
  assert.equal(until(s, () => s.getup.state === null, 60, { down: true }), true);
  assert.equal(s.player.reaction, null);
});

test('airborne → grounded knockdown → delay → getup → ready, with control at the first free step', () => {
  const s = arena();
  s.player.y = 60; s.player.vy = 0;
  sweep(s);
  assert.equal(s.getup.state?.phase, 'airborne'); assert.equal(s.getup.state?.landing, null);
  advance(s, .1, { down: true });
  assert.equal(s.getup.state?.phase, 'airborne', 'down in the air does nothing'); assert.equal(s.getup.state?.armed, false);
  assert.equal(until(s, () => s.getup.state?.phase === 'down', 120, { down: true }), true);
  assert.equal(s.player.y, 0); assert.equal(s.getup.state?.landing, s.time); assert.equal(s.getup.state?.armed, true, 'down held at the landing arms the delay');
  advance(s, .1, { down: true });
  assert.equal(s.getup.state?.phase, 'down', 'still stunned: lying'); assert.equal(s.player.reaction, 'down');
  assert.equal(until(s, () => s.getup.state?.phase === 'delay', 120, { down: true }), true);
  assert.equal(s.player.reaction, 'down'); assert.equal(s.player.stun, 0); assert.equal(s.getup.state?.deadline, s.time + POLICY.max);
  const lyingX = s.player.x;
  stepFight(s, idleInput(), dt);
  assert.equal(s.getup.state?.phase, 'getup', 'release starts the rise in the same step'); assert.equal(s.player.reaction, 'getup');
  assert.equal(s.getup.state?.progress, 0);
  const x = s.player.x, riseStart = s.time - dt;
  advance(s, .1, { block: true, right: true });
  assert.equal(s.player.blocking, false, 'no guard during the rise'); assert.ok(Math.abs(s.player.x - x) < 1e-9, 'no walking during the rise');
  assert.equal(s.getup.state?.phase, 'getup'); assert.equal(s.getup.state?.armed, true);
  assert.equal(until(s, () => s.getup.state === null, 60, { block: true, right: true }), true);
  assert.equal(s.player.reaction, null); assert.equal(s.player.blocking, true, 'the guard held through the rise is live on the first free step');
  assert.ok(Math.abs(s.time - riseStart - POLICY.getup) < dt + 1e-9, `rise lasts ${POLICY.getup} s (${s.time - riseStart})`);
  assert.ok(Math.abs(s.player.x - lyingX) < 70, 'the body stays where it lay (knockback aside)');
  stepFight(s, { ...idleInput(), right: true }, dt); stepFight(s, { ...idleInput(), right: true }, dt);
  assert.ok(s.player.x > x, 'walking works on the first free steps');
});

test('window boundary: the hold must begin within the window after landing', () => {
  for (const [offset, armed] of [[POLICY.window - 2 * dt, true], [POLICY.window + 2 * dt, false]] as const) {
    const s = arena(), t0 = sweep(s);
    assert.equal(s.getup.state?.phase, 'down'); assert.equal(s.getup.state?.landing, t0);
    while (s.time - t0 < offset - 1e-9) stepFight(s, idleInput(), dt);
    const seen = new Set<string>();
    assert.equal(until(s, () => { if (s.getup.state) seen.add(s.getup.state.phase); return s.getup.state === null; }, 200, { down: true }), true);
    assert.equal(seen.has('delay'), armed, `hold at +${offset} s: delay ${armed}`);
    assert.ok(seen.has('getup'), 'every wake under the policy is the rise');
  }
  const released = arena(); sweep(released);
  advance(released, .1, { down: true });
  assert.equal(released.getup.state?.armed, true);
  assert.equal(until(released, () => released.getup.state === null, 200), true, 'a hold released before the natural moment is a normal rise');
});

test('the limit is fixed: holding forever forces the rise at natural + max, a re-press never extends it', () => {
  const s = arena(POLICY, 600, 240, -1), t0 = sweep(s);
  assert.equal(until(s, () => s.getup.state?.phase === 'getup', 200, { down: true }), true);
  assert.ok(Math.abs(s.time - t0 - moves.sweep.hitstun - POLICY.max) < dt + 1e-9, `forced at natural + max (${s.time - t0})`);
  assert.equal(s.player.facing, -1, 'the mirrored hero delays with the same screen-space down');
  assert.equal(s.getup.state?.deadline, t0 + moves.sweep.hitstun + POLICY.max);
  advance(s, .3, { down: true });
  assert.equal(s.getup.state, null); assert.equal(s.player.reaction, null); assert.equal(s.player.crouch, true, 'a held down after the forced rise is a crouch');

  // release and press again before the natural moment: armed again, the same deadline
  const repress = arena(), t1 = sweep(repress);
  advance(repress, .1, { down: true }); advance(repress, .1); advance(repress, .2, { down: true });
  assert.equal(repress.getup.state?.phase, 'down'); assert.equal(repress.getup.state?.armed, true);
  assert.equal(until(repress, () => repress.getup.state?.phase === 'delay', 120, { down: true }), true);
  assert.equal(repress.getup.state?.deadline, t1 + moves.sweep.hitstun + POLICY.max);

  // release starts the rise; a new press during the rise does nothing to it
  const tap = arena(), t2 = sweep(tap);
  assert.equal(until(tap, () => tap.getup.state?.phase === 'delay', 120, { down: true }), true);
  stepFight(tap, idleInput(), dt);
  assert.equal(tap.getup.state?.phase, 'getup');
  const riseAt = tap.time;
  advance(tap, .05, { down: true });
  assert.equal(tap.getup.state?.phase, 'getup'); assert.equal(tap.getup.state?.deadline, t2 + moves.sweep.hitstun + POLICY.max);
  assert.equal(until(tap, () => tap.getup.state === null, 60, { down: true }), true);
  assert.ok(Math.abs(tap.time - riseAt - POLICY.getup) < dt + 1e-9, 'the rise keeps its own length');
});

test('a zero limit means no delay: a held down rises at the natural moment', () => {
  const s = arena({ ...POLICY, max: 0 }), t0 = sweep(s);
  assert.equal(until(s, () => s.getup.state?.phase === 'delay', 120, { down: true }), true);
  stepFight(s, { ...idleInput(), down: true }, dt);
  assert.equal(s.getup.state?.phase, 'getup', 'a zero limit cannot hold the hero down');
  assert.ok(Math.abs(s.time - t0 - moves.sweep.hitstun) < 2 * dt);
  assert.equal(until(s, () => s.getup.state === null, 60, { down: true }), true);
  assert.equal(s.player.crouch, true, 'the still-held down is a crouch after the rise');
});

test('crouch, guard, standing stun, a lethal hit and a time-out never start a delay', () => {
  const s = arena();
  advance(s, .5, { down: true }); advance(s, .3, { down: true, block: true }); advance(s, .2, { block: true });
  assert.equal(s.getup.state, null);
  workerMove(s, 'poke', moves.poke.windup - .005);
  advance(s, .1);
  assert.equal(s.player.reaction, 'light'); assert.equal(s.getup.state, null, 'a standing stun is not a knockdown');
  advance(s, .5);
  assert.equal(s.player.reaction, null);

  const lethal = arena(); lethal.training.enabled = false; lethal.worker.x = 600; lethal.player.x = 760; lethal.player.facing = -1; lethal.worker.facing = 1;
  lethal.player.hp = moves.sweep.damage;
  sweep(lethal);
  assert.equal(lethal.phase, 'ending'); assert.equal(lethal.ending?.reason, 'ko'); assert.equal(lethal.getup.state, null);
  advance(lethal, .2, { down: true }); assert.equal(lethal.getup.state, null);
  until(lethal, () => lethal.ending?.stage === 'ko', 300); until(lethal, () => lethal.ending?.stage === 'fade', 200);
  until(lethal, () => lethal.phase === 'loss', 200);
  assert.equal(lethal.getup.state, null);

  const timeout = arena(); timeout.training.enabled = false; timeout.remaining = 2;
  sweep(timeout);
  assert.equal(until(timeout, () => timeout.getup.state?.phase === 'delay', 200, { down: true }), true);
  while (timeout.phase === 'fighting') stepFight(timeout, { ...idleInput(), down: true }, dt);
  assert.equal(timeout.phase, 'ending'); assert.equal(timeout.ending?.reason, 'time'); assert.equal(timeout.getup.state, null, 'the time-out ends the delay');
  assert.equal(timeout.player.hp, timeout.player.maxHp - moves.sweep.damage);
});

test('lying is unhittable and the knockdown is one hit; the rise is hittable with a low profile and no guard', () => {
  for (const phase of ['down', 'delay'] as const) {
    const s = arena(), t0 = sweep(s);
    if (phase === 'delay') assert.equal(until(s, () => s.getup.state?.phase === 'delay', 200, { down: true }), true);
    const before = s.player.hp;
    advance(s, .1, { down: true });
    assert.equal(s.getup.state?.phase, phase); assert.equal(s.hitstop, 0);
    for (const kind of ['sweep', 'overhead', 'poke', 'lowHigh'] as const) {
      s.worker.action = { kind, time: moves[kind].windup - .005, connected: false };
      const events = advance(s, .08, { down: true });
      assert.equal(hitsOnPlayer(events), 0, `${kind} does not touch a lying body`);
      s.worker.action = null; s.worker.stun = 0; s.worker.reaction = null;
      if (phase === 'down') break;
    }
    assert.equal(s.player.hp, before); assert.equal(s.player.reaction, 'down');
    assert.ok(fighterGeometry(s.player, false).hurt.every(box => box.top <= 85), 'the lying profile is the low box');
    assert.ok(Math.abs(s.getup.state!.landing! - t0) < 1e-9);
  }
  const rise = arena(); sweep(rise);
  assert.equal(until(rise, () => rise.getup.state?.phase === 'delay', 200, { down: true }), true);
  rise.worker.action = null; rise.worker.stun = 0;
  rise.worker.action = { kind: 'poke', time: moves.poke.windup - .005, connected: false };
  stepFight(rise, idleInput(), dt);
  assert.equal(rise.getup.state?.phase, 'getup');
  assert.ok(fighterGeometry(rise.player, false).hurt.every(box => box.top <= 265), 'the rising body has the crouching profile');
  const before = rise.player.hp;
  advance(rise, .2, { block: true });
  assert.equal(hitsOnPlayer(rise.events), 0);
  assert.equal(rise.player.hp, before, 'a high poke passes over the rising body');
  assert.equal(rise.getup.state?.phase, 'getup');
  const overhead = arena(); sweep(overhead);
  assert.equal(until(overhead, () => overhead.getup.state?.phase === 'delay', 200, { down: true }), true);
  overhead.worker.action = null; overhead.worker.stun = 0;
  overhead.worker.action = { kind: 'overhead', time: moves.overhead.windup - .005, connected: false };
  stepFight(overhead, idleInput(), dt);
  const events = [...overhead.events, ...advance(overhead, .05, { block: true })];
  assert.equal(hitsOnPlayer(events), 1, 'an overhead reaches the rising body from its first step');
  assert.equal(overhead.player.hp, overhead.player.maxHp - moves.sweep.damage - moves.overhead.damage); assert.equal(overhead.player.blocking, false);
  assert.equal(overhead.getup.state, null, 'the hit ends the rise'); assert.equal(overhead.player.reaction, 'heavy');
  advance(overhead, .8);
  assert.equal(overhead.player.reaction, null);
  assert.equal(until(overhead, () => overhead.getup.state === null, 200, { block: true }), true);
});

test('both sides and both walls: the delay needs no teleport and ends inside the arena', () => {
  for (const facing of [1, -1] as const) for (const wall of [false, true]) {
    const s = arena(POLICY, wall ? facing === 1 ? 215 : 1385 : 600, 240, facing);
    sweep(s);
    assert.equal(until(s, () => s.getup.state?.phase === 'delay', 200, { down: true }), true);
    const x = s.player.x;
    advance(s, .3, { down: true });
    assert.ok(Math.abs(s.player.x - x) < 1e-9, 'no movement while lying');
    assert.ok(s.player.x >= 215 && s.player.x <= 1385);
    assert.equal(until(s, () => s.getup.state === null, 200, { down: true }), true);
    assert.equal(s.player.facing, facing, 'the risen hero faces the Worker');
    assert.equal(s.player.crouch, true);
    stepFight(s, { ...idleInput(), block: true, down: true }, dt);
    assert.equal(s.player.blocking, true); assert.equal(s.player.crouch, true, 'a low guard works on the first step after the rise');
  }
});

test('pause and hitstop do not consume the window or the limit; a restart drops the state', () => {
  const s = arena(), t0 = sweep(s);
  assert.ok(s.hitstop > 0, 'the knockdown hitstop is on');
  const window = arena({ ...POLICY, window: .05 });
  const t1 = sweep(window);
  assert.ok(window.hitstop > 0);
  assert.equal(until(window, () => window.getup.state?.phase === 'delay', 200, { down: true }), true, 'a hold that begins after the hitstop still arms the window');
  assert.ok(Math.abs(window.getup.state!.landing! - t1) < 1e-9);

  advance(s, .1, { down: true });
  assert.equal(s.getup.state?.armed, true);
  pauseFight(s);
  const frozen = JSON.stringify({ state: s.getup.state, time: s.time, player: s.player });
  advance(s, 1, { down: true });
  assert.equal(JSON.stringify({ state: s.getup.state, time: s.time, player: s.player }), frozen); assert.equal(s.phase, 'paused');
  resumeFight(s);
  assert.equal(s.getup.state?.armed, true);
  assert.equal(until(s, () => s.getup.state?.phase === 'delay', 120, { down: true }), true);
  assert.ok(Math.abs(s.time - t0 - moves.sweep.hitstun) < dt + 1e-9, 'the natural moment is unaffected by the pause');
  const deadline = s.getup.state!.deadline;
  advance(s, .3, { down: true }); pauseFight(s);
  const frozenDelay = JSON.stringify(s.getup.state);
  advance(s, 2, { down: true });
  assert.equal(JSON.stringify(s.getup.state), frozenDelay);
  resumeFight(s);
  assert.equal(s.getup.state?.deadline, deadline);
  assert.equal(until(s, () => s.getup.state?.phase === 'getup', 200, { down: true }), true);
  assert.equal(s.getup.state?.deadline, deadline, 'the forced rise still comes at the same fight time');
  const fresh = createFight();
  assert.equal(fresh.getup.state, null); assert.deepEqual(fresh.getup.policy, POLICY);
});

test('old buffers never become an attack; the standard 120 ms buffer still works', () => {
  const s = arena(); sweep(s);
  s.comboQueue = ['heavy'];
  assert.equal(until(s, () => s.getup.state?.phase === 'delay', 200, { down: true }), true);
  assert.deepEqual(s.comboQueue, []); assert.equal(s.buffered === null, true);
  stepFight(s, { ...idleInput(), down: true, attackPressed: 'heavy' }, dt);
  assert.equal(s.buffered?.kind, 'heavy');
  stepFight(s, { ...idleInput(), down: true }, dt);
  assert.equal(until(s, () => s.getup.state === null, 120), true);
  assert.equal(s.player.action === null, true, 'a press older than the buffer never fires after the rise');
  assert.equal(s.buffered, null);

  const buffered = arena(); sweep(buffered);
  assert.equal(until(buffered, () => buffered.getup.state?.phase === 'delay', 200, { down: true }), true);
  stepFight(buffered, idleInput(), dt);
  assert.equal(buffered.getup.state?.phase, 'getup');
  const left = Math.round(POLICY.getup / dt) - 4;
  for (let i = 0; i < left; i++) stepFight(buffered, idleInput(), dt);
  stepFight(buffered, { ...idleInput(), light: true }, dt);
  assert.equal(buffered.player.action === null, true);
  assert.equal(until(buffered, () => buffered.getup.state === null, 10), true);
  assert.equal(buffered.player.action?.kind, 'jab', 'the usual 120 ms buffer works on the last free step as anywhere else');
});

test('the Worker keeps its approved wake-up and the heel slide is unaffected', () => {
  const s = arena(); s.player.x = 600; s.worker.x = 840;
  stepFight(s, { ...idleInput(), attackPressed: 'crouchSweep' }, dt);
  assert.equal(until(s, () => s.worker.reaction === 'down', 120), true);
  assert.equal(s.getup.state, null, 'the policy belongs to the hero only');
  assert.equal(until(s, () => s.worker.reaction === null, 120, { down: true }), true);
  assert.ok(Math.abs(s.worker.hp - (s.worker.maxHp - moves.crouchSweep.damage)) < 1e-9);
  const slide = arena(); slide.player.x = 600; slide.worker.x = 840;
  stepFight(slide, { ...idleInput(), attackPressed: 'heelSlide' }, dt);
  assert.equal(until(slide, () => slide.transfer !== null, 120), true);
  assert.equal(slide.getup.state, null);
  assert.equal(until(slide, () => slide.transfer === null && slide.worker.reaction === null, 300), true);
  assert.equal(slide.worker.hp, slide.worker.maxHp - moves.heelSlide.damage);
});

test('the rise uses the fall frames in reverse and the lying drawing before it', () => {
  const s = arena(); sweep(s);
  const lying = fighterSprites(s.player, false, manifest, 0, null, false);
  assert.deepEqual(lying.map(sprite => sprite.index), [11]); assert.equal(lying[0]!.alpha, 1);
  assert.equal(until(s, () => s.getup.state?.phase === 'delay', 200, { down: true }), true);
  stepFight(s, idleInput(), dt);
  assert.equal(s.player.reaction, 'getup');
  const start = fighterSprites(s.player, false, manifest, 0, null, false, false, undefined, 0);
  assert.deepEqual(start.map(sprite => sprite.index), [11], 'the rise begins as the lying drawing');
  const mid = fighterSprites(s.player, false, manifest, 0, null, false, false, undefined, .5);
  assert.deepEqual(mid.map(sprite => sprite.index), [6]); assert.ok(mid[0]!.rotation === 0, 'the hit pose stands upright at half the rise');
  const late = fighterSprites(s.player, false, manifest, 0, null, false, false, undefined, .75);
  assert.deepEqual(late.map(sprite => sprite.index).sort(), [0, 6]); assert.equal(late.find(sprite => sprite.index === 6)!.alpha, .5);
  assert.ok(Math.abs(late.find(sprite => sprite.index === 0)!.alpha - .5) < 1e-9);
  const reduced = fighterSprites(s.player, false, manifest, 0, null, true, false, undefined, .1);
  assert.equal(reduced.find(sprite => sprite.index === 6)!.rotation, 0, 'reduced motion drops the tilt');
  assert.ok(reduced.find(sprite => sprite.index === 6)!.rotation === 0);
  for (const sprite of [...start, ...mid, ...late]) assert.equal(sprite.category, 'boxer', 'existing frames only');
});

test('training snapshots carry the lying, the chosen delay and the rise progress, and reject inconsistent ones', () => {
  const options = { speed: 1 as const, hitboxes: false };
  const phases = ['down', 'delay', 'getup'] as const;
  for (const phase of phases) {
    const s = arena(); sweep(s);
    assert.equal(until(s, () => s.getup.state?.phase === phase, 200, { down: true }), true);
    if (phase === 'getup') advance(s, .1);
    const expected = copyTraining(s), restored = restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(s, options)));
    assert.deepEqual(restored.getup, expected.getup, phase); assert.equal(restored.player.reaction, expected.player.reaction);
    assert.equal(restored.held.down, false); assert.equal(restored.buffered, null); assert.deepEqual(restored.comboQueue, []);
    for (let i = 0; i < 90; i++) {
      const input = { ...idleInput(), down: phase !== 'getup' };
      stepFight(expected, input, dt); stepFight(restored, input, dt);
      if (i % 10 === 0) assert.deepEqual(restored.getup, expected.getup, `${phase} step ${i}`);
    }
    assert.deepEqual(restored.player, expected.player);
  }
  const airborne = arena(); airborne.player.y = 60; airborne.player.vy = 0; sweep(airborne);
  assert.equal(airborne.getup.state?.phase, 'airborne');
  assert.deepEqual(restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(airborne, options))).getup, airborne.getup);

  const s = arena(); sweep(s);
  assert.equal(until(s, () => s.getup.state?.phase === 'delay', 200, { down: true }), true);
  const text = serializeTrainingSnapshot(s, options);
  type Data = Record<string, unknown>;
  const corrupt = (change: (state: Data) => void): void => {
    const data = JSON.parse(text) as { state: Data }; change(data.state);
    assert.throws(() => parseTrainingSnapshot(JSON.stringify(data)), SnapshotError);
  };
  corrupt(state => { state.getup = { policy: null, state: { phase: 'delay', armed: true, landing: 1, deadline: 9, progress: 0 } }; });
  corrupt(state => { ((state.getup as Data).state as Data).phase = 'getup'; });
  corrupt(state => { ((state.getup as Data).state as Data).deadline = state.time as number - 1; });
  corrupt(state => { ((state.getup as Data).state as Data).armed = false; });
  corrupt(state => { ((state.getup as Data).state as Data).extra = 1; });
  corrupt(state => { ((state.getup as Data).policy as Data).getup = 0; });
  corrupt(state => { (state.player as Data).reaction = 'guard'; });
  const parsed = parseTrainingSnapshot(text);
  assert.deepEqual(parsed.state.getup.policy, POLICY);
  const plain = createFight('street', true); plain.phase = 'fighting';
  assert.deepEqual(parseTrainingSnapshot(serializeTrainingSnapshot(plain, options)).state.getup, { policy: POLICY, state: null }, 'the ordinary fight stores its adopted policy');
  const setting = arena(); advance(setting, .1, { down: true });
  assert.deepEqual(parseTrainingSnapshot(serializeTrainingSnapshot(setting, options)).state.getup, { policy: POLICY, state: null }, 'a policy without a state is a setting');
  const older = JSON.parse(serializeTrainingSnapshot(plain, options)) as { state: Record<string, unknown> };
  delete older.state.getup;
  assert.deepEqual(parseTrainingSnapshot(JSON.stringify(older)).state.getup, { policy: null, state: null }, 'a file written before #52 keeps the pre-#143 wake-up');
  assert.deepEqual(restoreTrainingSnapshot(parseTrainingSnapshot(JSON.stringify(older))).getup, { policy: null, state: null });
});
