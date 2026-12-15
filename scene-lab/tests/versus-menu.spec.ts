import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

const origin = harness.previewBase;

async function openMenu(page: Page): Promise<void> {
  await page.goto(`${origin}/game.html?renderScale=0.25`);
  await expect(page.locator('#versus')).toBeVisible();
}

test('the menu opens local versus, the pause guide follows the fighter, and quit returns there', async ({ page }) => {
  await openMenu(page);
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-worker');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });
  await expect(page.locator('.player-hud strong')).toContainText('P1');
  await expect(page.locator('.player-hud strong')).toContainText('Боксёр');
  await expect(page.locator('.worker-hud strong')).toContainText('P2');
  await expect(page.locator('.worker-hud strong')).toContainText('Рабочий');
  await expect(page.locator('#versus-score')).toHaveAttribute('data-p1', '0');
  await expect(page.locator('#versus-score')).toHaveAttribute('data-p2', '0');

  await page.keyboard.press('KeyA');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#pause-guide').click();
  await expect(page.locator('#versus-guide-list')).toBeVisible();
  await page.locator('#versus-guide-p1').click();
  await expect(page.locator('#versus-guide-list')).toContainText('ДЖЕБ');
  await page.locator('#versus-guide-p2').click();
  await expect(page.locator('#versus-guide-list')).toContainText('ТЫЧОК');
  await expect(page.locator('#versus-guide-list')).not.toContainText('ПЕРЕДНЯЯ НОГА');
  await expect(page.locator('#versus-guide-list')).toContainText('Num 7');
  await expect(page.locator('#versus-guide-list')).toContainText('Num 5');
  await expect(page.locator('#versus-guide-list')).not.toContainText('Num 4');

  await page.locator('#versus-guide-back').click();
  await page.locator('#versus-quit').click();
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#versus')).toBeFocused();
});

test('P2 worker fights from the numpad: relative thrust lands, buttons act, block holds and pause stays clean', async ({ page }) => {
  test.setTimeout(120_000);
  await openMenu(page);
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click(); // the pointer seat is p2: worker against boxer
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });

  const technique = page.locator('#player-technique');

  // The roster owns both groups already; finish the first light before entering a special.
  await page.keyboard.press('Numpad7');
  await expect(technique).toContainText('P2');
  await expect(technique).toContainText('ТЫЧОК');
  await expect(technique).toBeHidden();

  // The worker faces left, so relative forward is ArrowLeft: forward ×2 + Num 7
  // is the long thrust. From the opening distance the first one whiffs and
  // closes the gap on its own; the second connects for a real contact.
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Numpad7'); // Chromium reports key='Home' for this press
  await expect(technique).toContainText('P2');
  await expect(technique).toContainText('ВЫПАД');
  await page.waitForTimeout(1_700);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Numpad7');
  const playerHp = page.locator('#player-hp');
  await expect.poll(() => playerHp.textContent(), { timeout: 10_000 }).not.toBe('200 / 200');

  // Every numpad attack executes in order while the seats stay independent.
  await page.waitForTimeout(1_700);
  await page.keyboard.press('Numpad9');
  await expect(technique).toContainText('ОТБОЙ ДРЕВКОМ');
  await page.waitForTimeout(1_700);
  await page.keyboard.press('Numpad7');
  await expect(technique).toContainText('ТЫЧОК');
  await page.waitForTimeout(1_700);

  // Held Num 5 keeps the worker safe: a P1 jab only burns guard, not health.
  await page.keyboard.down('Numpad5');
  await page.keyboard.down('d');
  await page.waitForTimeout(1_200);
  await page.keyboard.up('d');
  await page.keyboard.press('KeyJ'); // a single jab: a quick second press would series into the cross
  await expect(technique).toContainText('ДЖЕБ'); // P1 letters still drive the boxer seat
  await expect.poll(() => page.locator('#worker-guard').evaluate(el => el.style.width), { timeout: 10_000 }).not.toBe('100%');
  await expect(page.locator('#worker-hp')).toHaveText('240 / 240');
  await page.keyboard.up('Numpad5');
  await page.waitForTimeout(600);
  await page.keyboard.press('KeyJ');
  await expect.poll(() => page.locator('#worker-hp').textContent(), { timeout: 10_000 }).not.toBe('240 / 240');
  await page.waitForTimeout(2_000);
  await expect(technique).toBeHidden();

  // Kicks complete the button set at close range.
  await page.keyboard.press('Numpad1');
  await expect(technique).toContainText('ПОДСЕЧКА');
  await page.waitForTimeout(2_500);
  await page.keyboard.press('Numpad3');
  await expect(technique).toContainText('СВЕРХУ');
  await page.waitForTimeout(1_700);

  // A key held into the pause does nothing on resume; a fresh press acts again.
  await page.keyboard.down('Numpad5');
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.keyboard.up('Numpad5');
  await page.keyboard.press('Numpad7'); // swallowed while paused
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await expect(technique).toBeHidden(); // no ghost strike after the pause
  await page.keyboard.press('Numpad7');
  await expect(technique).toContainText('ТЫЧОК');
  await page.waitForTimeout(2_000);
  await expect(technique).toBeHidden();

  // The top digit row stays the fallback for keyboards without a numpad.
  await page.keyboard.press('1');
  await expect(technique).toContainText('ТЫЧОК');
});

