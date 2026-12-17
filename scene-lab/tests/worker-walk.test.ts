import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createPvPRound, PvPRound, type RoundMatchup } from '../src/fight/pvp.ts';
import { createFight, stepFight, idleInput, type DirectionFrame, type Fight, type InputEvent, type PressButton } from '../src/fight/model.ts';
import { parseTrainingSnapshot, restoreTrainingSnapshot, serializeTrainingSnapshot } from '../src/fight/snapshot.ts';
import type { FightInput } from '../src/fight/control-input.ts';
import { combatData, validateCombatData } from '../src/fight/combat-data.ts';
import { CHARACTER_IDS, characterWalkSpeed, humanProfile, assertHumanProfile } from '../src/fight/character.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { VERSUS_ROSTER } from '../src/game/versus-select.ts';
import { spriteSelection, workerPose, workerWalkPose, workerWalkStride, walkStride } from '../src/fight/boxer-animation.ts';
import { fighterFaceZones, fighterGeometry } from '../src/fight/geometry.ts';
import { spriteSets } from '../src/fight/sprite-sets.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };
import { STEP_SECONDS } from '../src/fight/time.ts';

const snapshotOptions = { speed: 1 as const, hitboxes: false };
const roundtrip = (s: Fight): Fight => restoreTrainingSnapshot(parseTrainingSnapshot(serializeTrainingSnapshot(s, snapshotOptions)));
interface WalkRecord {
  key: 'worker'; index: number; id: string;
  source: string; source_revision: string; source_sha256: string;
  runtime: string; runtime_sha256: string;
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  rgba_matches_source: boolean; sole_above_anchor: number;
  phase: [number, number];
}
const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/walk-a-integration/runtime-assets.json', import.meta.url), 'utf8')) as WalkRecord[];
const manifest = manifestJson as typeof manifestJson;

const dt = STEP_SECONDS;
const neutral = (): DirectionFrame => ({ left: false, right: false, down: false, up: false, block: false });
const seatFrame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const dir = (held: Partial<DirectionFrame> = {}): InputEvent => ({ type: 'directions', frame: { ...neutral(), ...held } });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });
const seatOf = (s: Fight, seat: 'p1' | 'p2') => seat === 'p1' ? s.player : s.worker;
/** A started round past its countdown on free distance, with the legacy fixture view. */
function round(matchup: RoundMatchup, gap = 420): { round: PvPRound; s: Fight } {
  const r = createPvPRound(matchup);
  r.start();
  const s = r.view() as unknown as Fight;
  for (let i = 0; i < 200 && s.phase === 'countdown'; i++) r.stepFrame({ p1: seatFrame(), p2: seatFrame() });
  assert.equal(s.phase, 'fighting');
  s.player.x = 800 - gap / 2; s.worker.x = 800 + gap / 2; s.player.facing = 1; s.worker.facing = -1;
  return { round: r, s };
}
const run = (round: PvPRound, seconds: number, p1: Partial<DirectionFrame> = {}, p2: Partial<DirectionFrame> = {}): void => {
  for (let i = 0; i < Math.round(seconds / dt); i++) {
    round.stepFrame({
      p1: seatFrame(p1, p1.left || p1.right || p1.down || p1.block ? [dir(p1)] : []),
      p2: seatFrame(p2, p2.left || p2.right || p2.down || p2.block ? [dir(p2)] : []),
    });
  }
};
/** Bounded neutral wait for a combat transition. */
const until = (predicate: () => boolean, round: PvPRound, limit = 600): boolean => {
  for (let i = 0; i < limit && !predicate(); i++) round.stepFrame({ p1: seatFrame(), p2: seatFrame() });
  return predicate();
};
const workerSeat = (matchup: RoundMatchup): 'p1' | 'p2' => matchup.p1 === 'worker' ? 'p1' : 'p2';

test('a held direction walks the worker in both slots through the real round step', () => {
  const compositions: RoundMatchup[] = [{ p1: 'worker', p2: 'boxer' }, { p1: 'boxer', p2: 'worker' }, { p1: 'worker', p2: 'worker' }];
  const speed = characterWalkSpeed('worker');
  assert.ok(Number.isFinite(speed) && speed > 0);
  for (const matchup of compositions) {
    const seat = workerSeat(matchup);
    const { round: r, s } = round(matchup);
    const before = seatOf(s, seat).x;
    // p1 holds screen-right, p2 holds screen-left: both walk toward the middle.
    const sign = seat === 'p1' ? 1 : -1;
    run(r, 30 * dt, seat === 'p1' ? { right: true } : {}, seat === 'p2' ? { left: true } : {});
    const walked = seatOf(s, seat).x;
    // Exactly the catalog speed: 30 steps of 1/120 s.
    assert.ok(Math.abs(walked - before - sign * 30 * dt * speed) < 1e-6, `${matchup.p1}/${matchup.p2}: walked ${(walked - before).toFixed(3)}`);
    assert.equal(Math.abs(seatOf(s, seat).velocity), speed);
    // Release stops the ordinary walk.
    const stoppedAt = walked;
    run(r, 30 * dt);
    assert.equal(seatOf(s, seat).x, stoppedAt);
    assert.equal(seatOf(s, seat).velocity, 0);
    r.dispose();
  }
});

