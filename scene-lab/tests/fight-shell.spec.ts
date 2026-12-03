import { expect, test, type Page } from '@playwright/test';

/** Every id inside one mounted fight host; a second mount must not duplicate any of them. */
async function duplicateIds(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const ids = [...document.querySelectorAll('.fight-page [id]')].map(node => node.id);
    return ids.filter((id, index) => ids.indexOf(id) !== index);
  });
}

test('standalone fight mounts the shared shell with its editor, guide and result', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.goto('./fight.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await expect(page.locator('#training-panel')).toHaveCount(1);
  await expect(page.locator('.instructions')).toHaveCount(0);
  await expect(page.locator('.quick-keys')).toHaveCount(0);
  await expect(page.locator('footer')).toHaveCount(0);
  await expect(page.locator('#guide-card')).toHaveCount(1);
  await expect(page.locator('#result-card')).toHaveCount(1);
  await expect(page.locator('#pause-guide')).toHaveCount(1);
  await expect(page.locator('#fight-export')).toHaveCount(0);
  await expect(page.locator('#difficulty')).toHaveCount(1);
  expect(await duplicateIds(page)).toEqual([]);

  await page.clock.pauseAt(new Date('2026-11-20T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#pause-guide')).toBeVisible();
  await expect(page.locator('#pause-restart')).toBeVisible();
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  expect(errors).toEqual([]);
});

test('practice mounts the same shell without the fight-only sections and keeps its lesson card', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.goto('./practice.html');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 30_000 });
  await expect(page.locator('#practice-card')).toBeVisible();
  await expect(page.locator('#practice-lesson')).toHaveCount(1);
  await expect(page.locator('#practice-retry')).toHaveCount(0);
  await expect(page.locator('#practice-next')).toHaveCount(0);
  await expect(page.locator('#practice-timer')).toHaveCount(0);
  await expect(page.locator('#start')).toBeHidden();
  await expect(page.locator('#training-panel')).toHaveCount(0);
  await expect(page.locator('.instructions')).toHaveCount(0);
  await expect(page.locator('#guide-card')).toHaveCount(0);
  await expect(page.locator('#result-card')).toHaveCount(0);
  await expect(page.locator('#pause-guide')).toHaveCount(0);
  await expect(page.locator('#fight-export')).toHaveCount(0);
  await expect(page.locator('#difficulty')).toHaveCount(0);
  expect(await duplicateIds(page)).toEqual([]);

  await page.clock.pauseAt(new Date('2026-11-20T10:00:00Z'));
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#pause-guide')).toHaveCount(0);
  await expect(page.locator('#pause-restart')).toBeVisible();
  await expect(page.locator('#practice-pause-picker button')).toHaveCount(6);
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  expect(errors).toEqual([]);
});
