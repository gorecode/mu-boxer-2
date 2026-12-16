import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { animatorWalkPose, animatorWalkStride, idleFallbackDrawData, idleFallbackPose } from '../src/fight/boxer-animation.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { idleFightInput, type FightInput } from '../src/fight/control-input.ts';
import { FIGHTERS } from '../src/fight/fighters.ts';
import { fighterGeometry } from '../src/fight/geometry.ts';
import { ANIMATOR_POSE_REGISTRATION, registeredPose } from '../src/fight/pose-registration.ts';
import { FightSession } from '../src/fight/session.ts';
import { apply, fighterSprites, spriteMatrix } from '../src/fight/sprite.ts';
import { validateSpriteManifest, type SpriteManifest } from '../src/fight/sprite-sets.ts';
import { createFightState, directionFrame, idleInput } from '../src/fight/state.ts';
import type { DirectionFrame, Fight, Fighter, InputEvent, MatchConfig, PressButton, Seat } from '../src/fight/types.ts';
import manifestJson from '../public/art/fight/manifest.json' with { type: 'json' };

const manifest = validateSpriteManifest(manifestJson) as SpriteManifest;
const edges = [0, 77, 195, 280, 357, 437, 539, 570] as const;
const order = ['strut-0', 'strut-1', 'strut-pass-a', 'strut-2', 'strut-load', 'strut-3', 'strut-pass-b'] as const;
const neutral = (): DirectionFrame => directionFrame(idleInput());
const frame = (held: Partial<DirectionFrame> = {}, events: InputEvent[] = []): FightInput =>
  ({ held: { ...neutral(), ...held }, events, jump: false, dodge: false });
const press = (button: PressButton): InputEvent => ({ type: 'press', button });

interface Host {
  session: FightSession;
  s: Fight;
  seat: Seat;
  animator: Fighter;
  opponent: Fighter;
}

/** The real two-human input path with the Animator in the requested stand seat. */
function host(seat: Seat = 'p1'): Host {
  const match: MatchConfig = seat === 'p1'
    ? { p1: 'animator', p2: 'boxer', controllers: { p1: 'human', p2: 'human' } }
    : { p1: 'boxer', p2: 'animator', controllers: { p1: 'human', p2: 'human' } };
  const s = createFightState('street', false, match);
  s.phase = 'fighting'; s.countdown = 0;
  const session = new FightSession('street', false, s);
  const animator = seat === 'p1' ? s.player : s.worker;
  const opponent = seat === 'p1' ? s.worker : s.player;
  animator.x = seat === 'p1' ? 250 : 1350;
  opponent.x = seat === 'p1' ? 1350 : 250;
  animator.facing = seat === 'p1' ? 1 : -1;
  opponent.facing = seat === 'p1' ? -1 : 1;
  return { session, s, seat, animator, opponent };
}

function place(h: Host, animatorX: number, opponentX: number): void {
  h.animator.x = animatorX; h.opponent.x = opponentX;
  h.animator.facing = (opponentX >= animatorX ? 1 : -1) as 1 | -1;
  h.opponent.facing = -h.animator.facing as 1 | -1;
  h.animator.walk = null; h.animator.knockback = 0; h.opponent.knockback = 0;
}

function step(h: Host, animator: Partial<DirectionFrame> = {}, steps = 1, opponent: FightInput = idleFightInput()): void {
  const input = frame(animator);
  for (let i = 0; i < steps; i++) {
    h.session.stepRound(h.seat === 'p1' ? { p1: input, p2: opponent } : { p1: opponent, p2: input });
  }
}

function draw(h: Host): ReturnType<typeof idleFallbackDrawData> {
  return idleFallbackDrawData('animator', h.animator, h.s.time, FIGHTERS);
}

function sprite(h: Host) {
  return fighterSprites(h.animator, h.seat === 'p2', manifest, h.s.time, null, false, false,
    undefined, undefined, undefined, 'animator', FIGHTERS)[0]!;
}

