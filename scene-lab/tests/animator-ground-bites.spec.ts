import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * Real-render-path evidence for the Animator's approved standing and crouching
 * Light bite artwork and registration (#907): the scoped staging fixture draws
 * both posture chains — neutral, open jaw and snapped bite — through the
 * shipped manifest, the shared pose registration resolver and the real Shopfront
 * renderer on one unchanged camera, in both facings, and reads the visible fangs
 * back from real Canvas pixels. The production grants, input and strike zones
 * are the companion release task #908 and are exercised in
 * `animator-ground-bites-release.spec.ts`.
 */
const shots = path.resolve(process.cwd(), '../docs/design/issue-907');
const fixture = `${harness.devBase}/tests/fixtures/animator-ground-bites-preview.html`;

interface LedgerRecord {
  key: string; index: number; id: string; pose: string; bbox: number[];
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  teeth?: { window: number[]; forwardMin: number; forwardMax: number; bottom: number; top: number; pixels: number };
  jaw?: { left: number; bottom: number; right: number; top: number };
}
const records = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-ground-bites-v3/runtime-assets.json', import.meta.url), 'utf8')) as LedgerRecord[];

const CHAINS = [
  { kind: 'animatorStandingBite', slug: 'standing', poses: ['idle', 'standingOpen', 'standingBite'] },
  { kind: 'animatorCrouchingBite', slug: 'crouching', poses: ['crouch', 'crouchingOpen', 'crouchingBite'] },
] as const;
const POSE_SLUG = ['neutral', 'open', 'bite'] as const;
const GROUND = 820;
/** The measured fangs may drift by the renderer's own resampling of the scaled cel. */
const TOLERANCE = 10;

test.use({ video: 'off' });
test.beforeAll(() => mkdirSync(shots, { recursive: true }));

async function openPreview(page: Page): Promise<void> {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(fixture);
  await page.waitForFunction(() => (window as unknown as { animatorGroundBitesPreview?: { ready(): boolean } }).animatorGroundBitesPreview?.ready() === true, undefined, { timeout: 45_000 });
  expect(errors).toEqual([]);
}

interface StageInfo {
  chain: string;
  poseName: string;
  frameIndex: number;
  frame: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  binding: { pose: number; set: string; frame: number; contact: { table: string; entry: number } };
  draw: { category: string; index: number; x: number; y: number; facing: number };
  anchor: [number, number];
  hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
}

interface JawMeasurement {
  draw: { category: string; index: number; x: number; y: number; facing: number };
  pixels: number;
  forwardMin: number; forwardMax: number; bottom: number; top: number;
  canvas: { left: number; top: number; right: number; bottom: number };
}

interface StageRequest { chain: string; pose: number; x: number; opponentX: number; seat?: 'p1' | 'p2'; window?: number[] }

async function stage(page: Page, request: StageRequest, file: string | null): Promise<StageInfo> {
  const info = await page.evaluate(([req, save]) => {
    const host = (window as unknown as {
      animatorGroundBitesPreview: { stage(value: StageRequest): StageInfo; canvasDataUrl(): string };
    }).animatorGroundBitesPreview;
    const facts = host.stage(req);
    return { facts, url: save ? host.canvasDataUrl() : null };
  }, [request, file !== null] as const);
  if (file && info.url) writeFileSync(path.join(shots, file), Buffer.from(info.url.split(',')[1]!, 'base64'));
  return info.facts;
}

async function measure(page: Page, request: StageRequest): Promise<JawMeasurement> {
  return page.evaluate(req => (window as unknown as {
    animatorGroundBitesPreview: { measure(value: StageRequest): JawMeasurement };
  }).animatorGroundBitesPreview.measure(req), request);
}

test('the real Shopfront renderer shows both posture chains beside the neutral references in both facings', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop canvas capture');
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await openPreview(page);

  for (const chain of CHAINS) {
    for (const pose of [0, 1, 2]) {
      const record = records.find(entry => entry.key === chain.kind && entry.index === pose)!;
      const left = await stage(page, { chain: chain.kind, pose, x: 1180, opponentX: 700, seat: 'p2' },
        `ground-bites-${chain.slug}-${POSE_SLUG[pose]}-1600x900.png`);
      expect(left.frame).toEqual(record.registration);
      expect(left.binding).toEqual({ pose, set: chain.kind, frame: pose, contact: { table: chain.kind, entry: pose } });
      expect(left.draw.category).toBe(chain.kind);
      expect(left.draw.index).toBe(pose);
      expect(left.draw.x).toBe(1180);
      expect(left.draw.y).toBe(GROUND);
      expect(left.draw.facing).toBe(1);
      expect(left.anchor[0]).toBeCloseTo(1180, 9);
      expect(left.anchor[1]).toBeCloseTo(GROUND, 9);
      expect(left.hurt.length).toBeGreaterThan(0);

      const mirrored = await stage(page, { chain: chain.kind, pose, x: 420, opponentX: 900, seat: 'p1' },
        pose === 2 ? `ground-bites-${chain.slug}-bite-mirrored-1600x900.png` : null);
      expect(mirrored.frame).toEqual(left.frame);
      expect(mirrored.binding).toEqual(left.binding);
      expect(mirrored.draw.index).toBe(left.draw.index);
      expect(mirrored.draw.facing).toBe(-1);
      expect(mirrored.anchor[0]).toBeCloseTo(420, 9);
      expect(mirrored.anchor[1]).toBeCloseTo(GROUND, 9);

      // The whole silhouette stays inside the unchanged camera in both facings.
      const bounds = record.bbox;
      const frame = left.frame;
      const unmirroredLeft = (bounds[0]! - frame.anchorX) * frame.scale;
      const unmirroredRight = (bounds[2]! - frame.anchorX) * frame.scale;
      const top = (bounds[1]! - frame.anchorY) * frame.scale;
      for (const [side, facing, x] of [['left', 1, 1180], ['mirrored', -1, 420]] as const) {
        const visible = facing > 0
          ? { left: x + unmirroredLeft, right: x + unmirroredRight }
          : { left: x - unmirroredRight, right: x - unmirroredLeft };
        expect(visible.left, `${record.id} ${side}: left silhouette inside the canvas`).toBeGreaterThanOrEqual(0);
        expect(visible.right, `${record.id} ${side}: right silhouette inside the canvas`).toBeLessThanOrEqual(1600);
        expect(GROUND + top, `${record.id} ${side}: top silhouette inside the canvas`).toBeGreaterThanOrEqual(0);
      }
    }
  }
});