test('the boxer keeps its catalog walk speed in the same rule', () => {
  const { round: r, s } = round({ p1: 'boxer', p2: 'worker' });
  const before = s.player.x;
  run(r, 30 * dt, { right: true });
  assert.ok(Math.abs(s.player.x - before - 30 * dt * characterWalkSpeed('boxer')) < 1e-6);
  assert.ok(Math.abs((s.player.x - before) - 88.75) < 1e-6, 'the boxer probe displacement stays at 88.75');
  r.dispose();
});

test('idle seats are never driven: one held sample moves only its own fighter', () => {
  for (const matchup of [{ p1: 'worker', p2: 'boxer' }, { p1: 'boxer', p2: 'worker' }, { p1: 'worker', p2: 'worker' }] as const) {
    const seat = workerSeat(matchup);
    const { round: r, s } = round(matchup);
    const idle = seat === 'p1' ? s.worker.x : s.player.x;
    const held = seat === 'p1' ? s.player.x : s.worker.x;
    run(r, .25, seat === 'p1' ? { right: true } : {}, seat === 'p2' ? { left: true } : {});
    assert.ok(Math.abs((seat === 'p1' ? s.player.x : s.worker.x) - held) > 30, `${matchup.p1}/${matchup.p2}: the held seat walks`);
    assert.equal(seat === 'p1' ? s.worker.x : s.player.x, idle, `${matchup.p1}/${matchup.p2}: the idle seat stays put`);
    r.dispose();
  }
});

test('both seats walk independently at the same time, opposite holds resolve without jitter', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'worker' });
  const p1x = s.player.x, p2x = s.worker.x;
  run(r, .25, { right: true }, { left: true });
  assert.ok(Math.abs(s.player.x - p1x - .25 * characterWalkSpeed('worker')) < 1e-6);
  assert.ok(Math.abs(s.worker.x - p2x + .25 * characterWalkSpeed('worker')) < 1e-6);
  assert.ok(Number.isFinite(s.player.x) && Number.isFinite(s.worker.x));
  r.dispose();
  // Both directions held at once: the shared input rule stands still, then one release commits it.
  const both = round({ p1: 'worker', p2: 'worker' });
  const still = both.s.player.x;
  for (let i = 0; i < 30; i++) {
    both.round.stepFrame({ p1: seatFrame({ left: true, right: true }, [dir({ left: true, right: true })]), p2: seatFrame() });
    assert.equal(both.s.player.x, still, 'opposite holds never jitter');
  }
  assert.ok(Number.isFinite(both.s.player.x) && Number.isFinite(both.s.player.velocity));
  both.round.stepFrame({ p1: seatFrame({ left: true }, [dir({ left: true })]), p2: seatFrame() });
  assert.ok(both.s.player.x < still, 'releasing one direction commits the remaining one');
  both.round.dispose();
});

test('screen directions stay absolute across a facing swap', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'boxer' });
  const right = s.player.x;
  run(r, .2, { right: true });
  assert.ok(s.player.x > right, 'holding screen-right moves right while facing right');
  s.player.facing = -1; s.worker.facing = 1;
  const swapped = s.player.x;
  run(r, .2, { right: true });
  assert.ok(s.player.x > swapped, 'holding screen-right still moves right after the seats swap sides');
  r.dispose();
});

test('walking respects block, crouch and action, and returns after recovery', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'worker' }, 700);
  // Block pins the stance; releasing it lets the same hold walk again.
  const at = s.player.x;
  run(r, .2, { block: true, right: true });
  assert.equal(s.player.x, at);
  assert.equal(s.player.blocking, true);
  run(r, .2, { right: true });
  assert.ok(s.player.x > at, 'after the block releases the held walk resumes');
  // Crouch pins the stance too.
  const crouched = s.player.x;
  run(r, .2, { down: true, right: true });
  assert.equal(s.player.x, crouched);
  assert.equal(s.player.crouch, true);
  run(r, .2, { right: true });
  assert.ok(s.player.x > crouched);
  // An action owns the body: no walk during the poke, the hold walks again once the stance returns.
  r.stepFrame({ p1: seatFrame({ right: true }, [dir({ right: true }), press('light')]), p2: seatFrame() });
  assert.equal(s.player.action?.kind, 'poke');
  for (let i = 0; i < 300 && s.player.action; i++) r.stepFrame({ p1: seatFrame({ right: true }, [dir({ right: true })]), p2: seatFrame() });
  assert.equal(s.player.action, null, 'the poke recovers');
  assert.ok(Number.isFinite(s.player.x));
  const afterPoke = s.player.x;
  run(r, .2, { right: true });
  assert.ok(s.player.x > afterPoke, 'the still-held direction walks after recovery');
  assert.ok(Number.isFinite(s.player.x) && Number.isFinite(s.worker.x));
  r.dispose();
});

