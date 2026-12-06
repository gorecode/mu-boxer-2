import { expect, test, type Locator, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/** Real keyboard input and the real clock; this is not a frame-timing baseline. */
const pageUrl = `${harness.previewBase}/fight.html`;

interface Episode {
  id: number; trace: number | null; label: string; source: string; request: string; condition: string | null;
  receivedAt: number; eventAt: number | null; sampledAt: number | null; actionAt: number | null; visibleAt: number | null;
  action: string | null; reference: string | null; drawn: string | null; outcome: string; reason: string | null;
  queueMs: number | null; recognitionMs: number | null; drawMs: number | null; totalMs: number | null; eventDeltaMs: number | null;
}
interface Snapshot { timeOrigin: number; capturedAt: number; counts: Record<string, number>; episodes: Episode[] }
type LatencyWindow = Window & { __fightLatency?: { active: boolean; label: string; expireMs?: number; read?: () => Snapshot } };

async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(() => (window as LatencyWindow).__fightLatency!.read!());
}
async function optIn(page: Page, active: boolean, label: string): Promise<void> {
  await page.evaluate(([next, value]) => {
    const state = (window as LatencyWindow).__fightLatency!;
    state.label = value as string;
    state.active = next as boolean;
  }, [active, label]);
}
async function waitForEpisode(page: Page, count: number): Promise<Episode> {
  await expect.poll(async () => (await snapshot(page)).episodes.length, { timeout: 5000, intervals: [20, 40, 80] }).toBeGreaterThan(count);
  await expect.poll(async () => (await snapshot(page)).episodes.at(-1)?.outcome, { timeout: 5000, intervals: [20, 40, 80] }).not.toBe('pending');
  return (await snapshot(page)).episodes.at(-1)!;
}

async function ready(page: Page): Promise<Locator> {
  await page.goto(pageUrl);
  await expect(page.locator('#start')).toContainText('НАЧАТЬ БОЙ', { timeout: 30_000 });
  await page.locator('#start').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });
  await expect(page.locator('#arena')).toHaveAttribute('data-player-action', '');
  return page.locator('#arena');
}

test('a real key press is correlated with the model action and the first changed drawn pose', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard input is the measured device');
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    (window as LatencyWindow).__fightLatency = { active: false, label: '', expireMs: 2500 };
  });
  const arena = await ready(page);
  await optIn(page, true, 'browser|facing-1|jab');
  await page.waitForTimeout(100);
  const before = (await snapshot(page)).episodes.length;
  await page.keyboard.press('KeyJ');
  const episode = await waitForEpisode(page, before);
  await optIn(page, false, 'browser|facing-1|jab');

  expect(episode.source).toBe('keyboard');
  expect(episode.request).toBe('light');
  expect(episode.action).toBe('jab');
  expect(episode.condition).toBe('ready');
  expect(episode.outcome).toBe('visible');
  expect(episode.reason).toBeNull();
  // The first jab cel still draws the idle stance, so the reference stays the pre-input drawing.
  expect(episode.reference).toBe('boxer:0');
  expect(episode.drawn).not.toBe(episode.reference);
  expect(episode.sampledAt! >= episode.receivedAt).toBe(true);
  expect(episode.actionAt! >= episode.sampledAt!).toBe(true);
  expect(episode.visibleAt! >= episode.actionAt!).toBe(true);
  expect(episode.totalMs!).toBeGreaterThan(0);
  expect(episode.totalMs!).toBeLessThan(1000);
  expect(episode.queueMs! + episode.recognitionMs! + episode.drawMs!).toBeCloseTo(episode.totalMs!, 6);
  expect(Math.abs(episode.eventDeltaMs!)).toBeLessThan(1000);
  expect(await snapshot(page)).toMatchObject({ episodes: expect.arrayContaining([expect.objectContaining({ label: 'browser|facing-1|jab' })]) });

  // The documented full production backing store is not replaced by the diagnostic.
  const raster = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
    return { width: canvas.width, height: canvas.height, scale: canvas.dataset.renderScale };
  });
  expect(raster).toEqual({ width: 1600, height: 900, scale: '1' });
  await expect(arena).toBeVisible();
});

