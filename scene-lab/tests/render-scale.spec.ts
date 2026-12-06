import { expect, test, type Page } from '@playwright/test';

interface Raster { width: number; height: number; cssWidth: number; cssHeight: number; scale: string }
interface Snapshot { phase: string; x: string; y: string; workerX: string; action: string; contacts: string; combo: string; buffered: string; comboQueue: string; block: string; workerHp: string }

const raster = (page: Page): Promise<Raster> => page.evaluate(() => {
  const c = document.querySelector<HTMLCanvasElement>('#arena')!;
  return { width: c.width, height: c.height, cssWidth: c.clientWidth, cssHeight: c.clientHeight, scale: c.dataset.renderScale ?? '' };
});
const snapshot = (page: Page): Promise<Snapshot> => page.evaluate(() => {
  const d = document.querySelector<HTMLElement>('#arena')!.dataset;
  return {
    phase: d.phase ?? '', x: d.playerX ?? '', y: d.playerY ?? '', workerX: d.workerX ?? '',
    action: d.playerAction ?? '', contacts: d.playerContacts ?? '', combo: d.combo ?? '',
    buffered: d.buffered ?? '', comboQueue: d.comboQueue ?? '', block: d.playerBlock ?? '',
    workerHp: document.querySelector('#worker-hp')?.textContent ?? '',
  };
});

async function load(page: Page, query: string): Promise<void> {
  await page.clock.install({ time: new Date('2026-11-30T09:00:00Z') });
  await page.goto(`./fight.html${query}`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-11-30T10:00:00Z'));
}

async function scriptedRun(page: Page, query: string): Promise<{ mode: Raster; frames: Snapshot[] }> {
  await load(page, query);
  const mode = await raster(page);
  await page.locator('#training-mode').check();
  await page.locator('#start').click();
  // The freeze/step harness is only active in the fighting phase; after it freezes, every model tick
  // comes from an explicit training-step click, so both runs walk exactly the same state lattice.
  // Keys are dispatched synchronously in the page; the real keyboard path stays covered by the
  // opted-in specs themselves. The absolute fight clock is not compared: the number of pre-freeze
  // rAF frames varies by about one tick between page loads, the frozen lattice does not.
  await page.clock.runFor(1700);
  await page.locator('#training-freeze').click();
  const tap = (code: string): Promise<void> => page.evaluate((code) => {
    const arena = document.querySelector<HTMLElement>('#arena')!;
    arena.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
    arena.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
  }, code);
  const down = (code: string): Promise<void> => page.evaluate((code) => {
    document.querySelector<HTMLElement>('#arena')!.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
  }, code);
  const up = (code: string): Promise<void> => page.evaluate((code) => {
    document.querySelector<HTMLElement>('#arena')!.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
  }, code);
  const steps = (count: number): Promise<void> => page.evaluate((count) => {
    const button = document.getElementById('training-step')!;
    for (let i = 0; i < count; i++) button.click();
  }, count);
  const frames: Snapshot[] = [];
  await steps(16); // settle exactly at a known tick after the freeze
  await down('KeyD'); await steps(200); await up('KeyD'); // walk into range
  await tap('KeyJ'); await steps(14);
  frames.push(await snapshot(page));
  await steps(100);
  frames.push(await snapshot(page));
  await tap('KeyJ'); await steps(4); await tap('KeyK'); await steps(100);
  frames.push(await snapshot(page));
  await tap('KeyN'); await steps(16);
  frames.push(await snapshot(page));
  await steps(80); // let the kick recovery finish so the held guard reads as high
  await down('KeyL'); await steps(8);
  frames.push(await snapshot(page));
  await up('KeyL');
  await tap('KeyR');
  await page.clock.runFor(1700); // through the second countdown
  await page.locator('#training-freeze').click();
  await steps(20);
  frames.push(await snapshot(page));
  return { mode, frames };
}

test('the fight page keeps the full backing store unless a test opts in', async ({ page }) => {
  await load(page, '');
  const full = await raster(page);
  expect(full.scale, 'the ordinary URL must expose the full raster, not a reduced one').toBe('1');
  expect(full.width).toBe(1600); expect(full.height).toBe(900);
  await load(page, '?renderScale=0.25');
  const reduced = await raster(page);
  expect(reduced.scale).toBe('0.25');
  expect(reduced.width).toBe(400); expect(reduced.height).toBe(225);
  // Only the backing store shrinks: the CSS layout and the pointer surface stay identical.
  expect(reduced.cssWidth, 'CSS width of the arena is unchanged').toBe(full.cssWidth);
  expect(reduced.cssHeight, 'CSS height of the arena is unchanged').toBe(full.cssHeight);
  // An unsupported value falls back to the full raster and says so, so a test asking for 0.25 fails loudly.
  await load(page, '?renderScale=0.5');
  expect(await raster(page)).toEqual(full);
});

test('the reduced raster drives the same deterministic simulation as the full one', async ({ page }) => {
  const full = await scriptedRun(page, '');
  expect(full.mode.scale).toBe('1');
  expect(full.frames[0]!.action, 'the scripted jab is recognized').toBe('jab');
  // The scripted jab and its queued tail land 9 + 10 + 18: in the real-fight flow
  // the follow-up cross connects at its full damage and the heavy as a linked hit.
  expect(full.frames[2]!.workerHp, 'the scripted combo lands damage').toBe('203 / 240');
  expect(full.frames[3]!.action, 'the scripted kick is recognized').toBe('leadKick');
  expect(Number.parseInt(full.frames[3]!.workerHp), 'the scripted kick lands damage').toBeLessThan(Number.parseInt(full.frames[2]!.workerHp));
  expect(full.frames[4]!.block, 'the scripted held guard is high').toBe('high');
  expect(full.frames[5]!.phase, 'the restart ends in a fresh fight').toBe('fighting');
  expect(full.frames[5]!.workerHp).toBe('240 / 240');
  const reduced = await scriptedRun(page, '?renderScale=0.25');
  expect(reduced.mode.scale).toBe('0.25');
  // Same clock, same input, same steps → same commands, contacts, HP, positions, phases and outcome.
  expect(reduced.frames).toEqual(full.frames);
});