test('both workers throw the dirt clod from real keyboard recipes and the guide names it', async ({ page }) => {
  test.setTimeout(120_000);
  await openMenu(page);
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-worker').click(); // pointer seat is p1: worker
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click(); // pointer seat is p2: worker too
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'worker-worker');
  await page.keyboard.press('KeyA'); // the P1 keyboard group claims seat p1
  await page.keyboard.press('ArrowLeft'); // the P2 group claims seat p2
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });

  const technique = page.locator('#player-technique');
  // P1 worker faces right: back = KeyA, forward = KeyD, light = KeyJ.
  await page.keyboard.press('KeyA');
  await page.keyboard.press('KeyD');
  await page.keyboard.press('KeyJ');
  await expect(technique).toContainText('P1');
  await expect(technique).toContainText('ПОДБРОС ЗЕМЛИ');
  // P2 worker faces left: the mirrored taps still land inside the windows.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Numpad7');
  await expect(technique).toContainText('P2');
  await expect(technique).toContainText('ПОДБРОС ЗЕМЛИ');
  // Both release windows are independent: each clod crosses the arc and lands for 4 damage.
  await expect.poll(() => page.locator('#player-hp').textContent(), { timeout: 10_000 }).toBe('236 / 240');
  await expect.poll(() => page.locator('#worker-hp').textContent(), { timeout: 10_000 }).toBe('236 / 240');

  // The pause guide prints the same recipe with the owning device's labels.
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#pause-guide').click();
  await page.locator('#versus-guide-p1').click();
  await expect(page.locator('#versus-guide-list')).toContainText('ПОДБРОС ЗЕМЛИ');
  await expect(page.locator('#versus-guide-list')).toContainText('← › → + J');
  await page.locator('#versus-guide-p2').click();
  await expect(page.locator('#versus-guide-list')).toContainText('→ › ← + Num 7');
  await page.locator('#versus-guide-back').click();
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
});

test('P2 boxer drives from the numpad with English guide labels and walks into contact', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('mu-boxer.locale', 'en'));
  await openMenu(page);
  await page.locator('#versus').click();
  await expect(page.locator('.versus-select-help')).toBeHidden();
  await page.locator('#versus-mode-two').click();
  await expect(page.locator('.versus-select-help')).toBeVisible();
  await expect(page.locator('.versus-select-help')).toContainText('Each player picks');
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-worker').click(); // the pointer seat is p1: worker against boxer
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });

  const technique = page.locator('#player-technique');
  await page.keyboard.press('KeyA'); // the P1 group claims seat p1 first
  await page.keyboard.press('ArrowLeft'); // then the P2 group joins seat p2 and stays absorbed
  await page.keyboard.press('Numpad7');
  await expect(technique).toContainText('P2');
  await expect(technique).toContainText('JAB');

  // The boxer seat walks freely: arrows carry P2 into jab range, and the jab
  // lands on the worker in the opposite slot.
  await page.keyboard.down('ArrowLeft');
  await page.waitForTimeout(2_000);
  await page.keyboard.up('ArrowLeft');
  await page.keyboard.press('Numpad7');
  const workerHp = page.locator('#player-hp'); // the p1 worker renders in the player slot
  await expect.poll(() => workerHp.textContent(), { timeout: 10_000 }).not.toBe('240 / 240');

  // The pause guide shows the primary numpad labels in English for the P2 seat.
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.locator('#pause-guide').click();
  await page.locator('#versus-guide-p2').click();
  await expect(page.locator('#versus-guide-list')).toContainText('Num 7');
  await expect(page.locator('#versus-guide-list')).toContainText('JAB');
  await page.locator('#versus-guide-back').click();
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');

  // Digit1 stays a working fallback alias of light; the boxer's hands alternate,
  // so the second light press is the cross rather than another jab.
  await page.keyboard.press('1');
  await expect(technique).toContainText('P2');
  await expect(technique).toContainText(/JAB|CROSS/);
});