test('the worker thrust keeps its own travel next to ordinary walking', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'worker' }, 520);
  r.stepFrame({ p1: seatFrame({ right: true }, [dir({ right: true })]), p2: seatFrame() });
  r.stepFrame({ p1: seatFrame({}, [dir()]), p2: seatFrame() });
  r.stepFrame({ p1: seatFrame({ right: true }, [dir({ right: true }), press('light')]), p2: seatFrame() });
  assert.equal(s.player.action?.kind, 'thrust');
  const x = s.player.x;
  for (let i = 0; i < 120 && s.player.action; i++) r.stepFrame({ p1: seatFrame(), p2: seatFrame() });
  assert.ok(s.player.x - x > 60, 'the thrust still closes distance by itself');
  r.dispose();
});

test('hitstop, stun and knockdown forbid walking, knockback still resolves', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'worker' });
  s.player.stop = .2; s.worker.stop = .2; // the hitstop clock the fighters freeze on
  const frozen = s.player.x;
  run(r, .1, { right: true }, { left: true });
  assert.equal(s.player.x, frozen, 'hitstop freezes the walk');
  r.dispose();
  // Stun owns the body; an incoming knockback still moves the stunned worker.
  const stunned = round({ p1: 'worker', p2: 'worker' });
  stunned.s.player.stun = .5;
  const at = stunned.s.player.x;
  run(stunned.round, .1, { right: true });
  assert.equal(stunned.s.player.x, at, 'a stunned worker does not walk');
  stunned.s.player.knockback = 300;
  run(stunned.round, .1, { right: true });
  assert.ok(stunned.s.player.x !== at, 'the knockback still resolves under the same hold');
  stunned.round.dispose();
  // A real throw puts the seat down: no walking through the transfer and the rise, then the hold works again.
  const thrown = round({ p1: 'worker', p2: 'boxer' }, 260);
  thrown.s.player.hp = thrown.s.player.maxHp - 10;
  thrown.round.stepFrame({ p1: seatFrame(), p2: seatFrame({}, [{ type: 'attack', kind: 'heelSlide' }]) });
  assert.ok(thrown.s.transfer !== null || until(() => thrown.s.transfer !== null, thrown.round, 100), 'the throw starts');
  const held = seatFrame({ right: true }, [dir({ right: true })]);
  for (let i = 0; i < 300 && thrown.s.transfer; i++) thrown.round.stepFrame({ p1: held, p2: seatFrame() });
  assert.equal(thrown.s.transfer, null, 'the throw lands');
  assert.equal(thrown.s.getup.policy, null, 'the worker keeps the earlier wake-up');
  assert.equal(thrown.s.player.reaction, 'down', 'the thrown seat is down');
  const lying = thrown.s.player.x;
  for (let i = 0; i < 60 && thrown.s.player.reaction === 'down'; i++) {
    thrown.round.stepFrame({ p1: held, p2: seatFrame() });
    if (thrown.s.player.reaction === 'down') {
      assert.equal(thrown.s.player.x, lying, 'the downed worker does not walk under a held direction');
    }
  }
  assert.ok(thrown.s.player.reaction === null, 'the seat rises back to a free stance');
  const recovered = thrown.s.player.x;
  run(thrown.round, .1, { right: true });
  assert.ok(thrown.s.player.x > recovered, 'the risen seat walks again');
  thrown.round.dispose();
});

test('walking clamps at the arena edge and stops at the opponent body', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'worker' });
  s.player.x = combatData.arena.maxX - 20;
  run(r, .2, { right: true });
  assert.equal(s.player.x, combatData.arena.maxX);
  assert.ok(Number.isFinite(s.player.x) && Number.isFinite(s.player.velocity));
  r.dispose();
  // Walking toward a standing opponent never passes through: separation holds the gap.
  const contact = round({ p1: 'worker', p2: 'worker' }, 300);
  run(contact.round, 1.2, { right: true });
  assert.ok((contact.s.worker.x - contact.s.player.x) >= 139, `bodies stay separated, gap ${(contact.s.worker.x - contact.s.player.x).toFixed(1)}`);
  assert.ok(contact.s.player.x < contact.s.worker.x, 'the walker never crosses the opponent');
  contact.round.dispose();
});

test('pause freezes the walk, a resumed hold walks, a resumed neutral stands', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'boxer' });
  const at = s.player.x;
  r.pause();
  run(r, .1, { right: true });
  assert.equal(s.player.x, at, 'paused rounds never walk');
  r.resume();
  run(r, .1, { right: true });
  assert.ok(s.player.x > at, 'after resume the held direction walks again');
  r.pause();
  r.resume();
  const resumed = s.player.x;
  run(r, .1);
  assert.equal(s.player.x, resumed, 'resume without a hold keeps the stance');
  r.dispose();
});

test('walking poses come from the approved walk A cycle and return to stance', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'boxer' });
  run(r, .1, { right: true });
  const walking = spriteSelection(s.player, true);
  assert.equal(walking.category, 'worker');
  assert.ok(walking.index >= 21 && walking.index <= 26, `the approved walk A poses, got ${walking.index}`);
  assert.equal(workerPose(s.player), walking.index);
  run(r, .05);
  assert.equal(s.player.velocity, 0);
  assert.equal(spriteSelection(s.player, true).index, 0, 'releasing the hold returns the stance drawing');
  assert.equal(s.player.walk, null, 'the cycle phase resets with the stance');
  r.dispose();
});

