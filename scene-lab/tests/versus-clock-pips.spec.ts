import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * Issue #373: the round clock and the win marks share one axis. The pips plate
 * centers on the clock column (not the HUD center displaced by the pause chip's
 * fourth column), no diamond intersects the timer's digits at the issue
 * viewports, and the marks stay clear of the pause chip, seat plates and HP
 * bars in both locales and for identical and mixed lineups. The emulated
 * viewport matrix covers the geometry, so the mobile project repeats nothing.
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
  // Loading and decoding are asynchronous. Start the simulated round clock at the first painted frame.
  await expect(arena).toHaveAttribute('data-phase', 'countdown', { timeout: 15_000 });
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

async function pipRects(page: Page): Promise<Rect[]> {
  return page.evaluate(() => [...document.querySelectorAll('.versus-pips i')].map(node => {
    const box = node.getBoundingClientRect();
    return { x: box.x, y: box.y, width: box.width, height: box.height };
  }));
}

function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

const PIP_NEIGHBOURS = [
  '.round-clock > #timer',
  '#pause',
  '.player-hud .name-row strong',
  '.worker-hud .name-row strong',
  '.player-hud .health-track',
  '.worker-hud .health-track',
] as const;

/** Every diamond clears every neighbour and the plate sits on the clock's axis. */
async function expectClearMarks(page: Page): Promise<void> {
  const rects = await hudRects(page, ['.round-clock', '.versus-pips', '.hud', ...PIP_NEIGHBOURS]);
  const clock = rects['.round-clock'];
  const plate = rects['.versus-pips'];
  const plateCenter = plate.x + plate.width / 2;
  expect(Math.abs(plateCenter - (clock.x + clock.width / 2)), 'marks on the clock axis').toBeLessThanOrEqual(1.5);
  const hud = rects['.hud'];
  expect(plate.x, 'marks left edge inside the HUD').toBeGreaterThanOrEqual(hud.x - 1);
  expect(plate.x + plate.width, 'marks right edge inside the HUD').toBeLessThanOrEqual(hud.x + hud.width + 1);
  const pips = await pipRects(page);
  expect(pips.length, 'two marks per seat').toBe(4);
  for (const sel of PIP_NEIGHBOURS) {
    for (const [index, pip] of pips.entries()) {
      expect(overlapArea(pip, rects[sel]), `pip ${index} vs ${sel}`).toBe(0);
    }
  }
}

test('the win marks share the clock axis and clear the timer, plates and pause chip', async ({ page }, info) => {
  desktopOnly(info);
  test.setTimeout(240_000);
  for (const [width, height] of [[320, 568], [390, 844], [768, 1024], [844, 390], [1366, 768]] as const) {
    await page.setViewportSize({ width, height });
    await openLineup(page, 'ru', 'boxer', 'boxer');
    await expectClearMarks(page);
  }
});

test('an EN identical lineup and a mixed lineup keep the same clearance', async ({ page }, info) => {
  desktopOnly(info);
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 320, height: 568 });
  await openLineup(page, 'en', 'boxer', 'boxer');
  await expectClearMarks(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openLineup(page, 'en', 'boxer', 'boxer');
  await expectClearMarks(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openLineup(page, 'ru', 'boxer', 'worker');
  await expectClearMarks(page);
});

test('long names clear both diamonds when a wide viewport letterboxes the fight', async ({ page }, info) => {
  desktopOnly(info);
  test.setTimeout(90_000);
  for (const [p1, p2] of [['officer', 'worker'], ['worker', 'officer']] as const) {
    await page.setViewportSize({ width: 1366, height: 768 });
    await openLineup(page, 'ru', p1, p2);
    for (const [width, height] of [[1600, 600], [1920, 560], [2048, 540], [1600, 720]] as const) {
      await page.setViewportSize({ width, height });
      await page.clock.runFor(50);
      const names = page.locator('.versus-fighter-name:visible');
      await expect(names).toHaveCount(2);
      const officer = names.filter({ hasText: /участковый/i });
      await expect(officer).toBeVisible();
      expect(await officer.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
      await expectClearMarks(page);
    }
  }
});
