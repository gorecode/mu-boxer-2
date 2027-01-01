import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { combatData } from '../src/fight/combat-data.ts';
import { arenaSeatMarkers, seatMarkerCompensation, seatMarkerView, seatMarkerViewport, SEAT_MARKER, SEAT_MARKER_MIN_TEXT, type SeatMarkerViewport } from '../src/fight/slot-draw.ts';
import { fighterAnchor } from '../src/fight/sprite.ts';
import type { FighterView } from '../src/fight/types.ts';

const arena = combatData.arena;
const visible: SeatMarkerViewport = seatMarkerViewport({ scale: 1, x: 0, y: 0 }, arena);
/** Narrow portrait: a 320 CSS px wide arena. */
const cssPerLogical = 320 / arena.width;

function fighter(patch: Partial<FighterView> = {}): FighterView {
  return {
    x: 800, y: 0, vy: 0, velocity: 0, facing: 1,
    hp: 200, maxHp: 200, guard: 100, crouch: false, blocking: false,
    guardDelay: 0, dodge: 0, dodgeCooldown: 0, dodgeDirection: 0, stun: 0, invulnerable: 0, action: null,
    dash: null, dashCooldown: 0,
    travel: 0, walk: null, hurt: 0, stop: 0, knockback: 0, reaction: null, lowHurt: false, sliderJabReact: false, hairWhirlSpin: 0, blind: 0,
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

describe('seatMarkerCompensation', () => {
  it('keeps the logical size where the world already renders the text readably', () => {
    // 1365 CSS px of arena: the 30px text renders at ~25 CSS px.
    assert.equal(seatMarkerCompensation(1, 1365.3 / arena.width), 1);
    assert.equal(seatMarkerCompensation(1.16, 1365.3 / arena.width), 1);
  });

  it('lifts the plate so the text meets the screen floor on a narrow portrait', () => {
    const compensation = seatMarkerCompensation(1, cssPerLogical);
    assert.ok(compensation > 1, `expected a lift, got ${compensation}`);
    assert.ok(Math.abs(SEAT_MARKER.text * compensation * cssPerLogical - SEAT_MARKER_MIN_TEXT) < 1e-9);
  });

  it('counts the camera zoom, never lifting more than the floor needs', () => {
    const zoomed = seatMarkerCompensation(1.16, cssPerLogical);
    const plain = seatMarkerCompensation(1, cssPerLogical);
    assert.ok(zoomed < plain, `zoomed ${zoomed} must be lighter than plain ${plain}`);
    assert.ok(SEAT_MARKER.text * zoomed * 1.16 * cssPerLogical >= SEAT_MARKER_MIN_TEXT - 1e-9);
  });

  it('an unlaid-out canvas keeps the plain logical size', () => {
    assert.equal(seatMarkerCompensation(1, 0), 1);
    assert.equal(seatMarkerCompensation(1, -5), 1);
  });
});

describe('arenaSeatMarkers with the screen compensation', () => {
  const scale = seatMarkerCompensation(1, cssPerLogical);

  it('scales every metric so the compensated plate keeps its proportions', () => {
    const boxes = arenaSeatMarkers({ p1: { x: 400, y: 820 }, p2: { x: 1100, y: 820 } }, visible, scale);
    // The strong lift makes the plate taller than the room under the anchor,
    // so the bottom clamp lifts it into the visible window instead of cutting it.
    const top = Math.min(820 + SEAT_MARKER.gap * scale, visible.bottom - SEAT_MARKER.pad * scale - SEAT_MARKER.height * scale);
    for (const box of [boxes.p1, boxes.p2]) {
      assert.ok(Math.abs(box.width - SEAT_MARKER.width * scale) < 1e-9);
      assert.ok(Math.abs(box.height - SEAT_MARKER.height * scale) < 1e-9);
      assert.equal(box.top, top);
    }
  });

  it('near anchors push the compensated plates apart so both stay readable', () => {
    const boxes = arenaSeatMarkers({ p1: { x: 798, y: 820 }, p2: { x: 802, y: 820 } }, visible, scale);
    const gap = center(boxes.p2) - center(boxes.p1);
    assert.ok(gap >= SEAT_MARKER.width * scale - 1, `plates overlap: centers ${center(boxes.p1)} vs ${center(boxes.p2)}`);
    assert.ok(center(boxes.p1) < center(boxes.p2));
    // The pushed-apart pair still fits the whole 320 px portrait window.
    assert.ok(boxes.p1.left >= visible.left);
    assert.ok(boxes.p1.left + boxes.p1.width <= visible.right);
    assert.ok(boxes.p2.left >= visible.left);
    assert.ok(boxes.p2.left + boxes.p2.width <= visible.right);
  });

  it('an arena-edge anchor clamps the compensated plate into the visible world', () => {
    const left = arenaSeatMarkers({ p1: { x: arena.minX, y: 820 }, p2: { x: 1100, y: 820 } }, visible, scale);
    assert.ok(left.p1.left >= visible.left);
    assert.ok(left.p1.left + left.p1.width <= visible.right);
    const right = arenaSeatMarkers({ p1: { x: 400, y: 820 }, p2: { x: arena.maxX, y: 820 } }, visible, scale);
    assert.ok(right.p2.left >= visible.left);
    assert.ok(right.p2.left + right.p2.width <= visible.right);
  });

  it('the compensated plate fits the zoomed camera window too', () => {
    const view = seatMarkerViewport({ scale: 1.16, x: 0, y: -124 }, arena);
    const compensation = seatMarkerCompensation(1.16, cssPerLogical);
    const boxes = arenaSeatMarkers({ p1: { x: 30, y: 820 }, p2: { x: 1560, y: 820 } }, view, compensation);
    assert.ok(boxes.p1.left >= view.left);
    assert.ok(boxes.p2.left + boxes.p2.width <= view.right + 1e-9);
    assert.ok(boxes.p1.top + boxes.p1.height <= view.bottom + 1e-9);
  });
});

describe('compact mirror framing', () => {
  it('reserves one strip below the floor through a jump, crossing and corner squeeze', () => {
    for (const [width, zoom] of [[304, 1], [334, 1.16], [568, 1.1]] as const) {
      const view = seatMarkerView({ scale: zoom, x: -40, y: 80 }, width);
      const window = seatMarkerViewport(view, arena);
      const scale = seatMarkerCompensation(view.scale, width / arena.width);
      for (const x of [window.left, window.right]) {
        for (const direction of [-1, 1]) {
          const { p1, p2 } = arenaSeatMarkers({ p1: { x, y: 600 }, p2: { x: x + direction, y: arena.ground } }, window, scale);
          assert.equal(p1.top, p2.top);
          assert.ok(p1.top > arena.ground);
          assert.ok((center(p2) - center(p1)) * direction > p1.width);
          for (const box of [p1, p2]) {
            assert.ok(box.left >= window.left && box.left + box.width <= window.right);
            assert.ok(box.top + box.height < window.bottom);
          }
        }
      }
    }
  });

  it('leaves a full-size or unlaid-out view unchanged', () => {
    const view = { scale: 1.1, x: -80, y: -70 };
    for (const width of [0, 1366]) assert.deepEqual(seatMarkerView(view, width), view);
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
