import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * Acceptance frames for the PvP seat markers (#290). Gated so it never runs
 * with the normal browser suite:
 *
 *   npm run build
 *   CAPTURE_SEAT_MARKERS=1 npx playwright test tests/seat-markers-capture.spec.ts --project=desktop
 *
 * `CAPTURE_OUT` picks the output folder (default: test-results/seat-markers-capture).
 * The same spec runs against `origin/main` to produce the before frames; there
 * the arena simply has no plates.
 */
const enabled = process.env.CAPTURE_SEAT_MARKERS === '1';
const outDir = path.resolve(process.cwd(), process.env.CAPTURE_OUT ?? path.join('test-results', 'seat-markers-capture'));

test.skip(!enabled, 'set CAPTURE_SEAT_MARKERS=1 to write seat-marker captures');

const sizes = [
  [320, 568],
  [390, 844],
  [844, 390],
  [768, 1024],
  [1366, 768],
  [1920, 1080],
] as const;

const settings = (locale: 'ru' | 'en') => JSON.stringify({
  version: 1, locale, soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
});

async function seed(page: Page, locale: 'ru' | 'en'): Promise<void> {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings(locale));
}

/** Identical boxer lineup, frozen right after the countdown at the start poses. */
async function openFight(page: Page): Promise<void> {
  await page.clock.install({ time: new Date('2026-12-05T09:00:00Z') });
  await page.goto(`${harness.previewBase}/game.html`);
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });
  await page.clock.runFor(3600);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(outDir, `${name}.jpg`), type: 'jpeg', quality: 85 });
}

test('capture the versus fight with the seat plates at the acceptance sizes and languages', async ({ page, context }, info) => {
  test.skip(info.project.name === 'mobile', 'viewport is set explicitly');
  test.setTimeout(240_000);
  mkdirSync(outDir, { recursive: true });

  for (const [width, height] of sizes) {
    await seed(page, 'ru');
    await page.setViewportSize({ width, height });
    await openFight(page);
    await shot(page, `after/fight-${width}x${height}-ru`);
    // The same open page rotates to low landscape and back.
    if (width === 390) {
      await page.setViewportSize({ width: 844, height: 390 });
      await page.clock.runFor(120);
      await shot(page, `after/fight-rotated-844x390-ru`);
      await page.setViewportSize({ width, height });
      await page.clock.runFor(120);
    }
  }

  for (const [width, height] of [[1366, 768], [390, 844]] as const) {
    const english = await context.newPage();
    await seed(english, 'en');
    await english.setViewportSize({ width, height });
    await openFight(english);
    await shot(english, `after/fight-${width}x${height}-en`);
    await english.close();
  }

  // 200% page zoom: the plates stay readable and the HUD stays reachable.
  const zoomed = await context.newPage();
  await seed(zoomed, 'ru');
  await zoomed.setViewportSize({ width: 1366, height: 768 });
  await openFight(zoomed);
  await zoomed.evaluate(() => { document.documentElement.style.zoom = '2'; });
  await zoomed.clock.runFor(120);
  await shot(zoomed, 'after/fight-1366x768-ru-zoom200');
  await zoomed.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await zoomed.clock.runFor(120);
  await shot(zoomed, 'after/fight-1366x768-ru-zoom200-arena');
  await zoomed.close();

  // A realistic follow-camera frame with motion at the default settings.
  const camera = await context.newPage();
  await camera.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: true },
  })));
  await camera.setViewportSize({ width: 1366, height: 768 });
  await camera.clock.install({ time: new Date('2026-12-05T09:00:00Z') });
  await camera.goto(`${harness.previewBase}/game.html`);
  await camera.locator('#versus').click();
  await camera.locator('#versus-mode-two').click();
  await camera.locator('#versus-seat-p1').click();
  await camera.locator('#versus-seat-p2').click();
  await camera.locator('#versus-ready-p1').click();
  await camera.locator('#versus-ready-p2').click();
  await confirmArenaStep(camera);
  await expect(camera.locator('#arena')).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });
  await camera.clock.runFor(3600);
  await expect(camera.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await camera.keyboard.down('KeyD');
  await camera.keyboard.down('ArrowLeft');
  await camera.clock.runFor(700);
  await camera.keyboard.up('KeyD');
  await camera.keyboard.up('ArrowLeft');
  await camera.clock.runFor(200);
  await shot(camera, 'after/fight-1366x768-ru-camera-approach');
  await camera.close();
});
