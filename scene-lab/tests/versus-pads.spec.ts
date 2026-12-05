import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * Controlled `navigator.getGamepads` on the production versus route.
 * This is API emulation, not two physical controllers.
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

const connect = (page: Page, slot: number, connected: boolean): Promise<void> =>
  page.evaluate(({ slot, connected }) => {
    (window as unknown as PadsWindow).__pads.connect(slot, connected);
  }, { slot, connected });

async function frames(page: Page, count = 3): Promise<void> {
  await page.evaluate(async (times: number) => {
    for (let i = 0; i < times; i += 1) {
      await new Promise(resolve => requestAnimationFrame(() => resolve(undefined)));
    }
  }, count);
}

async function press(page: Page, slot: number, index: number): Promise<void> {
  await setButton(page, slot, index, true);
  await page.waitForTimeout(80);
  await setButton(page, slot, index, false);
  await page.waitForTimeout(80);
}

test('two emulated pads join, fight, pause and reclaim a lost seat without the mouse', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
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
  await page.goto(`${origin}/game.html?renderScale=0.25`);
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await frames(page);

  // South joins, the same button after release confirms. No mouse on the roster.
  await press(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-source', 'pad:1');
  await press(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');

  await press(page, 1, 0);
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-source', 'pad:2');
  await press(page, 1, 15);
  await expect(page.locator('#versus-card-worker')).toHaveAttribute('data-p2', 'cursor');
  await press(page, 1, 0);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'boxer-worker');

  const fight = page.locator('.versus-fight');
  await expect(fight).toHaveAttribute('data-p1-device', 'pad:1');
  await expect(fight).toHaveAttribute('data-p2-device', 'pad:2');
  await expect(page.locator('#versus-devices')).toContainText('Геймпад');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting', { timeout: 15_000 });

  const hp = () => page.locator('#worker-hp').innerText();
  const before = await hp();
  await setButton(page, 0, 15, true);
  await setButton(page, 1, 14, true);
  await page.waitForTimeout(1200);
  await setButton(page, 0, 0, true);
  await setButton(page, 1, 0, true);
  await expect.poll(hp, { timeout: 8_000 }).not.toBe(before);
  await setButton(page, 0, 15, false);
  await setButton(page, 1, 14, false);
  await setButton(page, 0, 0, false);
  await setButton(page, 1, 0, false);
  await page.waitForTimeout(100);

  await press(page, 1, 9);
  await expect(page.locator('#pause-card')).toBeVisible();
  await press(page, 1, 13);
  await press(page, 1, 13);
  await expect(page.locator('#pause-guide')).toBeFocused();
  const focusOutline = await page.locator('#pause-guide').evaluate(element => getComputedStyle(element).outlineStyle);
  expect(focusOutline).toBe('solid');
  await press(page, 1, 0);
  await expect(page.locator('#versus-guide-list')).toBeVisible();
  await expect(page.locator('#versus-guide-list')).toContainText('ТЫЧОК');
  await press(page, 1, 1);
  await expect(page.locator('#versus-guide-list')).toBeHidden();
  await press(page, 1, 9);
  await expect(page.locator('#pause-card')).toBeHidden();
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');

  await connect(page, 1, false);
  await expect(page.locator('#pause-card')).toBeVisible();
  await expect(fight).toHaveAttribute('data-p2-lost', 'true');
  await expect(fight).toHaveAttribute('data-p1-device', 'pad:1');
  await expect(page.locator('#versus-notice')).toContainText('P2');
  await expect(page.locator('#resume')).toBeDisabled();

  await connect(page, 1, true);
  await frames(page);
  await press(page, 1, 0);
  await expect(fight).toHaveAttribute('data-p2-lost', 'false');
  await expect(fight).toHaveAttribute('data-p2-device', /^pad:/);
  await press(page, 1, 9);
  await expect(page.locator('#pause-card')).toBeHidden();
});