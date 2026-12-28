import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { chooseCpuOpponent, confirmArenaStep } from './versus-arena-step.ts';

/**
 * Browser acceptance of #573: the Versus pause guide shows the Officer's
 * granted shot instead of an empty list — both seats of a human Officer
 * mirror quote the chord with their own keyboard bindings, and a touch seat
 * driving the Officer reads the direct Shot button's label, the way the
 * panel itself names it.
 */
const origin = harness.previewBase;
const straightRow = (list: ReturnType<Page['locator']>) => list.locator('li').filter({ hasText: 'ВЫСТРЕЛ' }).filter({ hasNotText: 'ВНИЗ' });
const downRow = (list: ReturnType<Page['locator']>) => list.locator('li').filter({ hasText: 'ВЫСТРЕЛ ВНИЗ' });
const panel = (action: string) => `.versus-fight .touch-controls [data-input="${action}"]`;

/** Launches the two-human versus (p1, p2), claims both keyboard seats and waits for the fight. */
async function openVersus(page: Page, p1: string, p2: string): Promise<void> {
  await page.clock.install({ time: new Date('2026-12-08T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25`);
  await page.clock.pauseAt(new Date('2026-12-08T10:00:00Z'));
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator(`#versus-card-${p1}`).click();
  await page.locator('#versus-seat-p2').click();
  await page.locator(`#versus-card-${p2}`).click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  const arena = page.locator('#arena');
  for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });
  await page.keyboard.press('KeyA');
  await page.keyboard.press('ArrowLeft');
  await page.locator('#arena').focus();
}

test('the Officer mirror guide shows both shots for both seats with their bindings', async ({ page }) => {
  test.setTimeout(180_000);
  await openVersus(page, 'officer', 'officer');
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();

  // P1: the granted aims are the guide's shot rows, the chords in the seat's own keys.
  await page.locator('#versus-guide-p1').click();
  const p1List = page.locator('#versus-guide-list');
  await expect(straightRow(p1List)).toHaveText(/← › → \+ J$/);
  await expect(downRow(p1List)).toHaveText(/→ › ← \+ J$/);

  // P2: the same rows, mirrored by the facing and the seat's own keys.
  await page.locator('#versus-guide-p2').click();
  const p2List = page.locator('#versus-guide-list');
  await expect(straightRow(p2List)).toHaveText(/→ › ← \+ Num 7$/);
  await expect(downRow(p2List)).toHaveText(/← › → \+ Num 7$/);
});

test.describe('touch-only versus guide', () => {
  test.use({ hasTouch: true });

  test('the touch Officer guide quotes the direct Shot button', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'explicit viewport matrix');
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 844, height: 390 });
    await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), JSON.stringify({
      version: 1, locale: 'ru', soundEnabled: false, dev: { showHitboxes: false },
    }));
    await page.clock.install({ time: new Date('2026-12-06T09:00:00Z') });
    await page.goto(`${origin}/game.html?renderScale=0.25`);
    await page.clock.pauseAt(new Date('2026-12-06T10:00:00Z'));
    await expect(page.locator('#versus')).toBeVisible();
    await page.locator('#versus').tap();
    await expect(page.locator('#versus-select')).toBeVisible();
    await page.locator('#versus-mode-cpu').tap();
    await page.locator('#versus-seat-p1').tap();
    await page.locator('#versus-card-officer').tap();
    await expect(page.locator('#versus-card-officer')).toHaveAttribute('data-p1', 'cursor');
    await page.locator('#versus-ready-p1').tap();
    // Keep the issue's Officer–Boxer touch pairing.
    await chooseCpuOpponent(page, 'boxer', { touch: true });
    await confirmArenaStep(page, { touch: true });
    const arena = page.locator('#arena');
    for (let i = 0; i < 100 && (await arena.getAttribute('data-phase')) !== 'countdown'; i++) await page.clock.runFor(100);
    await page.clock.runFor(3600);
    await expect(arena).toHaveAttribute('data-phase', 'fighting');

    // The Officer panel owns the direct Shot button, and the guide quotes it.
    await expect(page.locator(panel('shot'))).toBeVisible();
    await page.locator('#pause').tap();
    await page.locator('#pause-guide').tap();
    await page.locator('#versus-guide-p1').click();
    const commands = await page.locator('#versus-guide-list li > span:last-child').allTextContents();
    // The granted aims and the granted shepherd call each print their direct
    // panel button on touch, not the keyboard chord (#573, #569, #522); the
    // guards print their standing and low alternatives (#599). The right
    // light's row teaches the chained double (#652): a second УДАР follows
    // the landed left; the crouch punch (#677) holds the touch Down button and
    // quotes the shared УДАР button. The closing lunge (#734) quotes the doubled
    // forward direction with the shared heavy panel button. The grounded sweep (#681), the crouching
    // uppercut (#675) and the crouch kick (#680) have no direct panel buttons,
    // so their rows quote the panel chords.
    expect(commands, 'the direct buttons print, not the chords').toEqual(['УДАР', 'УДАР → УДАР', 'ПЕРЕДНЯЯ НОГА', '↓ + УДАР', '↓ + ← + ПЕРЕДНЯЯ НОГА', 'СИЛЬНЫЙ', '↓ + СИЛЬНЫЙ', '↑ + УДАР', '→ ×2 + СИЛЬНЫЙ', '→ ×2 + УДАР', '↓ + ПЕРЕДНЯЯ НОГА', 'ЗАДНЯЯ НОГА', 'ВЫСТРЕЛ', 'ВЫСТРЕЛ ВНИЗ', 'СОБАКА', 'БЛОК / ↓ + БЛОК']);
  });
});
