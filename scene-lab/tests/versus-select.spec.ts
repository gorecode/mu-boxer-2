import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { chooseCpuOpponent, confirmArenaStep } from './versus-arena-step.ts';
import { verificationDirectory } from './verification-frames.ts';

const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'versus-select');

async function openSelect(page: Page, lang: 'ru' | 'en' = 'ru'): Promise<void> {
  await page.goto(`${origin}/game.html?versusSelect=1&lang=${lang}`);
  await expect(page.locator('#versus-select')).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');
}

async function joinBoth(page: Page): Promise<void> {
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-seat-p2').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
}

test('keyboard and pointer choose the same fighter once, then leave', async ({ page }) => {
  await openSelect(page);
  // The unanswered mode row titles the decision and offers no Join cue yet (#935).
  await expect(page.locator('#versus-select h1')).toHaveText('ВЫБОР РЕЖИМА');
  await expect(page.locator('#versus-mode-two')).toHaveText('Вдвоём');
  await expect(page.locator('#versus-mode-cpu')).toHaveText('Против компьютера');
  await expect(page.locator('.versus-select-status')).toHaveCount(0);
  await expect(page.locator('[id^="versus-join-"]')).toHaveCount(0);
  await joinBoth(page);
  await expect(page.locator('#versus-select h1')).toHaveText('ВЫБОР БОЙЦОВ');
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p1', 'cursor');
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p2', 'cursor');

  await page.locator('#versus-seat-p1').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p1', 'cursor');
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p2', 'cursor');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p1', 'cursor');

  await page.locator('#versus-ready-p1').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await page.locator('#versus-seat-p1').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p1', 'cursor');

  await page.locator('#versus-cancel-p1').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');
  await page.locator('#versus-ready-p1').click();

  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-worker').click();
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p1', 'cursor');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'true');
  await page.locator('#versus-edit-p2').click();
  await page.locator('#versus-card-boxer').click();
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p2', 'cursor');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await confirmArenaStep(page);
  await expect(page.locator('#versus-launch')).toHaveText('Состав: Боксёр против Боксёр');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-launch-id', '1');

  await page.locator('#versus-exit').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-exited', 'true');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-launch-id', '1');
});

test('the CPU visit answers twice: own fighter, then the CPU opponent', async ({ page }) => {
  await openSelect(page);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', '');
  // The mode row is the door: two players or the CPU.
  await expect(page.locator('#versus-mode-two')).toBeVisible();
  await expect(page.locator('#versus-mode-cpu')).toBeVisible();
  await page.locator('#versus-mode-cpu').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await expect(page.locator('#versus-modes')).toBeHidden();

  // The second slot is device-free and names its current CPU pick.
  await expect(page.locator('.versus-select-seat-p2')).toHaveAttribute('data-cpu', 'true');
  await expect(page.locator('.versus-select-seat-p2')).toHaveAttribute('data-status', 'cpu');
  await expect(page.locator('#versus-seat-p2')).toBeDisabled();
  await expect(page.locator('#versus-ready-p2')).toBeDisabled();
  await expect(page.locator('#versus-cancel-p2')).toBeDisabled();
  await expect(page.locator('#versus-seat-p2 .versus-select-source')).toHaveText('CPU · Рабочий');
  await expect(page.locator('.versus-select-portrait-p1 .versus-style')).toHaveText('Серии ударов');
  await expect(page.locator('.versus-select-portrait-p2 .versus-style')).toHaveText('Дальние удары');
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
  await expect(page.locator('#versus-card-worker .versus-select-marks')).toContainText('CPU');
  await expect(page.locator('#versus-card-worker')).toHaveAccessibleName(/Рабочий CPU/i);
  await expect(page.locator('.versus-select-help')).toContainText('Соперник уже выбран');

  // One keyboard answers: the fresh mode hands over seat p1, arrows pick, the
  // human confirm accepts the displayed opponent and waits for Start.
  await expect(page.locator('#versus-seat-p1')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p1', 'cursor');
  await page.locator('#versus-ready-p1').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'false');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#versus-seat-p2 .versus-select-source')).toHaveText('CPU · Рабочий');
  await expect(page.locator('#versus-edit-p2')).toBeVisible();

  await page.locator('#versus-edit-p2').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await expect(page.locator('#versus-roster-target')).toContainText('Соперник');
  await expect(page.locator('#versus-ready-p2')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('aria-description', 'Пассивный соперник');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#versus-card-angelika')).toHaveAttribute('data-p2', 'cursor');
  await page.locator('#versus-card-boxer').click();
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p2', 'cursor');
  await expect(page.locator('#versus-seat-p2 .versus-select-source')).toHaveText('Манекен · Боксёр');
  await expect(page.locator('.versus-select-portrait-p2 .versus-style')).toHaveCount(0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await confirmArenaStep(page);
  await expect(page.locator('#versus-launch')).toHaveText('Состав: Рабочий против Боксёр');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-launch-id', '1');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-controller', 'ai');

  // A fresh visit answers the mode row again and can play two players instead.
  await openSelect(page);
  await joinBoth(page);
  await expect(page.locator('.versus-select-seat-p2')).toHaveAttribute('data-cpu', 'false');
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p2', 'cursor');
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('#versus-launch')).toHaveText('Состав: Боксёр против Боксёр');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-controller', 'human');
});