test('the seven-cel registration uses the pinned order and asymmetric 570 px phase bands', () => {
  assert.equal(animatorWalkStride, 570);
  assert.deepEqual(FIGHTERS.descriptor('animator').art.walk, {
    set: 'animator', poses: [5, 6, 7, 8, 9, 10, 11], stride: 570,
  });
  assert.deepEqual(edges.slice(1).map((edge, index) => edge - edges[index]!), [77, 118, 85, 77, 80, 102, 31]);
  for (let index = 0; index < order.length; index++) {
    assert.equal(animatorWalkPose(edges[index]! + 1e-6), 5 + index, `${order[index]} starts its band`);
    assert.equal(animatorWalkPose((edges[index]! + edges[index + 1]!) / 2), 5 + index, `${order[index]} middle`);
    assert.equal(animatorWalkPose(edges[index + 1]! - 1e-6), 5 + index, `${order[index]} ends its band`);
    assert.deepEqual(registeredPose(ANIMATOR_POSE_REGISTRATION, 5 + index), {
      pose: 5 + index, set: 'animator', frame: 5 + index, contact: { table: 'animatorWalk', entry: index },
    });
  }
  assert.equal(animatorWalkPose(570), 5, 'a full stride wraps to strut-0');
  assert.equal(animatorWalkPose(-1e-6), 11, 'rewinding below zero wraps to strut-pass-b');
  assert.equal(animatorWalkPose(-570), 5, 'a full rewind wraps too');
  assert.equal(animatorWalkPose(356), 8);
  assert.equal(animatorWalkPose(357), 9, 'the approved strut-load drawing owns its own live band');
  assert.equal(animatorWalkPose(437), 10);
});

test('the seven approved cels are certified, lossless and registered with their own contact envelopes', () => {
  type WalkRecord = {
    key: string; index: number; id: string; source: string; source_revision: string; source_sha256: string;
    runtime: string; runtime_sha256: string; registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
    rgba_matches_source: boolean; bbox: number[]; sole_above_anchor: number; phase: [number, number];
  };
  const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-walk-v1/runtime-assets.json', import.meta.url), 'utf8')) as WalkRecord[];
  const registration = JSON.parse(readFileSync(new URL('../../handoff/animator/movement-defense-v1/registration.json', import.meta.url), 'utf8')) as {
    runtimeWalkOrder: string[];
    sprites: Record<string, { sha256: string; visualAlphaBounds: number[] }>;
  };
  const sums = new Map(readFileSync(new URL('../../handoff/animator/movement-defense-v1/SHA256SUMS', import.meta.url), 'utf8')
    .split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const [hash, path] = line.split(/\s+/); return [path, hash];
    }));
  assert.deepEqual(registration.runtimeWalkOrder, order);
  assert.deepEqual(records.map(record => record.index), [5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(records.map(record => record.id), order.map(name => `animator-${name}`));
  assert.deepEqual(records.map(record => record.phase), edges.slice(0, -1).map((edge, index) => [edge, edges[index + 1]!]));
  for (const record of records) {
    const name = record.id.replace('animator-', '');
    assert.equal(record.key, 'animator');
    assert.equal(record.source_revision, '48b5c2502bd0b4f1deb0cfe54413aa48febd302b');
    assert.equal(record.rgba_matches_source, true, `${record.id}: decoded runtime pixels match the approved source`);
    const source = readFileSync(new URL(`../../${record.source}`, import.meta.url));
    assert.equal(source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true, `${record.source} is hydrated`);
    assert.equal(createHash('sha256').update(source).digest('hex'), record.source_sha256);
    assert.equal(record.source_sha256, registration.sprites[name]!.sha256);
    assert.equal(record.source_sha256, sums.get(record.source.replace('handoff/animator/movement-defense-v1/', '')));
    assert.deepEqual(record.bbox, registration.sprites[name]!.visualAlphaBounds);
    assert.equal(record.sole_above_anchor, 0, `${record.id}: the approved contact sits on its anchor`);
    const bytes = readFileSync(new URL(`../${record.runtime.replace('scene-lab/', '')}`, import.meta.url));
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP');
    assert.equal(bytes.subarray(12, 16).toString('latin1'), 'VP8L', `${record.runtime} stays lossless`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.runtime_sha256);
    assert.deepEqual(manifest.animator[record.index], record.registration, `${record.id}: manifest registration`);
    assert.equal(combatData.geometry.animatorWalk[record.index - 5]!.length, 4, `${record.id}: four measured silhouette bands`);
  }
});

