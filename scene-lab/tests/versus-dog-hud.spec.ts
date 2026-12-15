import { expect, test, type Page } from '@playwright/test';
import { driveToTimeUp, waitFighting, waitNextLaunch } from './versus-ko-drive.ts';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * Issue #644: the dog call is repeatable within a round, so the versus HUD
 * carries no call count at all — the #624 counter row, its aria announcement and
 * the arena dataset are gone for every seat, granted or not. The command keeps
 * its touch button and the seat HUD keeps its existing ammunition indicator.
 * Real keyboard input spends the wait, the fake clock runs the round out and
 * launches the next one.
 */
const origin = harness.previewBase;
const desktopOnly = (project: string): void => {
  test.skip(project !== 'desktop', 'explicit viewport and keyboard matrix');
};
const settings = (locale: 'ru' | 'en'): string => JSON.stringify({
  version: 1, locale, soundEnabled: false, dev: { showHitboxes: false, combatCameraEnabled: false },
});

/** One versus launch with an explicit per-seat character and mode, frozen fake clock. */
async function openLineup(
  page: Page,
  locale: 'ru' | 'en',
  p1: string,
  p2: string,
  mode: 'two' | 'cpu' = 'two',
  touch = false,
): Promise<void> {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings(locale));
  await page.clock.install({ time: new Date('2026-12-12T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=${locale}`);
  await page.clock.pauseAt(new Date('2026-12-12T10:00:00Z'));
  const press = (selector: string) => touch ? page.locator(selector).tap() : page.locator(selector).click();
  await expect(page.locator('#versus')).toBeVisible();
  await press('#versus');
  await expect(page.locator('#versus-select')).toBeVisible();
  await press(mode === 'cpu' ? '#versus-mode-cpu' : '#versus-mode-two');
  await press('#versus-seat-p1');
  await press(`#versus-card-${p1}`);
  if (mode === 'two') {
    await press('#versus-seat-p2');
    await press(`#versus-card-${p2}`);
    await press('#versus-ready-p1');
    await press('#versus-ready-p2');
    await confirmArenaStep(page);
  } else {
    await press('#versus-ready-p1');
    await press(`#versus-card-${p2}`);
    await press('#versus-ready-p2');
    await confirmArenaStep(page);
  }
  await expect(page.locator('body')).toHaveAttribute('data-lineup', `${p1}-${p2}`);
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
}

/** No seat shows any dog count: no row, no value, no aria announcement, no dataset. */
async function expectNoDogCount(page: Page): Promise<void> {
  await expect(page.locator('#player-dog')).toHaveCount(0);
  await expect(page.locator('#worker-dog')).toHaveCount(0);
  await expect(page.locator('.dog-calls')).toHaveCount(0);
  const arena = page.locator('#arena');
  expect(await arena.getAttribute('data-player-dog')).toBeNull();
  expect(await arena.getAttribute('data-worker-dog')).toBeNull();
}

test('the versus HUD shows no dog count while the seat HUD keeps its ammunition indicator', async ({ page }, info) => {
  desktopOnly(info.project.name);
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openLineup(page, 'ru', 'officer', 'boxer', 'cpu');
  await expectNoDogCount(page);
  // The existing ammunition indicator stays the seat's consumable readout.
  await expect(page.locator('#player-ammo')).toBeVisible();
  await expect(page.locator('#player-ammo-value')).toHaveText('6');
  await expect(page.locator('#worker-ammo')).toBeHidden();
  await page.screenshot({ path: info.outputPath('versus-dog-1366x768-ru-fighting.png') });

  await page.setViewportSize({ width: 844, height: 390 });
  await expectNoDogCount(page);
  await page.screenshot({ path: info.outputPath('versus-dog-844x390-ru-fighting.png') });

  await page.setViewportSize({ width: 320, height: 568 });
  await expectNoDogCount(page);
  await page.screenshot({ path: info.outputPath('versus-dog-320x568-ru-fighting.png') });
});

test('a real call spends no HUD number, pause shows none and the next round shows none either', async ({ page }, info) => {
  desktopOnly(info.project.name);
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openLineup(page, 'ru', 'officer', 'officer', 'two');
  await expectNoDogCount(page);

  // The real Officer chord: hold up, press heavy, release up.
  await page.keyboard.down('KeyW');
  await page.clock.runFor(60);
  await page.keyboard.press('KeyK');
  await page.clock.runFor(60);
  await page.keyboard.up('KeyW');
  await page.clock.runFor(1200);
  await expectNoDogCount(page);
  await expect(page.locator('#player-ammo-value')).toHaveText('6');
  await page.screenshot({ path: info.outputPath('versus-dog-called-1366x768-ru.png') });

  // Pause keeps the count-free HUD on both seats.
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await expectNoDogCount(page);

  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await driveToTimeUp(page);
  await waitNextLaunch(page, '2');
  await waitFighting(page);
  await expectNoDogCount(page);
});

test('a fighter without the dog grant shows no call counter either', async ({ page }, info) => {
  desktopOnly(info.project.name);
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await openLineup(page, 'ru', 'boxer', 'worker', 'cpu');
  await expectNoDogCount(page);
  await expect(page.locator('#player-ammo')).toBeHidden();
});

test.describe('touch landscape', () => {
  test.use({ hasTouch: true });

  test('the touch call button stays in the narrowed arena beside the touch panel', async ({ page }, info) => {
    desktopOnly(info.project.name);
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 844, height: 390 });
    await openLineup(page, 'ru', 'officer', 'boxer', 'cpu', true);
    await expect(page.locator('.versus-fight')).toHaveAttribute('data-touch-seat', 'p1');
    await expect(page.locator('[data-input="dogSummon"]')).toBeVisible();
    await expectNoDogCount(page);
    interface Box { left: number; top: number; width: number; height: number; right: number; bottom: number }
    const columns = await page.evaluate(() => {
      const rect = (selector: string): Box => {
        const box = document.querySelector(selector)!.getBoundingClientRect();
        return { left: box.left, top: box.top, width: box.width, height: box.height, right: box.right, bottom: box.bottom };
      };
      return { arena: rect('.arena-shell'), panel: rect('.touch-controls') };
    });
    expect(columns.arena.right, 'the arena ends before the touch panel').toBeLessThanOrEqual(columns.panel.left + 1);
    expect(columns.panel.width, 'the touch panel keeps its own column').toBeGreaterThan(180);
    await page.screenshot({ path: info.outputPath('versus-dog-844x390-touch-fighting.png') });
  });
});