test('english copy and the roster stay reachable across the acceptance viewports', async ({ page }) => {
  const sizes = [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 768, height: 1024 },
    { width: 1366, height: 768 },
    { width: 1920, height: 1080 },
  ];
  for (const size of sizes) {
    await page.setViewportSize(size);
    await openSelect(page, size.width === 390 ? 'en' : 'ru');
    await joinBoth(page);
    const titleFits = await page.locator('.versus-select-fighter-title').evaluate(element => {
      const title = element.getBoundingClientRect();
      const roster = element.closest('.versus-select-dock')!.querySelector('.versus-select-roster')!.getBoundingClientRect();
      const overlaps = title.left < roster.right - 1 && title.right > roster.left + 1
        && title.top < roster.bottom - 1 && title.bottom > roster.top + 1;
      return {
        text: element.textContent ?? '',
        inside: element.scrollWidth <= element.clientWidth + 1,
        clear: !overlaps,
      };
    });
    expect(titleFits.inside, `${size.width}x${size.height} roster title is not clipped (${titleFits.text})`).toBe(true);
    expect(titleFits.clear, `${size.width}x${size.height} roster title stays clear of the cards`).toBe(true);
    await page.locator('#versus-ready-p1').click();
    await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'select');

    const helpSize = await page.locator('.versus-select-help').evaluate(element => parseFloat(getComputedStyle(element).fontSize));
    expect(helpSize).toBeGreaterThanOrEqual(16);
    const exit = page.locator('#versus-exit');
    await expect(exit).toBeVisible();
    const box = await exit.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(size.width + 1);
    expect(box!.y + box!.height).toBeLessThanOrEqual(size.height + 1);
    const hit = await exit.evaluate(element => {
      const rect = element.getBoundingClientRect();
      const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return element.contains(top);
    });
    expect(hit).toBe(true);
    await page.locator('#versus-card-boxer').scrollIntoViewIfNeeded();
    const visiblePortrait = await page.locator('#versus-card-boxer .versus-select-card-art').evaluate(element => {
      const rect = element.getBoundingClientRect();
      const top = Math.max(rect.top, 0);
      const bottom = Math.min(rect.bottom, window.innerHeight);
      return bottom - top;
    });
    expect(visiblePortrait, 'the compact roster tile still shows its portrait').toBeGreaterThan(28);

    await page.locator('#versus-ready-p2').click();
    await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
    await expect(page.locator('#arena-option-courtyard')).toBeVisible();
    await expect(page.locator('#arena-option-precinct-office')).toBeVisible();
    if (size.width === 390) {
      await expect(page.locator('#arena-option-courtyard')).toHaveText('Yard by the Precinct');
      await expect(page.locator('#arena-option-precinct-office')).toHaveText("Officer's Office");
    }
    await confirmArenaStep(page);
    await expect(page.locator('#versus-select')).toHaveAttribute('data-launch-id', '1');
    if (size.width === 390) await expect(page.locator('#versus-launch')).toHaveText('Lineup: Boxer versus Boxer');
    if (size.width === 390 || size.width === 844 || size.width === 1366) {
      await page.screenshot({
        path: path.join(shots(), `both-ready-${size.width}x${size.height}-${size.width === 390 ? 'en' : 'ru'}.jpg`),
        type: 'jpeg',
        quality: 80,
      });
    }
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await openSelect(page, 'ru');
  await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
  const scaled = await page.locator('.versus-select-help').evaluate(element => parseFloat(getComputedStyle(element).fontSize));
  expect(scaled).toBeGreaterThanOrEqual(32);
  await expect(page.locator('#versus-exit')).toBeVisible();
  const exit = await page.locator('#versus-exit').boundingBox();
  expect(exit!.y + exit!.height).toBeLessThanOrEqual(844);
});

