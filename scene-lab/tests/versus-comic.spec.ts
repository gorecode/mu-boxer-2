import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

const origin = harness.previewBase;

async function openSelect(page: Page): Promise<void> {
  await page.goto(`${origin}/game.html?versusSelect=1&lang=ru`);
  await expect(page.locator('#versus-select')).toBeVisible();
}

test('the comic roster keeps both seats, a distinct ready state and a reachable exit', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await openSelect(page);
  await expect(page.locator('#versus-lang-ru')).toHaveCount(0);
  await expect(page.locator('#versus-lang-en')).toHaveCount(0);
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await expect(page.locator('.versus-select-seat-p1')).toHaveAttribute('data-status', 'choosing');
  await expect(page.locator('#versus-seat-p1 .versus-select-source')).toHaveText('Клавиатура 1');
  await expect(page.locator('#versus-seat-p2 .versus-select-source')).toHaveText('Клавиатура 2');
  await page.locator('#versus-card-boxer').click();
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p1', 'cursor');
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p2', 'cursor');
  await page.locator('#versus-ready-p1').click();
  await expect(page.locator('#versus-ready-p1')).toHaveText(/Готов/);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  const pressed = await page.locator('#versus-seat-p1').evaluate(element => getComputedStyle(element).backgroundColor);
  const ready = await page.locator('#versus-ready-p2').evaluate(element => getComputedStyle(element).backgroundColor);
  expect(pressed).not.toBe(ready);

  await page.setViewportSize({ width: 844, height: 390 });
  for (const selector of ['#versus-exit', '#versus-card-boxer', '#versus-ready-p2', '#versus-cancel-p1']) {
    const box = await page.locator(selector).boundingBox();
    expect(box, selector).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(390);
    const hit = await page.locator(selector).evaluate(element => {
      const rect = element.getBoundingClientRect();
      const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + Math.min(rect.height / 2, 20));
      return element.contains(top);
    });
    expect(hit, selector).toBe(true);
  }
});

test('pause keeps the round, opens the real settings store and scrolls the move list', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1182, height: 665 });
  await page.goto(`${origin}/game.html?renderScale=0.25`);
  await page.locator('#versus').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });
  await expect(page.locator('#versus-score')).toHaveAttribute('data-p1', '0');
  await expect(page.locator('.versus-pips-p1 i[data-won="true"]')).toHaveCount(0);
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  const before = await page.locator('#timer').textContent();
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.waitForTimeout(1200);
  await expect(page.locator('#timer')).toHaveText(before ?? '');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');

  await page.locator('#versus-settings-toggle').click();
  await expect(page.locator('#settings-sound')).toBeVisible();
  await page.locator('#settings-sound').click();
  await page.locator('#settings-back').click();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('#versus-score')).toHaveAttribute('data-p1', '0');

  await page.locator('#pause-guide').click();
  await expect(page.locator('#versus-guide-name')).toBeVisible();
  await expect(page.locator('#versus-guide-back')).toBeVisible();
  const scroll = await page.locator('#versus-guide-list').evaluate(element => element.scrollHeight > element.clientHeight);
  expect(scroll).toBe(true);
  await page.locator('#versus-guide-back').click();
  await expect(page.locator('#resume')).toBeVisible();
  await page.locator('#versus-devices-toggle').click();
  await expect(page.locator('#versus-device-lines')).toContainText('Клавиатура 1');
  await expect(page.locator('#versus-device-lines')).toContainText('Клавиатура 2');
  await page.locator('#versus-devices-back').click();
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
});
