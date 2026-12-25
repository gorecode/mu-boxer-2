import { expect, test } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';

/** The fixture lives in the dev server only. */
const fixture = harness.devUrl('/tests/fixtures/cutscene.html');

/**
 * Records how long the picture stays unpainted while a scene reports ready.
 * A swap onto decoded art resolves within a frame; art that is not there yet
 * stays unpainted for as long as it is missing.
 */
const trackBlankPicture = (page: import('@playwright/test').Page) =>
  page.addInitScript(() => {
    const browser = window as unknown as { __blankMs: number };
    browser.__blankMs = 0;
    let since = 0;
    const sample = (now: number) => {
      const art = document.querySelector<HTMLImageElement>('#art');
      const scene = document.querySelector('#game-scene');
      const painted = !!art && art.complete && art.naturalWidth > 0;
      if (art && scene?.getAttribute('data-load') === 'ready' && !painted) {
        if (since === 0) since = now;
        browser.__blankMs = Math.max(browser.__blankMs, now - since);
      } else since = 0;
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });

const blankMs = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as { __blankMs: number }).__blankMs);

test('a cutscene starts on its opening frame, holds for late art and never paints a blank picture', async ({ page }) => {
  test.setTimeout(90_000);
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  // The second cue of the intro needs this illustration; the first one does not.
  await page.route('**/art/intro-arrest.webp', async (route) => {
    await held;
    await route.continue();
  });
  await trackBlankPicture(page);
  await page.goto(fixture);
  await page.locator('#new-game').click();
  const body = page.locator('body');
  const scene = page.locator('#game-scene');
  const art = page.locator('#art');
  await expect(body).toHaveAttribute('data-screen', 'intro');
  // Ready on the opening frame while the rest of the scene is still held back.
  await expect(body).toHaveAttribute('data-load', 'ready');
  await expect(scene).toHaveAttribute('data-cue', 'murder');
  await expect(art).toHaveAttribute('src', /intro-gym-v3\.webp$/);
  // The first cue plays out and then waits for the illustration of the second.
  await page.waitForTimeout(6_000);
  await expect(scene).toHaveAttribute('data-cue', 'murder');
  await expect(art).toHaveAttribute('src', /intro-gym-v3\.webp$/);
  expect(await blankMs(page)).toBeLessThan(250);
  release();
  await expect(scene).toHaveAttribute('data-cue', 'pistol');
  await expect(art).toHaveAttribute('src', /intro-arrest\.webp$/);
  await page.waitForTimeout(500);
  expect(await blankMs(page)).toBeLessThan(250);
});

test('a skipped launch leaves nothing behind and the next one starts on its own frame', async ({ page }) => {
  test.setTimeout(90_000);
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/art/intro-arrest.webp', async (route) => {
    await held;
    await route.continue();
  });
  await trackBlankPicture(page);
  await page.goto(fixture);
  await page.locator('#new-game').click();
  const body = page.locator('body');
  await expect(body).toHaveAttribute('data-screen', 'intro');
  await expect(body).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(body).toHaveAttribute('data-screen', 'cutscene');
  await expect(body).toHaveAttribute('data-stage', 'prologue');
  // The abandoned intro attempt finishes afterwards and must not touch the new screen.
  release();
  await page.waitForTimeout(1_500);
  await expect(body).toHaveAttribute('data-screen', 'cutscene');
  await expect(body).toHaveAttribute('data-stage', 'prologue');
  await expect(body).toHaveAttribute('data-load', 'ready');
  await expect(page.locator('#art')).toHaveAttribute('src', /intro-gym-v4\.webp$/);
  expect(await blankMs(page)).toBeLessThan(250);
});
