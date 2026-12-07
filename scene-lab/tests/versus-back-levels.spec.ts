import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * Issue #348: one Back closes one level. The seats answer re-opens the mode
 * row joined or not, the mode row exits to the menu with the versus item
 * focused, the pad backs out with East/B, and a held Escape closes a single
 * level. Real keyboard, one API-emulated pad — no physical controller.
 * Issue #372: East/B follows the same contract past a ready lock, and a
 * confirm sharing the pulse with Back never starts the match.
 */
const origin = harness.previewBase;

interface PadsWindow extends Window {
  __pads: {
    setButton(slot: number, index: number, pressed: boolean): void;
  };
}

const setButton = (page: Page, slot: number, index: number, pressed: boolean): Promise<void> =>
  page.evaluate(({ slot, index, pressed }) => {
    (window as unknown as PadsWindow).__pads.setButton(slot, index, pressed);
  }, { slot, index, pressed });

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

async function openSelect(page: Page): Promise<void> {
  await page.goto(`${origin}/game.html?renderScale=0.25`);
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');
}

test('Escape from the answered but empty select re-opens the modes and then exits', async ({ page }) => {
  await openSelect(page);
  await page.locator('#versus-mode-cpu').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await expect(page.locator('#versus-modes')).toBeHidden();

  // One Back before any join: the mode row returns with the answered button focused.
  await page.keyboard.press('Escape');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', '');
  await expect(page.locator('#versus-modes')).toBeVisible();
  await expect(page.locator('#versus-mode-cpu')).toBeFocused();
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');

  // The mode row itself exits like the «Меню» button, with the versus item focused.
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#versus')).toBeFocused();
});

test('a held Escape closes one level past a ready lock and the next press exits', async ({ page }) => {
  await openSelect(page);
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-ready-p1').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');

  await page.keyboard.down('Escape');
  await page.waitForTimeout(650);
  await page.keyboard.up('Escape');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', '');
  await expect(page.locator('#versus-modes')).toBeVisible();
  await expect(page.locator('#versus-mode-two')).toBeFocused();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'false');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');

  // The held key must not have exited: one fresh press does, like «Меню».
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#versus')).toBeFocused();
});

test('one pad walks the whole route: join, answer CPU, back to the modes, back to the menu', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pad on the desktop project');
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
    const pads = [make('Xbox Wireless Controller', 0)];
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
    };
  });
  await openSelect(page);
  await frames(page);

  // Join takes the seat on the mode row, the walk answers «Против CPU».
  await press(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await press(page, 0, 15);
  await expect(page.locator('#versus-mode-two')).toBeFocused();
  await press(page, 0, 15);
  await expect(page.locator('#versus-mode-cpu')).toBeFocused();
  await press(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await expect(page.locator('#versus-modes')).toBeHidden();
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');

  // East/B before any confirm: the seats level closes into the mode row with
  // the answered button focused and nothing carried over.
  await press(page, 0, 1);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', '');
  await expect(page.locator('#versus-modes')).toBeVisible();
  await expect(page.locator('#versus-mode-cpu')).toBeFocused();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'false');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');

  // The released pad re-joins on its next deliberate press, and the East/B
  // after that leaves for the menu: repeated East/B never strands the player.
  await press(page, 0, 1);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await press(page, 0, 1);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#versus')).toBeFocused();
});

test('East/B on the bare mode row exits to the menu instead of idling', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pad on the desktop project');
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
    const pads = [make('Xbox Wireless Controller', 0)];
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
    };
  });
  await openSelect(page);
  await frames(page);

  // The early join stays a join: East/B answers with one Back to the menu.
  await press(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await press(page, 0, 1);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#versus')).toBeFocused();
});

const onePad = async (page: Page): Promise<void> => {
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
    const pads = [make('Xbox Wireless Controller', 0)];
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
    };
  });
};

const twoPads = async (page: Page): Promise<void> => {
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
    };
  });
};

test('East/B past a ready lock matches Escape: the modes return, a fresh press rejoins (#372)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pad on the desktop project');
  await onePad(page);
  await openSelect(page);
  await frames(page);

  // One pad reaches the observation state: «Два игрока» answered, P1 ready,
  // P2 still waiting — a ready seat that outlives the confirm.
  await press(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await press(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'two');
  await press(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');

  // East/B reads exactly like Escape: the mode row returns with the answered
  // button focused, both readies drop and the device is released.
  await press(page, 0, 1);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', '');
  await expect(page.locator('#versus-modes')).toBeVisible();
  await expect(page.locator('#versus-mode-two')).toBeFocused();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'false');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');

  // The released pad re-joins on its next deliberate press; the join press is
  // swallowed, so the mode row stays open.
  await press(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', '');

  // Leaving the mode asks for one more Back, like the «Меню» button.
  await press(page, 0, 1);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#versus')).toBeFocused();
});

test('East/B in the CPU visit closes the level like Escape (#372)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pad on the desktop project');
  await onePad(page);
  await openSelect(page);
  await frames(page);

  await press(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await press(page, 0, 15);
  await expect(page.locator('#versus-mode-two')).toBeFocused();
  await press(page, 0, 15);
  await expect(page.locator('#versus-mode-cpu')).toBeFocused();
  await press(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');

  // Escape first: the reference state and focus for the same visit.
  await page.keyboard.press('Escape');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', '');
  await expect(page.locator('#versus-modes')).toBeVisible();
  await expect(page.locator('#versus-mode-cpu')).toBeFocused();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'false');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');

  // Re-enter the CPU visit and press East/B: the state and focus match the
  // Escape answer.
  await press(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await press(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'cpu');
  await press(page, 0, 1);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', '');
  await expect(page.locator('#versus-modes')).toBeVisible();
  await expect(page.locator('#versus-mode-cpu')).toBeFocused();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'false');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');
});

test('confirm and cancel on one pad never start the match: Back wins and the modes return (#372)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
  await twoPads(page);
  await openSelect(page);
  await frames(page);

  await press(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'true');
  await press(page, 0, 0);
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', 'two');
  await press(page, 0, 0);
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await press(page, 1, 0);
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');

  // South and East land in one poll: the confirm would complete the launch,
  // the Back sharing the pulse must win and the stale confirm dies on the
  // reset token.
  await setButton(page, 1, 0, true);
  await setButton(page, 1, 1, true);
  await frames(page);
  await setButton(page, 1, 0, false);
  await setButton(page, 1, 1, false);
  await frames(page);

  await expect(page.locator('#versus-launch')).toHaveAttribute('data-count', '0');
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus-select');
  await expect(page.locator('#versus-select')).toHaveAttribute('data-mode', '');
  await expect(page.locator('#versus-modes')).toBeVisible();
  await expect(page.locator('#versus-mode-two')).toBeFocused();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'false');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'false');
});