test('the CPU pick stays reachable and photographed across the acceptance viewports', async ({ page }) => {
  test.setTimeout(120_000);
  const sizes = [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 768, height: 1024 },
    { width: 1366, height: 768 },
    { width: 1920, height: 1080 },
  ];
  for (const size of sizes) {
    await page.setViewportSize(size);
    await openSelect(page, size.width === 390 ? 'en' : 'ru');
    const modeButtons = [
      { id: '#versus-mode-two', size: await page.locator('#versus-mode-two').boundingBox() },
      { id: '#versus-mode-cpu', size: await page.locator('#versus-mode-cpu').boundingBox() },
    ];
    for (const button of modeButtons) {
      expect(button.size).not.toBeNull();
      expect(button.size!.width).toBeGreaterThanOrEqual(44);
      expect(button.size!.height).toBeGreaterThanOrEqual(44);
    }
    await page.locator('#versus-mode-cpu').click();
    await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
    await page.locator('#versus-seat-p1').click();
    await page.locator('#versus-card-worker').click();
    await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
    await expect(page.locator('#versus-edit-p2')).toBeVisible();
    await page.locator('#versus-edit-p2').click();
    await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
    const helpSize = await page.locator('.versus-select-help').evaluate(element => parseFloat(getComputedStyle(element).fontSize));
    expect(helpSize).toBeGreaterThanOrEqual(16);
    await page.locator('#versus-card-worker').click();
    await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
    if (size.width === 390) await expect(page.locator('#versus-seat-p2 .versus-select-source')).toHaveText('CPU · Worker');
    const editBox = await page.locator('#versus-edit-p2').boundingBox();
    expect(editBox).not.toBeNull();
    expect(editBox!.width).toBeGreaterThanOrEqual(44);
    expect(editBox!.height).toBeGreaterThanOrEqual(44);
    await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
    await confirmArenaStep(page);
    await expect(page.locator('#versus-select')).toHaveAttribute('data-controller', 'ai');
    if (size.width === 390) {
      await expect(page.locator('#versus-launch')).toHaveText('Lineup: Worker versus Worker');
    }
    if (size.width === 390 || size.width === 844 || size.width === 1366) {
      await page.screenshot({
        path: path.join(shots(), `cpu-ready-${size.width}x${size.height}-${size.width === 390 ? 'en' : 'ru'}.jpg`),
        type: 'jpeg',
        quality: 80,
      });
    }
  }

  // The mode row itself on one desktop and one compact viewport.
  for (const [size, lang, name] of [
    [{ width: 1366, height: 768 }, 'ru', 'mode-row-1366x768-ru'],
    [{ width: 390, height: 844 }, 'en', 'mode-row-390x844-en'],
  ] as const) {
    await page.setViewportSize(size);
    await openSelect(page, lang);
    await expect(page.locator('#versus-modes')).toBeVisible();
    await page.screenshot({ path: path.join(shots(), `${name}.jpg`), type: 'jpeg', quality: 80 });
  }
});

test('the released Animator takes each human seat and the CPU pick through the real select (#858)', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });

  // Two players: the Animator takes seat p1 against the Boxer in seat p2.
  await openSelect(page);
  await joinBoth(page);
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-animator').click();
  await expect(page.locator('#versus-card-animator')).toHaveAttribute('data-p1', 'cursor');
  await expect(page.locator('#versus-card-animator .versus-select-marks')).toContainText('P1');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('#versus-launch')).toHaveText('Состав: Аниматор против Боксёр');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-controller', 'human');

  // The second human seat offers the same card: the Animator mirrors there.
  await openSelect(page);
  await joinBoth(page);
  await page.locator('#versus-seat-p2').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#versus-card-animator')).toHaveAttribute('data-p2', 'cursor');
  await page.locator('#versus-card-animator').click();
  await expect(page.locator('#versus-card-animator')).toHaveAttribute('data-p2', 'cursor');
  await expect(page.locator('#versus-card-animator .versus-select-marks')).toContainText('P2');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'true');

  // Against CPU: the visit's second answer picks the Animator opponent.
  await openSelect(page);
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-ready-p1').click();
  await chooseCpuOpponent(page, 'animator');
  await confirmArenaStep(page);
  await expect(page.locator('#versus-launch')).toHaveText('Состав: Боксёр против Аниматор');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-controller', 'ai');
});

test('the released Slider takes each human seat and the CPU pick through the real select (#943)', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });

  await openSelect(page);
  await joinBoth(page);
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-slider').click();
  await expect(page.locator('#versus-card-slider')).toHaveAttribute('data-p1', 'cursor');
  await expect(page.locator('#versus-card-slider .versus-select-marks')).toContainText('P1');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('#versus-launch')).toHaveText('Состав: Неформал против Боксёр');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-controller', 'human');

  await openSelect(page);
  await joinBoth(page);
  await page.locator('#versus-seat-p2').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#versus-card-slider')).toHaveAttribute('data-p2', 'cursor');
  await page.locator('#versus-card-slider').click();
  await expect(page.locator('#versus-card-slider')).toHaveAttribute('data-p2', 'cursor');
  await expect(page.locator('#versus-card-slider .versus-select-marks')).toContainText('P2');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'true');

  await openSelect(page);
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-ready-p1').click();
  await chooseCpuOpponent(page, 'slider');
  await confirmArenaStep(page);
  await expect(page.locator('#versus-launch')).toHaveText('Состав: Боксёр против Неформал');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-controller', 'ai');
});

