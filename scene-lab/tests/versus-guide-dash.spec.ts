import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * Browser acceptance of #449: the pause move reference names the side-change
 * dash after the move (the story guide's name), not with the block label — in
 * Versus for both seats and in the Free Practice list of the controlled
 * fighter, in RU and EN, and the command arrows follow a real side change.
 */
const origin = harness.previewBase;
const dashRow = (list: ReturnType<Page['locator']>) => list.locator('li, .practice-free-guide-item').filter({ hasText: /Рывок со сменой сторон|Side-change dash/ });
const blockRow = (list: ReturnType<Page['locator']>) => list.locator('li, .practice-free-guide-item').filter({ hasText: /^Блок|^Block/ });

/** Launches the two-human versus (boxer P1, worker P2), claims both seats and waits for the fight.
 *  The fake clock drives the round like the other versus real-input drives; keystrokes are real. */
async function openVersus(page: Page): Promise<void> {
  await page.clock.install({ time: new Date('2026-12-08T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25`);
  await page.clock.pauseAt(new Date('2026-12-08T10:00:00Z'));
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click();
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

/** Walks the Boxer into dash reach and dashes past the Worker until the sides really swap. */
async function swapSides(page: Page): Promise<void> {
  const command = async (): Promise<string | null> => {
    await page.keyboard.press('Escape');
    await page.locator('#pause-guide').click();
    await page.locator('#versus-guide-p1').click();
    const text = await dashRow(page.locator('#versus-guide-list')).locator('span').last().textContent();
    await page.locator('#versus-guide-back').click();
    await page.locator('#resume').click();
    return text;
  };
  for (let attempt = 0; attempt < 5; attempt++) {
    // The dash is a fresh dodge press while the direction toward the opponent is held.
    await page.keyboard.down('KeyD');
    await page.clock.runFor(700);
    await page.keyboard.down('KeyU');
    await page.clock.runFor(40);
    await page.keyboard.up('KeyU');
    await page.keyboard.up('KeyD');
    await page.clock.runFor(1_000);
    // The guide re-reads the facing on every open: a mirrored dash arrow is the swap proof.
    if ((await command())?.includes('←')) return;
  }
  throw new Error('the dash never swapped the sides: the P1 dash command never mirrored');
}

test('the versus pause guide names the dash in Russian and follows the side change', async ({ page }) => {
  test.setTimeout(180_000);
  await openVersus(page);
  await swapSides(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();

  // P1 Boxer: the dash row carries the move name, the block row stays the block (#449).
  await page.locator('#versus-guide-p1').click();
  const p1List = page.locator('#versus-guide-list');
  await expect(p1List).toContainText('Рывок со сменой сторон');
  await expect(p1List).not.toContainText('БЛОК');
  await expect(dashRow(p1List)).toHaveText(/← \+ U$/);
  await expect(blockRow(p1List).first()).toHaveText(/БлокL \/ ↓ \+ L/);
  expect(await p1List.textContent()).not.toContain('→ + U');

  // P2 Worker: the same dash name, mirrored by the same side change, numpad labels of the seat.
  await page.locator('#versus-guide-p2').click();
  const p2List = page.locator('#versus-guide-list');
  await expect(p2List).toContainText('Рывок со сменой сторон');
  await expect(p2List).not.toContainText('БЛОК');
  await expect(dashRow(p2List)).toHaveText(/→ \+ Num \.$/);
  await expect(blockRow(p2List).first()).toHaveText(/БлокNum 5/);
});

test('the versus pause guide uses the English dash name for both seats', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem('mu-boxer.locale', 'en'));
  await openVersus(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();

  await page.locator('#versus-guide-p1').click();
  const p1List = page.locator('#versus-guide-list');
  await expect(p1List).toContainText('Side-change dash');
  await expect(p1List).not.toContainText('BLOCK');
  await expect(dashRow(p1List)).toHaveText(/→ \+ U$/);
  await expect(blockRow(p1List).first()).toHaveText(/BlockL \/ ↓ \+ L/);

  await page.locator('#versus-guide-p2').click();
  const p2List = page.locator('#versus-guide-list');
  await expect(p2List).toContainText('Side-change dash');
  await expect(p2List).not.toContainText('BLOCK');
  await expect(dashRow(p2List)).toHaveText(/← \+ Num \.$/);
  await expect(blockRow(p2List).first()).toHaveText(/BlockNum 5/);
});

/** Enters the free practice session and opens its move list from the pause. */
async function openFreeGuide(page: Page): Promise<void> {
  await page.goto(`${origin}/practice.html`);
  await expect(page.locator('#arena')).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-practice-mode', 'free', { timeout: 20_000 });
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-guide').click();
  await expect(page.locator('#practice-free-guide-list')).toBeVisible();
}

test('the free practice list names the dash for the controlled fighter and follows the swap', async ({ page }, info) => {
  test.setTimeout(120_000);
  const desktop = info.project.name === 'desktop';
  await openFreeGuide(page);
  const list = page.locator('#practice-free-guide-list');

  // The controlled Boxer: distinct dash and block rows, the dash faces the dummy.
  if (desktop) {
    await expect(dashRow(list)).toHaveText(/Рывок со сменой сторон→ \+ U/);
    // The alternatives separator is the versus projection's own « / »: one
    // lookup serves every device (#723), so the keyboard no longer spells «или».
    await expect(blockRow(list).first()).toHaveText(/БлокL \/ ↓ \+ L/);
  } else {
    // Touch labels: the direction glyphs stay, the button is a localized word.
    await expect(dashRow(list)).toHaveText(/Рывок со сменой сторон→ \+ /);
    await expect(blockRow(list).first()).toHaveText(/^Блок/);
  }
  const rows = await list.locator('.practice-free-guide-item').allTextContents();
  expect(rows.filter(row => row.startsWith('Блок')).length, 'only the block row says Блок').toBe(1);
  await page.locator('#practice-free-guide').click();
  await page.locator('#resume').click();

  // A real side change: the swap action mirrors the dash command on the next open.
  await page.locator('#practice-free-swap').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-free-side', 'right', { timeout: 10_000 });
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-guide').click();
  await expect(dashRow(list)).toHaveText(desktop ? /Рывок со сменой сторон← \+ U/ : /Рывок со сменой сторон← \+ /);

  // The controlled Worker list keeps the same dash name with its own attack rows.
  await page.locator('#practice-free-guide').click();
  await page.locator('#practice-free-setup [data-player=worker]').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-free-player', 'worker', { timeout: 10_000 });
  // The kept-open setup (#1009): the rebuild returns into the same pause with
  // the list closed, so the guide reopens without another pause toggle.
  await page.locator('#practice-free-guide').click();
  await expect(list).toContainText('Рывок со сменой сторон');
  await expect(list).toContainText('ТЫЧОК');
});

test('the free practice list uses the English dash name', async ({ page }, info) => {
  test.setTimeout(120_000);
  const desktop = info.project.name === 'desktop';
  await page.addInitScript(() => localStorage.setItem('mu-boxer.locale', 'en'));
  await openFreeGuide(page);
  const list = page.locator('#practice-free-guide-list');
  if (desktop) {
    await expect(dashRow(list)).toHaveText(/Side-change dash→ \+ U/);
    await expect(blockRow(list).first()).toHaveText(/BlockL \/ ↓ \+ L/);
  } else {
    await expect(dashRow(list)).toHaveText(/Side-change dash→ \+ /);
    await expect(blockRow(list).first()).toHaveText(/^Block/);
  }
  const rows = await list.locator('.practice-free-guide-item').allTextContents();
  expect(rows.filter(row => row.startsWith('Block')).length, 'only the block row says Block').toBe(1);
});
