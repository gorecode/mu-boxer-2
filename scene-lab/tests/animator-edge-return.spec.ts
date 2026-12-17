import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * Real-render-path evidence for the Animator's approved off-screen claw jump
 * art and registration (#895): the scoped staging fixture draws the approved
 * five-cel set at the pinned v3 preview staging through the shipped manifest,
 * the shared pose registration resolver and the real Shopfront renderer at
 * normal scale, in both facings. Every decoded registered Canvas capture is
 * compared through the pinned handoff landmarks — the nose to near-eye span,
 * never the full alpha-box height — against the idle reference. Production
 * grants, input, the trajectory and the command route are the companion task
 * #896 and are deliberately absent here.
 */
const shots = path.resolve(process.cwd(), '../docs/design/issue-895');
const fixture = `${harness.devBase}/tests/fixtures/animator-edge-return-stage.html`;

const FRAMES: Record<string, { anchorX: number; anchorY: number; scale: number; width: number; height: number }> = {
  idle: { anchorX: 504.5, anchorY: 1516, scale: 0.414, width: 1024, height: 1536 },
  crouch: { anchorX: 785, anchorY: 1005, scale: 0.422, width: 1536, height: 1024 },
  exit: { anchorX: 234, anchorY: 796, scale: 0.49, width: 660, height: 815 },
  windup: { anchorX: 475, anchorY: 798, scale: 0.515, width: 820, height: 887 },
  strike: { anchorX: 580, anchorY: 814, scale: 0.515, width: 954, height: 887 },
};
const CLAW_HIT = { left: 160, bottom: 117.9, right: 274.8, top: 241.1 };
const TOLERANCE = 0.06;
const GROUND = 820;

/** The staged beats with the pinned v3 pose and expected root elevation. */
const BEATS: ReadonlyArray<{ beat: string; pose: keyof typeof FRAMES; elevation: number; category: string; file?: string }> = [
  { beat: 'standing', pose: 'idle', elevation: 0, category: 'animator', file: 'edge-return-standing-facing-left.png' },
  { beat: 'crouchStart', pose: 'crouch', elevation: 0, category: 'animator', file: 'edge-return-crouch-facing-left.png' },
  { beat: 'takeoff', pose: 'exit', elevation: GROUND - 667, category: 'animatorEdgeReturn', file: 'edge-return-takeoff-facing-left.png' },
  { beat: 'returnWindup', pose: 'windup', elevation: GROUND - 541, category: 'animatorEdgeReturn', file: 'edge-return-windup-facing-left.png' },
  { beat: 'strike', pose: 'strike', elevation: GROUND - 633, category: 'animatorEdgeReturn', file: 'edge-return-strike-facing-left.png' },
  { beat: 'landingWhiff', pose: 'strike', elevation: 0, category: 'animatorEdgeReturn', file: 'edge-return-landing-whiff-facing-left.png' },
  { beat: 'recoil', pose: 'exit', elevation: GROUND - 701, category: 'animatorEdgeReturn' },
  { beat: 'landingCrouch', pose: 'crouch', elevation: 0, category: 'animatorEdgeReturn', file: 'edge-return-landing-crouch-facing-left.png' },
  { beat: 'recoveryStance', pose: 'idle', elevation: 0, category: 'animatorEdgeReturn', file: 'edge-return-recovery-stance-facing-left.png' },
];

interface StageInfo {
  beat: string;
  facing: number;
  root: { x: number; y: number };
  drawn: { category: string; index: number; pose: number } | null;
  frame: { anchorX: number; anchorY: number; scale: number; width: number; height: number } | null;
  hurt: Array<{ left: number; bottom: number; right: number; top: number }> | null;
  hit: Array<{ left: number; bottom: number; right: number; top: number }> | null;
  opponent: { x: number; facing: number };
  ground: number;
}

interface LandmarkInfo {
  beat: string;
  facing: number;
  drawn: { category: string; index: number; pose: string } | null;
  nose: { point: number[]; alpha: number };
  nearEye: { point: number[]; alpha: number };
  headDistance: number;
}

test.use({ video: 'off' });
test.beforeAll(() => mkdirSync(shots, { recursive: true }));

async function launch(page: Page): Promise<void> {
  await page.goto(fixture);
  const log = page.locator('#host-log');
  await expect(log).toContainText('standing@-1 staged', { timeout: 30_000 });
}

/** Stage a beat, save the normal-scale canvas capture, and return the resolver's own staging facts. */
async function capture(page: Page, beat: string, facing: 1 | -1, file: string | null): Promise<StageInfo> {
  const info = await page.evaluate(([beatId, facingSide, save]) => {
    const host = (window as unknown as {
      animatorEdgeReturnStage: {
        stage(beat: string, facing: number): Record<string, unknown>;
        dataUrl(): string;
      };
    }).animatorEdgeReturnStage;
    const facts = host.stage(beatId!, facingSide!) as unknown as StageInfo;
    return { facts, url: save ? host.dataUrl() : null };
  }, [beat, facing, file !== null] as const);
  if (file && info.url) {
    writeFileSync(path.join(shots, file), Buffer.from(info.url.replace('data:image/png;base64,', ''), 'base64'));
  }
  return info.facts;
}

/** The decoded registered Canvas capture of a beat with its projected pinned landmarks. */
async function landmarks(page: Page, beat: string, facing: 1 | -1): Promise<LandmarkInfo> {
  return page.evaluate(([beatId, facingSide]) => {
    const host = (window as unknown as {
      animatorEdgeReturnStage: {
        landmarks(beat: string, facing: number): Record<string, unknown>;
      };
    }).animatorEdgeReturnStage;
    return host.landmarks(beatId!, facingSide!) as unknown as LandmarkInfo;
  }, [beat, facing] as const);
}

test('the shared resolver draws every registered cel at its pinned anchor in both facings', async ({ page }) => {
  await launch(page);
  for (const { beat, pose, elevation, category, file } of BEATS) {
    const left = await capture(page, beat, -1, file ?? null);
    expect(left.drawn).not.toBeNull();
    // The staged starts reuse the canonical base poses; the move cels are the new set.
    expect(left.drawn!.category).toBe(category);
    expect(left.frame).toEqual(FRAMES[pose]);
    expect(left.root.y).toBe(elevation);
    expect(left.ground).toBe(GROUND);
    const mirrored = await capture(page, beat, 1, null);
    expect(mirrored.drawn!.index).toBe(left.drawn!.index);
    expect(mirrored.drawn!.category).toBe(left.drawn!.category);
    expect(mirrored.frame).toEqual(left.frame);
    expect(mirrored.root.y).toBe(left.root.y);
    expect(mirrored.root.x).toBeCloseTo(1600 - left.root.x, 6);
    expect(mirrored.opponent.x).toBeCloseTo(1600 - left.opponent.x, 6);
  }
});

test('the landmark head size stays within the pinned tolerance of the idle reference on the decoded Canvas captures', async ({ page }) => {
  await launch(page);
  const reference = (await landmarks(page, 'standing', -1)).headDistance;
  expect(reference).toBeGreaterThan(0);
  for (const facing of [-1, 1] as const) {
    for (const { beat, pose } of BEATS) {
      const info = await landmarks(page, beat, facing);
      // The pinned landmarks decode inside the registered drawing itself.
      expect(info.nose.alpha, `${beat}@${facing} nose alpha`).toBeGreaterThanOrEqual(128);
      expect(info.nearEye.alpha, `${beat}@${facing} near-eye alpha`).toBeGreaterThanOrEqual(128);
      const drift = Math.abs(info.headDistance / reference - 1);
      expect(drift, `${beat} (${pose})@${facing} head drift`).toBeLessThanOrEqual(TOLERANCE);
    }
  }
  // Mirroring preserves the landmark span and the projected heights.
  const windup = await landmarks(page, 'returnWindup', -1);
  const mirroredWindup = await landmarks(page, 'returnWindup', 1);
  expect(mirroredWindup.headDistance).toBeCloseTo(windup.headDistance, 6);
  expect(mirroredWindup.nose.point[1]).toBeCloseTo(windup.nose.point[1], 6);
  expect(mirroredWindup.nearEye.point[1]).toBeCloseTo(windup.nearEye.point[1], 6);
});

test('the strike beat shows the preserved claw contact envelope and the departure leaves the edge empty', async ({ page }) => {
  await launch(page);
  const strike = await capture(page, 'strike', -1, null);
  expect(strike.drawn!.pose).toBe(4);
  expect(strike.hit).toEqual([CLAW_HIT]);
  const mirrored = await capture(page, 'strike', 1, 'edge-return-strike-facing-right.png');
  expect(mirrored.drawn!.pose).toBe(4);
  expect(mirrored.hit).toEqual([CLAW_HIT]);
  expect(mirrored.root.x).toBeCloseTo(1600 - strike.root.x, 6);
  // The landing whiff stages the same strike drawing on the floor line.
  const whiff = await capture(page, 'landingWhiff', -1, null);
  expect(whiff.drawn!.pose).toBe(4);
  expect(whiff.root.y).toBe(0);
  expect(whiff.frame).toEqual(FRAMES.strike);
  // The hidden segment: the departure's final beat stages beyond the world edge.
  const hidden = await capture(page, 'hiddenDeparture', -1, 'edge-return-empty-edge-facing-left.png');
  expect(hidden.drawn!.category).toBe('animatorEdgeReturn');
  expect(hidden.drawn!.index).toBe(2);
  expect(hidden.root.x).toBeLessThan(0);
  const hiddenMirrored = await capture(page, 'hiddenDeparture', 1, 'edge-return-empty-edge-facing-right.png');
  expect(hiddenMirrored.root.x).toBeGreaterThan(1600);
  // The mirrored takeoff and reentry evidence.
  await capture(page, 'takeoff', 1, 'edge-return-takeoff-facing-right.png');
  const mirroredWindup = await capture(page, 'returnWindup', 1, 'edge-return-windup-facing-right.png');
  expect(mirroredWindup.drawn!.pose).toBe(3);
  // The staged takeoff and reentry keep their roots inside the world.
  for (const facing of [-1, 1] as const) {
    for (const beat of ['takeoff', 'returnWindup'] as const) {
      const info = await capture(page, beat, facing, null);
      expect(info.root.x).toBeGreaterThanOrEqual(0);
      expect(info.root.x).toBeLessThanOrEqual(1600);
    }
  }
});
