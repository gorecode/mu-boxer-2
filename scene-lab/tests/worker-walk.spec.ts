import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * The production route from the main menu to local versus, driven only by real
 * keyboard groups and emulated Gamepad API devices — no injected actions or
 * coordinates. The API-emulated pads are not a physical-controller check.
 */
const origin = harness.previewBase;

interface PadsWindow extends Window {
  __pads: {
    setButton(slot: number, index: number, pressed: boolean): void;
    connect(slot: number, connected: boolean): void;
  };
}

const setButton = (page: Page, slot: number, index: number, pressed: boolean): Promise<void> =>
  page.evaluate(({ slot, index, pressed }) => {
    (window as unknown as PadsWindow).__pads.setButton(slot, index, pressed);
  }, { slot, index, pressed });

async function holdPad(page: Page, slot: number, index: number, ms: number): Promise<void> {
  await setButton(page, slot, index, true);
  await page.waitForTimeout(ms);
  await setButton(page, slot, index, false);
  await page.waitForTimeout(120);
}

async function pressPad(page: Page, slot: number, index: number): Promise<void> {
  await holdPad(page, slot, index, 90);
}

async function openVersus(page: Page): Promise<void> {
  await page.goto(`${origin}/game.html?renderScale=0.25`);
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
}

/** Picks a character for each seat with the pointer and confirms both. */
async function lineUp(page: Page, p1: 'boxer' | 'worker', p2: 'boxer' | 'worker'): Promise<void> {
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator(`#versus-card-${p1}`).click();
  await page.locator('#versus-seat-p2').click();
  await page.locator(`#versus-card-${p2}`).click();
  await expect(page.locator(`#versus-card-${p1}`)).toHaveAttribute('data-p1', 'cursor');
  await expect(page.locator(`#versus-card-${p2}`)).toHaveAttribute('data-p2', 'cursor');
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', `${p1}-${p2}`);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });
}

test('worker against worker: both seats walk from the keyboard groups, stop, strike and block', async ({ page }) => {
  test.setTimeout(180_000);
  await openVersus(page);
  await lineUp(page, 'worker', 'worker');

  // The first press of each keyboard group claims its seat and stays absorbed.
  await page.keyboard.press('KeyA');
  await page.keyboard.press('Numpad7');
  await expect(page.locator('#player-technique')).toBeHidden();

  const p2hp = page.locator('#worker-hp'); // the seat p2 worker renders in the worker slot

  // P1 walks toward P2, stops on release, and the poke now reaches: real walking closed the gap.
  await page.keyboard.down('KeyD');
  await page.waitForTimeout(2_000);
  await page.keyboard.up('KeyD');
  await page.waitForTimeout(400);
  await page.keyboard.press('KeyJ');
  await expect(page.locator('#player-technique')).toContainText('ТЫЧОК');
  await expect.poll(() => p2hp.textContent(), { timeout: 10_000 }).not.toBe('240 / 240');
  const afterFirstPoke = await p2hp.textContent();

  // P2 walks away from P1; from the opened gap the next poke whiffs.
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(1_200);
  await page.keyboard.up('ArrowRight');
  await page.waitForTimeout(400);
  await page.keyboard.press('KeyJ');
  await page.waitForTimeout(1_200);
  expect(await p2hp.textContent()).toBe(afterFirstPoke);

  // Both seats walk at once in opposite directions; the approach reconnects and the poke lands again.
  await page.keyboard.down('KeyD');
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(1_300);
  await page.keyboard.up('KeyD');
  await page.keyboard.up('ArrowRight');
  await page.waitForTimeout(400);
  await page.keyboard.press('KeyJ');
  await expect.poll(() => p2hp.textContent(), { timeout: 10_000 }).not.toBe(afterFirstPoke);
  // Let the landed poke finish its recovery so the block check presses a fresh
  // strike instead of a buffered one that could expire before the recovery ends.
  await expect(page.locator('#arena')).toHaveAttribute('data-player-action', '');

  // P2 blocks the poke: the guard burns, the health does not.
  const beforeBlocked = await p2hp.textContent();
  await page.keyboard.down('Numpad5');
  await page.waitForTimeout(200);
  await page.keyboard.press('KeyJ');
  await expect.poll(() => page.locator('#worker-guard').evaluate(el => el.style.width), { timeout: 10_000 }).not.toBe('100%');
  await page.waitForTimeout(600);
  expect(await p2hp.textContent()).toBe(beforeBlocked);
  await page.keyboard.up('Numpad5');

  // A direction held into the pause does nothing on resume until held anew; the commands still answer.
  await page.keyboard.down('KeyD');
  await page.keyboard.press('Escape');
  await expect(page.locator('#pause-card')).toBeVisible();
  await page.keyboard.up('KeyD');
  await page.locator('#resume').click();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  const afterResume = await p2hp.textContent();
  await page.waitForTimeout(900);
  expect(await p2hp.textContent()).toBe(afterResume);
  await page.keyboard.press('KeyJ');
  await expect(page.locator('#player-technique')).toContainText('ТЫЧОК');
});

test('worker seats walk from two Gamepad API devices on the same route', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
  test.setTimeout(180_000);
  await page.addInitScript(() => {
    const make = (id: string, index: number) => ({
      id,
      index,
      connected: true,
      mapping: 'standard',
      timestamp: 0,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    });
    const pads = [make('Xbox Wireless Controller', 0), make('DualSense Wireless Controller', 1)];
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => pads.filter(pad => pad.connected),
    });
    (window as unknown as PadsWindow).__pads = {
      setButton(slot, index, pressed) {
        const state = pads[slot]!.buttons[index]!;
        state.pressed = pressed;
        state.value = pressed ? 1 : 0;
      },
      connect(slot, connected) { pads[slot]!.connected = connected; },
    };
  });
  await openVersus(page);

  // South joins, the next confirm answers the mode row, dpad-right picks the worker.
  await pressPad(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await pressPad(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'two');
  await pressPad(page, 0, 15);
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p1', 'cursor');
  await pressPad(page, 0, 0);
  await pressPad(page, 1, 0);
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  await pressPad(page, 1, 15);
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
  await pressPad(page, 1, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await pressPad(page, 0, 0);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'worker-worker');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p1-device', 'pad:1');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-device', 'pad:2');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 20_000 });

  const p1hp = page.locator('#player-hp');
  const p2hp = page.locator('#worker-hp');

  // Pad 1 (seat p1) walks right into contact and the poke lands on seat p2.
  await holdPad(page, 0, 15, 1_600);
  await pressPad(page, 0, 0);
  await expect(page.locator('#player-technique')).toContainText('ТЫЧОК');
  await expect.poll(() => p2hp.textContent(), { timeout: 10_000 }).not.toBe('240 / 240');
  const afterP1Poke = await p2hp.textContent();

  // Pad 2 (seat p2) walks left into contact and answers: the seat p1 worker takes real damage.
  await holdPad(page, 1, 14, 900);
  await pressPad(page, 1, 0);
  await expect(page.locator('#player-technique')).toContainText('ТЫЧОК');
  await expect.poll(() => p1hp.textContent(), { timeout: 10_000 }).not.toBe('240 / 240');
  expect(await p2hp.textContent()).toBe(afterP1Poke);
});
