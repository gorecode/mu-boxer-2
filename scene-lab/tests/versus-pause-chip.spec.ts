import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * Issue #355: the versus pause chip owns the fourth HUD column. The P2 plate
 * and HP bar stay clear of it at the issue viewports in both locales and for
 * identical and mixed lineups, the chip keeps its 44×44 touch target, and a
 * real click really opens the pause and Continue returns to the fight.
 * The emulated viewport matrix covers the geometry, so the mobile project
 * repeats nothing.
 */
const origin = harness.previewBase;

const desktopOnly = (info: { project: { name: string } }): void => {
  test.skip(info.project.name === 'mobile', 'emulated viewport matrix');
};

interface Rect { x: number; y: number; width: number; height: number }

const settings = (locale: 'ru' | 'en'): string => JSON.stringify({
  version: 1, locale, soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
});

/** One versus launch with an explicit per-seat character, frozen fake clock. */
async function openLineup(page: Page, locale: 'ru' | 'en', p1: string, p2: string): Promise<void> {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings(locale));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install({ time: new Date('2026-12-06T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=${locale}`);
  await page.clock.pauseAt(new Date('2026-12-06T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-two').click();
  // Seat first, card second: the pointer seat follows the last clicked seat button.
  await page.locator('#versus-seat-p1').click();
  await page.locator(`#versus-card-${p1}`).click();
  await page.locator('#versus-seat-p2').click();
  await page.locator(`#versus-card-${p2}`).click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-lineup', `${p1}-${p2}`);
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
}

async function hudRects(page: Page, selectors: readonly string[]): Promise<Record<string, Rect>> {
  return page.evaluate(sels => {
    const out: Record<string, Rect> = {};
    for (const sel of sels) {
      const node = document.querySelector(sel);
      if (!node) throw new Error(`missing ${sel}`);
      const box = node.getBoundingClientRect();
      out[sel] = { x: box.x, y: box.y, width: box.width, height: box.height };
    }
    return out;
  }, [...selectors]);
}

function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

const HUD_CONTROLS = [
  '.worker-hud',
  '.worker-hud .name-row strong',
  '.worker-hud .health-track',
  '.player-hud',
  '.player-hud .health-track',
  '.round-clock',
] as const;

/** The chip overlaps no HUD control, keeps the 44×44 target and stays on screen. */
async function expectClearChip(page: Page): Promise<void> {
  const rects = await hudRects(page, ['#pause', ...HUD_CONTROLS]);
  const pause = rects['#pause'];
  for (const sel of HUD_CONTROLS) {
    expect(overlapArea(pause, rects[sel]), `pause chip vs ${sel}`).toBe(0);
  }
  expect(pause.width, 'pause hit width').toBeGreaterThanOrEqual(44);
  expect(pause.height, 'pause hit height').toBeGreaterThanOrEqual(44);
  expect(pause.x, 'pause chip on screen').toBeGreaterThanOrEqual(0);
  expect(pause.x + pause.width, 'pause chip right edge').toBeLessThanOrEqual((await page.viewportSize())!.width + 0.5);
}

test('the pause chip stays clear of the HUD plates and keeps its touch target', async ({ page }, info) => {
  desktopOnly(info);
  test.setTimeout(180_000);
  for (const [width, height] of [[320, 568], [390, 844], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    await openLineup(page, 'ru', 'boxer', 'boxer');
    await expectClearChip(page);
  }
});

test('an EN identical lineup and mixed lineups keep the same clearance', async ({ page }, info) => {
  desktopOnly(info);
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 320, height: 568 });
  await openLineup(page, 'en', 'boxer', 'boxer');
  await expectClearChip(page);
  await page.setViewportSize({ width: 320, height: 568 });
  await openLineup(page, 'ru', 'boxer', 'worker');
  await expectClearChip(page);
  await page.setViewportSize({ width: 844, height: 390 });
  await openLineup(page, 'en', 'boxer', 'worker');
  await expectClearChip(page);
});

test('a real click on the chip opens the pause and Continue returns to the fight', async ({ page }, info) => {
  desktopOnly(info);
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 320, height: 568 });
  await openLineup(page, 'ru', 'boxer', 'boxer');
  await page.locator('#pause').click();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await expect(page.locator('#pause-card')).toBeHidden();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');

  // The cleared chip stays clickable in low landscape too.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.locator('#pause').click();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
});