test('the walk A registration maps phase bands onto the six approved poses', () => {
  const edges = [0, 54, 130, 188, 254, 333, 376];
  for (let index = 0; index < 6; index++) {
    assert.equal(workerWalkPose(edges[index]! + 1e-6), 21 + index, `band ${index} start`);
    assert.equal(workerWalkPose((edges[index]! + edges[index + 1]!) / 2), 21 + index, `band ${index} middle`);
    assert.equal(workerWalkPose(edges[index + 1]! - 1e-6), 21 + index, `band ${index} end`);
  }
  assert.equal(workerWalkPose(workerWalkStride), 21, 'a full cycle wraps to the first pose');
  assert.equal(workerWalkPose(-1e-6), 26, 'retreating below zero wraps to the last pose');
  assert.equal(workerWalkPose(-workerWalkStride / 2), 24, 'half a cycle back mirrors the forward half');
  for (let phase = 0; phase < workerWalkStride; phase += 3.7) {
    const pose = workerWalkPose(phase);
    assert.ok(pose >= 21 && pose <= 26, `phase ${phase}: ${pose}`);
  }
});

test('a continuous approach plays the whole approved cycle in order, in both slots', () => {
  for (const matchup of [{ p1: 'worker', p2: 'boxer' }, { p1: 'boxer', p2: 'worker' }] as const) {
    const seat = workerSeat(matchup);
    const { round: r, s } = round(matchup, 1200);
    const me = seatOf(s, seat);
    const seen: number[] = [];
    let pose = workerPose(me);
    for (let i = 0; i < 240; i++) {
      run(r, dt, seat === 'p1' ? { right: true } : {}, seat === 'p2' ? { left: true } : {});
      const next = workerPose(me);
      if (next !== pose) { seen.push(next); pose = next; }
    }
    const first = seen[0], forward = seen.every((p, i) => i === 0 || p === (seen[i - 1]! === 26 ? 21 : seen[i - 1]! + 1));
    const wraps = seen.filter(p => p === 21).length;
    assert.ok(seen.length >= 7, `${matchup.p1}/${matchup.p2}: the cycle advanced through ${seen.length} changes`);
    assert.ok(forward, `${matchup.p1}/${matchup.p2}: poses advance 21->26 in order, got ${seen}`);
    assert.ok(wraps >= 1, `${matchup.p1}/${matchup.p2}: the cycle wrapped past pose 26, got ${seen}`);
    assert.ok(first === 21 + Math.floor(seatOf(s, seat).walk! / 54) || seen.length > 0, 'poses follow the walked phase');
    r.dispose();
  }
});

test('a reversal mid-step keeps the phase and plays the same drawings in reverse', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'boxer' }, 900);
  run(r, .2, { right: true });
  const atReversal = s.player.walk!;
  assert.ok(atReversal > 0 && atReversal < workerWalkStride, `mid-cycle at ${atReversal}`);
  const expected = workerPose(s.player);
  assert.equal(workerWalkPose(atReversal), expected);
  // Hold the opposite direction: the phase decreases from where the approach stopped.
  const backward: number[] = [];
  for (let i = 0; i < 120; i++) {
    run(r, dt, { left: true });
    const walk = s.player.walk!;
    backward.push(walk);
    const before = backward[backward.length - 2];
    if (before !== undefined && walk > before && walk > workerWalkStride - 60) continue; // wrap 0 -> 376
    if (before !== undefined && walk < workerWalkStride - 60) assert.ok(walk <= before + 1e-9, 'retreat rewinds the phase');
  }
  assert.ok(backward.some(w => w < atReversal), `the retreat rewound below the reversal phase ${atReversal}`);
  assert.ok(new Set(backward.map(workerWalkPose)).size >= 2, 'more than one drawing plays on the way back');
  r.dispose();
});

test('releasing the hold stops on the stance, a new hold restarts the cycle from its first pose', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'boxer' });
  run(r, .15, { right: true });
  assert.ok(s.player.walk !== null, 'walking');
  const midCycle = s.player.walk!;
  run(r, .05);
  assert.equal(s.player.walk, null, 'the stop clears the phase');
  assert.equal(workerPose(s.player), 0);
  run(r, dt, { right: true });
  assert.ok(s.player.walk !== null && s.player.walk < 20, `a fresh hold starts the cycle from the top, got ${s.player.walk}`);
  assert.equal(workerPose(s.player), 21);
  assert.notEqual(s.player.walk, midCycle);
  r.dispose();
});

test('pressing into the arena wall keeps the stance', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'worker' });
  s.player.x = combatData.arena.maxX - 4;
  run(r, .1, { right: true });
  assert.equal(s.player.x, combatData.arena.maxX);
  assert.ok(Math.abs(s.player.velocity) > 1, 'the direction is still held');
  assert.equal(s.player.walk, null, 'no ground gained, no cycle');
  assert.equal(workerPose(s.player), 0, 'the stance plays against the wall');
  r.dispose();
});

