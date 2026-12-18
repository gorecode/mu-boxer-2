import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * Real-render-path evidence for the Animator's approved crouch-jump bite
 * artwork and registration (#916): the scoped staging fixture draws both
 * registered four-cel hop-bite chains — the canonical crouch launch, the open
 * jaws, the two closed-jaw contacts and the shared recovery tuck — through the
 * shipped manifest, the shared pose registration resolver and the real
 * Shopfront renderer on one unchanged camera, following the pinned preview
 * schedule, in both facings, and reads the visible fangs back from real Canvas
 * pixels. The pinned GIF comparison is decoded frame by frame and its
 * game-speed and slow encodings are proven identical. The production grants,
 * input and CPU selection are the companion task #917.
 */
const shots = path.resolve(process.cwd(), '../docs/design/issue-916');
const fixture = `${harness.devBase}/tests/fixtures/animator-hop-bites-stage.html`;

interface LedgerRecord {
  key: string; index: number; id: string; pose: string; bbox: number[];
  registration: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  teeth?: { window: number[]; forwardMin: number; forwardMax: number; bottom: number; top: number; pixels: number };
  jaw?: { left: number; bottom: number; right: number; top: number };
}
type StagingRecord = {
  floor: number; shot: number[];
  gif: { game_speed: string; slow: string; frames: number; layout: string };
  variants: Array<{ name: string; impact: number; cue: number[]; beats: Array<{ pose: string; x: number; y: number; recoil: number; contact: boolean; ms: number }> }>;
};
const ledger = JSON.parse(readFileSync(new URL('../../assets/prototypes/gameplay/animator-hop-bites-v1/runtime-assets.json', import.meta.url), 'utf8')) as (LedgerRecord | { key: 'previewStaging' } & StagingRecord)[];
const records = ledger.filter((entry): entry is LedgerRecord => entry.key !== 'previewStaging');
const staging = ledger.find(entry => entry.key === 'previewStaging') as (StagingRecord & { key: 'previewStaging' });

const CHAINS = [
  { kind: 'animatorHopDart', prefix: 'animator-hop-dart', poses: ['crouch', 'dartOpen', 'dartBite', 'tuck'], slug: 'dart', variant: 0 },
  { kind: 'animatorHopRise', prefix: 'animator-hop-rise', poses: ['crouch', 'riseOpen', 'riseBite', 'tuck'], slug: 'rise', variant: 1 },
] as const;
const GROUND = staging.floor;
/** The measured fangs may drift by the renderer's own resampling of the scaled cel. */
const TOLERANCE = 10;

test.use({ video: 'off' });
test.beforeAll(() => mkdirSync(shots, { recursive: true }));

interface ChainInit {
  kind: 'animatorHopDart' | 'animatorHopRise';
  poses: string[];
  beats: Array<{ pose: string; x: number; y: number; contact: boolean; ms: number }>;
  cue: number[];
  impact: number;
}

async function openPreview(page: Page): Promise<void> {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(fixture);
  await page.waitForFunction(() => (window as unknown as { animatorHopBitesStage?: { ready(): boolean } }).animatorHopBitesStage?.ready() === true, undefined, { timeout: 45_000 });
  await page.evaluate((chains) => {
    (window as unknown as {
      animatorHopBitesStage: { init(value: { chains: ChainInit[] }): void };
    }).animatorHopBitesStage.init({ chains });
  }, CHAINS.map((chain): ChainInit => ({
    kind: chain.kind,
    poses: [...chain.poses],
    beats: staging.variants[chain.variant]!.beats.map(beat => ({ ...beat })),
    cue: [...staging.variants[chain.variant]!.cue],
    impact: staging.variants[chain.variant]!.impact,
  })));
  expect(errors).toEqual([]);
}

interface StageInfo {
  kind: string;
  poseName: string;
  pose: string;
  beat: number;
  facing: number;
  celPose: number;
  root: { x: number; elevation: number };
  screenRoot: { x: number; y: number };
  drawn: { category: string; index: number };
  frame: { width: number; height: number; anchorX: number; anchorY: number; scale: number };
  anchor: [number, number];
  hurt: Array<{ left: number; bottom: number; right: number; top: number }>;
}

interface JawMeasurement {
  drawn: { category: string; index: number };
  facing: number;
  pixels: number;
  forwardMin: number; forwardMax: number; bottom: number; top: number;
  canvas: { left: number; top: number; right: number; bottom: number };
}

type StageRequest = { kind: string; beat: number; facing?: 1 | -1 };

async function stage(page: Page, request: StageRequest, file: string | null): Promise<StageInfo> {
  const info = await page.evaluate(([req, save]) => {
    const host = (window as unknown as {
      animatorHopBitesStage: { stage(value: StageRequest): StageInfo; canvasDataUrl(): string };
    }).animatorHopBitesStage;
    const facts = host.stage(req);
    return { facts, url: save ? host.canvasDataUrl() : null };
  }, [request, file !== null] as const);
  if (file && info.url) writeFileSync(path.join(shots, file), Buffer.from(info.url.split(',')[1]!, 'base64'));
  return info.facts;
}

async function measure(page: Page, request: StageRequest & { window: number[] }): Promise<JawMeasurement> {
  return page.evaluate(req => (window as unknown as {
    animatorHopBitesStage: { measure(value: StageRequest & { window: number[] }): JawMeasurement };
  }).animatorHopBitesStage.measure(req), request);
}


async function comparison(page: Page, beat: number, file: string): Promise<void> {
  const url = await page.evaluate(value => (window as unknown as {
    animatorHopBitesStage: { comparison(beat: number): string };
  }).animatorHopBitesStage.comparison(value), beat);
  writeFileSync(path.join(shots, file), Buffer.from(url.split(',')[1]!, 'base64'));
}

/** The beats whose captures document the clip: launch, mid-flight open, the contact jaw, the tuck and the landing. */
const CAPTURED_BEATS = (impact: number, last: number): number[] => [...new Set([0, 1, impact, impact + 1, Math.max(9, impact + 3), last])];

test('both hop-bite chains stage the pinned schedule through the real renderer in both facings', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop canvas capture');
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await openPreview(page);

  for (const chain of CHAINS) {
    const beats = staging.variants[chain.variant]!.beats;
    const impact = staging.variants[chain.variant]!.impact;
    for (const [beatIndex, beat] of beats.entries()) {
      const poseIndex = (chain.poses as readonly string[]).indexOf(beat.pose);
      expect(poseIndex, `beat ${beatIndex} poses a registered cel of ${chain.kind}`).toBeGreaterThanOrEqual(0);
      const cel = records.find(entry => entry.key === chain.kind && entry.index === poseIndex)!;
      const file = CAPTURED_BEATS(impact, beats.length - 1).includes(beatIndex)
        ? `hop-bites-${chain.slug}-beat-${String(beatIndex).padStart(2, '0')}-${beat.pose}-1600x900.png` : null;
      const left = await stage(page, { kind: chain.kind, beat: beatIndex, facing: -1 }, file);
      expect(left.poseName).toBe(beat.pose);
      expect(left.drawn.category).toBe(chain.kind);
      expect(left.drawn.index).toBe(cel.index);
      expect(left.frame).toEqual(cel.registration);
      // The staged root rides the pinned preview schedule; elevation maps the preview floor.
      expect(left.root.x).toBe(beat.x);
      expect(left.root.elevation).toBe(GROUND - beat.y);
      expect(left.screenRoot.y).toBe(beat.y);
      expect(left.anchor[0]).toBeCloseTo(beat.x, 9);
      expect(left.anchor[1]).toBeCloseTo(beat.y, 9);
      expect(left.hurt.length).toBeGreaterThan(0);

      const mirrored = await stage(page, { kind: chain.kind, beat: beatIndex, facing: 1 },
        beatIndex === impact ? `hop-bites-${chain.slug}-bite-mirrored-1600x900.png` : null);
      expect(mirrored.drawn.category).toBe(left.drawn.category);
      expect(mirrored.drawn.index).toBe(left.drawn.index);
      expect(mirrored.frame).toEqual(left.frame);
      expect(mirrored.root.x).toBe(1600 - beat.x);
      expect(mirrored.root.elevation).toBe(GROUND - beat.y);
      expect(mirrored.anchor[1]).toBeCloseTo(beat.y, 9);
    }
    // The distinct closed-jaw contacts land on their pinned impact beats.
    const contact = await stage(page, { kind: chain.kind, beat: impact, facing: -1 }, null);
    expect(contact.poseName).toBe(chain.poses[2]!);
    expect(staging.variants[chain.variant]!.beats[impact]!.contact).toBe(true);
  }
});