test('real controls play every cel forward and wrap in either seat and facing without changing movement speed', () => {
  for (const seat of ['p1', 'p2'] as const) {
    const h = host(seat);
    const facing = h.animator.facing;
    const startX = h.animator.x;
    const seen: number[] = [];
    for (let i = 0; i < 260 && Math.abs(h.animator.x - startX) < 610; i++) {
      step(h, seat === 'p1' ? { right: true } : { left: true });
      const data = draw(h)!;
      assert.equal(data.walkCel === null ? null : data.pose, data.walkCel === null ? null : 5 + data.walkCel);
      if (data.pose !== seen.at(-1)) seen.push(data.pose);
    }
    const travelled = Math.abs(h.animator.x - startX);
    assert.ok(travelled > 570 && travelled < 650, `${seat}: ${travelled}px crossed one stride`);
    assert.deepEqual(seen, [5, 6, 7, 8, 9, 10, 11, 5], `${seat}: the approved order, including strut-load and wrap`);
    assert.equal(h.animator.facing, facing, `${seat}: forward travel keeps facing the opponent`);
    assert.ok(Math.abs(h.animator.walk! - travelled % 570) < 1e-6, 'the phase is voluntary ground, independent of the clock');
    const current = sprite(h);
    assert.equal(current.category, 'animator');
    assert.equal(current.index, animatorWalkPose(h.animator.walk!));
    assert.equal(current.facing, -facing, 'the left-facing source mirrors only with the fighter facing');
    step(h);
    assert.equal(h.animator.walk, null, 'release returns to idle');
    assert.ok([0, 1].includes(idleFallbackPose('animator', h.animator, h.s.time, FIGHTERS)));
    h.session.dispose();
  }
});

test('retreat rewinds from the live mid-cycle phase and a blocked return clears the cycle', () => {
  const h = host();
  step(h, { right: true }, 140);
  const before = h.animator.walk!;
  assert.ok(before > 357 && before < 437, `mid-cycle strut-load phase: ${before}`);
  assert.equal(idleFallbackPose('animator', h.animator, h.s.time, FIGHTERS), 9);
  const facing = h.animator.facing;
  step(h, { left: true });
  const reversed = h.animator.walk!;
  assert.ok(Math.abs(reversed - (before - 320 / 120)) < 1e-6, 'one retreat step rewinds the current phase instead of restarting');
  assert.equal(h.animator.facing, facing, 'retreat does not turn the drawing away from the opponent');
  const seen = [idleFallbackPose('animator', h.animator, h.s.time, FIGHTERS)];
  for (let i = 0; i < 170; i++) {
    step(h, { left: true });
    const pose = idleFallbackPose('animator', h.animator, h.s.time, FIGHTERS);
    if (pose !== seen.at(-1)) seen.push(pose);
  }
  assert.ok(seen.includes(8) && seen.includes(11), `the rewind crosses the earlier cel and wraps below zero: ${seen}`);
  assert.ok(h.animator.x >= combatData.arena.minX, 'the wall still bounds retreat');
  h.session.dispose();
});

test('stop, a wall, a pinned body and passive displacement never invent voluntary walk ground', () => {
  const h = host();
  step(h, { right: true }, 40);
  assert.ok(h.animator.walk !== null);
  step(h);
  assert.equal(h.animator.walk, null, 'stopping returns to idle');
  assert.ok([0, 1].includes(draw(h)!.pose));

  place(h, combatData.arena.minX, 900);
  step(h, { left: true }, 12);
  assert.equal(h.animator.x, combatData.arena.minX);
  assert.equal(h.animator.walk, null, 'pressing into the wall leaves the idle drawing');
  assert.ok([0, 1].includes(draw(h)!.pose));

  place(h, 1240, combatData.arena.maxX);
  step(h, { right: true }, 24);
  assert.equal(h.opponent.x, combatData.arena.maxX, 'the opponent is pinned at the wall');
  assert.ok(Math.abs(h.opponent.x - h.animator.x) <= 145.001, 'the bodies are pressed together');
  assert.equal(h.animator.walk, null, 'a fully blocked step has no walk phase');
  assert.ok([0, 1].includes(draw(h)!.pose));

  place(h, 650, 790);
  h.animator.reaction = 'light'; h.animator.stun = 1;
  const pushedFrom = h.animator.x;
  for (let i = 0; i < 60; i++) h.session.stepRound({ p1: idleFightInput(), p2: frame({ left: true }) });
  assert.ok(h.animator.x < pushedFrom, 'body separation really moved the interrupted Animator');
  assert.equal(h.animator.walk, null, 'passive separation is not a voluntary walk');

  place(h, 500, 1200);
  h.animator.reaction = null; h.animator.stun = 0; h.animator.knockback = 200;
  const knockbackFrom = h.animator.x;
  step(h, {}, 30);
  assert.ok(h.animator.x > knockbackFrom, 'residual hit pushback really moves the body');
  assert.equal(h.animator.walk, null, 'hit pushback does not start the clip');
  h.session.dispose();
});

