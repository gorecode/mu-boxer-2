import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/** Scoped Chromium evidence for the Animator's approved two-paw claw pounce artwork and poses (#886). */
const shots = path.resolve(process.cwd(), '../docs/design/issue-886');
const fixture = `${harness.devBase}/tests/fixtures/animator-claw-pounce-preview.html`;
const assetBase = `${harness.devBase}/art/fight/`;
test.use({ video: 'off' });
test.beforeAll(() => mkdirSync(shots, { recursive: true }));

interface LedgerRecord {
  index: number; id: string; runtime: string; registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  bbox: number[]; transparent: number; decoded_rgba_sha256: string;
  decoded_alpha_sha256: string; decoded_opaque_rgba_sha256: string; source_sha256: string;
}
const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-claw-pounce-v3/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];
const registration = JSON.parse(readFileSync(new URL('../../handoff/animator/claw-pounce-v3/registration.json', import.meta.url), 'utf8')) as {
  poses: Record<string, { width: number; height: number; anchor: number[]; scale: number; bounds: number[]; transparent: number }>;
};

async function openPreview(page: Page): Promise<void> {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(fixture);
  await page.waitForFunction(() => (window as unknown as { clawPouncePreview?: { ready(): boolean } }).clawPouncePreview?.ready() === true, undefined, { timeout: 45_000 });
  expect(errors).toEqual([]);
}

test('the four decoded runtime images match the pinned ledger, alpha bounds and visible pixels', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'real Chromium image decode on the desktop project');
  test.setTimeout(120_000);
  await openPreview(page);
  const result = await page.evaluate(async ({ assetBase, records }) => {
    const hex = (buffer: ArrayBuffer): string => [...new Uint8Array(buffer)].map(value => value.toString(16).padStart(2, '0')).join('');
    const load = async (name: string): Promise<HTMLImageElement> => {
      const image = new Image();
      image.src = `${assetBase}${name}`;
      await image.decode();
      return image;
    };
    const pixels = async (name: string) => {
      const image = await load(name);
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      context.drawImage(image, 0, 0);
      return { image, data: context.getImageData(0, 0, canvas.width, canvas.height).data };
    };
    const measure = async (name: string) => {
      const { image, data } = await pixels(name);
      const width = image.naturalWidth, height = image.naturalHeight;
      let transparent = 0, left = width, top = height, right = 0, bottom = 0;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const alpha = data[(y * width + x) * 4 + 3]!;
          if (alpha === 0) { transparent++; continue; }
          if (alpha < 128) continue;
          if (x < left) left = x;
          if (y < top) top = y;
          if (x + 1 > right) right = x + 1;
          if (y + 1 > bottom) bottom = y + 1;
        }
      }
      const alphaBytes = new Uint8Array(width * height);
      const opaque: number[] = [];
      for (let index = 0; index < alphaBytes.length; index++) {
        const offset = index * 4;
        const alpha = data[offset + 3]!;
        alphaBytes[index] = alpha;
        if (alpha === 255) opaque.push(data[offset]!, data[offset + 1]!, data[offset + 2]!, data[offset + 3]!);
      }
      return {
        width, height, transparent, bbox: [left, top, right, bottom],
        digest: hex(await crypto.subtle.digest('SHA-256', data)),
        alphaDigest: hex(await crypto.subtle.digest('SHA-256', alphaBytes)),
        opaqueDigest: hex(await crypto.subtle.digest('SHA-256', new Uint8Array(opaque))),
      };
    };
    const samePixels = async (left: string, right: string): Promise<boolean> => {
      const a = await pixels(left), b = await pixels(right);
      if (a.data.length !== b.data.length) return false;
      for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) return false;
      return true;
    };
    const animated = [];
    for (const record of records) animated.push(await measure(record.runtime.split('/').pop()!));
    return {
      animated,
      reused: [
        { pair: 'idle', same: await samePixels('animator-claw-pounce-0.webp', 'animator-0.webp') },
        { pair: 'crouch', same: await samePixels('animator-claw-pounce-1.webp', 'animator-2.webp') },
      ],
    };
  }, { assetBase, records: records.map(record => ({ runtime: record.runtime })) });
  for (const [index, entry] of result.animated.entries()) {
    const record = records[index]!;
    expect(entry.width, `${record.id} width`).toBe(record.registration.width);
    expect(entry.height, `${record.id} height`).toBe(record.registration.height);
    expect(entry.transparent, `${record.id} alpha layout`).toBe(record.transparent);
    expect(entry.bbox, `${record.id} alpha bounds`).toEqual(record.bbox);
    expect(entry.alphaDigest, `${record.id} decoded alpha channel`).toBe(record.decoded_alpha_sha256);
    expect(entry.opaqueDigest, `${record.id} decoded opaque pixels`).toBe(record.decoded_opaque_rgba_sha256);
  }
  for (const reused of result.reused) {
    expect(reused.same, `${reused.pair} reuses the exact approved runtime drawing`).toBe(true);
  }
});

