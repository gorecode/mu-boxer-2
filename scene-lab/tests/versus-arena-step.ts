import { expect, type Page } from '@playwright/test';

/**
 * Confirms the shipped-catalog post-lineup arena step. Tests that only need to
 * reach a live Versus match keep the highlighted default courtyard; fixture
 * hosts with one eligible arena never open the step.
 */
export async function confirmArenaStep(page: Page, options: { arena?: string; touch?: boolean } = {}): Promise<void> {
  const select = page.locator('#versus-select');
  await expect(select).toHaveAttribute('data-phase', 'arena');
  const id = options.arena ?? 'courtyard';
  if (id !== 'courtyard') {
    if (options.touch) await page.locator(`#arena-option-${id}`).tap();
    else await page.locator(`#arena-option-${id}`).click();
  }
  if (options.touch) await page.locator('#arena-start').tap();
  else await page.locator('#arena-start').click();
}

/** Opens the CPU opponent edit and applies one fighter card without a second confirm. */
export async function chooseCpuOpponent(page: Page, fighter: string, options: { touch?: boolean } = {}): Promise<void> {
  const activate = (selector: string) => options.touch ? page.locator(selector).tap() : page.locator(selector).click();
  await activate('#versus-edit-p2');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await activate(`#versus-card-${fighter}`);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'false');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
}
