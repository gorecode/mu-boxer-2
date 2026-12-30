import type { Page } from '@playwright/test';

/** Repeat the same opening when testing a particular tell, contact or camera path. */
export async function pinRoundSeed(page: Page, seed = 0x60000000): Promise<void> {
  await page.addInitScript(value => { Math.random = () => value / 0x100000000; }, seed);
}