test('the real Shopfront renderer shows complete windup and slash art at the v3 preview extremes in both facings', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop canvas capture');
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await openPreview(page);

  interface StageInfo {
    frameIndex: number;
    frame: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
    binding: { set: string; frame: number; contact: { table: string; entry: number } };
    draw: { category: string; index: number; x: number; y: number; facing: number };
    anchor: [number, number];
  }
  const capture = async (file: string, request: {
    pose: 'idle' | 'crouch' | 'windup' | 'slash'; x: number; elevation: number; opponentX: number; seat?: 'p1' | 'p2';
  }): Promise<StageInfo> => {
    const info = await page.evaluate(req => (window as unknown as {
      clawPouncePreview: { stage(value: typeof req): StageInfo; canvasDataUrl(): string };
    }).clawPouncePreview.stage(req), request);
    const record = records[info.frameIndex]!;
    const poseName = ['idle', 'crouch', 'windup', 'slash'][info.frameIndex]!;
    expect(info.frame).toEqual(record.registration);
    expect(info.binding).toEqual({ pose: info.frameIndex, set: 'animatorClawPounce', frame: info.frameIndex, contact: { table: 'animatorClawPounce', entry: info.frameIndex } });
    expect(info.draw.category).toBe('animatorClawPounce');
    expect(info.draw.index).toBe(info.frameIndex);
    expect(info.draw.x).toBe(request.x);
    expect(info.draw.y).toBe(820 - request.elevation);
    expect(info.draw.facing, `${poseName} draw facing for ${request.seat ?? 'p2'}`).toBe(request.seat === 'p1' ? -1 : 1);
    expect(info.anchor[0]).toBeCloseTo(request.x, 9);
    expect(info.anchor[1]).toBeCloseTo(820 - request.elevation, 9);
    const frame = info.frame;
    const bounds = registration.poses[poseName]!.bounds;
    const unmirroredLeft = (bounds[0]! - frame.anchorX) * frame.scale;
    const unmirroredRight = (bounds[2]! - frame.anchorX) * frame.scale;
    const top = (bounds[1]! - frame.anchorY) * frame.scale;
    const bottom = (bounds[3]! - frame.anchorY) * frame.scale;
    const facing = info.draw.facing;
    const visible = facing > 0
      ? { left: request.x + unmirroredLeft, right: request.x + unmirroredRight, top: 820 - request.elevation + top, bottom: 820 - request.elevation + bottom }
      : { left: request.x - unmirroredRight, right: request.x - unmirroredLeft, top: 820 - request.elevation + top, bottom: 820 - request.elevation + bottom };
    expect(visible.left, `${file}: left silhouette inside the canvas`).toBeGreaterThanOrEqual(0);
    expect(visible.top, `${file}: top silhouette inside the canvas`).toBeGreaterThanOrEqual(0);
    expect(visible.right, `${file}: right silhouette inside the canvas`).toBeLessThanOrEqual(1600);
    expect(visible.bottom, `${file}: bottom silhouette inside the canvas`).toBeLessThanOrEqual(900);
    expect(visible.bottom, `${file}: foot-line anchor sits on the ground minus elevation`).toBeCloseTo(820 - request.elevation, 9);
    const png = await page.evaluate(() => (window as unknown as { clawPouncePreview: { canvasDataUrl(): string } }).clawPouncePreview.canvasDataUrl());
    writeFileSync(path.join(shots, file), Buffer.from(png.split(',')[1]!, 'base64'));
    return info;
  };

  // Approved existing drawings alongside the new set, unchanged at their pinned registration.
  await capture('animator-claw-pounce-idle-1600x900.png', { pose: 'idle', x: 1350, elevation: 0, opponentX: 1031.52 });
  await capture('animator-claw-pounce-crouch-1600x900.png', { pose: 'crouch', x: 1350, elevation: 0, opponentX: 1031.52 });
  // Both airborne poses at the v3 apex (upper extreme): complete ears, mittens and boots inside the frame.
  await capture('animator-claw-pounce-windup-apex-1600x900.png', { pose: 'windup', x: 1070, elevation: 420, opponentX: 390 });
  await capture('animator-claw-pounce-slash-apex-1600x900.png', { pose: 'slash', x: 1070, elevation: 420, opponentX: 771.35 });
  // Horizontal extremes: right start side in flight and the grounded touchdown slash on the left.
  await capture('animator-claw-pounce-windup-right-1600x900.png', { pose: 'windup', x: 1350, elevation: 109.37, opponentX: 1031.52 });
  await capture('animator-claw-pounce-slash-landing-1600x900.png', { pose: 'slash', x: 790, elevation: 0, opponentX: 390 });
  // Exact v3 staged rise contact ("Когти на взлёте") and descent windup ("Замах на спуске").
  await capture('animator-claw-pounce-slash-rise-contact-1600x900.png', { pose: 'slash', x: 1277.2, elevation: 190.01, opponentX: 1031.52 });
  await capture('animator-claw-pounce-windup-descent-1600x900.png', { pose: 'windup', x: 862.8, elevation: 190.01, opponentX: 616.48 });
  // Mirrored first seat: the same registered frames and anchors, flipped to face right.
  await capture('animator-claw-pounce-windup-mirrored-p1-1600x900.png', { pose: 'windup', x: 530, elevation: 420, opponentX: 830, seat: 'p1' });
  await capture('animator-claw-pounce-slash-mirrored-p1-1600x900.png', { pose: 'slash', x: 530, elevation: 0, opponentX: 830, seat: 'p1' });
});
