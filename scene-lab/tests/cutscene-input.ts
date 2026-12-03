import type { Page } from '@playwright/test';

/**
 * Skips the current intro with the game's hold gesture: one full Space
 * press → hold → release. Pages running the fake clock have frozen timers, so
 * the hold advances the fake time; real-clock pages hold in wall time and are
 * never touched with page.clock, whose calls would install a fake clock.
 */
export async function skipIntro(page: Page): Promise<void> {
  await page.locator('#game-scene').waitFor({ state: 'attached' });
  // A user taps the picture before holding; this also leaves any just-clicked
  // control, whose key the scene gesture must not steal.
  await page.locator('#stage').focus();
  const fakeClock = (await Promise.race([
    page.evaluate(() => new Promise<string>((resolve) => { setTimeout(() => resolve('run'), 30); })),
    page.waitForTimeout(150).then(() => 'frozen'),
  ])) === 'frozen';
  await page.keyboard.down('Space');
  if (fakeClock) {
    await page.clock.runFor(850);
  } else {
    await page.waitForTimeout(870);
  }
  await page.keyboard.up('Space');
  if (fakeClock) {
    await page.clock.runFor(80);
  } else {
    await page.waitForTimeout(40);
  }
}