test('the rendered fangs establish the jaw contact bounds in both facings', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop canvas measurement');
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await openPreview(page);

  for (const chain of CHAINS) {
    for (const pose of [1, 2]) {
      const record = records.find(entry => entry.key === chain.kind && entry.index === pose)!;
      const teeth = record.teeth!;
      const measured = [];
      for (const [seat, x, opponentX, facing] of [['p2', 1180, 700, 1], ['p1', 420, 900, -1]] as const) {
        const jaw = await measure(page, { chain: chain.kind, pose, x, opponentX, seat, window: teeth.window });
        expect(jaw.draw.category).toBe(chain.kind);
        expect(jaw.draw.index).toBe(pose);
        expect(jaw.draw.facing).toBe(facing);
        expect(jaw.pixels, `${record.id} ${seat}: visible fangs on the canvas`).toBeGreaterThan(0);
        // The measured fangs sit on the facing side of the root, inside the canvas.
        expect(jaw.canvas.left).toBeGreaterThanOrEqual(0);
        expect(jaw.canvas.right).toBeLessThanOrEqual(1600);
        expect(jaw.forwardMax, `${record.id} ${seat}: the fangs reach forward`).toBeGreaterThan(0);
        expect(Math.abs(jaw.forwardMin - teeth.forwardMin), `${record.id} ${seat}: rear fang edge`).toBeLessThanOrEqual(TOLERANCE);
        expect(Math.abs(jaw.forwardMax - teeth.forwardMax), `${record.id} ${seat}: leading fang tip`).toBeLessThanOrEqual(TOLERANCE);
        expect(Math.abs(jaw.bottom - teeth.bottom), `${record.id} ${seat}: lower fang edge`).toBeLessThanOrEqual(TOLERANCE);
        expect(Math.abs(jaw.top - teeth.top), `${record.id} ${seat}: upper fang edge`).toBeLessThanOrEqual(TOLERANCE);
        measured.push(jaw);
      }
      // Both facings resolve the same registered drawing, so the local bounds agree.
      expect(Math.abs(measured[0]!.forwardMax - measured[1]!.forwardMax)).toBeLessThanOrEqual(2);
      expect(Math.abs(measured[0]!.forwardMin - measured[1]!.forwardMin)).toBeLessThanOrEqual(2);
      expect(Math.abs(measured[0]!.top - measured[1]!.top)).toBeLessThanOrEqual(2);
      expect(Math.abs(measured[0]!.bottom - measured[1]!.bottom)).toBeLessThanOrEqual(2);
    }
    // The snapped jaw reaches further forward than the open jaw of the same chain.
    const openRecord = records.find(entry => entry.key === chain.kind && entry.index === 1)!;
    const biteRecord = records.find(entry => entry.key === chain.kind && entry.index === 2)!;
    const open = await measure(page, { chain: chain.kind, pose: 1, x: 1180, opponentX: 700, seat: 'p2', window: openRecord.teeth!.window });
    const bite = await measure(page, { chain: chain.kind, pose: 2, x: 1180, opponentX: 700, seat: 'p2', window: biteRecord.teeth!.window });
    expect(bite.forwardMax).toBeGreaterThan(open.forwardMax);
  }
});
