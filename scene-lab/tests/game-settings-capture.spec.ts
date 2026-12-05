import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * Reproducible acceptance frames for the settings screen. Gated so it never
 * runs with the normal browser suite:
 *
 *   npm run build
 *   CAPTURE_GAME_SETTINGS=1 npx playwright test tests/game-settings-capture.spec.ts --project=desktop
 *
 * Output: `public/previews/game-settings/` with one JPEG per tab and viewport.
 */
const enabled = process.env.CAPTURE_GAME_SETTINGS === '1';
const outDir = path.resolve(process.cwd(), process.env.CAPTURE_OUT ?? path.join('public', 'previews', 'game-settings'));

test.skip(!enabled, 'set CAPTURE_GAME_SETTINGS=1 to write settings captures');

async function openSettings(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.goto(`${harness.previewBase}/game.html`);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#settings').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'settings');
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.waitForTimeout(100);
}

async function capture(page: Page, name: string, tab: 'game' | 'controls' | 'dev'): Promise<void> {
  await page.locator(`#settings-tab-${tab}`).click();
  await expect(page.locator(`#settings-panel-${tab}`)).toBeVisible();
  await page.screenshot({ path: path.join(outDir, `${name}.jpg`), type: 'jpeg', quality: 82 });
}

test('capture the settings tabs at the acceptance sizes', async ({ page }) => {
  test.setTimeout(120_000);
  mkdirSync(outDir, { recursive: true });

  await openSettings(page, 1600, 900);
  await capture(page, 'wide-game-ru', 'game');
  await capture(page, 'wide-controls-ru', 'controls');
  await capture(page, 'wide-dev-ru', 'dev');

  await openSettings(page, 390, 844);
  await capture(page, 'phone-390x844-game-ru', 'game');
  await capture(page, 'phone-390x844-controls-ru', 'controls');
  await capture(page, 'phone-390x844-dev-ru', 'dev');

  await openSettings(page, 844, 390);
  await capture(page, 'phone-844x390-game-ru', 'game');
  await capture(page, 'phone-844x390-controls-ru', 'controls');
  await capture(page, 'phone-844x390-dev-ru', 'dev');
});
