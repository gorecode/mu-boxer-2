import { expect, type Page } from '@playwright/test';
import { stepFight } from '../src/fight/model.ts';
import { appliesAt, createScenarioFight, durationTicks, scriptedInput, STEP } from '../src/lab-common/scenario-script.ts';
import { scenarios } from '../src/lighting-lab/scenarios.ts';
import { type LightSettings } from '../src/lighting-lab/lights.ts';
import { harness } from '../browser-harness.ts';
import { spriteCategories, spriteSets } from '../src/fight/sprite-sets.ts';

export type Pixels = ArrayLike<number>;
export interface Diff { mean: number; max: number; over2: number; over30: number }
export interface GlStats { status: string; textures: number; programs: number; buffers: number; lost: number; restored: number; renderer: string; listeners: number }
export interface LabStats { frames: number; loops: number; listeners: number; tick: number; ready: boolean; paused: boolean; gl: GlStats | null }
export interface MeasureResult { renderer: string; seconds: number; intervals: { count: number; p50: number; p95: number; max: number }; baselineMs: { p50: number }; glMs: { p50: number }; litMs: { p50: number } }
export interface LabApi {
  seek(seconds: number): void; render(): void; restart(): void; scenario(id: string): void; pause(): void; resume(): void;
  setLineup(lineup: { p1: string; p2: string }): void;
  setLight(patch: Partial<LightSettings>): void; light(): LightSettings; setBoxes(on: boolean): void;
  capture(view: 'baseline' | 'lit' | 'overlay' | 'gl', debug?: 'color' | 'light' | 'mask', options?: { fighters?: boolean }): Pixels;
  stats(): LabStats;
  measure(seconds: number, repeats: number): Promise<MeasureResult>;
  fight(): { player: { x: number; facing: number } };
}
export interface HostApi { mount(): () => void; close: () => void; stats: () => LabStats | undefined }
export interface LabWindow extends Window { lightingLab: LabApi; loseContext: WEBGL_lose_context | null }
export interface HostWindow extends Window { lightingHost: HostApi }

declare const window: LabWindow & HostWindow;

export const hostUrl = harness.devUrl('/tests/fixtures/lighting-host.html');
/** One albedo and one normal texture per registered drawing, plus the arena pair. */
export const registeredTextures = (spriteCategories.reduce((sum, category) => sum + spriteSets[category].count, 0) + 1) * 2;
export const noPoint = { x: 800, height: 400, depth: 0, intensity: 0, radius: 500, warmth: .5 };
export const uniformLight: Partial<LightSettings> = {
  preset: 'custom', enabled: true, ambient: .8, minLight: 0, maxLight: 1, normalStrength: 1, moving: false, contact: false,
  point: noPoint, directional: { azimuth: 0, elevation: 45, intensity: 0, warmth: .5 },
};

export async function open(page: Page, query = '', reduced = false): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-11-29T12:00:00Z') });
  if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`./lighting-lab.html${query}`);
  await expect(page.locator('#baseline')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  // The clock ran in real time while the drawings loaded. The lab is paused first, so the frames that
  // the fast-forward fires are cheap, and then the clock stops shortly after the current fake time.
  // The evaluate and the stop command keep the fake clock running between round trips, so on a loaded
  // runner the 400 ms window can close first; pauseAt has already stopped the clock by then, and one
  // retry re-reads the frozen time, which can no longer be outrun.
  await page.evaluate(() => window.lightingLab.pause());
  const now = await page.evaluate(() => Date.now());
  try {
    await page.clock.pauseAt(new Date(now + 400));
  } catch {
    await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 400));
  }
  return errors;
}
/** Opens the settings panel; the seat selectors live beside the light settings (#515). */
export async function openPanel(page: Page): Promise<void> {
  const panel = page.locator('details.lab-panel');
  if (!(await panel.evaluate((element) => (element as HTMLDetailsElement).open))) {
    await page.locator('.lab-panel > summary').click();
  }
}
export const attribute = async (page: Page, name: string): Promise<string> => (await page.locator('#lit').getAttribute(`data-${name}`)) ?? '';
/** The same scenario stepped in Node; the page must show exactly this model state. */
export function reference(id: string, seconds: number): { playerX: number; playerY: number; workerX: number; playerHp: number; playerFacing: number; tick: number } {
  const scenario = scenarios.find(s => s.id === id)!, fight = createScenarioFight(scenario);
  let tick = 0;
  for (; tick < Math.min(durationTicks(scenario), Math.round(seconds / STEP)); tick++) {
    for (const beat of appliesAt(scenario, tick)) beat.apply?.(fight);
    stepFight(fight, scriptedInput(scenario, tick), STEP);
  }
  return { playerX: fight.player.x, playerY: fight.player.y, workerX: fight.worker.x, playerHp: fight.player.hp, playerFacing: fight.player.facing, tick };
}
/** First tick with a hit, guard break or block, found through the production model. */
export function firstContact(id: string): number {
  const scenario = scenarios.find(s => s.id === id)!, fight = createScenarioFight(scenario);
  for (let tick = 0; tick < durationTicks(scenario); tick++) {
    for (const beat of appliesAt(scenario, tick)) beat.apply?.(fight);
    stepFight(fight, scriptedInput(scenario, tick), STEP);
    if (fight.events.some(event => event.type === 'hit' || event.type === 'break' || event.type === 'block')) return tick;
  }
  throw new Error(`the ${id} scenario has no contact`);
}
