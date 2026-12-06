import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { scenes } from '../src/scenes.ts';
import { installPad, winWithPad } from './gamepad-helpers.ts';
import { skipIntro } from './cutscene-input.ts';

/**
 * Acceptance frames for the stub card menu exit (#354). Gated so it never
 * runs with the normal browser suite:
 *
 *   npm run build
 *   CAPTURE_STUB_MENU_EXIT=1 CAPTURE_OUT=<docs/design dir> \
 *     npx playwright test tests/stub-menu-exit-capture.spec.ts --project=desktop
 *
 * Run it twice, once per CAPTURE_LOCALE. The frames also run against
 * `origin/main` (the `before` set): there the stub card has no menu exit.
 */
const enabled = process.env.CAPTURE_STUB_MENU_EXIT === '1';
const locale = process.env.CAPTURE_LOCALE === 'en' ? 'en' : 'ru';
const outDir = path.resolve(process.cwd(), process.env.CAPTURE_OUT ?? path.join('test-results', 'stub-menu-exit-capture'));

test.skip(!enabled, 'set CAPTURE_STUB_MENU_EXIT=1 to write stub menu exit captures');

interface SettingsLocale { locale: 'ru' | 'en' }

async function reachStub(page: Page): Promise<void> {
  await page.addInitScript(({ locale }: SettingsLocale) => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1,
    locale,
    soundEnabled: true,
    difficulty: 'warmup',
    dev: { showHitboxes: false, combatCameraEnabled: true },
  })), { locale: locale as SettingsLocale['locale'] });
  await installPad(page);
  await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') });
  await page.goto(`${harness.previewBase}/game.html`);
  await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#new-game').click();
  await skipIntro(page);
  const cutscene = page.locator('#game-scene');
  const body = page.locator('body');
  await expect(cutscene).toHaveAttribute('data-scene', 'prologue');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(scenes.find(scene => scene.id === 'prologue')!.duration + 500);
  await expect(cutscene).toHaveAttribute('data-scene', 'worker');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(scenes.find(scene => scene.id === 'worker')!.duration + 500);  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await winWithPad(page);
  await page.clock.runFor(3000);
  await expect(arena).toHaveAttribute('data-phase', 'win');
  await expect(body).toHaveAttribute('data-result', 'win');
  await page.locator('#fight-continue').click();
  await expect(cutscene).toHaveAttribute('data-scene', 'precinct');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(scenes.find(scene => scene.id === 'precinct')!.duration + 500);
  await expect(body).toHaveAttribute('data-screen', 'stub');
  await expect(body).toHaveAttribute('data-stage', 'precinct');
}

async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => { await document.fonts.ready; });
  await page.waitForTimeout(120);
}

async function stubShot(page: Page, name: string): Promise<void> {
  await settle(page);
  mkdirSync(outDir, { recursive: true });
  await page.screenshot({ path: path.join(outDir, `${name}.jpg`), quality: 90, type: 'jpeg' });
}

test('the stub card frames with the menu exit', async ({ page }) => {
  test.setTimeout(300_000);

  await page.setViewportSize({ width: 1366, height: 768 });
  await reachStub(page);
  await stubShot(page, `stub-1366x768-${locale}`);
  // The exit lands on the menu with its first action focused; the `before`
  // set (origin/main) has no exit: the guard keeps those frames.
  if (await page.locator('#stub-back-to-menu').count()) {
    await page.locator('#stub-back-to-menu').click();
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
    await expect(page.locator('#new-game')).toBeFocused();
    await settle(page);
    await page.screenshot({ path: path.join(outDir, `menu-after-exit-1366x768-${locale}.jpg`), quality: 90, type: 'jpeg' });
  }

  // Compact portrait phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await reachStub(page);
  await stubShot(page, `stub-390x844-${locale}`);

  // Compact landscape phone.
  await page.setViewportSize({ width: 844, height: 390 });
  await reachStub(page);
  await stubShot(page, `stub-844x390-${locale}`);
});
