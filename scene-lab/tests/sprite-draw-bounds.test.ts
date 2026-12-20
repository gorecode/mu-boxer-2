import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spriteDrawBounds, type SpriteDraw } from '../src/fight/sprite.ts';

function drawing(overrides: Partial<SpriteDraw> = {}): SpriteDraw {
  return {
    category: 'slider',
    index: 0,
    pose: 0,
    x: 800,
    y: 820,
    facing: 1,
    squash: 1,
    offsetX: 0,
    rotation: 0,
    breath: 0,
    alpha: 1,
    hurt: false,
    frame: { width: 100, height: 200, anchorX: 40, anchorY: 190, scale: 2 },
    ...overrides,
  };
}

test('spriteDrawBounds follows the same origin, scale and facing as the canvas draw', () => {
  const upright = spriteDrawBounds(drawing());
  assert.equal(upright.left, 800 - 40 * 2);
  assert.equal(upright.right, 800 + 60 * 2);
  assert.equal(upright.top, 820 - 190 * 2);
  assert.equal(upright.bottom, 820 + 10 * 2);

  const mirrored = spriteDrawBounds(drawing({ facing: -1 }));
  assert.equal(mirrored.left, 800 - 60 * 2);
  assert.equal(mirrored.right, 800 + 40 * 2);
  assert.equal(mirrored.top, upright.top);
  assert.equal(mirrored.bottom, upright.bottom);
});

test('spriteDrawBounds hugs registered visibleBounds instead of the transparent frame', () => {
  const full = spriteDrawBounds(drawing());
  const hugged = spriteDrawBounds(drawing({
    frame: { width: 100, height: 200, anchorX: 40, anchorY: 190, scale: 2, visibleBounds: [10, 20, 80, 190] },
  }));
  assert.ok(hugged.top > full.top);
  assert.ok(hugged.bottom <= full.bottom);
  assert.ok(hugged.left > full.left);
  assert.ok(hugged.right < full.right);
  assert.equal(hugged.top, 820 + (20 - 190) * 2);
});
