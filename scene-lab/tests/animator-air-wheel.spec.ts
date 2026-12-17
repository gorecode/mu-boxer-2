import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * Real-render-path evidence for the Animator's approved Air Wheel art and
 * poses (#884): the scoped staging fixture draws the approved cels at the
 * converted preview staging through the shipped manifest, the shared pose
 * registration resolver and the real Shopfront renderer at normal scale, in
 * both facings. Production grants, input and CPU selection are the companion
 * release task #885 and are deliberately absent here.
 */
const shots = path.resolve(process.cwd(), '../docs/design/issue-884');
const fixture = `${harness.devBase}/tests/fixtures/animator-air-wheel-stage.html`;

const PREVIEW_BEATS = ['loadedCrouch', 'takeoff', 'firstBoot', 'exchange', 'secondBoot', 'landing'] as const;
type Beat = (typeof PREVIEW_BEATS)[number] | 'idle';

interface StageInfo {
  beat: string;
  facing: number;
  root: { x: number; y: number };
  drawn: { category: string; index: number; pose: number } | null;
  frame: { anchorX: number; anchorY: number; scale: number } | null;
  hurt: Array<{ left: number; bottom: number; right: number; top: number }> | null;
  hit: Array<{ left: number; bottom: number; right: number; top: number }> | null;
  ground: number;
}

test.use({ video: 'off' });
test.beforeAll(() => mkdirSync(shots, { recursive: true }));

async function launch(page: Page): Promise<void> {
  await page.goto(fixture);
  const log = page.locator('#host-log');
  await expect(log).toContainText('loadedCrouch@-1 staged', { timeout: 30_000 });
}

/** Stage a beat, save the normal-scale canvas capture, and return the resolver's own staging facts. */
async function capture(page: Page, beat: Beat, facing: 1 | -1, file: string | null): Promise<StageInfo> {
  const info = await page.evaluate(([beatId, facingSide, save]) => {
    const host = (window as unknown as {
      animatorAirWheelStage: {
        stage(beat: string, facing: number): Record<string, unknown>;
        dataUrl(): string;
      };
    }).animatorAirWheelStage;
    const facts = host.stage(beatId!, facingSide!) as unknown as StageInfo;
    return { facts, url: save ? host.dataUrl() : null };
  }, [beat, facing, file !== null] as const);
  if (file && info.url) {
    writeFileSync(path.join(shots, file), Buffer.from(info.url.replace('data:image/png;base64,', ''), 'base64'));
  }
  return info.facts;
}

test('the shared resolver draws every approved cel at its converted anchor in both facings', async ({ page }) => {
  await launch(page);
  for (const beat of PREVIEW_BEATS) {
    const left = await capture(page, beat, -1, `air-wheel-${beat}-facing-left.png`);
    expect(left.drawn).not.toBeNull();
    // The loaded crouch is the reused approved base pose; the flight cels are the new set.
    expect(left.drawn!.category).toBe(beat === 'loadedCrouch' ? 'animator' : 'animatorAirWheel');
    expect(left.frame!.scale).toBe(beat === 'loadedCrouch' ? 0.422 : 0.765);
    if (beat === 'landing') {
      // The four-point landing keeps the pinned floor anchor.
      expect(left.frame!.anchorY).toBe(462);
      expect(left.root.y).toBe(0);
    } else if (beat !== 'loadedCrouch') {
      // The airborne cels register on their own support line: the drawn anchor
      // is the cel's lowest visible pixel, so the root height carries the body.
      expect(left.frame!.anchorY).toBeGreaterThan(400);
    }
    const mirrored = await capture(page, beat, 1, beat === 'secondBoot' ? 'air-wheel-secondBoot-facing-right.png' : null);
    expect(mirrored.drawn!.index).toBe(left.drawn!.index);
    expect(mirrored.frame).toEqual(left.frame);
    expect(mirrored.root.y).toBe(left.root.y);
  }
  const idle = await capture(page, 'idle', -1, 'air-wheel-idle-scale-reference.png');
  expect(idle.drawn!.category).toBe('animator');
  expect(idle.frame!.scale).toBe(0.414);
  expect(idle.frame!.anchorY).toBe(1516);
  expect(idle.root.y).toBe(0);
  const idleMirrored = await capture(page, 'idle', 1, 'air-wheel-idle-scale-reference-mirrored.png');
  expect(idleMirrored.frame).toEqual(idle.frame);
  expect(idleMirrored.root.y).toBe(0);
});

test('the strike cels carry their measured extended-leg zones and the landing keeps the floor line', async ({ page }) => {
  await launch(page);
  const firstBoot = await capture(page, 'firstBoot', -1, null);
  expect(firstBoot.drawn!.index).toBe(1);
  expect(firstBoot.hit).toEqual([{ left: 58.9, bottom: 29.8, right: 242.5, top: 147.6 }]);
  // The zone tracks the extended patched near leg: it reaches far forward of
  // the root while the tucked far boot stays behind the zone's rear edge.
  expect(firstBoot.hit![0]!.right).toBeGreaterThan(200);
  expect(firstBoot.hit![0]!.left).toBeGreaterThan(40);
  const secondBoot = await capture(page, 'secondBoot', -1, null);
  expect(secondBoot.drawn!.index).toBe(3);
  expect(secondBoot.hit).toEqual([{ left: 78, bottom: 144.6, right: 234.1, top: 278.5 }]);
  // The second zone rides high with the far boot, clear of the folded near leg.
  expect(secondBoot.hit![0]!.bottom).toBeGreaterThan(120);
  const landing = await capture(page, 'landing', -1, null);
  expect(landing.hit).toEqual([]);
  // Non-striking drawings carry no strike zone.
  for (const beat of ['loadedCrouch', 'takeoff', 'exchange'] as const) {
    const info = await page.evaluate((beatId) => {
      const host = (window as unknown as { animatorAirWheelStage: { stage(beat: string): Record<string, unknown> } }).animatorAirWheelStage;
      return host.stage(beatId!) as unknown as StageInfo;
    }, beat);
    expect(info.hit).toEqual([]);
  }
});