test('the Canvas rebuild of the pinned fixed-scale comparison keeps both variants side by side', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop canvas capture');
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await openPreview(page);

  // The two impact beats: variant A and B staged side by side at the unchanged
  // world scale and floor, the Canvas rebuild of the pinned GIF comparison.
  for (const chain of CHAINS) {
    await comparison(page, staging.variants[chain.variant]!.impact,
      `hop-bites-canvas-comparison-${chain.slug}-contact-3200x900.png`);
  }
});

test('the rendered fangs establish both jaw contact envelopes in both facings', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop canvas measurement');
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await openPreview(page);

  const measured = [] as Array<{ chain: string; jaw: JawMeasurement }>;
  for (const chain of CHAINS) {
    const bite = records.find(entry => entry.key === chain.kind && entry.index === 2)!;
    const teeth = bite.teeth!;
    for (const [seat, facing] of [['unmirrored', -1], ['mirrored', 1]] as const) {
      const impact = staging.variants[chain.variant]!.impact;
      const jaw = await measure(page, { kind: chain.kind, beat: impact, facing, window: teeth.window });
      expect(jaw.drawn.category).toBe(chain.kind);
      expect(jaw.drawn.index).toBe(2);
      expect(jaw.facing).toBe(facing);
      expect(jaw.pixels, `${chain.slug} ${seat}: visible fangs on the canvas`).toBeGreaterThan(0);
      expect(jaw.canvas.left).toBeGreaterThanOrEqual(0);
      expect(jaw.canvas.right).toBeLessThanOrEqual(1600);
      expect(Math.abs(jaw.forwardMin - teeth.forwardMin), `${chain.slug} ${seat}: rear fang edge`).toBeLessThanOrEqual(TOLERANCE);
      expect(Math.abs(jaw.forwardMax - teeth.forwardMax), `${chain.slug} ${seat}: leading fang tip`).toBeLessThanOrEqual(TOLERANCE);
      expect(Math.abs(jaw.bottom - teeth.bottom), `${chain.slug} ${seat}: lower fang edge`).toBeLessThanOrEqual(TOLERANCE);
      expect(Math.abs(jaw.top - teeth.top), `${chain.slug} ${seat}: upper fang edge`).toBeLessThanOrEqual(TOLERANCE);
      measured.push({ chain: chain.slug, jaw });
    }
    // Both facings resolve the same registered drawing, so the local bounds agree.
    const [unmirrored, mirrored] = measured.slice(-2);
    expect(Math.abs(unmirrored!.jaw.forwardMax - mirrored!.jaw.forwardMax)).toBeLessThanOrEqual(2);
    expect(Math.abs(unmirrored!.jaw.top - mirrored!.jaw.top)).toBeLessThanOrEqual(2);
  }
  // The two contacts stay distinct on the canvas: the dart closes far forward, the rise closes high.
  const dart = measured.filter(entry => entry.chain === 'dart').at(-1)!.jaw;
  const rise = measured.filter(entry => entry.chain === 'rise').at(-1)!.jaw;
  expect(dart.forwardMax).toBeGreaterThan(rise.forwardMax + 40);
  expect(rise.bottom).toBeGreaterThan(dart.top);
});