test('disabled opt-in records nothing and a keyboard repeat never creates a second sample', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard input is the measured device');
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    (window as LatencyWindow).__fightLatency = { active: false, label: '', expireMs: 2500 };
  });
  await ready(page);

  // The opt-in flag is off: an ordinary press produces no record at all.
  await optIn(page, false, 'browser|disabled');
  const quiet = (await snapshot(page)).episodes.length;
  await page.keyboard.press('KeyJ');
  await page.waitForTimeout(300);
  expect((await snapshot(page)).episodes.length).toBe(quiet);

  // One physical K hold plus a repeat event yields exactly one sample.
  await optIn(page, true, 'browser|repeat');
  await page.waitForTimeout(100);
  const before = (await snapshot(page)).episodes.length;
  await page.keyboard.down('KeyK');
  await page.waitForTimeout(120);
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK', key: 'k', repeat: true, bubbles: true })));
  await page.keyboard.up('KeyK');
  const episode = await waitForEpisode(page, before);
  await optIn(page, false, 'browser|repeat');
  expect(episode.request).toBe('heavy');
  expect(episode.action).toBe('heavy');
  expect(episode.outcome).toBe('visible');
  await page.waitForTimeout(200);
  expect((await snapshot(page)).episodes.length).toBe(before + 1);
});

test('real rapid presses attribute each action to the receipt that produced it', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard input is the measured device');
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    (window as LatencyWindow).__fightLatency = { active: false, label: '', expireMs: 2500 };
  });
  await ready(page);
  await optIn(page, true, 'browser|facing-1|heavy-then-light');
  await page.waitForTimeout(100);
  const before = (await snapshot(page)).episodes.length;
  await page.keyboard.down('KeyK');
  await page.waitForTimeout(30);
  await page.keyboard.up('KeyK');
  await page.keyboard.down('KeyJ');
  await page.waitForTimeout(30);
  await page.keyboard.up('KeyJ');
  // Both receipts resolve on their own: heavy plays out (or is replaced), the light jab follows.
  await expect.poll(async () => (await snapshot(page)).episodes.slice(before), { timeout: 15_000, intervals: [50, 100] })
    .toMatchObject([
      expect.objectContaining({ request: 'heavy' }),
      expect.objectContaining({ request: 'light' }),
    ]);
  await expect.poll(async () => (await snapshot(page)).episodes.slice(before).every(episode => episode.outcome !== 'pending'), { timeout: 15_000, intervals: [50, 100] })
    .toBe(true);
  const [heavy, light] = (await snapshot(page)).episodes.slice(before);
  await optIn(page, false, 'browser|facing-1|heavy-then-light');

  // Exactly one episode per receipt, each with its own trace id and confirmation.
  expect(heavy.trace).not.toBeNull();
  expect(light.trace).not.toBeNull();
  expect(heavy.trace).not.toBe(light.trace);
  // The heavy press is never credited with the light action: it either played heavy or was replaced.
  if (heavy.outcome === 'visible') expect(heavy.action).toBe('heavy');
  else expect(heavy.outcome).toBe('replaced');
  // A light 30 ms into the heavy windup cannot chain and may honestly expire with the buffer;
  // when it does produce an action, that action belongs to the light receipt alone.
  if (light.outcome === 'visible') {
    expect(['jab', 'cross']).toContain(light.action);
    expect(light.totalMs!).toBeGreaterThan(0);
    expect(light.queueMs! + light.recognitionMs! + light.drawMs!).toBeCloseTo(light.totalMs!, 6);
  } else {
    expect(['no-action', 'replaced']).toContain(light.outcome);
    expect(light.action).toBeNull();
    expect(light.totalMs).toBeNull();
  }
  expect(await snapshot(page)).toMatchObject({ episodes: expect.arrayContaining([expect.objectContaining({ label: 'browser|facing-1|heavy-then-light' })]) });
  await page.waitForTimeout(250);
  expect((await snapshot(page)).episodes.length).toBe(before + 2);
});

test('a page without the diagnostic object stays on the ordinary production path', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'device-independent default contract');
  test.setTimeout(60_000);
  await page.goto(pageUrl);
  await expect(page.locator('#start')).toContainText('НАЧАТЬ БОЙ', { timeout: 30_000 });
  await expect(page.locator('#arena')).toHaveAttribute('data-loaded', 'true');
  expect(await page.evaluate(() => (window as LatencyWindow).__fightLatency === undefined)).toBe(true);
  const raster = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
    return { width: canvas.width, height: canvas.height, scale: canvas.dataset.renderScale };
  });
  expect(raster).toEqual({ width: 1600, height: 900, scale: '1' });
});
