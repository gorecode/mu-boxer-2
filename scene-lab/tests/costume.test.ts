import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paletteFile, spriteFile } from '../src/fight/sprite-files.ts';
import { bakePalette, correctCostume, costumeScale } from '../src/fight/costume.ts';

function bitmap() {
  const width = 620, height = 1500;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const at = (x: number, y: number) => 4 * (y * width + x);
  const set = (x: number, y: number, rgb = 100, a = 255) => pixels.set([rgb, rgb, rgb, a], at(x, y));
  const pixel = (x: number, y: number) => [...pixels.slice(at(x, y), at(x, y) + 4)];
  return { pixels, width, height, set, pixel };
}

test('the palette pass skips idle, falls and unchanged poses', () => {
  for (const [category, i] of [['officer', 0], ['officer', 1], ['officer', 8], ['sliderEncore', 0],
    ['sliderEncore', 5], ['animatorStandingBite', 0], ['animatorStandingBite', 3], ['animator', 4],
    ['slider', 10], ['worker', 2], ['officer', -1]] as const) {
    assert.equal(bakePalette(category, i), false);
  }
  for (const [category, start, end] of [['officer', 2, 7], ['sliderEncore', 1, 4], ['animatorStandingBite', 1, 2]] as const) {
    for (let i = start; i <= end; i++) assert.equal(bakePalette(category, i), true);
  }
});

test('ink, transparent line work, bright metal, hands and upper face survive the leather correction', () => {
  const { set, pixel, pixels, width, height } = bitmap();
  set(230, 120); set(230, 310); set(540, 310);
  set(100, 768, 18); set(101, 768, 210); set(102, 768, 99, 249); set(103, 768, 99, 250);
  set(104, 768, 128); set(105, 768, 80);
  correctCostume(pixels, width, height, 'sliderEncore', 2);
  assert.deepEqual([pixel(230, 120)[0], pixel(230, 310)[0], pixel(540, 310)[0]], [100, 78, 100]);
  assert.deepEqual([pixel(100, 768)[0], pixel(101, 768)[0]], [18, 210]);
  assert.deepEqual(pixel(102, 768), [99, 99, 99, 249]);
  assert.deepEqual(pixel(103, 768), [69, 69, 69, 250]);
  assert.ok(pixel(104, 768)[0]! > pixel(105, 768)[0]!);
});

test('the bite mask follows the shoulder beside the mouth and softens over the toes', () => {
  const { set, pixel, pixels, width, height } = bitmap();
  set(260, 556); set(558, 556); set(526, 995); set(526, 1270);
  correctCostume(pixels, width, height, 'animatorStandingBite', 2);
  assert.deepEqual([pixel(260, 556)[0], pixel(558, 556)[0], pixel(526, 995)[0], pixel(526, 1270)[0]], [100, 84, 76, 83]);
});

test('the walk fades in below the belt without flattening the trouser fold', () => {
  const { set, pixel, pixels, width, height } = bitmap();
  for (const y of [318, 322, 351, 380, 565]) set(228, y);
  correctCostume(pixels, width, height, 'officer', 7);
  assert.deepEqual([318, 322, 351, 380, 565].map(y => pixel(228, y)[0]), [100, 100, 88, 77, 77]);
});

test('the same palette follows reused poses, without tinting black ink, glints or transparent edges', () => {
  const { set, pixel, pixels, width, height } = bitmap();
  set(10, 10); set(11, 10, 18); set(12, 10, 210); set(13, 10, 100, 249);
  correctCostume(pixels, width, height, 'slider', 2);
  assert.deepEqual(pixel(10, 10), [91, 84, 82, 255]);
  assert.deepEqual(pixel(11, 10), [18, 18, 18, 255]);
  assert.deepEqual(pixel(12, 10), [210, 210, 210, 255]);
  assert.deepEqual(pixel(13, 10), [100, 100, 100, 249]);
  assert.equal(paletteFile('grandmaTrolleyWrap', 0), paletteFile('grandmaTrolleyRide', 0));
  assert.equal(bakePalette('grandmaTrolleyRide', 0), true);
  assert.equal(bakePalette('grandmaTrolleyRide', 2), false);
});

test('pose runs narrow the idle-to-action height jump without rescaling unrelated slots', () => {
  for (const [category, start, heights, idle] of [
    ['boxer', 16, [612, 607, 597, 597], 568],
    ['slider', 1, [642, 638, 647, 645], 632],
    ['animator', 15, [593, 593, 592, 590], 617],
    ['worker', 12, [510], 548],
    ['worker', 20, [505], 548],
  ] as const) {
    assert.equal(costumeScale(category, 0), 1);
    heights.forEach((height, i) => {
      const gain = costumeScale(category, start + i);
      assert.ok(Math.abs(gain - 1) < .05);
      assert.ok(Math.abs(height * gain - idle) < Math.abs(height - idle));
    });
  }
  assert.equal(costumeScale('worker', 11), 1, 'fall keeps its original silhouette');
  assert.equal(costumeScale('slider', 5), 1, 'a crouch is not a short walk frame');
});

test('the signed clips keep their original file and use a separate pre-graded image', () => {
  for (const category of ['sliderStandingKnee', 'sliderJumpingKnee', 'sliderKneeSlide', 'sliderDoublePlunge', 'sliderEncore'] as const) {
    assert.equal(bakePalette(category, 1), true);
    assert.equal(paletteFile(category, 1), 'graded-' + spriteFile(category, 1));
  }
  assert.equal(paletteFile('sliderEncore', 0), spriteFile('sliderEncore', 0));
  assert.equal(paletteFile('slider', 1), spriteFile('slider', 1));
});
