import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * Reproducible acceptance frames for the DEV combat-camera switch. Gated so it
 * never runs with the normal browser suite:
 *
 *   npm run build
 *   CAPTURE_COMBAT_CAMERA=1 npx playwright test tests/combat-camera-capture.spec.ts --project=desktop
 *
 * `CAPTURE_OUT` picks the output folder (default: test-results/combat-camera-capture).
 * The same spec also runs against `origin/main` to produce the before frames;
 * without the camera control it captures the untouched DEV tab.
 */
const enabled = process.env.CAPTURE_COMBAT_CAMERA === '1';
const outDir = path.resolve(process.cwd(), process.env.CAPTURE_OUT ?? path.join('test-results', 'combat-camera-capture'));

test.skip(!enabled, 'set CAPTURE_COMBAT_CAMERA=1 to write camera captures');

const sizes = [
  [320, 568],
  [390, 844],
  [844, 390],
  [768, 1024],
  [1366, 768],
  [1920, 1080],
] as const;

const settings = (locale: 'ru' | 'en', camera: boolean) => JSON.stringify({
  version: 1,
  locale,
  soundEnabled: true,
  dev: { showHitboxes: false, combatCameraEnabled: camera },
});

async function seed(page: Page, locale: 'ru' | 'en', camera = true): Promise<void> {
  await page.addInitScript((payload) => localStorage.setItem('mu-boxer.settings', payload), settings(locale, camera));
}

async function openDev(page: Page): Promise<void> {
  await page.locator('#settings').click();
  await expect(page.locator('#settings-panel-game')).toBeVisible();
  await page.locator('#settings-tab-dev').click();
  await expect(page.locator('#settings-panel-dev')).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.waitForTimeout(100);
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(outDir, `${name}.jpg`), type: 'jpeg', quality: 82 });
}

test('capture the DEV settings tab at the acceptance sizes and languages', async ({ page, context }, info) => {
  test.skip(info.project.name === 'mobile', 'viewport is set explicitly');
  test.setTimeout(180_000);
  mkdirSync(outDir, { recursive: true });
  const camera = page.locator('#settings-camera');

  for (const [width, height] of sizes) {
    await seed(page, 'ru');
    await page.setViewportSize({ width, height });
    await page.goto(`${harness.previewBase}/game.html`);
    await page.locator('#skip-intro').click();
    await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
    await openDev(page);
    await shot(page, `dev-ru-${width}x${height}`);
    if (await camera.count()) {
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await expect(camera).toBeFocused();
      await expect(camera).toBeInViewport();
      await shot(page, `dev-camera-selected-ru-${width}x${height}`);
    }
  }

  for (const [width, height] of [[390, 844], [1920, 1080]] as const) {
    const english = await context.newPage();
    await seed(english, 'en');
    await english.setViewportSize({ width, height });
    await english.goto(`${harness.previewBase}/game.html`);
    await english.locator('#skip-intro').click();
    await expect(english.locator('body')).toHaveAttribute('data-screen', 'menu');
    await openDev(english);
    await shot(english, `dev-en-${width}x${height}`);
    if (await english.locator('#settings-camera').count()) {
      await english.keyboard.press('Tab');
      await english.keyboard.press('Tab');
      await expect(english.locator('#settings-camera')).toBeFocused();
      await shot(english, `dev-camera-selected-en-${width}x${height}`);
    }
    await english.close();
  }
});

test('capture the same quiet fight state with the stored camera off and on', async ({ page, context }, info) => {
  test.skip(info.project.name === 'mobile', 'viewport is set explicitly');
  test.setTimeout(180_000);
  mkdirSync(outDir, { recursive: true });

  const record: Record<string, unknown> = {};
  for (const [width, height] of [[1366, 768], [390, 844]] as const) {
    const run = async (camera: boolean): Promise<Record<string, string>> => {
      const target = camera ? page : await context.newPage();
      await seed(target, 'ru', camera);
      await target.setViewportSize({ width, height });
      await target.clock.install({ time: new Date('2026-12-02T09:00:00Z') });
      await target.goto(`${harness.previewBase}/fight.html`);
      await expect(target.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
      await target.clock.pauseAt(new Date('2026-12-02T10:00:00Z'));
      await target.locator('#start').click();
      await target.clock.runFor(1800);
      await expect(target.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
      // Restart from a clean tick so both camera modes capture the identical model time.
      await target.keyboard.press('r');
      await target.clock.runFor(1800);
      await expect(target.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
      await target.clock.runFor(300);
      const data = await target.locator('#arena').evaluate((arena: HTMLCanvasElement) => ({ ...arena.dataset }));
      await target.locator('.arena-shell').screenshot({ path: path.join(outDir, `fight-${width}x${height}-camera-${camera ? 'on' : 'off'}.jpg`), type: 'jpeg', quality: 82 });
      if (!camera) await target.close();
      return data as Record<string, string>;
    };
    const off = await run(false);
    const on = await run(true);
    const model = ['phase', 'playerX', 'playerY', 'workerX', 'workerY', 'playerHp', 'workerHp', 'playerAction', 'workerAction'];
    for (const key of model) expect(on[key], `${width}x${height} ${key} differs between camera on and off`).toBe(off[key]);
    // The two pages may take one fixed frame more or less while loading the same scenario.
    expect(Math.abs(Number(on.time) - Number(off.time)), `${width}x${height} model time`).toBeLessThanOrEqual(0.05);
    expect(off.camera).toBe('off');
    expect(on.camera).toBe('on');
    record[`${width}x${height}`] = { off, on };
  }
  writeFileSync(path.join(outDir, 'camera-datasets.json'), `${JSON.stringify(record, null, 2)}\n`);
});