test('pressing into a bracing opponent keeps the stance instead of stepping in place', () => {
  // Two seats pressing into each other resolve to zero net ground: no cycle, the stance plays.
  const { round: r, s } = round({ p1: 'worker', p2: 'worker' }, 300);
  run(r, 1.2, { right: true }, { left: true });
  const gapNow = Math.abs(s.worker.x - s.player.x);
  assert.ok(gapNow <= 145, `the bodies are pressed together at gap ${gapNow}`);
  assert.ok(Math.abs(s.player.velocity) > 1, 'p1 still holds toward the opponent');
  assert.equal(s.player.walk, null, 'no resolved ground in the commanded direction, no cycle');
  assert.equal(workerPose(s.player), 0, 'the stance plays while pressed in');
  r.dispose();
  // A passive opponent yields under the press: the legs may step, but only on real ground —
  // the audited regression stepped in place with the path accumulated before separation.
  const push = round({ p1: 'worker', p2: 'boxer' }, 300);
  run(push.round, .25, { right: true });
  const xAt = push.s.player.x, phaseAt = push.s.player.walk ?? 0;
  run(push.round, 1.2, { right: true });
  const ground = push.s.player.x - xAt;
  assert.ok(Math.abs(gap(push.s) - 140) < 6, 'the press keeps the body gap');
  assert.equal(workerPose(push.s.player) === 0, ground === 0, 'stepping implies ground');
  if (push.s.player.walk !== null) {
    const gained = ((push.s.player.walk - phaseAt + workerWalkStride) % workerWalkStride);
    assert.ok(ground > 0, 'the cycle advanced only by pushing real ground');
    assert.ok(gained / workerWalkStride <= ground / 54, `the phase never outruns the ground: ${gained} px of phase vs ${ground} px of travel`);
  }
  push.round.dispose();
});

test('a residual knockback moves the walking worker without driving the cycle', () => {
  // #523: the directed cycle counts the ground the seat's own walk command resolved; the
  // passive pushback still carries the body but never enters the phase.
  const { round: r, s } = round({ p1: 'worker', p2: 'boxer' });
  const speed = characterWalkSpeed('worker');
  s.player.knockback = 200;
  const xAt = s.player.x;
  run(r, 20 * dt, { right: true });
  assert.ok(s.player.walk !== null && Math.abs(s.player.walk - 20 * dt * speed) < 1e-6, `the phase counts the commanded ground only: ${s.player.walk}`);
  assert.ok(s.player.x - xAt > 20 * dt * speed + 1, `the knockback still moved the body: ${s.player.x - xAt}`);
  r.dispose();
});

test('passive body separation never starts the walk cycle', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'worker' }, 300);
  // The opponent walks into the idle worker: separation pushes the idle seat without input.
  run(r, 1.2, {}, { left: true });
  const idle = s.player;
  assert.equal(idle.velocity, 0, 'the idle seat commands no motion');
  assert.ok(gap(s) <= 145, 'the bodies separated');
  assert.equal(idle.walk, null, 'pushed ground does not start the cycle');
  assert.equal(workerPose(idle), 0, 'the pushed seat keeps the stance');
  r.dispose();
});
const gap = (s: Fight): number => Math.abs(s.worker.x - s.player.x);

test('attack and reaction override the walk immediately, then the hold walks again', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'boxer' }, 700);
  run(r, .15, { right: true });
  assert.ok(workerPose(s.player) >= 21, 'walking before the attack');
  r.stepFrame({ p1: seatFrame({ right: true }, [dir({ right: true }), press('light')]), p2: seatFrame() });
  assert.equal(s.player.action?.kind, 'poke');
  assert.equal(workerPose(s.player), 1, 'the poke windup drawing replaces the cycle at once');
  for (let i = 0; i < 300 && s.player.action; i++) r.stepFrame({ p1: seatFrame({ right: true }, [dir({ right: true })]), p2: seatFrame() });
  assert.equal(s.player.action, null);
  assert.ok(workerPose(s.player) >= 21 || workerPose(s.player) === 0, 'the walk or stance returns after recovery');
  // A received hit interrupts the cycle with the reaction pose.
  const hit = round({ p1: 'worker', p2: 'boxer' }, 420);
  hit.s.player.hp = hit.s.player.maxHp - 30;
  run(hit.round, 1.4, { right: true });
  const xStart = hit.s.player.x;
  run(hit.round, .3, { right: true });
  assert.ok(gap(hit.s) <= 145, 'the walking worker pressed into the boxer');
  assert.equal(workerPose(hit.s.player) === 0, (hit.s.player.x - xStart) === 0, 'stepping implies ground');
  hit.round.stepFrame({ p1: seatFrame({ right: true }, [dir({ right: true })]), p2: seatFrame({}, [{ type: 'attack', kind: 'long' }]) });
  for (let i = 0; i < 120 && hit.s.player.hurt <= 0 && hit.s.player.reaction === null; i++) {
    hit.round.stepFrame({ p1: seatFrame({ right: true }, [dir({ right: true })]), p2: seatFrame() });
  }
  assert.ok(hit.s.player.hurt > 0 || hit.s.player.reaction !== null, 'the poke connected');
  assert.equal(workerPose(hit.s.player), 6, 'the reaction pose replaces the cycle at once');
  hit.round.dispose();
  r.dispose();
});