test('a real hit interrupts the walk, and crouch, pause and hitstop keep their existing priorities', () => {
  const h = host();
  place(h, 700, 890);
  step(h, { right: true }, 16);
  assert.ok(h.animator.walk !== null, 'walking before the opponent answers');
  h.session.stepRound({ p1: frame({ right: true }), p2: frame({}, [press('light')]) });
  for (let i = 0; i < 40 && !h.animator.reaction && h.animator.hurt <= 0; i++) {
    h.session.stepRound({ p1: frame({ right: true }), p2: idleFightInput() });
  }
  assert.ok(h.animator.reaction !== null || h.animator.hurt > 0, 'the real Boxer jab connected');
  assert.equal(h.animator.walk, null, 'the hit clears the cycle at once');
  assert.ok([0, 1].includes(draw(h)!.pose), 'this milestone keeps its standing hurt fallback');
  while (h.animator.reaction !== null || h.animator.hurt > 0 || h.animator.stun > 0) step(h);
  step(h, { down: true, right: true }, 8);
  assert.equal(h.animator.crouch, true);
  assert.equal(h.animator.walk, null, 'no crouch-walk is granted');
  assert.equal(draw(h)!.pose, 2, 'the base crouch outranks the walk');

  step(h, { right: true }, 40);
  const phase = h.animator.walk!;
  const pose = draw(h)!.pose;
  h.session.pause();
  step(h, { right: true }, 4);
  assert.equal(h.animator.walk, phase, 'pause holds the phase');
  assert.equal(draw(h)!.pose, pose, 'pause holds the cel');
  h.session.resume();
  h.s.hitstop = .12; h.s.player.stop = .12; h.s.worker.stop = .12;
  step(h, { right: true }, 12);
  assert.equal(h.animator.walk, phase, 'hitstop holds the phase');
  assert.equal(draw(h)!.pose, pose, 'hitstop holds the cel');
  h.session.dispose();
});

test('each live walk cel draws and collides with its own measured registration in both facings', () => {
  const h = host();
  for (let index = 0; index < order.length; index++) {
    h.animator.walk = (edges[index]! + edges[index + 1]!) / 2;
    for (const facing of [1, -1] as const) {
      h.animator.facing = facing;
      assert.equal(animatorWalkPose(h.animator.walk), 5 + index);
      assert.deepEqual(draw(h), { idleCel: null, walkCel: index, stateCel: null, pose: 5 + index });
      const current = sprite(h);
      assert.equal(current.category, 'animator');
      assert.equal(current.index, 5 + index);
      assert.deepEqual(current.frame, manifest.animator[5 + index]);
      assert.equal(current.facing, -facing);
      const matrix = spriteMatrix(current);
      const anchor = apply(matrix, current.frame.anchorX, current.frame.anchorY);
      const right = apply(matrix, current.frame.anchorX + current.frame.width, current.frame.anchorY);
      const top = apply(matrix, current.frame.anchorX, current.frame.anchorY - current.frame.height);
      assert.ok(Math.abs(anchor[0] - h.animator.x) < 1e-9 && Math.abs(anchor[1] - combatData.arena.ground) < 1e-9);
      assert.ok(Math.abs(Math.abs(right[0] - anchor[0]) - current.frame.width * current.frame.scale) < 1e-9, 'width scales once');
      assert.ok(Math.abs(anchor[1] - top[1] - current.frame.height * current.frame.scale) < 1e-9, 'height scales once');
      const zones = combatData.geometry.animatorWalk[index]!;
      assert.deepEqual(fighterGeometry(h.animator, h.seat === 'p2', undefined, 'animator').hurt, zones.map(zone => ({
        left: h.animator.x + (facing === 1 ? zone.left : -zone.right),
        right: h.animator.x + (facing === 1 ? zone.right : -zone.left),
        bottom: zone.bottom, top: zone.top,
      })), `${order[index]} contact envelope at facing ${facing}`);
    }
  }
  h.session.dispose();
});
