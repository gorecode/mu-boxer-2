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

test('game fight keeps one fight audio context through pause, resume and live unmute', async ({ page }) => {
  test.setTimeout(120_000);
  await trackAudio(page);
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto('./game.html');
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  // Start muted so the opening cutscenes create no audio contexts of their own.
  await page.locator('#game-sound').click();
  await expect(page.locator('#game-sound')).toHaveAttribute('aria-pressed', 'false');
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
  await page.locator('#game-sound').click();
  await expect(page.locator('#game-sound')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => states(page)).toEqual(['running']);
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.keyboard.press('j');
  await page.clock.runFor(600);
  await expect.poll(() => sources(page)).toBeGreaterThan(0);

  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await expect.poll(() => states(page)).toEqual(['suspended']);
  await page.locator('#resume').click();
  await expect.poll(() => states(page)).toEqual(['running']);
  expect(await states(page)).toEqual(['running']);
});
