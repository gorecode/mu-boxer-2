import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { costumeImage } from '../src/fight/costume.ts';

function bitmap(t: TestContext, failure?: 'denied' | 'context' | 'unexpected' | 'encode' | 'decode') {
  const width = 620, height = 1500;
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'document', original);
    else Reflect.deleteProperty(globalThis, 'document');
  });
  let reads = 0, writes = 0;
  const ctx = {
    drawImage() {},
    getImageData(x: number, y: number, w: number, h: number) {
      reads++;
      if (failure === 'denied') throw new DOMException('tainted', 'SecurityError');
      if (failure === 'unexpected') throw new Error('unexpected');
      assert.deepEqual([x, w, h + y], [0, width, height]);
      return { data: pixels.slice(4 * y * width) };
    },
    putImageData(image: ImageData, x: number, y: number) {
      writes++;
      pixels.set(image.data, 4 * (y * width + x));
    },
  };
  const canvas = {
    getContext: () => failure === 'context' ? null : ctx,
    toBlob: (callback: BlobCallback) => callback(failure === 'encode' ? null : new Blob(['png'])),
  };
  let url = '';
  class Decoded {
    set src(value: string) { url = value; }
    async decode() {
      if (failure === 'decode') throw new DOMException('corrupt', 'EncodingError');
    }
  }
  const originalImage = Object.getOwnPropertyDescriptor(globalThis, 'Image');
  Object.defineProperty(globalThis, 'Image', { configurable: true, value: Decoded });
  t.after(() => {
    if (originalImage) Object.defineProperty(globalThis, 'Image', originalImage);
    else Reflect.deleteProperty(globalThis, 'Image');
  });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: () => canvas } });
  const pixels = new Uint8ClampedArray(width * height * 4);
  const source = { naturalWidth: width, naturalHeight: height } as HTMLImageElement;
  const at = (x: number, y: number) => 4 * (y * width + x);
  const set = (x: number, y: number, rgb = 100, a = 255) => pixels.set([rgb, rgb, rgb, a], at(x, y));
  const pixel = (x: number, y: number) => [...pixels.slice(at(x, y), at(x, y) + 4)];
  return { source, Decoded, set, pixel, counts: () => [reads, writes], url: () => url };
}

test('only registered cels are prepared, with idle, claw, out-of-range and other slots still drawing the source', async t => {
  const b = bitmap(t);
  for (const [category, i] of [['officer', 0], ['officer', 1], ['officer', 8], ['sliderEncore', 0],
    ['sliderEncore', 5], ['animatorStandingBite', 0], ['animatorStandingBite', 3], ['animator', 16],
    ['slider', 2], ['worker', 2], ['officer', -1]] as const) {
    assert.equal(await costumeImage(b.source, category, i), b.source);
  }
  assert.deepEqual(b.counts(), [0, 0]);
  for (const [category, start, end] of [['officer', 2, 7], ['sliderEncore', 1, 4], ['animatorStandingBite', 1, 2]] as const) {
    for (let i = start; i <= end; i++) {
      const source = { ...b.source };
      assert.ok(await costumeImage(source, category, i) instanceof b.Decoded);
      assert.equal(await costumeImage(source, category, 0), source);
    }
  }
  assert.deepEqual(b.counts(), [12, 12]);
  assert.match(b.url(), /^blob:/);
  await assert.rejects(fetch(b.url()), TypeError);
});

test('ink, transparent line work, bright metal, hands and upper face survive the leather correction', async t => {
  const { set, pixel, source } = bitmap(t);
  set(230, 120); set(230, 310); set(540, 310);
  set(100, 768, 18); set(101, 768, 210); set(102, 768, 99, 249); set(103, 768, 99, 250);
  set(104, 768, 128); set(105, 768, 80);
  await costumeImage(source, 'sliderEncore', 2);
  assert.deepEqual([pixel(230, 120)[0], pixel(230, 310)[0], pixel(540, 310)[0]], [100, 78, 100]);
  assert.deepEqual([pixel(100, 768)[0], pixel(101, 768)[0]], [18, 210]);
  assert.deepEqual(pixel(102, 768), [99, 99, 99, 249]);
  assert.deepEqual(pixel(103, 768), [69, 69, 69, 250]);
  assert.ok(pixel(104, 768)[0]! > pixel(105, 768)[0]!);
});

test('the bite mask follows the shoulder beside the mouth and softens over the toes', async t => {
  const { set, pixel, source } = bitmap(t);
  set(260, 556); set(558, 556); set(526, 995); set(526, 1270);
  await costumeImage(source, 'animatorStandingBite', 2);
  assert.deepEqual([pixel(260, 556)[0], pixel(558, 556)[0], pixel(526, 995)[0], pixel(526, 1270)[0]], [100, 84, 76, 83]);
});

test('the walk fades in below the belt without flattening the trouser fold', async t => {
  const { set, pixel, source } = bitmap(t);
  for (const y of [318, 322, 351, 380, 565]) set(228, y);
  await costumeImage(source, 'officer', 7);
  assert.deepEqual([318, 322, 351, 380, 565].map(y => pixel(228, y)[0]), [100, 100, 88, 77, 77]);
});

for (const error of ['context', 'denied', 'encode', 'decode'] as const) {
  test(`failed costume preparation (${error}) returns the intact original`, async t => {
    const b = bitmap(t, error);
    assert.equal(await costumeImage(b.source, 'officer', 2), b.source);
    if (error === 'decode') await assert.rejects(fetch(b.url()), TypeError);
  });
}

test('unrelated canvas errors remain visible', async t => {
  const { source } = bitmap(t, 'unexpected');
  await assert.rejects(costumeImage(source, 'officer', 2), /unexpected/);
});