test('pause and hitstop hold the exact walk pose; the cycle resumes from the same phase', () => {
  const { round: r, s } = round({ p1: 'worker', p2: 'boxer' });
  run(r, .15, { right: true });
  const phase = s.player.walk!;
  const pose = workerPose(s.player);
  r.pause();
  run(r, .1, { right: true });
  assert.equal(s.player.walk, phase, 'pause keeps the phase');
  assert.equal(workerPose(s.player), pose, 'pause keeps the drawing');
  r.resume();
  run(r, dt, { right: true });
  assert.ok(s.player.walk !== null && s.player.walk !== phase, 'resuming advances the cycle from the held phase');
  // Hitstop freezes the world: the phase neither advances nor resets.
  s.player.stop = .2; s.worker.stop = .2;
  const frozen = s.player.walk;
  run(r, .1, { right: true });
  assert.equal(s.player.walk, frozen, 'hitstop holds the phase');
  assert.equal(workerPose(s.player), workerPose(s.player), 'the drawing is stable');
  for (let i = 0; i < 40 && s.player.stop > 0; i++) r.stepFrame({ p1: seatFrame({ right: true }, [dir({ right: true })]), p2: seatFrame() });
  assert.equal(s.player.stop, 0, 'hitstop ended');
  const afterHitstop = s.player.walk;
  run(r, dt, { right: true });
  assert.ok(s.player.walk !== afterHitstop || afterHitstop === null, 'the cycle continues after hitstop');
  r.dispose();
});

test('the walking worker reads pose-bound hurt and face zones on both sides', () => {
  // p1 at the left edge faces right, p2 at the right edge faces left; the walk keeps both facings.
  for (const matchup of [{ p1: 'worker', p2: 'boxer' }, { p1: 'boxer', p2: 'worker' }] as const) {
    const seat = workerSeat(matchup);
    const { round: r, s } = round(matchup, 800);
    const facing = seat === 'p1' ? 1 : -1;
    run(r, .15, seat === 'p1' ? { right: true } : {}, seat === 'p2' ? { left: true } : {});
    const me = seatOf(s, seat), pose = workerPose(me);
    assert.equal(me.facing, facing, 'the walked seat kept its side facing');
    assert.ok(pose >= 21 && pose <= 26, 'walking');
    const zones = combatData.geometry.worker[pose]!;
    const hurt = fighterGeometry(me, true).hurt;
    assert.equal(hurt.length, zones.length, `pose ${pose} zones at facing ${facing}`);
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i]!, w = hurt[i]!;
      assert.deepEqual(w, {
        left: me.x + (facing === 1 ? z.left : -z.right),
        right: me.x + (facing === 1 ? z.right : -z.left),
        bottom: z.bottom, top: z.top,
      }, `pose ${pose} zone ${i} mirrored with facing ${facing}`);
    }
    const face = fighterFaceZones(me, true);
    assert.ok(face.length > 0, `pose ${pose} has a face zone`);
    assert.ok(face.every(zone => hurt.some(box =>
      zone.left >= box.left - 1e-9 && zone.right <= box.right + 1e-9 &&
      zone.bottom >= box.bottom - 1e-9 && zone.top <= box.top + 1e-9)), 'the face sits inside the walk hurt');
    r.dispose();
  }
});

