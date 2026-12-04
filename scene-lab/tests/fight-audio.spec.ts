import { expect, test, type Page } from '@playwright/test';
import { duration } from './gamepad-helpers.ts';
import { skipIntro } from './cutscene-input.ts';

type AudioProbe = Window & { audioContexts: AudioContext[]; audioSources: number };

/** Records fight audio contexts and the sources the fight sound creates. */
async function trackAudio(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const browser = window as unknown as AudioProbe;
    browser.audioContexts = [];
    browser.audioSources = 0;
    const Native = window.AudioContext;
    window.AudioContext = class extends Native {
      constructor() {
        super();
        browser.audioContexts.push(this);
      }
      createBufferSource(): AudioBufferSourceNode {
        browser.audioSources += 1;
        return super.createBufferSource();
      }
      createOscillator(): OscillatorNode {
        browser.audioSources += 1;
        return super.createOscillator();
      }
    };
  });
}

const states = (page: Page) =>
  page.evaluate(() => (window as unknown as AudioProbe).audioContexts.map(context => context.state));
const sources = (page: Page) => page.evaluate(() => (window as unknown as AudioProbe).audioSources);

test('standalone fight routes events to the sound, pauses, resumes and mutes without a tail', async ({ page }, info) => {
  test.setTimeout(60_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await trackAudio(page);
  await page.goto('./fight.html?renderScale=0.25');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');

  await page.locator('#sound').click();
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#start').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  // The start of the round and the first strikes are real fight events and reach the audio graph.
  for (let i = 0; i < 3; i++) await page.keyboard.press('j');
  await expect.poll(() => sources(page)).toBeGreaterThan(0);
  expect(await states(page)).toEqual(['running']);

  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await expect.poll(() => states(page)).toEqual(['suspended']);
  const pausedSources = await sources(page);
  await page.keyboard.press('j');
  await page.waitForTimeout(200);
  expect(await sources(page)).toBe(pausedSources);

  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await expect.poll(() => states(page)).toEqual(['running']);
  await page.keyboard.press('j');
  await expect.poll(() => sources(page)).toBeGreaterThan(pausedSources);

  await page.locator('#sound').click();
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'false');
  const mutedSources = await sources(page);
  for (let i = 0; i < 4; i++) await page.keyboard.press('j');
  await page.waitForTimeout(400);
  expect(await sources(page)).toBe(mutedSources);

  await page.locator('#sound').click();
  await expect(page.locator('#sound')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('j');
  await expect.poll(() => sources(page)).toBeGreaterThan(mutedSources);
  // One context for the whole fight: muting and pausing never duplicate it.
  expect(await states(page)).toEqual(['running']);

  // Leaving the page pauses the fight and suspends the same context.
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await expect.poll(() => states(page)).toEqual(['suspended']);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('fight-audio-paused.png') });
  expect(errors).toEqual([]);
});

test('game fight keeps the muted Settings choice through pause and resume', async ({ page }) => {
  test.setTimeout(120_000);
  await trackAudio(page);
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto('./game.html');
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  // Start muted from Settings so the opening cutscenes create no audio contexts of their own.
  await page.locator('#settings').click();
  await page.locator('#settings-sound').click();
  await expect(page.locator('#settings-sound')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#settings-back').click();
  await page.locator('#new-game').click();
  await skipIntro(page);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'prologue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('prologue') + 500);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'worker');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('worker') + 500);
  await expect(page.locator('#arena')).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  expect(await states(page)).toEqual([]);

  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('#game-sound')).toHaveCount(0);
  expect(await states(page)).toEqual([]);
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  expect(await states(page)).toEqual([]);
});

test('game fight starts and keeps pause and input when AudioContext is unavailable', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    (window as unknown as { __rejections: string[] }).__rejections = [];
    window.addEventListener('unhandledrejection', event => {
      (window as unknown as { __rejections: string[] }).__rejections.push(String(event.reason));
    });
    Object.defineProperty(window, 'AudioContext', { value: class { constructor() { throw new Error('Audio unavailable'); } } });
  });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto('./game.html');
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await page.locator('#new-game').click();
  await skipIntro(page);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'prologue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('prologue') + 500);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'worker');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('worker') + 500);
  await expect(page.locator('#arena')).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  // A refused audio device never becomes a graphics-load error or the recovery screen.
  await expect(page.locator('.game-fight-recovery')).toHaveCount(0);

  await page.keyboard.press('j');
  await page.clock.runFor(100);
  await expect(arena).not.toHaveAttribute('data-player-action', '');
  await page.keyboard.press('Escape');
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await page.clock.runFor(500);
  expect(Number(await arena.getAttribute('data-time'))).toBeGreaterThan(0);
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { __rejections: string[] }).__rejections)).toEqual([]);
});

test('standalone fight starts, retries and pauses when AudioContext throws', async ({ page }) => {
  test.setTimeout(60_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    (window as unknown as { __rejections: string[] }).__rejections = [];
    window.addEventListener('unhandledrejection', event => {
      (window as unknown as { __rejections: string[] }).__rejections.push(String(event.reason));
    });
    Object.defineProperty(window, 'AudioContext', { value: class { constructor() { throw new Error('Audio unavailable'); } } });
  });
  await page.goto('./fight.html?renderScale=0.25');
  const arena = page.locator('#arena');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#start').click();
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  // The art loader still owns its status line; a refused device is not a failed load.
  await expect(page.locator('#load-status')).toBeHidden();

  await page.keyboard.press('j');
  await expect.poll(async () => Number(await arena.getAttribute('data-time'))).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  await page.locator('#pause-restart').click();
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await page.keyboard.press('Escape');
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await expect(arena).toHaveAttribute('data-phase', 'fighting');

  expect(errors).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { __rejections: string[] }).__rejections)).toEqual([]);
});

test('a late synthesis failure on a fight event does not stop the standalone fight', async ({ page }) => {
  test.setTimeout(60_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const browser = window as unknown as { __synthFailures: number; __oscillators: number };
    browser.__synthFailures = 0;
    browser.__oscillators = 0;
    const Native = window.AudioContext;
    window.AudioContext = class extends Native {
      createOscillator(): OscillatorNode {
        if (browser.__synthFailures === 0) {
          browser.__synthFailures = 1;
          throw new Error('Synthesis failed');
        }
        browser.__oscillators += 1;
        return super.createOscillator();
      }
    };
  });
  await page.goto('./fight.html?renderScale=0.25');
  const arena = page.locator('#arena');
  await page.locator('#start').click();
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await expect.poll(async () => Number(await arena.getAttribute('data-time'))).toBeGreaterThan(.2);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __synthFailures: number }).__synthFailures)).toBe(1);

  // The failed opening voice is behind the fight: later events still reach the audio graph.
  for (let i = 0; i < 3; i++) await page.keyboard.press('j');
  await expect.poll(() => page.evaluate(() => (window as unknown as { __oscillators: number }).__oscillators)).toBeGreaterThan(0);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  expect(errors).toEqual([]);
});
