import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * Real-render-path evidence for the Animator's approved brick toss art and
 * registration (#890): the scoped staging fixture draws the approved cels at
 * the pinned preview staging through the shipped manifest, the shared pose
 * registration resolver and the real Shopfront renderer at normal scale, in
 * both facings, with the independent brick prop staged at the registered
 * launch origin. Production grants, input and the runtime launcher are the
 * companion release task #891 and are deliberately absent here.
 */
const shots = path.resolve(process.cwd(), '../docs/design/issue-890');
const fixture = `${harness.devBase}/tests/fixtures/animator-brick-pocket-stage.html`;

const POSES = ['idle', 'search', 'reveal', 'windup', 'release', 'settle'] as const;
type Beat = (typeof POSES)[number] | 'releaseBrick' | 'settleBrick';

const FRAMES: Record<string, { anchorX: number; anchorY: number; scale: number; width: number; height: number }> = {
  idle: { anchorX: 504.5, anchorY: 1516, scale: 0.414, width: 1024, height: 1536 },
  search: { anchorX: 403.5, anchorY: 494, scale: 1.22, width: 768, height: 512 },
  reveal: { anchorX: 367.5, anchorY: 494, scale: 1.22, width: 768, height: 512 },
  windup: { anchorX: 539, anchorY: 1283, scale: 0.48, width: 1145, height: 1374 },
  release: { anchorX: 387.5, anchorY: 493, scale: 1.22, width: 768, height: 512 },
  settle: { anchorX: 331, anchorY: 621, scale: 0.91, width: 609, height: 646 },
};

interface StageInfo {
  beat: string;
  facing: number;
  root: { x: number; y: number };
  drawn: { category: string; index: number; pose: number } | null;
  frame: { anchorX: number; anchorY: number; scale: number; width: number; height: number } | null;
  hurt: Array<{ left: number; bottom: number; right: number; top: number }> | null;
  hit: Array<{ left: number; bottom: number; right: number; top: number }> | null;
  brick: { x: number; height: number } | null;
  ground: number;
}

test.use({ video: 'off' });
test.beforeAll(() => mkdirSync(shots, { recursive: true }));

async function launch(page: Page): Promise<void> {
  await page.goto(fixture);
  const log = page.locator('#host-log');
  await expect(log).toContainText('idle@-1 staged', { timeout: 30_000 });
}

/** Stage a beat, save the normal-scale canvas capture, and return the resolver's own staging facts. */
async function capture(page: Page, beat: Beat, facing: 1 | -1, file: string | null): Promise<StageInfo> {
  const info = await page.evaluate(([beatId, facingSide, save]) => {
    const host = (window as unknown as {
      animatorBrickPocketStage: {
        stage(beat: string, facing: number): Record<string, unknown>;
        dataUrl(): string;
      };
    }).animatorBrickPocketStage;
    const facts = host.stage(beatId!, facingSide!) as unknown as StageInfo;
    return { facts, url: save ? host.dataUrl() : null };
  }, [beat, facing, file !== null] as const);
  if (file && info.url) {
    writeFileSync(path.join(shots, file), Buffer.from(info.url.replace('data:image/png;base64,', ''), 'base64'));
  }
  return info.facts;
}

test('the shared resolver draws every approved cel at its pinned anchor in both facings', async ({ page }) => {
  await launch(page);
  for (const beat of POSES) {
    const left = await capture(page, beat, -1, `brick-pocket-${beat}-facing-left.png`);
    expect(left.drawn).not.toBeNull();
    // The idle is the reused approved base pose; the throw cels are the new set.
    expect(left.drawn!.category).toBe(beat === 'idle' ? 'animator' : 'animatorBrickPocket');
    expect(left.drawn!.pose).toBe(POSES.indexOf(beat as typeof POSES[number]));
    expect(left.frame).toEqual(FRAMES[beat]);
    expect(left.root.y).toBe(0);
    expect(left.hit).toEqual([]);
    expect(left.brick).toBeNull();
    const mirrored = await capture(page, beat, 1, null);
    expect(mirrored.drawn!.index).toBe(left.drawn!.index);
    expect(mirrored.frame).toEqual(left.frame);
    expect(mirrored.root.y).toBe(left.root.y);
  }
});

test('the released brick stages at the registered launch origin in both facings', async ({ page }) => {
  await launch(page);
  const origin = { ahead: 315.4, height: 411.1 };
  const left = await capture(page, 'releaseBrick', -1, 'brick-pocket-releaseBrick-facing-left.png');
  expect(left.drawn!.pose).toBe(4);
  expect(left.brick).not.toBeNull();
  // Facing -1 throws left: the brick leaves the glove toward the target.
  expect(left.brick!.x).toBeCloseTo(left.root.x - origin.ahead, 6);
  expect(left.brick!.height).toBe(origin.height);
  const mirrored = await capture(page, 'releaseBrick', 1, 'brick-pocket-releaseBrick-facing-right.png');
  expect(mirrored.drawn!.pose).toBe(4);
  expect(mirrored.brick!.x).toBeCloseTo(mirrored.root.x + origin.ahead, 6);
  expect(mirrored.brick!.height).toBe(origin.height);
  // The empty release art itself shows no prop; the settle beat shows the
  // independent brick on its approved preview arc, away from the thrower.
  const emptyRelease = await capture(page, 'release', -1, null);
  expect(emptyRelease.brick).toBeNull();
  const settle = await capture(page, 'settleBrick', -1, 'brick-pocket-settleBrick-facing-left.png');
  expect(settle.drawn!.pose).toBe(5);
  expect(settle.brick!.x).toBeCloseTo(780.378, 6);
  expect(settle.brick!.height).toBeCloseTo(288.276, 6);
  const mirroredSettle = await capture(page, 'settleBrick', 1, null);
  expect(mirroredSettle.brick!.x).toBeCloseTo(1600 - 780.378, 6);
  // The scale reference: the approved idle beside the throw cels.
  const idle = await capture(page, 'idle', -1, 'brick-pocket-idle-scale-reference.png');
  expect(idle.frame!.scale).toBe(0.414);
  const idleMirrored = await capture(page, 'idle', 1, 'brick-pocket-idle-scale-reference-mirrored.png');
  expect(idleMirrored.frame).toEqual(idle.frame);
});
