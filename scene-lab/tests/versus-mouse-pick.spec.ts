import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * Issue #901: one mouse picks and locks each human fighter, then Start launches.
 * Production entry uses real pointer clicks. Touch taps keep the older join/ready path.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), 'public/previews/versus-mouse-pick');

interface PadsWindow extends Window {
  __pads: {
    setButton(slot: number, index: number, pressed: boolean): void;
    connect(slot: number, connected: boolean): void;
  };
}

async function openMenu(page: Page, lang: 'ru' | 'en' = 'ru'): Promise<void> {
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=${lang}`);
  await expect(page.locator('#versus')).toBeVisible();
}

async function enterVersus(page: Page): Promise<void> {
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
}

async function installPad(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const pad = {
      id: 'Xbox Wireless Controller',
      index: 0,
      connected: true,
      mapping: 'standard',
      timestamp: 0,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    };
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => (pad.connected ? [pad] : []),
    });
    (window as unknown as PadsWindow).__pads = {
      setButton(_slot, index, pressed) {
        pad.buttons[index]!.pressed = pressed;
        pad.buttons[index]!.value = pressed ? 1 : 0;
      },
      connect(_slot, connected) { pad.connected = connected; },
    };
  });
}

async function pressPad(page: Page, index: number): Promise<void> {
  await page.evaluate(button => {
    (window as unknown as PadsWindow).__pads.setButton(0, button, true);
  }, index);
  await page.waitForTimeout(80);
  await page.evaluate(button => {
    (window as unknown as PadsWindow).__pads.setButton(0, button, false);
  }, index);
  await page.waitForTimeout(80);
}

test('production Two Players mouse route locks Officer then Animator and starts on the third click', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'mouse route on the desktop project');
  test.setTimeout(120_000);
  mkdirSync(shots, { recursive: true });
  await page.setViewportSize({ width: 1366, height: 768 });
  await openMenu(page);
  await enterVersus(page);
  await page.locator('#versus-mode-two').click();
  await expect(page.locator('#versus-roster-target')).toContainText('P1');
  await expect(page.locator('#versus-join-p1')).toBeVisible();
  await expect(page.locator('.versus-select-seat-chevron')).toHaveCount(0);
  await page.screenshot({ path: path.join(shots, 'two-initial-1366x768-ru.jpg'), type: 'jpeg', quality: 80 });

  await page.locator('#versus-card-officer').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-source', 'keys-p1');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-character', 'officer');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-launch-id', '');
  await expect(page.locator('#versus-roster-target')).toContainText('P2');
  await expect(page.locator('#versus-edit-p1')).toBeVisible();
  await page.screenshot({ path: path.join(shots, 'two-next-seat-1366x768-ru.jpg'), type: 'jpeg', quality: 80 });

  const officer = await page.locator('#versus-card-officer').boundingBox();
  const animator = await page.locator('#versus-card-animator').boundingBox();
  expect(officer).not.toBeNull();
  expect(animator).not.toBeNull();
  const distance = Math.hypot(
    (officer!.x + officer!.width / 2) - (animator!.x + animator!.width / 2),
    (officer!.y + officer!.height / 2) - (animator!.y + animator!.height / 2),
  );
  expect(distance).toBeGreaterThan(0);
  test.info().annotations.push({ type: 'card-centre-distance', description: `${distance.toFixed(1)} CSS px` });
  console.log(`Officer–Animator card centre distance at 1366x768: ${distance.toFixed(1)} CSS px`);

  await page.locator('#versus-card-animator').click();
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-source', 'keys-p2');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-character', 'animator');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-launch-id', '');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#arena-start')).toBeEnabled();
  await expect(page.locator('#arena-option-courtyard')).toHaveAttribute('data-highlighted', 'true');

  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'officer-animator');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });
});

test('mouse mirror, one-seat edit, and a non-default arena survive Edit', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'mouse route on the desktop project');
  await page.setViewportSize({ width: 1366, height: 768 });
  await openMenu(page);
  await enterVersus(page);
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-card-boxer').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-lineup', 'boxer-boxer');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-launch-id', '');
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-boxer');

  await openMenu(page);
  await enterVersus(page);
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-card-officer').click();
  await page.locator('#versus-card-animator').click();
  await page.locator('#arena-option-precinct-office').click();
  await expect(page.locator('#arena-option-precinct-office')).toHaveAttribute('data-highlighted', 'true');
  await page.locator('#versus-edit-p2').click();
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-character', 'officer');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-pointer', 'p2');
  await page.locator('#versus-card-worker').click();
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-character', 'worker');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-character', 'officer');
  await expect(page.locator('#arena-option-precinct-office')).toHaveAttribute('data-highlighted', 'true');
  await confirmArenaStep(page, { arena: 'precinct-office' });
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'officer-worker');
});

test('Against CPU first mouse card click joins and accepts the default opponent without launching', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'mouse route on the desktop project');
  await openMenu(page);
  await enterVersus(page);
  await page.locator('#versus-mode-cpu').click();
  await expect(page.locator('#versus-seat-p2 .versus-select-source')).toHaveText('CPU · Боксёр');
  await page.locator('#versus-card-officer').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-character', 'officer');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'false');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-launch-id', '');
  await expect(page.locator('#arena-start')).toBeEnabled();
  await page.locator('#versus-edit-p2').click();
  await expect(page.locator('#versus-roster-target')).toContainText('Соперник');
  await page.locator('#versus-card-animator').click();
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-character', 'animator');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'true');
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'officer-animator');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
});

test('a claimed pad keeps its seat, a lost pad can be replaced by the mouse keyboard claim, and Join badges work', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'mouse route on the desktop project');
  await installPad(page);
  await openMenu(page);
  await enterVersus(page);
  await page.locator('#versus-mode-two').click();
  await pressPad(page, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-source', /^pad:/);
  await page.locator('#versus-card-officer').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-source', /^pad:/);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-character', 'officer');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');

  await page.evaluate(() => {
    (window as unknown as PadsWindow).__pads.connect(0, false);
  });
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'false', { timeout: 5_000 });
  await page.locator('#versus-join-p1').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-source', 'keys-p1');
  await page.locator('#versus-card-officer').click();
  await page.locator('#versus-card-animator').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-launch-id', '');
});

test('hover does not commit a fighter and the visible Join badge claims the default seat', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'mouse route on the desktop project');
  await openMenu(page);
  await enterVersus(page);
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-card-officer').hover();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'false');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');
  await page.locator('#versus-join-p1').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-source', 'keys-p1');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');
});

/**
 * Issue #1213: after the CPU opponent edit closed, the roster hint kept naming
 * P2 while the shared mouse could no longer answer that seat. Commit and
 * cancel must hand the hint back to the human target, keep the opponent edit
 * itself on «Соперник», and leave the human pick and arena untouched. The
 * two-human hints stay where the shared mouse actually edits.
 */
test('closing the CPU opponent edit returns the roster hint to the human target', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'mouse route on the desktop project');
  await page.setViewportSize({ width: 1366, height: 768 });
  await openMenu(page);
  await enterVersus(page);
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-card-boxer').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-character', 'boxer');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#versus-roster-target')).toContainText('P1');

  // Commit: the mouse answer of the opponent closes the edit.
  await page.locator('#versus-edit-p2').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await expect(page.locator('#versus-roster-target')).toContainText('Соперник');
  await page.locator('#versus-card-animator').click();
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-character', 'animator');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'false');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-pointer', 'p1');
  await expect(page.locator('#versus-roster-target')).toContainText('P1');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-lineup', 'boxer-animator');
  await expect(page.locator('#arena-option-courtyard')).toHaveAttribute('data-highlighted', 'true');

  // Cancel: a pending answer backed out keeps the previous opponent. The open
  // edit moves its pending cursor with the focused picker's arrows; a card
  // click would commit, so Cancel alone proves the restore.
  await page.locator('#versus-edit-p2').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await expect(page.locator('#versus-roster-target')).toContainText('Соперник');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#versus-card-slider')).toHaveAttribute('data-p2', 'cursor');
  await page.locator('#versus-cancel-p2').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'false');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-character', 'animator');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-pointer', 'p1');
  await expect(page.locator('#versus-roster-target')).toContainText('P1');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-lineup', 'boxer-animator');
  await expect(page.locator('#arena-option-courtyard')).toHaveAttribute('data-highlighted', 'true');

  // The locked human pick ignores card clicks, the lineup stays and the hint
  // names the seat the roster answers for.
  await page.locator('#versus-card-officer').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-lineup', 'boxer-animator');
  await expect(page.locator('#versus-roster-target')).toContainText('P1');
});

test('two-human edit keeps the shared-mouse hint on the editing seat', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'mouse route on the desktop project');
  await page.setViewportSize({ width: 1366, height: 768 });
  await openMenu(page);
  await enterVersus(page);
  await page.locator('#versus-mode-two').click();
  await expect(page.locator('#versus-roster-target')).toContainText('P1');
  await page.locator('#versus-card-officer').click();
  await expect(page.locator('#versus-roster-target')).toContainText('P2');
  await page.locator('#versus-card-animator').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-lineup', 'officer-animator');

  await page.locator('#versus-edit-p2').click();
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-character', 'officer');
  await expect(page.locator('#versus-roster-target')).toContainText('P2');
  await page.locator('#versus-card-worker').click();
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-character', 'worker');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-character', 'officer');
  await expect(page.locator('#versus-roster-target')).toContainText('P2');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-lineup', 'officer-worker');
});
