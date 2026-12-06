import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { scenes } from '../src/scenes.ts';
import { skipIntro } from './cutscene-input.ts';

/**
 * Acceptance frames for the story pause settings entry (#309). Gated so it
 * never runs with the normal browser suite:
 *
 *   npm run build
 *   CAPTURE_STORY_PAUSE_SETTINGS=1 CAPTURE_OUT=<docs/design dir> \
 *     npx playwright test tests/story-pause-settings-capture.spec.ts --project=desktop --grep <test title>
 *
 * The pause-card frames also run against `origin/main` (grep «pause card»):
 * there the card has no settings entry, which the before directory records.
 */
const enabled = process.env.CAPTURE_STORY_PAUSE_SETTINGS === '1';
const outDir = path.resolve(process.cwd(), process.env.CAPTURE_OUT ?? path.join('test-results', 'story-pause-settings-capture'));
const duration = (id: string) => scenes.find(scene => scene.id === id)!.duration;

test.skip(!enabled, 'set CAPTURE_STORY_PAUSE_SETTINGS=1 to write story pause settings captures');

interface Row {
  name: string;
  viewport: string;
  locale: string;
  state: string;
  pausePhase: string | null;
  storedDifficulty: string | null;
  settingsVisible: boolean;
  backInsideViewport: boolean;
}

const rows: Row[] = [];

async function reachFight(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1,
    locale: 'ru',
    soundEnabled: true,
    difficulty: 'warmup',
    dev: { showHitboxes: false, combatCameraEnabled: true },
  })));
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
  await expect(arena).toHaveAttribute('data-difficulty', 'warmup');
  await page.clock.runFor(2000);
}

async function storedDifficulty(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    try {
      return JSON.parse(localStorage.getItem('mu-boxer.settings')!)?.difficulty ?? null;
    } catch {
      return null;
    }
  });
}

async function settle(page: Page): Promise<void> {
  await page.evaluate(async () => { await document.fonts.ready; });
  await page.waitForTimeout(120);
}

/** Records the pause card (works on main too: no settings entry there). */
async function recordPauseCard(page: Page, name: string, viewport: string): Promise<void> {
  const arena = page.locator('#arena');
  await page.keyboard.press('Escape');
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  await settle(page);
  await page.screenshot({ path: path.join(outDir, `${name}.jpg`), type: 'jpeg', quality: 85 });
  rows.push({
    name,
    viewport,
    locale: 'ru',
    state: 'story pause card',
    pausePhase: await arena.getAttribute('data-phase'),
    storedDifficulty: await storedDifficulty(page),
    settingsVisible: await page.locator('#settings-screen').isVisible().catch(() => false),
    backInsideViewport: true,
  });
}

async function recordSettings(page: Page, name: string, viewport: string, locale: string, state: string): Promise<void> {
  await settle(page);
  await page.screenshot({ path: path.join(outDir, `${name}.jpg`), type: 'jpeg', quality: 85 });
  const back = await page.locator('#settings-back').boundingBox();
  const viewHeight = await page.evaluate(() => innerHeight);
  rows.push({
    name,
    viewport,
    locale,
    state,
    pausePhase: await page.locator('#arena').getAttribute('data-phase'),
    storedDifficulty: await storedDifficulty(page),
    settingsVisible: await page.locator('#settings-screen').isVisible(),
    backInsideViewport: !!back && back.y >= 0 && back.y + back.height <= viewHeight + 1,
  });
}

test('capture the story pause card at the acceptance sizes', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'viewport is set explicitly');
  test.setTimeout(240_000);
  mkdirSync(outDir, { recursive: true });

  await page.setViewportSize({ width: 1366, height: 768 });
  await reachFight(page);
  await recordPauseCard(page, 'pause-card-1366x768-ru', '1366x768');
  writeManifest();
});

test('capture the story pause settings panel and the return to the same fight', async ({ page }) => {
  test.skip(process.env.CAPTURE_STORY_PAUSE_SETTINGS !== '1', 'gated with the file');
  test.setTimeout(240_000);
  mkdirSync(outDir, { recursive: true });

  await page.setViewportSize({ width: 1366, height: 768 });
  await reachFight(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await page.locator('#fight-settings-toggle').click();
  await expect(page.locator('#settings-screen')).toBeVisible();
  await recordSettings(page, 'settings-open-1366x768-ru', '1366x768', 'ru', 'settings open over the paused fight');

  await page.locator('#settings-difficulty-street').click();
  await expect(page.locator('#settings-difficulty-street')).toHaveAttribute('aria-pressed', 'true');
  await recordSettings(page, 'settings-street-1366x768-ru', '1366x768', 'ru', '«Улица» picked, live fight untouched');

  await page.locator('#settings-back').click();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#resume')).toBeFocused();
  await settle(page);
  await page.screenshot({ path: path.join(outDir, 'pause-after-back-1366x768-ru.jpg'), type: 'jpeg', quality: 85 });
  rows.push({
    name: 'pause-after-back-1366x768-ru',
    viewport: '1366x768',
    locale: 'ru',
    state: 'back on the pause card, focus on resume',
    pausePhase: await page.locator('#arena').getAttribute('data-phase'),
    storedDifficulty: await storedDifficulty(page),
    settingsVisible: false,
    backInsideViewport: true,
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#fight-settings-toggle').click();
  await expect(page.locator('#settings-screen')).toBeVisible();
  await recordSettings(page, 'settings-390x844-ru', '390x844', 'ru', 'phone portrait, panel scrolls, exit visible');

  // Rotating an already open panel keeps the exit reachable.
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator('#settings-screen')).toBeVisible();
  await recordSettings(page, 'settings-844x390-ru', '844x390', 'ru', 'phone landscape after rotating the open panel');

  await page.locator('#settings-lang-en').click();
  await expect(page.locator('#settings-back')).toHaveText(/back to pause/i);
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(page.locator('#settings-screen')).toBeVisible();
  await recordSettings(page, 'settings-1366x768-en', '1366x768', 'en', 'English panel over the same paused fight');
  writeManifest();
});

function writeManifest(): void {
  writeFileSync(path.join(outDir, 'verification.json'), `${JSON.stringify({
    issue: 309,
    label: process.env.CAPTURE_LABEL ?? 'unlabeled',
    rows,
  }, null, 2)}\n`);
}