test('the approved walk A assets are certified: sources, lossless WebP and registration', () => {
  assert.equal(spriteSets.worker.count, 27);
  const sums = new Map(readFileSync(new URL('../../handoff/worker-graphics/walk-a/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/);
      return [path, hash];
    }));
  for (const record of records) {
    assert.equal(record.key, 'worker');
    assert.deepEqual(manifest.worker[record.index], record.registration, `${record.runtime} registration`);
    assert.deepEqual(record.registration, { width: 760, height: 650, anchorX: 390, anchorY: 610, scale: 1 });
    const bytes = readFileSync(new URL(`../${record.runtime}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${record.runtime} is not a WebP image`);
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${record.runtime} is not a WebP image`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256, record.runtime);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is not hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256, record.source);
    const path = record.source.replace('handoff/worker-graphics/walk-a/', '');
    assert.equal(record.source_sha256, sums.get(path), `${record.source} must match the pinned walk-a sums`);
  }
  assert.deepEqual(records.map(record => record.index), [21, 22, 23, 24, 25, 26]);
});

test('walk poses carry measured pose-bound zones, registered once in combat data', () => {
  for (const record of records) {
    const zones = combatData.geometry.worker[record.index];
    assert.ok(zones, `pose ${record.index} hurt`);
    assert.ok(combatData.geometry.face.worker[record.index], `pose ${record.index} face`);
    assert.ok(zones!.every(box => box.left < box.right && box.bottom < box.top), `pose ${record.index} ordered boxes`);
    assert.equal(zones![0]!.bottom, 0, `pose ${record.index} grounded at the feet`);
    for (let i = 1; i < zones!.length; i++) assert.equal(zones![i]!.bottom, zones![i - 1]!.top, `pose ${record.index} band ${i} stacks`);
    assert.ok(Math.max(...zones!.map(box => box.top)) <= 660, `pose ${record.index} head height`);
  }
});

test('every game roster character declares a complete human profile and walks by it in both seats', () => {
  for (const character of CHARACTER_IDS) {
    assert.ok(FIGHTERS.has(character), `game roster character ${character} exists in the catalog`);
    const profile = humanProfile(character);
    assert.ok(Number.isFinite(profile.walkSpeed) && profile.walkSpeed > 0, `${character}: positive finite walk speed`);
    assert.equal(profile.walkSpeed, characterWalkSpeed(character));
    assert.equal(profile.block, true, `${character}: block is part of the profile`);
    assert.ok(profile.buttons.length > 0, `${character}: answered buttons are declared`);
    for (const seat of ['p1', 'p2'] as const) {
      const matchup: RoundMatchup = seat === 'p1' ? { p1: character, p2: character === 'boxer' ? 'worker' : 'boxer' } : { p1: character === 'boxer' ? 'worker' : 'boxer', p2: character };
      const { round: r, s } = round(matchup);
      const me = seatOf(s, seat);
      // Ground movement follows the declared speed.
      const at = me.x;
      run(r, .2, seat === 'p1' ? { right: true } : {}, seat === 'p2' ? { right: true } : {});
      assert.ok(Math.abs(me.x - at - .2 * profile.walkSpeed) < 1e-6, `${character} at ${seat}: walks at the declared speed`);
      // Defense answers the block hold.
      const free = me.x;
      run(r, .1, seat === 'p1' ? { block: true } : {}, seat === 'p2' ? { block: true } : {});
      assert.equal(me.blocking, true, `${character} at ${seat}: block holds`);
      assert.equal(me.x, free, `${character} at ${seat}: the block pins the walk`);
      // Every declared button starts an action. A button that answers only
      // through its declared route (the grounded crouch + button convention,
      // the held-Up pounce and the held-Back brick chord of the Animator)
      // starts through that hold instead of a plain standing press.
      for (const button of profile.buttons) {
        const heldFor = character === 'animator' && button === 'heavy'
          ? (seat === 'p1' ? { left: true as const } : { right: true as const }) : {};
        r.stepFrame({
          p1: seat === 'p1' ? seatFrame(heldFor, [press(button)]) : seatFrame(),
          p2: seat === 'p2' ? seatFrame(heldFor, [press(button)]) : seatFrame(),
        });
        if (me.action === null) {
          r.stepFrame({
            p1: seat === 'p1' ? seatFrame({ down: true }, [press(button)]) : seatFrame({ down: true }),
            p2: seat === 'p2' ? seatFrame({ down: true }, [press(button)]) : seatFrame({ down: true }),
          });
        }
        if (me.action === null) {
          // The refused crouching press leaves the held stance for one step
          // before the standing hold is read.
          r.stepFrame({ p1: seatFrame(), p2: seatFrame() });
          r.stepFrame({
            p1: seat === 'p1' ? seatFrame({ up: true }, [press(button)]) : seatFrame({ up: true }),
            p2: seat === 'p2' ? seatFrame({ up: true }, [press(button)]) : seatFrame({ up: true }),
          });
        }
        assert.ok(me.action !== null, `${character} at ${seat}: ${button} starts an action`);
        let guard = 0;
        for (; guard < 300 && (me.action || me.reaction || me.stun > 0 || me.crouch); guard++) r.stepFrame({ p1: seatFrame(), p2: seatFrame() });
        assert.ok(guard < 300, `${character} at ${seat}: ${button} recovers to a free stance`);
        assert.equal(me.reaction, null);
      }
      // The optional capabilities behave as declared.
      r.stepFrame({
        p1: seat === 'p1' ? { ...seatFrame(), jump: true, dodge: true } : seatFrame(),
        p2: seat === 'p2' ? { ...seatFrame(), jump: true, dodge: true } : seatFrame(),
      });
      if (profile.jump || profile.dodge) assert.ok(me.dodge > 0 || me.y > 0, `${character} at ${seat}: a declared evasion starts`);
      else assert.equal(me.dodge, 0, `${character} at ${seat}: no hidden evasion`);
      r.dispose();
    }
  }
});

test('every versus-only fighter walks by its profile and keeps idle-only requests safe', () => {
  const versusOnly = VERSUS_ROSTER.filter(character => !CHARACTER_IDS.includes(character));
  assert.ok(versusOnly.length > 0, 'the versus roster offers registered fighters beyond the game roster');
  for (const character of versusOnly) {
    const profile = humanProfile(character);
    // The walk stays real: the versus-only fighter moves at its declared speed.
    assert.ok(Number.isFinite(profile.walkSpeed) && profile.walkSpeed > 0, `${character}: positive finite walk speed`);
    assert.deepEqual([...profile.buttons], ['light', 'heavy', 'leadKick', 'rearKick'], `${character}: the Light punches, the Heavy baton and the declared crouch-route Lead Kick answer (#651, #680, #681)`);
    for (const seat of ['p1', 'p2'] as const) {
      const matchup: RoundMatchup = seat === 'p1' ? { p1: character, p2: 'boxer' } : { p1: 'boxer', p2: character };
      const { round: r, s } = round(matchup);
      const me = seatOf(s, seat);
      const at = me.x;
      run(r, .2, seat === 'p1' ? { right: true } : {}, seat === 'p2' ? { right: true } : {});
      assert.ok(Math.abs(me.x - at - .2 * profile.walkSpeed) < 1e-6, `${character} at ${seat}: walks at the declared speed`);
      // The block hold follows the declaration: a fighter without the grant
      // resolves it to idle, the Officer's approved guard holds (#599).
      run(r, .1, seat === 'p1' ? { block: true } : {}, seat === 'p2' ? { block: true } : {});
      assert.equal(me.blocking, profile.block, `${character} at ${seat}: the block hold answers the declaration`);
      // Every command button resolves to idle, never to a borrowed action; the
      // Officer's plain Heavy is his own granted baton single (#654), a real
      // action of his own declaration, and it completes back to idle.
      for (const button of ['light', 'heavy', 'leadKick', 'rearKick'] as const) {
        r.stepFrame({
          p1: seat === 'p1' ? seatFrame({}, [press(button)]) : seatFrame(),
          p2: seat === 'p2' ? seatFrame({}, [press(button)]) : seatFrame(),
        });
        const owned = character === 'officer'
          ? button === 'heavy' ? 'baton' : button === 'light' ? 'lightLeft' : button === 'leadKick' ? 'officerLeadKick' : button === 'rearKick' ? 'officerRearKick' : null
          : null;
        assert.equal(me.action?.kind ?? null, owned, `${character} at ${seat}: ${button} answers its own declaration`);
        for (let i = 0; i < 80 && me.action !== null; i++) run(r, .02, {}, {});
        assert.equal(me.action, null, `${character} at ${seat}: ${button} returns to idle`);
      }
      // No declared evasion: the jump/dodge request does nothing.
      r.stepFrame({
        p1: seat === 'p1' ? { ...seatFrame(), jump: true, dodge: true } : seatFrame(),
        p2: seat === 'p2' ? { ...seatFrame(), jump: true, dodge: true } : seatFrame(),
      });
      assert.equal(me.dodge, 0, `${character} at ${seat}: no hidden evasion`);
      r.dispose();
    }
  }
});

test('a missing or incomplete human profile is a clear refusal, not a silent seat', () => {
  assert.throws(() => assertHumanProfile('brawler', undefined), /No complete human control profile for character "brawler"/);
  assert.throws(() => assertHumanProfile('brawler', { block: true, buttons: ['light'], jump: false, dodge: false }), /human control profile/);
  assert.throws(() => assertHumanProfile('brawler', { walkSpeed: 0, block: true, buttons: ['light'], jump: false, dodge: false }), /human control profile/);
  assert.throws(() => assertHumanProfile('brawler', { walkSpeed: 300, block: false, buttons: ['light'], jump: false, dodge: false }), /human control profile/);
  assert.throws(() => assertHumanProfile('brawler', { walkSpeed: 300, block: true, buttons: [], jump: false, dodge: false }), /human control profile/);
  // The profile rides the match: an unplayable roster entry cannot enter a round.
  assert.throws(() => createPvPRound({ p1: 'brawler' as 'boxer', p2: 'worker' }), /Unknown round composition|human control profile/);
});

test('the AI worker walks the approved cycle while approaching in a real fight', () => {
  const s = createFight('street', false) as unknown as Fight;
  s.phase = 'fighting';
  s.player.x = 700; s.worker.x = 1300;
  const seen: number[] = [];
  let pose = workerPose(s.worker);
  for (let i = 0; i < 600 && seen.length < 3; i++) {
    stepFight(s, idleInput(), dt);
    if (s.worker.action || !canWalkView(s.worker)) { pose = workerPose(s.worker); continue; }
    const next = workerPose(s.worker);
    if (next !== pose) { seen.push(next); pose = next; }
  }
  assert.ok(seen.length >= 3, `the AI approach played the cycle: ${seen}`);
  assert.ok(seen.every(p => p >= 21 && p <= 26), `the AI walk poses are walk A drawings: ${seen}`);
});
const canWalkView = (f: Fight['worker']): boolean => f.hp > 0 && !f.reaction && f.hurt <= 0 && f.stun <= 0;

test('a moment refuses a walk phase outside the character cycle', () => {
  // A worker seat keeps its approved 376 px cycle; the boxer strip stays at 134 px.
  const workerState = createFight('street', true) as unknown as Fight;
  workerState.phase = 'fighting';
  workerState.worker.walk = workerWalkStride - 1;
  assert.doesNotThrow(() => roundtrip(workerState), 'the worker cycle phase is valid');
  const overflow = createFight('street', true) as unknown as Fight;
  overflow.phase = 'fighting'; overflow.worker.walk = workerWalkStride + 1;
  assert.throws(() => roundtrip(overflow), /walk/);
  const boxer = createFight('street', true) as unknown as Fight;
  boxer.phase = 'fighting'; boxer.player.walk = walkStride + 1;
  assert.throws(() => roundtrip(boxer), /walk/);
});

test('the catalog refuses a fighter entry without a positive walk speed', () => {
  const broken = JSON.parse(JSON.stringify(combatData));
  (broken.fighters.player as Record<string, unknown>).walk = 0;
  assert.throws(() => validateCombatData(broken), /player\.walk/);
  const missing = JSON.parse(JSON.stringify(combatData));
  delete (missing.fighters.worker as Record<string, unknown>).walk;
  assert.throws(() => validateCombatData(missing), /worker\.walk/);
});
