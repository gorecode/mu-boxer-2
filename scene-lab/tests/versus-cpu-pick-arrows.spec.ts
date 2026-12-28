import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { chooseCpuOpponent, confirmArenaStep } from './versus-arena-step.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * The real Versus menu answers arrows on the CPU opponent picker (#539). The
 * pair adapter's capture wiring used to swallow the arrows — they belong to
 * the second keyboard group, which the CPU visit keeps seatless — before the
 * focused picker received them. Now the seatless group's keys stay with the
 * page: the focused control answers, one press moves the cursor once, the P1
 * group keeps its own bindings, and in two players every group keeps driving
 * its own seat. Real keys and clicks only; viewports are set explicitly.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-539');

/** One CPU visit up to the open pick: keyboard joins, arrows pick, J confirms. */
async function openCpuPick(page: Page): Promise<void> {
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-cpu').click();
  // The fresh mode hands the keyboard to the first seat; Enter joins it.
  await expect(page.locator('#versus-seat-p1')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  // The focused seat button answers the arrows for the human's own pick.
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p1', 'cursor');
  // The P1 group keeps its own confirm: J accepts the default opponent.
  await page.keyboard.press('KeyJ');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await chooseCpuOpponent(page, 'boxer');
  await page.locator('#versus-edit-p2').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await expect(page.locator('#versus-ready-p2')).toBeFocused();
}

test('arrows select and confirm every CPU opponent through the focused picker', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'viewports are set explicitly');
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1366, height: 768 });

  // Worker: one press moves the cursor once, Enter confirms the focused pick.
  await openCpuPick(page);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
  await page.screenshot({ path: path.join(shots(), 'cpu-pick-arrow-worker-1366x768-ru.png') });
  await page.keyboard.press('Enter');
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'worker-worker');

  // Angelika: one backward press wraps from the first card to the released
  // last card (#1090), and the CPU visit launches it through the same route.
  await openCpuPick(page);
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#versus-card-angelika')).toHaveAttribute('data-p2', 'cursor');
  await page.keyboard.press('Enter');
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'worker-angelika');

  // Bandit: two backward presses wrap past Angelika to the released Bandit (#1042).
  await openCpuPick(page);
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#versus-card-angelika')).toHaveAttribute('data-p2', 'cursor');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#versus-card-bandit')).toHaveAttribute('data-p2', 'cursor');
  await page.keyboard.press('Enter');
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'worker-bandit');

  // Grandma: three backward presses wrap past Angelika and Bandit to the released Grandma (#1020).
  await openCpuPick(page);
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#versus-card-grandma')).toHaveAttribute('data-p2', 'cursor');
  await page.keyboard.press('Enter');
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'worker-grandma');

  // Slider: four backward presses wrap past Angelika, Bandit and Grandma to the Slider card.
  await openCpuPick(page);
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#versus-card-slider')).toHaveAttribute('data-p2', 'cursor');
  await page.keyboard.press('Enter');
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'worker-slider');

  // Officer: six backward presses wrap past Angelika, Bandit, Grandma, Slider and Animator to the Officer card.
  await openCpuPick(page);
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#versus-card-officer')).toHaveAttribute('data-p2', 'cursor');
  await page.keyboard.press('Enter');
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'worker-officer');

  // Boxer: the P1 group still walks the pick, the forward presses pass Grandma
  // and Bandit and reach Angelika, and the next forward press wraps back to the first.
  await openCpuPick(page);
  await page.keyboard.press('KeyD');
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
  await page.keyboard.press('KeyD');
  await expect(page.locator('#versus-card-officer')).toHaveAttribute('data-p2', 'cursor');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#versus-card-animator')).toHaveAttribute('data-p2', 'cursor');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#versus-card-slider')).toHaveAttribute('data-p2', 'cursor');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#versus-card-grandma')).toHaveAttribute('data-p2', 'cursor');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#versus-card-bandit')).toHaveAttribute('data-p2', 'cursor');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#versus-card-angelika')).toHaveAttribute('data-p2', 'cursor');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p2', 'cursor');
  await page.keyboard.press('Enter');
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'worker-boxer');
});

test('two players keep the arrows on their own seat', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'viewports are set explicitly');
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');

  // The arrows belong to the second group: from the focused first seat button
  // they move P2, not the seat the keys sit on, and D keeps moving P1.
  await page.locator('#versus-seat-p1').focus();
  await page.keyboard.press('KeyD');
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p1', 'cursor');
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p2', 'cursor');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p1', 'cursor');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p2', 'cursor');
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p1', 'cursor');
});
