import { expect, test } from '@playwright/test';
import { harness } from '../browser-harness.ts';

test('editor profile survives a session restart, saved moments restore their own profile, undo follows the restored session', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-11-30T10:00:00Z') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('./fight.html'); await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-11-30T11:00:00Z'));
  await page.locator('#training-mode').check(); await page.locator('#start').click(); await page.clock.runFor(1800);
  await page.locator('#edit-phase').selectOption('0');
  const duration = page.locator('#edit-duration');
  await duration.fill('200'); await duration.press('Tab'); await expect(duration).toHaveValue('200');
  await page.locator('#training-save').click();
  await duration.fill('300'); await duration.press('Tab'); await expect(duration).toHaveValue('300');
  await page.locator('#pause').click(); await page.locator('#pause-restart').click(); await page.clock.runFor(1800);
  await page.locator('#edit-phase').selectOption('0'); await expect(duration).toHaveValue('300');
  await page.locator('#training-load').click(); await expect(duration).toHaveValue('200');
  await page.locator('#edit-undo').click(); await expect(duration).toHaveValue('200');
  await page.locator('#edit-undo').click(); await expect(duration).toHaveValue('80');
  await page.locator('#edit-redo').click(); await expect(duration).toHaveValue('200');
  await page.locator('#training-step').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  expect(errors).toEqual([]);
});

test('closing a standalone training host releases its UI listeners and a fresh host still fights', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-11-30T10:00:00Z') });
  await page.goto(harness.devUrl('/tests/fixtures/fight-host.html?page=1'));
  await expect(page.locator('#arena')).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', /countdown|fighting/);
  await page.clock.pauseAt(new Date('2026-11-30T11:00:00Z'));
  await page.locator('#training-mode').check(); await page.clock.runFor(1800);
  await page.locator('#training-freeze').click();
  const time = await page.locator('#arena').getAttribute('data-time');
  await page.locator('#host-close').click();
  await page.locator('#training-step').click(); await page.locator('#training-health').click();
  await page.locator('#edit-duration').fill('200'); await page.locator('#edit-duration').press('Tab');
  await page.clock.runFor(1000); await expect(page.locator('#arena')).toHaveAttribute('data-time', time!);
  await page.locator('#host-mount').click(); await expect(page.locator('#arena')).toHaveAttribute('data-phase', /countdown|fighting/);
  await page.clock.runFor(1800); await page.locator('#arena').focus(); await page.keyboard.press('j'); await page.clock.runFor(20);
  await expect(page.locator('#arena')).toHaveAttribute('data-player-action', 'jab');
  expect(errors).toEqual([]);
});
