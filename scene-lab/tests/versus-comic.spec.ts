import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

const origin = harness.previewBase;

async function openSelect(page: Page): Promise<void> {
  await page.goto(`${origin}/game.html?versusSelect=1&lang=ru`);
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-two').click();
}

test('the comic roster keeps both seats, a distinct ready state and a reachable exit', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await openSelect(page);
  await expect(page.locator('#versus-lang-ru')).toHaveCount(0);
  await expect(page.locator('#versus-lang-en')).toHaveCount(0);
  // The board is a full-bleed comic page: the lab `main` cap must never shrink it.
  const width = await page.locator('#versus-select').evaluate(element => element.getBoundingClientRect().width);
  expect(width).toBe(1366);
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click(); // pointer seat is p1
  await page.locator('#versus-seat-p2').click(); // pointer seat becomes p2
  await page.locator('#versus-card-worker').click();
  const titleSize = await page.locator('.versus-select-title').evaluate(element => parseFloat(getComputedStyle(element).fontSize));
  expect(titleSize).toBeGreaterThanOrEqual(32);
  for (const [seat, character] of [['p1', 'boxer'], ['p2', 'worker']]) {
    const art = page.locator(`.versus-select-portrait-${seat} img`);
    await expect(art).toHaveAttribute('src', new RegExp(`/fight/${character}-0\\.webp$`));
    const composition = await art.evaluate(img => {
      const image = img.getBoundingClientRect();
      const panel = img.closest('.versus-select-portrait')!.getBoundingClientRect();
      const artArea = img.closest('.versus-select-art')!.getBoundingClientRect();
      return { relativeHeight: image.height / artArea.height, relativeWidth: image.width / panel.width };
    });
    expect(composition.relativeHeight, `${seat} portrait fills its panel art`).toBeGreaterThan(1.4);
    expect(composition.relativeWidth, `${seat} portrait bleeds across its panel`).toBeGreaterThan(1.1);
  }
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await expect(page.locator('.versus-select-seat-p1')).toHaveAttribute('data-status', 'ready');
  await expect(page.locator('#versus-seat-p1 .versus-select-source')).toHaveText('Клавиатура 1');
  await expect(page.locator('#versus-seat-p2 .versus-select-source')).toHaveText('Клавиатура 2');
  await page.locator('#versus-edit-p2').click();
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
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });
  await expect(page.locator('#versus-score')).toHaveAttribute('data-p1', '0');
  await expect(page.locator('.versus-pips-p1 i[data-won="true"]')).toHaveCount(0);
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  const before = await page.locator('#timer').textContent();
  await page.locator('#pause').click();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#versus-pause-devices [data-seat="p1"]')).toHaveAttribute('data-connected', 'true');
  await expect(page.locator('#versus-pause-devices [data-seat="p2"]')).toHaveText('P2 · Клавиатура 2');
  const menuBorder = await page.locator('#pause-card').evaluate(element => getComputedStyle(element).borderTopWidth);
  expect(menuBorder).toBe('0px');
  await page.waitForTimeout(1200);
  await expect(page.locator('#timer')).toHaveText(before ?? '');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  // Continue is the board's amber primary; guard the specificity against the list rule.
  const resumeColor = await page.locator('#resume').evaluate(element => getComputedStyle(element).backgroundColor);
  expect(resumeColor).toBe('rgb(228, 166, 76)');

  await page.setViewportSize({ width: 844, height: 390 });
  await page.locator('#versus-settings-toggle').click();
  await expect(page.locator('#settings-sound')).toBeVisible();
  const settingsBack = await page.locator('#settings-back').boundingBox();
  expect(settingsBack!.height).toBeGreaterThanOrEqual(44);
  expect(settingsBack!.y + settingsBack!.height).toBeLessThanOrEqual(390);
  await page.locator('#settings-sound').click();
  await page.locator('#settings-back').click();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('#versus-score')).toHaveAttribute('data-p1', '0');
  await page.setViewportSize({ width: 320, height: 568 });
  await page.locator('#pause-guide').click();
  for (const selector of ['#versus-guide-p1', '#versus-guide-p2', '#versus-guide-back']) {
    const reachable = await page.locator(selector).evaluate(element => {
      const box = element.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight &&
        element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    });
    expect(reachable, selector).toBe(true);
  }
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

test('the result board keeps rematch, reselect and menu reachable at low landscape', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto(`${origin}/game.html?renderScale=0.25`);
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });
  // Real match: two round wins with light punches open the actual result board.
  for (let burst = 0; burst < 80; burst += 1) {
    if (await page.evaluate(() => !document.querySelector<HTMLDivElement>("#versus-result")?.hidden)) break;
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(600);
    await page.keyboard.up('KeyD');
    for (let jab = 0; jab < 8; jab += 1) {
      if (await page.evaluate(() => !document.querySelector<HTMLDivElement>("#versus-result")?.hidden)) break;
      if ((await page.locator('#arena').getAttribute('data-phase')) !== 'fighting') break;
      await page.keyboard.down('KeyJ');
      await page.waitForTimeout(70);
      await page.keyboard.up('KeyJ');
      await page.waitForTimeout(120);
    }
  }
  await expect(page.locator('#versus-result')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('#finish-fade')).toBeHidden();
  await expect(page.locator('#ko-callout')).toBeHidden();
  for (const selector of ['#versus-rematch', '#versus-reselect', '#versus-result-quit']) {
    const box = await page.locator(selector).boundingBox();
    expect(box, selector).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(390);
    const hit = await page.locator(selector).evaluate(element => {
      const rect = element.getBoundingClientRect();
      const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return element.contains(top);
    });
    expect(hit, selector).toBe(true);
  }
});