test('the released Angelika takes each human seat and the CPU pick through the real select (#1090)', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });

  await openSelect(page);
  await joinBoth(page);
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-angelika').click();
  await expect(page.locator('#versus-card-angelika')).toHaveAttribute('data-p1', 'cursor');
  await expect(page.locator('#versus-card-angelika .versus-select-marks')).toContainText('P1');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('#versus-launch')).toHaveText('Состав: Анжелика против Боксёр');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-controller', 'human');

  await openSelect(page);
  await joinBoth(page);
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-angelika').click();
  await expect(page.locator('#versus-card-angelika')).toHaveAttribute('data-p2', 'cursor');
  await expect(page.locator('#versus-card-angelika .versus-select-marks')).toContainText('P2');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'true');
  // Starting the second human seat is covered by the public-launch acceptance.

  await openSelect(page);
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-angelika').click();
  await page.locator('#versus-ready-p1').click();
  await confirmArenaStep(page);
  await expect(page.locator('#versus-launch')).toHaveText('Состав: Анжелика против Рабочий');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-controller', 'ai');

  await openSelect(page);
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-ready-p1').click();
  await chooseCpuOpponent(page, 'angelika');
  await confirmArenaStep(page);
  await expect(page.locator('#versus-launch')).toHaveText('Состав: Боксёр против Анжелика');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-controller', 'ai');
});

test('the released Grandma takes each human seat and the CPU pick through the real select (#1020)', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });

  await openSelect(page);
  await joinBoth(page);
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-grandma').click();
  await expect(page.locator('#versus-card-grandma')).toHaveAttribute('data-p1', 'cursor');
  await expect(page.locator('#versus-card-grandma .versus-select-marks')).toContainText('P1');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('#versus-launch')).toHaveText('Состав: Бабка против Боксёр');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-controller', 'human');

  await openSelect(page);
  await joinBoth(page);
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-grandma').click();
  await expect(page.locator('#versus-card-grandma')).toHaveAttribute('data-p2', 'cursor');
  await expect(page.locator('#versus-card-grandma .versus-select-marks')).toContainText('P2');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'true');

  await openSelect(page);
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-grandma').click();
  await page.locator('#versus-ready-p1').click();
  await confirmArenaStep(page);
  await expect(page.locator('#versus-launch')).toHaveText('Состав: Бабка против Рабочий');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-controller', 'ai');

  await openSelect(page);
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-ready-p1').click();
  await chooseCpuOpponent(page, 'grandma');
  await confirmArenaStep(page);
  await expect(page.locator('#versus-launch')).toHaveText('Состав: Боксёр против Бабка');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-controller', 'ai');
});

test('Against CPU reaches a match in two post-mode pointer clicks with the default opponent', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${origin}/game.html?lang=ru`);
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-cpu').click();
  await expect(page.locator('#versus-seat-p2 .versus-select-source')).toHaveText('CPU · Рабочий');
  await expect(page.locator('#arena-preview-name')).toHaveText('Двор у участкового');

  await page.locator('#versus-card-boxer').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-launch-id', '');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#versus-edit-p2')).toBeVisible();
  await page.screenshot({ path: path.join(shots(), 'cpu-start-ready-1366x768-ru.jpg'), type: 'jpeg', quality: 80 });

  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-worker');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-phase', 'fighting', { timeout: 25_000 });
  const position = await arena.getAttribute('data-worker-x');
  await expect(arena).not.toHaveAttribute('data-worker-x', position!);
});

test('Against CPU edits the opponent once, switches venue, and keeps a cancelled edit', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${origin}/game.html?lang=ru`);
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-card-officer').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await page.locator('#versus-edit-p2').click();
  await expect(page.locator('#versus-roster-target')).toContainText('Соперник');
  await page.screenshot({ path: path.join(shots(), 'cpu-edit-1366x768-ru.jpg'), type: 'jpeg', quality: 80 });
  await page.keyboard.press('Escape');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-character', 'worker');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-character', 'officer');

  await page.locator('#versus-edit-p2').click();
  await page.locator('#versus-card-animator').click();
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-character', 'animator');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-character', 'officer');
  await page.locator('#arena-option-shopfront').click();
  await confirmArenaStep(page, { arena: 'shopfront' });
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'officer-animator');
  await expect(page.locator('#game-versus')).toHaveAttribute('data-arena', 'shopfront');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
});
