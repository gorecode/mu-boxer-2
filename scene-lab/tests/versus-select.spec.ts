import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), 'public/previews/versus-select');

async function openSelect(page: Page, lang: 'ru' | 'en' = 'ru'): Promise<void> {
  await page.goto(`${origin}/game.html?versusSelect=1&lang=${lang}`);
  await expect(page.locator('#versus-select')).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');
}

async function joinBoth(page: Page): Promise<void> {
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
}

test('keyboard and pointer choose the same fighter once, then leave', async ({ page }) => {
  await openSelect(page);
  await expect(page.locator('#versus-select h1')).toHaveText('ВЫБОР БОЙЦОВ');
  await joinBoth(page);
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p1', 'cursor');
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p2', 'cursor');

  await page.locator('#versus-seat-p1').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p1', 'cursor');
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p2', 'cursor');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p1', 'cursor');

  await page.locator('#versus-ready-p1').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await page.locator('#versus-seat-p1').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p1', 'cursor');

  await page.locator('#versus-cancel-p1').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');
  await page.locator('#versus-ready-p1').click();

  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click();
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p1', 'cursor');
  await page.locator('#versus-card-boxer').click();
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p2', 'cursor');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');

  await page.locator('#versus-ready-p2').focus();
  await page.keyboard.down('Enter');
  await page.waitForTimeout(250);
  await page.keyboard.up('Enter');
  await page.keyboard.press('Enter');
  await expect(page.locator('#versus-launch')).toHaveText('Состав: Боксёр против Боксёр');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-launch-id', '1');

  await page.locator('#versus-exit').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-exited', 'true');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-launch-id', '1');
});

test('english copy and the roster stay reachable across the acceptance viewports', async ({ page }) => {
  const sizes = [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 768, height: 1024 },
    { width: 1366, height: 768 },
    { width: 1920, height: 1080 },
  ];
  mkdirSync(shots, { recursive: true });
  for (const size of sizes) {
    await page.setViewportSize(size);
    await openSelect(page, size.width === 390 ? 'en' : 'ru');
    await joinBoth(page);
    await page.locator('#versus-ready-p1').click();
    await page.locator('#versus-ready-p2').click();
    await expect(page.locator('#versus-select')).toHaveAttribute('data-launch-id', '1');
    if (size.width === 390) await expect(page.locator('#versus-launch')).toHaveText('Lineup: Boxer versus Boxer');

    const helpSize = await page.locator('.versus-select-help').evaluate(element => parseFloat(getComputedStyle(element).fontSize));
    expect(helpSize).toBeGreaterThanOrEqual(16);
    const exit = page.locator('#versus-exit');
    await expect(exit).toBeVisible();
    const box = await exit.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(size.width + 1);
    expect(box!.y + box!.height).toBeLessThanOrEqual(size.height + 1);
    const hit = await exit.evaluate(element => {
      const rect = element.getBoundingClientRect();
      const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return element.contains(top);
    });
    expect(hit).toBe(true);
    await page.locator('#versus-card-boxer').scrollIntoViewIfNeeded();
    const visiblePortrait = await page.locator('#versus-card-boxer .versus-select-card-art').evaluate(element => {
      const rect = element.getBoundingClientRect();
      const top = Math.max(rect.top, 0);
      const bottom = Math.min(rect.bottom, window.innerHeight);
      return bottom - top;
    });
    expect(visiblePortrait).toBeGreaterThan(80);
    if (size.width === 390 || size.width === 844 || size.width === 1366) {
      await page.screenshot({
        path: path.join(shots, `both-ready-${size.width}x${size.height}-${size.width === 390 ? 'en' : 'ru'}.jpg`),
        type: 'jpeg',
        quality: 80,
      });
    }
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await openSelect(page, 'ru');
  await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
  const scaled = await page.locator('.versus-select-help').evaluate(element => parseFloat(getComputedStyle(element).fontSize));
  expect(scaled).toBeGreaterThanOrEqual(32);
  await expect(page.locator('#versus-exit')).toBeVisible();
  const exit = await page.locator('#versus-exit').boundingBox();
  expect(exit!.y + exit!.height).toBeLessThanOrEqual(844);
});
