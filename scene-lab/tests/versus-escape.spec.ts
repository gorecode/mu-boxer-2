import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { driveToKnockout, openVersus, waitFighting, waitNextLaunch } from './versus-ko-drive.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * Issue #316: Escape on the versus select mirrors the visible «Меню» button —
 * a joined selection closes as a whole first, an empty screen exits with the
 * menu item focused. The active match keeps one pause action per press, child
 * panels close before the pause with focus back on their toggle, and the
 * finished match stays on the board until the explicit button. Real keyboard
 * only; the result drive uses the fake clock of the K.O. helpers.
 */
const origin = harness.previewBase;

const desktopOnly = (info: { project: { name: string } }): void => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
};

async function openSelect(page: Page): Promise<void> {
  await page.goto(`${origin}/game.html?renderScale=0.25`);
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');
}

async function joinBoth(page: Page): Promise<void> {
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
}

test('Escape leaves the empty select for the menu and focuses the versus item', async ({ page }) => {
  await openSelect(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#versus')).toBeFocused();
});

test('a held Escape acts once: the joined submode closes first and the next press exits', async ({ page }) => {
  await openSelect(page);
  await joinBoth(page);
  await page.locator('#versus-ready-p1').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');

  await page.keyboard.down('Escape');
  await page.waitForTimeout(650);
  await page.keyboard.up('Escape');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'false');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'false');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');

  // The held key must not have exited: one fresh press does, like «Меню».
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#versus')).toBeFocused();
});

test('Escape never confirms a seat, a clean re-entry launches, and the pause toggles per press', async ({ page }, info) => {
  desktopOnly(info);
  test.setTimeout(120_000);
  await openSelect(page);
  await joinBoth(page);
  await page.locator('#versus-ready-p1').click();
  await page.keyboard.press('Escape'); // the ready lock is part of the closed submode
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'false');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');

  // Cleanup before re-entry: both keyboard seats join and launch again.
  await joinBoth(page);
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-boxer');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });

  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeHidden();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
});

test('Escape closes one pause layer per press and returns focus to the toggle', async ({ page }, info) => {
  desktopOnly(info);
  test.setTimeout(120_000);
  await openSelect(page);
  await joinBoth(page);
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });

  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();

  await page.locator('#versus-settings-toggle').click();
  await expect(page.locator('#settings-screen')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#versus-settings-host')).toBeHidden();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#versus-settings-toggle')).toBeFocused();

  await page.locator('#pause-guide').click();
  await expect(page.locator('#versus-guide-list')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#versus-guide-list')).toBeHidden();
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(page.locator('#pause-guide')).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeHidden();
});

test('Escape keeps the finished match on the board and the result button quits it', async ({ page }, info) => {
  desktopOnly(info);
  test.setTimeout(240_000);
  await openVersus(page, 'ru');
  await driveToKnockout(page); // round 1: P1
  await waitNextLaunch(page, '2');
  await waitFighting(page);
  await driveToKnockout(page); // round 2 closes the match 2:0
  const result = page.locator('#versus-result');
  for (let i = 0; i < 200 && await result.isHidden(); i++) await page.clock.runFor(50);
  await expect(result).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(result).toBeVisible();
  await expect(page.locator('#pause-card')).toBeHidden();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('#versus-rematch')).toBeVisible();

  await page.locator('#versus-result-quit').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#versus')).toBeFocused();
});
