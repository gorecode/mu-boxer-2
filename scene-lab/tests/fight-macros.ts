import { expect, type Page } from '@playwright/test';

/**
 * Standalone fight keeps the secondary macros inside the "ЕЩЁ ПРИЁМЫ"
 * disclosure; open it before clicking a macro that is not a primary action.
 * Hosts without the disclosure (the embedded game) already show the button.
 */
export async function revealMacro(page: Page, selector: string): Promise<void> {
  const target = page.locator(selector);
  if (await target.isVisible()) return;
  const summary = page.locator('.extra-moves summary');
  if (await summary.count() === 0) return;
  await summary.click();
  await expect(target).toBeVisible();
}
