import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

const origin = harness.previewBase;

async function openMenu(page: Page): Promise<void> {
  await page.goto(`${origin}/game.html?renderScale=0.25`);
  await expect(page.locator('#versus')).toBeVisible();
}

test('the menu opens local versus, the pause guide follows the fighter, and quit returns there', async ({ page }) => {
  await openMenu(page);
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-worker');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });
  await expect(page.locator('.player-hud strong')).toContainText('P1');
  await expect(page.locator('.player-hud strong')).toContainText('Боксёр');
  await expect(page.locator('.worker-hud strong')).toContainText('P2');
  await expect(page.locator('.worker-hud strong')).toContainText('Рабочий');
  await expect(page.locator('#versus-score')).toHaveAttribute('data-p1', '0');
  await expect(page.locator('#versus-score')).toHaveAttribute('data-p2', '0');

  await page.keyboard.press('KeyA');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#pause-guide').click();
  await expect(page.locator('#versus-guide-list')).toBeVisible();
  await page.locator('#versus-guide-p1').click();
  await expect(page.locator('#versus-guide-list')).toContainText('ДЖЕБ');
  await page.locator('#versus-guide-p2').click();
  await expect(page.locator('#versus-guide-list')).toContainText('ТЫЧОК');
  await expect(page.locator('#versus-guide-list')).not.toContainText('ПЕРЕДНЯЯ НОГА');
  await expect(page.locator('#versus-guide-list')).toContainText('1');

  await page.locator('#versus-quit').click();
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#versus')).toBeFocused();
});
