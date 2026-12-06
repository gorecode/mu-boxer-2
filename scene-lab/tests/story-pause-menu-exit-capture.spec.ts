import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { scenes } from '../src/scenes.ts';
import { skipIntro } from './cutscene-input.ts';

/**
 * Acceptance frames for the story pause menu exit (#318). Gated so it never
 * runs with the normal browser suite:
 *
 *   npm run build
 *   CAPTURE_STORY_PAUSE_EXIT=1 CAPTURE_OUT=<docs/design dir> \
 *     npx playwright test tests/story-pause-menu-exit-capture.spec.ts --project=desktop
 *
 * The pause-card frames also run against `origin/main` (the `before` set):
 * there the card has no menu exit.
 */
const enabled = process.env.CAPTURE_STORY_PAUSE_EXIT === '1';
const outDir = path.resolve(process.cwd(), process.env.CAPTURE_OUT ?? path.join('test-results', 'story-pause-menu-exit-capture'));

test.skip(!enabled, 'set CAPTURE_STORY_PAUSE_EXIT=1 to write story pause menu exit captures');

interface Locale { locale: 'ru' | 'en' }

const duration = (id: string) => scenes.find(scene => scene.id === id)!.duration;

async function reachFight(page: Page): Promise<void> {
  await page.addInitScript(({ locale }: Locale) => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1,
    locale,
    soundEnabled: true,
    difficulty: 'warmup',
    dev: { showHitboxes: false, combatCameraEnabled: true },
  })), { locale: (process.env.CAPTURE_LOCALE as Locale['locale'] ?? 'ru') });
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(`${harness.previewBase}/game.html`);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#new-game').click();
  await skipIntro(page);
  const cutscene = page.locator('#game-scene');
  await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('prologue') + 500);
  await expect(cutscene).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('worker') + 500);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await page.clock.runFor(2000);
}

async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => { await document.fonts.ready; });
  await page.waitForTimeout(120);
}

async function pauseShot(page: Page, name: string): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('#pause-card')).toBeVisible();
  await settle(page);
  mkdirSync(outDir, { recursive: true });
  await page.screenshot({ path: path.join(outDir, `${name}.jpg`), quality: 90, type: 'jpeg' });
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
}

test('the story pause card frames with the menu exit', async ({ page }) => {
  test.setTimeout(180_000);

  await page.setViewportSize({ width: 1366, height: 768 });
  await reachFight(page);
  await pauseShot(page, `pause-1366x768-${process.env.CAPTURE_LOCALE ?? 'ru'}`);

  // Settings open over the pause: the exit hides with the rest of the card.
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await page.locator('#fight-settings-toggle').click();
  await expect(page.locator('#settings-screen')).toBeVisible();
  await settle(page);
  await page.screenshot({ path: path.join(outDir, `pause-settings-1366x768-${process.env.CAPTURE_LOCALE ?? 'ru'}.jpg`), quality: 90, type: 'jpeg' });
  await page.locator('#settings-back').click();
  await expect(page.locator('#pause-card')).toBeVisible();

  // Quit through the new exit lands on the menu with its first action focused.
  // The `before` set (origin/main) has no exit: the guard keeps those frames.
  if (await page.locator('#pause-quit').count()) {
    await page.locator('#pause-quit').click();
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
    await expect(page.locator('#new-game')).toBeFocused();
    await settle(page);
    await page.screenshot({ path: path.join(outDir, `menu-after-quit-1366x768-${process.env.CAPTURE_LOCALE ?? 'ru'}.jpg`), quality: 90, type: 'jpeg' });
  }

  // Compact portrait phone: the card stays inside the arena and scrolls.
  await reachFight(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(50);
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('#pause-card')).toBeVisible();
  await settle(page);
  await page.screenshot({ path: path.join(outDir, 'pause-390x844-ru.jpg'), quality: 90, type: 'jpeg' });
  if (await page.locator('#pause-quit').count()) {
    await page.locator('#pause-quit').scrollIntoViewIfNeeded();
    await page.clock.runFor(50);
    await page.screenshot({ path: path.join(outDir, 'pause-390x844-ru-scrolled.jpg'), quality: 90, type: 'jpeg' });
    await page.locator('#pause-quit').click();
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  }

  // Compact landscape phone.
  await reachFight(page);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.clock.runFor(50);
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await expect(page.locator('#pause-card')).toBeVisible();
  await settle(page);
  await page.screenshot({ path: path.join(outDir, 'pause-844x390-ru.jpg'), quality: 90, type: 'jpeg' });
});
