import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { arenaSeatMarkers, seatMarkerViewport, SEAT_MARKER, type SeatMarkerViewport } from '../src/fight/slot-draw.ts';
import { fighterAnchor } from '../src/fight/sprite.ts';
import type { FighterView } from '../src/fight/types.ts';

const arena = combatData.arena;
const visible: SeatMarkerViewport = seatMarkerViewport({ scale: 1, x: 0, y: 0 }, arena);

function fighter(patch: Partial<FighterView> = {}): FighterView {
  return {
    x: 800, y: 0, vy: 0, velocity: 0, facing: 1,
    hp: 200, maxHp: 200, guard: 100, crouch: false, blocking: false,
    guardDelay: 0, dodge: 0, dodgeCooldown: 0, dodgeDirection: 0, stun: 0, invulnerable: 0, action: null,
    travel: 0, walk: null, hurt: 0, stop: 0, knockback: 0, reaction: null,
    ...patch,
  };
};

const center = (box: { left: number; width: number }): number => box.left + box.width / 2;

describe('seatMarkerViewport', () => {
  it('identity view shows the whole arena', () => {
    assert.equal(visible.left, 0);
    assert.equal(visible.right, arena.width);
    assert.equal(visible.bottom, arena.height);
  });

  it('a zoomed panned camera narrows the window the markers share', () => {
    // scale 1.16 with the camera resting at its left/top clamp.
    const view = seatMarkerViewport({ scale: 1.16, x: 0, y: -124 }, arena);
    assert.ok(Math.abs(view.left - 0) < 1e-9);
    assert.ok(Math.abs(view.right - arena.width / 1.16) < 1e-9);
    assert.ok(Math.abs(view.bottom - (arena.height + 124) / 1.16) < 1e-9);
  });
});

describe('arenaSeatMarkers', () => {
  it('places each plate under its own seat anchor, not the left side', () => {
    const boxes = arenaSeatMarkers({ p1: { x: 1100, y: 820 }, p2: { x: 400, y: 820 } }, visible);
    assert.ok(Math.abs(center(boxes.p1) - 1100) <= SEAT_MARKER.pad);
    assert.ok(Math.abs(center(boxes.p2) - 400) <= SEAT_MARKER.pad);
  });

  it('plates hang below their own anchors and keep the compact size', () => {
    const boxes = arenaSeatMarkers({ p1: { x: 400, y: 820 }, p2: { x: 1100, y: 820 } }, visible);
    for (const box of [boxes.p1, boxes.p2]) {
      assert.equal(box.width, SEAT_MARKER.width);
      assert.equal(box.height, SEAT_MARKER.height);
      assert.equal(box.top, 820 + SEAT_MARKER.gap);
    }
  });

  it('a jumping seat keeps its plate under the airborne anchor', () => {
    const boxes = arenaSeatMarkers({ p1: { x: 700, y: 820 - 220 }, p2: { x: 1000, y: 820 } }, visible);
    assert.equal(boxes.p1.top, 820 - 220 + SEAT_MARKER.gap);
    assert.equal(boxes.p2.top, 820 + SEAT_MARKER.gap);
  });

  it('near anchors push apart so both plates stay readable', () => {
    const boxes = arenaSeatMarkers({ p1: { x: 800, y: 820 }, p2: { x: 810, y: 820 } }, visible);
    const gap = center(boxes.p2) - center(boxes.p1);
    assert.ok(gap >= SEAT_MARKER.width - 1, `plates overlap: centers ${center(boxes.p1)} vs ${center(boxes.p2)}`);
    // The leftward anchor keeps the left plate.
    assert.ok(center(boxes.p1) < center(boxes.p2));
  });

  it('after a side swap the same seat keeps its plate under its own fighter', () => {
    const before = arenaSeatMarkers({ p1: { x: 600, y: 820 }, p2: { x: 1000, y: 820 } }, visible);
    const after = arenaSeatMarkers({ p1: { x: 1000, y: 820 }, p2: { x: 600, y: 820 } }, visible);
    assert.ok(Math.abs(center(before.p1) - 600) <= SEAT_MARKER.pad);
    assert.ok(Math.abs(center(after.p1) - 1000) <= SEAT_MARKER.pad);
    assert.ok(Math.abs(center(after.p2) - 600) <= SEAT_MARKER.pad);
  });

  it('an arena-edge anchor is clamped into the visible world, not cut by the screen', () => {
    const left = arenaSeatMarkers({ p1: { x: arena.minX, y: 820 }, p2: { x: 1100, y: 820 } }, visible);
    assert.ok(left.p1.left >= visible.left);
    const right = arenaSeatMarkers({ p1: { x: 400, y: 820 }, p2: { x: arena.maxX, y: 820 } }, visible);
    assert.ok(right.p2.left + right.p2.width <= visible.right);
  });

  it('a zoomed camera window clamps the plates the same way', () => {
    const view = seatMarkerViewport({ scale: 1.16, x: 0, y: -124 }, arena);
    const boxes = arenaSeatMarkers({ p1: { x: 30, y: 820 }, p2: { x: 1560, y: 820 } }, view);
    assert.ok(boxes.p1.left >= view.left);
    assert.ok(boxes.p2.left + boxes.p2.width <= view.right + 1e-9);
    assert.ok(boxes.p1.top + boxes.p1.height <= view.bottom + 1e-9);
  });

  it('a grounded plate stays above the camera-visible ground extent', () => {
    // The follow camera always keeps ground + 52 in view; the plate must fit.
    const view = seatMarkerViewport({ scale: 1.16, x: 0, y: arena.height - (820 + 52) * 1.16 }, arena);
    const boxes = arenaSeatMarkers({ p1: { x: 400, y: 820 }, p2: { x: 1100, y: 820 } }, view);
    assert.ok(Math.abs(view.bottom - (820 + 52)) < 1e-9);
    assert.ok(boxes.p1.top + boxes.p1.height <= view.bottom + 1e-9);
  });
});

describe('fighterAnchor', () => {
  it('a standing fighter anchors at its model position above the ground line', () => {
    const anchor = fighterAnchor(fighter({ x: 640 }), null);
    assert.deepEqual(anchor, { x: 640, y: 820 });
  });

  it('a downed fighter slides with the fall the sprites draw', () => {
    const f = fighter({ x: 300, hp: 0, reaction: 'down' as const });
    assert.equal(fighterAnchor(f, null).x, 350);
    assert.equal(fighterAnchor(f, { result: 'win', reason: 'ko', stage: 'fall', elapsed: 0 }, undefined).x, 300);
  });

  it('a transfer flight tracks the model position the sprites draw', () => {
    const f = fighter({ x: 900, hp: 0, reaction: 'down' as const });
    assert.equal(fighterAnchor(f, null, .5).x, 900);
    assert.equal(fighterAnchor(f, null, .5).y, 820);
  });

  it('a rising fighter follows the same rise slide as the sprites', () => {
    const f = fighter({ x: 300, reaction: 'getup' as const });
    assert.equal(fighterAnchor(f, null, undefined, 0).x, 350);
    assert.equal(fighterAnchor(f, null, undefined, 1).x, 300);
  });
});
