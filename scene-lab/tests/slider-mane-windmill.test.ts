import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { createPvPRound, type PvPRound } from '../src/fight/pvp.ts';
import { moves, strikeAt, strikeStarts } from '../src/fight/moves.ts';
import { directionFrame, idleInput } from '../src/fight/state.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import type { DirectionFrame, Fight, FightEvent, InputEvent, PressButton } from '../src/fight/types.ts';
import { RULES_IDENTITY_VERSION } from '../src/fight/rules-identity.ts';
import { registeredClip, SLIDER_POSE_REGISTRATION, poseContactBoxes } from '../src/fight/pose-registration.ts';
import { spriteSets } from '../src/fight/sprite-sets.ts';
import { readFileSync } from 'node:fs';

/**
 * The Slider's Mane Windmill (#977): grounded standing forward ×2 + Heavy.
 * Three complete headbang cycles with the boots planted; every forward mane
 * lash is its own blockable mid strike with its own window. CPU selection
 * of the same registered action is #978.
 */
const CLOSE = 240;
const FAR = 650;
const LASH_DAMAGE = 9;
const LASH_STARTS = [0.30, 0.60, 0.89];

const neutral = (): DirectionFrame => directionFrame(idleInput());
function dir(held: Partial<DirectionFrame> = {}): InputEvent {
  return { type: 'directions', frame: { ...neutral(), ...held } };
}
function frame(held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput {
  return { held: { ...neutral(), ...held }, events: [dir(held), ...events], jump: false, dodge: false };
}
function press(button: PressButton): InputEvent {
  return { type: 'press', button };
}

function begin(round: PvPRound): Fight {
  round.start();
  const s = round.state as unknown as Fight;
  for (let i = 0; i < 200 && s.phase !== 'fighting'; i++) round.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(s.phase, 'fighting');
  return s;
}

interface Branch {
  round: PvPRound;
  s: Fight;
  me: Fight['player'];
  other: Fight['player'];
  seat: 'p1' | 'p2';
}

function branch(seat: 'p1' | 'p2', gap = CLOSE): Branch {
  const round = createPvPRound(seat === 'p1'
    ? { p1: 'slider', p2: 'boxer', p2Controller: 'human' }
    : { p1: 'boxer', p2: 'slider', p2Controller: 'human' });
  const s = begin(round);
  if (seat === 'p1') {
    s.player.x = 430; s.player.facing = 1;
    s.worker.x = 430 + gap; s.worker.facing = -1;
  } else {
    s.worker.x = 830; s.worker.facing = -1;
    s.player.x = 830 - gap; s.player.facing = 1;
  }
  return { round, s, me: seat === 'p1' ? s.player : s.worker, other: seat === 'p1' ? s.worker : s.player, seat };
}

function step(b: Branch, sample: FightInput, other: FightInput = frame()): FightEvent[] {
  b.round.stepFrame(b.seat === 'p1' ? { p1: sample, p2: other } : { p1: other, p2: sample });
  return [...(b.s.events as FightEvent[])];
}

function runUntil(b: Branch, until: (events: FightEvent[]) => boolean, limit = 400, sample: FightInput = frame(), other: FightInput = frame()): FightEvent[] {
  const events: FightEvent[] = [];
  for (let i = 0; i < limit && !until(events); i++) events.push(...step(b, sample, other));
  return events;
}

function forwardHold(me: Fight['player']): Partial<DirectionFrame> {
  return me.facing === 1 ? { right: true } : { left: true };
}
function awayHold(me: Fight['player']): Partial<DirectionFrame> {
  return me.facing === 1 ? { left: true } : { right: true };
}

/** One forward tap edge, one release, then the second tap with the heavy press. */
function startWindmill(b: Branch): FightEvent[] {
  const events: FightEvent[] = [];
  events.push(...step(b, frame(forwardHold(b.me))));
  events.push(...step(b, frame()));
  events.push(...step(b, frame(forwardHold(b.me), [press('heavy')])));
  return events;
}

function windmillHits(events: FightEvent[]): FightEvent[] {
  return events.filter(event => event.type === 'hit' && event.attack === 'sliderManeWindmill');
}

test('the Mane Windmill registers the four-cel clip, three lash windows and the mid tuning', () => {
  assert.equal(RULES_IDENTITY_VERSION, 167, 'the three-lash windmill moves the rules identity');
  assert.equal(spriteSets.sliderManeWindmill.count, 4, 'the registered set carries the four approved cels');
  const clip = registeredClip(SLIDER_POSE_REGISTRATION, 'sliderManeWindmill');
  assert.equal(clip.set, 'sliderManeWindmill');
  assert.deepEqual(clip.poses.map(binding => binding.frame), [0, 1, 2, 3], 'the clip plays the downward pass, the backswing, the lash and the kit idle');
  for (const binding of clip.poses) {
    const boxes = poseContactBoxes(binding.contact);
    assert.ok(boxes.length > 0, `cel ${binding.frame}: the measured envelope is present`);
    assert.deepEqual(boxes, combatData.geometry.sliderManeWindmill[binding.frame]!, `cel ${binding.frame}: the envelope is the catalog table entry`);
  }
  assert.deepEqual(poseContactBoxes(clip.poses[3]!.contact), combatData.geometry.slider, 'the reused idle keeps the kit envelope verbatim');
  const move = moves.sliderManeWindmill;
  assert.equal(move.damage, LASH_DAMAGE);
  assert.equal(move.level, 'mid');
  assert.equal(move.reaction, 'light');
  assert.deepEqual(move.strikes, [{}, {}, {}], 'three active cels resolve as three identical lashes');
  assert.equal(move.cels.filter(cel => cel.phase === 'active').length, 3, 'the three forward lashes are the active cels');
  const active = move.cels.flatMap((cel, index) => cel.phase === 'active' ? [index] : []);
  assert.deepEqual(active, [2, 5, 8], 'each cycle keeps its whip as the strike cel');
  const zone = move.cels[2]!.hit[0]!;
  for (const index of active) {
    assert.equal(move.cels[index]!.hit.length, 1, `cel ${index}: the extended mane carries the one strike zone`);
    assert.deepEqual(move.cels[index]!.hit, [zone], `cel ${index}: every lash measures the same mane zone`);
  }
  const inactive = move.cels.flatMap((cel, index) => cel.phase === 'active' ? [] : [index]);
  for (const index of inactive) assert.equal(move.cels[index]!.hit.length, 0, `cel ${index}: the transition drawing strikes nothing`);
  assert.ok(zone.right > 300, 'the lash reaches forward of the root');
  assert.ok(zone.bottom >= 140 && zone.top <= 660, 'the lash stays in the blockable standing band');
  for (const [time, strike] of [[0.25, -1], [0.35, 0], [0.5, -1], [0.65, 1], [0.8, -1], [0.95, 2], [1.2, -1]] as const) {
    assert.equal(strikeAt('sliderManeWindmill', time), strike, `strikeAt at ${time} s`);
  }
  assert.deepEqual(strikeStarts('sliderManeWindmill', move.cels).map(time => Number(time.toFixed(2))), LASH_STARTS,
    'each lash opens its own window on the preview rhythm');
});

test('the runtime ledger certifies the pinned headbang cels and the reused idle', () => {
  const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/slider-headbang-v1/runtime-assets.json', import.meta.url), 'utf8')) as Array<{
    key: string; index: number; pose: string; runtime: string; runtime_sha256: string; source_sha256: string;
    registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
    contact?: { left: number; bottom: number; right: number; top: number };
  }>;
  const records = ledger.filter(entry => entry.key === 'sliderManeWindmill');
  assert.equal(records.length, 4, 'the four approved cels are in the ledger');
  assert.deepEqual(records.map(record => record.pose), ['down', 'back', 'whip', 'idle']);
  for (const record of records) {
    const bytes = readFileSync(new URL(`../${record.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.readUInt32LE(0), 0x46464952, `${record.runtime}: the lossless WebP is hydrated`);
  }
  const whip = records.find(record => record.pose === 'whip')!;
  assert.ok(whip.contact, 'the whip carries the measured mane zone');
  const zone = moves.sliderManeWindmill.cels[2]!.hit[0]!;
  assert.deepEqual(zone, { left: whip.contact!.left, bottom: whip.contact!.bottom, right: whip.contact!.right, top: whip.contact!.top });
  const idle = records.find(record => record.pose === 'idle')!;
  assert.deepEqual(idle.registration, { width: 572, height: 912, anchorX: 263.22, anchorY: 903, scale: 0.72 }, 'the reused idle keeps the kit registration');
});

test('forward ×2 + Heavy starts the windmill on both seats and every plain route keeps its own binding', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, CLOSE);
    startWindmill(b);
    assert.equal(b.me.action?.kind, 'sliderManeWindmill', `${seat}: the mirrored chord starts the windmill`);
    b.round.dispose();
  }
  const plainHeavy = branch('p1', CLOSE);
  step(plainHeavy, frame({}, [press('heavy')]));
  assert.equal(plainHeavy.me.action?.kind, 'sliderEncore', 'the plain neutral heavy keeps the Encore');
  plainHeavy.round.dispose();
  const plainLight = branch('p1', CLOSE);
  step(plainLight, frame({}, [press('light')]));
  assert.equal(plainLight.me.action?.kind, 'sliderJabLeft', 'plain Light keeps the standing jab');
  plainLight.round.dispose();
  const plainKick = branch('p1', CLOSE);
  step(plainKick, frame({}, [press('leadKick')]));
  assert.equal(plainKick.me.action?.kind, 'sliderKnee', 'plain Lead Kick keeps the #994 standing knee');
  plainKick.round.dispose();
  for (const [label, held] of [
    ['guarded', { block: true }],
    ['crouched', { down: true }],
    ['looking up', { up: true }],
    ['held back', awayHold(branch('p1').me)],
  ] as const) {
    const b = branch('p1', CLOSE);
    step(b, frame(held, [press('heavy')]));
    assert.equal(b.me.action, null, `${label}: the heavy press answers nothing`);
    b.round.dispose();
  }
  const scream = branch('p1', CLOSE);
  step(scream, frame(awayHold(scream.me)));
  step(scream, frame());
  step(scream, frame(forwardHold(scream.me), [press('heavy')]));
  assert.equal(scream.me.action?.kind, 'sliderScream', 'the back → forward chord keeps the scream');
  scream.round.dispose();
});

test('the chord window expires and a late heavy falls back to the Encore', () => {
  const b = branch('p1', CLOSE);
  step(b, frame(forwardHold(b.me)));
  step(b, frame());
  for (let i = 0; i < 32; i++) step(b, frame());
  step(b, frame({}, [press('heavy')]));
  assert.equal(b.me.action?.kind, 'sliderEncore', 'the expired taps return the plain heavy');
  b.round.dispose();
});

test('three forward lashes resolve three distinct contacts on a target that stays in range', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, CLOSE);
    const hp = b.other.hp;
    startWindmill(b);
    const events: FightEvent[] = [];
    for (let i = 0; i < 420 && !(windmillHits(events).length === 3 && b.me.action === null); i++) {
      events.push(...step(b, frame()));
    }
    assert.equal(b.me.action, null, `${seat}: the finite series recovers`);
    const hits = windmillHits(events);
    assert.equal(hits.length, 3, `${seat}: three lashes, three contacts`);
    assert.deepEqual(hits.map(event => event.strike), [0, 1, 2], `${seat}: one contact per window`);
    assert.equal(hp - b.other.hp, 3 * LASH_DAMAGE, `${seat}: every lash carries its own damage`);
    b.round.dispose();
  }
});

test('a held overlap never resolves the same window twice', () => {
  const b = branch('p1', CLOSE);
  startWindmill(b);
  const events = runUntil(b, list => list.length > 0 && b.me.action === null, 420, frame(), frame());
  const strikes = windmillHits(events).map(event => event.strike);
  assert.equal(new Set(strikes).size, strikes.length, 'each strike index resolves at most once');
  assert.deepEqual(strikes, [0, 1, 2], 'the three windows resolve in order');
  b.round.dispose();
});

test('a guarded first lash leaves the later windows live and hittable', () => {
  const b = branch('p1', CLOSE);
  const hp = b.other.hp;
  step(b, frame({ block: true }));
  startWindmill(b);
  const events: FightEvent[] = [];
  let guarded = false;
  for (let i = 0; i < 400 && b.me.action !== null; i++) {
    events.push(...step(b, frame(guarded ? {} : { block: true }), frame(guarded ? {} : { block: true })));
    if (!guarded && events.some(event => event.type === 'block' && event.attack === 'sliderManeWindmill')) guarded = true;
  }
  const blocks = events.filter(event => event.type === 'block' && event.attack === 'sliderManeWindmill');
  const hits = windmillHits(events);
  assert.equal(blocks.length, 1, 'the held guard holds the first lash');
  assert.equal(blocks[0]!.strike, 0, 'the guarded window is the first lash');
  assert.deepEqual(hits.map(event => event.strike), [1, 2], 'the released guard lets the later lashes land');
  assert.equal(hp - b.other.hp, 2 * LASH_DAMAGE, 'only the later lashes carry damage');
  assert.equal(b.me.action, null, 'the series still recovers normally');
  b.round.dispose();
});

test('a whiffed first lash still leaves the later windows live', () => {
  const b = branch('p1', FAR);
  const hp = b.other.hp;
  startWindmill(b);
  const events = runUntil(b, () => b.me.action === null, 420, frame(), frame(forwardHold(b.other)));
  const hits = windmillHits(events);
  assert.deepEqual(hits.map(event => event.strike), [1, 2], 'the out-of-reach first lash misses, the walked-in lashes land');
  assert.equal(blocksOf(events), 0, 'nothing was blocked');
  assert.equal(hp - b.other.hp, 2 * LASH_DAMAGE);
  assert.equal(b.me.action, null, 'the whiffed series still recovers into the punishable settle');
  b.round.dispose();
});

function blocksOf(events: FightEvent[]): number {
  return events.filter(event => event.type === 'block' && event.attack === 'sliderManeWindmill').length;
}

test('an interruption during the windup cancels the remaining swings', () => {
  const b = branch('p1', CLOSE);
  const hp = b.other.hp;
  const attackerHp = b.me.hp;
  startWindmill(b);
  const events = runUntil(b, () => b.me.action === null && b.me.reaction === null, 420, frame(), frame({}, [press('light')]));
  assert.equal(windmillHits(events).length, 0, 'the counter-hit lands before the first lash and no swing resolves');
  assert.ok(attackerHp - b.me.hp > 0, 'the windup is interruptible by damage');
  assert.equal(hp - b.other.hp, 0, 'the defender takes nothing');
  const later = runUntil(b, list => list.length > 0, 120, frame());
  assert.equal(windmillHits(later).length, 0, 'the cancelled series never resumes');
  b.round.dispose();
});

test('a continued hold plays the finite series once and a fresh chord retries only after recovery', () => {
  const b = branch('p1', CLOSE);
  const hp = b.other.hp;
  startWindmill(b);
  const events = runUntil(b, () => b.me.action === null, 420, frame(forwardHold(b.me)));
  assert.deepEqual(windmillHits(events).map(event => event.strike), [0, 1, 2], 'the held forward never restarts the series');
  assert.equal(b.me.action, null, 'the hold recovers normally');
  step(b, frame(forwardHold(b.me), [press('heavy')]));
  assert.equal(b.me.action, null, 'a heavy press under the stale hold answers nothing');
  // A fresh double tap + heavy after recovery starts one new finite series.
  step(b, frame());
  step(b, frame(forwardHold(b.me)));
  step(b, frame());
  step(b, frame(forwardHold(b.me), [press('heavy')]));
  const retryKind = (): string | null => b.me.action?.kind ?? null;
  assert.equal(retryKind(), 'sliderManeWindmill', 'the fresh chord retries the move');
  runUntil(b, () => b.me.action === null, 420, frame());
  assert.equal(hp - b.other.hp, 6 * LASH_DAMAGE, 'the retry lands its own three lashes');
  b.round.dispose();
});

test('the mirrored geometry lands ahead of the root in both facings', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const b = branch(seat, CLOSE);
    startWindmill(b);
    const events = runUntil(b, list => windmillHits(list).length > 0, 120);
    const hit = windmillHits(events)[0]!;
    const side = Math.sign(hit.x - b.me.x);
    assert.equal(side, b.me.facing, `${seat}: the contact sits on the facing side of the root`);
    b.round.dispose();
  }
});

test('a finishing lash ends the round and the new round starts clean', () => {
  const round = createPvPRound({ p1: 'slider', p2: 'boxer', p2Controller: 'human' });
  const s = begin(round);
  s.player.x = 430; s.player.facing = 1;
  s.worker.x = 430 + CLOSE; s.worker.facing = -1;
  s.worker.hp = LASH_DAMAGE;
  const b: Branch = { round, s, me: s.player, other: s.worker, seat: 'p1' };
  step(b, frame(forwardHold(b.me)));
  step(b, frame());
  step(b, frame(forwardHold(b.me), [press('heavy')]));
  const events = runUntil(b, () => b.s.phase !== 'fighting', 240);
  assert.equal(windmillHits(events).length, 1, 'the first lash resolves before the round ends');
  assert.notEqual(b.s.phase, 'fighting', 'the lash finishes the round');
  const after = runUntil(b, list => list.length > 0, 120);
  assert.equal(windmillHits(after).length, 0, 'the ending freezes the live series: no later lash resolves');
  const next = createPvPRound({ p1: 'slider', p2: 'boxer', p2Controller: 'human' });
  next.start();
  const fresh = next.state as unknown as Fight;
  for (let i = 0; i < 200 && fresh.phase !== 'fighting'; i++) next.stepFrame({ p1: idleFightInput(), p2: idleFightInput() });
  assert.equal(fresh.player.action, null, 'the new round starts without a stored action');
  round.dispose();
  next.dispose();
});
